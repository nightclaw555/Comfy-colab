import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { resolveProjectDir, safeReadJson, writeJsonAtomic } from '../../../../lib/novelServer';
import { stripThinkingAndExtractJson } from '../../../../lib/promptPlus';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

function getWearState(rawEntry: string): { baseId: string; state: 'full' | 'partial' | 'nude' } {
  const raw = String(rawEntry || '').trim();
  if (!raw) return { baseId: 'default', state: 'full' };
  const low = raw.toLowerCase();
  if (low.includes(':')) {
    const [b, st] = raw.split(':', 2);
    const stLow = (st || '').trim().toLowerCase();
    if (stLow === 'nude' || stLow === 'naked' || stLow === 'undressed') return { baseId: b.trim(), state: 'nude' };
    if (stLow === 'partial') return { baseId: b.trim(), state: 'partial' };
    return { baseId: b.trim(), state: 'full' };
  }
  if (/\b(?:nude|naked|undressed|unclothed)\b/.test(low)) return { baseId: '', state: 'nude' };
  if (low === 'partial') return { baseId: 'default', state: 'partial' };
  return { baseId: raw, state: 'full' };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const slug = String(body.project || '').trim();
    const charId = String(body.charId || '').trim();
    const llmUrlRaw = String(body.llmUrl || process.env.LLM_URL || 'http://127.0.0.1:11434').trim();
    const llmModel = String(body.llmModel || process.env.LLM_MODEL || '').trim();
    const llmApiKey = String(body.llmApiKey || process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir) || !charId) {
      return NextResponse.json({ error: 'Invalid project or charId' }, { status: 400 });
    }

    const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const bible = safeReadJson(biblePath);
    const sb = safeReadJson(sbPath);
    if (!bible || !Array.isArray(bible.characters) || !sb || !Array.isArray(sb.shots)) {
      return NextResponse.json({ error: 'Bible or storyboard not found' }, { status: 404 });
    }

    const charIdx = bible.characters.findIndex((c: any) => c && c.id === charId);
    if (charIdx < 0) {
      return NextResponse.json({ error: 'Character not found' }, { status: 404 });
    }
    const ch = bible.characters[charIdx];
    const newOutfitEn = String(body.newOutfitEn || ch.default_outfit_en || '').trim();
    const oldOutfitEn = String(body.oldOutfitEn || ch.previous_default_outfit_en || '').trim();
    if (!newOutfitEn) {
      return NextResponse.json({ error: 'ตัวละครนี้ยังไม่มี Default Outfit (EN)' }, { status: 400 });
    }

    const sceneOutfitIds = new Set(
      (Array.isArray(sb.scene_outfits) ? sb.scene_outfits : [])
        .map((o: any) => String(o?.outfit_id || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const targetShots = sb.shots.filter((s: any) => {
      if (!s || !Array.isArray(s.character_ids) || !s.character_ids.includes(charId)) return false;
      const kp = String(s.keyframe_prompt_en || '').trim();
      if (!kp) return false;
      const rawW = (s.wardrobe && typeof s.wardrobe === 'object' ? s.wardrobe[charId] : '') || '';
      const { baseId, state } = getWearState(String(rawW));
      if (state === 'nude') return false;
      const baseLow = baseId.toLowerCase();
      // Skip distinct registered scene outfits (e.g., white ritual dress, student uniform)
      if (baseLow && baseLow !== 'default' && baseLow !== `${charId.toLowerCase()}__default` && sceneOutfitIds.has(baseLow)) {
        return false;
      }
      return true;
    });

    if (targetShots.length === 0) {
      return NextResponse.json({
        ok: true,
        updatedCount: 0,
        scannedCount: 0,
        updatedShotIds: [],
        message: 'ไม่พบช็อตที่ใช้ชุดหลักของตัวละครนี้',
      });
    }

    const cleanBase = llmUrlRaw.replace(/\/+$/, '').replace(/\/v1$/i, '');
    const useOllamaApi = cleanBase.includes(':11434') || cleanBase.toLowerCase().includes('ollama');

    const sysPrompt = [
      'You are a Film Continuity Editor performing SURGICAL wardrobe replacement inside storyboard image prompts.',
      `Target Character: [${charId}] (${ch.name || charId})`,
      oldOutfitEn ? `OLD Outfit to REMOVE completely: ${oldOutfitEn}` : 'OLD Outfit: any previous/mismatched default outfit words belonging ONLY to this character.',
      `NEW Locked Default Outfit: ${newOutfitEn}`,
      'STRICT RULES:',
      '1. ONLY update clothing/footwear descriptions belonging to `' + `[${charId}]` + '`. NEVER change any OTHER character\'s outfit, pose, gaze, face, camera angle, framing, lighting, location, or `[char_id]` tags!',
      '2. COMPLETELY REMOVE conflicting old outfit terms (e.g., old colors, old shirts, old skirts) belonging to `' + `[${charId}]` + '` so the model NEVER blends two outfits together.',
      '3. PRESERVE the exact physical wear state: if `wear_state` is `partial` (or the prompt describes disheveled/damp/sweat-soaked/pulled-up/pulled-down/askew clothes), adapt the NEW outfit to that same state naturally (e.g., knit tops pull askew/up instead of "unbuttoned", opaque fabrics darken with sweat instead of "translucent"). Respect realistic underwear layering (women: plain bra + panties unless braless/no panties stated; men: plain briefs/boxers only).',
      '4. Do NOT add floating/detached props. Do NOT copy ALL-CAPS headers. Keep English only (zero Thai text).',
      'Return ONLY valid JSON matching:',
      '{"updates": [{"shot_id": 1, "keyframe_prompt_en": "...", "motion_prompt_en": "...optional unchanged or updated..."}]}',
    ].join('\n');

    // Write backup before modifying storyboard.json
    const bakPath = path.join(pdir, 'storyboard', 'storyboard.before_sync_outfit.bak.json');
    try {
      fs.copyFileSync(sbPath, bakPath);
    } catch {
      // ignore backup error
    }

    const batchSize = 5;
    const updatedShotIds: number[] = [];

    for (let i = 0; i < targetShots.length; i += batchSize) {
      const batch = targetShots.slice(i, i + batchSize);
      const payloadShots = batch.map((s: any) => {
        const rawW = (s.wardrobe && typeof s.wardrobe === 'object' ? s.wardrobe[charId] : '') || '';
        const { state } = getWearState(String(rawW));
        return {
          shot_id: s.shot_id,
          wear_state: state,
          keyframe_prompt_en: String(s.keyframe_prompt_en || ''),
          motion_prompt_en: String(s.motion_prompt_en || ''),
        };
      });

      const userPrompt = `Update ONLY [${charId}]'s outfit in these ${payloadShots.length} shot(s):\n${JSON.stringify(payloadShots, null, 2)}`;

      let rawContent = '';
      if (useOllamaApi) {
        const res = await fetch(`${cleanBase}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            model: llmModel || 'gemma4:12b',
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: userPrompt },
            ],
            stream: false,
            think: false,
            keep_alive: '45s',
            format: 'json',
            options: {
              num_ctx: 12288,
              num_predict: 3000,
              temperature: 0.15,
              top_p: 0.85,
            },
          }),
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return NextResponse.json(
            { error: json?.error || `Ollama error (HTTP ${res.status})` },
            { status: res.status }
          );
        }
        rawContent = String(json?.message?.content || '');
      } else {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (llmApiKey) headers.Authorization = `Bearer ${llmApiKey}`;
        const res = await fetch(`${cleanBase}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: llmModel || undefined,
            messages: [
              { role: 'system', content: sysPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.15,
            max_tokens: 3000,
            response_format: { type: 'json_object' },
          }),
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return NextResponse.json(
            { error: json?.detail || json?.error?.message || json?.error || `LLM error (HTTP ${res.status})` },
            { status: res.status }
          );
        }
        rawContent = String(json?.choices?.[0]?.message?.content || '');
      }

      const parsed = stripThinkingAndExtractJson(rawContent);
      const updates: any[] = Array.isArray(parsed?.updates) ? parsed.updates : [];
      for (const u of updates) {
        const sid = Number(u?.shot_id);
        const newKp = String(u?.keyframe_prompt_en || '').trim();
        if (!sid || !newKp) continue;
        const shotObj = sb.shots.find((s: any) => Number(s.shot_id) === sid);
        if (!shotObj) continue;
        // Safety guard: only accept if the character tag is still present
        if (!newKp.includes(`[${charId}]`)) continue;
        const changed = newKp !== String(shotObj.keyframe_prompt_en || '').trim();
        shotObj.keyframe_prompt_en = newKp;
        if (typeof u?.motion_prompt_en === 'string' && u.motion_prompt_en.trim()) {
          shotObj.motion_prompt_en = u.motion_prompt_en.trim();
        }
        if (changed && !updatedShotIds.includes(sid)) {
          updatedShotIds.push(sid);
        }
      }
    }

    sb.updated_at = new Date().toISOString();
    writeJsonAtomic(sbPath, sb);

    // Clear previous_default_outfit_en after successful sync
    if (bible.characters[charIdx].previous_default_outfit_en) {
      delete bible.characters[charIdx].previous_default_outfit_en;
      bible.updated_at = new Date().toISOString();
      writeJsonAtomic(biblePath, bible);
    }

    return NextResponse.json({
      ok: true,
      updatedCount: updatedShotIds.length,
      scannedCount: targetShots.length,
      updatedShotIds,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Sync outfit failed' }, { status: 500 });
  }
}
