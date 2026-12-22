import { NextRequest, NextResponse } from 'next/server';
import {
  getNovelCinemaStylesPath,
  safeReadJson,
  sanitizeSlug,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import {
  DEFAULT_CINEMA_STYLES,
  DEFAULT_CINEMA_STYLE_ID,
} from '../../../../lib/cinemaStyles';
import { NovelCinemaStyle } from '../../../../types';

export const dynamic = 'force-dynamic';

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
