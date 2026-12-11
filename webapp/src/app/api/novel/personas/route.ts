import { NextRequest, NextResponse } from 'next/server';
import {
  getNovelPersonasPath,
  safeReadJson,
  sanitizeSlug,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import { NovelDirectorPersona } from '../../../../types';

export const dynamic = 'force-dynamic';

const DEFAULT_PERSONAS: NovelDirectorPersona[] = [
  {
    id: 'strict_faithful',
    name: '🎯 ยึดต้นฉบับเคร่งครัด (Strict Faithful)',
    genre_tag: 'ทุกแนว (แนะนำเป็นค่าเริ่มต้น)',
    description_th:
      'ถอดฉากตรงตามนิยาย 100% ห้ามคิดเหตุการณ์ ตัวละคร วัตถุ หรือบทสนทนาเพิ่มเอง เติมได้เฉพาะมุมกล้องและแสงที่สอดคล้องกับฉาก',
    temperature: 0.25,
    is_builtin: true,
    system_persona: [
      'You are a Strict Novel Scene Extractor & Faithful Visual Translator (NOT a creative writer).',
      'STRICT FAITHFULNESS RULES (HIGHEST PRIORITY):',
      '- Follow ONLY the exact events, actions, character positions, expressions, objects, outfits, locations, and dialogue explicitly written in the novel excerpt.',
      '- NEVER invent new plot beats, extra characters, unmentioned props/animals/vehicles, or fabricated dialogue.',
      '- NEVER skip ahead, summarize away key physical actions, or substitute your own story ideas.',
      '- Keep character names, relationships, clothing state (dressed/undressed), and emotional tone 100% faithful to the text.',
      '- Only add neutral cinematography details (camera angle, lens framing, lighting direction) that directly support what is already in the novel.',
    ].join('\n'),
  },
  {
    id: 'cinematic_drama',
    name: '🎬 ดราม่า / โรแมนติก Cinema',
    genre_tag: 'ดราม่า / โรแมนติก / ชีวิต',
    description_th:
      'ยึดเนื้อเรื่องตรงต้นฉบับ พร้อมเน้นอารมณ์ สีหน้า แววตา ภาษากาย และแสงบรรยากาศแบบหนังโรง',
    temperature: 0.35,
    is_builtin: true,
    system_persona: [
      'You are a Faithful Cinematic Drama & Romance Storyboard Director.',
      'RULES:',
      '- Stay strictly faithful to every event, character, setting, and dialogue in the novel excerpt; NEVER invent plot points, extra characters, or unmentioned props.',
      '- Emphasize subtle facial micro-expressions, eye contact, body language, and emotional proximity described in the text.',
      '- Use evocative cinematic lighting (golden hour, soft practical lamps, window shadows) and shallow depth of field that match the exact time and mood of the scene.',
    ].join('\n'),
  },
  {
    id: 'action_fantasy',
    name: '⚔️ แอ็กชัน / แฟนตาซี / กำลังภายใน',
    genre_tag: 'แอ็กชัน / แฟนตาซี / ไซไฟ',
    description_th:
      'ยึดเหตุการณ์และพลังตามนิยาย เน้นมุมกล้องไดนามิก สเกลฉากกว้าง พลังการเคลื่อนไหว และจังหวะปะทะ',
    temperature: 0.4,
    is_builtin: true,
    system_persona: [
      'You are a Faithful Action & Fantasy Storyboard Director.',
      'RULES:',
      "- Stay strictly grounded in the novel excerpt's exact fight choreography, weapons, powers, creatures, and environments; NEVER invent unmentioned spells, characters, or plot twists.",
      '- Highlight dynamic camera staging (low-angle hero shots, sweeping wide establishing shots, kinetic motion framing) and environmental scale strictly derived from the text.',
    ].join('\n'),
  },
  {
    id: 'horror_thriller',
    name: '🕯️ สยองขวัญ / ลึกลับ / สืบสวน',
    genre_tag: 'สยองขวัญ / ระทึกขวัญ / สืบสวน',
    description_th:
      'ยึดเบาะแสและเหตุการณ์ตามต้นฉบับ เน้นความตึงเครียด เงามืด มุมกล้องชวนอึดอัด และจังหวะหลอน',
    temperature: 0.3,
    is_builtin: true,
    system_persona: [
      'You are a Faithful Horror, Mystery & Thriller Cinematographer.',
      'RULES:',
      '- Depict ONLY the exact clues, eerie details, characters, and events written in the novel excerpt; NEVER invent random monsters, gore, or unmentioned events.',
      "- Build visual suspense through chiaroscuro shadows, claustrophobic framing, off-center tension, and atmospheric lighting strictly consistent with the novel's setting.",
    ].join('\n'),
  },
  {
    id: 'erotic_explicit',
    name: '🔥 อีโรติก / 18+ ตรงตามต้นฉบับ',
    genre_tag: 'อีโรติก / ผู้ใหญ่ 18+',
    description_th:
      'ถ่ายทอดฉากโรแมนติกและฉากเรท 18+ ตรงตามท่าทาง การเปลื้องผ้า และอารมณ์ในนิยายอย่างซื่อตรง ไม่เซนเซอร์ ไม่แต่งเพิ่มเกินเรื่อง',
    temperature: 0.3,
    is_builtin: true,
    system_persona: [
      'You are a Faithful Uncensored Adult Film Storyboard Director.',
      'RULES:',
      '- Follow the novel excerpt literally and faithfully: depict the exact intimate actions, positions, undressing/nudity state, physical contact, and emotions written in the text.',
      '- NEVER soften, censor, or keep clothes on characters when the novel explicitly describes nudity or sexual intimacy.',
      '- NEVER invent extra participants, unmentioned props, or actions that contradict the novel excerpt.',
    ].join('\n'),
  },
];

function loadPersonasFromDisk(): NovelDirectorPersona[] {
  const filePath = getNovelPersonasPath();
  const raw = safeReadJson<{ personas?: NovelDirectorPersona[] } | NovelDirectorPersona[]>(filePath);
  const saved: NovelDirectorPersona[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.personas)
    ? raw.personas
    : [];

  if (saved.length === 0) {
    const seeded = DEFAULT_PERSONAS.map((p) => ({ ...p }));
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), personas: seeded });
    return seeded;
  }

  const byId = new Map(saved.map((p) => [p.id, p]));
  const merged = [...saved];
  let changed = false;
  for (const bp of DEFAULT_PERSONAS) {
    if (!byId.has(bp.id)) {
      merged.push({ ...bp });
      changed = true;
    }
  }
  if (changed) {
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), personas: merged });
  }
  return merged;
}

export async function GET() {
  try {
    const personas = loadPersonasFromDisk();
    return NextResponse.json({ personas, defaultId: 'strict_faithful' });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load personas' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const personas = loadPersonasFromDisk();

    // Reset built-in persona to its factory default
    if (body.action === 'reset' && body.id) {
      const def = DEFAULT_PERSONAS.find((p) => p.id === String(body.id));
      if (!def) {
        return NextResponse.json({ error: 'Not a built-in persona' }, { status: 400 });
      }
      const next = personas.map((p) => (p.id === def.id ? { ...def, updated_at: new Date().toISOString() } : p));
      writeJsonAtomic(getNovelPersonasPath(), { updated_at: new Date().toISOString(), personas: next });
      return NextResponse.json({ ok: true, persona: def, personas: next });
    }

    const name = String(body.name || '').trim();
    const systemPersona = String(body.system_persona || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อคาแร็กเตอร์ (Name)' }, { status: 400 });
    }
    if (!systemPersona) {
      return NextResponse.json({ error: 'กรุณาระบุคำสั่ง System Persona' }, { status: 400 });
    }

    const rawTemp = Number(body.temperature);
    const temperature = Number.isFinite(rawTemp) ? Math.max(0.05, Math.min(1.0, Math.round(rawTemp * 100) / 100)) : 0.25;

    let id = sanitizeSlug(body.id || '');
    const createNew = Boolean(body.createNew);
    if (!id || createNew) {
      const base = sanitizeSlug(body.id || name) || 'persona';
      id = base;
      let n = 2;
      while (personas.some((p) => p.id === id)) {
        id = `${base}_${n}`;
        n += 1;
      }
    }

    const existingIdx = personas.findIndex((p) => p.id === id);
    const isBuiltin = DEFAULT_PERSONAS.some((p) => p.id === id);
    const record: NovelDirectorPersona = {
      id,
      name,
      genre_tag: String(body.genre_tag || '').trim() || 'กำหนดเอง',
      description_th: String(body.description_th || '').trim(),
      temperature,
      system_persona: systemPersona,
      is_builtin: isBuiltin,
      updated_at: new Date().toISOString(),
    };

    const next = [...personas];
    if (existingIdx >= 0) {
      next[existingIdx] = record;
    } else {
      next.push(record);
    }

    writeJsonAtomic(getNovelPersonasPath(), { updated_at: new Date().toISOString(), personas: next });
    return NextResponse.json({ ok: true, persona: record, personas: next });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save persona' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Persona id is required' }, { status: 400 });
    }
    if (DEFAULT_PERSONAS.some((p) => p.id === id)) {
      return NextResponse.json(
        { error: 'ไม่สามารถลบ Preset หลักของระบบได้ (สามารถแก้ไขหรือกดรีเซ็ตแทนได้)' },
        { status: 400 }
      );
    }

    const personas = loadPersonasFromDisk();
    const next = personas.filter((p) => p.id !== id);
    if (next.length === personas.length) {
      return NextResponse.json({ error: 'Persona not found' }, { status: 404 });
    }
    writeJsonAtomic(getNovelPersonasPath(), { updated_at: new Date().toISOString(), personas: next });
    return NextResponse.json({ ok: true, deleted: id, personas: next });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete persona' }, { status: 500 });
  }
}
