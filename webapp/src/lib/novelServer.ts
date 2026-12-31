import fs from 'fs';
import path from 'path';

export function resolvePythonExe(): string {
  const candidates = [
    path.resolve(process.cwd(), '..', '..', 'comfyui-flux2-dashboard', '.venv', 'Scripts', 'python.exe'),
    'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\.venv\\Scripts\\python.exe',
    'python',
  ];
  for (const c of candidates) {
    if (c === 'python' || fs.existsSync(c)) return c;
  }
  return 'python';
}

export function getRepoRoot(): string {
  return path.resolve(process.cwd(), '..');
}

export function getNovelProjectsRoot(): string {
  return path.join(getRepoRoot(), 'outputs', 'novel_projects');
}

export function getNovelPersonasPath(): string {
  return path.join(getNovelProjectsRoot(), '_qwen_personas.json');
}

export function getNovelCinemaStylesPath(): string {
  return path.join(getNovelProjectsRoot(), '_cinema_styles.json');
}

export function getNovelBedroomCouplePosesPath(): string {
  return path.join(getNovelProjectsRoot(), '_bedroom_couple_poses.json');
}

export function getNovelOutdoorCouplePosesPath(): string {
  return path.join(getNovelProjectsRoot(), '_outdoor_couple_poses.json');
}

export function getNovelThreesome1W2MPosesPath(): string {
  return path.join(getNovelProjectsRoot(), '_threesome_1w2m_poses.json');
}

export function sanitizeSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .slice(0, 64);
}

export function resolveProjectDir(slug: string): string | null {
  const safe = sanitizeSlug(slug);
  if (!safe) return null;
  const root = getNovelProjectsRoot();
  const dir = path.resolve(root, safe);
  if (!dir.startsWith(root + path.sep)) return null;
  return dir;
}

export function safeReadJson<T = any>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

export function writeJsonAtomic(filePath: string, data: any): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

export function listFilesMap(
  dirPath: string,
  extFilter?: string[]
): Record<string, { size: number; mtimeMs: number }> {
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

export function summarizeParsedChapters(parsed: any, includeText = false) {
  if (!parsed) return null;
  const chapters = Array.isArray(parsed.chapters)
    ? parsed.chapters.map((ch: any) => ({
        chapter_index: ch.chapter_index,
        title: ch.title,
        char_count: ch.char_count,
        chunk_count: ch.chunk_count ?? (Array.isArray(ch.chunks) ? ch.chunks.length : 0),
        ...(includeText ? { text: ch.text } : {}),
      }))
    : [];

  return {
    source_filename: parsed.source_filename || '',
    parsed_at: parsed.parsed_at || '',
    total_chars: parsed.total_chars || 0,
    total_chapters: parsed.total_chapters || chapters.length,
    total_chunks: parsed.total_chunks || 0,
    chapters,
  };
}
