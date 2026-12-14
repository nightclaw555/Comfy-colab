import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getNovelCinemaStylesPath,
  getNovelPersonasPath,
  resolveProjectDir,
  safeReadJson,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import { DEFAULT_CINEMA_STYLES, DEFAULT_CINEMA_STYLE_ID } from '../cinema-styles/route';
import { NovelFramingFocus } from '../../../../types';
import { stripThinkingAndExtractJson } from '../../../../lib/promptPlus';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

function inferGenderLabel(visualAnchor: string, descriptionTh: string): 'boy' | 'girl' | 'male' | 'female' | 'person' {
  const txt = `${visualAnchor || ''} ${descriptionTh || ''}`.toLowerCase();
  if (/\b(?:boy|teenage\s+boy|young\s+boy|schoolboy)\b|เด็กชาย|เด็กผู้ชาย|ลูกชายวัย\s*1[0-7]/.test(txt)) return 'boy';
  if (/\b(?:girl|teenage\s+girl|young\s+girl|schoolgirl)\b|เด็กหญิง|เด็กผู้หญิง|ลูกสาววัย\s*1[0-7]/.test(txt)) return 'girl';
  if (/\b(?:female|woman|mother|lady)\b|หญิง|สาว|แม่|ผู้หญิง/.test(txt)) return 'female';
  if (/\b(?:male|man|husband|fisherman)\b|ชาย|หนุ่ม|พ่อ|ผู้ชาย/.test(txt)) return 'male';
  return 'person';
}

function getStyleDirective(visualStyle: string, mangaSubStyle: string): string {
  if (visualStyle === 'manga') {
    const map: Record<string, string> = {
      webtoon_color:
        'High-budget Korean webtoon / manhwa full-color digital illustration, cel-shaded skin gradients, luminous rim lighting, crisp lineart, cinematic framing',
      seinen_bw:
        'Japanese seinen manga illustration, crisp black ink lineart, dramatic screentone shading, expressive hatching, high-contrast monochrome comic art',
      anime_25d:
        'Semi-realistic 2.5D anime feature film still, painterly subsurface skin shading, expressive detailed eyes, rich atmospheric depth of field',
      dark_fantasy_comic:
        'Dark fantasy graphic novel illustration, heavy moody ink shadows, textured brushwork, intense dramatic perspective',
    };
    return map[mangaSubStyle] || map.webtoon_color;
  }
  return 'Photorealistic cinematic film still, live-action 35mm cinema quality, realistic human skin texture, natural fabric folds, volumetric atmospheric lighting, shallow depth of field';
}

function getIntensityDirective(intensity: string): string {
  if (intensity === 'explicit') {
    return 'Uncensored mature cinematic storytelling: if the scene specifies nudity, partial undressing, or explicit intimacy, describe bare bodies and clothing state faithfully and naturally in keyframe_prompt_en without censoring; if characters are clothed, describe their exact clothing accurately.';
  }
  if (intensity === 'sensual') {
    return 'Sensual, romantic, emotionally charged cinematography without explicit nudity.';
  }
  return 'Tasteful SFW dramatic cinematography.';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body.project || '').trim();
    const shotId = Number(body.shotId);
    const instruction = String(body.instruction || '').trim();
    const shotDraft = body.shotDraft && typeof body.shotDraft === 'object' ? body.shotDraft : null;

    const llmUrl = String(body.llmUrl || process.env.LLM_URL || '').trim();
    const llmModel = String(body.llmModel || process.env.LLM_MODEL || 'qwen4-35b-a3b-uncensored').trim();
    const llmApiKey = String(body.llmApiKey || process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();
    const directorPersonaId = String(body.directorPersonaId || '').trim();
    const reqTemp = typeof body.llmTemperature === 'number' ? body.llmTemperature : undefined;
    const reqCinemaStyleId = String(body.cinemaStyleId || '').trim();

    if (!slug || !Number.isFinite(shotId)) {
      return NextResponse.json({ error: 'Invalid project or shotId' }, { status: 400 });
    }
    if (!llmUrl) {
      return NextResponse.json(
        { error: 'กรุณาตั้งค่า AI LLM Endpoint (Qwen4 หรือ OpenRouter) ในแถบเชื่อมต่อก่อนใช้ Re-Prompt ครับ' },
        { status: 400 }
      );
    }

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: `Project "${slug}" not found` }, { status: 404 });
    }

    const projMeta = safeReadJson(path.join(pdir, 'project.json')) || {};
    const bible = safeReadJson(path.join(pdir, 'bible', 'novel_bible.json')) || {};
    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const sb = safeReadJson(sbPath);
    if (!sb || !Array.isArray(sb.shots)) {
      return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
    }

    const shotIdx = sb.shots.findIndex((s: any) => Number(s.shot_id) === shotId);
    if (shotIdx < 0) {
      return NextResponse.json({ error: `Shot #${shotId} not found` }, { status: 404 });
    }

    const prevShot = shotIdx > 0 ? sb.shots[shotIdx - 1] : null;
    const baseShot = sb.shots[shotIdx];
    const effectiveShot = {
      ...baseShot,
      ...(shotDraft
        ? {
            title: shotDraft.title ?? baseShot.title,
            thai_story_beat: shotDraft.thai_story_beat ?? baseShot.thai_story_beat,
            character_ids: Array.isArray(shotDraft.character_ids)
              ? shotDraft.character_ids
              : baseShot.character_ids,
            location_id: shotDraft.location_id ?? baseShot.location_id,
            shot_type: shotDraft.shot_type ?? baseShot.shot_type,
            camera_angle: shotDraft.camera_angle ?? baseShot.camera_angle,
            camera_movement: shotDraft.camera_movement ?? baseShot.camera_movement,
            mood: shotDraft.mood ?? baseShot.mood,
            framing_focus: shotDraft.framing_focus ?? baseShot.framing_focus,
            lighting_lock_en: shotDraft.lighting_lock_en ?? baseShot.lighting_lock_en,
            keyframe_prompt_en: shotDraft.keyframe_prompt_en ?? baseShot.keyframe_prompt_en,
            negative_prompt_en: shotDraft.negative_prompt_en ?? baseShot.negative_prompt_en,
            motion_prompt_en: shotDraft.motion_prompt_en ?? baseShot.motion_prompt_en,
            dialogue_or_narration_th: shotDraft.dialogue_or_narration_th ?? baseShot.dialogue_or_narration_th,
          }
        : {}),
    };

    const allChars: any[] = Array.isArray(bible.characters) ? bible.characters : [];
    const allLocs: any[] = Array.isArray(bible.locations) ? bible.locations : [];
    const charById = new Map<string, any>(allChars.map((c) => [String(c.id), c]));
    const activeCharIds: string[] = Array.isArray(effectiveShot.character_ids) ? effectiveShot.character_ids : [];

    const activeCharactersPayload = activeCharIds
      .map((cid) => {
        const c = charById.get(String(cid));
        if (!c) return null;
        const gender = inferGenderLabel(c.visual_anchor_en || '', c.description_th || '');
        return {
          id: c.id,
          name: c.name,
          role: c.role || 'supporting',
          ref_mode: c.skip_ref ? 'text_only_extra' : 'master_face_ref',
          gender,
          visual_anchor_en: c.visual_anchor_en || '',
          default_outfit_en: c.default_outfit_en || 'casual everyday attire',
        };
      })
      .filter(Boolean);

    const activeLoc = allLocs.find((l) => String(l.id) === String(effectiveShot.location_id)) || null;

    // Optional persona hint
    let personaText = '';
    if (directorPersonaId) {
      const personasRaw = safeReadJson(getNovelPersonasPath());
      const list = Array.isArray(personasRaw?.personas)
        ? personasRaw.personas
        : Array.isArray(personasRaw)
        ? personasRaw
        : [];
      const found = list.find((p: any) => String(p?.id) === directorPersonaId);
      if (found?.system_persona) {
        personaText = String(found.system_persona).trim();
      }
    }

    // Active Cinematography Style guidance (falls back to built-in defaults if _cinema_styles.json hasn't been created yet)
    const cinemaStyleId = reqCinemaStyleId || String(projMeta.cinema_style_id || DEFAULT_CINEMA_STYLE_ID).trim();
    const cinemaRaw = safeReadJson(getNovelCinemaStylesPath());
    const savedCinemaList: any[] = Array.isArray(cinemaRaw?.styles)
      ? cinemaRaw.styles
      : Array.isArray(cinemaRaw)
      ? cinemaRaw
      : [];
    const activeCinemaStyle =
      savedCinemaList.find((s: any) => String(s?.id) === cinemaStyleId) ||
      DEFAULT_CINEMA_STYLES.find((s) => s.id === cinemaStyleId) ||
      DEFAULT_CINEMA_STYLES.find((s) => s.id === DEFAULT_CINEMA_STYLE_ID) ||
      DEFAULT_CINEMA_STYLES[0];
    const cinemaStyleBlock = activeCinemaStyle
      ? [
          `Cinematography & Directing Style (${activeCinemaStyle.name} — ${activeCinemaStyle.director_ref}):`,
          activeCinemaStyle.shot_grammar_prompt,
          Array.isArray(activeCinemaStyle.preferred_inserts) && activeCinemaStyle.preferred_inserts.length > 0
            ? `Signature Artistic Framings: ${activeCinemaStyle.preferred_inserts.join('; ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const visualStyle = String(projMeta.visual_style || bible.visual_style || 'realistic');
    const mangaSubStyle = String(projMeta.manga_sub_style || bible.manga_sub_style || 'webtoon_color');
    const intensity = String(projMeta.intensity || 'sfw');
    const styleDir = String(bible.visual_style_prompt || getStyleDirective(visualStyle, mangaSubStyle));
    const isGroup = activeCharIds.length >= 4;
    const isMulti = activeCharIds.length >= 2;
    const targetWordRange = isGroup ? '150-220 words' : isMulti ? '115-175 words' : '95-155 words';

    const systemPrompt = [
      'You are an elite Film Storyboard Visual Prompt Architect & 3D Camera Continuity Fixer.',
      personaText ? `Director Persona Guidance:\n${personaText}` : '',
      cinemaStyleBlock,
      'Your task is to REWRITE and FIX a single storyboard shot prompt (`keyframe_prompt_en`, plus updated `negative_prompt_en`, `motion_prompt_en`, `shot_type`, `camera_angle`, `framing_focus`, and `character_ids` if needed) so image generation (Qwen-Image 2.1 / MiniMax-H3 / FLUX) renders the exact intended scene accurately with ZERO cloned heads/people, ZERO impossible 3D camera geometry, ZERO outfit bleed, and ZERO anatomy distortion.',
      'CRITICAL RULES:',
      '1. USER CORRECTION HAS HIGHEST PRIORITY: If the user gave a specific fix instruction (in Thai or English), obey it 100% and eliminate the problem they described.',
      `2. TARGET LENGTH & SINGLE FROZEN MOMENT: Write \`keyframe_prompt_en\` in crisp photographic English (${targetWordRange} for \`full_scene\`, or 65-130 crisp macro/poetic words when \`framing_focus\` is \`face_ecu\`, \`body_detail\`, or \`object_atmosphere\`) with ZERO Thai text. Depict ONE single frozen physical instant (never chain 3-4 sequential actions into one still frame).`,
      '2B. FRAMING FOCUS & ARTISTIC MACRO/ECU SHOTS (WHEN REQUESTED OR FITTING THE CINEMA STYLE):',
      '   - `framing_focus` MUST be one of: `"full_scene"` | `"face_ecu"` | `"body_detail"` | `"object_atmosphere"`.',
      '   - `"face_ecu"`: Extreme Close-up tightly framing eyes, eyelashes, tears, lips, or jawline/cheek micro-emotion (`shot_type` = `"Extreme Close-up (ECU)"`). Tag the character ONCE with `[char_id]` and describe razor-thin macro depth of field.',
      '   - `"body_detail"`: Macro Body Detail focusing ONLY on fingers, hands, wrists, arms, shoulders, collarbone, neck, waist, legs, or bare feet (`shot_type` = `"Macro Body Detail"`). Tag the owner ONCE with `[char_id]`, explicitly state that their face and head are intentionally cropped out of frame, and describe skin texture, visible sleeve/garment edge, and tactile contact.',
      '   - `"object_atmosphere"`: Symbolic Insert / Atmospheric Cutaway with NO people in frame (`shot_type` = `"Symbolic Insert"` or `"Silhouette / Shadow"`, and set `character_ids: []` when converting to pure object/atmosphere without any person).',
      '   - For `"Frame-within-Frame"`, `"Reflection Shot"`, `"Top-Down Overhead"`, `"Low-Floor / Worm\'s-Eye"`, or `"POV Subjective"`, keep `framing_focus: "full_scene"` (or `"body_detail"` if only hands/feet are visible).',
      '3. STRICT 3D CAMERA LINE-OF-SIGHT & OCCLUSION PHYSICS (CRITICAL):',
      '   - OCCLUDED / REAR-VIEW / BURIED FACES: If a character is seen from behind, in Over-the-Shoulder foreground, or has their face buried against someone\'s chest/shoulder, NEVER describe their eyes, facial expression, mouth, or gaze! Describe ONLY the back of their head, hair, neck, shoulders, and clothing — describing an occluded face causes image models to clone a second head or twist necks backwards.',
      '   - PHONES, SCREENS, BOOKS & PHOTO FRAMES (ONE SIDE ONLY): A single camera CANNOT see both the holder\'s face from the front AND the contents of the screen/page/photo they are looking at! Choose ONE: (a) Front reaction shot showing their face + ONLY the plain solid matte dark back casing/backing facing the camera (zero image on the back; NEVER describe what is displayed on screen/photo); OR (b) Over-the-Shoulder (OTS) / POV insert from behind showing the front screen/photo facing the camera naturally (holder\'s face hidden or blurred profile only).',
      '   - VEHICLES (CARS / TAXIS / VANS — SAFE CINEMA ANGLES ONLY): All standard car seats face FORWARD in the same direction! NEVER place a driver seen from behind holding the steering wheel AND a back-seat passenger seen from the front; NEVER put a rearview mirror behind a back-seat passenger; NEVER describe the driver BOTH in a rearview mirror reflection AND in their seat; NEVER shoot from inside the back seat outward through an open rear door. Use ONLY: (a) Front dashboard/windshield looking straight back into cabin (front row in foreground facing forward, rear row cleanly behind facing the SAME forward direction), OR (b) Tight chest-up side-window profile / exterior shot from outside the car.',
      '4. ONE `[char_id]` PER CHARACTER & STRICT GENDER/OUTFIT ISOLATION:',
      '   - Tag EVERY visible character with their exact `[char_id]` ONCE at introduction (NEVER repeat `[char_id]` twice and NEVER write `<image1>` or `<Picture 1>` yourself). NEVER refer to the same character using an untagged generic noun (`her son`, `the boy`, `the woman`) BEFORE introducing their `[char_id]`, or the model will spawn a duplicate person!',
      '   - Write EACH character in their OWN clearly separated sentence stating: `[char_id]` -> exact age/gender (`man`/`woman`/`boy`/`girl`) -> exact frame placement -> exact clothing / partial-undressing / nudity state -> grounded pose -> ONLY visible facial/head details.',
      '   - Keep male and female clothing descriptions strictly isolated inside their respective character sentences. Use `default_outfit_en` as baseline when clothed unless the story beat or user instruction specifies another outfit, partial undressing, or nudity.',
      '   - PARTIAL UNDRESSING vs FULL NUDITY & ANATOMICAL GARMENT PLACEMENT: Describe the exact clothing state directly in `keyframe_prompt_en`. If a skirt/dress is lifted up or a shirt stays on while pants are pulled down, state that exact state clearly (NEVER force completely naked when clothes stay partially on, NEVER leave a man\'s pants pulled up during sexual penetration, and NEVER place skirts/underwear on elbows or arms — lower garments only rest at waist/hips/thighs/knees/ankles/floor!). Use `flip-flop sandals` instead of `thong sandals`.',
      '5. SPATIAL BLOCKING, STANCE, LIMBS & PROPORTIONS:',
      '   - State exact frame placement & depth for every character (far left, center-left, center-right, far right, foreground, midground, background — note: NEVER put spacing gaps between actively intimate partners!).',
      isGroup
        ? '   - GROUP SCENE (4+ CHARACTERS): Use wider framing (Wide Shot / Medium Wide / Ensemble) and lay out every character clearly left-to-right and foreground-to-background with clean spacing so no faces merge or overlap. Place `ref_locked` main characters in clearer focus and `text_only_extra` supporting characters naturally in their scene positions.'
        : '',
      '   - SEATED AT TABLES / DESKS / COUNTERS (LOWER-BODY OCCLUSION): Whenever a character sits behind a solid table, desk, or counter, NEVER describe their shoes, heels, pumps, sneakers, socks, or lower legs — describing hidden footwear forces the image model to clip/embed the character through the table or pull their legs out sideways.',
      '   - ZERO OFF-FRAME / UNSEEN HANDS: NEVER write "unseen hands from off-frame" or "off-frame arms gripping" in a Medium or Wide shot! Anyone holding, escorting, or supporting a character MUST be visibly placed inside the frame with their full body, left/right position, outfit, and arms connected to their own shoulders.',
      '   - SLEEPING / UNCONSCIOUS EYE-STATE LOCK & HAIRSTYLE CONTINUITY: If the story beat says a character is asleep, unconscious, or has eyes closed (หลับ/สลบ/หลับตา), ALWAYS explicitly write "eyes completely closed" so open-eyed reference portraits never open their eyes! Keep each character\'s exact hairstyle & hair color identical to their reference/previous shot (avoid writing "reddish-brown eyes" which bleeds red dye onto black hair). For crowd scenes, space background bodies cleanly apart in soft focus so limbs never tangle.',
      '   - Explicitly state accurate relative heights and natural proportions matching perspective depth.',
      '6. NATURAL ANATOMY — NO BUST/CURVE AMPLIFICATION: NEVER use exaggerated hype words (`voluptuous`, `large breasts`, `large bust`, `prominent breasts`, `huge`, `massive`, `busty`, `oversized`). Describe natural realistic body proportions matching the character reference.',
      '7. STRICT 100% CANDID CINEMA & NATURAL 3D INTERACTION / INTIMATE BLOCKING (ZERO CAMERA STARING — NEVER CHEAT FACES OUTWARD — ZERO HIP GAP): Characters are completely unaware of the camera and NEVER look at, glance at, or turn outward toward the lens! During conversation, embrace, struggle, or intimate/sex acts, orient partners naturally TOWARD EACH OTHER in authentic 3D physical space (true side-profile two-shot, 3/4 diagonal, over-the-shoulder, or rear view) so torsos, hips, and limbs align naturally — NEVER twist both partners\' faces/chests outward toward the camera just to show both faces (their identity stays locked across side/3-4/back angles via our multi-view character turnaround sheets). Always specify explicit off-camera gaze targets.',
      '7B. EXACT PELVIS/WAIST FLUSH CONTACT IN SEXUAL POSITIONS (ZERO FLOATING GAP): During active intercourse/penetration, NEVER leave an air gap between partners! Explicitly state: (a) Between-the-legs / front-facing (missionary, reclining, table-edge): the man\'s hips and waist are positioned deeply between her parted thighs with his pelvis pressed FLUSH directly against her groin/vulva (zero gap); (b) From-behind / rear-entry (doggy-style, bent over bed/table/sofa, standing behind): the man\'s waist, lower abdomen, and pelvis are pressed FLUSH and tightly sealed directly against her buttocks and rear groin (zero gap), hands gripping her hips tightly along the same 3D axis; (c) Riding / on-top: her pelvis sits FLUSH directly down onto his pelvis/groin with zero gap.',
      `8. Visual Style: ${styleDir}`,
      `9. Content Tone: ${getIntensityDirective(intensity)}`,
      'Return ONLY valid JSON (no markdown fences, no commentary) matching:',
      '{',
      '  "keyframe_prompt_en": "Rewritten detailed English still-frame prompt",',
      '  "negative_prompt_en": "Tailored English negative prompt preventing the fixed issue + bad proportions + outfit swap",',
      '  "motion_prompt_en": "Updated Phase 3 English motion choreography matching the new keyframe",',
      '  "shot_type": "Wide Establishing | Medium Shot | Medium Close-up | Close-up | Extreme Close-up (ECU) | Macro Body Detail | Symbolic Insert | Over-the-Shoulder | Frame-within-Frame | Reflection Shot | Silhouette / Shadow | Top-Down Overhead | Low-Floor / Worm\'s-Eye | POV Subjective",',
      '  "camera_angle": "e.g. Eye-level | Low-angle | High-angle | Top-down overhead | Worm\'s-eye | Dutch angle | Three-quarter side angle",',
      '  "framing_focus": "full_scene | face_ecu | body_detail | object_atmosphere",',
      '  "character_ids": ["optional_updated_char_ids_e.g._empty_for_object_atmosphere"],',
      '  "summary_th": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าแก้ Prompt ตรงไหนบ้าง"',
      '}',
    ]
      .filter(Boolean)
      .join('\n');

    const userPrompt = [
      `Shot #${effectiveShot.shot_id} (${effectiveShot.shot_code || ''}) — Title: ${effectiveShot.title || ''}`,
      `Thai Story Beat: ${effectiveShot.thai_story_beat || ''}`,
      effectiveShot.dialogue_or_narration_th ? `Dialogue/Narration: ${effectiveShot.dialogue_or_narration_th}` : '',
      `Framing Focus: ${effectiveShot.framing_focus || 'full_scene'} | Mood: ${effectiveShot.mood || ''}`,
      `Lighting Lock: ${effectiveShot.lighting_lock_en || ''}`,
      `Current Shot Type / Angle: ${effectiveShot.shot_type || 'Medium Shot'} / ${effectiveShot.camera_angle || 'Eye-level'}`,
      prevShot
        ? `Previous Shot Continuity Context (#${prevShot.shot_id}): location_id="${prevShot.location_id || ''}", beat="${prevShot.thai_story_beat || ''}"`
        : '',
      `Location:\n${JSON.stringify(activeLoc || { id: effectiveShot.location_id, name: 'Scene location' }, null, 2)}`,
      `Active Characters & Baseline Outfits (STRICTLY RESPECT GENDER & KEEP EACH CHARACTER'S OUTFIT ISOLATED):\n${JSON.stringify(activeCharactersPayload, null, 2)}`,
      `Previous (broken/weak) keyframe_prompt_en:\n${effectiveShot.keyframe_prompt_en || '(empty)'}`,
      instruction
        ? `USER FIX INSTRUCTION (FOLLOW STRICTLY):\n${instruction}`
        : 'USER FIX INSTRUCTION:\nRewrite this shot prompt cleanly to fix any outfit/gender confusion, improve spatial blocking/standing posture/limb placement/proportions (+30% richer physical detail), and keep every character strictly locked to their own gender-appropriate wardrobe and reference proportions.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const cleanBase = llmUrl
      .replace(/\/+$/, '')
      .replace(/\/v1\/chat\/completions$/i, '')
      .replace(/\/v1$/i, '');

    const isOpenRouter = cleanBase.includes('openrouter.ai');
    if (isOpenRouter && !llmApiKey) {
      return NextResponse.json(
        { error: 'กรุณาใส่ OpenRouter API Key ในหน้า Settings ก่อนใช้งาน Re-Prompt ครับ' },
        { status: 400 }
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (llmApiKey) {
      headers['Authorization'] = `Bearer ${llmApiKey}`;
    }
    if (isOpenRouter) {
      headers['HTTP-Referer'] = 'https://comfy.ayaigaldie.site';
      headers['X-Title'] = 'ComfyUI Novel Storyboard Re-Prompt';
    }

    // Optionally load the previously rendered panel image so Vision-enabled LLMs (Qwen4 + mmproj) can inspect actual visual defects
    let panelDataUrl: string | null = null;
    try {
      const panelRel =
        String(effectiveShot.panel_image_rel || '').trim() ||
        `storyboard/panels/shot_${String(shotId).padStart(3, '0')}.png`;
      const resolvedPanel = path.resolve(pdir, panelRel);
      if (resolvedPanel.startsWith(pdir + path.sep) && fs.existsSync(resolvedPanel)) {
        const st = fs.statSync(resolvedPanel);
        if (st.isFile() && st.size > 5000 && st.size <= 8 * 1024 * 1024) {
          const ext = path.extname(resolvedPanel).toLowerCase();
          const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
          const b64 = fs.readFileSync(resolvedPanel).toString('base64');
          panelDataUrl = `data:${mime};base64,${b64}`;
        }
      }
    } catch {
      panelDataUrl = null;
    }

    const effectiveTemp = Math.max(0.15, Math.min(0.65, reqTemp !== undefined ? reqTemp : 0.35));
    const buildLlmPayload = (withVision: boolean): Record<string, any> => {
      const userContent: any =
        withVision && panelDataUrl
          ? [
              { type: 'image_url', image_url: { url: panelDataUrl } },
              {
                type: 'text',
                text:
                  userPrompt +
                  '\n\nATTACHED RENDERED IMAGE INSPECTION (VISION): The previously rendered image for this shot is attached above. ' +
                  'Visually inspect what actually went wrong (e.g. character staring at the camera instead of candid acting, both partners twisting outward toward the lens instead of facing each other, floating air gap between waist/pelvis and partner\'s groin/buttocks in intimate poses, cloned heads/limbs, wrong clothing, or proportion drift) and rewrite `keyframe_prompt_en` to fix EVERY defect you observe while obeying the user fix instruction.',
              },
            ]
          : userPrompt;
      const payload: Record<string, any> = {
        model: llmModel || (isOpenRouter ? 'thedrummer/cydonia-24b-v4.1' : 'qwen4-35b-a3b-uncensored'),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: effectiveTemp,
        top_p: 0.88,
        max_tokens: isGroup ? 2200 : 1800,
        stream: false,
      };
      if (!isOpenRouter || payload.model.includes('thinking')) {
        payload.reasoning_effort = 'off';
      }
      return payload;
    };

    let usedVision = Boolean(panelDataUrl);
    let upstream = await fetch(`${cleanBase}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildLlmPayload(usedVision)),
      cache: 'no-store',
    });

    let data = await upstream.json().catch(() => ({}));
    // Automatic text-only fallback if the LLM server has Vision disabled or model does not support image_url
    if (!upstream.ok && usedVision) {
      usedVision = false;
      upstream = await fetch(`${cleanBase}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildLlmPayload(false)),
        cache: 'no-store',
      });
      data = await upstream.json().catch(() => ({}));
    }

    if (!upstream.ok) {
      const msg =
        data?.detail ||
        data?.error?.message ||
        data?.error ||
        `LLM upstream error (HTTP ${upstream.status})`;
      return NextResponse.json({ error: msg }, { status: upstream.status });
    }

    const rawContent = String(data?.choices?.[0]?.message?.content || '');
    const parsed = stripThinkingAndExtractJson<{
      keyframe_prompt_en?: string;
      negative_prompt_en?: string;
      motion_prompt_en?: string;
      shot_type?: string;
      camera_angle?: string;
      framing_focus?: string;
      character_ids?: string[];
      summary_th?: string;
    }>(rawContent);

    if (!parsed || !parsed.keyframe_prompt_en || parsed.keyframe_prompt_en.trim().length < 30) {
      return NextResponse.json(
        { error: 'AI ส่งรูปแบบ Prompt กลับมาไม่สมบูรณ์ กรุณากด Re-Prompt อีกครั้งครับ' },
        { status: 502 }
      );
    }

    const validFocuses: NovelFramingFocus[] = ['full_scene', 'face_ecu', 'body_detail', 'object_atmosphere'];
    const rawFocus = String(parsed.framing_focus || '').trim().toLowerCase() as NovelFramingFocus;
    const nextFramingFocus: NovelFramingFocus = validFocuses.includes(rawFocus)
      ? rawFocus
      : (effectiveShot.framing_focus as NovelFramingFocus) || 'full_scene';

    const validCharSet = new Set(allChars.map((c) => String(c.id)));
    const nextCharIds =
      nextFramingFocus === 'object_atmosphere' && Array.isArray(parsed.character_ids)
        ? parsed.character_ids.filter((id) => validCharSet.has(String(id)))
        : Array.isArray(parsed.character_ids) && parsed.character_ids.length > 0
        ? parsed.character_ids.filter((id) => validCharSet.has(String(id)))
        : effectiveShot.character_ids;

    // Merge updated fields back into storyboard.json
    const updatedShot = {
      ...effectiveShot,
      character_ids: nextCharIds,
      keyframe_prompt_en: parsed.keyframe_prompt_en.trim(),
      negative_prompt_en:
        (parsed.negative_prompt_en && parsed.negative_prompt_en.trim()) || effectiveShot.negative_prompt_en,
      motion_prompt_en:
        (parsed.motion_prompt_en && parsed.motion_prompt_en.trim()) || effectiveShot.motion_prompt_en,
      shot_type: (parsed.shot_type && parsed.shot_type.trim()) || effectiveShot.shot_type,
      camera_angle: (parsed.camera_angle && parsed.camera_angle.trim()) || effectiveShot.camera_angle,
      framing_focus: nextFramingFocus,
    };

    sb.shots[shotIdx] = updatedShot;
    sb.updated_at = new Date().toISOString();
    writeJsonAtomic(sbPath, sb);

    return NextResponse.json({
      ok: true,
      shot: updatedShot,
      used_vision: usedVision,
      summary_th: (parsed.summary_th || 'เขียน Prompt ใหม่และบันทึกเรียบร้อยแล้ว').trim(),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Re-prompt failed' }, { status: 500 });
  }
}
