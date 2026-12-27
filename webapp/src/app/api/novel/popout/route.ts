import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  getRepoRoot,
  resolveProjectDir,
  resolvePythonExe,
  safeReadJson,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import type { MangaComicPages, NovelStoryboard } from '../../../../types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function runPopoutScript(inputAbs: string, outputAbs: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const pythonExe = resolvePythonExe();
    const scriptPath = path.join(getRepoRoot(), 'scripts', 'extract_popout.py');
    const proc = spawn(pythonExe, ['-u', scriptPath, '--input', inputAbs, '--output', outputAbs], {
      cwd: getRepoRoot(),
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('Pop-out extraction timed out after 45s'));
    }, 45_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `extract_popout.py exited with code ${code}`));
        return;
      }
      if (!fs.existsSync(outputAbs)) {
        reject(new Error('extract_popout.py completed but output file was not created'));
        return;
      }
      resolve();
    });
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const project = String(body?.project || '');
    const shotId = Number(body?.shotId);
    const enabled = Boolean(body?.enabled);

    const pdir = resolveProjectDir(project);
    if (!pdir || !fs.existsSync(pdir) || !Number.isFinite(shotId)) {
      return NextResponse.json({ error: 'Invalid project or shotId' }, { status: 400 });
    }

    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const sb = safeReadJson<NovelStoryboard>(sbPath);
    if (!sb || !Array.isArray(sb.shots)) {
      return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
    }

    const shot = sb.shots.find((s) => Number(s.shot_id) === shotId);
    if (!shot) {
      return NextResponse.json({ error: `Shot ${shotId} not found` }, { status: 404 });
    }

    const padId = String(shotId).padStart(3, '0');
    const panelRel = shot.panel_image_rel || `storyboard/panels/shot_${padId}.png`;
    const panelAbs = path.resolve(pdir, panelRel);
    if (!panelAbs.startsWith(pdir + path.sep)) {
      return NextResponse.json({ error: 'Invalid panel path' }, { status: 403 });
    }
    if (!fs.existsSync(panelAbs)) {
      return NextResponse.json(
        { error: 'ยังไม่ได้เจนภาพสำหรับช็อตนี้ กรุณาเจนภาพก่อนทำ Pop-out' },
        { status: 404 }
      );
    }

    const popRel = `storyboard/panels/shot_${padId}_popout.png`;
    const popAbs = path.resolve(pdir, popRel);
    if (!popAbs.startsWith(pdir + path.sep)) {
      return NextResponse.json({ error: 'Invalid popout path' }, { status: 403 });
    }

    if (enabled) {
      await runPopoutScript(panelAbs, popAbs);
    }

    const pagesPath = path.join(pdir, 'storyboard', 'comic_pages.json');
    const comicPages = safeReadJson<MangaComicPages>(pagesPath);
    if (comicPages && Array.isArray(comicPages.pages)) {
      for (const page of comicPages.pages) {
        for (const pan of page.panels || []) {
          if (Number(pan.shot_id) === shotId) {
            pan.popout_image_rel = enabled ? popRel : '';
          }
        }
      }
      comicPages.updated_at = new Date().toISOString();
      writeJsonAtomic(pagesPath, comicPages);
    }

    return NextResponse.json({
      ok: true,
      popout_image_rel: enabled ? popRel : '',
      comicPages,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Pop-out extraction failed' },
      { status: 500 }
    );
  }
}
