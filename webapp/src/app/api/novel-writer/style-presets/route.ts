import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getNovelWriterStylePresetsPath,
} from '../../../../lib/novelWriterServer';
import { safeReadJson, sanitizeSlug, writeJsonAtomic } from '../../../../lib/novelServer';
import { NovelWriterStylePreset } from '../../../../types';

export const dynamic = 'force-dynamic';

const DEFAULT_STYLE_PRESETS: NovelWriterStylePreset[] = [
  {
    id: 'thai_literary_drama',
    name: '📖 ดราม่า / โรแมนติก ภาษาไทยสละสลวย',
    category: 'ดราม่า / โรแมนติก',
    description:
      'ภาษาวรรณกรรมร่วมสมัย บรรยายอารมณ์ลึกซึ้ง ถ่ายทอดผ่านภาษากายและแววตา ไม่เล่าแบบสรุปข้ามฉาก',
    language_tone:
      'ภาษาไทยวรรณกรรมร่วมสมัยที่สละสลวย ลื่นไหล มีจังหวะจะโคน เน้นการบรรยายบรรยากาศ แสง เสียง สีหน้า แววตา และอารมณ์ภายในอย่างละเมียดละไม ใช้ประโยคสั้น-ยาวสลับกันให้มีพลัง',
    pronoun_rules: [
      '- บทบรรยายบุรุษที่ 3: ใช้ "เขา / เธอ" หรือเรียกชื่อตัวละครสลับอย่างเป็นธรรมชาติ ไม่ซ้ำคำเดิมติดกันทุกประโยค',
      '- บทสนทนา: ใช้สรรพนามตามความสัมพันธ์จริงของตัวละคร เช่น "ผม/คุณ", "ฉัน/เธอ", "พี่/น้อง", "แม่/ลูก" และคงเส้นคงวาตลอดเรื่อง',
      '- คำลงท้าย ("ครับ/ค่ะ/นะ/สิ/เถอะ") ต้องตรงกับบุคลิกและอารมณ์ขณะพูด',
    ].join('\n'),
    must_do_rules: [
      '- แสดงอารมณ์ผ่านการกระทำ ภาษากาย น้ำเสียง และรายละเอียดรอบตัว (แสดงให้เห็นภาพจริงแทนการเล่าสรุป) แทนการบอกตรงๆ ว่า "เธอเศร้ามาก"',
      '- เขียนบทสนทนาให้มีจังหวะหยุด การกลืนคำ และการโต้ตอบเหมือนคนไทยพูดจริง',
      '- ขยี้จุดเปลี่ยนอารมณ์และฉากสำคัญให้ครบถ้วน ไม่รวบรัดจบเร็วเกินไป',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามใช้สำนวนแปลตรงจากภาษาอังกฤษ เช่น "เธอปล่อยลมหายใจที่ไม่รู้ตัวว่ากลั้นไว้" หรือ "ดวงตาของเขามืดลง"',
      '- ห้ามสรุปเหตุการณ์สำคัญแบบข้ามฉากเป็นย่อหน้าสั้นๆ',
      '- ห้ามใช้คำซ้ำหรืออุปมาเดิมซ้ำไปมาในตอนเดียวกัน',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'thai_erotic_18',
    name: '🔥 อีโรติก 18+ สมจริง ละเอียด ไม่ตัดฉาก',
    category: 'อีโรติก / ผู้ใหญ่ 18+',
    description:
      'ถ่ายทอดแรงปรารถนา สัมผัส น้ำเสียง ลมหายใจ และฉากเร่าร้อนอย่างสมจริง มีศิลปะ ไม่ตัดเข้าโคมไฟ ไม่ใช้ศัพท์แข็งทื่อ',
    language_tone:
      'ภาษาไทยเย้ายวน สมจริง ใกล้ชิดและเร่าร้อน เน้นประสาทสัมผัสทั้งห้า (ไออุ่น ผิวสัมผัส กลิ่น ลมหายใจ เสียงครางแผ่ว จังหวะการเคลื่อนไหว) บรรยายความรู้สึกทั้งทางกายและทางใจควบคู่กันอย่างลื่นไหล',
    pronoun_rules: [
      '- บทบรรยาย: ใช้ชื่อตัวละครสลับกับ "เขา/เธอ" หรือคำเรียกตามบทบาทอย่างเป็นธรรมชาติ',
      '- บทสนทนาช่วงใกล้ชิด: ใช้สรรพนามที่สะท้อนความสัมพันธ์และอารมณ์จริง (เช่น "พี่/หนู", "คุณ/ฉัน", "แม่/ผม" หรือชื่อเล่น) เพื่อเพิ่มความสมจริง',
      '- หลีกเลี่ยงสรรพนามทางการแข็งทื่ออย่าง "ดิฉัน/กระผม/ท่าน" เว้นแต่ตัวละครตั้งใจใช้เพื่อเล่นบทบาท',
    ].join('\n'),
    must_do_rules: [
      '- ไล่ระดับอารมณ์อย่างมีจังหวะ ตั้งแต่แรงดึงดูด การสัมผัสแรก การตอบสนองของร่างกาย ไปจนถึงจุดพีคและอารมณ์หลังจบฉาก',
      '- บรรยายรายละเอียดของเสื้อผ้าที่ค่อยๆ หลุดออก ท่าทาง ภาษากาย และปฏิกิริยาทางอารมณ์ของทั้งสองฝ่ายอย่างชัดเจน ไม่ตัดฉากหนี',
      '- ใช้ภาษาไทยที่เป็นธรรมชาติและมีชั้นเชิงทางวรรณศิลป์ ไม่หยาบกระด้างเกินบริบทของตัวละคร',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามตัดฉากเข้าโคมไฟหรือข้ามเหตุการณ์สำคัญด้วยประโยคอย่าง "แล้วค่ำคืนนั้นก็ผ่านไป"',
      '- ห้ามใส่คำสั่งสอนศีลธรรม คำวิจารณ์ตัวละคร หรือข้อความเตือนจากผู้บรรยาย',
      '- ห้ามใช้ศัพท์การแพทย์แข็งทื่อที่ทำลายบรรยากาศ และห้ามหลุดคำภาษาอังกฤษ/จีน/เวียดนามแม้แต่คำเดียว',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'thai_modern_colloquial',
    name: '💬 ร่วมสมัย อ่านง่าย บทสนทนาจัดจ้าน',
    category: 'ร่วมสมัย / ชีวิตจริง',
    description:
      'เดินเรื่องกระชับ ภาษาสมัยใหม่แบบคนไทยยุคปัจจุบัน บทสนทนาคมคาย เป็นธรรมชาติ ไม่อ่านเหมือนนิยายแปล',
    language_tone:
      'ภาษาไทยร่วมสมัย กระชับ สดใหม่ อ่านลื่นตา ใช้ย่อหน้าสั้นสลับบทสนทนาที่คมและมีจังหวะ เก็บรายละเอียดชีวิตประจำวันแบบสังคมไทยจริง',
    pronoun_rules: [
      '- บทสนทนาเพื่อนสนิท/คนรุ่นเดียวกัน: ใช้ "แก/ฉัน", "นาย/เรา" หรือ "กู/มึง" ได้ตามนิสัยตัวละคร',
      '- บทสนทนากับผู้ใหญ่/ที่ทำงาน: ใช้ "ผม/หนู/พี่/คุณ" ตามลำดับอาวุโสแบบคนไทยจริง',
      '- บทบรรยาย: คงความกระชับ เป็นกันเอง ไม่ใช้ราชาศัพท์หรือคำโบราณเกินความจำเป็น',
    ].join('\n'),
    must_do_rules: [
      '- ใช้คำพูดและจังหวะโต้ตอบที่คนไทยพูดกันจริงๆ มีการพูดแทรก การประชด หรือการเงียบที่มีความหมาย',
      '- เปิดตอนให้ดึงดูดทันทีตั้งแต่ย่อหน้าแรก และจบตอนด้วยปมหรือประโยคที่ชวนกดอ่านตอนต่อไป',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามใช้ภาษาทางการหรือสำนวนลิเกในฉากคุยกันธรรมดา',
      '- ห้ามบรรยายฉากหลังยาวเยิ่นเย้อเกิน 2 ย่อหน้าโดยไม่มีการเคลื่อนไหวของตัวละคร',
      '- ห้ามให้ตัวละครอธิบายนิสัยหรือแผนการของตัวเองออกมาตรงๆ แบบท่องสคริปต์',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'thai_chinese_period',
    name: '🏯 จีนโบราณ / กำลังภายใน / เทพเซียน',
    category: 'จีนโบราณ / กำลังภายใน',
    description:
      'สำนวนนิยายจีนแปลคลาสสิก สรรพนามโบราณครบถ้วน บรรยายท่วงท่า วรยุทธ์ และบรรยากาศยุทธภพ-วังหลวง',
    language_tone:
      'สำนวนนิยายจีนโบราณภาษาไทยที่สง่างาม คมคาย มีจังหวะคล้องจองและเปรียบเปรยแบบวรรณกรรมจีน บรรยายบรรยากาศ ตำหนัก ลมปราณ และชั้นเชิงจิตใจอย่างมีน้ำหนัก',
    pronoun_rules: [
      '- สรรพนามทั่วไป: "ข้า / เจ้า / ท่าน / พวกเจ้า / พวกข้า"',
      '- ผู้น้อยต่อผู้ใหญ่/ขุนนาง: "ผู้น้อย / ข้าน้อย / บ่าว / หม่อมฉัน" เรียกอีกฝ่าย "ท่านอ๋อง / ใต้เท้า / นายท่าน / ศิษย์พี่ / ผู้อาวุโส"',
      '- ฮ่องเต้/เชื้อพระวงศ์: "เจิ้น / เปิ่นหวาง / เปิ่นกง" ตามฐานะอย่างเคร่งครัด',
    ].join('\n'),
    must_do_rules: [
      '- ใช้หน่วยเวลาและคำศัพท์ยุคโบราณ เช่น ชั่วยาม เค่อ ก้านธูป จอกสุรา กระบี่ ลมปราณ',
      '- แสดงชั้นเชิงการวางแผน ความเยือกเย็น และมารยาทตามชนชั้นผ่านคำพูดและอากัปกิริยา',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามหลุดคำสมัยใหม่ เช่น นาที วินาที โอเค ชิล เครียด โฟกัส หรือคำทับศัพท์ภาษาอังกฤษ',
      '- ห้ามใช้สรรพนามปัจจุบันอย่าง "ผม/ดิฉัน/ฉัน/นาย/เธอ" ในบทสนทนา',
      '- ห้ามหลุดตัวอักษรจีนปะปนในข้อความ (ชื่อคนและชื่อวิชาต้องทับศัพท์เป็นภาษาไทยทั้งหมด)',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'thai_thriller_horror',
    name: '🕯️ สืบสวน / ระทึกขวัญ / สยองขวัญ',
    category: 'สืบสวน / สยองขวัญ',
    description:
      'บรรยากาศกดดัน ประโยคสั้นกระชับในจังหวะลุ้น หยอดเบาะแสและรายละเอียดชวนขนลุกโดยไม่เฉลยตรงๆ',
    language_tone:
      'ภาษาไทยคมชัด เย็นเยือก และกดดัน ใช้ประโยคสั้นกระชับเมื่อความตึงเครียดพุ่งสูง เน้นเสียงผิดปกติ เงา กลิ่น ความเงียบ และความไม่ชอบมาพากลเล็กๆ ที่ค่อยๆ บีบคั้นความรู้สึก',
    pronoun_rules: [
      '- ใช้สรรพนามที่เน้นความห่างเหินหรือความหวาดระแวงตามบริบทของฉาก',
      '- ในฉากสืบสวน ใช้ตำแหน่งหรือคำเรียกสุภาพทางการสลับกับความคิดในใจที่ตรงไปตรงมา',
    ].join('\n'),
    must_do_rules: [
      '- วางเบาะแสหรือสิ่งผิดปกติเล็กๆ ซ่อนไว้ในฉากอย่างแนบเนียนก่อนจุดคลี่คลาย',
      '- คุมจังหวะความเงียบและการเว้นวรรคย่อหน้าเพื่อบีบอารมณ์คนอ่านก่อนจุดหักมุม',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามเฉลยความลับหรือคนร้ายก่อนถึงจังหวะที่ไกด์กำหนด',
      '- ห้ามใช้คำบรรยายเวอร์เกินจริงแบบบอกตรงๆ ว่า "น่ากลัวมากจนขนลุกไปทั้งตัว" แต่ให้บรรยายสิ่งที่เห็นและเสียงที่ได้ยินแทน',
    ].join('\n'),
    is_builtin: true,
  },
  {
    id: 'thai_light_warm',
    name: '☀️ อบอุ่นหัวใจ / ละมุน / ชีวิตประจำวัน',
    category: 'อบอุ่นหัวใจ / ฟีลกู๊ด',
    description:
      'ภาษาอ่อนโยน สบายตา ใส่ใจรายละเอียดเล็กๆ ของอาหาร แสงแดด เสียงฝน และความห่วงใยระหว่างตัวละคร',
    language_tone:
      'ภาษาไทยนุ่มนวล อบอุ่น ละเมียดละไม อ่านแล้วผ่อนคลาย เต็มไปด้วยรายละเอียดเล็กๆ ที่จับต้องได้ เช่น กลิ่นกาแฟ แสงแดดยามเช้า เสียงลม และรอยยิ้มบางๆ',
    pronoun_rules: [
      '- ใช้สรรพนามสุภาพ อบอุ่น และเป็นกันเอง เช่น "พี่/น้อง", "เรา/เธอ", "คุณ/ผม" ให้สอดคล้องกับความใกล้ชิดที่ค่อยๆ พัฒนา',
    ].join('\n'),
    must_do_rules: [
      '- ใส่จังหวะการดูแลเอาใจใส่เล็กๆ น้อยๆ และบทสนทนาที่มีอารมณ์ขันเบาๆ อย่างเป็นธรรมชาติ',
      '- ถ่ายทอดความสบายใจและการเยียวยาความรู้สึกทีละน้อยไม่เร่งรีบ',
    ].join('\n'),
    must_not_do_rules: [
      '- ห้ามเร่งดราม่าเกินเหตุหรือเปลี่ยนนิสัยตัวละครให้ก้าวร้าวโดยไม่มีปูเรื่อง',
      '- ห้ามใช้ภาษาห้วนแข็งหรือเร่งรัดฉากอบอุ่นจนหมดเสน่ห์',
    ].join('\n'),
    is_builtin: true,
  },
];

function loadPresetsFromDisk(): NovelWriterStylePreset[] {
  const filePath = getNovelWriterStylePresetsPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const raw = safeReadJson<{ presets?: NovelWriterStylePreset[] } | NovelWriterStylePreset[]>(filePath);
  const saved: NovelWriterStylePreset[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.presets)
    ? raw.presets
    : [];

  if (saved.length === 0) {
    const seeded = DEFAULT_STYLE_PRESETS.map((p) => ({ ...p }));
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), presets: seeded });
    return seeded;
  }

  const byId = new Map(saved.map((p) => [p.id, p]));
  const merged = [...saved];
  let changed = false;
  for (const bp of DEFAULT_STYLE_PRESETS) {
    if (!byId.has(bp.id)) {
      merged.push({ ...bp });
      changed = true;
    }
  }
  if (changed) {
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), presets: merged });
  }
  return merged;
}

export async function GET() {
  try {
    const presets = loadPresetsFromDisk();
    return NextResponse.json({ presets, defaultId: 'thai_literary_drama' });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load writing style presets' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const presets = loadPresetsFromDisk();
    const filePath = getNovelWriterStylePresetsPath();

    // Reset a built-in preset back to factory default
    if (body.action === 'reset' && body.id) {
      const def = DEFAULT_STYLE_PRESETS.find((p) => p.id === String(body.id));
      if (!def) {
        return NextResponse.json({ error: 'ไม่พบ Preset หลักของระบบสำหรับรีเซ็ต' }, { status: 400 });
      }
      const next = presets.map((p) =>
        p.id === def.id ? { ...def, updated_at: new Date().toISOString() } : p
      );
      writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), presets: next });
      return NextResponse.json({ ok: true, preset: def, presets: next });
    }

    const name = String(body.name || '').trim();
    const languageTone = String(body.language_tone || '').trim();
    const pronounRules = String(body.pronoun_rules || '').trim();
    const mustDoRules = String(body.must_do_rules || '').trim();
    const mustNotDoRules = String(body.must_not_do_rules || '').trim();

    if (!name) {
      return NextResponse.json({ error: 'กรุณาตั้งชื่อ Preset สไตล์การเขียนก่อนบันทึกครับ' }, { status: 400 });
    }
    if (!languageTone && !pronounRules && !mustDoRules && !mustNotDoRules) {
      return NextResponse.json(
        { error: 'กรุณากรอกรายละเอียดสไตล์การใช้ภาษา สรรพนาม หรือกฎเหล็กอย่างน้อย 1 ช่องครับ' },
        { status: 400 }
      );
    }

    let id = sanitizeSlug(body.id || '');
    const createNew = Boolean(body.createNew);
    if (!id || createNew) {
      const base = sanitizeSlug(body.id || name) || `style_${Date.now().toString(36)}`;
      id = base;
      let n = 2;
      while (presets.some((p) => p.id === id)) {
        id = `${base}_${n}`;
        n += 1;
      }
    }

    const existingIdx = presets.findIndex((p) => p.id === id);
    const isBuiltin = DEFAULT_STYLE_PRESETS.some((p) => p.id === id);

    const record: NovelWriterStylePreset = {
      id,
      name,
      category: String(body.category || '').trim() || 'กำหนดเอง',
      description: String(body.description || '').trim(),
      language_tone: languageTone,
      pronoun_rules: pronounRules,
      must_do_rules: mustDoRules,
      must_not_do_rules: mustNotDoRules,
      is_builtin: isBuiltin,
      updated_at: new Date().toISOString(),
    };

    const next = [...presets];
    if (existingIdx >= 0) {
      next[existingIdx] = record;
    } else {
      next.push(record);
    }

    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), presets: next });
    return NextResponse.json({ ok: true, preset: record, presets: next });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save writing style preset' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Preset id is required' }, { status: 400 });
    }
    if (DEFAULT_STYLE_PRESETS.some((p) => p.id === id)) {
      return NextResponse.json(
        { error: 'ไม่สามารถลบ Preset หลักของระบบได้ (สามารถแก้ไขหรือกดรีเซ็ตค่าเดิมได้)' },
        { status: 400 }
      );
    }

    const presets = loadPresetsFromDisk();
    const next = presets.filter((p) => p.id !== id);
    if (next.length === presets.length) {
      return NextResponse.json({ error: 'Preset not found' }, { status: 404 });
    }
    writeJsonAtomic(getNovelWriterStylePresetsPath(), {
      updated_at: new Date().toISOString(),
      presets: next,
    });
    return NextResponse.json({ ok: true, deleted: id, presets: next });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete writing style preset' },
      { status: 500 }
    );
  }
}
