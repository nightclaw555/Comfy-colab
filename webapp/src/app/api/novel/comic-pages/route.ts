import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  resolveProjectDir,
  safeReadJson,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import {
  buildComicPagesFromStoryboard,
  seedBubblesFromDialogue,
} from '../../../../lib/mangaComposer';
import type {
  MangaColorMode,
  MangaComicPages,
  MangaReadingOrder,
  NovelStoryboard,
} from '../../../../types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const project = searchParams.get('project') || '';
  const pdir = resolveProjectDir(project);
  if (!pdir || !fs.existsSync(pdir)) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }
  const comicPages = safeReadJson<MangaComicPages>(
    path.join(pdir, 'storyboard', 'comic_pages.json')
  );
  return NextResponse.json({ comicPages });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const project = String(body?.project || '');
    const action = String(body?.action || 'build');

    const pdir = resolveProjectDir(project);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const pagesPath = path.join(pdir, 'storyboard', 'comic_pages.json');

    if (action === 'build') {
      const sb = safeReadJson<NovelStoryboard>(sbPath);
      if (!sb || !Array.isArray(sb.shots) || sb.shots.length === 0) {
        return NextResponse.json(
          { error: 'ยังไม่มี Storyboard ในโปรเจกต์นี้ (storyboard.json ว่างหรือหาไม่พบ)' },
          { status: 404 }
        );
      }

      const existingPages = safeReadJson<MangaComicPages>(pagesPath);
      const shouldSeed = body?.seedBubblesFromDialogue !== false;
      let seededShotsCount = 0;

      if (shouldSeed) {
        for (const shot of sb.shots) {
          if (!Array.isArray(shot.bubbles) || shot.bubbles.length === 0) {
            const seeded = seedBubblesFromDialogue(shot);
            if (seeded.length > 0) {
              shot.bubbles = seeded;
              seededShotsCount += 1;
            }
          }
        }
        if (seededShotsCount > 0) {
          sb.updated_at = new Date().toISOString();
          writeJsonAtomic(sbPath, sb);
        }
      }

      const readingOrder: MangaReadingOrder | undefined =
        body?.readingOrder === 'left_to_right' || body?.readingOrder === 'right_to_left'
          ? body.readingOrder
          : undefined;
      const colorMode: MangaColorMode | undefined =
        body?.colorMode === 'bw' || body?.colorMode === 'color' ? body.colorMode : undefined;

      const comicPages = buildComicPagesFromStoryboard(sb, {
        readingOrder,
        colorMode,
        existingPages,
      });
      writeJsonAtomic(pagesPath, comicPages);

      return NextResponse.json({
        ok: true,
        comicPages,
        seededShotsCount,
        storyboard: sb,
      });
    }

    if (action === 'save') {
      const incoming = body?.comicPages as MangaComicPages | undefined;
      if (!incoming || !Array.isArray(incoming.pages)) {
        return NextResponse.json({ error: 'Invalid comicPages payload' }, { status: 400 });
      }
      const toSave: MangaComicPages = {
        ...incoming,
        updated_at: new Date().toISOString(),
      };
      writeJsonAtomic(pagesPath, toSave);
      return NextResponse.json({ ok: true, comicPages: toSave });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update comic pages' },
      { status: 500 }
    );
  }
}
