import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  resolveProjectDir,
  safeReadJson,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import { stripThinkingAndExtractJson } from '../../../../lib/promptPlus';
import { inferCarriedClothingStates } from '../../../../lib/repromptContinuity';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

const LOCAL_FLUX_OUTPUTS_DIR =
  process.env.LOCAL_FLUX_OUTPUTS_DIR ||
  'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\outputs';

function getFluxUrl(): string {
  return (process.env.FLUX_URL || 'http://127.0.0.1:8210').replace(/\/+$/, '');
}

const QWEN_IMAGE_INPAINT_PREFERRED_MODELS = [
  'qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors',
  'rayQwen21_turboV13Int8convrot.safetensors',
  'qwen_image_2.1_int8_convrot.safetensors',
  'qwen-image-2.1-UC-int8_convrot.safetensors',
];

function isQwen21InpaintModel(m: any): boolean {
  const name = String(m?.name || '').toLowerCase();
  const cat = String(m?.category || '').toLowerCase();
  const fam = String(m?.family_label || '').toLowerCase();
  if (!name) return false;
  if (
    name.includes('minimax') ||
    name.includes('krea') ||
    name.includes('svd') ||
    name.includes('flux') ||
    name.includes('klein') ||
    name.includes('moody') ||
    cat === 'minimax'
  ) {
    return false;
  }
  return cat === 'qwen' || fam.includes('qwen') || /qwen|rayqwen/i.test(name);
}

function inpaintModelPriority(m: any): number {
  const name = String(m?.name || '').toLowerCase();
  const idx = QWEN_IMAGE_INPAINT_PREFERRED_MODELS.findIndex((p) => p.toLowerCase() === name);
  return idx >= 0 ? idx : 10;
}

async function translateThaiPromptIfNeeded(fluxUrl: string, rawPrompt: string): Promise<string> {
  const clean = (rawPrompt || '').trim();
  if (!clean || !/[ก-๙]/.test(clean)) return clean;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(`${fluxUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text: clean }),
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return clean;
    const data = await res.json().catch(() => null);
    const translated = String(data?.translated_text || '').trim();
    return translated || clean;
  } catch {
    return clean;
  }
}

async function unloadLocalOllamaModels(ollamaBase = 'http://127.0.0.1:11434'): Promise<boolean> {
  const base = ollamaBase.replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const psRes = await fetch(`${base}/api/ps`, { cache: 'no-store', signal: controller.signal }).finally(() =>
      clearTimeout(timer)
    );
    if (!psRes.ok) return false;
    const psData = await psRes.json().catch(() => null);
    const models: any[] = Array.isArray(psData?.models) ? psData.models : [];
    if (models.length === 0) return false;

    let unloaded = false;
    for (const m of models) {
      const modelName = String(m?.name || m?.model || '').trim();
      if (!modelName) continue;
      try {
        const uCtrl = new AbortController();
        const uTimer = setTimeout(() => uCtrl.abort(), 5000);
        const uRes = await fetch(`${base}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: modelName, prompt: '', keep_alive: 0 }),
          cache: 'no-store',
          signal: uCtrl.signal,
        }).finally(() => clearTimeout(uTimer));
        if (uRes.ok) unloaded = true;
      } catch {
        // best-effort
      }
    }
    return unloaded;
  } catch {
    return false;
  }
}

async function freeLocalVramBeforeInpaint(fluxUrl: string): Promise<void> {
  const unloadedOllama = await unloadLocalOllamaModels();
  await Promise.allSettled([
    fetch(`${fluxUrl}/api/tela/free-memory`, { method: 'POST', cache: 'no-store' }),
    fetch(`${fluxUrl}/api/comfyui/free-memory`, { method: 'POST', cache: 'no-store' }),
  ]);
  if (unloadedOllama) {
    await new Promise((r) => setTimeout(r, 600));
  }
}

async function ensureComfyUiRunning(fluxUrl: string): Promise<void> {
  try {
    const stRes = await fetch(`${fluxUrl}/api/status`, { cache: 'no-store' });
    if (!stRes.ok) return;
    const st = await stRes.json().catch(() => null);
    if (st?.comfyui?.port_active) return;

    await fetch(`${fluxUrl}/api/comfyui/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ low_vram: true }),
      cache: 'no-store',
    });

    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const chkRes = await fetch(`${fluxUrl}/api/status`, { cache: 'no-store' });
        if (chkRes.ok) {
          const chk = await chkRes.json().catch(() => null);
          if (chk?.comfyui?.port_active) return;
        }
      } catch {
        // retry until deadline
      }
    }
  } catch {
    // best-effort; let /api/inpaint return the upstream error
  }
}

function decodeDataUrlToBuffer(dataUrl: string): Buffer {
  const trimmed = (dataUrl || '').trim();
  const commaIdx = trimmed.indexOf(',');
  const b64 = commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed;
  return Buffer.from(b64, 'base64');
}

function getRawBase64(dataUrl: string): string {
  const trimmed = (dataUrl || '').trim();
  const commaIdx = trimmed.indexOf(',');
  return commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed;
}

function fileToDataUrl(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/png';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export async function GET() {
  const fluxUrl = getFluxUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetch(`${fluxUrl}/api/models/library`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const rawModels: any[] = Array.isArray(data?.models) ? data.models : [];
    const configMap: Record<string, { steps?: number; cfg?: number }> =
      data?.config && typeof data.config === 'object' ? data.config : {};

    const filtered = rawModels
      .filter((m) => m && typeof m === 'object' && isQwen21InpaintModel(m))
      .map((m) => {
        const name = String(m.name);
        const cfg = configMap[name] || {};
        return {
          name,
          display_name: String(m.display_name || name),
          category: String(m.category || 'other'),
          type: String(m.type || ''),
          default_steps: typeof cfg.steps === 'number' ? Math.max(8, cfg.steps) : 8,
          default_cfg: typeof cfg.cfg === 'number' ? cfg.cfg : 1.0,
          _prio: inpaintModelPriority(m),
        };
      })
      .sort((a, b) => {
        if (a._prio !== b._prio) return a._prio - b._prio;
        return a.display_name.localeCompare(b.display_name);
      })
      .map(({ _prio, ...rest }) => rest);

    const defaultModel = filtered[0]?.name || '';
    return NextResponse.json({
      online: true,
      fluxUrl,
      default_model: defaultModel,
      models: filtered,
    });
  } catch (err: any) {
    return NextResponse.json({
      online: false,
      fluxUrl,
      default_model: '',
      models: [],
      error: err?.message || 'Local FLUX dashboard offline',
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || '').trim().toLowerCase();

    // ------------------------------------------------------------------
    // ACTION 1: Vision LLM Highlight Inspection Assistant
    // ------------------------------------------------------------------
    if (action === 'assist') {
      const slug = String(body.project || '').trim();
      const shotId = Number(body.shotId);
      const highlightedImageBase64 = String(body.highlightedImageBase64 || '').trim();
      const userNote = String(body.userNote || '').trim();
      const requestedEditMode = String(body.editMode || 'replace').trim().toLowerCase();

      const llmUrl = String(body.llmUrl || process.env.LLM_URL || '').trim();
      const llmModel = String(body.llmModel || process.env.LLM_MODEL || 'qwen4-35b-a3b-uncensored').trim();
      const llmApiKey = String(body.llmApiKey || process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();

      if (!llmUrl) {
        return NextResponse.json(
          { error: 'กรุณาตั้งค่า AI LLM Endpoint (Qwen4 / Ollama / OpenRouter) ในแถบเชื่อมต่อก่อนใช้งานครับ' },
          { status: 400 }
        );
      }
      if (!highlightedImageBase64) {
        return NextResponse.json(
          { error: 'ไม่พบภาพไฮไลท์สำหรับส่งให้ LLM วิเคราะห์' },
          { status: 400 }
        );
      }

      // Best-effort context from storyboard & bible
      let shotContext = '';
      if (slug && Number.isFinite(shotId)) {
        const pdir = resolveProjectDir(slug);
        if (pdir && fs.existsSync(pdir)) {
          const bible = safeReadJson(path.join(pdir, 'bible', 'novel_bible.json')) || {};
          const sb = safeReadJson(path.join(pdir, 'storyboard', 'storyboard.json')) || {};
          const shots: any[] = Array.isArray(sb?.shots) ? sb.shots : [];
          const shotIdx = shots.findIndex((s) => Number(s.shot_id) === shotId);
          const shot = shotIdx >= 0 ? shots[shotIdx] : null;
          const allChars: any[] = Array.isArray(bible?.characters) ? bible.characters : [];
          const sceneOutfits: any[] = Array.isArray(sb?.scene_outfits) ? sb.scene_outfits : [];
          if (shot) {
            const activeIds: string[] = Array.isArray(shot.character_ids) ? shot.character_ids.map(String) : [];
            const carriedStates = inferCarriedClothingStates(shots, shotIdx, allChars, sceneOutfits, shot);
            const activeChars = activeIds
              .map((id) => {
                const c = allChars.find((ch) => String(ch.id) === id);
                if (!c) return null;
                const st = carriedStates[id];
                if (st?.wearState === 'nude') {
                  return `${c.name}: COMPLETELY NUDE / UNCLOTHED (do NOT add clothes)`;
                }
                if (st?.wearState === 'partial') {
                  return `${c.name}: PARTIALLY UNDRESSED / DISHEVELED / OPENED (${st.baseOutfitEn || c.default_outfit_en || ''}; torn only if explicitly described)`;
                }
                return `${c.name}: ${st?.baseOutfitEn || c.default_outfit_en || ''}`;
              })
              .filter(Boolean)
              .join(' | ');
            shotContext = [
              `Shot #${shot.shot_id}: ${shot.title || ''}`,
              shot.thai_story_beat ? `Thai Beat: ${shot.thai_story_beat}` : '',
              activeChars ? `Character Outfits: ${activeChars}` : '',
              shot.lighting_lock_en ? `Lighting: ${shot.lighting_lock_en}` : '',
              bible.visual_style_prompt ? `Style: ${bible.visual_style_prompt}` : '',
            ]
              .filter(Boolean)
              .join('\n');
          }
        }
      }

      const systemPrompt = [
        'You are an expert Surgical Image Inpainting Prompt Director.',
        'The user has painted a BRIGHT PINK/MAGENTA highlight mask over a specific defect or area on the attached image (e.g., extra fingers/hand, extra foot, clothing tweak, unwanted object, facial flaw).',
        'Visually inspect ONLY the highlighted pink/magenta region and its immediate surrounding anatomy/clothing/lighting.',
        'Write a concise, crystal-clear English instruction-based edit prompt for Qwen-Image 2.1 (<image1>).',
        'CRITICAL: Because Qwen-Image 2.1 edits <image1> by instruction, ALWAYS explicitly name WHAT subject/object/limb is being removed or replaced and WHERE it is located in the frame (e.g., "Remove the woman on the right side of the frame and seamlessly fill the area with a clean, slightly out-of-focus cozy bedroom interior matching the dark warm lighting" or "Replace the computer screen on the desk with...").',
        'When changing gaze or head direction, visually compare the target object position against the character\'s eyes in 3D space (left/right AND above/below) and explicitly state BOTH horizontal turn AND vertical head/eye tilt (e.g., "Turn the woman\'s head on the left to face right and tilt her head slightly downward, eyes gazing down and to the right directly at the glowing computer monitor screen on the desk").',
        'When the user asks to hide the face or show a character from behind (rear view / watching a screen from behind), write "Turn <character and position> to face completely away from the camera toward <target>, showing only the back of their head, hair, neck, and shoulders from behind, face completely hidden from view" and NEVER include eye, mouth, gaze, or facial-expression words.',
        'Do NOT mention pink/magenta highlight marks or the phrase "masked area" in the prompt itself. Do NOT describe unrelated parts of the scene.',
        'If the user wants a person/limb/hand/foot/object removed, choose edit_mode="remove" and explicitly start with "Remove <the exact subject and position> and seamlessly fill the area with <clean background/surface/fabric>".',
        'If fixing fingers/hands/feet/face/outfit, choose edit_mode="replace" and specify exact natural anatomy (e.g. "Replace the hand on the left with a natural human hand with five well-proportioned fingers") or exact garment details.',
        'Recommend a sensible denoise strength (0.45-0.60 for subtle texture/face tweaks, 0.65-0.80 for anatomy/hand/foot/outfit replacement or removal).',
        'Return ONLY valid JSON (no markdown fences, no extra text):',
        '{',
        '  "prompt": "concise English surgical inpaint prompt",',
        '  "negative_prompt": "tailored English negative prompt avoiding the defect",',
        '  "edit_mode": "replace | remove | add",',
        '  "denoise": 0.68,',
        '  "summary_th": "สรุปสั้นๆ ภาษาไทย 1 ประโยคว่าจะแก้จุดไฮไลท์ตรงนี้อย่างไร"',
        '}',
      ].join('\n');

      const userText = [
        'Inspect the bright pink/magenta highlighted area on the image carefully.',
        `Preferred edit mode hint: ${requestedEditMode}`,
        userNote
          ? `User fix note (FOLLOW STRICTLY): ${userNote}`
          : 'User fix note: (empty) Automatically inspect the highlighted region for any anatomy/limb/hand/foot/clothing defect and propose the cleanest fix.',
        shotContext ? `\nScene Context:\n${shotContext}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const cleanBase = llmUrl
        .replace(/\/+$/, '')
        .replace(/\/v1\/chat\/completions$/i, '')
        .replace(/\/v1$/i, '');
      const isOpenRouter = cleanBase.includes('openrouter.ai');
      const isOllama = cleanBase.includes(':11434') || cleanBase.toLowerCase().includes('ollama');

      if (isOpenRouter && !llmApiKey) {
        return NextResponse.json(
          { error: 'กรุณาใส่ OpenRouter API Key ในหน้า Settings ก่อนใช้งานครับ' },
          { status: 400 }
        );
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (llmApiKey) headers['Authorization'] = `Bearer ${llmApiKey}`;
      if (isOpenRouter) {
        headers['HTTP-Referer'] = 'https://comfy.ayaigaldie.site';
        headers['X-Title'] = 'ComfyUI Novel Inpaint Assistant';
      }

      const callLlm = async (useVision: boolean) => {
        if (isOllama) {
          const userMsg: Record<string, any> = { role: 'user', content: userText };
          if (useVision) {
            userMsg.images = [getRawBase64(highlightedImageBase64)];
          }
          const res = await fetch(`${cleanBase}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              model: llmModel || 'gemma4:12b',
              messages: [{ role: 'system', content: systemPrompt }, userMsg],
              stream: false,
              think: false,
              keep_alive: '45s',
              format: 'json',
              options: { num_ctx: 8192, num_predict: 700, temperature: 0.25 },
            }),
            cache: 'no-store',
          });
          const json = await res.json().catch(() => ({}));
          return { upstream: res, data: json, content: String(json?.message?.content || '') };
        }

        const userContent: any = useVision
          ? [
              { type: 'image_url', image_url: { url: highlightedImageBase64 } },
              { type: 'text', text: userText },
            ]
          : userText;

        const payload: Record<string, any> = {
          model: llmModel || (isOpenRouter ? 'thedrummer/cydonia-24b-v4.1' : 'qwen4-35b-a3b-uncensored'),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          temperature: 0.25,
          max_tokens: 700,
          stream: false,
        };
        if (!isOpenRouter || String(payload.model).includes('thinking')) {
          payload.reasoning_effort = 'off';
        }
        const res = await fetch(`${cleanBase}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        return { upstream: res, data: json, content: String(json?.choices?.[0]?.message?.content || '') };
      };

      let usedVision = true;
      let { upstream, data, content: rawContent } = await callLlm(true);
      if (!upstream.ok) {
        usedVision = false;
        ({ upstream, data, content: rawContent } = await callLlm(false));
      }

      if (!upstream.ok) {
        const msg =
          data?.detail ||
          data?.error?.message ||
          data?.error ||
          `LLM upstream error (HTTP ${upstream.status})`;
        return NextResponse.json({ error: msg }, { status: upstream.status });
      }

      const parsed = stripThinkingAndExtractJson<{
        prompt?: string;
        negative_prompt?: string;
        edit_mode?: string;
        denoise?: number;
        summary_th?: string;
      }>(rawContent);

      if (!parsed || !parsed.prompt || !parsed.prompt.trim()) {
        return NextResponse.json(
          { error: 'AI ส่งคำสั่ง Inpaint กลับมาไม่สมบูรณ์ กรุณาลองกดอีกครั้งครับ' },
          { status: 502 }
        );
      }

      const nextEditMode = ['replace', 'remove', 'add'].includes(String(parsed.edit_mode || '').toLowerCase())
        ? String(parsed.edit_mode).toLowerCase()
        : requestedEditMode;
      const nextDenoise =
        typeof parsed.denoise === 'number' && Number.isFinite(parsed.denoise)
          ? Math.max(0.25, Math.min(0.95, Number(parsed.denoise.toFixed(2))))
          : nextEditMode === 'remove'
          ? 0.78
          : 0.68;

      const rawNeg = String(parsed.negative_prompt || '').trim();
      const haloGuard = 'purple glow, magenta halo, neon outline';
      const mergedNeg = rawNeg
        ? /purple glow|magenta halo|neon outline/i.test(rawNeg)
          ? rawNeg
          : `${rawNeg.replace(/,\s*$/, '')}, ${haloGuard}`
        : haloGuard;

      return NextResponse.json({
        ok: true,
        prompt: parsed.prompt.trim(),
        negative_prompt: mergedNeg,
        edit_mode: nextEditMode,
        denoise: nextDenoise,
        used_vision: usedVision,
        summary_th: String(parsed.summary_th || 'วิเคราะห์จุดไฮไลท์เรียบร้อยแล้ว').trim(),
      });
    }

    // ------------------------------------------------------------------
    // ACTION 2: Run Masked Inpaint via comfyui-flux2-dashboard (:8210)
    // ------------------------------------------------------------------
    if (action === 'run') {
      const slug = String(body.project || '').trim();
      const shotId = Number(body.shotId);
      const maskBase64 = String(body.maskBase64 || '').trim();
      let baseImageBase64 = String(body.baseImageBase64 || '').trim();
      const prompt = String(body.prompt || '').trim();
      const negativePrompt = String(body.negativePrompt || '').trim();
      const modelName = body.modelName ? String(body.modelName).trim() : undefined;
      if (modelName && !isQwen21InpaintModel({ name: modelName })) {
        return NextResponse.json(
          { error: 'โหมดแก้ไขภาพ (Inpaint) รองรับเฉพาะโมเดล Qwen-Image 2.1 เท่านั้น' },
          { status: 422 }
        );
      }
      const editMode = ['replace', 'remove', 'add'].includes(String(body.editMode || '').toLowerCase())
        ? String(body.editMode).toLowerCase()
        : 'replace';
      const denoise = Math.max(0.05, Math.min(1.0, Number(body.denoise ?? 0.85)));
      const steps = Math.max(1, Math.min(100, Math.round(Number(body.steps ?? 8))));
      const cfg = Math.max(0.1, Math.min(30, Number(body.cfg ?? 1.0)));
      const maskExpandPx = Math.max(0, Math.min(128, Math.round(Number(body.maskExpandPx ?? 12))));
      const maskFeatherPx = Math.max(0, Math.min(64, Number(body.maskFeatherPx ?? 8)));
      const seed = Number.isFinite(Number(body.seed)) ? Math.round(Number(body.seed)) : -1;

      if (!maskBase64) {
        return NextResponse.json({ error: 'กรุณาระบายไฮไลท์บริเวณที่ต้องการแก้ไขก่อนครับ' }, { status: 400 });
      }

      if (!baseImageBase64) {
        const pdir = resolveProjectDir(slug);
        if (!pdir || !fs.existsSync(pdir)) {
          return NextResponse.json({ error: `Project "${slug}" not found` }, { status: 404 });
        }
        const sb = safeReadJson(path.join(pdir, 'storyboard', 'storyboard.json'));
        const shot = Array.isArray(sb?.shots)
          ? sb.shots.find((s: any) => Number(s.shot_id) === shotId)
          : null;
        const panelRel =
          String(shot?.panel_image_rel || '').trim() ||
          `storyboard/panels/shot_${String(shotId).padStart(3, '0')}.png`;
        const resolvedPanel = path.resolve(pdir, panelRel);
        if (!resolvedPanel.startsWith(path.resolve(pdir) + path.sep) || !fs.existsSync(resolvedPanel)) {
          return NextResponse.json({ error: 'ไม่พบไฟล์ภาพของช็อตนี้' }, { status: 404 });
        }
        baseImageBase64 = fileToDataUrl(resolvedPanel);
      }

      const fluxUrl = getFluxUrl();
      const effectivePrompt = await translateThaiPromptIfNeeded(fluxUrl, prompt);
      await freeLocalVramBeforeInpaint(fluxUrl);
      await ensureComfyUiRunning(fluxUrl);
      const startRes = await fetch(`${fluxUrl}/api/inpaint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          base_image_base64: baseImageBase64,
          mask_base64: maskBase64,
          prompt: effectivePrompt,
          negative_prompt: negativePrompt,
          ...(modelName ? { model_name: modelName } : {}),
          edit_mode: editMode,
          denoise,
          steps,
          cfg,
          sampler_name: 'euler',
          mask_expand_px: maskExpandPx,
          mask_feather_px: maskFeatherPx,
          seed,
        }),
        cache: 'no-store',
      });

      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok) {
        const detail =
          startData?.detail ||
          startData?.error ||
          `Local Inpaint API error (HTTP ${startRes.status})`;
        return NextResponse.json({ error: String(detail) }, { status: startRes.status });
      }

      const usedSeed = startData?.seed ?? seed;

      // Poll /api/generate/status up to 180 seconds
      const deadline = Date.now() + 180_000;
      let outputFilename = '';
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1000));
        let st: any = null;
        try {
          const sr = await fetch(`${fluxUrl}/api/generate/status`, { cache: 'no-store' });
          if (sr.ok) st = await sr.json();
        } catch {
          continue;
        }
        if (!st) continue;
        const state = String(st.status || '').toLowerCase();
        if (state === 'completed') {
          const imgs: string[] = Array.isArray(st.result_images) ? st.result_images : [];
          outputFilename = imgs[0] || '';
          break;
        }
        if (state === 'error' || state === 'cancelled') {
          try {
            await fetch(`${fluxUrl}/api/generate/acknowledge`, { method: 'POST' });
          } catch {
            // ignore
          }
          return NextResponse.json(
            { error: String(st.error_msg || `Inpaint ${state}`) },
            { status: 500 }
          );
        }
      }

      try {
        await fetch(`${fluxUrl}/api/generate/acknowledge`, { method: 'POST' });
      } catch {
        // ignore
      }

      if (!outputFilename) {
        return NextResponse.json(
          { error: 'Inpaint หมดเวลาหรือไม่ได้ส่งชื่อไฟล์ผลลัพธ์กลับมาครับ' },
          { status: 504 }
        );
      }

      // Download generated image from /outputs/{filename} with local disk fallback
      let imgBuf: Buffer | null = null;
      try {
        const dlRes = await fetch(`${fluxUrl}/outputs/${encodeURIComponent(outputFilename)}`, {
          cache: 'no-store',
        });
        if (dlRes.ok) {
          const arr = await dlRes.arrayBuffer();
          if (arr.byteLength > 1000) imgBuf = Buffer.from(arr);
        }
      } catch {
        imgBuf = null;
      }

      if (!imgBuf) {
        const diskPath = path.resolve(LOCAL_FLUX_OUTPUTS_DIR, outputFilename);
        if (
          diskPath.startsWith(path.resolve(LOCAL_FLUX_OUTPUTS_DIR) + path.sep) &&
          fs.existsSync(diskPath)
        ) {
          imgBuf = fs.readFileSync(diskPath);
        }
      }

      if (!imgBuf) {
        return NextResponse.json(
          { error: `สร้างภาพ ${outputFilename} สำเร็จแต่ดาวน์โหลดผลลัพธ์ไม่สำเร็จ` },
          { status: 502 }
        );
      }

      return NextResponse.json({
        ok: true,
        resultBase64: `data:image/png;base64,${imgBuf.toString('base64')}`,
        filename: outputFilename,
        seed: usedSeed,
      });
    }

    // ------------------------------------------------------------------
    // ACTION 3: Commit Inpainted Image Back Over Shot Panel
    // ------------------------------------------------------------------
    if (action === 'commit') {
      const slug = String(body.project || '').trim();
      const shotId = Number(body.shotId);
      const resultBase64 = String(body.resultBase64 || '').trim();

      if (!slug || !Number.isFinite(shotId) || !resultBase64) {
        return NextResponse.json({ error: 'Invalid commit payload' }, { status: 400 });
      }

      const pdir = resolveProjectDir(slug);
      if (!pdir || !fs.existsSync(pdir)) {
        return NextResponse.json({ error: `Project "${slug}" not found` }, { status: 404 });
      }

      const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
      const sb = safeReadJson(sbPath);
      if (!sb || !Array.isArray(sb.shots)) {
        return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
      }

      const shotIdx = sb.shots.findIndex((s: any) => Number(s.shot_id) === shotId);
      if (shotIdx < 0) {
        return NextResponse.json({ error: `Shot #${shotId} not found` }, { status: 404 });
      }

      const shot = sb.shots[shotIdx];
      const panelRel =
        String(shot.panel_image_rel || '').trim() ||
        `storyboard/panels/shot_${String(shotId).padStart(3, '0')}.png`;
      const resolvedPanel = path.resolve(pdir, panelRel);
      if (!resolvedPanel.startsWith(path.resolve(pdir) + path.sep)) {
        return NextResponse.json({ error: 'Invalid panel path' }, { status: 400 });
      }

      fs.mkdirSync(path.dirname(resolvedPanel), { recursive: true });
      if (fs.existsSync(resolvedPanel)) {
        try {
          fs.copyFileSync(resolvedPanel, `${resolvedPanel}.bak.png`);
        } catch {
          // best-effort backup
        }
      }

      const outBuf = decodeDataUrlToBuffer(resultBase64);
      if (outBuf.byteLength < 1000) {
        return NextResponse.json({ error: 'Invalid image data' }, { status: 400 });
      }
      fs.writeFileSync(resolvedPanel, outBuf);

      const updatedShot = {
        ...shot,
        panel_image_rel: panelRel,
        qa_status: undefined,
        qa_score: undefined,
        qa_issues_th: undefined,
        qa_fix_suggestion: undefined,
      };
      sb.shots[shotIdx] = updatedShot;
      sb.updated_at = new Date().toISOString();
      writeJsonAtomic(sbPath, sb);

      return NextResponse.json({
        ok: true,
        panel_image_rel: panelRel,
        shot: updatedShot,
      });
    }

    return NextResponse.json(
      { error: `Unknown action: ${action || '(empty)'}. Expected 'assist', 'run', or 'commit'.` },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Inpaint API error' }, { status: 500 });
  }
}
