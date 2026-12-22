import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

const DEFAULT_POSE_LIBRARY_DIR =
  process.env.POSE_LIBRARY_DIR ||
  'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\data\\pose_library';

const SYSTEM_MAP: Record<
  string,
  { code: string; is_nsfw: boolean; is_duo: boolean; is_group: boolean; person_count: number }
> = {
  '全身单人・标准系': { code: 'full_standard', is_nsfw: false, is_duo: false, is_group: false, person_count: 1 },
  '上半身单人': { code: 'upper_body', is_nsfw: false, is_duo: false, is_group: false, person_count: 1 },
  '双人常规': { code: 'duo_sfw', is_nsfw: false, is_duo: true, is_group: false, person_count: 2 },
  '多人・群像': { code: 'group_sfw', is_nsfw: false, is_duo: false, is_group: true, person_count: 3 },
  '全身单人・性感系': { code: 'full_glamour', is_nsfw: true, is_duo: false, is_group: false, person_count: 1 },
  '双人缠绵': { code: 'duo_intimate', is_nsfw: true, is_duo: true, is_group: false, person_count: 2 },
  '多人・群像18+': { code: 'group_nsfw', is_nsfw: true, is_duo: false, is_group: true, person_count: 3 },
};

const ANGLE_MAP: Record<string, string> = {
  '正面': 'front',
  '斜侧': 'diag',
  '侧面': 'side',
  '俯视': 'high',
  '仰视': 'low',
};

const KEYWORD_GROUPS: Array<{ match: RegExp; tags: RegExp }> = [
  { match: /นอน|บนเตียง|lying|bed|sleep|reclin/i, tags: /นอน|卧|躺|bed|lying|sleep|reclin|床/i },
  { match: /นั่ง|เก้าอี้|โซฟา|sit|seat|sofa|chair/i, tags: /นั่ง|坐|sit|chair|sofa|椅子/i },
  { match: /ยืน|เดิน|stand|walk/i, tags: /ยืน|站|stand|walk/i },
  { match: /คุกเข่า|ก้ม|kneel|bend/i, tags: /คุกเข่า|跪|kneel|อม/i },
  { match: /กอด|ประคอง|อุ้ม|hug|embrace|hold/i, tags: /กอด|拥抱|hug|embrace|抱/i },
  { match: /จูบ|kiss/i, tags: /จูบ|吻|kiss/i },
  { match: /ด้านหลัง|หันหลัง|rear|behind|back/i, tags: /หลัง|背|rear|behind|back/i },
  { match: /คร่อม|บนตัว|straddle|riding|on top/i, tags: /คร่อม|骑|บน|straddle|riding/i },
  { match: /พิง|ผนัง|กำแพง|lean|wall/i, tags: /พิง|靠|墙|wall|lean/i },
];

function readJsonArray(filePath: string): any[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function inferAngleCode(cameraAngle: string): string {
  const txt = (cameraAngle || '').toLowerCase();
  if (/high|bird|top-down|overhead|俯|สูง|บน/.test(txt)) return 'high';
  if (/low|worm|仰|ต่ำ/.test(txt)) return 'low';
  if (/side|profile|ข้าง/.test(txt)) return 'side';
  if (/diag|three-quarter|3\/4|เฉียง/.test(txt)) return 'diag';
  if (/front|eye-level|หน้า/.test(txt)) return 'front';
  return '';
}

export async function POST(req: NextRequest) {
  const libDir = DEFAULT_POSE_LIBRARY_DIR;
  if (!fs.existsSync(libDir)) {
    return NextResponse.json(
      { ok: false, error: `Pose library not found: ${libDir}` },
      { status: 404 }
    );
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  if (body.person_count !== undefined && Number(body.person_count) <= 0) {
    return NextResponse.json(
      { ok: false, error: 'ฉากนี้ไม่มีตัวละคร (0 คน) กรุณาเพิ่มตัวละครก่อนเลือกท่าโพส' },
      { status: 400 }
    );
  }
  const personCount = Math.max(1, Number(body.person_count || 1));
  const excludeIds = new Set<string>(
    Array.isArray(body.exclude_ids)
      ? body.exclude_ids.map((v: any) => String(v || '').trim()).filter(Boolean)
      : []
  );
  const intensity = String(body.intensity || 'sfw').toLowerCase();
  const textBlob = `${body.thai_story_beat || ''} ${body.keyframe_prompt_en || ''} ${body.title || ''}`;
  const preferredAngle = inferAngleCode(String(body.camera_angle || ''));
  const allowNsfw =
    intensity === 'explicit' ||
    intensity === 'sensual' ||
    /18\+|เซ็กส์|ร่วมรัก|จูบ|กอด|เปลือย|intimate|nude|naked|sex/i.test(textBlob);

  const dataDir = path.join(libDir, 'data');
  const seen = new Set<string>();
  const candidates: Array<{
    id: string;
    system_code: string;
    title_th: string;
    title_en: string;
    angle_code: string;
    person_count: number;
    is_nsfw: boolean;
    is_custom: boolean;
    thumb_rel: string;
    image_rel: string;
    depth_rel: string;
    has_depth: boolean;
    score: number;
  }> = [];

  const sources = [
    { file: 'custom-poses.json', isCustom: true },
    { file: 'duo-sfw-poses.json', isCustom: false },
    { file: 'pose-zh.json', isCustom: false },
  ];

  for (const src of sources) {
    for (const raw of readJsonArray(path.join(dataDir, src.file))) {
      const id = String(raw?.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const sysZh = String(raw?.['体系'] || '').trim();
      const sysMeta = SYSTEM_MAP[sysZh];
      const systemCode = String(raw?.system_code || sysMeta?.code || 'unknown');
      const angleZh = String(raw?.['角度'] || '').trim();
      const angleCode = String(raw?.angle_code || ANGLE_MAP[angleZh] || id.split('_').pop() || 'front');
      const isCustom = Boolean(raw?.is_custom || src.isCustom);
      const isNsfw = raw?.is_nsfw !== undefined ? Boolean(raw.is_nsfw) : Boolean(sysMeta?.is_nsfw);
      const pc = Number(raw?.person_count || sysMeta?.person_count || (sysMeta?.is_group ? 3 : sysMeta?.is_duo ? 2 : 1));

      // Hard filters
      if (personCount >= 3 ? pc < 3 : pc !== personCount) continue;
      if (!allowNsfw && isNsfw) continue;

      const titleTh = String(raw?.title_th || raw?.['姿势名称'] || id);
      const titleEn = String(raw?.title_en || raw?.['姿势名称'] || id);
      const searchText = `${id} ${systemCode} ${titleTh} ${titleEn} ${raw?.['分类'] || ''} ${raw?.['检索'] || ''}`;
      const thumbRel = String(raw?.['缩略图'] || `thumbs/${id}.jpg`).replace(/\\/g, '/');
      const imageRel = String(raw?.['原图'] || `img/${id}.png`).replace(/\\/g, '/');
      const depthRel = imageRel.startsWith('img/') ? `img/depth/${imageRel.slice(4)}` : `img/depth/${id}.png`;
      const hasDepth = fs.existsSync(path.join(libDir, depthRel));

      let score = 0;
      if (isCustom) score += 2.5;
      if (preferredAngle && angleCode === preferredAngle) score += 3;
      if (allowNsfw && isNsfw) score += 2;
      if (hasDepth && personCount >= 2) score += 1;

      for (const grp of KEYWORD_GROUPS) {
        if (grp.match.test(textBlob) && grp.tags.test(searchText)) {
          score += 4;
        }
      }

      candidates.push({
        id,
        system_code: systemCode,
        title_th: titleTh,
        title_en: titleEn,
        angle_code: angleCode,
        person_count: pc,
        is_nsfw: isNsfw,
        is_custom: isCustom,
        thumb_rel: thumbRel,
        image_rel: imageRel,
        depth_rel: depthRel,
        has_depth: hasDepth,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const nonExcluded = excludeIds.size > 0 ? candidates.filter((c) => !excludeIds.has(c.id)) : candidates;
  const pool = nonExcluded.length > 0 ? nonExcluded : candidates;
  const top = pool.slice(0, 12);
  if (top.length === 0) {
    return NextResponse.json({ ok: false, error: 'ไม่พบ Pose ที่ตรงจำนวนคน/เรทของฉากนี้' }, { status: 404 });
  }

  const picked = top[0];
  const recommendedMode: 'image' | 'depth' =
    picked.has_depth && (personCount >= 3 || (personCount === 2 && picked.is_nsfw))
      ? 'depth'
      : 'image';

  return NextResponse.json({
    ok: true,
    pose: {
      ...picked,
      thumb_url: `/api/novel/poses?file=${encodeURIComponent(picked.thumb_rel)}`,
      image_url: `/api/novel/poses?file=${encodeURIComponent(picked.image_rel)}`,
      depth_url: `/api/novel/poses?file=${encodeURIComponent(picked.depth_rel)}`,
    },
    pose_ref_mode: recommendedMode,
    matched_person_count: personCount,
    candidates_count: candidates.length,
    top_ids: top.map((c) => c.id),
  });
}
