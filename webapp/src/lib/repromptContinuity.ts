export type WearState = 'full' | 'partial' | 'nude';

export interface ClothingLayers {
  top: 'intact' | 'wet' | 'undone' | 'lifted' | 'torn' | 'removed';
  bra?: 'on' | 'displaced' | 'removed';
  bottom: 'intact' | 'rumpled' | 'hiked' | 'lowered_thigh' | 'lowered_knees' | 'lowered_ankles' | 'removed';
  panties: 'on' | 'aside' | 'removed';
}

export interface SceneOutfitInfo {
  outfit_id: string;
  char_id: string;
  label_th: string;
  outfit_prompt_en: string;
}

export type UnwrapStageName = 'full' | 'disheveled' | 'underwear' | 'half_nude' | 'nude';

export interface UnwrapStageInfo {
  stage: 0 | 1 | 2 | 3 | 4;
  name: UnwrapStageName;
  sublabel: string;
}

export interface CarriedClothingState {
  charId: string;
  charName: string;
  baseOutfitId: string;
  baseOutfitLabelTh: string;
  baseOutfitEn: string;
  isDefaultOutfit: boolean;
  wearState: WearState;
  layers?: ClothingLayers;
  unwrapStage?: UnwrapStageInfo;
  stateSourceShotId: number | null;
  conditionNotes: string[];
}

export interface CharacterPromptPayload {
  id: string;
  name: string;
  role: string;
  ref_mode: 'text_only_extra' | 'master_face_ref';
  gender: 'boy' | 'girl' | 'male' | 'female' | 'person';
  visual_anchor_en: string;
  active_outfit_id?: string;
  active_outfit_label_th?: string;
  wear_state: WearState;
  clothing_directive: string;
  active_outfit_en?: string;
  disrupted_base_outfit_en?: string;
  clothing_evidence_from_scene?: string[];
  default_outfit_en?: string;
}

const FULL_NUDE_EN_RE =
  /\b(?:completely\s+nude|fully\s+nude|completely\s+naked|fully\s+naked|stark\s+naked|totally\s+naked|totally\s+nude|entirely\s+naked|entirely\s+nude|stripped\s+naked|unclothed|without\s+(?:any\s+)?clothes|no\s+clothes(?:\s+on)?|all\s+clothes\s+(?:off|removed)|bare\s+body)\b|\b(?:naked|nude|naded)\b(?!\s+(?:breasts?|chest|shoulders?|back|legs?|thighs?|arms?|feet|neck|torso))/i;

const FULL_NUDE_TH_RE =
  /เปลือยกาย|เปลือยเปล่า|เปลือยทั้งตัว|เปลือยหมด|แก้ผ้า|ไม่ใส่เสื้อผ้า|ไม่ได้ใส่เสื้อผ้า|ไร้เสื้อผ้า|ไร้เครื่องนุ่งห่ม|ไร้อาภรณ์|ล่อนจ้อน|ถอดเสื้อผ้า(?:ออก)?(?:หมด|จนหมด)|ร่างเปลือย|ร่างกายเปลือยเปล่า|ตัวเปล่าเปลือย|ร่างเปลือยเปล่า/i;

const DISRUPTED_GARMENT_EN_RE =
  /\b(?:torn|ripped|shredded|tattered|unbuttoned|unbuttoning|unfastened|unfastening|unzipped|unzipping|parted\s+open|pulled\s+(?:down|up|aside|open)|lifted\s+up|hiked\s+up|pushed\s+(?:down|up|aside|open)|slipped\s+off|hanging\s+off|falling\s+off|partially\s+(?:undressed|naked|nude|clothed|unclothed)|half[- ]?naked|half[- ]?dressed|topless|bottomless|shirtless|pantless|in\s+(?:her|his|their)\s+(?:underwear|lingerie|bra|panties|boxers|briefs)|(?:dress|shirt|blouse|top|robe|skirt|pants|trousers|jeans|shorts|clothes|clothing|garment)\s+(?:is\s+|are\s+)?(?:torn|ripped|shredded|unbuttoned|opened|open|parted|lifted|hiked|pulled\s+(?:down|up|open|aside)|pushed\s+(?:down|up|aside)|lowered|disheveled|askew|bunched\s+up)|open\s+(?:shirt|dress|robe|blouse|top|front)|around\s+(?:his|her)\s+(?:knees|ankles))\b/i;

const PARTIAL_OR_DISRUPTED_EN_RE =
  /\b(?:torn|ripped|shredded|tattered|unbuttoned|unbuttoning|unfastened|unfastening|unzipped|unzipping|parted\s+open|pulled\s+(?:down|up|aside|open|off)|lifted\s+up|hiked\s+up|pushed\s+(?:down|up|aside|open)|slipped\s+off|hanging\s+off|falling\s+off|partially\s+(?:undressed|naked|nude|clothed|unclothed)|half[- ]?naked|half[- ]?dressed|undressed|topless|bottomless|shirtless|pantless|stripped|bare\s+(?:chest|breasts?|nipples?|torso|back|buttocks?|hips?|thighs?|groin|vulva|penis|genitals?)|(?:reveal(?:s|ed|ing)?|expos(?:e|es|ed|ing))\s+(?:her|his|their)?[^.,;]{0,45}\b(?:breasts?|nipples?|chest|buttocks?|groin|vulva|penis|underwear|panties|bra|bare\s+skin)\b|in\s+(?:her|his|their)\s+(?:underwear|lingerie|bra|panties|boxers|briefs)|(?:dress|shirt|blouse|top|robe|skirt|pants|trousers|jeans|shorts|clothes|clothing|garment)\s+(?:is\s+|are\s+)?(?:torn|ripped|shredded|unbuttoned|opened|open|parted|lifted|hiked|pulled\s+(?:down|up|open|aside)|pushed\s+(?:down|up|aside)|lowered|removed|off|disheveled|askew|bunched\s+up)|open\s+(?:shirt|dress|robe|blouse|top|front)|around\s+(?:his|her)\s+(?:knees|ankles))\b/i;

const PARTIAL_OR_DISRUPTED_TH_RE =
  /กระชากเสื้อ|ฉีกเสื้อ|ฉีกชุด|ฉีกกระโปรง|เสื้อขาด|ชุดขาด|ผ้าขาด|กระโปรงขาด|ขาดวิ่น|ปลดกระดุม|แกะกระดุม|แหวกเสื้อ|แหวกชุด|แหวกอก|เลิกกระโปรง|ถลกกระโปรง|ถลกชุด|ถลกเสื้อ|ดึงเสื้อขึ้น|ดึงชุดขึ้น|เปิดเสื้อ|เปิดชุด|เปิดอก|รูดซิปลง|รูดซิปออก|ถอดเสื้อ|ถอดกางเกง|ถอดกระโปรง|ถอดเดรส|ถอดชุดชั้นใน|ถอดกางเกงใน|ถอดยกทรง|ถอดบรา|เปลือยท่อนบน|เปลือยอก|เปลือยท่อนล่าง|เผย(?:ให้เห็น)?(?:ปทุมถัน|หน้าอก|ทรวงอก|เนินอก|เรือนร่าง|บั้นท้าย|แก่นกาย)|ร่นกางเกง|ดึงกางเกงลง|รูดกางเกงลง|ร่นขึ้น|ร่นลง|ชุดหลุดลุ่ย|เสื้อผ้าหลุดลุ่ย|หลุดลุ่ย|หลุดบางส่วน|เสื้อหลุด|สายเสื้อหลุด|สายเดรสหลุด|หลุดจากไหล่|หล่นจากไหล่|ชุดชั้นใน|กึ่งเปลือย|เหลือเพียงชุดชั้นใน|ไม่ใส่กางเกง|ไม่ใส่เสื้อ/i;

const EXPLICIT_TEAR_TH_RE =
  /ฉีก(?:เสื้อ|ผ้า|กระโปรง|ชุด|ขาด)?|ขาดวิ่น|ฉีกขาด|กระชาก(?:เสื้อ|ผ้า|กระโปรง|ชุด)?[^.]{0,12}ขาด|(?:เสื้อ|ผ้า|กระโปรง|ชุด|เดรส)(?:ที่)?ขาด/i;

const EXPLICIT_TEAR_EN_RE = /\b(?:torn|ripped|shredded|tattered|tearing|ripping)\b/i;

const DISHEVELED_TH_EN_RE =
  /หลุดลุ่ย|หลุดบางส่วน|ยับยู่ยี่|ไม่เรียบร้อย|สาย(?:เสื้อ|เดรส|ชุดชั้นใน|บรา)หลุด|(?:เสื้อ|ชุด|เดรส|ผ้า)(?:หลุด|หล่น|เอียง)(?:ลง|จากไหล่|บางส่วน)?|ปลดกระดุม|ร่น(?:ขึ้น|ลง)|\b(?:disheveled|rumpled|messy\s+(?:clothes|dress|shirt|outfit)|askew|slipped\s+off|partially\s+undone|hanging\s+loosely)\b/i;

const SKIN_MARKS_TH_EN_RE =
  /รอยแดง|จ้ำแดง|รอยนิ้วมือ|รอยมือ(?:จับ)?|รอยบีบ|รอยช้ำ|รอยแดงคล้ำ|รอยจ้ำ|รอยดูด|รอยจูบ|คิสมาร์ค|รอยรัก|รอยข่วน(?:แดง)?|รอยกัด(?:เบา|จาง)?|\b(?:finger\s+marks?|grip\s+marks?|hand\s+marks?|red\s+marks?|dark\s+red\s+marks?|crimson\s+marks?|hickeys?|love\s+bites?|kiss\s+marks?|bruis(?:e|es|ed|ing)|flushed\s+marks?|pressure\s+marks?|red\s+blotch(?:es)?|red\s+patches?)\b/i;

const EXPLICIT_BLOOD_WOUND_RE =
  /เลือด|โลหิต|บาดแผล|แผลเปิด|แผลฉีก|แทง|ฟัน|กรีด|มีด|ยิง|ตบ(?:หน้า)?จนเลือด|\b(?:blood|bleed(?:s|ing)?|bloody|bleed-through|open\s+wound|wound(?:s|ed)?|gash|laceration|slash(?:ed)?|stab(?:bed)?|gunshot|gore|scab|dripping\s+red)\b/i;

function isExplicitlyTornState(notes: string[] = []): boolean {
  const joined = (notes || []).join(' ');
  return EXPLICIT_TEAR_TH_RE.test(joined) || EXPLICIT_TEAR_EN_RE.test(joined);
}

/**
 * Clean up two frequent LLM drift patterns when rewriting prompts:
 * 1) Disheveled / partially-undone Thai clothing ('หลุดลุ่ย', 'หลุดบางส่วน') turned into 'torn' or leaked ALL-CAPS headers.
 * 2) Non-bleeding skin marks ('รอยแดง', 'จ้ำแดง', 'รอยนิ้วมือ', 'คิสมาร์ค') phrased as 'dark red finger marks' (looks like blood).
 */
export function sanitizeDisheveledAndSkinMarksPrompt(
  prompt: string,
  negativePrompt: string,
  thaiText: string
): { keyframePromptEn: string; negativePromptEn: string } {
  let out = String(prompt || '').trim();
  let neg = String(negativePrompt || '').trim();
  const th = String(thaiText || '');
  if (!out) return { keyframePromptEn: out, negativePromptEn: neg };

  const hasThTear = EXPLICIT_TEAR_TH_RE.test(th);
  const hasThDisheveled = DISHEVELED_TH_EN_RE.test(th);
  const hasBloodIntent = EXPLICIT_BLOOD_WOUND_RE.test(th) || EXPLICIT_BLOOD_WOUND_RE.test(out);

  out = out.replace(
    /\bPARTIALLY\s+UNDRESSED\s*\/\s*(?:DISRUPTED|DISHEVELED|TORN)\s+/gi,
    hasThTear || (!hasThDisheveled && EXPLICIT_TEAR_EN_RE.test(out))
      ? 'partially torn and undone '
      : 'disheveled, partially undone '
  );

  if (hasThDisheveled && !hasThTear) {
    out = out
      .replace(/\btorn\s+and\s+unbuttoned\b/gi, 'slipped askew, rumpled, and unbuttoned')
      .replace(/\bunbuttoned\s+and\s+torn\b/gi, 'unbuttoned, rumpled, and slipped askew')
      .replace(/\btorn,\s*unbuttoned\b/gi, 'slipped askew, unbuttoned')
      .replace(/\b(?:torn\s+and\s+ripped|ripped\s+and\s+torn)\b/gi, 'disheveled and rumpled')
      .replace(/\b(?:that|which)\s+is\s+torn\b/gi, 'with intact unripped fabric slipped loosely askew')
      .replace(/\b(?:torn|ripped|shredded|tattered)\b/gi, 'disheveled');

    const antiTear = ['torn clothes', 'ripped fabric', 'shredded dress', 'holes in clothing', 'tattered rags'].filter(
      (t) => !neg.toLowerCase().includes(t)
    );
    if (antiTear.length > 0) {
      neg = neg ? `${neg.replace(/,\s*$/, '')}, ${antiTear.join(', ')}` : antiTear.join(', ');
    }
  }

  if (!hasBloodIntent) {
    const subs: Array<[RegExp, string]> = [
      [
        /\b(?:is\s+)?adorned\s+with\s+(?:distinct,?\s+)?(?:dark|deep|bright|vivid|blood)[-\s]?red\s+(?:finger|grip|hand|thumb|palm)\s+marks?\b/gi,
        'shows faint, soft pinkish-red flushed finger-shaped grip impressions beneath smooth dry intact skin',
      ],
      [
        /\b(?:distinct,?\s+)?(?:dark|deep|bright|vivid|blood)[-\s]?red\s+(?:finger|grip|hand|thumb|palm)\s+marks?\b/gi,
        'faint, soft pinkish-red flushed finger-shaped grip impressions beneath smooth dry intact skin',
      ],
      [
        /\b(?:dark|deep|crimson|blood[-\s]?red)\s+(?:hickeys?|kiss\s+marks?|love\s+bites?)\b/gi,
        'faint, soft rose-violet hickey marks beneath smooth dry intact skin',
      ],
      [
        /\b(?:distinct,?\s+)?(?:dark|deep|crimson|blood[-\s]?red)\s+(?:bruis(?:e|es|ing)|red\s+marks?|marks?|blotches?|patches?)\b/gi,
        'faint, soft muted pink-plum flushed skin marks beneath smooth dry intact skin',
      ],
      [
        /\b(?:dark|deep|blood)[-\s]?red\s+(?:fingerprints?|handprints?)\b/gi,
        'faint rosy-pink flushed grip impressions beneath smooth dry intact skin',
      ],
      [/\bblood[-\s]?red\s+(?:mark|marks|blush|flush|hue|tint)\b/gi, 'soft rosy-pink flush'],
    ];
    let replaced = false;
    for (const [re, rep] of subs) {
      const next = out.replace(re, rep);
      if (next !== out) {
        out = next;
        replaced = true;
      }
    }
    if (replaced && !out.toLowerCase().includes('intact skin')) {
      out = `${out} The skin surface is smooth, clean, and dry.`;
    }
    if (SKIN_MARKS_TH_EN_RE.test(th) || SKIN_MARKS_TH_EN_RE.test(out)) {
      const antiBlood = [
        'blood',
        'bleeding',
        'bloody smears',
        'open wound',
        'cuts',
        'scratches',
        'gore',
        'red paint',
        'lipstick smear',
      ].filter((t) => !neg.toLowerCase().includes(t));
      if (antiBlood.length > 0) {
        neg = neg ? `${neg.replace(/,\s*$/, '')}, ${antiBlood.join(', ')}` : antiBlood.join(', ');
      }
    }
  }

  return {
    keyframePromptEn: out.replace(/\s{2,}/g, ' ').trim(),
    negativePromptEn: neg,
  };
}

const REDRESS_EN_RE =
  /\b(?:gets?\s+dressed|got\s+dressed|fully\s+dressed\s+again|puts?\s+(?:her|his|their)\s+(?:clothes|shirt|dress|pants|trousers|suit|robe|jacket|uniform)\s+(?:back\s+)?on|buttons?\s+up|zips?\s+up|fastens?\s+(?:her|his)\s+(?:dress|shirt|pants|belt)|adjusts?\s+(?:her|his)\s+clothes\s+back|straightens?\s+(?:her|his)\s+(?:dress|shirt|suit|clothes)|changed?\s+into|changes?\s+into|slips?\s+into\s+(?:a|her|his)\s+(?:fresh|clean|new|robe|dress|pajamas|suit))\b/i;

const REDRESS_TH_RE =
  /สวมเสื้อผ้ากลับ|ใส่เสื้อผ้ากลับ|ใส่เสื้อผ้าเรียบร้อย|แต่งตัวเสร็จ|แต่งตัวเรียบร้อย|ติดกระดุมกลับ|ติดกระดุมเรียบร้อย|รูดซิปขึ้น|ดึงกระโปรงลง|จัดเสื้อผ้าให้เรียบร้อย|เปลี่ยนชุดใหม่|เปลี่ยนชุดเป็น|เปลี่ยนมาใส่|สวมชุดคลุม|สวมเสื้อผ้า|ใส่ชุดใหม่/i;

const GARMENT_WORN_EN_RE =
  /\b(?:wearing|wears|dressed\s+in|clothed\s+in)\s+(?:a\s+|an\s+|her\s+|his\s+|their\s+)?(?:[\w-]+\s+){0,4}(?:dress|shirt|blouse|jacket|coat|suit|blazer|pants|trousers|jeans|skirt|shorts|uniform|robe|sweater|hoodie|t-shirt|tee|polo|kimono|gown|vest|cardigan)\b/i;

const TRANSITIVE_UNDRESS_TAIL_RE =
  /(?:\b(?:unbuttoning|unbuttons?|unfastening|unfastens?|unzipping|unzips?|tearing|tears?|ripping|rips?|shredding|shreds?|pulling|pulls?|lifting|lifts?|hiking|hikes?|pushing|pushes?|removing|removes?|stripping|strips?|peeling|peels?|sliding|slides?)\b[^.,;]{0,70})$/i;

function normalizeOutfitKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function parseWardrobeEntry(rawVal: string): { baseOutfitId: string; wearState: WearState } {
  const raw = String(rawVal || '').trim();
  if (!raw) return { baseOutfitId: '', wearState: 'full' };

  const low = raw.toLowerCase();
  if (raw.includes(':')) {
    const idx = raw.indexOf(':');
    const baseClean = raw.slice(0, idx).trim();
    const stLow = raw.slice(idx + 1).trim().toLowerCase();
    if (['nude', 'naked', 'undressed', 'unclothed'].includes(stLow)) {
      return { baseOutfitId: baseClean, wearState: 'nude' };
    }
    if (
      [
        'partial',
        'torn',
        'ripped',
        'opened',
        'open',
        'unbuttoned',
        'undone',
        'hiked',
        'topless',
        'shirtless',
        'bottomless',
        'half_naked',
      ].includes(stLow)
    ) {
      return { baseOutfitId: baseClean, wearState: 'partial' };
    }
    return { baseOutfitId: baseClean, wearState: 'full' };
  }

  if (/\b(?:nude|naked|unclothed|no_clothes|outfit_off)\b/.test(low)) {
    return { baseOutfitId: '', wearState: 'nude' };
  }
  if (/\b(?:partial|undressed|topless|shirtless|bottomless|torn|ripped|opened|unbuttoned)\b/.test(low)) {
    return { baseOutfitId: '', wearState: 'partial' };
  }
  return { baseOutfitId: raw, wearState: 'full' };
}

export function formatWardrobeEntry(baseOutfitId: string, wearState: WearState = 'full'): string {
  const base = String(baseOutfitId || '').trim();
  if (wearState === 'nude') return 'nude';
  if (wearState === 'partial') return base ? `${base}:partial` : 'partial';
  return base || 'default';
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract ALL prompt clauses belonging to `[charId]` across `promptEn`.
 * - Collects every mention (so a passing mention like "cupping the face of [char_a]. [char_a] stands naked..." doesn't mask the main description).
 * - Adds a possessive lookbehind window when `[charId]` is followed by `'s` (e.g. "unbuttoning the top of [char_a]'s dress").
 * - Strips trailing transitive undressing verbs immediately before a DIFFERENT `[char_other]` so the actor isn't falsely marked undressed.
 */
export function extractCharPromptClauses(promptEn: string, charId: string): string {
  const kp = String(promptEn || '');
  const cid = String(charId || '').trim();
  if (!kp || !cid) return '';

  const tagRe = new RegExp(`\\[${escapeRegExp(cid)}\\]`, 'gi');
  const otherTagRe = /\[(char_[a-z0-9_]+)\]/gi;
  const parts: string[] = [];

  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(kp)) !== null) {
    const startIdx = m.index;
    const endIdx = startIdx + m[0].length;
    const afterStart = kp.slice(endIdx, endIdx + 420);

    // Possessive lookbehind (e.g. "unbuttoning the top of [char_1d658f]'s crimson silk dress")
    let prefix = '';
    if (/^(?:'s|’s)\b/i.test(afterStart)) {
      const lookWindow = kp.slice(Math.max(0, startIdx - 90), startIdx);
      const sentenceCut = Math.max(
        lookWindow.lastIndexOf('.'),
        lookWindow.lastIndexOf(';'),
        lookWindow.lastIndexOf('\n')
      );
      prefix = sentenceCut >= 0 ? lookWindow.slice(sentenceCut + 1) : lookWindow;
      // Don't cross another character tag in lookbehind if it's a separate clause
      const lastTagInPrefix = prefix.lastIndexOf(']');
      if (lastTagInPrefix >= 0) {
        prefix = prefix.slice(lastTagInPrefix + 1);
      }
    }

    // Slice up to the next DIFFERENT [char_id] tag
    otherTagRe.lastIndex = 0;
    let slice = afterStart;
    let hitDifferentChar = false;
    let om: RegExpExecArray | null;
    while ((om = otherTagRe.exec(afterStart)) !== null) {
      if (om[1].toLowerCase() !== cid.toLowerCase()) {
        slice = afterStart.slice(0, om.index);
        hitDifferentChar = true;
        break;
      } else {
        // Same tag repeated immediately (e.g. "of [char_a]. [char_a] stands...")
        slice = afterStart.slice(0, om.index);
        break;
      }
    }

    // If this clause leads directly into another character with a transitive undressing action
    // (e.g. "[char_b]'s hands unbuttoning the top of [char_a]'s dress"), strip that tail from [char_b].
    if (hitDifferentChar && slice) {
      slice = slice.replace(TRANSITIVE_UNDRESS_TAIL_RE, ' ');
    }

    const combined = `${prefix} ${slice}`.trim();
    if (combined && combined !== '.' && combined !== ',') {
      parts.push(combined);
    }
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function buildSceneOutfitLookup(
  allChars: any[],
  sceneOutfits: any[]
): Map<string, SceneOutfitInfo> {
  const map = new Map<string, SceneOutfitInfo>();

  const register = (info: SceneOutfitInfo) => {
    if (!info.outfit_id) return;
    map.set(info.outfit_id, info);
    const norm = normalizeOutfitKey(info.outfit_id);
    if (norm) map.set(norm, info);
  };

  for (const c of allChars || []) {
    if (!c || !c.id) continue;
    const cid = String(c.id);
    const variants = Array.isArray(c.wardrobes)
      ? c.wardrobes
      : Array.isArray(c.wardrobe_variants)
      ? c.wardrobe_variants
      : [];
    for (const w of variants) {
      if (!w || typeof w !== 'object') continue;
      const oid = String(w.id || w.outfit_id || '').trim();
      const desc = String(w.outfit_en || w.outfit_prompt_en || '').trim();
      if (!oid) continue;
      register({
        outfit_id: oid,
        char_id: cid,
        label_th: String(w.label_th || oid),
        outfit_prompt_en: desc,
      });
    }
  }

  for (const o of sceneOutfits || []) {
    if (!o || typeof o !== 'object') continue;
    const oid = String(o.outfit_id || o.id || '').trim();
    if (!oid) continue;
    register({
      outfit_id: oid,
      char_id: String(o.char_id || '').trim(),
      label_th: String(o.label_th || oid),
      outfit_prompt_en: String(o.outfit_prompt_en || o.outfit_en || '').trim(),
    });
  }

  return map;
}

function getCharSearchNames(charObj: any): string[] {
  if (!charObj) return [];
  const names: string[] = [];
  if (charObj.name) names.push(String(charObj.name).trim());
  if (Array.isArray(charObj.aliases)) {
    for (const a of charObj.aliases) {
      const s = String(a || '').trim();
      if (s && !names.includes(s)) names.push(s);
    }
  }
  return names.filter((n) => n.length >= 2);
}

function isThaiActionTargetingChar(thaiText: string, charObj: any, visibleCount: number): boolean {
  if (!thaiText) return false;
  if (visibleCount <= 1) return true;
  const names = getCharSearchNames(charObj);
  if (names.length === 0) return false;

  // Check if the character is the owner/target of clothing verbs ("เสื้อของรดา", "ชุดรดา", "รดาเปลือย", "กระชากเสื้อผ้าของเธอ")
  const hasFemalePronounTarget = /ของเธอ|ร่างเธอ|ตัวเธอ|หน้าอกเธอ|ปทุมถัน|กระโปรง|ยกทรง|บรา/.test(thaiText);
  const hasMalePronounTarget = /ของเขา|แก่นกาย/.test(thaiText);
  const genderTxt = `${charObj.visual_anchor_en || ''} ${charObj.description_th || ''}`.toLowerCase();
  const isFemale = /\b(?:female|woman|girl|mother|lady)\b|หญิง|สาว|แม่|เมีย/.test(genderTxt);
  const isMale = /\b(?:male|man|boy|husband|father)\b|ชาย|หนุ่ม|พ่อ|สามี/.test(genderTxt);

  for (const name of names) {
    const esc = escapeRegExp(name);
    // Explicitly possessed by this char: "เสื้อของรดา", "ชุดของรดา", "เสื้อรดา", "กระโปรงรดา", "ร่างกายของรดา"
    if (
      new RegExp(`(?:เสื้อผ้า|เสื้อ|ชุด|กระโปรง|กางเกง|ปทุมถัน|หน้าอก|ทรวงอก|ร่างกาย|เรือนร่าง|ตัว)(?:ของ)?\\s*${esc}`).test(
        thaiText
      )
    ) {
      return true;
    }
    // Char directly paired with state: "รดาเปลือย", "รดาในสภาพเปลือย", "รดาถอดเสื้อ" (excluding "ชัยถอดเสื้อของรดา")
    if (
      new RegExp(
        `${esc}\\s*(?:ในสภาพ|กำลัง|ยังคง|นอน|ยืน|นั่ง)?\\s*(?:เปลือย|แก้ผ้า|ไม่ใส่เสื้อผ้า|ไร้เสื้อผ้า|กึ่งเปลือย|ชุดขาด|เสื้อขาด|(?:ถอดเสื้อผ้า|ถอดเสื้อ|ถอดกางเกง)(?!\\s*ของ(?!ตัวเอง|ตน)))`
      ).test(thaiText)
    ) {
      return true;
    }
  }

  // Fallback gender pronoun match when Thai text uses ของเธอ / ปทุมถัน / กระโปรง / แก่นกาย
  if (isFemale && !isMale && hasFemalePronounTarget) return true;
  if (isMale && !isFemale && hasMalePronounTarget) return true;

  // Mutual nudity phrasing ("ทั้งคู่เปลือย", "ทั้งสองเปลือย", "ต่างเปลือยกาย")
  if (/ทั้งคู่|ทั้งสอง|ต่างก็|ร่วมรัก|มีเซ็กส์|สอดใส่|เย็ด|เปลือยกายเข้าหากัน/.test(thaiText)) {
    return true;
  }

  return false;
}

function detectClothingSignalsInText(
  clauseEn: string,
  thaiText: string,
  thaiAppliesToChar: boolean
): {
  hasNude: boolean;
  hasDisruptedGarment: boolean;
  hasPartial: boolean;
  hasRedress: boolean;
  hasWornGarment: boolean;
} {
  const enNude = FULL_NUDE_EN_RE.test(clauseEn);
  const enDisruptedGarment = DISRUPTED_GARMENT_EN_RE.test(clauseEn);
  const enPartial = PARTIAL_OR_DISRUPTED_EN_RE.test(clauseEn);
  const enRedress = REDRESS_EN_RE.test(clauseEn);
  const enWorn = GARMENT_WORN_EN_RE.test(clauseEn);

  const thNude = thaiAppliesToChar && FULL_NUDE_TH_RE.test(thaiText);
  const thPartial = thaiAppliesToChar && PARTIAL_OR_DISRUPTED_TH_RE.test(thaiText);
  const thRedress = thaiAppliesToChar && REDRESS_TH_RE.test(thaiText);

  return {
    hasNude: enNude || thNude,
    hasDisruptedGarment: enDisruptedGarment || (thPartial && !thNude),
    hasPartial: enPartial || thPartial,
    hasRedress: enRedress || thRedress,
    hasWornGarment: enWorn,
  };
}

function resolveOutfitDetails(
  baseOutfitId: string,
  charObj: any,
  outfitLookup: Map<string, SceneOutfitInfo>
): { outfitId: string; labelTh: string; outfitEn: string; isDefault: boolean } {
  const defaultEn = String(charObj?.default_outfit_en || 'casual everyday attire').trim();
  const cleanId = String(baseOutfitId || '').trim();
  if (cleanId && !['default', 'w_default', 'primary'].includes(cleanId.toLowerCase())) {
    const found = outfitLookup.get(cleanId) || outfitLookup.get(normalizeOutfitKey(cleanId));
    if (found && found.outfit_prompt_en) {
      return {
        outfitId: found.outfit_id,
        labelTh: found.label_th || found.outfit_id,
        outfitEn: found.outfit_prompt_en,
        isDefault: false,
      };
    }
    return {
      outfitId: cleanId,
      labelTh: cleanId,
      outfitEn: defaultEn,
      isDefault: false,
    };
  }
  return {
    outfitId: cleanId || 'default',
    labelTh: 'ชุดหลัก',
    outfitEn: defaultEn,
    isDefault: true,
  };
}

const WEAR_STATE_RANK: Record<WearState, number> = { full: 0, partial: 1, nude: 2 };
const TOP_RANK: Record<ClothingLayers['top'], number> = {
  intact: 0,
  wet: 1,
  undone: 2,
  lifted: 3,
  torn: 4,
  removed: 5,
};
const BRA_RANK: Record<NonNullable<ClothingLayers['bra']>, number> = { on: 0, displaced: 1, removed: 2 };
const BOTTOM_RANK: Record<ClothingLayers['bottom'], number> = {
  intact: 0,
  rumpled: 1,
  hiked: 2,
  lowered_thigh: 3,
  lowered_knees: 4,
  lowered_ankles: 5,
  removed: 6,
};
const PANTIES_RANK: Record<ClothingLayers['panties'], number> = { on: 0, aside: 1, removed: 2 };

const INTERIOR_CUES: Array<[string, RegExp]> = [
  ['tent', /เต็นท์|\bcanvas\s+tent\b|\binside\s+(?:a|the)\s+(?:\w+\s+)?tent\b/i],
  ['truck_bed', /ท้ายรถกระบะ|เบาะรถกระบะ|\bpickup\s+truck\b|\btruck(?:'s)?\s+(?:cargo\s+)?bed\b/i],
  ['bedroom', /ห้องนอน|\bbedroom\b|\bon\s+the\s+bed\b/i],
  ['bathroom', /ห้องน้ำ|\bbathroom\b|\bshower\b/i],
  ['car', /ในรถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ไฟ|เมล์|บัส)|เบาะหลัง(?:รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า))?|\bback\s*seat\b|\binside\s+(?:the\s+|a\s+)?(?:car|sedan|suv|van|taxi)\b/i],
];

const KEEP_TRANSITIONS = new Set(['same_moment', 'same_scene_cut', 'sub_space']);
const RESET_TRANSITIONS = new Set(['location_change', 'time_skip', 'next_day']);

const NESTED_SUBSPACE_PAIRS: Array<[RegExp, RegExp]> = [
  [
    /ในรถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ไฟ|เมล์|บัส)|เบาะหลัง(?:รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า))?|เบาะหน้า(?:รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า))?|ห้องโดยสาร|\b(?:inside|in)\s+(?:the\s+|a\s+)?(?:car|sedan|suv|van|taxi)|back\s*seat\b|\bcar\s+interior\b/i,
    /ลานจอดรถ|ที่จอดรถ|ริมถนน|ข้างทาง|ถนน|โรงรถ|ปั๊มน้ำมัน|\b(?:parking\s+lot|parking\s+garage|car\s+park|garage|driveway|roadside|street|gas\s+station|curb)\b/i,
  ],
  [
    /ท้ายรถกระบะ|เบาะรถกระบะ|หลังรถกระบะ|\b(?:pickup\s+truck|truck(?:'s)?\s+(?:cargo\s+)?bed)\b/i,
    /ป่า|ริมทาง|ข้างทาง|ถนน|ลานจอดรถ|ที่จอดรถ|แคมป์|จุดกางเต็นท์|\b(?:jungle|forest|trail|road|roadside|parking\s+lot|campsite|camp)\b/i,
  ],
  [
    /ภายในเต็นท์|ในเต็นท์|เต็นท์ขนาดใหญ่|\b(?:inside|in)\s+(?:a|the)\s+(?:\w+\s+)?tent\b|\bcanvas\s+tent\b|\btent\s+interior\b/i,
    /จุดกางเต็นท์|แคมป์|ป่า|ริมลำธาร|ลานกางเต็นท์|\b(?:campsite|camping|camp|jungle|forest|riverside|clearing)\b/i,
  ],
  [
    /บนเตียง|ใต้ผ้าห่ม|ข้างเตียง|\b(?:on\s+the\s+bed|under\s+the\s+(?:covers|blanket|sheets)|bedside)\b/i,
    /ห้องนอน|\bbedroom\b|\bhotel\s+room\b/i,
  ],
];

function isNestedSubspacePair(aText: string, bText: string): boolean {
  if (!aText || !bText) return false;
  for (const [contRe, parentRe] of NESTED_SUBSPACE_PAIRS) {
    if ((contRe.test(aText) && parentRe.test(bText)) || (contRe.test(bText) && parentRe.test(aText))) {
      return true;
    }
  }
  return false;
}

function detectInteriorTag(text: string): string {
  const s = String(text || '');
  for (const [key, re] of INTERIOR_CUES) {
    if (re.test(s)) return key;
  }
  return '';
}

function isFemaleCharObj(charObj: any): boolean {
  const visTxt = `${charObj?.visual_anchor_en || ''} ${charObj?.portrait_prompt_en || ''}`.toLowerCase();
  const visF = /\b(?:female|woman|girl|lady|mother|wife)\b/.test(visTxt);
  const visM = /\b(?:male|man|boy|husband|father)\b/.test(visTxt);
  if (visF && !visM) return true;
  if (visM && !visF) return false;

  const outfitTxt = `${visTxt} ${charObj?.default_outfit_en || ''}`.toLowerCase();
  if (/\b(?:bust|breasts?|curvy\s+hips|skirt|dress|blouse|bra|panties|camisole|nightgown|bikini|she\s+wears)\b/.test(outfitTxt) && !visM) {
    return true;
  }

  const descTh = String(charObj?.description_th || '');
  const headTh = descTh.slice(0, 40);
  const headF = /หญิง|สาว|แม่|เมีย|เธอ/.test(headTh);
  const headM = /ชาย|หนุ่ม|พ่อ|สามี/.test(headTh);
  if (headF && !headM) return true;
  if (headM && !headF) return false;
  const isF = /หญิง|สาว|แม่|เมีย/.test(descTh);
  const isM = /ชาย|หนุ่ม|พ่อ|สามี/.test(descTh);
  return isF && !isM;
}

function defaultLayers(isFemale: boolean): ClothingLayers {
  return isFemale
    ? { top: 'intact', bra: 'on', bottom: 'intact', panties: 'on' }
    : { top: 'intact', bottom: 'intact', panties: 'on' };
}

function nudeLayers(isFemale: boolean): ClothingLayers {
  return isFemale
    ? { top: 'removed', bra: 'removed', bottom: 'removed', panties: 'removed' }
    : { top: 'removed', bottom: 'removed', panties: 'removed' };
}

function mergeLayersMonotonic(prev: ClothingLayers | undefined, cur: ClothingLayers, isFemale: boolean): ClothingLayers {
  const base = defaultLayers(isFemale);
  const p = prev || base;
  const out: ClothingLayers = {
    top: TOP_RANK[p.top] >= TOP_RANK[cur.top] ? p.top : cur.top,
    bottom: BOTTOM_RANK[p.bottom] >= BOTTOM_RANK[cur.bottom] ? p.bottom : cur.bottom,
    panties: PANTIES_RANK[p.panties] >= PANTIES_RANK[cur.panties] ? p.panties : cur.panties,
  };
  if (isFemale) {
    const pb = p.bra || 'on';
    const cb = cur.bra || 'on';
    out.bra = BRA_RANK[pb] >= BRA_RANK[cb] ? pb : cb;
  }
  return out;
}

function extractLayersFromText(
  clauseEn: string,
  thaiText: string,
  isFemale: boolean,
  wearState: WearState,
  thaiApplies: boolean
): ClothingLayers {
  if (wearState === 'nude') return nudeLayers(isFemale);
  const en = String(clauseEn || '');
  const th = thaiApplies ? String(thaiText || '') : '';
  const layers = defaultLayers(isFemale);

  if (/\b(?:topless|shirtless|bare[-\s]chested|top\s+(?:is\s+)?(?:removed|off)|shirt\s+(?:is\s+)?(?:removed|off))\b/i.test(en) || /ถอดเสื้อ|เปลือยท่อนบน|เปลือยอก|ไม่ใส่เสื้อ/.test(th)) {
    layers.top = 'removed';
  } else if (/\b(?:shirt|top|blouse|dress)\b[^.]{0,35}\b(?:torn|ripped|shredded)\b|\b(?:torn|ripped|shredded)\b[^.]{0,20}\b(?:shirt|top|blouse|dress)\b/i.test(en) || /กระชากเสื้อ[^.]{0,12}ขาด|ฉีกเสื้อ|เสื้อขาด|ชุดขาด|ฉีกชุด/.test(th)) {
    layers.top = 'torn';
  } else if (/\b(?:shirt|top|blouse)\b[^.]{0,35}\b(?:pulled\s+(?:up|high)|lifted\s+up|hiked\s+up)\b/i.test(en) || /ถลกเสื้อ|ดึงเสื้อขึ้น|เลิกเสื้อ|ร่นเสื้อขึ้น/.test(th)) {
    layers.top = 'lifted';
  } else if (/\b(?:unbuttoned|unbuttoning|pulled\s+aside|slipped\s+off\s+(?:one|the)\s+shoulder|pulled\s+askew|partially\s+undone)\b/i.test(en) || /ปลดกระดุม|แหวกอก|แหวกเสื้อ|เสื้อหลุด|สายเสื้อหลุด|หลุดจากไหล่|เปิดอก/.test(th)) {
    layers.top = 'undone';
  } else if (/\b(?:soaked|damp|wet)\s+(?:through\s+)?with\s+sweat\b|\bsweat-?(?:soaked|dampened)\b/i.test(en) || /เปียกโชก|เปียกเหงื่อ/.test(th)) {
    layers.top = 'wet';
  }

  if (isFemale) {
    if (/\b(?:braless|no\s+bra|bra\s+(?:is\s+)?(?:removed|off)|bare\s+breasts?)\b/i.test(en) || /ถอด(?:ยกทรง|บรา|ชุดชั้นใน)|โนบรา|ไม่(?:ได้)?(?:ใส่|สวม|มี)(?:ทั้ง)?(?:ยกทรง|บรา|ชุดชั้นใน)/.test(th)) {
      layers.bra = 'removed';
    } else if (/\bbra\b[^.]{0,35}\b(?:unhooked|pulled\s+(?:aside|down|up)|slipped|exposed|visible)\b/i.test(en) || /ปลดตะขอ|ปลดบรา|เปิดบรา|แหวกบรา/.test(th)) {
      layers.bra = 'displaced';
    }
  }

  if (/\b(?:bottomless|pantless|shorts?\s+(?:are\s+|is\s+)?(?:removed|off)|pants?\s+(?:are\s+|is\s+)?(?:removed|off)|skirt\s+(?:is\s+)?(?:removed|off))\b/i.test(en) || /ถอดกางเกง(?!ใน|ชั้นใน)|ถอดกระโปรง|เปลือยท่อนล่าง|ไม่ใส่กางเกง/.test(th)) {
    layers.bottom = 'removed';
  } else if (/\b(?:around|at|pooled\s+at|gathered\s+around)\s+(?:her|his|the)\s+ankles?\b|\bpooled\s+on\s+the\s+floor\b/i.test(en)) {
    layers.bottom = 'lowered_ankles';
  } else if (/\b(?:around|at|above)\s+(?:her|his|the)\s+knees?\b/i.test(en)) {
    layers.bottom = 'lowered_knees';
  } else if (/\b(?:pulled\s+down|lowered|pushed\s+down)\b[^.]{0,35}\b(?:shorts?|pants?|trousers?|jeans|skirt|thighs?|hips?)\b|\b(?:shorts?|pants?|trousers?|jeans|skirt)\b[^.]{0,35}\b(?:pulled\s+down|lowered|pushed\s+down|mid-?thigh)\b/i.test(en) || /ร่นกางเกง|ดึงกางเกงลง|รูดกางเกงลง|ดึงกระโปรงลง|ร่นลง/.test(th)) {
    layers.bottom = 'lowered_thigh';
  } else if (/\b(?:skirt|shorts?|dress)\b[^.]{0,35}\b(?:hiked\s+up|lifted\s+up|pulled\s+up|bunched\s+up)\b/i.test(en) || /เลิกกระโปรง|ถลกกระโปรง|ร่นกระโปรงขึ้น/.test(th)) {
    layers.bottom = 'hiked';
  } else if (/\b(?:rumpled|disheveled)\b[^.]{0,30}\b(?:shorts?|pants?|skirt)\b|\b(?:shorts?|pants?|skirt)\b[^.]{0,20}\b(?:rumpled|disheveled)\b/i.test(en)) {
    layers.bottom = 'rumpled';
  }

  if (/\b(?:no\s+(?:panties|underwear|briefs|boxers)|commando|(?:panties|underwear|briefs|boxers)\s+(?:are\s+|is\s+)?(?:removed|off)|pull(?:s|ed|ing)\s+(?:the\s+)?(?:panties|underwear|briefs|boxers)\s+off)\b/i.test(en) || /ถอด(?:กางเกงใน|กกน\.?|กางเกงชั้นใน)|ไม่(?:ได้)?(?:ใส่|สวม|มี)(?:ทั้ง)?(?:(?:ยกทรง|บรา|เสื้อใน)\s*(?:และ|กับ)\s*)?(?:กางเกงใน|กกน\.?|กางเกงชั้นใน|ชุดชั้นใน)/.test(th)) {
    layers.panties = 'removed';
  } else if (/\b(?:panties|underwear|briefs|boxers)\b[^.]{0,30}\b(?:pulled\s+(?:aside|down)|pushed\s+aside|lowered|around\s+(?:thighs?|knees?|ankles?))\b/i.test(en) || /ดึง(?:กางเกงใน|กกน\.?|กางเกงชั้นใน)(?:ลง|ออก)|แหวก(?:กางเกงใน|กกน\.?)|ร่น(?:กางเกงใน|กกน\.?)/.test(th)) {
    layers.panties = 'aside';
  }

  if (/\b(?:fingers?\s+(?:press|deep|inside|into)[^.]{0,30}(?:vulva|vagina|pussy|groin)|penetrat(?:e|es|ed|ing)|thrust(?:s|ing)?\s+(?:deep|into|inside)|vagina|vulva|pussy)\b/i.test(en) || /สอดใส่|แหย่(?:เข้าไป)?ในช่องคลอด|ยัดแก่นกาย|กระแทกเข้าใส่|ช่องคลอด|เย็ด|ร่วมรัก/.test(th)) {
    if (PANTIES_RANK[layers.panties] < 1) layers.panties = 'aside';
    if (BOTTOM_RANK[layers.bottom] < 2) layers.bottom = 'lowered_thigh';
  }

  return layers;
}

export function formatClothingLayersEn(layers: ClothingLayers | undefined, isFemale: boolean): string {
  if (!layers) return '';
  const parts: string[] = [];
  const fmt = (k: string, v: string) => `${k}=${['removed', 'torn', 'lowered_ankles'].includes(v) ? v.toUpperCase() : v}`;
  parts.push(fmt('top', layers.top));
  if (isFemale && layers.bra) parts.push(fmt('bra', layers.bra));
  parts.push(fmt('bottom', layers.bottom));
  parts.push(fmt(isFemale ? 'panties' : 'briefs', layers.panties));
  return parts.join(', ');
}

export function computeUnwrapStage(
  layers: ClothingLayers | undefined,
  wearState: WearState,
  isFemale: boolean
): UnwrapStageInfo {
  if (wearState === 'nude') return { stage: 4, name: 'nude', sublabel: 'nude' };
  if (!layers) {
    return wearState === 'partial'
      ? { stage: 1, name: 'disheveled', sublabel: 'disheveled' }
      : { stage: 0, name: 'full', sublabel: 'full' };
  }
  const topBare = layers.top === 'removed' && (!isFemale || layers.bra === 'removed');
  const bottomBare = layers.bottom === 'removed' && layers.panties === 'removed';
  if (topBare && bottomBare) return { stage: 4, name: 'nude', sublabel: 'nude' };
  if ((isFemale && layers.bra === 'removed') || layers.panties === 'removed') {
    const sublabel = topBare && !bottomBare ? 'topless' : bottomBare && !topBare ? 'bottomless' : 'half_nude';
    return { stage: 3, name: 'half_nude', sublabel };
  }
  if (layers.top === 'removed' || layers.bottom === 'removed') {
    return { stage: 2, name: 'underwear', sublabel: 'underwear' };
  }
  const hasUndressLayer =
    TOP_RANK[layers.top] >= 2 ||
    (isFemale && layers.bra ? BRA_RANK[layers.bra] >= 1 : false) ||
    BOTTOM_RANK[layers.bottom] >= 1 ||
    PANTIES_RANK[layers.panties] >= 1;
  if (hasUndressLayer || wearState === 'partial') {
    return { stage: 1, name: 'disheveled', sublabel: 'disheveled' };
  }
  return { stage: 0, name: 'full', sublabel: 'full' };
}

function formatUnwrapStageEn(info: UnwrapStageInfo | undefined): string {
  if (!info) return '';
  switch (info.stage) {
    case 4:
      return 'STAGE 4 COMPLETELY NUDE';
    case 3:
      return info.sublabel === 'topless'
        ? 'STAGE 3 HALF-NUDE (TOPLESS)'
        : info.sublabel === 'bottomless'
        ? 'STAGE 3 HALF-NUDE (BOTTOMLESS)'
        : 'STAGE 3 HALF-NUDE';
    case 2:
      return 'STAGE 2 UNDERWEAR ONLY';
    case 1:
      return 'STAGE 1 DISHEVELED';
    default:
      return 'STAGE 0 FULL';
  }
}

function getShotWardrobeMap(shot: any): Record<string, string> {
  if (!shot || typeof shot !== 'object') return {};
  if (shot.wardrobe && typeof shot.wardrobe === 'object') return shot.wardrobe;
  if (shot.wardrobe_map && typeof shot.wardrobe_map === 'object') return shot.wardrobe_map;
  return {};
}

function getShotVisibleCharIds(shot: any, charById: Map<string, any>): string[] {
  const out: string[] = Array.isArray(shot?.character_ids) ? shot.character_ids.map(String) : [];
  const kp = String(shot?.keyframe_prompt_en || '');
  const tags = kp.match(/\[(char_[a-z0-9_]+)\]/gi) || [];
  for (const t of tags) {
    const cid = t.slice(1, -1);
    if (charById.has(cid) && !out.includes(cid)) out.push(cid);
  }
  return out;
}

/**
 * Infer each active character's carried-over clothing state entering & within `targetIdx`
 * by walking from the start of the current continuous scene up through `targetIdx`.
 */
export function inferCarriedClothingStates(
  shots: any[],
  targetIdx: number,
  allChars: any[],
  sceneOutfits: any[] = [],
  effectiveShot?: any
): Record<string, CarriedClothingState> {
  const charById = new Map<string, any>((allChars || []).map((c) => [String(c.id), c]));
  const outfitLookup = buildSceneOutfitLookup(allChars, sceneOutfits);
  const curShot = effectiveShot || shots[targetIdx] || {};
  const targetLoc = String(curShot.location_id || '').trim();
  const targetCh = Number(curShot.chapter_index || 0);

  // Find the start of the continuous scene (walk back up to 15 shots while in same chapter & same scene/location)
  let startIdx = Math.max(0, targetIdx - 15);
  for (let i = targetIdx; i > startIdx; i--) {
    const s = i === targetIdx ? curShot : shots[i] || {};
    const prev = shots[i - 1] || {};
    const sCh = Number(s.chapter_index || 0);
    const prevCh = Number(prev.chapter_index || 0);
    const sLoc = String(s.location_id || '').trim();
    const prevLoc = String(prev.location_id || '').trim();
    const sText = `${s.thai_story_beat || ''} ${s.keyframe_prompt_en || ''}`;
    const prevText = `${prev.thai_story_beat || ''} ${prev.keyframe_prompt_en || ''}`;
    const sInt = detectInteriorTag(sText);
    const prevInt = detectInteriorTag(prevText);
    const sameInterior = Boolean(sInt && prevInt && sInt === prevInt);
    const sTr = String(s.scene_transition || '').trim().toLowerCase();
    const isSubspace = isNestedSubspacePair(prevText, sText);
    const cont = String(s.continuity_mode || 'new_cut').trim().toLowerCase();

    if (sCh && prevCh && sCh !== prevCh) {
      startIdx = i;
      break;
    }
    if (RESET_TRANSITIONS.has(sTr) && !(sTr === 'location_change' && sameInterior)) {
      startIdx = i;
      break;
    }
    if (KEEP_TRANSITIONS.has(sTr) || isSubspace) {
      continue;
    }
    if (cont === 'new_cut' && sLoc && prevLoc && sLoc !== prevLoc && !sameInterior) {
      startIdx = i;
      break;
    }
  }

  const states: Record<string, CarriedClothingState> = {};

  const ensureState = (cid: string): CarriedClothingState => {
    if (!states[cid]) {
      const c = charById.get(cid);
      const resolved = resolveOutfitDetails('', c, outfitLookup);
      states[cid] = {
        charId: cid,
        charName: String(c?.name || cid),
        baseOutfitId: resolved.outfitId,
        baseOutfitLabelTh: resolved.labelTh,
        baseOutfitEn: resolved.outfitEn,
        isDefaultOutfit: resolved.isDefault,
        wearState: 'full',
        stateSourceShotId: null,
        conditionNotes: [],
      };
    }
    return states[cid];
  };

  // Seed active characters in target shot
  const targetCharIds = getShotVisibleCharIds(curShot, charById);
  for (const cid of targetCharIds) {
    ensureState(cid);
  }

  // Also peek 1 shot before startIdx ONLY to inherit baseOutfitId (if same chapter and target shot lacks wardrobe)
  if (startIdx > 0) {
    const beforeScene = shots[startIdx - 1] || {};
    const bCh = Number(beforeScene.chapter_index || 0);
    if (!targetCh || !bCh || bCh === targetCh) {
      const bWardrobe = getShotWardrobeMap(beforeScene);
      for (const cid of targetCharIds) {
        if (bWardrobe[cid]) {
          const parsed = parseWardrobeEntry(bWardrobe[cid]);
          if (parsed.baseOutfitId) {
            const st = ensureState(cid);
            const resolved = resolveOutfitDetails(parsed.baseOutfitId, charById.get(cid), outfitLookup);
            st.baseOutfitId = resolved.outfitId;
            st.baseOutfitLabelTh = resolved.labelTh;
            st.baseOutfitEn = resolved.outfitEn;
            st.isDefaultOutfit = resolved.isDefault;
          }
        }
      }
    }
  }

  for (let i = startIdx; i <= targetIdx && i < shots.length; i++) {
    const s = i === targetIdx ? curShot : shots[i] || {};
    const sid = Number(s.shot_id || i + 1);
    const kp = String(s.keyframe_prompt_en || '').trim();
    const beatTh = String(s.thai_story_beat || '').trim();
    const dlgTh = String(s.dialogue_or_narration_th || '').trim();
    const thaiAll = `${beatTh} ${dlgTh}`.trim();
    const wMap = getShotWardrobeMap(s);
    const visible = getShotVisibleCharIds(s, charById);
    const touchedIds = new Set<string>([...visible, ...Object.keys(wMap)]);

    for (const cid of Array.from(touchedIds)) {
      if (!charById.has(cid)) continue;
      const cObj = charById.get(cid);
      const st = ensureState(cid);
      const prevBaseId = st.baseOutfitId;
      const prevWearState = st.wearState;

      // 1. Inspect explicit wardrobe map entry
      let explicitEntry: { baseOutfitId: string; wearState: WearState } | null = null;
      if (wMap[cid]) {
        explicitEntry = parseWardrobeEntry(wMap[cid]);
        if (explicitEntry.baseOutfitId) {
          const resolved = resolveOutfitDetails(explicitEntry.baseOutfitId, cObj, outfitLookup);
          const switchedToNewOutfit =
            Boolean(prevBaseId) &&
            prevBaseId !== 'default' &&
            normalizeOutfitKey(resolved.outfitId) !== normalizeOutfitKey(prevBaseId);

          st.baseOutfitId = resolved.outfitId;
          st.baseOutfitLabelTh = resolved.labelTh;
          st.baseOutfitEn = resolved.outfitEn;
          st.isDefaultOutfit = resolved.isDefault;

          // If explicitly changed to a brand new outfit in full state, reset wear state to full
          if (switchedToNewOutfit && explicitEntry.wearState === 'full') {
            st.wearState = 'full';
            st.stateSourceShotId = sid;
            st.conditionNotes = [`Shot #${sid}: changed into ${resolved.labelTh} (${resolved.outfitId})`];
          }
        }
        if (explicitEntry.wearState === 'nude') {
          st.wearState = 'nude';
          st.stateSourceShotId = sid;
        } else if (explicitEntry.wearState === 'partial') {
          if (st.wearState !== 'nude') {
            let isWetOnlyFalsePartial = false;
            if (prevWearState === 'full') {
              const clausePre = extractCharPromptClauses(kp, cid) || (visible.length === 1 && visible[0] === cid ? kp : '');
              const thaiAppliesPre = isThaiActionTargetingChar(thaiAll, cObj, visible.length);
              const sigPre = detectClothingSignalsInText(clausePre, thaiAll, thaiAppliesPre);
              if (!sigPre.hasPartial && !sigPre.hasNude) {
                const isFemPre = isFemaleCharObj(cObj);
                const rawPre = extractLayersFromText(clausePre, thaiAll, isFemPre, 'full', thaiAppliesPre);
                const noUndressLayer =
                  TOP_RANK[rawPre.top] < 2 &&
                  (!isFemPre || (rawPre.bra || 'on') === 'on') &&
                  rawPre.bottom === 'intact' &&
                  rawPre.panties === 'on';
                if (rawPre.top === 'wet' && noUndressLayer) {
                  isWetOnlyFalsePartial = true;
                }
              }
            }
            if (!isWetOnlyFalsePartial) {
              st.wearState = 'partial';
              st.stateSourceShotId = sid;
            }
          }
        }
      }

      // 2. Inspect actual prompt + Thai beat/dialogue text for undressing / torn / opened / redressing
      const clauseEn = extractCharPromptClauses(kp, cid) || (visible.length === 1 && visible[0] === cid ? kp : '');
      const thaiApplies = isThaiActionTargetingChar(thaiAll, cObj, visible.length);
      const sig = detectClothingSignalsInText(clauseEn, thaiAll, thaiApplies);

      const addEvidence = () => {
        const snippetParts: string[] = [];
        if (beatTh) snippetParts.push(beatTh.slice(0, 140));
        if (clauseEn) snippetParts.push(clauseEn.slice(0, 220));
        const line = `Shot #${sid}: ${snippetParts.join(' | ')}`;
        if (snippetParts.length > 0 && !st.conditionNotes.includes(line)) {
          st.conditionNotes.push(line);
          if (st.conditionNotes.length > 3) st.conditionNotes.shift();
        }
      };

      if (sig.hasRedress && !sig.hasNude && !sig.hasPartial) {
        const isFem = isFemaleCharObj(cObj);
        st.wearState = 'full';
        st.layers = defaultLayers(isFem);
        st.unwrapStage = { stage: 0, name: 'full', sublabel: 'full' };
        st.stateSourceShotId = sid;
        st.conditionNotes = [`Shot #${sid}: re-dressed (${beatTh.slice(0, 120) || clauseEn.slice(0, 120)})`];
      } else if (sig.hasNude && !sig.hasDisruptedGarment && !sig.hasWornGarment) {
        const isFem = isFemaleCharObj(cObj);
        st.wearState = 'nude';
        st.layers = nudeLayers(isFem);
        st.unwrapStage = { stage: 4, name: 'nude', sublabel: 'nude' };
        st.stateSourceShotId = sid;
        addEvidence();
      } else if (sig.hasPartial || (sig.hasNude && (sig.hasDisruptedGarment || sig.hasWornGarment))) {
        // Monotonic non-regression: never demote NUDE back to PARTIAL without explicit redressing!
        if (prevWearState !== 'nude') {
          st.wearState = 'partial';
        }
        st.stateSourceShotId = sid;
        addEvidence();
      } else if (
        explicitEntry &&
        explicitEntry.wearState === 'nude' &&
        st.conditionNotes.length === 0
      ) {
        addEvidence();
      } else if (
        explicitEntry &&
        explicitEntry.wearState === 'partial' &&
        st.conditionNotes.length === 0
      ) {
        if (prevWearState === 'full' && !sig.hasPartial && !sig.hasNude && !sig.hasDisruptedGarment) {
          // Phantom `:partial` with zero undressing evidence in beat/dialogue/prompt -> reset to full
          const isFem = isFemaleCharObj(cObj);
          st.wearState = 'full';
          st.layers = defaultLayers(isFem);
          st.unwrapStage = { stage: 0, name: 'full', sublabel: 'full' };
        } else {
          addEvidence();
        }
      }

      // Track monotonic per-layer clothing state + 5-stage gift-unwrapping ladder
      if (!(sig.hasRedress && !sig.hasNude && !sig.hasPartial)) {
        const isFem = isFemaleCharObj(cObj);
        const extracted = extractLayersFromText(clauseEn, thaiAll, isFem, st.wearState, thaiApplies);
        const savedLayers = s?.clothing_layers && typeof s.clothing_layers === 'object' ? s.clothing_layers[cid] : undefined;
        const basePrev = savedLayers
          ? mergeLayersMonotonic(st.layers, savedLayers as ClothingLayers, isFem)
          : st.layers;
        st.layers = mergeLayersMonotonic(basePrev, extracted, isFem);
        const nextStage = computeUnwrapStage(st.layers, st.wearState, isFem);
        if (!st.unwrapStage || nextStage.stage >= st.unwrapStage.stage) {
          st.unwrapStage = nextStage;
        }
      }
    }
  }

  // Ensure every shot's same-location fallback: if targetLoc matched nothing, states are still initialized cleanly
  void targetLoc;
  return states;
}

/**
 * Build the active character payload for the LLM, replacing blind `default_outfit_en`
 * with the actual carried-over clothing state (nude / partial-torn-opened / active scene outfit / default).
 */
export function buildActiveCharactersPayload(
  activeCharIds: string[],
  allChars: any[],
  carriedStates: Record<string, CarriedClothingState>,
  inferGenderLabel: (visualAnchor: string, descriptionTh: string) => 'boy' | 'girl' | 'male' | 'female' | 'person'
): CharacterPromptPayload[] {
  const charById = new Map<string, any>((allChars || []).map((c) => [String(c.id), c]));
  const out: CharacterPromptPayload[] = [];

  for (const rawCid of activeCharIds || []) {
    const cid = String(rawCid);
    const c = charById.get(cid);
    if (!c) continue;
    const gender = inferGenderLabel(c.visual_anchor_en || '', c.description_th || '');
    const st = carriedStates[cid];
    const wearState: WearState = st?.wearState || 'full';

    const base: CharacterPromptPayload = {
      id: c.id,
      name: c.name,
      role: c.role || 'supporting',
      ref_mode: c.skip_ref ? 'text_only_extra' : 'master_face_ref',
      gender,
      visual_anchor_en: c.visual_anchor_en || '',
      wear_state: wearState,
      clothing_directive: '',
    };

    if (wearState === 'nude') {
      base.clothing_directive =
        `COMPLETELY NUDE / UNCLOTHED (carried over from Shot #${st?.stateSourceShotId ?? 'previous'}) — ` +
        `This character is NO LONGER WEARING CLOTHES. Describe them completely naked with bare skin. ` +
        `STRICTLY FORBIDDEN to put their main/default outfit or any clothes back on unless the user explicitly asks to dress them!`;
      if (st?.conditionNotes?.length) {
        base.clothing_evidence_from_scene = st.conditionNotes;
      }
      // Deliberately OMIT default_outfit_en so the LLM never accidentally re-dresses them!
    } else if (wearState === 'partial') {
      base.active_outfit_id = st?.baseOutfitId || undefined;
      base.active_outfit_label_th = st?.baseOutfitLabelTh || undefined;
      base.disrupted_base_outfit_en = st?.baseOutfitEn || c.default_outfit_en || 'casual everyday attire';
      const isTorn = isExplicitlyTornState(st?.conditionNotes || []);
      const stageBadge = st?.unwrapStage ? `${formatUnwrapStageEn(st.unwrapStage)} | ` : '';
      const layerLock = st?.layers
        ? ` ONE-WAY GIFT-UNWRAPPING LOCK: [${stageBadge}${formatClothingLayersEn(st.layers, isFemaleCharObj(c))}] — NEVER re-wrap or put REMOVED/TORN/LOWERED garments back on until scene/location/day change or explicit redressing!`
        : '';
      base.clothing_directive = isTorn
        ? `PARTIALLY UNDRESSED / TORN / OPENED (carried over from Shot #${st?.stateSourceShotId ?? 'previous'}) — ` +
          `Their outfit is ALREADY torn, opened, unbuttoned, lifted/hiked up, or partially removed! ` +
          `PRESERVE this exact torn/exposed clothing state (or progress further undressed if the pose/scene calls for it). ` +
          `STRICTLY FORBIDDEN to restore or re-button their outfit back into an intact pristine garment!${layerLock}`
        : `PARTIALLY UNDRESSED / DISHEVELED (carried over from Shot #${st?.stateSourceShotId ?? 'previous'}) — ` +
          `Keep the fabric INTACT and unripped (do NOT write 'torn', 'ripped', or 'shredded' unless the Thai text explicitly says ฉีก/ขาด!). ` +
          `Their outfit is ALREADY unbuttoned, slipped off the shoulder, askew, rumpled, pulled aside, hiked up, or lowered — PRESERVE that exact disheveled/exposed state and NEVER restore a neatly dressed garment!${layerLock}`;
      if (st?.conditionNotes?.length) {
        base.clothing_evidence_from_scene = st.conditionNotes;
      }
    } else if (st && !st.isDefaultOutfit && st.baseOutfitEn) {
      base.active_outfit_id = st.baseOutfitId;
      base.active_outfit_label_th = st.baseOutfitLabelTh;
      base.active_outfit_en = st.baseOutfitEn;
      base.clothing_directive =
        `CLOTHE IN ACTIVE SCENE OUTFIT (${st.baseOutfitId}: ${st.baseOutfitLabelTh}) — ` +
        `Use \`active_outfit_en\` (NOT their old default outfit), unless the current pose/story beat undresses or tears it.`;
    } else {
      base.active_outfit_id = st?.baseOutfitId || 'default';
      base.default_outfit_en = c.default_outfit_en || 'casual everyday attire';
      base.clothing_directive =
        `CLOTHE IN BASELINE OUTFIT (\`default_outfit_en\`), unless the previous/current shot context or user instruction specifies partial undressing, torn clothes, or nudity.`;
    }

    out.push(base);
  }

  return out;
}

function formatWardrobeSummaryLine(
  shot: any,
  charById: Map<string, any>,
  outfitLookup: Map<string, SceneOutfitInfo>
): string {
  const wMap = getShotWardrobeMap(shot);
  const entries = Object.entries(wMap);
  if (entries.length === 0) return '';
  return entries
    .map(([cid, raw]) => {
      const c = charById.get(cid);
      const { baseOutfitId, wearState } = parseWardrobeEntry(String(raw || ''));
      const meta = baseOutfitId
        ? outfitLookup.get(baseOutfitId) || outfitLookup.get(normalizeOutfitKey(baseOutfitId))
        : undefined;
      const label = meta?.label_th || baseOutfitId || 'default';
      return `[${cid}](${c?.name || cid}): ${wearState === 'nude' ? 'NUDE' : `${label} [${wearState}]`}`;
    })
    .join(', ');
}

/**
 * Build a rich bidirectional narrative & clothing continuity block covering:
 * - Previous 1..3 shots (before current shot)
 * - Current shot's pre-rewrite scene/cast/clothing context
 * - Next 1..2 shots (after current shot)
 */
export function buildSurroundingShotsContext(
  shots: any[],
  targetIdx: number,
  allChars: any[],
  allLocs: any[],
  sceneOutfits: any[] = [],
  effectiveShot?: any,
  carriedStates?: Record<string, CarriedClothingState>
): string {
  const charById = new Map<string, any>((allChars || []).map((c) => [String(c.id), c]));
  const locById = new Map<string, any>((allLocs || []).map((l) => [String(l.id), l]));
  const outfitLookup = buildSceneOutfitLookup(allChars, sceneOutfits);
  const cur = effectiveShot || shots[targetIdx] || {};
  const curLoc = String(cur.location_id || '').trim();
  const curCh = Number(cur.chapter_index || 0);

  const fmtChars = (ids: string[]) =>
    ids.length > 0
      ? ids.map((id) => `[${id}] (${charById.get(id)?.name || id})`).join(', ')
      : '(none / environment only)';

  const fmtLoc = (locId: string) => {
    const l = locById.get(locId);
    return l ? `${l.name} (${locId})` : locId || '(unknown)';
  };

  const sections: string[] = [];

  // 1. PREVIOUS SHOTS (up to 3 shots before targetIdx)
  const prevStart = Math.max(0, targetIdx - 3);
  const prevLines: string[] = [];
  for (let i = prevStart; i < targetIdx; i++) {
    const ps = shots[i] || {};
    const psLoc = String(ps.location_id || '').trim();
    const psCh = Number(ps.chapter_index || 0);
    const sameScene = psLoc === curLoc && (!curCh || !psCh || psCh === curCh);
    const isImmediate = i === targetIdx - 1;
    const vis = getShotVisibleCharIds(ps, charById);
    const wLine = formatWardrobeSummaryLine(ps, charById, outfitLookup);
    const kpLimit = isImmediate ? 520 : 280;
    const kpFull = String(ps.keyframe_prompt_en || '').trim();
    const kpSnap = kpFull.length > kpLimit ? `${kpFull.slice(0, kpLimit)}...` : kpFull;

    const lines = [
      `- Shot #${ps.shot_id} [${sameScene ? 'SAME SCENE' : 'EARLIER SCENE'}] | Loc: ${fmtLoc(psLoc)} | Chars: ${fmtChars(vis)}`,
      `  Beat (TH): ${ps.thai_story_beat || '(none)'}`,
      ps.dialogue_or_narration_th ? `  Dialogue/Narration (TH): ${ps.dialogue_or_narration_th}` : '',
      wLine ? `  Wardrobe: ${wLine}` : '',
      kpSnap ? `  Visual/Clothing Snapshot (EN): ${kpSnap}` : '',
    ].filter(Boolean);
    prevLines.push(lines.join('\n'));
  }

  if (prevLines.length > 0) {
    sections.push(
      `=== PREVIOUS SHOTS BEFORE SHOT #${cur.shot_id} (INHERIT CLOTHING/UNDRESSING & WHO REMAINS IN SCENE) ===\n` +
        prevLines.join('\n')
    );
  } else {
    sections.push(`=== PREVIOUS SHOTS ===\nOpening shot of the storyboard.`);
  }

  // 2. CURRENT SHOT CAST TRANSITION & CARRIED CLOTHING SUMMARY
  const curChars = getShotVisibleCharIds(cur, charById);
  const prevShot = targetIdx > 0 ? shots[targetIdx - 1] : null;
  const prevChars = prevShot ? getShotVisibleCharIds(prevShot, charById) : [];
  const leftChars = prevChars.filter((id) => !curChars.includes(id));
  const enteredChars = curChars.filter((id) => !prevChars.includes(id));

  const castLines: string[] = [
    `Active Cast in Shot #${cur.shot_id}: ${fmtChars(curChars)}`,
  ];
  if (prevShot) {
    const sameLocAsPrev = String(prevShot.location_id || '') === curLoc;
    if (sameLocAsPrev) {
      if (leftChars.length > 0) {
        castLines.push(`Characters NO LONGER in frame compared to Shot #${prevShot.shot_id}: ${fmtChars(leftChars)}`);
      }
      if (enteredChars.length > 0) {
        castLines.push(`Characters newly entering frame compared to Shot #${prevShot.shot_id}: ${fmtChars(enteredChars)}`);
      }
      if (leftChars.length === 0 && enteredChars.length === 0) {
        castLines.push(`Same cast continuing directly from Shot #${prevShot.shot_id}.`);
      }
    } else {
      castLines.push(`Scene cut from ${fmtLoc(String(prevShot.location_id || ''))} to ${fmtLoc(curLoc)}.`);
    }
  }

  if (carriedStates) {
    const stateSummaryLines: string[] = [];
    for (const cid of curChars) {
      const st = carriedStates[cid];
      if (!st) continue;
      if (st.wearState === 'nude') {
        stateSummaryLines.push(
          `  * [${cid}] (${st.charName}): 🔴 COMPLETELY NUDE / UNCLOTHED (since Shot #${st.stateSourceShotId ?? 'prev'}) — DO NOT dress in main/default outfit!`
        );
      } else if (st.wearState === 'partial') {
        const isTorn = isExplicitlyTornState(st.conditionNotes || []);
        const stageTxt = st.unwrapStage ? `${formatUnwrapStageEn(st.unwrapStage)} | ` : '';
        const layerStr = st.layers ? ` | ${stageTxt}LAYERS: [${formatClothingLayersEn(st.layers, isFemaleCharObj(charById.get(cid)))}]` : '';
        stateSummaryLines.push(
          isTorn
            ? `  * [${cid}] (${st.charName}): 🟠 PARTIALLY UNDRESSED / TORN / OPENED (base: ${st.baseOutfitLabelTh}, since Shot #${st.stateSourceShotId ?? 'prev'}${layerStr}) — ONE-WAY: KEEP torn/opened/exposed state, DO NOT re-wrap intact outfit!`
            : `  * [${cid}] (${st.charName}): 🟠 PARTIALLY UNDRESSED / DISHEVELED (base: ${st.baseOutfitLabelTh}, since Shot #${st.stateSourceShotId ?? 'prev'}${layerStr}) — INTACT unripped fabric worn askew/slipped/unbuttoned/lowered (NOT torn unless text says ฉีก/ขาด!), ONE-WAY: DO NOT re-wrap neatly dressed outfit!`
        );
      } else {
        stateSummaryLines.push(
          `  * [${cid}] (${st.charName}): 🟢 Clothed in "${st.baseOutfitLabelTh}" (${st.baseOutfitId})`
        );
      }
    }
    if (stateSummaryLines.length > 0) {
      castLines.push(`MANDATORY CARRIED-OVER CLOTHING LOCK FOR SHOT #${cur.shot_id}:\n${stateSummaryLines.join('\n')}`);
    }
  }

  sections.push(`=== CURRENT SHOT #${cur.shot_id} CAST & CLOTHING CONTINUITY ===\n` + castLines.join('\n'));

  // 3. NEXT SHOTS (up to 2 shots after targetIdx)
  const nextEnd = Math.min(shots.length - 1, targetIdx + 2);
  const nextLines: string[] = [];
  for (let i = targetIdx + 1; i <= nextEnd; i++) {
    const ns = shots[i] || {};
    const nsLoc = String(ns.location_id || '').trim();
    const nsCh = Number(ns.chapter_index || 0);
    const sameScene = nsLoc === curLoc && (!curCh || !nsCh || nsCh === curCh);
    const vis = getShotVisibleCharIds(ns, charById);
    const wLine = formatWardrobeSummaryLine(ns, charById, outfitLookup);
    const kpFull = String(ns.keyframe_prompt_en || '').trim();
    const kpSnap = kpFull.length > 260 ? `${kpFull.slice(0, 260)}...` : kpFull;

    const lines = [
      `- Shot #${ns.shot_id} [${sameScene ? 'SAME SCENE CONTINUATION' : 'NEXT SCENE / CUT'}] | Loc: ${fmtLoc(nsLoc)} | Chars: ${fmtChars(vis)}`,
      `  Beat (TH): ${ns.thai_story_beat || '(none)'}`,
      ns.dialogue_or_narration_th ? `  Dialogue/Narration (TH): ${ns.dialogue_or_narration_th}` : '',
      wLine ? `  Wardrobe: ${wLine}` : '',
      kpSnap ? `  Upcoming Visual/Clothing Cue (EN): ${kpSnap}` : '',
    ].filter(Boolean);
    nextLines.push(lines.join('\n'));
  }

  if (nextLines.length > 0) {
    sections.push(
      `=== NEXT SHOTS AFTER SHOT #${cur.shot_id} (BRIDGE SMOOTHLY INTO WHAT HAPPENS NEXT) ===\n` +
        nextLines.join('\n') +
        `\nBridge Rule: Ensure Shot #${cur.shot_id} logically connects the PREVIOUS shot(s) to the NEXT shot(s) — keep the same remaining characters, ongoing action, and unbroken clothing/undressing state.`
    );
  } else {
    sections.push(`=== NEXT SHOTS ===\nFinal shot of the storyboard.`);
  }

  return sections.join('\n\n');
}

/**
 * Reconcile and synchronize `shot.wardrobe` after Re-Prompt / Pose-First so `storyboard.json`
 * and downstream `gen-panels` always agree with the rewritten `keyframe_prompt_en` and `thai_story_beat`.
 */
export function reconcileShotWardrobe(opts: {
  activeCharIds: string[];
  allChars: any[];
  existingWardrobe?: Record<string, string> | null;
  llmWardrobe?: Record<string, string> | null;
  carriedStates: Record<string, CarriedClothingState>;
  keyframePromptEn: string;
  thaiStoryBeat?: string;
  dialogueTh?: string;
}): Record<string, string> {
  const {
    activeCharIds,
    allChars,
    existingWardrobe,
    llmWardrobe,
    carriedStates,
    keyframePromptEn,
    thaiStoryBeat = '',
    dialogueTh = '',
  } = opts;

  const charById = new Map<string, any>((allChars || []).map((c) => [String(c.id), c]));
  const result: Record<string, string> = {};
  const thaiAll = `${thaiStoryBeat} ${dialogueTh}`.trim();

  for (const rawCid of activeCharIds || []) {
    const cid = String(rawCid);
    if (!charById.has(cid)) continue;
    const cObj = charById.get(cid);
    const carried = carriedStates[cid];
    const existingRaw = existingWardrobe && typeof existingWardrobe === 'object' ? existingWardrobe[cid] : '';
    const llmRaw = llmWardrobe && typeof llmWardrobe === 'object' ? llmWardrobe[cid] : '';

    const existingParsed = existingRaw ? parseWardrobeEntry(String(existingRaw)) : null;
    const llmParsed = llmRaw ? parseWardrobeEntry(String(llmRaw)) : null;

    const baseOutfitId =
      (llmParsed?.baseOutfitId && llmParsed.baseOutfitId !== 'default' ? llmParsed.baseOutfitId : '') ||
      (carried?.baseOutfitId && carried.baseOutfitId !== 'default' ? carried.baseOutfitId : '') ||
      (existingParsed?.baseOutfitId && existingParsed.baseOutfitId !== 'default' ? existingParsed.baseOutfitId : '') ||
      'default';

    // Deterministic verification against the newly written prompt
    const clauseEn =
      extractCharPromptClauses(keyframePromptEn, cid) ||
      (activeCharIds.length === 1 ? keyframePromptEn : '');
    const thaiApplies = isThaiActionTargetingChar(thaiAll, cObj, activeCharIds.length);
    const sig = detectClothingSignalsInText(clauseEn, thaiAll, thaiApplies);

    const carriedState: WearState = carried?.wearState || existingParsed?.wearState || 'full';
    let finalState: WearState = llmParsed?.wearState || carriedState;

    if (sig.hasRedress && !sig.hasNude && !sig.hasPartial) {
      finalState = 'full';
    } else if (sig.hasNude && !sig.hasDisruptedGarment && !sig.hasWornGarment) {
      finalState = 'nude';
    } else if (sig.hasPartial || (sig.hasNude && (sig.hasDisruptedGarment || sig.hasWornGarment))) {
      // Never demote carried NUDE back down to PARTIAL without explicit redressing
      finalState = carriedState === 'nude' ? 'nude' : 'partial';
    } else if (WEAR_STATE_RANK[finalState] < WEAR_STATE_RANK[carriedState]) {
      // Monotonic non-regression: never silently put clothes back on in the same scene
      finalState = carriedState;
    }

    result[cid] = formatWardrobeEntry(baseOutfitId, finalState);
  }

  return result;
}
