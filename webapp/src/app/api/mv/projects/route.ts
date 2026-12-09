import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

function getProjectsRoot(): string {
  return path.resolve(process.cwd(), '..', 'outputs', 'mv_projects');
}

function safeReadJson(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

function listFiles(dirPath: string, extFilter?: string[]): Record<string, { size: number; mtimeMs: number }> {
  const out: Record<string, { size: number; mtimeMs: number }> = {};
  if (!fs.existsSync(dirPath)) return out;
  for (const name of fs.readdirSync(dirPath)) {
    if (extFilter && !extFilter.some((ext) => name.toLowerCase().endsWith(ext))) continue;
    const full = path.join(dirPath, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile() && st.size > 0) {
        out[name] = { size: st.size, mtimeMs: Math.round(st.mtimeMs) };
      }
    } catch {
      // ignore
    }
  }
  return out;
}

export async function GET() {
  const root = getProjectsRoot();
  if (!fs.existsSync(root)) {
    return NextResponse.json({ projects: [] });
  }

  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const projects = dirs.map((d) => {
    const pdir = path.join(root, d.name);
    const songMeta = safeReadJson(path.join(pdir, 'song_metadata.json'));
    const audioAnalysis = safeReadJson(path.join(pdir, 'audio_analysis.json'));
    const plots = safeReadJson(path.join(pdir, 'plots.json'));
    const storyboard = safeReadJson(path.join(pdir, 'storyboard.json'));

    const refs = listFiles(path.join(pdir, 'refs'), ['.png', '.jpg', '.webp']);
    const keyframes = listFiles(path.join(pdir, 'keyframes'), ['.png', '.jpg', '.webp']);
    const shots = listFiles(path.join(pdir, 'shots'), ['.mp4']);

    const cleanMvPath = path.join(pdir, 'final_mv_clean.mp4');
    const subMvPath = path.join(pdir, 'final_mv_subtitled.mp4');

    return {
      slug: d.name,
      title: storyboard?.title || songMeta?.title || d.name,
      songMeta,
      audioAnalysis,
      plots,
      storyboard,
      files: {
        refs,
        keyframes,
        shots,
        hasCleanMv: fs.existsSync(cleanMvPath),
        hasSubtitledMv: fs.existsSync(subMvPath),
      },
    };
  });

  return NextResponse.json({ projects });
}
