import fs from 'fs';
import path from 'path';
import {
  NovelWriterBeatType,
  NovelWriterEndingStyle,
  NovelWriterNarrativeStructure,
  NovelWriterProject,
  NovelWriterStoryBeat,
} from '../types';
import { getRepoRoot, safeReadJson, sanitizeSlug, writeJsonAtomic } from './novelServer';

const VALID_NARRATIVE_STRUCTURES = new Set<NovelWriterNarrativeStructure>([
  'linear',
  'in_medias_res',
  'mystery_hook_first',
  'flashback_woven',
  'rashomon_multi_pov',
  'countdown_escalation',
  'reverse_chronology',
  'custom',
]);

const VALID_ENDING_STYLES = new Set<NovelWriterEndingStyle>([
  'happy',
  'bittersweet',
  'bad_ending',
  'bleak_tragic',
  'twist_ending',
  'open_ending',
  'pyrrhic',
  'custom',
]);

const VALID_BEAT_TYPES = new Set<NovelWriterBeatType>([
  'hook',
  'foreshadow',
  'escalation',
  'flashback',
  'midpoint_shift',
  'betrayal',
  'twist_reveal',
  'climax',
  'ending',
  'custom',
]);

export function getNovelWriterProjectsRoot(): string {
  return path.join(getRepoRoot(), 'outputs', 'novel_writer_projects');
}

export function getNovelWriterStylePresetsPath(): string {
  return path.join(getNovelWriterProjectsRoot(), '_writing_style_presets.json');
}

export function resolveWriterProjectDir(slug: string): string | null {
  const safe = sanitizeSlug(slug);
  if (!safe) return null;
  const root = getNovelWriterProjectsRoot();
  const dir = path.resolve(root, safe);
  if (!dir.startsWith(root + path.sep)) return null;
  return dir;
}

export function normalizeWriterProject(raw: any, fallbackSlug: string): NovelWriterProject {
  const now = new Date().toISOString();
  return {
    slug: sanitizeSlug(raw?.slug || fallbackSlug) || fallbackSlug,
    title: String(raw?.title || fallbackSlug || 'นิยายเรื่องใหม่').trim(),
    genre: String(raw?.genre || 'ดราม่า / โรแมนติก'),
    synopsis: String(raw?.synopsis || ''),
    world_setting: String(raw?.world_setting || ''),
    narrative_structure: VALID_NARRATIVE_STRUCTURES.has(raw?.narrative_structure)
      ? (raw.narrative_structure as NovelWriterNarrativeStructure)
      : undefined,
    ending_style: VALID_ENDING_STYLES.has(raw?.ending_style)
      ? (raw.ending_style as NovelWriterEndingStyle)
      : undefined,
    plot_twists: Array.isArray(raw?.plot_twists)
      ? raw.plot_twists.map((x: any) => String(x || '').trim()).filter(Boolean)
      : [],
    twist_blueprint: String(raw?.twist_blueprint || ''),
    story_beats: Array.isArray(raw?.story_beats)
      ? raw.story_beats
          .filter((b: any) => b && typeof b === 'object')
          .map((b: any, idx: number): NovelWriterStoryBeat => ({
            id: String(b.id || `beat_${idx + 1}`).trim(),
            chapter_hint: String(b.chapter_hint || '').trim(),
            beat_type: VALID_BEAT_TYPES.has(b.beat_type)
              ? (b.beat_type as NovelWriterBeatType)
              : 'escalation',
            title: String(b.title || '').trim(),
            detail: String(b.detail || '').trim(),
            secret_until: Boolean(b.secret_until),
          }))
      : [],
    writing_style_preset_id: String(raw?.writing_style_preset_id || '').trim() || undefined,
    writing_style: String(
      raw?.writing_style ||
        'ภาษาไทยสละสลวย บรรยายเห็นภาพ อารมณ์ลึกซึ้ง บทสนทนาเป็นธรรมชาติตามนิสัยตัวละคร ไม่สรุปข้ามฉากสำคัญ'
    ),
    pronoun_rules: String(raw?.pronoun_rules || ''),
    must_do_rules: String(raw?.must_do_rules || ''),
    must_not_do_rules: String(raw?.must_not_do_rules || ''),
    story_bible_notes: String(raw?.story_bible_notes || ''),
    pov:
      raw?.pov === 'first_person' || raw?.pov === 'third_omniscient'
        ? raw.pov
        : 'third_limited',
    intensity:
      raw?.intensity === 'sensual' || raw?.intensity === 'explicit' ? raw.intensity : 'sfw',
    language: raw?.language === 'en' ? 'en' : 'th',
    strict_thai_lock: raw?.strict_thai_lock !== false,
    target_chapters: Math.max(1, Math.min(100, Number(raw?.target_chapters) || 8)),
    context_limit_tokens: Math.max(2048, Math.min(131072, Number(raw?.context_limit_tokens) || 8192)),
    context_limit_source:
      raw?.context_limit_source === 'auto_detected' || raw?.context_limit_source === 'manual'
        ? raw.context_limit_source
        : 'profile_estimate',
    target_output_ratio: Math.max(0.4, Math.min(0.95, Number(raw?.target_output_ratio) || 0.85)),
    temperature: Math.max(0.1, Math.min(1.5, Number(raw?.temperature) || 0.68)),
    reasoning_effort:
      raw?.reasoning_effort === 'low' || raw?.reasoning_effort === 'medium'
        ? raw.reasoning_effort
        : 'off',
    characters: Array.isArray(raw?.characters) ? raw.characters : [],
    chapters: Array.isArray(raw?.chapters) ? raw.chapters : [],
    created_at: String(raw?.created_at || now),
    updated_at: String(raw?.updated_at || now),
  };
}

function stripDuplicateLeadingHeading(content: string): string {
  const lines = (content || '').replace(/\r\n/g, '\n').trim().split('\n');
  while (lines.length > 0) {
    const first = lines[0].trim();
    if (!first) {
      lines.shift();
      continue;
    }
    const cleaned = first
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\*{1,2}|\*{1,2}$/g, '')
      .trim();
    if (/^(ตอนที่|บทที่|Chapter|Episode|EP\.?|Part)\s*\d+/i.test(cleaned) && cleaned.length <= 140) {
      lines.shift();
      continue;
    }
    break;
  }
  return lines.join('\n').trim();
}

export function compileWriterProjectMarkdown(project: NovelWriterProject, onlyApproved = false): string {
  const lines: string[] = [];
  lines.push(`# ${project.title}`);
  lines.push('');
  if (project.genre) lines.push(`> **แนวเรื่อง:** ${project.genre}`);
  if (project.synopsis) {
    lines.push('');
    lines.push('## เรื่องย่อ');
    lines.push(project.synopsis.trim());
  }
  lines.push('');

  const seenNumbers = new Set<number>();
  const chapters = [...(project.chapters || [])]
    .sort((a, b) => a.chapter_number - b.chapter_number)
    .filter((ch) => {
      if (seenNumbers.has(ch.chapter_number)) return false;
      const ok = onlyApproved
        ? ch.status === 'approved' && Boolean(ch.content && ch.content.trim())
        : Boolean(ch.content && ch.content.trim());
      if (ok) seenNumbers.add(ch.chapter_number);
      return ok;
    });

  for (const ch of chapters) {
    const rawTitle = (ch.title || `ตอนที่ ${ch.chapter_number}`).trim();
    const cleanTitle = rawTitle.replace(/^ตอนที่\s*\d+\s*[:：\-—–]?\s*/i, '').trim() || rawTitle;
    lines.push(`## ตอนที่ ${ch.chapter_number}: ${cleanTitle}`);
    lines.push('');
    lines.push(stripDuplicateLeadingHeading(ch.content || ''));
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export function listWriterProjects(): NovelWriterProject[] {
  const root = getNovelWriterProjectsRoot();
  if (!fs.existsSync(root)) return [];

  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const list: NovelWriterProject[] = [];

  for (const d of dirs) {
    const jsonPath = path.join(root, d.name, 'novel.json');
    const data = safeReadJson<NovelWriterProject>(jsonPath);
    if (data) {
      list.push(normalizeWriterProject(data, d.name));
    }
  }

  return list.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

export function saveWriterProjectToDisk(project: NovelWriterProject): NovelWriterProject {
  const safeSlug = sanitizeSlug(project.slug || project.title) || `novel_${Date.now()}`;
  const dir = resolveWriterProjectDir(safeSlug);
  if (!dir) {
    throw new Error('Invalid project slug');
  }

  const normalized = normalizeWriterProject(
    {
      ...project,
      slug: safeSlug,
      updated_at: new Date().toISOString(),
    },
    safeSlug
  );

  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'novel.json'), normalized);

  // Also keep a clean compiled markdown snapshot on disk for easy reading/backup
  const compiled = compileWriterProjectMarkdown(normalized, false);
  fs.writeFileSync(path.join(dir, 'compiled_novel.md'), compiled, 'utf-8');

  return normalized;
}
