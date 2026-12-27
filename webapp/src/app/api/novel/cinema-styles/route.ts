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

  const matched = saved.find((s) => s?.id === DEFAULT_CINEMA_STYLE_ID);
  if (!matched || saved.length !== 1) {
    const single: NovelCinemaStyle = matched
      ? { ...matched, default_artistic_ratio: 0, preferred_inserts: [] }
      : { ...DEFAULT_CINEMA_STYLES[0] };
    writeJsonAtomic(filePath, { updated_at: new Date().toISOString(), styles: [single] });
    return [single];
  }

  return [matched];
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

    if (body.action === 'reset') {
      const def = DEFAULT_CINEMA_STYLES[0];
      const resetRecord: NovelCinemaStyle = { ...def, updated_at: new Date().toISOString() };
      writeJsonAtomic(getNovelCinemaStylesPath(), {
        updated_at: new Date().toISOString(),
        styles: [resetRecord],
      });
      return NextResponse.json({ ok: true, style: resetRecord, styles: [resetRecord] });
    }

    const def = DEFAULT_CINEMA_STYLES[0];
    const name = String(body.name || def.name).trim() || def.name;
    const shotGrammarPrompt = String(body.shot_grammar_prompt || '').trim();
    if (!shotGrammarPrompt) {
      return NextResponse.json({ error: 'กรุณาระบุคำสั่งภาษาภาพยนตร์ (Shot Grammar Prompt)' }, { status: 400 });
    }

    const record: NovelCinemaStyle = {
      id: DEFAULT_CINEMA_STYLE_ID,
      name,
      director_ref: String(body.director_ref || def.director_ref).trim() || def.director_ref,
      description_th: String(body.description_th || '').trim(),
      default_artistic_ratio: 0,
      shot_grammar_prompt: shotGrammarPrompt,
      preferred_inserts: [],
      is_builtin: true,
      updated_at: new Date().toISOString(),
    };

    writeJsonAtomic(getNovelCinemaStylesPath(), {
      updated_at: new Date().toISOString(),
      styles: [record],
    });
    return NextResponse.json({ ok: true, style: record, styles: [record] });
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
