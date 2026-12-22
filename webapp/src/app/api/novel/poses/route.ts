import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

const DEFAULT_POSE_LIBRARY_DIR =
  process.env.POSE_LIBRARY_DIR ||
  'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\data\\pose_library';

const SYSTEM_MAP: Record<
  string,
  { code: string; label_th: string; is_nsfw: boolean; is_duo: boolean; is_group: boolean; person_count: number }
> = {
  '全身单人・标准系': { code: 'full_standard', label_th: 'เต็มตัว (มาตรฐาน)', is_nsfw: false, is_duo: false, is_group: false, person_count: 1 },
  '上半身单人': { code: 'upper_body', label_th: 'ครึ่งตัวบน', is_nsfw: false, is_duo: false, is_group: false, person_count: 1 },
  '双人常规': { code: 'duo_sfw', label_th: 'คู่ / 2 คน (SFW)', is_nsfw: false, is_duo: true, is_group: false, person_count: 2 },
  '多人・群像': { code: 'group_sfw', label_th: 'กลุ่ม / 3+ คน (SFW)', is_nsfw: false, is_duo: false, is_group: true, person_count: 3 },
  '全身单人・性感系': { code: 'full_glamour', label_th: 'เต็มตัว (เซ็กซี่ / แฟชั่น)', is_nsfw: true, is_duo: false, is_group: false, person_count: 1 },
  '双人缠绵': { code: 'duo_intimate', label_th: 'คู่รัก / 2 คน (18+)', is_nsfw: true, is_duo: true, is_group: false, person_count: 2 },
  '多人・群像18+': { code: 'group_nsfw', label_th: 'กลุ่ม / 3+ คน (18+)', is_nsfw: true, is_duo: false, is_group: true, person_count: 3 },
};

const ANGLE_MAP: Record<string, string> = {
  '正面': 'front',
  '斜侧': 'diag',
  '侧面': 'side',
  '俯视': 'high',
  '仰视': 'low',
};

export interface NormalizedPoseItem {
  id: string;
  pose_code: string;
  system_code: string;
  system_label_th: string;
  title_th: string;
  title_en: string;
  angle_code: string;
  person_count: number;
  is_nsfw: boolean;
  is_duo: boolean;
  is_group: boolean;
  is_custom: boolean;
  source_prompt?: string;
  thumb_rel: string;
  image_rel: string;
  depth_rel: string;
  thumb_url: string;
  image_url: string;
  depth_url: string;
  has_depth: boolean;
  search_text: string;
}

function readJsonArray(filePath: string): any[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

function normalizePose(raw: any, libDir: string, isCustomFile: boolean): NormalizedPoseItem | null {
  const id = String(raw?.id || '').trim();
  if (!id) return null;

  const sysZh = String(raw?.['体系'] || '').trim();
  const sysMeta = SYSTEM_MAP[sysZh];
  const systemCode = String(raw?.system_code || sysMeta?.code || 'unknown');
  const angleZh = String(raw?.['角度'] || '').trim();
  const angleCode = String(raw?.angle_code || ANGLE_MAP[angleZh] || id.split('_').pop() || 'front');

  const isCustom = Boolean(raw?.is_custom || isCustomFile);
  const isNsfw = raw?.is_nsfw !== undefined ? Boolean(raw.is_nsfw) : Boolean(sysMeta?.is_nsfw);
  const isDuo = raw?.is_duo !== undefined ? Boolean(raw.is_duo) : Boolean(sysMeta?.is_duo);
  const isGroup = raw?.is_group !== undefined ? Boolean(raw.is_group) : Boolean(sysMeta?.is_group);
  const personCount = Number(raw?.person_count || sysMeta?.person_count || (isGroup ? 3 : isDuo ? 2 : 1));

  const thumbRel = String(raw?.['缩略图'] || `thumbs/${id}.jpg`).replace(/\\/g, '/');
  const imageRel = String(raw?.['原图'] || `img/${id}.png`).replace(/\\/g, '/');
  const depthRel = imageRel.startsWith('img/')
    ? `img/depth/${imageRel.slice(4)}`
    : `img/depth/${id}.png`;
  const hasDepth = fs.existsSync(path.join(libDir, depthRel));

  const titleTh = String(raw?.title_th || raw?.['姿势名称'] || id);
  const titleEn = String(raw?.title_en || raw?.['姿势名称'] || id);
  const poseCode = String(raw?.['姿势编号'] || '');

  const searchText = [
    id,
    poseCode,
    systemCode,
    sysMeta?.label_th || sysZh,
    titleTh,
    titleEn,
    angleCode,
    String(raw?.['分类'] || ''),
    String(raw?.['检索'] || ''),
  ]
    .join(' ')
    .toLowerCase();

  return {
    id,
    pose_code: poseCode,
    system_code: systemCode,
    system_label_th: sysMeta?.label_th || sysZh || systemCode,
    title_th: titleTh,
    title_en: titleEn,
    angle_code: angleCode,
    person_count: personCount,
    is_nsfw: isNsfw,
    is_duo: isDuo,
    is_group: isGroup,
    is_custom: isCustom,
    source_prompt: raw?.source_prompt ? String(raw.source_prompt) : undefined,
    thumb_rel: thumbRel,
    image_rel: imageRel,
    depth_rel: depthRel,
    thumb_url: `/api/novel/poses?file=${encodeURIComponent(thumbRel)}`,
    image_url: `/api/novel/poses?file=${encodeURIComponent(imageRel)}`,
    depth_url: `/api/novel/poses?file=${encodeURIComponent(depthRel)}`,
    has_depth: hasDepth,
    search_text: searchText,
  };
}

export async function GET(req: NextRequest) {
  const libDir = DEFAULT_POSE_LIBRARY_DIR;
  if (!fs.existsSync(libDir)) {
    return NextResponse.json(
      { ok: false, error: `Pose library directory not found: ${libDir}`, poses: [], total: 0 },
      { status: 404 }
    );
  }

  const sp = req.nextUrl.searchParams;
  const relFile = sp.get('file');

  // Serve image/thumb/depth file safely from the pose library
  if (relFile) {
    const cleaned = relFile.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleaned.includes('..') || !/^(thumbs|img)\//.test(cleaned)) {
      return NextResponse.json({ ok: false, error: 'Invalid file path' }, { status: 400 });
    }
    const resolvedRoot = path.resolve(libDir);
    const resolvedFile = path.resolve(libDir, cleaned);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep) || !fs.existsSync(resolvedFile)) {
      return NextResponse.json({ ok: false, error: 'File not found' }, { status: 404 });
    }
    const buf = fs.readFileSync(resolvedFile);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': getMimeType(resolvedFile),
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  const dataDir = path.join(libDir, 'data');
  const seen = new Set<string>();
  const all: NormalizedPoseItem[] = [];

  const sources: Array<{ file: string; isCustom: boolean }> = [
    { file: 'custom-poses.json', isCustom: true },
    { file: 'duo-sfw-poses.json', isCustom: false },
    { file: 'pose-zh.json', isCustom: false },
  ];

  for (const src of sources) {
    const items = readJsonArray(path.join(dataDir, src.file));
    for (const raw of items) {
      const norm = normalizePose(raw, libDir, src.isCustom);
      if (!norm || seen.has(norm.id)) continue;
      seen.add(norm.id);
      all.push(norm);
    }
  }

  const q = (sp.get('q') || '').trim().toLowerCase();
  const personCountParam = sp.get('person_count');
  const systemCode = (sp.get('system_code') || '').trim();
  const angleCode = (sp.get('angle_code') || '').trim();
  const isNsfwParam = sp.get('is_nsfw');
  const customOnly = sp.get('custom_only') === 'true';
  const limit = Math.min(200, Math.max(1, Number(sp.get('limit') || 60)));
  const offset = Math.max(0, Number(sp.get('offset') || 0));

  const filtered = all.filter((p) => {
    if (q && !p.search_text.includes(q)) return false;
    if (systemCode && p.system_code !== systemCode) return false;
    if (angleCode && p.angle_code !== angleCode) return false;
    if (customOnly && !p.is_custom) return false;
    if (isNsfwParam === 'true' && !p.is_nsfw) return false;
    if (isNsfwParam === 'false' && p.is_nsfw) return false;
    if (personCountParam) {
      const pc = Number(personCountParam);
      if (pc >= 3) {
        if (p.person_count < 3) return false;
      } else if (!Number.isNaN(pc) && p.person_count !== pc) {
        return false;
      }
    }
    return true;
  });

  const paged = filtered.slice(offset, offset + limit).map(({ search_text, ...rest }) => rest);

  return NextResponse.json({
    ok: true,
    source_dir: libDir,
    total_library: all.length,
    total: filtered.length,
    offset,
    limit,
    poses: paged,
  });
}
