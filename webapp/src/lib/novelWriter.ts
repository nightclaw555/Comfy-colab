import {
  NovelWriterBeatType,
  NovelWriterChapter,
  NovelWriterCharacter,
  NovelWriterCharacterRole,
  NovelWriterEndingStyle,
  NovelWriterNarrativeStructure,
  NovelWriterPov,
  NovelWriterProject,
  NovelWriterReasoningEffort,
  NovelWriterStoryBeat,
  PromptIntensity,
} from '../types';
import { DEFAULT_OLLAMA_MODEL, isOllamaEndpoint, LlmMessage, normalizeLlmBaseUrl } from './promptPlus';

// ---------------------------------------------------------------------------
// Conservative Token Estimation (tuned for Qwen BPE on Thai + English)
// ---------------------------------------------------------------------------
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let thaiCount = 0;
  let cjkCount = 0;
  let otherCount = 0;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x0e00 && code <= 0x0e7f) {
      thaiCount++;
    } else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount++;
    } else {
      otherCount++;
    }
  }

  // Conservative ratios for Qwen tokenizer:
  // Thai ~1.65 chars/token, CJK ~1.1 chars/token, Latin/ASCII ~3.7 chars/token
  return Math.ceil(thaiCount / 1.65 + cjkCount / 1.1 + otherCount / 3.7);
}

export function estimateMessagesTokens(messages: LlmMessage[]): number {
  let total = 16; // base chat template framing
  for (const m of messages) {
    total += 8; // role header & delimiters
    if (typeof m.content === 'string') {
      total += estimateTextTokens(m.content);
    } else if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part.type === 'text' && part.text) {
          total += estimateTextTokens(part.text);
        }
      }
    }
  }
  return total;
}

export function tokensToApproxThaiChars(tokens: number): number {
  return Math.round(tokens * 1.75);
}

export function countThaiWordsApprox(text: string): number {
  const clean = (text || '').trim();
  if (!clean) return 0;
  const thaiChars = (clean.match(/[\u0E00-\u0E7F]/g) || []).length;
  const nonThaiWords = clean
    .replace(/[\u0E00-\u0E7F]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  // Average Thai word is ~4.5 chars
  return Math.round(thaiChars / 4.5) + nonThaiWords;
}

export function getThinkingReserve(effort: NovelWriterReasoningEffort): number {
  if (effort === 'medium') return 1400;
  if (effort === 'low') return 700;
  return 0;
}

// ---------------------------------------------------------------------------
// Strict Thai 100% GBNF Grammar (for llama.cpp server /v1/chat/completions)
// ---------------------------------------------------------------------------
// Permits ONLY Thai Unicode (U+0E00-U+0E7F), ASCII digits, whitespace, and
// standard prose/Markdown punctuation. Mathematically forbids CJK, English/Latin,
// Vietnamese accented Latin, Cyrillic, Arabic, and all other scripts at token level.
export const STRICT_THAI_GBNF_GRAMMAR =
  'root ::= [\\u0E00-\\u0E7F0-9 \\t\\r\\n.,!?;:%()\\[\\]\\"\'_*#/~+\\u2013\\u2014\\u2018\\u2019\\u201C\\u201D\\u2022\\u2026\\-]+';

// Strict Thai 100% JSON GBNF Grammars (locks JSON keys/enums while mathematically
// forbidding CJK, English/Latin, Vietnamese, Cyrillic inside EVERY string value)
const THAI_JSON_STRING_GBNF_RULES = [
  'thai-char ::= [\\u0E00-\\u0E7F0-9 .,!?;:%()\\[\\]\'_*#/~+\\u2013\\u2014\\u2018\\u2019\\u201C\\u201D\\u2022\\u2026\\-]',
  'thai-str ::= "\\"" thai-char* "\\""',
  'ws ::= [ \\t\\n\\r]*',
];

const CHAR_OBJECT_GBNF_RULES = [
  'char-obj ::= "{" ws "\\"name\\"" ws ":" ws thai-str ws "," ws "\\"role\\"" ws ":" ws role-val ws "," ws "\\"age_gender\\"" ws ":" ws thai-str ws "," ws "\\"appearance\\"" ws ":" ws thai-str ws "," ws "\\"personality\\"" ws ":" ws thai-str ws "," ws "\\"speech_style\\"" ws ":" ws thai-str ws "," ws "\\"background_motivation\\"" ws ":" ws thai-str ws "," ws "\\"relationships\\"" ws ":" ws thai-str ws "}"',
  'role-val ::= "\\"protagonist\\"" | "\\"love_interest\\"" | "\\"antagonist\\"" | "\\"supporting\\"" | "\\"other\\""',
];

export const STRICT_THAI_CHARACTERS_JSON_GRAMMAR = [
  'root ::= ws "{" ws "\\"characters\\"" ws ":" ws "[" ws char-obj ( ws "," ws char-obj )* ws "]" ws "}" ws',
  ...CHAR_OBJECT_GBNF_RULES,
  ...THAI_JSON_STRING_GBNF_RULES,
].join('\n');

export const STRICT_THAI_SINGLE_CHARACTER_JSON_GRAMMAR = [
  'root ::= ws char-obj ws',
  ...CHAR_OBJECT_GBNF_RULES,
  ...THAI_JSON_STRING_GBNF_RULES,
].join('\n');

export function buildStrictThaiChapterGuideGrammar(knownCharacterIds: string[] = []): string {
  const safeIds = Array.from(
    new Set(
      knownCharacterIds
        .map((id) => String(id || '').replace(/[^a-zA-Z0-9_\-]/g, ''))
        .filter(Boolean)
    )
  );

  const idRules =
    safeIds.length > 0
      ? [
          'id-arr ::= "[" ws ( id-str ( ws "," ws id-str )* )? ws "]"',
          `id-str ::= ${safeIds.map((id) => `"\\"${id}\\""`).join(' | ')}`,
        ]
      : ['id-arr ::= "[" ws "]"'];

  return [
    'root ::= ws "{" ws "\\"chapters\\"" ws ":" ws "[" ws chapter-obj ( ws "," ws chapter-obj )* ws "]" ws "}" ws',
    'chapter-obj ::= "{" ws "\\"chapter_number\\"" ws ":" ws int-val ws "," ws "\\"title\\"" ws ":" ws thai-str ws "," ws "\\"guide_summary\\"" ws ":" ws thai-str ws "," ws "\\"key_scenes\\"" ws ":" ws thai-str-arr ws "," ws "\\"featured_character_ids\\"" ws ":" ws id-arr ws "," ws "\\"mood_tone\\"" ws ":" ws thai-str ws "," ws "\\"cliffhanger_hook\\"" ws ":" ws thai-str ws "}"',
    'int-val ::= [1-9] [0-9]*',
    'thai-str-arr ::= "[" ws ( thai-str ( ws "," ws thai-str )* )? ws "]"',
    ...idRules,
    ...THAI_JSON_STRING_GBNF_RULES,
  ].join('\n');
}

export interface ForeignLanguageReport {
  totalMatches: number;
  cjkCount: number;
  vietnameseCount: number;
  englishCount: number;
  otherScriptCount: number;
  samples: string[];
}

export function detectForeignLanguageArtifacts(text: string): ForeignLanguageReport {
  if (!text) {
    return {
      totalMatches: 0,
      cjkCount: 0,
      vietnameseCount: 0,
      englishCount: 0,
      otherScriptCount: 0,
      samples: [],
    };
  }

  const cjk = text.match(/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+/g) || [];
  const viet =
    text.match(/[A-Za-z]*[\u00C0-\u024F\u1E00-\u1EFF][A-Za-z\u00C0-\u024F\u1E00-\u1EFF]*/g) || [];
  // Remove diacritic-containing Latin words before matching plain ASCII English words
  const withoutViet = text.replace(
    /[A-Za-z]*[\u00C0-\u024F\u1E00-\u1EFF][A-Za-z\u00C0-\u024F\u1E00-\u1EFF]*/g,
    ' '
  );
  const english = withoutViet.match(/[A-Za-z]{2,}/g) || [];
  const other =
    text.match(/[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E80-\u0EFF\u1000-\u109F\u1780-\u17FF]+/g) ||
    [];

  const sampleSet = new Set<string>();
  for (const list of [cjk, viet, other, english]) {
    for (const item of list) {
      if (sampleSet.size >= 16) break;
      sampleSet.add(item);
    }
  }

  return {
    totalMatches: cjk.length + viet.length + english.length + other.length,
    cjkCount: cjk.length,
    vietnameseCount: viet.length,
    englishCount: english.length,
    otherScriptCount: other.length,
    samples: Array.from(sampleSet),
  };
}

function sanitizeThaiContextExcerpt(text: string, strictThai: boolean): string {
  if (!text || !strictThai) return text;
  // Strip stray CJK, Cyrillic, Vietnamese-diacritic runs, and other non-Thai scripts from
  // previous-chapter tails/summaries so the model does not mimic mixed-language contamination.
  return text
    .replace(/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+/g, '')
    .replace(/[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E80-\u0EFF\u1000-\u109F\u1780-\u17FF]+/g, '')
    .replace(/[A-Za-z]*[\u00C0-\u024F\u1E00-\u1EFF][A-Za-z\u00C0-\u024F\u1E00-\u1EFF]*/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function stripLeadingChapterHeading(content: string): string {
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

// ---------------------------------------------------------------------------
// Labels & Helpers
// ---------------------------------------------------------------------------
export const WRITER_GENRE_PRESETS = [
  'โรแมนติก / ดราม่า',
  'แฟนตาซี / ต่างโลก',
  'จีนโบราณ / กำลังภายใน / เทพเซียน',
  'สืบสวน / ระทึกขวัญ / ลึกลับ',
  'อีโรติก / ผู้ใหญ่ 18+',
  'ไซไฟ / โลกอนาคต / ดิสโทเปีย',
  'สยองขวัญ / เหนือธรรมชาติ',
  'ชีวิตประจำวัน / อบอุ่นหัวใจ',
  'วาย (BL) / ยูริ (GL)',
];

export const ROLE_LABELS_TH: Record<NovelWriterCharacterRole, string> = {
  protagonist: 'ตัวเอก (Protagonist)',
  love_interest: 'พระเอก/นางเอกคู่ (Love Interest)',
  antagonist: 'ตัวร้าย / คู่ปรับ (Antagonist)',
  supporting: 'ตัวละครสมทบ (Supporting)',
  other: 'ตัวละครอื่นๆ',
};

export const POV_LABELS_TH: Record<NovelWriterPov, string> = {
  third_limited: 'บุรุษที่ 3 เจาะลึกมุมมองตัวเอก (Third-Person Limited)',
  third_omniscient: 'บุรุษที่ 3 รู้เห็นทุกตัวละคร (Third-Person Omniscient)',
  first_person: 'บุรุษที่ 1 เล่าผ่านสายตาตัวเอก (First-Person "ฉัน/ผม")',
};

export const INTENSITY_WRITER_DIRECTIVES: Record<PromptIntensity, string> = {
  sfw: 'เรททั่วไป: เน้นอารมณ์ ความสัมพันธ์ บทสนทนา และจินตนาการที่งดงาม ไม่บรรยายฉากทางเพศโจ่งแจ้ง',
  sensual:
    'เรทโรแมนติกวาบหวิว 15+–18+: ถ่ายทอดแรงดึงดูด สัมผัส อารมณ์ปรารถนา และความใกล้ชิดอย่างละเมียดละไม เย้ายวน แต่ใช้ภาษาประณีต',
  explicit:
    'เรทผู้ใหญ่เต็มรูปแบบ 18+: เขียนอย่างซื่อตรงตามโครงเรื่องและอารมณ์ของตัวละคร สามารถบรรยายฉากรัก ฉากเร่าร้อน สัมผัสทางกาย และอารมณ์ลึกซึ้งได้อย่างชัดเจน มีศิลปะ ไม่ตัดฉากหนี และไม่เซนเซอร์เมื่อเนื้อเรื่องดำเนินไปถึงจุดนั้น',
};

const ROLE_PROMPT_TH: Record<NovelWriterCharacterRole, string> = {
  protagonist: 'ตัวเอก',
  love_interest: 'พระเอกหรือนางเอกคู่',
  antagonist: 'ตัวร้ายหรือคู่ปรับ',
  supporting: 'ตัวละครสมทบ',
  other: 'ตัวละครอื่นๆ',
};

const POV_PROMPT_TH: Record<NovelWriterPov, string> = {
  third_limited: 'บุรุษที่ 3 เจาะลึกมุมมองตัวเอก',
  third_omniscient: 'บุรุษที่ 3 รู้เห็นทุกตัวละคร',
  first_person: 'บุรุษที่ 1 เล่าผ่านสายตาตัวเอก',
};

export function createEmptyCharacter(idx: number): NovelWriterCharacter {
  return {
    id: `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: `ตัวละครที่ ${idx}`,
    role: idx === 1 ? 'protagonist' : idx === 2 ? 'love_interest' : 'supporting',
    age_gender: '',
    appearance: '',
    personality: '',
    speech_style: '',
    background_motivation: '',
    relationships: '',
    user_seed: '',
    ai_designed: false,
  };
}

export function createEmptyChapter(chapterNumber: number): NovelWriterChapter {
  return {
    chapter_number: chapterNumber,
    title: `ตอนที่ ${chapterNumber}`,
    guide_summary: '',
    key_scenes: [],
    featured_character_ids: [],
    mood_tone: '',
    cliffhanger_hook: '',
    author_notes: '',
    content: '',
    status: 'outline',
    continuity_summary: '',
    revision_history: [],
    updated_at: new Date().toISOString(),
  };
}

function truncateText(text: string, maxChars: number): string {
  const s = (text || '').trim();
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 1)).trim()}…`;
}

function formatCharacterSheet(
  ch: NovelWriterCharacter,
  compact: boolean,
  ultraCompact = false,
  includeIds = true
): string {
  const roleLabel = includeIds ? ROLE_LABELS_TH[ch.role] || ch.role : ROLE_PROMPT_TH[ch.role] || ch.role;
  const personalityText = (ch.personality || ch.user_seed || '').trim();
  if (ultraCompact) {
    return `- ${ch.name} (${roleLabel}): นิสัย: ${truncateText(personalityText || '-', 120)} | คำพูด: ${truncateText(ch.speech_style || '-', 70)}`;
  }
  if (compact) {
    return [
      `- **${ch.name}**${includeIds ? ` [${ch.id}]` : ''} (${roleLabel}${ch.age_gender ? `, ${ch.age_gender}` : ''})`,
      ch.appearance ? `  • รูปลักษณ์: ${truncateText(ch.appearance, 120)}` : '',
      personalityText ? `  • นิสัยใจคอ: ${truncateText(personalityText, 240)}` : '',
      ch.speech_style ? `  • สไตล์คำพูด/สรรพนาม: ${truncateText(ch.speech_style, 160)}` : '',
      ch.background_motivation ? `  • ปูมหลัง/ปม/เป้าหมาย: ${truncateText(ch.background_motivation, 160)}` : '',
      ch.relationships ? `  • ความสัมพันธ์: ${truncateText(ch.relationships, 150)}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    `### ${ch.name} (${includeIds ? `ID: ${ch.id} | ` : ''}${roleLabel}${ch.age_gender ? ` | ${ch.age_gender}` : ''})`,
    ch.appearance ? `- รูปลักษณ์: ${ch.appearance}` : '',
    personalityText ? `- นิสัยใจคอ: ${personalityText}` : '',
    ch.speech_style ? `- สไตล์การพูด / สรรพนามแทนตัว: ${ch.speech_style}` : '',
    ch.background_motivation ? `- ปูมหลัง & ปม/เป้าหมาย: ${ch.background_motivation}` : '',
    ch.relationships ? `- ความสัมพันธ์กับตัวละครอื่น: ${ch.relationships}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function resolveChapterCharacters(
  charList: NovelWriterCharacter[],
  featuredIds: string[]
): {
  featuredChars: NovelWriterCharacter[];
  otherChars: NovelWriterCharacter[];
  hadStaleIds: boolean;
} {
  if (!Array.isArray(featuredIds) || featuredIds.length === 0) {
    return { featuredChars: charList, otherChars: [], hadStaleIds: false };
  }
  const featuredSet = new Set(featuredIds);
  const featuredChars = charList.filter((c) => featuredSet.has(c.id));
  if (featuredChars.length === 0) {
    return { featuredChars: charList, otherChars: [], hadStaleIds: true };
  }
  const otherChars = charList.filter((c) => !featuredSet.has(c.id));
  return { featuredChars, otherChars, hadStaleIds: false };
}

function formatCharacterVoiceAnchor(
  chars: NovelWriterCharacter[],
  includeIds: boolean
): string {
  if (chars.length === 0) return '';
  const lines = chars.map((ch) => {
    const roleLabel = includeIds ? ROLE_LABELS_TH[ch.role] || ch.role : ROLE_PROMPT_TH[ch.role] || ch.role;
    const personalityText = (ch.personality || ch.user_seed || '').trim();
    const motiveOrRel = [
      ch.background_motivation ? `ปม/เป้าหมาย: ${truncateText(ch.background_motivation, 90)}` : '',
      ch.relationships ? `ความสัมพันธ์: ${truncateText(ch.relationships, 90)}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    return [
      `- **${ch.name}** (${roleLabel})`,
      personalityText ? `นิสัย: ${truncateText(personalityText, 160)}` : '',
      ch.speech_style ? `เสียง/สรรพนาม: ${truncateText(ch.speech_style, 160)}` : '',
      motiveOrRel ? truncateText(motiveOrRel, 140) : '',
    ]
      .filter(Boolean)
      .join(' — ');
  });
  return [
    '## 🎯 จุดยึดคาแรคเตอร์ของตอนนี้ (ต้องสะท้อนในบทสนทนาและการกระทำ ห้ามหลุดเด็ดขาด)',
    ...lines,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Strict Per-Chapter Context Budget Engine
// ---------------------------------------------------------------------------
export interface ChapterContextBudget {
  contextLimit: number;
  inputTokens: number;
  safetyBuffer: number;
  thinkingReserve: number;
  availableOutputTokens: number;
  maxOutputTokens: number;
  targetMinThaiChars: number;
  targetMaxThaiChars: number;
  inputPercent: number;
  outputPercent: number;
  bufferPercent: number;
  wasCompressed: boolean;
  compressionNote: string;
  withinLimit: boolean;
  messages: LlmMessage[];
  characterSummary: {
    total: number;
    fullCount: number;
    compactCount: number;
    ultraCompactCount: number;
    droppedCount: number;
    hadStaleIds: boolean;
  };
}

export function buildWritingStyleDirectiveBlock(project: NovelWriterProject): string {
  const parts: string[] = [];
  if (project.writing_style?.trim()) {
    parts.push(`- การใช้ภาษาและสำนวน:\n${project.writing_style.trim()}`);
  }
  if (project.pronoun_rules?.trim()) {
    parts.push(`- กฎสรรพนามและคำเรียกแทนตัว:\n${project.pronoun_rules.trim()}`);
  }
  if (project.must_do_rules?.trim()) {
    parts.push(`- กฎเหล็กที่ต้องทำ (บังคับปฏิบัติทุกย่อหน้า):\n${project.must_do_rules.trim()}`);
  }
  if (project.must_not_do_rules?.trim()) {
    parts.push(`- กฎเหล็กที่ห้ามทำเด็ดขาด (ห้ามละเมิดแม้แต่จุดเดียว):\n${project.must_not_do_rules.trim()}`);
  }
  if (parts.length === 0) return '';
  return `## แนวทางการเขียนและกฎเหล็กของผู้เขียน (ต้องยึดถืออย่างเคร่งครัด)\n${parts.join('\n\n')}`;
}

// ---------------------------------------------------------------------------
// Story Architecture, Non-Linear Pacing & Plot Twist Blueprint Engine
// ---------------------------------------------------------------------------
export interface NarrativeOption<T extends string = string> {
  id: T;
  label: string;
  desc: string;
  promptDirective: string;
}

export const NARRATIVE_STRUCTURE_OPTIONS: NarrativeOption<NovelWriterNarrativeStructure>[] = [
  {
    id: 'linear',
    label: 'เดินเรื่องตามลำดับเวลา (ปกติ)',
    desc: 'เริ่มจากต้นไปจนจบเรียงตามเหตุการณ์ อ่านง่าย ชัดเจน',
    promptDirective: 'ดำเนินเรื่องตามลำดับเวลา แต่ยังคงใส่จังหวะขึ้นลงและแรงดึงดูดทางอารมณ์ไม่ให้เรียบแบน',
  },
  {
    id: 'in_medias_res',
    label: 'เปิดกลางวิกฤต / ฉากพีคก่อน',
    desc: 'โยนผู้อ่านเข้าสู่ฉากตึงเครียดหรือจุดแตกหักตั้งแต่ตอนแรก แล้วค่อยย้อนเล่าสาเหตุ',
    promptDirective:
      'เปิดเรื่องกลางเหตุการณ์วิกฤตหรือฉากที่มีเดิมพันสูงทันที ดึงดูดผู้อ่านตั้งแต่ย่อหน้าแรก แล้วค่อยทยอยเปิดเผยปูมหลังและสาเหตุย้อนหลังอย่างแนบเนียน',
  },
  {
    id: 'mystery_hook_first',
    label: 'โยนปมปริศนา / ผลลัพธ์ก่อน',
    desc: 'เริ่มด้วยปริศนา ศพ หรือฉากจบที่ชวนสงสัย แล้วพาผู้อ่านแกะรอยทีละชั้น',
    promptDirective:
      'เปิดเรื่องด้วยปมปริศนาหรือผลลัพธ์อันน่าตกใจที่ยังไม่เฉลยต้นเหตุ จากนั้นค่อยๆ คลายเบาะแสและหลอกล่อผู้อ่านทีละชั้นจนถึงคำตอบที่คาดไม่ถึง',
  },
  {
    id: 'flashback_woven',
    label: 'สลับอดีต–ปัจจุบัน',
    desc: 'ตัดสลับเหตุการณ์ในอดีตที่ซ่อนบาดแผล กับปัจจุบันที่ผลลัพธ์กำลังปะทุ',
    promptDirective:
      'สลับเส้นเวลาอดีตกับปัจจุบันอย่างมีจังหวะ ให้ภาพอดีตช่วยขยายความหมาย ซ่อนความจริง หรือหักล้างสิ่งที่ผู้อ่านเข้าใจในปัจจุบัน',
  },
  {
    id: 'rashomon_multi_pov',
    label: 'หลายมุมมอง / ความจริงซ้อนชั้น',
    desc: 'เหตุการณ์เดียวกันถูกเล่าผ่านสายตาต่างตัวละคร ที่ต่างฝ่ายต่างเห็นความจริงไม่ครบ',
    promptDirective:
      'ถ่ายทอดเหตุการณ์ผ่านอคติและการรับรู้ที่ไม่สมบูรณ์ของแต่ละตัวละคร ใช้ช่องว่างระหว่างความจริงกับสิ่งที่ตัวละครเชื่อสร้างความตึงเครียดและหักมุม',
  },
  {
    id: 'countdown_escalation',
    label: 'นับถอยหลังสู่หายนะ',
    desc: 'มีเส้นตายหรือสัญญาณเตือนคืบคลานเข้ามา กดดันให้เดิมพันสูงขึ้นทุกตอน',
    promptDirective:
      'สร้างแรงกดดันแบบนับถอยหลัง ทุกตอนต้องเพิ่มเดิมพัน บีบทางเลือกของตัวละครให้แคบลง และทำให้ความหายนะใกล้เข้ามาเรื่อยๆ',
  },
  {
    id: 'reverse_chronology',
    label: 'ย้อนเวลาจากปลายทาง',
    desc: 'เริ่มจากผลลัพธ์สุดท้าย แล้วไล่ย้อนกลับไปดูจุดเริ่มต้นที่ทำลายทุกอย่าง',
    promptDirective:
      'เล่าแบบย้อนกลับจากจุดแตกหักไปยังต้นตอ ทำให้ผู้อ่านค่อยๆ ตาสว่างและเจ็บปวดมากขึ้นเมื่อเห็นจุดเปลี่ยนเล็กๆ ที่นำไปสู่ชะตากรรมนั้น',
  },
  {
    id: 'custom',
    label: 'กำหนดลำดับเองตามโครงจังหวะ',
    desc: 'ให้ยึดตามลำดับตอนและจังหวะสำคัญที่ผู้เขียนวางไว้ด้านล่างทั้งหมด',
    promptDirective:
      'ปฏิบัติตามโครงสร้างและลำดับจังหวะสำคัญที่ผู้เขียนกำหนดไว้อย่างเคร่งครัด เพื่อสร้างการเล่าเรื่องที่มีเอกลักษณ์และไม่ซ้ำซาก',
  },
];

export const ENDING_STYLE_OPTIONS: NarrativeOption<NovelWriterEndingStyle>[] = [
  {
    id: 'happy',
    label: 'จบสมหวัง',
    desc: 'คลี่คลายปมหลักลงตัว ตัวละครได้รับรางวัลหรือความสุขจากการเติบโต',
    promptDirective: 'ปิดเรื่องอย่างสมหวังและคุ้มค่าต่อเส้นทางการต่อสู้ของตัวละคร โดยยังรักษาผลลัพธ์ตามเหตุและผลของเรื่อง',
  },
  {
    id: 'bittersweet',
    label: 'จบหวานอมขม',
    desc: 'สมหวังบางอย่างแต่ต้องสูญเสียบางอย่างแลกมา เหลือความอาลัยติดใจ',
    promptDirective: 'ปิดเรื่องแบบหวานอมขม ตัวละครบรรลุเป้าหมายแต่ต้องจ่ายราคาทางใจหรือสูญเสียสิ่งสำคัญอย่างไม่สามารถย้อนคืนได้',
  },
  {
    id: 'bad_ending',
    label: 'จบเลวร้าย (พ่ายแพ้/พังทลาย)',
    desc: 'ฝ่ายตัวเอกพ่ายแพ้ ถูกหักหลัง หรือตกอยู่ในสภาพเลวร้ายกว่าเดิม ห้ามปลอบใจ',
    promptDirective:
      'บังคับจบแบบเลวร้ายอย่างซื่อตรงต่อโครงเรื่อง ห้ามคลี่คลายให้จบสวยหรือปลอบใจผู้อ่าน ปล่อยให้ความพ่ายแพ้ ความสูญเสีย หรือความพังทลายเกิดขึ้นจริงและหนักแน่น',
  },
  {
    id: 'bleak_tragic',
    label: 'โศกนาฏกรรมมืดหม่น',
    desc: 'ความมืดมนกลืนกินทุกความหวัง ทิ้งแผลใจและความสิ้นหวังที่ยากจะลืม',
    promptDirective:
      'บังคับจบแบบโศกนาฏกรรมมืดหม่น ทำลายภาพลวงตาและความหวังสุดท้ายอย่างมีน้ำหนักทางอารมณ์ ห้ามใส่แสงสว่างปลอมๆ หรือทางรอดปาฏิหาริย์ตอนท้าย',
  },
  {
    id: 'twist_ending',
    label: 'จบหักมุมช็อกคนอ่าน',
    desc: 'เฉลยความจริงสุดท้ายที่พลิกความหมายของทุกฉากที่ผ่านมาทั้งเรื่อง',
    promptDirective:
      'ปิดเรื่องด้วยการหักมุมครั้งสุดท้ายที่ชวนช็อกแต่มีเหตุผลรองรับจากเบาะแสก่อนหน้า ทำให้ผู้อ่านต้องย้อนนึกถึงเหตุการณ์ทั้งหมดในมุมมองใหม่ทันที',
  },
  {
    id: 'open_ending',
    label: 'จบปลายเปิดชวนคิด',
    desc: 'ทิ้งคำถามหรือสัญญาณคลุมเครือไว้ให้ผู้อ่านตีความและจินตนาการต่อเอง',
    promptDirective:
      'ปิดเรื่องแบบปลายเปิดที่ทรงพลัง ทิ้งรายละเอียดสำคัญหรือคำใบ้สุดท้ายให้ผู้อ่านตีความได้หลายทางโดยไม่เฉลยทุกอย่างตรงๆ',
  },
  {
    id: 'pyrrhic',
    label: 'ชนะบนซากปรักหักพัง',
    desc: 'ชนะเป้าหมายที่ต้องการ แต่ไม่เหลืออะไรหรือใครที่เคยรักเลย',
    promptDirective:
      'บังคับจบแบบชนะอย่างว่างเปล่า ตัวละครได้สิ่งที่ไล่ล่ามาตลอด แต่สูญเสียจิตวิญญาณ ความสัมพันธ์ หรือทุกสิ่งที่มีความหมายจนชัยชนะไม่ต่างจากคำสาป',
  },
  {
    id: 'custom',
    label: 'กำหนดตอนจบเอง',
    desc: 'ยึดตามแผนตอนจบและจังหวะสุดท้ายที่ผู้เขียนระบุไว้ด้านล่าง',
    promptDirective: 'ปิดเรื่องตามทิศทางตอนจบเฉพาะที่ผู้เขียนกำหนดไว้ในแผนหักมุมและลำดับจังหวะอย่างเคร่งครัด',
  },
];

export const PLOT_TWIST_OPTIONS: NarrativeOption<string>[] = [
  {
    id: 'protagonist_is_villain',
    label: 'ตัวเอกคือตัวร้ายที่แท้จริง',
    desc: 'คนที่ผู้อ่านเอาใจช่วยแท้จริงเป็นต้นเหตุหรือผู้อยู่เบื้องหลังหายนะ',
    promptDirective:
      'สร้างภาพให้ตัวเอกดูน่าเห็นใจหรือมีเหตุผลชอบธรรมในช่วงต้น แต่ซ่อนเจตนาและการกระทำอันเย็นชาไว้ใต้ผิวน้ำ เพื่อพลิกให้เห็นว่าตัวเอกคือตัวร้ายตัวจริง',
  },
  {
    id: 'unreliable_narrator',
    label: 'ผู้เล่าเรื่องเชื่อถือไม่ได้',
    desc: 'ความทรงจำ คำพูด หรือมุมมองที่เล่ามีอคติ ปกปิด หรือบิดเบือนความจริง',
    promptDirective:
      'ให้ผู้เล่าเรื่องหรือตัวละครหลักมองความจริงอย่างบิดเบือน ปกปิดรายละเอียดเล็กๆ หรือตีความเหตุการณ์เข้าข้างตัวเอง เพื่อให้ผู้อ่านค่อยๆ จับพิรุธได้',
  },
  {
    id: 'ally_betrayal',
    label: 'คนใกล้ตัวหักหลัง',
    desc: 'มิตรหรือคนรักที่ไว้ใจที่สุดคือคนแทงข้างหลังในจังหวะสำคัญ',
    promptDirective:
      'ปูความสัมพันธ์และบุญคุณระหว่างตัวเอกกับคนใกล้ตัวให้แน่นแฟ้นก่อน แต่ซ่อนผลประโยชน์หรือความแค้นเล็กๆ ไว้เป็นเบาะแสก่อนการหักหลัง',
  },
  {
    id: 'false_protagonist_or_decoy',
    label: 'ตัวหลอก / เหยื่อล่อ',
    desc: 'ตัวละครหรือเป้าหมายที่ดูเหมือนเป็นจุดศูนย์กลาง แท้จริงเป็นเพียงหมากตัวหนึ่ง',
    promptDirective:
      'ดึงความสนใจของผู้อ่านไปที่เป้าหมายหรือตัวละครที่ดูสำคัญที่สุด แล้วค่อยเปิดเผยว่านั่นเป็นเพียงตัวหลอกที่เบี่ยงเบนสายตาจากแผนจริง',
  },
  {
    id: 'foreshadowing_payoff',
    label: 'หยอดเบาะแสเนียนๆ แล้วเฉลย',
    desc: 'วางรายละเอียดเล็กๆ ไว้ตั้งแต่ต้นเรื่องเพื่อกลับมาจุดระเบิดในตอนท้าย',
    promptDirective:
      'แทรกเบาะแส คำพูดสองแง่สองง่าม และวัตถุสำคัญอย่างเป็นธรรมชาติในตอนต้น โดยไม่เน้นเกินไป เพื่อให้กลับมาเชื่อมโยงและกระแทกใจตอนเฉลย',
  },
  {
    id: 'moral_corruption',
    label: 'ตัวเอกค่อยๆ เสื่อมศีลธรรม',
    desc: 'จากคนดีค่อยๆ กลืนน้ำลายและกลายเป็นปีศาจที่ตัวเองเคยเกลียด',
    promptDirective:
      'ค่อยๆ บีบให้ตัวเอกยอมประนีประนอมทางศีลธรรมทีละนิดจากเหตุผลที่ดูดี จนกระทั่งวันหนึ่งย้อนกลับมาดูก็กลายเป็นสิ่งที่ตนเองเคยรังเกียจไปแล้ว',
  },
  {
    id: 'hidden_identity',
    label: 'ตัวตนลับซ้อนชั้น',
    desc: 'ตัวละครมีหน้ากาก อดีต หรือสถานะจริงที่ตรงข้ามกับสิ่งที่ทุกคนเห็น',
    promptDirective:
      'รักษาหน้ากากและพฤติกรรมที่สอดคล้องของตัวละครไว้ แต่แอบทิ้งรอยรั่วเล็กๆ ในคำพูดหรือปฏิกิริยาที่ชี้ไปยังตัวตนลับที่แท้จริง',
  },
  {
    id: 'red_herring',
    label: 'เบาะแสหลอก / สับขาหลอก',
    desc: 'สร้างผู้ต้องสงสัยหรือทฤษฎีที่น่าเชื่อถือเพื่อหลอกให้ผู้อ่านเดาผิดทาง',
    promptDirective:
      'วางเหตุผลและแรงจูงใจที่น่าสงสัยให้แก่เป้าหมายหลอกอย่างสมจริง เพื่อให้ผู้อ่านปักใจเชื่อไปผิดทางก่อนถูกหักล้างอย่างมีเหตุผล',
  },
];

export interface BeatTypeMeta {
  id: NovelWriterBeatType;
  label: string;
  badgeClass: string;
}

export const BEAT_TYPE_OPTIONS: BeatTypeMeta[] = [
  { id: 'hook', label: 'เปิดปม / ฉากดึงดูด', badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40' },
  { id: 'foreshadow', label: 'หยอดเบาะแส', badgeClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' },
  { id: 'escalation', label: 'ไต่ระดับความตึงเครียด', badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/40' },
  { id: 'flashback', label: 'ย้อนอดีตเผยปม', badgeClass: 'bg-violet-500/20 text-violet-200 border-violet-500/40' },
  { id: 'midpoint_shift', label: 'จุดพลิกผันกลางเรื่อง', badgeClass: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/40' },
  { id: 'betrayal', label: 'หักหลัง / แทงข้างหลัง', badgeClass: 'bg-orange-500/20 text-orange-200 border-orange-500/40' },
  { id: 'twist_reveal', label: 'เฉลยหักมุมใหญ่', badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-500/40' },
  { id: 'climax', label: 'จุดพีคสูงสุด', badgeClass: 'bg-red-500/25 text-red-200 border-red-500/40' },
  { id: 'ending', label: 'ตอนจบ', badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40' },
  { id: 'custom', label: 'กำหนดเอง', badgeClass: 'bg-studio-800 text-gray-200 border-studio-600' },
];

export function createEmptyStoryBeat(index: number): NovelWriterStoryBeat {
  return {
    id: `beat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    chapter_hint: `ช่วงที่ ${index}`,
    beat_type: index === 1 ? 'hook' : 'escalation',
    title: '',
    detail: '',
    secret_until: false,
  };
}

export interface NarrativeBlueprintPreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  narrative_structure: NovelWriterNarrativeStructure;
  ending_style: NovelWriterEndingStyle;
  plot_twists: string[];
  twist_blueprint: string;
  buildBeats: (targetChapters: number) => NovelWriterStoryBeat[];
}

function makeScaledBeats(
  targetChapters: number,
  entries: Array<{
    ratio: number | [number, number];
    forceLast?: boolean;
    beat_type: NovelWriterBeatType;
    title: string;
    detail: string;
    secret_until?: boolean;
  }>
): NovelWriterStoryBeat[] {
  const total = Math.max(3, Number(targetChapters) || 8);
  const stamp = Date.now().toString(36);
  const clampCh = (n: number) => Math.max(1, Math.min(total, n));
  return entries.map((e, idx) => {
    let hint: string;
    if (e.forceLast) {
      hint = `ตอนที่ ${total} (ตอนจบ)`;
    } else if (Array.isArray(e.ratio)) {
      const a = clampCh(Math.round(total * e.ratio[0]) || 1);
      const b = clampCh(Math.round(total * e.ratio[1]) || a);
      hint = a === b ? `ตอนที่ ${a}` : `ตอนที่ ${Math.min(a, b)}–${Math.max(a, b)}`;
    } else if (e.ratio === 0) {
      hint = 'ตอนที่ 1';
    } else {
      hint = `ตอนที่ ${clampCh(Math.round(total * e.ratio))}`;
    }
    return {
      id: `beat_${stamp}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
      chapter_hint: hint,
      beat_type: e.beat_type,
      title: e.title,
      detail: e.detail,
      secret_until: Boolean(e.secret_until),
    };
  });
}

export const NARRATIVE_BLUEPRINT_PRESETS: NarrativeBlueprintPreset[] = [
  {
    id: 'villain_protagonist_twist',
    name: 'ตัวเอกคือตัวร้าย',
    badge: 'หักมุมช็อก',
    description: 'เปิดเรื่องให้ตัวเอกดูน่าสงสารและมีเหตุผล แล้วค่อยเผยว่าเขาคือผู้ชักใยหายนะตัวจริง',
    narrative_structure: 'mystery_hook_first',
    ending_style: 'twist_ending',
    plot_twists: ['protagonist_is_villain', 'unreliable_narrator', 'foreshadowing_payoff'],
    twist_blueprint:
      'ช่วงแรกให้ผู้อ่านเชื่อสนิทใจว่าตัวเอกคือเหยื่อหรือผู้พิทักษ์ที่ถูกบังคับ แต่ซ่อนรายละเอียดเล็กๆ เช่น ช่องว่างของเวลา คำโกหกแนบเนียน และผลประโยชน์ที่ตัวเอกได้รับทุกครั้งที่เกิดเหตุร้าย ก่อนพลิกเฉลยในตอนจบว่าเขาเป็นผู้ออกแบบทั้งหมดตั้งแต่แรก',
    buildBeats: (n) =>
      makeScaledBeats(n, [
        { ratio: 0, beat_type: 'hook', title: 'เปิดด้วยผลลัพธ์ของโศกนาฏกรรม', detail: 'ให้ตัวเอกปรากฏตัวในฐานะผู้รอดชีวิตหรือผู้พยายามกอบกู้สถานการณ์อย่างน่าเห็นใจ' },
        { ratio: [0.2, 0.35], beat_type: 'foreshadow', title: 'หยอดรอยรั่วเล็กๆ ในคำบอกเล่า', detail: 'แทรกความคลาดเคลื่อนเล็กน้อยในความทรงจำหรือคำพูดของตัวเอก โดยยังไม่เฉลยหรือชี้ชัด', secret_until: true },
        { ratio: 0.5, beat_type: 'midpoint_shift', title: 'โยนความผิดไปที่ผู้ต้องสงสัยอื่น', detail: 'ทำให้ตัวเอกดูเหมือนกำลังสืบหาความจริงและตกเป็นเป้าหมายของคนร้ายเงา' },
        { ratio: [0.75, 0.88], beat_type: 'twist_reveal', title: 'หลักฐานชิ้นสุดท้ายหันปลายดาบกลับ', detail: 'เปิดเผยเบาะแสที่เคยหยอดไว้ตั้งแต่ต้นเรื่องให้ชี้ตรงมายังตัวเอกอย่างไม่อาจปฏิเสธได้', secret_until: true },
        { ratio: 1, forceLast: true, beat_type: 'ending', title: 'เผยธาตุแท้ของตัวเอกในตอนจบ', detail: 'สลัดหน้ากากออกอย่างเยือกเย็น ปิดเรื่องด้วยภาพตัวเอกที่ชนะเกมของตัวเองโดยทิ้งความหนาวเยือกให้คนอ่าน' },
      ]),
  },
  {
    id: 'bleak_bad_ending',
    name: 'จบเลวร้ายมืดหม่น',
    badge: 'โศกนาฏกรรม',
    description: 'นับถอยหลังสู่ความพังทลายที่ค่อยๆ บีบคั้น ห้ามปลอบใจหรือจบสวยตอนท้าย',
    narrative_structure: 'countdown_escalation',
    ending_style: 'bleak_tragic',
    plot_twists: ['moral_corruption', 'ally_betrayal'],
    twist_blueprint:
      'ทุกการตัดสินใจที่ตัวเอกคิดว่าฉลาดหรือทำไปเพื่อปกป้องสิ่งสำคัญ กลับยิ่งเร่งให้หายนะใกล้เข้ามา และในตอนจบความหวังสุดท้ายต้องพังทลายลงจริงๆ อย่างมีเหตุผลรองรับ',
    buildBeats: (n) =>
      makeScaledBeats(n, [
        { ratio: 0, beat_type: 'hook', title: 'คำเตือนหรือเส้นตายเริ่มต้น', detail: 'เปิดฉากด้วยเดิมพันที่สูงและสัญญาณว่าบางอย่างกำลังผิดพลาดร้ายแรง' },
        { ratio: [0.25, 0.45], beat_type: 'escalation', title: 'ทางเลือกที่แลกด้วยราคาแพง', detail: 'บีบให้ตัวเอกยอมข้ามเส้นศีลธรรมเล็กๆ เพื่อซื้อเวลาหรือรักษาคนที่รัก' },
        { ratio: [0.6, 0.72], beat_type: 'betrayal', title: 'เสาหลักพังทลาย / ถูกหักหลัง', detail: 'คนที่ตัวเอกฝากความหวังไว้ที่สุดหันหลังหรือทำให้แผนการทั้งหมดพัง', secret_until: true },
        { ratio: 0.88, beat_type: 'climax', title: 'การดิ้นรนครั้งสุดท้ายที่สายเกินไป', detail: 'เปิดโอกาสให้เหมือนจะรอดได้อีกนิด ก่อนถูกความจริงบดขยี้อย่างโหดร้าย' },
        { ratio: 1, forceLast: true, beat_type: 'ending', title: 'ปิดฉากความสิ้นหวังอย่างตรงไปตรงมา', detail: 'ทิ้งผลลัพธ์อันมืดหม่นไว้ตามความจริงของเรื่อง ห้ามแทรกความหวังปลอมๆ หรือทางรอดปาฏิหาริย์' },
      ]),
  },
  {
    id: 'in_medias_res_flashback',
    name: 'เปิดกลางวิกฤตแล้วค่อยย้อน',
    badge: 'ไม่เรียงตรง',
    description: 'เปิดด้วยฉากเลือดตกยางออกหรือจุดแตกหัก แล้วตัดสลับอดีต–ปัจจุบันจนเข้าใจครบ',
    narrative_structure: 'in_medias_res',
    ending_style: 'bittersweet',
    plot_twists: ['foreshadowing_payoff', 'hidden_identity'],
    twist_blueprint:
      'ตอนแรกเปิดด้วยฉากปะทะหรือความแตกหักของตัวละครที่ดูเหมือนเกลียดกันสุดขีด จากนั้นค่อยตัดสลับอดีตให้เห็นว่าความรัก ความผูกพัน หรือคำโกหกใดที่บีบให้ทั้งคู่มาถึงจุดนี้',
    buildBeats: (n) =>
      makeScaledBeats(n, [
        { ratio: 0, beat_type: 'hook', title: 'เปิดกลางฉากแตกหัก', detail: 'โยนผู้อ่านเข้าสู่ช่วงวิกฤตที่สุดของความสัมพันธ์หรือภารกิจโดยยังไม่บอกที่มา' },
        { ratio: [0.2, 0.35], beat_type: 'flashback', title: 'ย้อนจุดเริ่มต้นของความลับ', detail: 'สลับไปเล่าอดีตที่ตรงข้ามกับปัจจุบันอย่างสิ้นเชิง เพื่อสร้างแรงกระแทกทางอารมณ์' },
        { ratio: 0.55, beat_type: 'midpoint_shift', title: 'รอยร้าวในอดีตเริ่มซ้อนทับปัจจุบัน', detail: 'เผยเหตุการณ์สำคัญที่เปลี่ยนความสัมพันธ์จากหน้ามือเป็นหลังมือ', secret_until: true },
        { ratio: 0.82, beat_type: 'climax', title: 'วนกลับมาถึงฉากเปิดในมุมมองที่ครบถ้วน', detail: 'พาเรื่องกลับมาชนฉากตอนที่ 1 แต่ตอนนี้ผู้อ่านเข้าใจทุกคำพูดและสายตาในอีกความหมาย' },
        { ratio: 1, forceLast: true, beat_type: 'ending', title: 'ปิดเรื่องด้วยราคาที่ต้องจ่าย', detail: 'จบแบบหวานอมขม เหลือทั้งการคลี่คลายและแผลใจที่ไม่อาจลบเลือน' },
      ]),
  },
  {
    id: 'layered_mystery_red_herring',
    name: 'สับขาหลอกหลายชั้น',
    badge: 'ซ่อนเงื่อน',
    description: 'วางผู้ต้องสงสัยหลอกให้ผู้อ่านเชื่อสนิทก่อนหักล้างและเผยความจริงที่ซ่อนอยู่',
    narrative_structure: 'rashomon_multi_pov',
    ending_style: 'twist_ending',
    plot_twists: ['red_herring', 'false_protagonist_or_decoy', 'foreshadowing_payoff'],
    twist_blueprint:
      'วางเบาะแสแน่นหนาให้ผู้อ่านสงสัยตัวละครรองที่ดูมีพิรุธที่สุด แต่ความจริงแล้วหมากตัวนั้นเป็นเพียงตัวหลอกที่คนบงการตัวจริงจงใจปล่อยให้ถูกจับได้',
    buildBeats: (n) =>
      makeScaledBeats(n, [
        { ratio: 0, beat_type: 'hook', title: 'ปริศนาที่ดูเหมือนมีคำตอบชัดเจน', detail: 'เกิดเหตุการณ์ผิดปกติพร้อมเบาะแสที่ชี้ไปทางเป้าหมายหลอกอย่างจงใจ' },
        { ratio: [0.25, 0.45], beat_type: 'foreshadow', title: 'ตอกย้ำผู้ต้องสงสัยหลอกควบคู่เบาะแสจริง', detail: 'ปั้นให้คนอ่านมั่นใจในทฤษฎีแรก ขณะซ่อนความผิดปกติเล็กๆ ของคนบงการจริงไว้เบื้องหลัง', secret_until: true },
        { ratio: 0.65, beat_type: 'midpoint_shift', title: 'คำตอบแรกพังทลายลง', detail: 'เผยว่าผู้ต้องสงสัยหลอกไม่มีทางทำได้ หรือแท้จริงเป็นเพียงเหยื่ออีกคนหนึ่ง' },
        { ratio: 0.85, beat_type: 'twist_reveal', title: 'ประกอบภาพจากเบาะแสที่คนอ่านมองข้าม', detail: 'เชื่อมโยงรายละเอียดเล็กๆ ที่เคยหยอดไว้เพื่อเผยโฉมหน้าและแรงจูงใจแท้จริง', secret_until: true },
        { ratio: 1, forceLast: true, beat_type: 'ending', title: 'บทสรุปที่สะเทือนความเชื่อทั้งเรื่อง', detail: 'ปิดท้ายด้วยการย้ำความหมายใหม่ของสิ่งที่เกิดขึ้นตั้งแต่หน้าแรก' },
      ]),
  },
  {
    id: 'slow_burn_corruption',
    name: 'คนดีกลายเป็นปีศาจ',
    badge: 'ดาร์ก',
    description: 'เริ่มจากผลลัพธ์อันมืดมนแล้วย้อนดูว่าความเมตตาค่อยๆ แปรเปลี่ยนเป็นความโหดร้ายอย่างไร',
    narrative_structure: 'reverse_chronology',
    ending_style: 'pyrrhic',
    plot_twists: ['moral_corruption', 'unreliable_narrator'],
    twist_blueprint:
      'ตัวเอกเชื่อมาตลอดว่าทุกสิ่งที่ทำไปนั้นจำเป็นและยุติธรรม ค่อยๆ แสดงให้เห็นว่าเส้นศีลธรรมถูกขยับออกไปทีละก้าว จนกระทั่งชนะทุกอย่างแต่ไม่เหลือความเป็นมนุษย์อีกแล้ว',
    buildBeats: (n) =>
      makeScaledBeats(n, [
        { ratio: 0, beat_type: 'hook', title: 'ภาพปลายทางที่เย็นชาไร้หัวใจ', detail: 'เปิดด้วยภาพตัวเอกที่ก้าวขึ้นสู่จุดสูงสุดหรือทำเรื่องโหดเหี้ยมอย่างไม่ลังเล' },
        { ratio: [0.22, 0.4], beat_type: 'flashback', title: 'ย้อนดูวันที่ตัวเอกยังเป็นคนดี', detail: 'ให้เห็นบาดแผล ความฝัน และความตั้งใจบริสุทธิ์ในอดีตที่ค่อยๆ ถูกโลกบิดเบือน' },
        { ratio: 0.6, beat_type: 'escalation', title: 'การยอมจำนนทางศีลธรรมครั้งแรก', detail: 'จังหวะสำคัญที่ตัวเอกตัดสินใจทำสิ่งที่ผิดเพื่อปกป้องสิ่งที่ตัวเองรัก' },
        { ratio: 0.82, beat_type: 'climax', title: 'จุดที่หันหลังกลับไม่ได้อีกแล้ว', detail: 'ตัวเอกทำลายสิ่งที่เคยเป็นตัวตนเดิมของตัวเองจนหมดสิ้นเพื่อชัยชนะ', secret_until: true },
        { ratio: 1, forceLast: true, beat_type: 'ending', title: 'ชัยชนะบนความว่างเปล่า', detail: 'ได้ทุกอย่างที่เคยต้องการ แต่ไม่มีใครเหลืออยู่ข้างกายและความมืดมนกลายเป็นนิรันดร์' },
      ]),
  },
];

export function hasCustomNarrativeArchitecture(project: NovelWriterProject): boolean {
  const hasStructure = Boolean(project.narrative_structure && project.narrative_structure !== 'linear');
  const hasEnding = Boolean(project.ending_style);
  const hasTwists = Array.isArray(project.plot_twists) && project.plot_twists.length > 0;
  const hasBlueprint = Boolean(project.twist_blueprint && project.twist_blueprint.trim());
  const hasBeats = Array.isArray(project.story_beats) && project.story_beats.length > 0;
  return hasStructure || hasEnding || hasTwists || hasBlueprint || hasBeats;
}

export function buildNarrativeCraftSystemDirective(project: NovelWriterProject): string {
  if (!hasCustomNarrativeArchitecture(project)) return '';
  const hasSecretBeat = (project.story_beats || []).some((b) => b.secret_until);
  const endingMeta = project.ending_style
    ? ENDING_STYLE_OPTIONS.find((o) => o.id === project.ending_style)
    : undefined;
  const lines = [
    '## ศาสตร์การเล่าเรื่องและความแยบยล (ต้องปฏิบัติอย่างเคร่งครัด)',
    '- หลีกเลี่ยงการเล่าเรื่องแบบเส้นตรงทื่อๆ หรือเฉลยทุกอย่างตรงไปตรงมา ใช้เบาะแสย่อย นัยแฝง ความขัดแย้งระหว่างคำพูดกับการกระทำ และจังหวะดึง–ปล่อยอารมณ์เพื่อให้เรื่องมีชั้นเชิง',
    '- หากมีจุดพลิกผันหรือความลับที่ยังไม่ถึงช่วงเฉลย ให้หยอดรายละเอียดเล็กๆ ที่สมเหตุสมผลและกลับมาเชื่อมโยงได้ในภายหลังเท่านั้น ห้ามบอกใบ้ตรงเกินไปหรือสปอยล์ล่วงหน้า',
  ];
  if (hasSecretBeat) {
    lines.push(
      '- กฎเหล็กกันสปอยล์: จังหวะที่ระบุว่าซ่อนเฉลย ห้ามเปิดเผยความจริงหรือเฉลยตัวตน/แผนการในตอนก่อนถึงช่วงนั้นเด็ดขาด'
    );
  }
  if (endingMeta) {
    lines.push(`- ความซื่อตรงต่อตอนจบ (${endingMeta.label}): ${endingMeta.promptDirective}`);
  }
  return lines.join('\n');
}

export function buildNarrativeArchitectureBlock(
  project: NovelWriterProject,
  options?: { forChapterNumber?: number; compact?: boolean }
): string {
  if (!hasCustomNarrativeArchitecture(project)) return '';

  const compact = Boolean(options?.compact);
  const lines: string[] = [];

  if (project.narrative_structure && project.narrative_structure !== 'linear') {
    const meta = NARRATIVE_STRUCTURE_OPTIONS.find((o) => o.id === project.narrative_structure);
    if (meta) {
      lines.push(`- โครงสร้างการเล่าเรื่อง: **${meta.label}** — ${meta.promptDirective}`);
    }
  }

  if (project.ending_style) {
    const meta = ENDING_STYLE_OPTIONS.find((o) => o.id === project.ending_style);
    if (meta) {
      lines.push(`- ทิศทางตอนจบ: **${meta.label}** — ${meta.promptDirective}`);
    }
  }

  const twistIds = Array.isArray(project.plot_twists) ? project.plot_twists : [];
  if (twistIds.length > 0) {
    const twistLabels = twistIds
      .map((id) => {
        const meta = PLOT_TWIST_OPTIONS.find((o) => o.id === id);
        if (!meta) return '';
        return compact ? meta.label : `${meta.label} (${meta.promptDirective})`;
      })
      .filter(Boolean);
    if (twistLabels.length > 0) {
      lines.push(
        compact
          ? `- ลูกเล่นความแยบยล/หักมุม: ${twistLabels.join(' / ')}`
          : `- ลูกเล่นความแยบยล/หักมุม:\n${twistLabels.map((t) => `  • ${t}`).join('\n')}`
      );
    }
  }

  if (project.twist_blueprint?.trim()) {
    lines.push(
      `- แผนหักมุม/ความลับสำคัญของผู้เขียน:\n${truncateText(
        project.twist_blueprint.trim(),
        compact ? 360 : 1200
      )}`
    );
  }

  const beats = (project.story_beats || []).filter(
    (b) => (b.title && b.title.trim()) || (b.detail && b.detail.trim())
  );
  if (beats.length > 0) {
    lines.push('- ลำดับตอนและจังหวะสำคัญที่ต้องยึดถือ:');
    beats.forEach((b, idx) => {
      const typeLabel = BEAT_TYPE_OPTIONS.find((t) => t.id === b.beat_type)?.label || 'เหตุการณ์สำคัญ';
      const hint = b.chapter_hint?.trim() || `ช่วงที่ ${idx + 1}`;
      const lockTag = b.secret_until
        ? ' [ซ่อนเฉลยจนกว่าจะถึงช่วงนี้ — ตอนก่อนหน้าให้หยอดเบาะแสแนบเนียนเท่านั้น ห้ามเฉลยก่อน]'
        : '';
      const detailText = b.detail?.trim()
        ? `: ${truncateText(b.detail.trim(), compact ? 120 : 320)}`
        : '';
      lines.push(
        `  ${idx + 1}. [${hint} | ${typeLabel}] ${b.title?.trim() || 'จังหวะสำคัญ'}${detailText}${lockTag}`
      );
    });
  }

  if (options?.forChapterNumber && project.target_chapters) {
    lines.push(
      `- ตำแหน่งปัจจุบัน: **ตอนที่ ${options.forChapterNumber} จากทั้งหมด ${project.target_chapters} ตอน** (เทียบตำแหน่งกับลำดับจังหวะด้านบนอย่างเคร่งครัด)`
    );
  }

  if (lines.length === 0) return '';
  return `## สถาปัตยกรรมการเล่าเรื่อง ลำดับตอน & แผนหักมุม\n${lines.join('\n')}`;
}

export function planChapterContext(
  project: NovelWriterProject,
  chapterNumber: number,
  extraInstruction = ''
): ChapterContextBudget {
  const contextLimit = Math.max(2048, Number(project.context_limit_tokens) || 8192);
  const thinkingReserve = getThinkingReserve(project.reasoning_effort);
  const safetyBuffer = Math.max(256, Math.round(contextLimit * 0.05));
  // Reserve at least ~52-55% of total context for the generated chapter itself
  const maxInputBudget = Math.max(
    900,
    Math.floor((contextLimit - safetyBuffer - thinkingReserve) * 0.44)
  );

  const sortedChapters = [...(project.chapters || [])].sort(
    (a, b) => a.chapter_number - b.chapter_number
  );
  const targetChapter =
    sortedChapters.find((c) => c.chapter_number === chapterNumber) ||
    createEmptyChapter(chapterNumber);
  const prevChapters = sortedChapters.filter((c) => c.chapter_number < chapterNumber);
  const nextChapter = sortedChapters.find((c) => c.chapter_number === chapterNumber + 1) || null;

  const { featuredChars, otherChars, hadStaleIds } = resolveChapterCharacters(
    project.characters || [],
    targetChapter.featured_character_ids || []
  );

  const getCharacterPlanForLevel = (level: 0 | 1 | 2 | 3) => {
    const charList = project.characters || [];
    let featuredMode: 'full' | 'compact' | 'ultraCompact' = 'full';
    let otherMode: 'full' | 'compact' | 'ultraCompact' | 'drop' = 'compact';
    let shownOther: NovelWriterCharacter[] = otherChars;

    if (level === 0) {
      featuredMode = 'full';
      otherMode = contextLimit >= 16384 && charList.length <= 5 ? 'full' : 'compact';
    } else if (level === 1) {
      // Shrink memory/tail first before touching main characters
      featuredMode = 'full';
      otherMode = 'compact';
    } else if (level === 2) {
      featuredMode = 'compact';
      otherMode = 'ultraCompact';
    } else {
      featuredMode = featuredChars.length <= 3 ? 'compact' : 'ultraCompact';
      if (featuredChars.length > 4) {
        otherMode = 'drop';
        shownOther = [];
      } else {
        otherMode = 'ultraCompact';
        shownOther = otherChars.slice(0, 4);
      }
    }

    const droppedCount = otherChars.length - shownOther.length;
    const summary = {
      total: charList.length,
      fullCount:
        (featuredMode === 'full' ? featuredChars.length : 0) +
        (otherMode === 'full' ? shownOther.length : 0),
      compactCount:
        (featuredMode === 'compact' ? featuredChars.length : 0) +
        (otherMode === 'compact' ? shownOther.length : 0),
      ultraCompactCount:
        (featuredMode === 'ultraCompact' ? featuredChars.length : 0) +
        (otherMode === 'ultraCompact' ? shownOther.length : 0),
      droppedCount,
      hadStaleIds,
    };

    return { featuredMode, otherMode, shownOther, summary };
  };

  const buildMessagesAtLevel = (level: 0 | 1 | 2 | 3, targetOutputTokensHint: number): LlmMessage[] => {
    const isThai = project.language !== 'en';
    const strictThai = isThai && project.strict_thai_lock !== false;

    const langInstruction = isThai
      ? strictThai
        ? 'เขียนเนื้อหานิยายทั้งหมดเป็นภาษาไทยล้วนร้อยเปอร์เซ็นต์ที่สละสลวย มีชีวิตชีวา อ่านลื่นไหลเหมือนนักเขียนนิยายมืออาชีพ — ห้ามใช้อักษรภาษาจีน ญี่ปุ่น เกาหลี เวียดนาม รัสเซีย หรือคำภาษาอังกฤษปะปนเด็ดขาดแม้แต่คำเดียว คำทับศัพท์หรือชื่อเฉพาะทุกคำต้องเขียนด้วยอักษรไทยเท่านั้น'
        : 'เขียนเนื้อหานิยายทั้งหมดเป็นภาษาไทยที่สละสลวย มีชีวิตชีวา อ่านลื่นไหลเหมือนนักเขียนนิยายมืออาชีพ ห้ามมีภาษาจีน เวียดนาม ญี่ปุ่น เกาหลี หรือรัสเซียปะปนเด็ดขาด'
      : 'Write the entire novel chapter in natural, vivid literary English.';

    const targetMinChars = Math.max(
      1200,
      Math.round(tokensToApproxThaiChars(targetOutputTokensHint) * 0.68)
    );
    const targetMaxChars = Math.max(
      1800,
      Math.round(tokensToApproxThaiChars(targetOutputTokensHint) * 0.9)
    );

    const styleBlock = buildWritingStyleDirectiveBlock(project);
    const narrativeCraftBlock = buildNarrativeCraftSystemDirective(project);

    const systemContent = [
      'คุณคือนักเขียนนิยายมืออาชีพระดับเบสต์เซลเลอร์ที่เชี่ยวชาญการเล่าเรื่องแบบหลายตอนต่อเนื่อง',
      langInstruction,
      `มุมมองการเล่าเรื่อง: ${POV_PROMPT_TH[project.pov]}`,
      `ระดับความเข้มข้นของเนื้อหา: ${INTENSITY_WRITER_DIRECTIVES[project.intensity]}`,
      styleBlock,
      narrativeCraftBlock,
      'กฎเหล็กในการเขียนตอนนี้:',
      strictThai
        ? '1. ใช้ภาษาไทยล้วนทุกคำตั้งแต่ต้นจนจบ ห้ามมีอักษรจีน อักษรเวียดนาม อักษรรัสเซีย หรือคำภาษาอังกฤษหลุดปนมาเด็ดขาด'
        : '1. เขียนด้วยภาษาหลักที่กำหนดอย่างสม่ำเสมอ ห้ามหลุดคำภาษาจีน เวียดนาม หรือภาษาอื่นปะปนเด็ดขาด',
      '2. เขียนเป็น "เนื้อหานิยายจริง" เต็มรูปแบบ มีทั้งบทบรรยายฉาก อารมณ์ความรู้สึก ภาษากาย และบทสนทนา — ห้ามเขียนเป็นโครงเรื่องย่อหรือรายการหัวข้อย่อย',
      '3. **ยึดคาแรคเตอร์ตัวละครอย่างเคร่งครัด**: ต้องสะท้อนนิสัยใจคอ (personality), สไตล์การพูดและสรรพนาม/คำติดปาก (speech_style), ปมและแรงจูงใจ (background_motivation), พลวัตความสัมพันธ์ (relationships), และรูปลักษณ์/ภาษากาย (appearance) ของแต่ละตัวละครลงในการกระทำและบทสนทนาจริง — หาก "สไตล์คำพูด/สรรพนามเฉพาะของตัวละคร" ทับซ้อนหรือขัดกับ "กฎสรรพนามทั่วไป" ให้ยึดสรรพนามและน้ำเสียงเฉพาะของตัวละครนั้นเป็นหลักเสมอ',
      '4. ต่อเนื่องจากเหตุการณ์และอารมณ์ปิดท้ายของตอนก่อนหน้าอย่างแนบเนียน ห้ามขัดแย้งกับข้อเท็จจริงที่เกิดขึ้นแล้ว',
      '5. เดินเรื่องให้ครบทุกฉากสำคัญในไกด์ของตอนนี้ และ **ห้ามเขียนเลยเข้าสู่เหตุการณ์ของตอนถัดไป**',
      `6. **กฎควบคุมความยาว (สำคัญมาก)**: งบความยาวของตอนนี้คือประมาณ ${targetMinChars.toLocaleString()}–${targetMaxChars.toLocaleString()} ตัวอักษร กรุณาวางจังหวะเปิดตอน -> ดำเนินเรื่อง -> จุดพีค -> ปิดตอนและทิ้งปมให้จบอย่างสมบูรณ์สวยงามภายในงบนี้ ห้ามปล่อยให้เรื่องค้างหรือขาดกลางประโยคเด็ดขาด`,
      '7. ส่งออกเฉพาะเนื้อหานิยายของตอนนี้โดยขึ้นต้นย่อหน้าแรกของเรื่องทันที ไม่ต้องเขียนหัวข้อชื่อตอนซ้ำ ไม่ต้องใส่คำอธิบายนอกเรื่อง หรือคำแนะนำท้ายตอน',
    ]
      .filter(Boolean)
      .join('\n');

    // Characters section with character-preserving adaptive compression (omit ASCII char IDs in Thai prose prompt)
    const { featuredMode, otherMode, shownOther } = getCharacterPlanForLevel(level);
    const charBlocks: string[] = [];
    if (featuredChars.length > 0) {
      charBlocks.push('## ตัวละครหลักในตอนนี้');
      for (const ch of featuredChars) {
        charBlocks.push(
          formatCharacterSheet(ch, featuredMode !== 'full', featuredMode === 'ultraCompact', !isThai)
        );
      }
    }
    if (shownOther.length > 0 && otherMode !== 'drop') {
      charBlocks.push('## ตัวละครอื่นในเรื่อง (อ้างอิง)');
      for (const ch of shownOther) {
        charBlocks.push(
          formatCharacterSheet(ch, otherMode !== 'full', otherMode === 'ultraCompact', !isThai)
        );
      }
    }

    // Continuity Memory section with adaptive compression
    const memoryBlocks: string[] = [];
    if (prevChapters.length > 0) {
      memoryBlocks.push('## ความจำต่อเนื่องจากตอนก่อนหน้า (เหตุการณ์ที่เกิดขึ้นแล้วจริง)');
      const keepRecentCount = level === 0 ? 4 : level === 1 ? 3 : level === 2 ? 2 : 1;
      const older = prevChapters.slice(0, Math.max(0, prevChapters.length - keepRecentCount));
      const recent = prevChapters.slice(Math.max(0, prevChapters.length - keepRecentCount));

      if (older.length > 0) {
        const maxOlderPerCh = level === 0 ? 220 : level === 1 ? 140 : 90;
        const maxOlderCount = level >= 2 ? 6 : older.length;
        const shownOlder = older.slice(-maxOlderCount);
        for (const ch of shownOlder) {
          const rawSum =
            ch.continuity_summary?.trim() ||
            ch.guide_summary?.trim() ||
            truncateText(ch.content, maxOlderPerCh);
          const sum = sanitizeThaiContextExcerpt(rawSum, strictThai);
          memoryBlocks.push(
            `- ตอนที่ ${ch.chapter_number} (${ch.title}): ${truncateText(sum, maxOlderPerCh)}`
          );
        }
      }

      for (const ch of recent) {
        const rawSum =
          ch.continuity_summary?.trim() ||
          ch.guide_summary?.trim() ||
          truncateText(ch.content, 300);
        const sum = sanitizeThaiContextExcerpt(rawSum, strictThai);
        const maxRecentChars = level === 0 ? 450 : level === 1 ? 280 : 200;
        memoryBlocks.push(
          `### ตอนที่ ${ch.chapter_number}: ${ch.title} ${ch.status === 'approved' ? '(อนุมัติแล้ว)' : '(ร่าง)'}\n${truncateText(sum, maxRecentChars)}`
        );
      }

      // Immediate previous chapter ending tail for seamless prose handoff
      const immediatePrev = prevChapters[prevChapters.length - 1];
      if (immediatePrev?.content?.trim()) {
        const tailLen = level === 0 ? 900 : level === 1 ? 500 : level === 2 ? 280 : 180;
        const trimmed = sanitizeThaiContextExcerpt(
          stripLeadingChapterHeading(immediatePrev.content),
          strictThai
        );
        const tail = trimmed.length > tailLen ? `...${trimmed.slice(-tailLen)}` : trimmed;
        memoryBlocks.push(
          `### ช่วงท้ายสุดของตอนที่ ${immediatePrev.chapter_number} (ให้เขียนต่อจากจังหวะนี้โดยตรง):\n"""\n${tail}\n"""`
        );
      }
    }

    // Current chapter guide
    const cleanScenes = (targetChapter.key_scenes || [])
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const scenesText =
      cleanScenes.length > 0
        ? cleanScenes.map((s, idx) => `  ${idx + 1}. ${s}`).join('\n')
        : '  (เดินเรื่องตามโครงเรื่องย่อยด้านบนอย่างเป็นธรรมชาติ)';

    const userSections = [
      `# ข้อมูลนิยาย: ${project.title}`,
      project.genre ? `แนวเรื่อง: ${project.genre}` : '',
      project.synopsis
        ? `## เรื่องย่อหลัก\n${truncateText(project.synopsis, level >= 2 ? 500 : 1200)}`
        : '',
      project.world_setting
        ? `## โลก / ฉากหลัง\n${truncateText(project.world_setting, level >= 2 ? 320 : 750)}`
        : '',
      project.story_bible_notes && level < 3
        ? `## กฎโลก / โน้ตสำคัญตลอดเรื่อง\n${truncateText(project.story_bible_notes, level >= 2 ? 260 : 600)}`
        : '',
      buildNarrativeArchitectureBlock(project, {
        forChapterNumber: targetChapter.chapter_number,
        compact: level >= 2,
      }),
      charBlocks.join('\n'),
      memoryBlocks.join('\n\n'),
      `## 🎯 ไกด์สำหรับตอนที่ต้องเขียนตอนนี้: ตอนที่ ${targetChapter.chapter_number} — ${targetChapter.title}`,
      targetChapter.guide_summary ? `- โครงเรื่องย่อยของตอน: ${targetChapter.guide_summary}` : '',
      `- ฉากสำคัญที่ต้องเกิดในตอนนี้:\n${scenesText}`,
      targetChapter.mood_tone ? `- โทนอารมณ์ของตอน: ${targetChapter.mood_tone}` : '',
      targetChapter.cliffhanger_hook
        ? `- จุดปิดตอน / ปมทิ้งท้าย: ${targetChapter.cliffhanger_hook}`
        : '',
      targetChapter.author_notes
        ? `- คำสั่งพิเศษจากผู้เขียนสำหรับตอนนี้: ${targetChapter.author_notes}`
        : '',
      nextChapter
        ? `- (อ้างอิงเพื่อปูทางเท่านั้น ห้ามเขียนล้ำเข้าไป) ตอนถัดไปคือ ตอนที่ ${nextChapter.chapter_number}: ${nextChapter.title} — ${truncateText(nextChapter.guide_summary, 160)}`
        : '',
      extraInstruction.trim()
        ? `## คำสั่งเพิ่มเติมจากผู้เขียนรอบนี้:\n${extraInstruction.trim()}`
        : '',
      formatCharacterVoiceAnchor(featuredChars, !isThai),
      `กรุณาเขียน **ตอนที่ ${targetChapter.chapter_number}: ${targetChapter.title}** ฉบับเต็มให้สมบูรณ์ตอนนี้เลย`,
    ]
      .filter(Boolean)
      .join('\n\n');

    return [
      { role: 'system', content: systemContent },
      { role: 'user', content: userSections },
    ];
  };

  // First pass estimate to determine compression level
  let chosenLevel: 0 | 1 | 2 | 3 = 0;
  let compressionNote = '';
  let provisionalOutput = Math.max(
    512,
    Math.floor((contextLimit - safetyBuffer - thinkingReserve) * 0.52 * project.target_output_ratio)
  );
  let messages = buildMessagesAtLevel(0, provisionalOutput);
  let inputTokens = estimateMessagesTokens(messages);

  if (inputTokens > maxInputBudget) {
    for (const lvl of [1, 2, 3] as const) {
      const candidate = buildMessagesAtLevel(lvl, provisionalOutput);
      const tok = estimateMessagesTokens(candidate);
      chosenLevel = lvl;
      messages = candidate;
      inputTokens = tok;
      if (tok <= maxInputBudget) break;
    }
    compressionNote =
      chosenLevel === 1
        ? 'ย่อช่วงท้ายตอนก่อนหน้าและความจำตอนเก่าเล็กน้อยเพื่อสงวนพื้นที่เขียนตอนนี้ให้เต็มที่'
        : chosenLevel === 2
        ? 'บีบอัดข้อมูลตัวละครสมทบและความจำตอนเก่าให้กระชับเพื่อให้ไม่เกิน Context Limit'
        : 'บีบอัดบริบทระดับสูงสุดเพื่อให้ตอนที่เขียนยังคงเหลือโควต้า Output อย่างปลอดภัย';
  }

  // Recompute exact available output tokens after compression
  const availableOutputTokens = Math.max(
    512,
    contextLimit - inputTokens - safetyBuffer - thinkingReserve
  );
  const maxOutputTokens = Math.max(
    512,
    Math.min(availableOutputTokens, Math.floor(availableOutputTokens * project.target_output_ratio))
  );

  // Rebuild once with the final exact maxOutputTokens hint embedded in the prompt
  messages = buildMessagesAtLevel(chosenLevel, maxOutputTokens);
  inputTokens = estimateMessagesTokens(messages);

  const finalAvailable = Math.max(
    384,
    contextLimit - inputTokens - safetyBuffer - thinkingReserve
  );
  const finalMaxOutput = Math.max(
    384,
    Math.min(finalAvailable, Math.floor(finalAvailable * project.target_output_ratio))
  );

  const targetMinThaiChars = Math.max(
    900,
    Math.round(tokensToApproxThaiChars(finalMaxOutput) * 0.65)
  );
  const targetMaxThaiChars = Math.max(
    1400,
    Math.round(tokensToApproxThaiChars(finalMaxOutput) * 0.9)
  );

  const totalUsed = inputTokens + finalMaxOutput + safetyBuffer + thinkingReserve;

  return {
    contextLimit,
    inputTokens,
    safetyBuffer,
    thinkingReserve,
    availableOutputTokens: finalAvailable,
    maxOutputTokens: finalMaxOutput,
    targetMinThaiChars,
    targetMaxThaiChars,
    inputPercent: Math.min(100, Math.round((inputTokens / contextLimit) * 100)),
    outputPercent: Math.min(100, Math.round((finalMaxOutput / contextLimit) * 100)),
    bufferPercent: Math.min(
      100,
      Math.round(((safetyBuffer + thinkingReserve) / contextLimit) * 100)
    ),
    wasCompressed: chosenLevel > 0,
    compressionNote,
    withinLimit: totalUsed <= contextLimit && inputTokens < contextLimit - 512,
    messages,
    characterSummary: getCharacterPlanForLevel(chosenLevel).summary,
  };
}

// ---------------------------------------------------------------------------
// Revise Chapter Context Planner (Strict Context Limit Enforcement)
// ---------------------------------------------------------------------------
export interface ReviseChapterPlan {
  messages: LlmMessage[];
  inputTokens: number;
  maxOutputTokens: number;
  contextLimit: number;
  isTightContext: boolean;
  warning?: string;
}

export function planReviseChapterContext(
  project: NovelWriterProject,
  chapter: NovelWriterChapter,
  revisionFeedback: string
): ReviseChapterPlan {
  const contextLimit = Math.max(2048, Number(project.context_limit_tokens) || 8192);
  const thinkingReserve = getThinkingReserve(project.reasoning_effort);
  const safetyBuffer = Math.max(256, Math.round(contextLimit * 0.05));

  const { featuredChars, otherChars } = resolveChapterCharacters(
    project.characters || [],
    chapter.featured_character_ids || []
  );
  const isThai = project.language !== 'en';
  const strictThai = isThai && project.strict_thai_lock !== false;

  const draftText = stripLeadingChapterHeading(chapter.content || '');
  const draftTokens = estimateTextTokens(draftText);

  const hasGenerousHeadroom = contextLimit >= 16384 && draftTokens < contextLimit * 0.35;
  const charSections: string[] = [];
  if (featuredChars.length > 0) {
    charSections.push(
      `## ตัวละครหลักในตอนนี้ (อ้างอิงนิสัย/คำพูด/ปม)\n${featuredChars
        .map((c) => formatCharacterSheet(c, !hasGenerousHeadroom, false, !isThai))
        .join('\n')}`
    );
  }
  if (otherChars.length > 0) {
    charSections.push(
      `## ตัวละครอื่นในเรื่อง (อ้างอิง)\n${otherChars
        .map((c) => formatCharacterSheet(c, true, !hasGenerousHeadroom, !isThai))
        .join('\n')}`
    );
  }
  const characterContextBlock = charSections.join('\n\n');

  const styleBlock = buildWritingStyleDirectiveBlock(project);
  const narrativeCraftBlock = buildNarrativeCraftSystemDirective(project);

  const systemPrompt = [
    'คุณคือบรรณาธิการและนักเขียนนิยายมืออาชีพ หน้าที่ของคุณคือปรับปรุงแก้ไขเนื้อหานิยายตอนนี้ตามคำสั่งของผู้เขียน',
    isThai
      ? strictThai
        ? 'เขียนและปรับปรุงด้วยภาษาไทยล้วนร้อยเปอร์เซ็นต์ที่สละสลวย อ่านลื่นไหล เป็นธรรมชาติ — ห้ามมีอักษรจีน ญี่ปุ่น เกาหลี เวียดนาม รัสเซีย หรือคำภาษาอังกฤษปะปนเด็ดขาดแม้แต่คำเดียว หากพบคำต่างภาษาในร่างเดิมให้แปลและขัดเกลาเป็นภาษาไทยทั้งหมด'
        : 'เขียนและปรับปรุงด้วยภาษาไทยที่สละสลวย อ่านลื่นไหล เป็นธรรมชาติ ห้ามมีอักษรจีน เวียดนาม ญี่ปุ่น เกาหลี หรือรัสเซียปะปน'
      : 'Keep the prose in vivid literary English.',
    `มุมมองการเล่าเรื่อง: ${POV_PROMPT_TH[project.pov]}`,
    `เรทเนื้อหา: ${INTENSITY_WRITER_DIRECTIVES[project.intensity]}`,
    styleBlock,
    narrativeCraftBlock,
    'กฎการแก้ไข:',
    '1. ปฏิบัติตามคำสั่งแก้ไขของผู้เขียนอย่างตรงจุดและครบถ้วน',
    '2. รักษาโครงเรื่องหลัก ชื่อตัวละคร นิสัยใจคอ สไตล์คำพูด/สรรพนาม ปม/แรงจูงใจ และความสัมพันธ์เดิมไว้ ห้ามเกลี่ยสำนวนหรือน้ำเสียงตัวละครให้เป็นโทนกลางๆ จนหลุดคาแรคเตอร์ — หาก "สไตล์คำพูด/สรรพนามเฉพาะของตัวละคร" ทับซ้อนหรือขัดกับ "กฎสรรพนามทั่วไป" ให้ยึดสไตล์เฉพาะของตัวละครนั้นเป็นหลักเสมอ',
    '3. ส่งออก "เนื้อหานิยายฉบับแก้ไขใหม่ทั้งตอน" โดยขึ้นต้นเนื้อเรื่องทันที ไม่ต้องใส่หัวข้อชื่อตอนซ้ำ ห้ามใส่คำอธิบายหรือสรุปการเปลี่ยนแปลงนอกเนื้อเรื่อง',
    '4. ควบคุมความยาวให้จบตอนอย่างสมบูรณ์ ไม่ตัดขาดกลางประโยค',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    `# นิยาย: ${project.title} — ตอนที่ ${chapter.chapter_number}: ${chapter.title}`,
    characterContextBlock,
    chapter.guide_summary ? `## ไกด์ของตอนนี้\n${truncateText(chapter.guide_summary, 400)}` : '',
    `## คำสั่งแก้ไขจากผู้เขียน (ต้องทำตามนี้):\n${revisionFeedback.trim()}`,
    `## เนื้อหาร่างปัจจุบันของตอนที่ ${chapter.chapter_number}:\n"""\n${draftText}\n"""`,
    'กรุณาส่งเนื้อหาตอนที่แก้ไขเรียบร้อยแล้วฉบับเต็ม:',
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  const inputTokens = estimateMessagesTokens(messages);
  const availableOutput = contextLimit - inputTokens - safetyBuffer - thinkingReserve;
  const isTightContext = availableOutput < Math.max(800, Math.round(draftTokens * 0.9));

  let warning: string | undefined;
  if (availableOutput < 512) {
    warning = `เนื้อหาร่างตอนนี้ยาว (~${draftTokens.toLocaleString()} tok) ทำให้การส่งทั้งตอนเข้าไปรีไรท์พร้อมกันเหลือพื้นที่ Output น้อย (${Math.max(0, availableOutput)} tok) แนะนำเพิ่ม Context Limit หรือสั่ง "กระชับเนื้อหา" / แก้ด้วยมือบางส่วนก่อนครับ`;
  } else if (isTightContext) {
    warning = `บริบทการรีไรท์ค่อนข้างแน่น (Input ${inputTokens.toLocaleString()} + Output สูงสุด ${availableOutput.toLocaleString()} / ${contextLimit.toLocaleString()} tok) ระบบจะจำกัด Output ไม่ให้เกิน Context Limit อัตโนมัติ`;
  }

  const maxOutputTokens = Math.max(
    384,
    Math.min(
      Math.max(384, availableOutput),
      Math.round(Math.max(draftTokens * 1.25, availableOutput * 0.9))
    )
  );

  return {
    messages,
    inputTokens,
    maxOutputTokens,
    contextLimit,
    isTightContext,
    warning,
  };
}

// ---------------------------------------------------------------------------
// 1. AI Character Designer Prompts
// ---------------------------------------------------------------------------
export function buildCharacterDesignMessages(params: {
  project: NovelWriterProject;
  userIdea: string;
  count: number;
  appendMode: boolean;
}): LlmMessage[] {
  const existingSummary =
    params.project.characters.length > 0
      ? params.project.characters
          .map((c) => `- ${c.name} (${ROLE_LABELS_TH[c.role]}): ${truncateText(c.personality, 120)}`)
          .join('\n')
      : '(ยังไม่มีตัวละคร)';

  const systemPrompt = [
    'คุณคือนักออกแบบตัวละครและนักเขียนนิยายระดับมืออาชีพ',
    'หน้าที่ของคุณคือออกแบบตัวละครที่มีมิติ ลึกซึ้ง น่าจดจำ มีนิสัยใจคอชัดเจน มีปมขัดแย้ง มีสไตล์การพูดเฉพาะตัว และเชื่อมโยงกับเรื่องย่ออย่างลงตัว',
    `เรทเนื้อหาของเรื่อง: ${INTENSITY_WRITER_DIRECTIVES[params.project.intensity]}`,
    params.project.pronoun_rules?.trim()
      ? `กฎสรรพนามและคำเรียกแทนตัวของเรื่อง (ให้นำไปกำหนดในช่อง speech_style ด้วย):\n${params.project.pronoun_rules.trim()}`
      : '',
    params.project.language !== 'en' && params.project.strict_thai_lock !== false
      ? 'กฎภาษาสำคัญ: ข้อมูลในทุกช่อง (ยกเว้นชื่อ key ของ JSON และค่า role) ต้องเขียนเป็นภาษาไทยล้วนเท่านั้น ห้ามมีคำภาษาจีน เวียดนาม รัสเซีย หรือภาษาอังกฤษปะปน'
      : '',
    'ตอบกลับเป็น JSON ที่ถูกต้องเท่านั้น (ห้ามมีคำอธิบายนอก JSON ห้ามมี markdown fence):',
    '{',
    '  "characters": [',
    '    {',
    '      "name": "ชื่อจริง และชื่อเล่น (เช่น นลิน (ลิน))",',
    '      "role": "protagonist | love_interest | antagonist | supporting | other",',
    '      "age_gender": "เช่น หญิง อายุ 25 ปี",',
    '      "appearance": "รูปลักษณ์ สีหน้า แววตา ท่าทาง การแต่งกายเด่นๆ (2-3 ประโยค)",',
    '      "personality": "นิสัยใจคอเชิงลึก ทั้งด้านนอก ด้านใน จุดแข็ง จุดอ่อน และนิสัยเฉพาะตัว",',
    '      "speech_style": "สไตล์การพูด น้ำเสียง สรรพนามแทนตัวเองและผู้อื่น คำพูดติดปาก",',
    '      "background_motivation": "ปูมหลังสำคัญ เป้าหมายที่ต้องการ และปมในใจ/ความลับ",',
    '      "relationships": "ความสัมพันธ์และแรงดึงดูด/ความขัดแย้งกับตัวละครอื่นในเรื่อง"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    `ชื่อเรื่อง: ${params.project.title}`,
    `แนวเรื่อง: ${params.project.genre}`,
    `เรื่องย่อ:\n${params.project.synopsis || '(ยังไม่ได้ระบุ ให้คิดให้สอดคล้องกับชื่อเรื่องและแนวเรื่อง)'}`,
    params.project.world_setting ? `โลก / ฉากหลัง:\n${params.project.world_setting}` : '',
    buildNarrativeArchitectureBlock(params.project, { compact: true }),
    params.appendMode
      ? `ตัวละครที่มีอยู่แล้ว (ห้ามซ้ำชื่อและให้ออกแบบตัวละครใหม่ที่เชื่อมโยงกับคนเหล่านี้):\n${existingSummary}`
      : '',
    params.userIdea.trim()
      ? `ไอเดียตัวละคร / นิสัยใจคอที่ผู้เขียนอยากได้:\n${params.userIdea.trim()}`
      : 'ผู้เขียนไม่ได้ระบุตัวละครเฉพาะเจาะจง กรุณาออกแบบชุดตัวละครหลักที่เหมาะกับเรื่องย่อนี้ที่สุด',
    `กรุณาออกแบบตัวละครจำนวน ${params.count} ตัว ให้ครบทุกมิติเป็นภาษาไทย (JSON เท่านั้น)`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

export function buildSingleCharacterExpandMessages(
  project: NovelWriterProject,
  character: NovelWriterCharacter,
  tweakNote = ''
): LlmMessage[] {
  const otherChars = project.characters
    .filter((c) => c.id !== character.id)
    .map((c) => `- ${c.name} (${ROLE_LABELS_TH[c.role]}): ${truncateText(c.personality, 100)}`)
    .join('\n');

  return [
    {
      role: 'system',
      content: [
        'คุณคือนักออกแบบตัวละครนิยายมืออาชีพ ช่วยขยายและขัดเกลาตัวละคร 1 ตัวให้มีมิติลึกซึ้ง นิสัยใจคอชัดเจน มีเสน่ห์ และสมจริง',
        project.pronoun_rules?.trim()
          ? `กฎสรรพนามและคำเรียกแทนตัวของเรื่อง (ให้สอดคล้องในช่อง speech_style):\n${project.pronoun_rules.trim()}`
          : '',
        project.language !== 'en' && project.strict_thai_lock !== false
          ? 'กฎภาษาสำคัญ: ข้อมูลในทุกช่อง (ยกเว้นชื่อ key ของ JSON และค่า role) ต้องเขียนเป็นภาษาไทยล้วนเท่านั้น ห้ามมีคำภาษาจีน เวียดนาม รัสเซีย หรือภาษาอังกฤษปะปน'
          : '',
        'ตอบกลับเป็น JSON Object เดียวเท่านั้น (ห้ามมีข้อความอื่น):',
        '{ "name": "...", "role": "protagonist|love_interest|antagonist|supporting|other", "age_gender": "...", "appearance": "...", "personality": "...", "speech_style": "...", "background_motivation": "...", "relationships": "..." }',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      role: 'user',
      content: [
        `เรื่อง: ${project.title} (${project.genre})`,
        `เรื่องย่อ: ${truncateText(project.synopsis, 800)}`,
        otherChars ? `ตัวละครอื่นในเรื่อง:\n${otherChars}` : '',
        `ข้อมูลตัวละครปัจจุบันที่ต้องการให้ AI ขยาย/ออกแบบให้ละเอียดขึ้น:\n${JSON.stringify(
          {
            name: character.name,
            role: character.role,
            age_gender: character.age_gender,
            appearance: character.appearance,
            personality: character.personality,
            speech_style: character.speech_style,
            background_motivation: character.background_motivation,
            relationships: character.relationships,
            user_seed: character.user_seed,
          },
          null,
          2
        )}`,
        tweakNote.trim() ? `คำสั่งเพิ่มเติมจากผู้เขียน: ${tweakNote.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

// ---------------------------------------------------------------------------
// 2. AI Chapter Guide / Outline Generator Prompts
// ---------------------------------------------------------------------------
export function buildChapterGuideMessages(params: {
  project: NovelWriterProject;
  startChapter: number;
  chapterCount: number;
  totalPlannedChapters: number;
  extraGuidance?: string;
}): LlmMessage[] {
  const { project, startChapter, chapterCount, totalPlannedChapters, extraGuidance } = params;
  const endChapter = startChapter + chapterCount - 1;

  const totalCharFieldChars = (project.characters || []).reduce(
    (sum, c) =>
      sum +
      (c.appearance || '').length +
      (c.personality || '').length +
      (c.speech_style || '').length +
      (c.background_motivation || '').length +
      (c.relationships || '').length,
    0
  );
  const useFullCharRoster = project.context_limit_tokens >= 16384 || totalCharFieldChars <= 8000;

  const charRoster =
    project.characters.length > 0
      ? project.characters.map((c) => formatCharacterSheet(c, !useFullCharRoster, false, true)).join('\n')
      : '(ยังไม่ได้กำหนดตัวละคร)';

  const priorChapters = (project.chapters || [])
    .filter((c) => c.chapter_number < startChapter)
    .sort((a, b) => a.chapter_number - b.chapter_number)
    .map(
      (c) =>
        `- ตอนที่ ${c.chapter_number}: ${c.title} — ${truncateText(
          c.continuity_summary || c.guide_summary,
          200
        )}`
    )
    .join('\n');

  const safeWordsPerChapter = Math.round(
    tokensToApproxThaiChars(
      Math.max(1500, Math.round((project.context_limit_tokens - 2200) * project.target_output_ratio))
    ) / 4.5
  );

  const systemPrompt = [
    'คุณคือบรรณาธิการและนักวางโครงเรื่องนิยาย (Story Architect) มืออาชีพ',
    'หน้าที่ของคุณคือเขียน "ไกด์นิยายรายตอน" (Chapter-by-Chapter Guide) ที่มีจังหวะเรื่องสนุก น่าติดตาม มีจุดพลิกผัน และแบ่งขนาดเหตุการณ์ต่อตอนให้พอดีสำหรับการเขียน 1 ตอนภายใน Context Limit ของ AI',
    `ขนาดเหตุการณ์ที่เหมาะสมต่อตอน: ควรมี 3–4 ฉากย่อยที่ไหลลื่นต่อกัน (ความยาวเวลาเขียนจริงประมาณ ~${safeWordsPerChapter.toLocaleString()} คำไทยต่อตอน) ไม่ยัดเยียดเหตุการณ์เยอะเกินไปจนตอนล้น Context`,
    'การผูกตัวละครเข้ากับโครงเรื่อง: ให้ผูกนิสัยใจคอ (personality), ปมและแรงจูงใจ (background_motivation), และความสัมพันธ์ (relationships) ของตัวละครเข้าไปใน guide_summary และ key_scenes ของแต่ละตอนโดยตรง และในช่อง featured_character_ids ต้องใส่ ID ของตัวละคร "ทุกตัว" ที่มีบทพูดหรือปรากฏตัวในตอนนั้นให้ครบถ้วน',
    'การวางลำดับตอนและความแยบยล: ต้องปฏิบัติตามโครงสร้างการเล่าเรื่อง ทิศทางตอนจบ ลูกเล่นหักมุม และลำดับจังหวะสำคัญที่ผู้เขียนกำหนดไว้อย่างเคร่งครัด จังหวะที่ระบุว่าซ่อนเฉลยต้องไม่ถูกเฉลยในตอนก่อนถึงช่วงนั้น ให้หยอดเบาะแสแนบเนียนเท่านั้น และหลีกเลี่ยงการวางโครงเรื่องเป็นเส้นตรงน่าเบื่อ',
    `เรทเนื้อหา: ${INTENSITY_WRITER_DIRECTIVES[project.intensity]}`,
    project.language !== 'en' && project.strict_thai_lock !== false
      ? 'กฎภาษาสำคัญ: ชื่อตอน โครงเรื่องย่อย ฉากสำคัญ โทนอารมณ์ และปมทิ้งท้ายทุกช่องต้องเขียนเป็นภาษาไทยล้วนเท่านั้น ห้ามมีคำภาษาจีน เวียดนาม รัสเซีย หรือภาษาอังกฤษปะปน (ยกเว้นชื่อ key ของ JSON และ featured_character_ids)'
      : '',
    'ตอบกลับเป็น JSON ที่ถูกต้องเท่านั้น (ห้ามมีคำอธิบายนอก JSON ห้ามมี markdown fence):',
    '{',
    '  "chapters": [',
    '    {',
    '      "chapter_number": 1,',
    '      "title": "ชื่อตอนภาษาไทยที่น่าสนใจ",',
    '      "guide_summary": "สรุปเหตุการณ์หลัก เป้าหมาย และพัฒนาการของตัวละครในตอนนี้ (3-5 ประโยค)",',
    '      "key_scenes": ["ฉากที่ 1 ...", "ฉากที่ 2 ...", "ฉากที่ 3 ..."],',
    '      "featured_character_ids": ["char_id_1", "char_id_2"],',
    '      "mood_tone": "โทนอารมณ์ของตอนนี้ เช่น ตึงเครียด อบอุ่น วาบหวิว ลึกลับ",',
    '      "cliffhanger_hook": "จุดทิ้งท้ายหรือปมค้างคาเพื่อดึงให้อยากอ่านตอนต่อไป"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    `# นิยาย: ${project.title}`,
    `แนวเรื่อง: ${project.genre} | มุมมอง: ${POV_LABELS_TH[project.pov]}`,
    `จำนวนตอนทั้งหมดที่วางแผนไว้ทั้งเรื่อง: ${totalPlannedChapters} ตอน`,
    `## เรื่องย่อ\n${project.synopsis}`,
    project.world_setting ? `## โลก / ฉากหลัง\n${project.world_setting}` : '',
    project.story_bible_notes ? `## โน้ตสำคัญตลอดเรื่อง\n${project.story_bible_notes}` : '',
    buildNarrativeArchitectureBlock(project),
    `## ตัวละครทั้งหมด (ใช้ ID ในวงเล็บสำหรับ featured_character_ids)\n${charRoster}`,
    priorChapters ? `## ตอนที่วางโครง/เขียนไว้ก่อนหน้าแล้ว\n${priorChapters}` : '',
    extraGuidance?.trim() ? `## คำแนะนำเพิ่มเติมสำหรับการวางไกด์:\n${extraGuidance.trim()}` : '',
    `กรุณาเขียนไกด์สำหรับ **ตอนที่ ${startChapter} ถึง ตอนที่ ${endChapter}** (จำนวน ${chapterCount} ตอน) ให้สอดคล้องกับโครงเรื่องหลักทั้งหมดจนจบครบสมบูรณ์ (JSON เท่านั้น)`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

// ---------------------------------------------------------------------------
// 3. Post-Approval Continuity Memory Summarizer
// ---------------------------------------------------------------------------
export function buildContinuitySummaryMessages(
  project: NovelWriterProject,
  chapter: NovelWriterChapter
): LlmMessage[] {
  const maxContentChars = Math.max(
    3000,
    tokensToApproxThaiChars(Math.floor(project.context_limit_tokens * 0.65))
  );
  const contentSample = truncateText(chapter.content, maxContentChars);

  return [
    {
      role: 'system',
      content: [
        'คุณคือผู้ช่วยเก็บความจำความต่อเนื่องของนิยาย',
        'สรุปเนื้อหาตอนที่ผู้เขียนอนุมัติแล้วให้กระชับ แม่นยำ เพื่อนำไปใช้เป็นความจำให้เขียนตอนถัดไปได้ตรงทุกจุด',
        'กฎสำคัญ: เขียนสรุปเป็นภาษาไทยล้วนเท่านั้น ห้ามมีคำภาษาอังกฤษ จีน เวียดนาม หรือภาษาอื่นปะปนเด็ดขาด',
        'รูปแบบที่ต้องการ (ภาษาไทย ความยาวไม่เกิน 6–8 บรรทัดสั้นๆ กระชับที่สุด):',
        '- เหตุการณ์สำคัญที่เกิดขึ้นจริง:',
        '- ความสัมพันธ์และอารมณ์ตัวละครล่าสุด:',
        '- สถานที่ เวลา และปมหรือสิ่งของที่ค้างต่อตอนหน้า:',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `นิยาย: ${project.title}\nตอนที่ ${chapter.chapter_number}: ${chapter.title}\n\nเนื้อหาฉบับอนุมัติ:\n${contentSample}`,
    },
  ];
}

export function buildCleanForeignLanguagePlan(
  project: NovelWriterProject,
  chapter: NovelWriterChapter,
  report: ForeignLanguageReport
): ReviseChapterPlan {
  const sampleHint =
    report.samples.length > 0
      ? ` (ตัวอย่างคำต่างภาษาที่ตรวจพบ: ${report.samples.slice(0, 12).join(', ')})`
      : '';
  const feedback = [
    `ตรวจแก้ภาษาทั้งตอนให้เป็น "ภาษาไทยล้วนร้อยเปอร์เซ็นต์" ลบและแปลคำภาษาต่างประเทศทั้งหมดที่หลุดปะปนอยู่${sampleHint} ให้เป็นสำนวนนิยายภาษาไทยที่เป็นธรรมชาติ สละสลวย และสื่อความหมายตรงตามบริบทเดิม`,
    'ห้ามตัดทอนเหตุการณ์ บทสนทนา หรือเปลี่ยนโครงเรื่องเดิม คงรายละเอียดและอารมณ์ของทุกย่อหน้าไว้ให้ครบถ้วนที่สุด',
    'ห้ามมีอักษรจีน เวียดนาม รัสเซีย ญี่ปุ่น เกาหลี หรือคำภาษาอังกฤษเหลืออยู่ในผลลัพธ์แม้แต่คำเดียว',
  ].join('\n');

  return planReviseChapterContext(project, chapter, feedback);
}

// ---------------------------------------------------------------------------
// Streaming Qwen4 / OpenAI-Compatible LLM Caller (with AbortSignal)
// ---------------------------------------------------------------------------
export function stripThinkTags(text: string): { visible: string; isThinking: boolean } {
  if (!text) return { visible: '', isThinking: false };
  // Remove complete <think>...</think> blocks
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // If an unclosed <think> tag is currently streaming, hide its inner thought and flag thinking
  const openIdx = cleaned.search(/<think>/i);
  if (openIdx !== -1) {
    return {
      visible: cleaned.slice(0, openIdx).trimStart(),
      isThinking: true,
    };
  }
  return { visible: cleaned.trimStart(), isThinking: false };
}

export async function streamNovelLlm(
  llmEndpoint: string,
  options: {
    messages: LlmMessage[];
    model?: string;
    apiKey?: string;
    temperature?: number;
    top_p?: number;
    top_k?: number;
    min_p?: number;
    repeat_penalty?: number;
    repeat_last_n?: number;
    grammar?: string;
    max_tokens: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    reasoning_effort?: NovelWriterReasoningEffort;
    signal?: AbortSignal;
  },
  onProgress?: (info: { rawText: string; visibleText: string; isThinking: boolean }) => void
): Promise<string> {
  const baseUrl = normalizeLlmBaseUrl(llmEndpoint);
  if (!baseUrl) {
    throw new Error('กรุณาตั้งค่า Qwen4 / LLM Endpoint ในหน้า Settings ก่อนครับ');
  }

  const isOpenRouter = baseUrl.includes('openrouter.ai');
  const isOllama = isOllamaEndpoint(baseUrl);
  const trimmedKey = (options.apiKey || '').trim();
  if (isOpenRouter && !trimmedKey) {
    throw new Error('กรุณาใส่ OpenRouter API Key ในหน้า Settings ก่อนใช้งานโหมด API ครับ');
  }

  const activeModel =
    options.model ||
    (isOpenRouter ? 'qwen/qwen4-35b-a3b' : isOllama ? DEFAULT_OLLAMA_MODEL : 'qwen4-35b-a3b-uncensored');

  const buildRequestBody = (includeGrammar: boolean): Record<string, any> => {
    const body: Record<string, any> = {
      model: activeModel,
      messages: options.messages,
      temperature: options.temperature ?? 0.68,
      top_p: options.top_p ?? 0.82,
      max_tokens: Math.max(256, Math.round(options.max_tokens)),
      stream: true,
    };

    if (!isOllama && typeof options.top_k === 'number') {
      body.top_k = options.top_k;
    }
    if (!isOllama && typeof options.min_p === 'number') {
      body.min_p = options.min_p;
    }
    if (typeof options.frequency_penalty === 'number') {
      body.frequency_penalty = options.frequency_penalty;
    }
    if (typeof options.presence_penalty === 'number') {
      body.presence_penalty = options.presence_penalty;
    }
    if (!isOpenRouter && !isOllama && typeof options.repeat_penalty === 'number') {
      body.repeat_penalty = options.repeat_penalty;
    }
    if (!isOpenRouter && !isOllama && typeof options.repeat_last_n === 'number') {
      body.repeat_last_n = options.repeat_last_n;
    }
    if (includeGrammar && !isOpenRouter && !isOllama && typeof options.grammar === 'string' && options.grammar.trim()) {
      body.grammar = options.grammar;
    }
    if (options.reasoning_effort && !isOllama && (!isOpenRouter || activeModel.includes('thinking'))) {
      body.reasoning_effort = options.reasoning_effort;
    }
    return body;
  };

  let requestBody = buildRequestBody(true);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (trimmedKey) {
    headers['Authorization'] = `Bearer ${trimmedKey}`;
  }
  if (isOpenRouter) {
    headers['HTTP-Referer'] =
      typeof window !== 'undefined' ? window.location.origin : 'https://comfy.ayaigaldie.site';
    headers['X-Title'] = 'ComfyUI Studio AI Novel Writer';
  }

  // 1. Primary path: Direct CORS streaming (Ollama native /api/chat for num_ctx & think control, or OpenAI /v1/chat/completions)
  try {
    if (isOllama) {
      const ollamaMessages = options.messages.map((msg) => {
        if (Array.isArray(msg.content)) {
          const texts: string[] = [];
          const images: string[] = [];
          for (const part of msg.content) {
            if (part.type === 'text' && part.text) texts.push(part.text);
            else if (part.type === 'image_url' && part.image_url?.url) {
              const u = part.image_url.url;
              images.push(u.includes(',') ? u.split(',', 2)[1] : u);
            }
          }
          const out: Record<string, any> = { role: msg.role, content: texts.join('\n') };
          if (images.length > 0) out.images = images;
          return out;
        }
        return { role: msg.role, content: msg.content };
      });

      const numPredict = Math.max(256, Math.round(options.max_tokens));
      const numCtx = Math.max(16384, Math.min(32768, numPredict + 6144));
      const enableThink = Boolean(options.reasoning_effort && options.reasoning_effort !== 'off');

      const ollamaRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson, application/json',
        },
        body: JSON.stringify({
          model: activeModel,
          messages: ollamaMessages,
          stream: true,
          think: enableThink,
          options: {
            num_ctx: numCtx,
            num_predict: numPredict,
            temperature: options.temperature ?? 0.68,
            top_p: options.top_p ?? 0.82,
            repeat_penalty: options.repeat_penalty ?? 1.05,
            repeat_last_n: options.repeat_last_n ?? 64,
          },
        }),
        signal: options.signal,
      });

      if (ollamaRes.ok && ollamaRes.body) {
        const reader = ollamaRes.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let fullText = '';
        let thinkingText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            try {
              const parsed = JSON.parse(line);
              const tDelta = parsed?.message?.thinking;
              const cDelta = parsed?.message?.content;
              if (typeof tDelta === 'string' && tDelta.length > 0) {
                thinkingText += tDelta;
                if (onProgress) {
                  onProgress({
                    rawText: fullText || thinkingText,
                    visibleText: stripThinkTags(fullText).visible,
                    isThinking: !fullText,
                  });
                }
              }
              if (typeof cDelta === 'string' && cDelta.length > 0) {
                fullText += cDelta;
                if (onProgress) {
                  const st = stripThinkTags(fullText);
                  onProgress({
                    rawText: fullText,
                    visibleText: st.visible,
                    isThinking: st.isThinking,
                  });
                }
              }
            } catch {
              // Skip incomplete NDJSON line
            }
          }
        }
        if (fullText.trim()) {
          return fullText;
        }
      }
      throw new Error('Ollama direct stream fallback');
    }

    let res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: options.signal,
    });

    if (!res.ok && res.status === 400 && requestBody.grammar) {
      // Server may not support llama.cpp GBNF grammar (e.g. non-llama.cpp custom API) -> retry once without grammar
      requestBody = buildRequestBody(false);
      res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: options.signal,
      });
    }

    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string' && delta.length > 0) {
                fullText += delta;
                if (onProgress) {
                  const { visible, isThinking } = stripThinkTags(fullText);
                  onProgress({ rawText: fullText, visibleText: visible, isThinking });
                }
              }
            } catch {
              // ignore incomplete SSE chunk
            }
          }
        }
        const { visible } = stripThinkTags(fullText);
        if (visible.trim()) return visible.trim();
        if (fullText.trim()) return fullText.trim();
      } else {
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content || '';
        const { visible } = stripThinkTags(content);
        if (onProgress) {
          onProgress({ rawText: content, visibleText: visible, isThinking: false });
        }
        return visible.trim();
      }
    } else {
      const errJson = await res.json().catch(() => ({}));
      const errDetail = errJson?.detail || errJson?.error?.message || errJson?.error;
      if (res.status === 401 || res.status === 403) {
        throw new Error(errDetail || 'API Key ไม่ถูกต้องหรือหมดสิทธิ์ใช้งาน');
      }
      if (res.status === 402) {
        throw new Error(errDetail || 'เครดิตบน OpenRouter ไม่เพียงพอ');
      }
      if (res.status === 400 || res.status === 429) {
        throw new Error(errDetail || `คำขอไม่สำเร็จ (HTTP ${res.status})`);
      }
      if (res.status === 502 || res.status === 503) {
        throw new Error(errDetail || 'Qwen4 Server ยังไม่ได้เปิดทำงานบน Colab หรือ Local');
      }
    }
  } catch (directErr: any) {
    if (directErr?.name === 'AbortError') {
      throw directErr;
    }
    if (
      directErr?.message?.includes('Qwen4') ||
      directErr?.message?.includes('API Key') ||
      directErr?.message?.includes('OpenRouter') ||
      directErr?.message?.includes('HTTP 4') ||
      directErr?.message?.includes('exceeds the available context')
    ) {
      throw directErr;
    }
  }

  // 2. Fallback path: Next.js API proxy (/api/prompt-plus)
  const apiRes = await fetch('/api/prompt-plus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: options.signal,
    body: JSON.stringify({
      llmEndpoint: baseUrl,
      ...requestBody,
      apiKey: trimmedKey || undefined,
      stream: false,
    }),
  });

  const apiData = await apiRes.json().catch(() => ({}));
  if (!apiRes.ok || !apiData?.content) {
    throw new Error(apiData?.error || `เรียก Qwen4 / LLM ไม่สำเร็จ (HTTP ${apiRes.status})`);
  }
  const { visible } = stripThinkTags(apiData.content);
  if (onProgress) {
    onProgress({ rawText: apiData.content, visibleText: visible, isThinking: false });
  }
  return visible.trim();
}

// ---------------------------------------------------------------------------
// Robust JSON Parser for Characters & Guides
// ---------------------------------------------------------------------------
export function extractJsonRobust<T = any>(rawText: string): T | null {
  if (!rawText) return null;
  let cleaned = stripThinkTags(rawText).visible
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const tryParse = (s: string): T | null => {
    try {
      return JSON.parse(s) as T;
    } catch {
      // Try stripping trailing commas before } or ]
      try {
        const noTrailing = s.replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(noTrailing) as T;
      } catch {
        return null;
      }
    }
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    const sliced = tryParse(cleaned.slice(firstObj, lastObj + 1));
    if (sliced) return sliced;
  }

  const firstArr = cleaned.indexOf('[');
  const lastArr = cleaned.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    const slicedArr = tryParse(cleaned.slice(firstArr, lastArr + 1));
    if (slicedArr) return slicedArr;
  }

  // Last-resort recovery for truncated JSON object containing an array ("characters" or "chapters")
  for (const key of ['characters', 'chapters']) {
    const keyIdx = cleaned.indexOf(`"${key}"`);
    if (keyIdx === -1) continue;
    const arrStart = cleaned.indexOf('[', keyIdx);
    if (arrStart === -1) continue;
    const body = cleaned.slice(arrStart + 1);
    const items: any[] = [];
    let depth = 0;
    let inStr = false;
    let esc = false;
    let itemStart = -1;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inStr) {
        if (esc) {
          esc = false;
        } else if (ch === '\\') {
          esc = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === '{') {
        if (depth === 0) itemStart = i;
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && itemStart !== -1) {
          const parsedItem = tryParse(body.slice(itemStart, i + 1));
          if (parsedItem) items.push(parsedItem);
          itemStart = -1;
        }
      }
    }
    if (items.length > 0) {
      return { [key]: items } as unknown as T;
    }
  }

  return null;
}

export function normalizeRole(raw: any): NovelWriterCharacterRole {
  const s = String(raw || '').toLowerCase();
  if (s.includes('protag') || s.includes('เอก') || s.includes('main')) return 'protagonist';
  if (s.includes('love') || s.includes('คู่') || s.includes('พระเอก') || s.includes('นางเอก')) {
    return 'love_interest';
  }
  if (s.includes('antag') || s.includes('ร้าย') || s.includes('villain')) return 'antagonist';
  if (s.includes('support') || s.includes('สมทบ')) return 'supporting';
  return 'other';
}

export function parseDesignedCharacters(rawText: string): NovelWriterCharacter[] {
  const parsed = extractJsonRobust<any>(rawText);
  const rawList: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.characters)
    ? parsed.characters
    : [];

  if (rawList.length === 0) {
    throw new Error('AI ไม่ได้ส่งข้อมูลตัวละครในรูปแบบ JSON ที่อ่านได้ กรุณาลองกดออกแบบอีกครั้งครับ');
  }

  return rawList.map((item, idx) => ({
    id: `char_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
    name: String(item?.name || `ตัวละคร #${idx + 1}`).trim(),
    role: normalizeRole(item?.role),
    age_gender: String(item?.age_gender || '').trim(),
    appearance: String(item?.appearance || '').trim(),
    personality: String(item?.personality || '').trim(),
    speech_style: String(item?.speech_style || '').trim(),
    background_motivation: String(item?.background_motivation || '').trim(),
    relationships: String(item?.relationships || '').trim(),
    ai_designed: true,
  }));
}

export function parseChapterGuide(
  rawText: string,
  startChapter: number,
  knownCharacters: NovelWriterCharacter[]
): NovelWriterChapter[] {
  const parsed = extractJsonRobust<any>(rawText);
  const rawList: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.chapters)
    ? parsed.chapters
    : [];

  if (rawList.length === 0) {
    throw new Error('AI ไม่ได้ส่งโครงเรื่องไกด์รายตอนในรูปแบบ JSON ที่อ่านได้ กรุณาลองกดสร้างไกด์อีกครั้งครับ');
  }

  const validIds = new Set(knownCharacters.map((c) => c.id));
  const now = new Date().toISOString();

  return rawList.map((item, idx) => {
    const chNum =
      typeof item?.chapter_number === 'number' && item.chapter_number >= startChapter
        ? Math.round(item.chapter_number)
        : startChapter + idx;

    const rawFeat: string[] = Array.isArray(item?.featured_character_ids)
      ? item.featured_character_ids.map((x: any) => String(x || '').trim())
      : [];

    // Match either by exact id or by character name substring
    const resolvedIds: string[] = [];
    for (const token of rawFeat) {
      if (validIds.has(token)) {
        if (!resolvedIds.includes(token)) resolvedIds.push(token);
      } else {
        const byName = knownCharacters.find(
          (c) => token && (c.name.includes(token) || token.includes(c.name.split(' ')[0]))
        );
        if (byName && !resolvedIds.includes(byName.id)) {
          resolvedIds.push(byName.id);
        }
      }
    }

    const keyScenes: string[] = Array.isArray(item?.key_scenes)
      ? item.key_scenes.map((s: any) => String(s || '').trim()).filter(Boolean)
      : [];

    return {
      chapter_number: chNum,
      title: String(item?.title || `ตอนที่ ${chNum}`).trim(),
      guide_summary: String(item?.guide_summary || '').trim(),
      key_scenes: keyScenes,
      featured_character_ids: resolvedIds,
      mood_tone: String(item?.mood_tone || '').trim(),
      cliffhanger_hook: String(item?.cliffhanger_hook || '').trim(),
      author_notes: '',
      content: '',
      status: 'outline',
      continuity_summary: '',
      revision_history: [],
      updated_at: now,
    };
  });
}

function selectUniqueChaptersForCompile(
  project: NovelWriterProject,
  onlyApproved: boolean
): NovelWriterChapter[] {
  const seenNumbers = new Set<number>();
  return [...(project.chapters || [])]
    .sort((a, b) => a.chapter_number - b.chapter_number)
    .filter((ch) => {
      if (seenNumbers.has(ch.chapter_number)) return false;
      const hasContent = Boolean(ch.content && ch.content.trim());
      const ok = onlyApproved ? ch.status === 'approved' && hasContent : hasContent;
      if (ok) seenNumbers.add(ch.chapter_number);
      return ok;
    });
}

function formatCleanChapterTitle(ch: NovelWriterChapter): string {
  const raw = (ch.title || `ตอนที่ ${ch.chapter_number}`).trim();
  const stripped = raw.replace(/^ตอนที่\s*\d+\s*[:：\-—–]?\s*/i, '').trim();
  return stripped || raw;
}

export function compileNovelForExport(project: NovelWriterProject, onlyApproved = false): string {
  const lines: string[] = [];
  lines.push(`# ${project.title}`);
  lines.push('');
  if (project.genre) lines.push(`> แนวเรื่อง: ${project.genre}`);
  if (project.synopsis) {
    lines.push('');
    lines.push('## เรื่องย่อ');
    lines.push(project.synopsis.trim());
  }
  lines.push('');

  const chapters = selectUniqueChaptersForCompile(project, onlyApproved);

  for (const ch of chapters) {
    lines.push(`## ตอนที่ ${ch.chapter_number}: ${formatCleanChapterTitle(ch)}`);
    lines.push('');
    lines.push(stripLeadingChapterHeading(ch.content));
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * Clean chapter-only Markdown compiler specifically for AI Novel Storyboard Studio.
 * Omits book-title H1 and synopsis H2 frontmatter and strips duplicate leading chapter
 * headings from each chapter body so the Storyboard parser produces 1 exact chapter per
 * written chapter with zero duplicates or synopsis stubs.
 */
export function compileNovelForStoryboard(
  project: NovelWriterProject,
  onlyApproved = true
): string {
  const lines: string[] = [];
  const chapters = selectUniqueChaptersForCompile(project, onlyApproved);

  for (const ch of chapters) {
    const body = stripLeadingChapterHeading(ch.content);
    if (!body) continue;
    lines.push(`## ตอนที่ ${ch.chapter_number}: ${formatCleanChapterTitle(ch)}`);
    lines.push('');
    lines.push(body);
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}
