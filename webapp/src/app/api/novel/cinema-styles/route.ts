import { NextRequest, NextResponse } from 'next/server';
import {
  getNovelCinemaStylesPath,
  safeReadJson,
  sanitizeSlug,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import { NovelCinemaStyle } from '../../../../types';

export const dynamic = 'force-dynamic';

export const DEFAULT_CINEMA_STYLE_ID = 'classic_balanced';

export const DEFAULT_CINEMA_STYLES: NovelCinemaStyle[] = [
  {
    id: 'wong_kar_wai',
    name: '🎞️ หว่องกาไว / ศิลปะอารมณ์ลึก',
    director_ref: 'Wong Kar-wai • Christopher Doyle',
    description_th:
      'มุมมองแอบมองผ่านกรอบประตู ม่าน กระจกเงา และเงาสะท้อน เน้นซูมปลายนิ้ว ริมฝีปาก แววตา พื้นที่ว่าง (Negative Space) แสงโคมไฟอุ่นหรือนีออน และระยะชัดตื้นจัด',
    default_artistic_ratio: 0.45,
    preferred_inserts: [
      'Macro Body Detail of fingers or fingertips brushing fabric/glass',
      'Extreme Close-up (ECU) of parted lips or glistening eyes',
      'Frame-within-Frame through doorway, curtain, or corridor',
      'Reflection Shot in mirror, windowpane, or wet surface',
      'Negative-space wide shot with character off-center',
    ],
    shot_grammar_prompt: [
      'Directing Style: Poetic Intimacy (Wong Kar-wai / Christopher Doyle).',
      '- Use visual restraint and longing: communicate emotion through lingering Extreme Close-ups (ECU) on parted lips, glistening eyes, fingertips brushing fabric/glass, or subtle neck/shoulder tension rather than repetitive full-body wide shots.',
      '- Actively compose Frame-within-Frame shots (peering past doorframes, parted curtains, stair railings, frosted glass) and Reflection Shots (mirrors, dark windowpanes, polished tabletops).',
      '- Embrace asymmetric off-center framing with generous negative space, warm practical lamps, amber/jade/neon color spill, and razor-thin shallow depth of field.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'a24_arthouse',
    name: '🌿 อาร์ตเฮาส์ / ประสาทสัมผัส',
    director_ref: 'A24 Sensory Cinema',
    description_th:
      'เงียบ ลึก ชวนตีความ เน้นช็อตแทรกประสาทสัมผัส (มือกำผ้าปู เท้าเปลือยบนพื้นเย็น หยดน้ำ ฝุ่นในลำแสง) และมุมกล้องแปลกตาแบบ Overhead / Low-floor',
    default_artistic_ratio: 0.45,
    preferred_inserts: [
      'Macro Body Detail of clenched knuckles, trembling hands, or bare feet on floor',
      'Symbolic Insert of tea steam, dust motes in window light, or wrinkled fabric',
      'Top-Down Overhead geometric perspective',
      'Low-Floor / Worm\'s-Eye angle along ground or furniture edge',
      'Extreme Close-up (ECU) of eyelashes, breath, or subtle tremor',
    ],
    shot_grammar_prompt: [
      'Directing Style: Tactile Arthouse Sensory (A24).',
      '- Prioritize sensory subtext over literal plot exposition: break up dialogue/action beats with intimate Macro Body Details (clenched fingers, knuckles, bare feet on cold floors, trembling wrists, collarbones) and quiet Symbolic Inserts (rising steam, window shadow patterns, creased bedsheets).',
      '- Favor unconventional camera placements: Top-Down Overhead compositions, Low-Floor / Worm\'s-Eye angles, off-center stillness, and unpolished natural window light.',
      '- Keep acting understated and raw with rich tactile surface textures.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'fincher_noir',
    name: '🕯️ นีโอนัวร์ / จิตวิทยากดดัน',
    director_ref: 'David Fincher • Neo-Noir',
    description_th:
      'คอนทราสต์แสงเงาจัด (Chiaroscuro) มุมมองแอบสังเกตผ่านช่องประตู/ราวบันได สลับ ECU รูม่านตา นิ้วเคาะโต๊ะ และวัตถุเบาะแสสำคัญ',
    default_artistic_ratio: 0.35,
    preferred_inserts: [
      'Extreme Close-up (ECU) of watchful eyes or tense jaw',
      'Macro Body Detail of fingers tapping, gripping an object, or resting on wrist',
      'Symbolic Insert of clue object under directional shadow',
      'Frame-within-Frame voyeuristic view through doorway crack or stair balusters',
      'Silhouette / Shadow cast across wall or floor',
    ],
    shot_grammar_prompt: [
      'Directing Style: Neo-Noir Psychological Tension (David Fincher).',
      '- Alternate razor-sharp clinical wide/medium compositions with tense voyeuristic Frame-within-Frame angles and stark Silhouette / Shadow cuts.',
      '- Use surgical Extreme Close-ups (ECU) on watchful pupils, tight jaws, tapping fingers, gripping knuckles, and crucial story props bathed in directional chiaroscuro lighting.',
      '- Maintain cool amber/emerald/slate shadow contrast and deliberate, suspenseful visual precision.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'korean_prestige',
    name: '🎬 หนังโรงเกาหลี / จังหวะคมจัด',
    director_ref: 'Park Chan-wook • Bong Joon-ho',
    description_th:
      'ตัดสลับเฉียบคมระหว่างช็อต Wide จัดวางสมมาตร กับ ECU อวัยวะ/การสัมผัส/สิ่งของแบบคาดไม่ถึง พร้อมมุม Top-down, Worm\'s-eye และเงาสะท้อน',
    default_artistic_ratio: 0.4,
    preferred_inserts: [
      'Macro Body Detail of hands, fingers, or limbs in sudden dramatic focus',
      'Extreme Close-up (ECU) of eyes or lips revealing hidden intent',
      'Top-Down Overhead symmetrical staging',
      'Reflection Shot or Dutch-angle tension beat',
      'Symbolic Insert connecting two story beats',
    ],
    shot_grammar_prompt: [
      'Directing Style: Korean Prestige Cinema (Park Chan-wook / Bong Joon-ho).',
      '- Create electric visual rhythm by juxtaposing meticulously blocked Wide/Symmetrical shots with sudden, tactile Macro Body Details (hands reaching, fingers sliding across surfaces, limbs, heels/ankles) and razor-sharp ECUs on eyes or lips.',
      '- Use bold, unexpected perspectives: Top-Down Overhead reveals, Low-Floor / Worm\'s-Eye dominance angles, Dutch tilts for psychological shift, and reflective surfaces.',
      '- Every cut must feel intentional, rhythmic, and visually striking.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'tactile_sensual',
    name: '🔥 ศิลปะอีโรติก / สัมผัสใกล้ชิด',
    director_ref: 'Sensual Arthouse • Tactile Intimacy',
    description_th:
      'ถ่ายทอดความใกล้ชิดแบบหนังอาร์ต สลับซูมซอกคอ ไหล่ ปลายนิ้วไล้ผิว ผ้าที่ค่อยๆ ร่น ริมฝีปาก เงาพาดผ่านเรือนร่าง และมุมมองผ่านม่าน/Overhead',
    default_artistic_ratio: 0.45,
    preferred_inserts: [
      'Macro Body Detail of fingers tracing skin, gripping sheets, or waist/collarbone',
      'Extreme Close-up (ECU) of parted lips, flushed cheek, or closed eyelids',
      'Silhouette / Shadow across bare shoulders or bedsheets',
      'Top-Down Overhead or side-profile macro skin texture',
      'Frame-within-Frame through sheer curtain or warm bedside lamp glow',
    ],
    shot_grammar_prompt: [
      'Directing Style: Tactile Sensual Art-Film.',
      '- Express intimacy and desire cinematically rather than shooting every beat as a static medium two-shot: interleave Macro Body Details (fingertips tracing skin or collarbone, hands clutching fabric/bedsheets, curve of shoulder, waist, or legs under warm rim light) with Extreme Close-ups (ECU) on parted lips, breath, and half-closed eyes.',
      '- Use Silhouette / Shadow play, soft sheer-curtain framing, and warm amber/candlelight rim lighting with shallow macro depth of field.',
      '- Strictly respect the exact clothing, partial-undressing, or nudity state written in the novel excerpt.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'anime_cinema',
    name: '🎌 อนิเมะภาพยนตร์',
    director_ref: 'Makoto Shinkai • Satoshi Kon',
    description_th:
      'ช็อตแทรกบรรยากาศเชิงสัญลักษณ์ (แสงกระทบแก้ว ฝีเท้าบนพื้น ผมปลิว ดวงตาสะท้อนแสง) มุมกล้อง Perspective ลึก และจังหวะ Match-cut สละสลวย',
    default_artistic_ratio: 0.4,
    preferred_inserts: [
      'Extreme Close-up (ECU) of luminous eyes reflecting light or scenery',
      'Macro Body Detail of fingertips reaching, footsteps, or hair catching breeze',
      'Symbolic Insert of sunlight through glass, rain ripples, or sky/window light',
      'Low-Floor / Worm\'s-Eye foreshortened perspective',
      'Silhouette / Shadow against glowing sky or corridor light',
    ],
    shot_grammar_prompt: [
      'Directing Style: Anime Feature Cinema (Makoto Shinkai / Satoshi Kon).',
      '- Pair expressive character framing with lyrical Symbolic Inserts (sunbeams refracting through glass/water, raindrops, fluttering curtains, footsteps on floor) and luminous Extreme Close-ups (ECU) on eyes catching ambient light.',
      '- Use Macro Body Details (outstretched fingertips, hands holding a keepsake, wind-blown hair strands) and dynamic foreshortened Low-angle / Top-Down perspectives.',
      '- Build poetic visual continuity across cuts.',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'classic_balanced',
    name: '🎥 มาตรฐานหนังโรงสมดุล',
    director_ref: 'Classic Cinema Balanced',
    description_th:
      'เดินเรื่องชัดเจนตามลำดับภาพยนตร์ (Wide → Medium → OTS → Close-up) สอดแทรกช็อตซูมมือ ดวงตา ริมฝีปาก และวัตถุสำคัญในจังหวะพอเหมาะ',
    default_artistic_ratio: 0.25,
    preferred_inserts: [
      'Macro Body Detail of hands or key physical gesture',
      'Extreme Close-up (ECU) of eyes or lips at emotional peak',
      'Symbolic Insert of important story object',
      'Over-the-Shoulder (OTS) conversational rhythm',
    ],
    shot_grammar_prompt: [
      'Directing Style: Classic Balanced Cinema.',
      '- Maintain crystal-clear spatial storytelling (Wide Establishing -> Medium -> OTS -> Close-up) while breaking monotony with purposeful Macro Body Details (hands, fingers, posture details), Extreme Close-ups (eyes, lips) at emotional turns, and Symbolic Inserts of key objects mentioned in the text.',
      '- Vary camera height and lens distance naturally between consecutive cuts.',
    ].join('\n'),
    is_builtin: true,
  },
];

function clampArtisticRatio(val: unknown, fallback = 0.25): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(0.7, Math.round(num * 100) / 100));
}

function sanitizePreferredInserts(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[\n,]/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

function loadCinemaStylesFromDisk(): NovelCinemaStyle[] {
  const filePath = getNovelCinemaStylesPath();
  const raw = safeReadJson<{ styles?: NovelCinemaStyle[] } | NovelCinemaStyle[]>(filePath);
  const saved: NovelCinemaStyle[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.styles)
    ? raw.styles
    : [];

  if (saved.length === 0) {
    const seeded = DEFAULT_CINEMA_STYLES.map((s) => ({ ...s }));
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), styles: seeded });
    return seeded;
  }

  const byId = new Map(saved.map((s) => [s.id, s]));
  const merged = [...saved];
  let changed = false;
  for (const bs of DEFAULT_CINEMA_STYLES) {
    if (!byId.has(bs.id)) {
      merged.push({ ...bs });
      changed = true;
    }
  }
  if (changed) {
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), styles: merged });
  }
  return merged;
}

export async function GET() {
  try {
    const styles = loadCinemaStylesFromDisk();
    return NextResponse.json({
      styles,
      defaultId: DEFAULT_CINEMA_STYLE_ID,
      path: getNovelCinemaStylesPath(),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load cinema styles' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const styles = loadCinemaStylesFromDisk();

    if (body.action === 'reset' && body.id) {
      const def = DEFAULT_CINEMA_STYLES.find((s) => s.id === String(body.id));
      if (!def) {
        return NextResponse.json({ error: 'Not a built-in cinema style' }, { status: 400 });
      }
      const resetRecord = { ...def, updated_at: new Date().toISOString() };
      const next = styles.map((s) => (s.id === def.id ? resetRecord : s));
      writeJsonAtomic(getNovelCinemaStylesPath(), { updated_at: new Date().toISOString(), styles: next });
      return NextResponse.json({ ok: true, style: resetRecord, styles: next });
    }

    const name = String(body.name || '').trim();
    const shotGrammarPrompt = String(body.shot_grammar_prompt || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อสไตล์ภาพยนตร์ (Name)' }, { status: 400 });
    }
    if (!shotGrammarPrompt) {
      return NextResponse.json({ error: 'กรุณาระบุคำสั่งภาษาภาพยนตร์ (Shot Grammar Prompt)' }, { status: 400 });
    }

    let id = sanitizeSlug(body.id || '');
    const createNew = Boolean(body.createNew);
    if (!id || createNew) {
      const base = sanitizeSlug(body.id || name) || 'cinema_style';
      id = base;
      let n = 2;
      while (styles.some((s) => s.id === id)) {
        id = `${base}_${n}`;
        n += 1;
      }
    }

    const existingIdx = styles.findIndex((s) => s.id === id);
    const isBuiltin = DEFAULT_CINEMA_STYLES.some((s) => s.id === id);
    const preferredInserts = sanitizePreferredInserts(body.preferred_inserts);

    const record: NovelCinemaStyle = {
      id,
      name,
      director_ref: String(body.director_ref || '').trim() || 'Custom Director Style',
      description_th: String(body.description_th || '').trim(),
      default_artistic_ratio: clampArtisticRatio(body.default_artistic_ratio, 0.35),
      shot_grammar_prompt: shotGrammarPrompt,
      preferred_inserts: preferredInserts,
      is_builtin: isBuiltin,
      updated_at: new Date().toISOString(),
    };

    const next = [...styles];
    if (existingIdx >= 0) {
      next[existingIdx] = record;
    } else {
      next.push(record);
    }

    writeJsonAtomic(getNovelCinemaStylesPath(), { updated_at: new Date().toISOString(), styles: next });
    return NextResponse.json({ ok: true, style: record, styles: next });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save cinema style' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Cinema style id is required' }, { status: 400 });
    }
    if (DEFAULT_CINEMA_STYLES.some((s) => s.id === id)) {
      return NextResponse.json(
        { error: 'ไม่สามารถลบสไตล์ภาพยนตร์หลักของระบบได้ (สามารถแก้ไขหรือกดรีเซ็ตแทนได้)' },
        { status: 400 }
      );
    }

    const styles = loadCinemaStylesFromDisk();
    const next = styles.filter((s) => s.id !== id);
    if (next.length === styles.length) {
      return NextResponse.json({ error: 'Cinema style not found' }, { status: 404 });
    }
    writeJsonAtomic(getNovelCinemaStylesPath(), { updated_at: new Date().toISOString(), styles: next });
    return NextResponse.json({ ok: true, deleted: id, styles: next });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete cinema style' }, { status: 500 });
  }
}
