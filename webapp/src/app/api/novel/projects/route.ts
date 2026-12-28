import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getNovelProjectsRoot,
  listFilesMap,
  resolveProjectDir,
  safeReadJson,
  summarizeParsedChapters,
  writeJsonAtomic,
} from '../../../../lib/novelServer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const includeText = searchParams.get('includeText') === '1';

  const root = getNovelProjectsRoot();
  if (!fs.existsSync(root)) {
    return NextResponse.json({ projects: [] });
  }

  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const projects = dirs
    .map((d) => {
      const pdir = path.join(root, d.name);
      const project = safeReadJson(path.join(pdir, 'project.json')) || {
        slug: d.name,
        title: d.name,
        visual_style: 'realistic',
        manga_sub_style: 'webtoon_color',
        intensity: 'sfw',
        aspect_ratio: '16:9',
        image_engine: 'auto',
        director_persona_id: 'strict_faithful',
        cinema_style_id: 'classic_balanced',
        source_filename: '',
        created_at: '',
        updated_at: '',
      };
      if (!project.director_persona_id) {
        project.director_persona_id = 'strict_faithful';
      }
      if (!project.cinema_style_id) {
        project.cinema_style_id = 'classic_balanced';
      }
      const parsed = safeReadJson(path.join(pdir, 'source', 'parsed_chapters.json'));
      const bible = safeReadJson(path.join(pdir, 'bible', 'novel_bible.json'));
      const storyboard = safeReadJson(path.join(pdir, 'storyboard', 'storyboard.json'));
      const comicPages = safeReadJson(path.join(pdir, 'storyboard', 'comic_pages.json'));

      const refs = listFilesMap(path.join(pdir, 'bible', 'refs'), ['.png', '.jpg', '.jpeg', '.webp']);
      const outfits = listFilesMap(path.join(pdir, 'bible', 'outfits'), ['.png', '.jpg', '.jpeg', '.webp']);
      const locations = listFilesMap(path.join(pdir, 'bible', 'locations'), ['.png', '.jpg', '.jpeg', '.webp']);
      const panels = listFilesMap(path.join(pdir, 'storyboard', 'panels'), ['.png', '.jpg', '.jpeg', '.webp']);

      return {
        slug: d.name,
        project,
        parsedSummary: summarizeParsedChapters(parsed, includeText),
        bible,
        storyboard,
        comicPages,
        files: {
          refs,
          outfits,
          locations,
          panels,
        },
      };
    })
    .sort((a, b) => String(b.project?.updated_at || '').localeCompare(String(a.project?.updated_at || '')));

  return NextResponse.json({ projects });
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body.project || '');
    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const projPath = path.join(pdir, 'project.json');
    const current = safeReadJson(projPath) || { slug };
    const allowed = [
      'title',
      'visual_style',
      'manga_sub_style',
      'intensity',
      'aspect_ratio',
      'image_engine',
      'local_model',
      'director_persona_id',
      'llm_temperature',
      'cinema_style_id',
      'artistic_shot_ratio',
    ];
    for (const k of allowed) {
      if (body[k] !== undefined) {
        current[k] = body[k];
      }
    }
    current.updated_at = new Date().toISOString();
    writeJsonAtomic(projPath, current);

    return NextResponse.json({ ok: true, project: current });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update project' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get('project') || '';
    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
    fs.rmSync(pdir, { recursive: true, force: true });
    return NextResponse.json({ ok: true, deleted: slug });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete project' }, { status: 500 });
  }
}
