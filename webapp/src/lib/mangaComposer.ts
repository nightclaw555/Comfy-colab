import type {
  MangaBubble,
  MangaColorMode,
  MangaComicPages,
  MangaLayoutTemplateId,
  MangaPage,
  MangaPagePanel,
  MangaReadingOrder,
  NovelShot,
  NovelStoryboard,
} from '../types';

export interface MangaSlotTemplate {
  slot: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z_index: number;
  is_inset: boolean;
}

export const MANGA_PAGE_LAYOUT_TEMPLATES: Record<MangaLayoutTemplateId, MangaSlotTemplate[]> = {
  manga_5_inset: [
    { slot: 'top_left_wide', x: 3.0, y: 2.5, w: 60.0, h: 28.0, z_index: 1, is_inset: false },
    { slot: 'top_right_react', x: 65.5, y: 2.5, w: 31.5, h: 28.0, z_index: 1, is_inset: false },
    { slot: 'mid_inset_left', x: 4.5, y: 33.5, w: 36.0, h: 12.5, z_index: 2, is_inset: true },
    { slot: 'mid_main', x: 3.0, y: 32.5, w: 94.0, h: 35.0, z_index: 1, is_inset: false },
    { slot: 'bottom_left', x: 3.0, y: 69.5, w: 45.5, h: 28.0, z_index: 1, is_inset: false },
    { slot: 'bottom_right', x: 51.0, y: 69.5, w: 46.0, h: 28.0, z_index: 1, is_inset: false },
  ],
  manga_4_classic: [
    { slot: 'top_wide', x: 3.0, y: 2.5, w: 94.0, h: 27.0, z_index: 1, is_inset: false },
    { slot: 'mid_right', x: 50.5, y: 31.5, w: 46.5, h: 34.0, z_index: 1, is_inset: false },
    { slot: 'mid_left', x: 3.0, y: 31.5, w: 45.0, h: 34.0, z_index: 1, is_inset: false },
    { slot: 'bottom_wide', x: 3.0, y: 67.5, w: 94.0, h: 30.0, z_index: 1, is_inset: false },
  ],
  manga_4_drama: [
    { slot: 'top_right', x: 43.0, y: 2.5, w: 54.0, h: 30.0, z_index: 1, is_inset: false },
    { slot: 'top_left', x: 3.0, y: 2.5, w: 37.5, h: 30.0, z_index: 1, is_inset: false },
    { slot: 'mid_wide', x: 3.0, y: 34.5, w: 94.0, h: 31.0, z_index: 1, is_inset: false },
    { slot: 'bottom_wide', x: 3.0, y: 67.5, w: 94.0, h: 30.0, z_index: 1, is_inset: false },
  ],
  manga_3_finale: [
    { slot: 'top_wide', x: 3.0, y: 2.5, w: 94.0, h: 32.0, z_index: 1, is_inset: false },
    { slot: 'bottom_right', x: 51.0, y: 36.5, w: 46.0, h: 61.0, z_index: 1, is_inset: false },
    { slot: 'bottom_left', x: 3.0, y: 36.5, w: 45.5, h: 61.0, z_index: 1, is_inset: false },
  ],
  manga_2_spread: [
    { slot: 'top_half', x: 3.0, y: 2.5, w: 94.0, h: 46.0, z_index: 1, is_inset: false },
    { slot: 'bottom_half', x: 3.0, y: 51.0, w: 94.0, h: 46.5, z_index: 1, is_inset: false },
  ],
  manga_1_splash: [
    { slot: 'full_page', x: 3.0, y: 2.5, w: 94.0, h: 95.0, z_index: 1, is_inset: false },
  ],
};

export const MANGA_LAYOUT_LABELS: Record<MangaLayoutTemplateId, string> = {
  manga_5_inset: '6 ช่อง (มีช่องซ้อน Inset)',
  manga_4_classic: '4 ช่อง (คลาสสิก)',
  manga_4_drama: '4 ช่อง (ดราม่า)',
  manga_3_finale: '3 ช่อง (ไคลแมกซ์)',
  manga_2_spread: '2 ช่อง (ครึ่งหน้า)',
  manga_1_splash: '1 ช่อง (เต็มหน้า Splash)',
};

export function buildComicPagesFromStoryboard(
  storyboard: NovelStoryboard,
  opts?: {
    readingOrder?: MangaReadingOrder;
    colorMode?: MangaColorMode;
    existingPages?: MangaComicPages | null;
  }
): MangaComicPages {
  const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
  const mangaSub = String(storyboard?.manga_sub_style || 'webtoon_color').trim().toLowerCase();
  const resolvedColor: MangaColorMode =
    opts?.colorMode === 'bw' || opts?.colorMode === 'color'
      ? opts.colorMode
      : mangaSub === 'seinen_bw'
      ? 'bw'
      : 'color';
  const resolvedOrder: MangaReadingOrder =
    opts?.readingOrder === 'left_to_right' ? 'left_to_right' : 'right_to_left';

  const popoutMap = new Map<number, string>();
  if (opts?.existingPages?.pages) {
    for (const p of opts.existingPages.pages) {
      for (const pan of p.panels || []) {
        if (pan.popout_image_rel) {
          popoutMap.set(Number(pan.shot_id), pan.popout_image_rel);
        }
      }
    }
  }

  const byChapter = new Map<number, NovelShot[]>();
  for (const s of shots) {
    const chIdx = Number(s.chapter_index || 1);
    const list = byChapter.get(chIdx);
    if (list) list.push(s);
    else byChapter.set(chIdx, [s]);
  }

  const sortedChapters = Array.from(byChapter.keys()).sort((a, b) => a - b);
  const pages: MangaPage[] = [];
  let pageNum = 1;

  for (const chIdx of sortedChapters) {
    const chShots = byChapter.get(chIdx) || [];
    let idx = 0;
    while (idx < chShots.length) {
      const rem = chShots.length - idx;
      let take = 1;
      let tpl: MangaLayoutTemplateId = 'manga_1_splash';
      if (rem >= 6) {
        take = 6;
        tpl = 'manga_5_inset';
      } else if (rem >= 4) {
        take = 4;
        tpl = pageNum % 2 === 1 ? 'manga_4_classic' : 'manga_4_drama';
      } else if (rem === 3) {
        take = 3;
        tpl = 'manga_3_finale';
      } else if (rem === 2) {
        take = 2;
        tpl = 'manga_2_spread';
      }

      const chunk = chShots.slice(idx, idx + take);
      const slots = MANGA_PAGE_LAYOUT_TEMPLATES[tpl];
      const panels: MangaPagePanel[] = chunk.map((shot, i) => {
        const sdef = slots[i];
        const px =
          resolvedOrder === 'left_to_right'
            ? Math.round((100.0 - sdef.x - sdef.w) * 10) / 10
            : sdef.x;
        const shotId = Number(shot.shot_id);
        const existingPopout = popoutMap.get(shotId);
        return {
          shot_id: shotId,
          slot: sdef.slot,
          x: px,
          y: sdef.y,
          w: sdef.w,
          h: sdef.h,
          z_index: sdef.z_index,
          is_inset: sdef.is_inset,
          ...(existingPopout ? { popout_image_rel: existingPopout } : {}),
        };
      });

      const chPad = String(chIdx).padStart(2, '0');
      const pPad = String(pageNum).padStart(3, '0');
      pages.push({
        page_id: `ch${chPad}_p${pPad}`,
        page_number: pageNum,
        chapter_index: chIdx,
        layout_template: tpl,
        reading_order: resolvedOrder,
        color_mode: resolvedColor,
        panels,
      });
      pageNum += 1;
      idx += take;
    }
  }

  return {
    title: String(storyboard?.title || 'Manga Project'),
    reading_order: resolvedOrder,
    color_mode: resolvedColor,
    bw_contrast: opts?.existingPages?.bw_contrast ?? 118,
    updated_at: new Date().toISOString(),
    pages,
  };
}

function splitLongTextForTwoBubbles(text: string): [string, string] | null {
  if (text.length <= 80) return null;
  const mid = Math.floor(text.length / 2);
  const searchRadius = Math.min(25, Math.floor(text.length / 4));
  let bestIdx = -1;

  for (let d = 0; d <= searchRadius; d++) {
    for (const candidate of [mid + d, mid - d]) {
      if (candidate <= 0 || candidate >= text.length - 1) continue;
      const ch = text[candidate];
      if (ch === ' ' || ch === '\n' || ch === '…' || ch === '!' || ch === '?' || ch === ',' || ch === '。') {
        bestIdx = candidate;
        break;
      }
    }
    if (bestIdx !== -1) break;
  }

  if (bestIdx === -1) return null;
  const ch = text[bestIdx];
  const cut = ch === ' ' || ch === '\n' ? bestIdx : bestIdx + 1;
  const part1 = text.slice(0, cut).trim();
  const part2 = text.slice(cut).trim();
  if (!part1 || !part2) return null;
  return [part1, part2];
}

export function seedBubblesFromDialogue(shot: NovelShot): MangaBubble[] {
  const raw = String(shot?.dialogue_or_narration_th || '').trim();
  if (!raw) return [];

  const normalized = raw.replace(/\s+/g, ' ').trim();
  const hasQuotes = /["“”'‘’]/.test(normalized);
  const hasSpeakerColon = /^[^:：]{1,24}[:：]\s*\S/.test(normalized);
  const hasSpeechParticles = /(นะ|ครับ|ค่ะ|คะ|จัง|เลย|เถอะ|สิ|เหรอ|หรอก|ไหม|มั้ง|จ๊ะ|จ๋า|โว้ย|ว่ะ|เนี่ย|เอ๊ะ|อ๊ะ|เฮ้ย|โอ๊ย)[!?.…"'”’]*$/.test(
    normalized
  );
  const isSpeech = hasQuotes || hasSpeakerColon || hasSpeechParticles;

  const cleaned = normalized
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, '')
    .replace(/\s+["“”'‘’]+/g, ' ')
    .replace(/["“”'‘’]+\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const parts = splitLongTextForTwoBubbles(cleaned);
  if (isSpeech) {
    if (parts) {
      return [
        {
          id: 'b_1',
          text_th: parts[0],
          type: 'speech',
          x: 72,
          y: 18,
          tail_x: 56,
          tail_y: 44,
        },
        {
          id: 'b_2',
          text_th: parts[1],
          type: 'speech',
          x: 28,
          y: 26,
          tail_x: null,
          tail_y: null,
          connected_to: 'b_1',
        },
      ];
    }
    return [
      {
        id: 'b_1',
        text_th: cleaned,
        type: 'speech',
        x: 72,
        y: 18,
        tail_x: 56,
        tail_y: 44,
      },
    ];
  }

  if (parts) {
    return [
      {
        id: 'b_1',
        text_th: parts[0],
        type: 'narration',
        x: 50,
        y: 14,
        tail_x: null,
        tail_y: null,
      },
      {
        id: 'b_2',
        text_th: parts[1],
        type: 'narration',
        x: 50,
        y: 84,
        tail_x: null,
        tail_y: null,
        connected_to: 'b_1',
      },
    ];
  }

  return [
    {
      id: 'b_1',
      text_th: cleaned,
      type: 'narration',
      x: 50,
      y: 14,
      tail_x: null,
      tail_y: null,
    },
  ];
}

export function wrapThaiComicLines(text: string, maxChars = 10): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const limit = Math.max(4, maxChars || 10);

  let seg: { segment: (input: string) => Iterable<{ segment: string }> } | null = null;
  try {
    if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
      const SegmenterCtor = (Intl as unknown as {
        Segmenter: new (locale: string, options: { granularity: 'word' }) => {
          segment: (input: string) => Iterable<{ segment: string }>;
        };
      }).Segmenter;
      seg = new SegmenterCtor('th', { granularity: 'word' });
    }
  } catch {
    seg = null;
  }

  const out: string[] = [];
  for (const rawLine of clean
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const tokens = seg
      ? Array.from(seg.segment(rawLine), (s) => s.segment)
      : rawLine.split(/(\s+)/);
    let cur = '';
    for (const tok of tokens) {
      if (!cur) {
        cur = tok.trimStart();
        continue;
      }
      if (cur.length + tok.length <= limit) {
        cur += tok;
      } else {
        if (cur.trim()) out.push(cur.trim());
        cur = tok.trimStart();
      }
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out.length ? out : [clean];
}
