import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { resolveProjectDir, safeReadJson, writeJsonAtomic } from '../../../../lib/novelServer';
import { stripThinkingAndExtractJson } from '../../../../lib/promptPlus';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const slug = String(body.project || '').trim();
    const charId = String(body.charId || '').trim();
    const hintTh = String(body.hintTh || '').trim();
    const currentOutfitEn = String(body.currentOutfitEn || '').trim();
    const draftGuidance = body.outfitGuidanceTh !== undefined ? String(body.outfitGuidanceTh || '').trim() : undefined;
    const llmUrlRaw = String(body.llmUrl || process.env.LLM_URL || 'http://127.0.0.1:11434').trim();
    const llmModel = String(body.llmModel || process.env.LLM_MODEL || '').trim();
    const llmApiKey = String(body.llmApiKey || process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir) || !charId) {
      return NextResponse.json({ error: 'Invalid project or charId' }, { status: 400 });
    }

    const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
    const bible = safeReadJson(biblePath);
    if (!bible || !Array.isArray(bible.characters)) {
      return NextResponse.json({ error: 'Bible not found' }, { status: 404 });
    }

    const charIdx = bible.characters.findIndex((c: any) => c && c.id === charId);
    if (charIdx < 0) {
      return NextResponse.json({ error: 'Character not found' }, { status: 404 });
    }
    const ch = bible.characters[charIdx];
    const effectiveGuidance = draftGuidance !== undefined ? draftGuidance : String(bible.outfit_guidance_th || '').trim();

    const sysPrompt = [
      'You are an expert Film Costume Designer & AI Image Prompt Engineer.',
      'Your job is to expand a short Thai/English outfit note into a crystal-clear, cohesive, photorealistic English garment description (`outfit_en`) for a full-body character reference portrait.',
      'STRICT RULES:',
      '1. PRIORITY ORDER: (1) User Outfit Note (exact items to include/remove — if the user removed an item like hiking poles, DO NOT include it!), (2) Story-wide Setting / Activity Guidance, (3) Story Context & Character Occupation/Role. NEVER pick impractical clothes (e.g., short skirts or strapless tops on a mountain hike) based solely on personality adjectives like "seductive" or "shy".',
      '2. COMPLETE GARMENT LAYERING (CRITICAL — prevent bare-shoulder bleed from headshot refs!): Always explicitly specify:',
      '   - TOP & LAYERING: exact garment type, sleeves, collar/neckline, color, fabric (e.g., "fitted dark olive athletic tank top layered under an open lightweight khaki button-up overshirt with rolled-up sleeves"). NEVER write vague phrases like just "hiking clothes" or "casual wear".',
      '   - BOTTOM: exact type, fit, length, pockets/belt, color, fabric (e.g., "fitted charcoal stretch hiking shorts with zippered side pockets and a dark webbing belt").',
      '   - FOOTWEAR: exact shoes/boots/sandals, color, socks if natural (use "flip-flop sandals" instead of "thong sandals").',
      '   - PRACTICAL WORN ACCESSORIES (optional, subtle): e.g., wristwatch, woven bracelet, cap, small crossbody strap — worn ON the body.',
      '3. ZERO FLOATING / DETACHED PROPS: Never write "there are hiking poles as well" or list loose objects beside the person. Omit handheld props unless explicitly requested by the user (and if requested, state exact grip: "holding ... in both hands").',
      '4. ZERO ANATOMY HYPE / BACKGROUND / POSE: Never write "voluptuous", "huge", "massive", "busty", "curvy", facial expressions, studio lighting, or floor/background scenery. Keep strictly to clothing, worn gear, fabric, fit, and colors.',
      '5. Output 1-2 crisp English sentences (28-60 words) ready to paste directly after "Wearing:". Also write a short Thai summary (`summary_th`, 1-2 concise sentences) telling the user what items/colors you chose.',
      'Return ONLY valid JSON (no markdown fences):',
      '{"outfit_en": "...", "summary_th": "..."}',
    ].join('\n');

    const userPrompt = [
      `Novel: ${bible.title || slug} (${bible.genre || ''})`,
      bible.logline_th ? `Logline: ${bible.logline_th}` : '',
      effectiveGuidance ? `Story-wide Wardrobe / Setting Guidance: ${effectiveGuidance}` : '',
      `Character: ${ch.name} (role: ${ch.role || 'supporting'})`,
      ch.description_th ? `Character Description (TH): ${ch.description_th}` : '',
      ch.visual_anchor_en ? `Physical Anchor (EN): ${ch.visual_anchor_en}` : '',
      currentOutfitEn ? `Previous Outfit (EN — refine or replace per User Note below): ${currentOutfitEn}` : '',
      hintTh
        ? `User Outfit Note (HIGHEST PRIORITY — follow strictly, omit anything not desired): ${hintTh}`
        : 'User Outfit Note: (empty — design a realistic, practical, detailed outfit matching the story setting, activity, and character role)',
    ]
      .filter(Boolean)
      .join('\n');

    const cleanBase = llmUrlRaw.replace(/\/+$/, '').replace(/\/v1$/i, '');
    const useOllamaApi = cleanBase.includes(':11434') || cleanBase.toLowerCase().includes('ollama');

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
            num_ctx: 8192,
            num_predict: 450,
            temperature: 0.35,
            top_p: 0.9,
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
          temperature: 0.35,
          max_tokens: 450,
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
    let outfitEn = String(parsed?.outfit_en || parsed?.default_outfit_en || '').trim();
    const summaryTh = String(parsed?.summary_th || '').trim();
    if (!outfitEn) {
      return NextResponse.json({ error: 'LLM ไม่ได้ส่งคำบรรยายชุดกลับมา กรุณาลองอีกครั้ง' }, { status: 502 });
    }
    outfitEn = outfitEn
      .replace(/^wearing\s*:\s*/i, '')
      .replace(/\b(?:rubber\s+)?thong\s+sandals\b/gi, 'flip-flop sandals')
      .trim();

    // Persist immediately while preserving all uploaded_slots locks
    const prevSlots: string[] = Array.isArray(ch.uploaded_slots) ? ch.uploaded_slots : [];
    const oldOutfitBefore = String(ch.default_outfit_en || '').trim();
    bible.characters[charIdx] = {
      ...ch,
      ...(oldOutfitBefore && oldOutfitBefore !== outfitEn ? { previous_default_outfit_en: oldOutfitBefore } : {}),
      default_outfit_en: outfitEn,
      ...(hintTh ? { outfit_hint_th: hintTh } : {}),
      ...(prevSlots.length > 0 ? { uploaded_slots: prevSlots } : {}),
    };
    if (draftGuidance !== undefined) {
      bible.outfit_guidance_th = draftGuidance;
    }
    bible.updated_at = new Date().toISOString();
    writeJsonAtomic(biblePath, bible);

    return NextResponse.json({ ok: true, outfit_en: outfitEn, summary_th: summaryTh, bible });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Enhance outfit failed' }, { status: 500 });
  }
}
