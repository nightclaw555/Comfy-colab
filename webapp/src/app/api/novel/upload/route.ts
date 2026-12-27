import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import {
  getNovelProjectsRoot,
  getRepoRoot,
  resolvePythonExe,
  safeReadJson,
  sanitizeSlug,
  summarizeParsedChapters,
  writeJsonAtomic,
} from '../../../../lib/novelServer';

export const dynamic = 'force-dynamic';

const execFileAsync = promisify(execFile);
const ALLOWED_EXTS = new Set(['.pdf', '.md', '.markdown', '.txt']);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('file') as File | null;
    const novelText = String(form.get('novelText') || '').trim();
    const titleInput = String(form.get('title') || '').trim();
    const slugInput = String(form.get('projectSlug') || '').trim();
    const visualStyle = String(form.get('visualStyle') || 'realistic');
    const mangaSubStyle = String(form.get('mangaSubStyle') || 'webtoon_color');
    const intensity = String(form.get('intensity') || 'sfw');
    const aspectRatio = String(form.get('aspectRatio') || '16:9');
    const imageEngine = String(form.get('imageEngine') || 'auto');
    const localModel = String(form.get('localModel') || '').trim();
    const hasWriterCharacters = form.has('writerCharacters');
    const writerCharactersRaw = hasWriterCharacters ? String(form.get('writerCharacters') || '') : '';
    const genreInput = String(form.get('genre') || '').trim();
    const synopsisInput = String(form.get('synopsis') || '').trim();

    if (!file && !novelText) {
      return NextResponse.json(
        { error: 'กรุณาเลือกไฟล์นิยาย (.pdf / .md / .txt) หรือวางเนื้อหานิยายก่อนครับ' },
        { status: 400 }
      );
    }

    let ext = '.md';
    let originalName = 'novel.md';
    let buffer: Buffer;

    if (file && file.size > 0) {
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'ไฟล์ขนาดใหญ่เกิน 50 MB' }, { status: 400 });
      }
      originalName = file.name || 'novel.md';
      ext = path.extname(originalName).toLowerCase() || '.md';
      if (!ALLOWED_EXTS.has(ext)) {
        return NextResponse.json(
          { error: `ไม่รองรับนามสกุล ${ext} (รองรับ .pdf, .md, .markdown, .txt)` },
          { status: 400 }
        );
      }
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      originalName = `${sanitizeSlug(titleInput) || 'pasted_novel'}.md`;
      buffer = Buffer.from(novelText, 'utf-8');
    }

    const baseNameForSlug = slugInput || titleInput || path.basename(originalName, ext);
    const projectsRoot = getNovelProjectsRoot();
    fs.mkdirSync(projectsRoot, { recursive: true });
    let slug = sanitizeSlug(baseNameForSlug);
    const isExplicitSlug = Boolean(slugInput);

    // Avoid empty, overly short, or digits-only slugs (e.g. Thai title "2 แม่ลูก" -> "2") colliding
    if (!isExplicitSlug) {
      const shortId = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5);
      if (!slug || slug.length < 3 || /^\d+$/.test(slug)) {
        slug = slug ? `novel_${slug}_${shortId}` : `novel_${shortId}`;
      } else if (fs.existsSync(path.join(projectsRoot, slug))) {
        slug = `${slug.slice(0, 54)}_${shortId}`;
      }
    } else if (!slug) {
      slug = `novel_${Date.now().toString(36)}`;
    }

    const projectDir = path.join(projectsRoot, slug);
    const sourceDir = path.join(projectDir, 'source');
    const isNewManualOverwrite = !hasWriterCharacters && isExplicitSlug && fs.existsSync(projectDir);
    if (isNewManualOverwrite && String(form.get('resetExisting') || '1') === '1') {
      // Clear stale bible/storyboard/parsed chapters so the new novel never mixes with the old one
      for (const staleDir of ['bible', 'storyboard']) {
        const target = path.join(projectDir, staleDir);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
        }
      }
      const oldParsed = path.join(sourceDir, 'parsed_chapters.json');
      if (fs.existsSync(oldParsed)) {
        fs.unlinkSync(oldParsed);
      }
    }
    fs.mkdirSync(sourceDir, { recursive: true });

    // Remove stale original.* files with different extension
    for (const f of fs.readdirSync(sourceDir)) {
      if (f.startsWith('original.')) {
        fs.unlinkSync(path.join(sourceDir, f));
      }
    }

    const savedSourcePath = path.join(sourceDir, `original${ext}`);
    fs.writeFileSync(savedSourcePath, buffer);

    const now = new Date().toISOString();
    const writerCharsPath = path.join(sourceDir, 'writer_characters.json');
    let writerCharactersCount = 0;
    if (hasWriterCharacters) {
      let parsedChars: any[] = [];
      try {
        const maybe = JSON.parse(writerCharactersRaw || '[]');
        if (Array.isArray(maybe)) {
          parsedChars = maybe.filter((c) => c && typeof c === 'object' && String(c.name || '').trim());
        }
      } catch {
        parsedChars = [];
      }
      if (parsedChars.length > 0) {
        writerCharactersCount = parsedChars.length;
        writeJsonAtomic(writerCharsPath, {
          source: 'novel_writer',
          genre: genreInput,
          synopsis: synopsisInput,
          updated_at: now,
          characters: parsedChars,
        });
      } else if (fs.existsSync(writerCharsPath)) {
        try {
          fs.unlinkSync(writerCharsPath);
        } catch {
          // ignore
        }
      }
    } else {
      const existingWriterChars = safeReadJson(writerCharsPath);
      if (existingWriterChars && Array.isArray(existingWriterChars.characters)) {
        writerCharactersCount = existingWriterChars.characters.length;
      }
    }

    const projectConfig = {
      slug,
      title: titleInput || path.basename(originalName, ext) || slug,
      visual_style: visualStyle === 'manga' ? 'manga' : 'realistic',
      manga_sub_style: mangaSubStyle,
      intensity,
      aspect_ratio: aspectRatio,
      image_engine: imageEngine,
      ...(localModel ? { local_model: localModel } : {}),
      source_filename: originalName,
      writer_characters_count: writerCharactersCount,
      created_at: now,
      updated_at: now,
    };
    writeJsonAtomic(path.join(projectDir, 'project.json'), projectConfig);

    const repoRoot = getRepoRoot();
    const scriptPath = path.join(repoRoot, 'scripts', 'novel_director.py');
    const pythonExe = resolvePythonExe();

    await execFileAsync(
      pythonExe,
      [
        '-u',
        scriptPath,
        '--stage',
        'parse',
        '--project',
        slug,
        '--source',
        savedSourcePath,
        '--title',
        projectConfig.title,
      ],
      {
        cwd: repoRoot,
        timeout: 60000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      }
    );

    const updatedProject = safeReadJson(path.join(projectDir, 'project.json')) || projectConfig;
    const parsed = safeReadJson(path.join(sourceDir, 'parsed_chapters.json'));

    return NextResponse.json({
      ok: true,
      slug,
      project: updatedProject,
      parsedSummary: summarizeParsedChapters(parsed, false),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.stderr || err?.message || 'อัปโหลดและแปลงนิยายไม่สำเร็จ' },
      { status: 500 }
    );
  }
}
