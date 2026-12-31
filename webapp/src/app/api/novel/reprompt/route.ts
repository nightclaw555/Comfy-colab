import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getNovelCinemaStylesPath,
  getNovelPersonasPath,
  resolveProjectDir,
  safeReadJson,
  writeJsonAtomic,
} from '../../../../lib/novelServer';
import { DEFAULT_CINEMA_STYLES, DEFAULT_CINEMA_STYLE_ID } from '../../../../lib/cinemaStyles';
import { NovelFramingFocus } from '../../../../types';
import { stripThinkingAndExtractJson } from '../../../../lib/promptPlus';
import {
  buildActiveCharactersPayload,
  buildSurroundingShotsContext,
  inferCarriedClothingStates,
  reconcileShotWardrobe,
  sanitizeDisheveledAndSkinMarksPrompt,
} from '../../../../lib/repromptContinuity';
import {
  BEDROOM_COUPLE_INTIMATE_RE,
  KISSING_CONTEXT_RE,
  KISSING_PHYSICS_RULE_EN,
  THREESOME_1W2M_RE,
  formatBedroomCouplePoseGuide,
  formatOutdoorCouplePoseGuide,
  formatThreesome1W2MPoseGuide,
  isOutdoorNonBedContext,
  loadBedroomCouplePoses,
  loadOutdoorCouplePoses,
  loadThreesome1W2MPoses,
} from '../../../../lib/bedroomCouplePoses';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

const MOTORCYCLE_CONTEXT_RE =
  /มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ซ้อนท้าย|เบาะซ้อนท้าย|(?:พี่|รถ|นั่ง|ซ้อน|เรียก)?วินมอเตอร์ไซค์|(?:พี่|นั่ง|ซ้อน|เรียก)วิน(?![ก-ฮ])|แฮนด์(?:รถ|มอเตอร์ไซค์|จักรยานยนต์)|หมวกกันน็อก|พักเท้า(?:หลัง|รถ)?|\b(?:motorcycles?|motorbikes?|scooters?|mopeds?|big\s*bikes?|vespas?|pillion|handlebars?|footpegs?|sidesaddle|side[- ]saddle)\b/i;

const MOTO_PHRASE_STRIP_RE =
  /(?:ขึ้น|ลง|ใน|ขับ|ขี่|จอด|นั่ง|ซ้อน(?:ท้าย)?|เบาะหลัง|เบาะหน้า|คนขับ|คนขี่|แฮนด์)?\s*(?:รถ)?(?:มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|วินมอเตอร์ไซค์)|\b(?:motorcycle|motorbike|scooter|moped|big\s*bike|vespa)\s+(?:rider|driver|passenger|seat|rear\s+seat|back\s+seat|front\s+seat|pillion|handlebars?)\b|\b(?:rider|driver|passenger|rear\s+seat|back\s+seat|front\s+seat|pillion)\s+(?:of|on)\s+(?:the\s+|a\s+)?(?:motorcycle|motorbike|scooter|moped|big\s*bike|vespa|bike)\b/gi;

const CAR_CONTEXT_RE =
  /รถยนต์|รถเก๋ง|รถกระบะ|รถตู้|รถแท็กซี่|รถเบนซ์|รถหรู|รถสปอร์ต|รถบ้าน|รถเอสยูวี|รถซีดาน|รถปิกอัพ|แท็กซี่|ห้องโดยสาร|พวงมาลัย|กระจกมองหลัง|กระจกหน้ารถ|กระจกรถ|คอนโซลหน้า|เบาะข้างคนขับ|เข็มขัดนิรภัย|ประตูรถ|(?:ขึ้น|ลง|ใน|ขับ|จอด|เปิดประตู|ปิดประตู)รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ไฟ|เมล์|บัส)|เบาะ(?:หลัง|หน้า)รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า)|\b(?:cars?|taxi|taxis|cab|sedans?|suvs?|vans?|minivans?|pickup\s+trucks?|trucks?|limos?|limousines?|coupes?|hatchbacks?|steering\s+wheel|windshield|windscreen|rearview\s+mirror|car\s+interior|car\s+cabin|car\s+doors?|car\s+windows?|car\s+seats?|dashboard|glove\s*box|seat\s*belts?|center\s+console|front\s+passenger\s+seat)\b/i;

const AMBIGUOUS_CAR_SEAT_RE =
  /เบาะหลัง|เบาะหน้า|คนขับ|\b(?:back\s*seat|rear\s+seat|front\s+seat|driver'?s\s+seat)\b/i;

function detectVehicleModes(text: string): { hasCar: boolean; hasMotorcycle: boolean } {
  const raw = String(text || '');
  if (!raw) return { hasCar: false, hasMotorcycle: false };
  const hasMotorcycle = MOTORCYCLE_CONTEXT_RE.test(raw);
  const cleanedForCar = raw.replace(MOTO_PHRASE_STRIP_RE, ' ');
  let hasCar = CAR_CONTEXT_RE.test(cleanedForCar);
  if (!hasCar && !hasMotorcycle && AMBIGUOUS_CAR_SEAT_RE.test(cleanedForCar)) {
    hasCar = true;
  }
  return { hasCar, hasMotorcycle };
}

const CAR_INTERIOR_RULE_EN =
  '   - CAR INTERIOR / 4-WHEEL ENCLOSED VEHICLES (รถยนต์ / รถเก๋ง / แท็กซี่ / รถตู้ / รถกระบะ — STRICTLY 4-WHEEL ENCLOSED CABIN, NEVER MIX WITH MOTORCYCLES!): Enclosed 4-wheel car cabin with solid roof/headliner, doors, glass side windows, front windshield, dashboard, steering wheel, center console, padded car seats with headrests, and seatbelts. **4–5 FIXED SEAT-SLOT BLOCKING & DRIVER LOCK**: A standard car has 4–5 fixed seat slots (default Thai Right-Hand Drive): (1) `front_driver` (Front-Right behind steering wheel), (2) `front_passenger` (Front-Left beside driver), (3) `rear_left`, (4) `rear_right`, and optional (5) `rear_center` (ONLY when 3 people sit squeezed shoulder-to-shoulder on the back bench — max 5 people inside a standard car). Explicitly state EACH visible character\'s exact seat slot and WHO IS DRIVING (`[char_driver]` in the front-right driver\'s seat gripping the steering wheel), and KEEP seat slots LOCKED matching surrounding shots (NEVER swap driver & passenger or teleport characters between seats unless the story explicitly says the car stopped/parked and someone moved!). **NO GHOST-DRIVING LAW**: While the car is MOVING/DRIVING, `front_driver` MUST be occupied by the driver holding the steering wheel (never leave the driver\'s seat empty or put all characters together in the back seat while moving, unless it is explicitly a taxi/chauffeur-driven car with a blurred taxi/chauffeur driver in front); ONLY when the car is explicitly PARKED/STOPPED (`จอดรถ`/`ดับเครื่อง`/`parked`) may the driver move to the back seat! NEVER describe handlebars, pillion seats, footpegs, straddling a seat, or sidesaddle! All car seats and torsos face FORWARD in the same direction — NEVER write "sits opposite him" or rotate a passenger seat backwards! (NEVER driver-from-behind + rear-passenger-front; NEVER rearview mirror behind a back-seat passenger; NEVER clone the driver in mirror + seat; NEVER shoot from inside the back seat outward through an open rear door). For in-car conversation/eye contact: side-by-side riders keep BOTH torsos facing forward with a natural 30–60° sideways head-turn/glance; front-to-rear riders keep torsos forward with at most a natural slight shoulder-twist + max 90–110° head-turn glancing back ("เอี้ยวตัว" — NEVER 180° owl-neck twist!) or driver glancing via the rearview mirror. **PREFERRED DEFAULT CAMERA FOR CAR CONVERSATIONS**: Shoot from OUTSIDE the car at Medium / Medium-Wide distance looking inward THROUGH the car glass — (a) **Exterior Through-Windshield / Front 3/4 Through-Glass Medium-Wide Shot (DEFAULT BEST)** with subtle realistic glass reflections, A-pillars, car roof/hood edge, and passing road/city lights on the glass framing the locked seats naturally; OR (b) **Exterior Side-Window Medium Shot** looking inward through the side window/frame. Reserve (c) **Interior Cross-Seat Two-Shot / Tight Cabin Close-Up** ONLY for intense private whispers or intimate parked-car moments. Add `backwards car seat, cloned driver in mirror, handlebars, motorcycle, scooter, pillion seat` to `negative_prompt_en`.';

const MOTORCYCLE_PILLION_RULE_EN =
  '   - MOTORCYCLES / SCOOTERS / 2-WHEEL OPEN VEHICLES (ซ้อนท้ายมอเตอร์ไซค์ — STRICTLY 2-WHEEL OPEN BIKE, NEVER MIX WITH CAR CABINS! ONLY WHEN THE SCENE EXPLICITLY INVOLVES RIDING A MOTORCYCLE/SCOOTER/MOPED — NEVER apply to sitting, kneeling, or straddling a person, bed, sofa, chair, or inside a car): Open 2-wheel motorcycle/scooter with front handlebars, headlight, narrow inline tandem seat, footpegs, and rear tail light. **STRICTLY 2 FIXED SEAT SLOTS & RIDER LOCK**: (1) `moto_rider` (front seat gripping both handlebars — MUST be occupied by the tagged driving `[char_rider]` while moving; NEVER ghost-ride!), and (2) `moto_pillion` (rear pillion seat directly behind the rider along the SAME centerline — NEVER side-by-side beside the rider\'s shoulder!). LOCK who is the front rider vs rear pillion matching surrounding shots — NEVER swap them across cuts! NEVER describe a steering wheel, dashboard, windshield, rearview mirror, car door, car window, car cabin, seatbelt, or side-by-side car seats! Choose ONE explicit pillion posture per shot (NEVER mix both): (a) STRADDLE (นั่งคร่อม — default for pants/jeans/shorts, high speed, long rides, big bikes, or hugging the rider): facing forward, one leg on each side of the narrow seat, feet on left & right rear footpegs, hands gripping the rider\'s waist/hips or the rear grab rail; OR (b) SIDESADDLE (นั่งไพล่ข้าง / นั่งหันข้าง — default for skirts, tight pencil skirts/ทรงเอ, dresses, sarongs/ผ้าถุง, or short local rides like Thai motorcycle taxis/วิน): hips on the rear pillion seat directly behind the rider with torso rotated ~90° sideways (typically toward the LEFT side of the bike in Thailand, away from the right-side exhaust pipe and oncoming traffic), both knees pressed neatly together and both legs draped off the SAME left side with both feet on the left rear footpeg, inside right hand gripping the rider\'s waist/shirt/left shoulder, outside left hand gripping the rear grab rail or bag. SAFE ANGLES ONLY for 2 riders: 90° Side Profile (best), Front 3/4 Diagonal (30–45° offset, passenger explicitly staggered behind the rider\'s back), or Rear 3/4 Diagonal — NEVER dead-on straight front headlight view (collapses Z-depth and pulls the passenger sideways next to the rider)! Add `car interior, steering wheel, dashboard, windshield, car door, side-by-side seats` to `negative_prompt_en`.';

const VEHICLE_MUTUAL_EXCLUSION_NOTE_EN =
  '   - STRICT CAR vs MOTORCYCLE SEPARATION (CRITICAL): Keep 4-wheel CAR shots and 2-wheel MOTORCYCLE shots 100% SEPARATE! Obey the user instruction and story beat to pick the ONE correct vehicle: in a CAR shot use ONLY enclosed 4-wheel cabin geometry (ZERO handlebars/pillion/sidesaddle/footpegs); in a MOTORCYCLE shot use ONLY open 2-wheel tandem geometry (ZERO steering wheel/dashboard/windshield/rearview mirror/car cabin/car doors/seatbelts).';

function inferGenderLabel(visualAnchor: string, descriptionTh: string): 'boy' | 'girl' | 'male' | 'female' | 'person' {
  const txt = `${visualAnchor || ''} ${descriptionTh || ''}`.toLowerCase();
  if (/\b(?:boy|teenage\s+boy|young\s+boy|schoolboy)\b|เด็กชาย|เด็กผู้ชาย|ลูกชายวัย\s*1[0-7]/.test(txt)) return 'boy';
  if (/\b(?:girl|teenage\s+girl|young\s+girl|schoolgirl)\b|เด็กหญิง|เด็กผู้หญิง|ลูกสาววัย\s*1[0-7]/.test(txt)) return 'girl';
  if (/\b(?:female|woman|mother|lady)\b|หญิง|สาว|แม่|ผู้หญิง/.test(txt)) return 'female';
  if (/\b(?:male|man|husband|fisherman)\b|ชาย|หนุ่ม|พ่อ|ผู้ชาย/.test(txt)) return 'male';
  return 'person';
}

const NON_GROUNDED_GENRE_RE =
  /\b(?:sci-fi|science\s+fiction|dystopian|cyberpunk|space\s+opera|high\s+fantasy|isekai|post-apocalyptic)\b|ไซไฟ|แฟนตาซี|ต่างโลก|อวกาศ|โลกที่ล่มสลาย/i;
const THAI_SCRIPT_RE = /[\u0E00-\u0E7F]/;

function inferBibleDefaultEthnicity(bible: any): string {
  if (!bible || typeof bible !== 'object') return '';
  const explicit = String(bible.default_ethnicity_en || '').trim();
  if (explicit) {
    if (['none', 'mixed', 'n/a', 'unspecified', 'fantasy', 'sci-fi'].includes(explicit.toLowerCase())) {
      return '';
    }
    return explicit;
  }
  const genreLogline = `${bible.genre || ''} ${bible.logline_th || ''}`;
  if (NON_GROUNDED_GENRE_RE.test(genreLogline)) return '';
  if (THAI_SCRIPT_RE.test(`${bible.title || ''} ${bible.logline_th || ''}`)) return 'Thai';
  const chars = Array.isArray(bible.characters) ? bible.characters : [];
  for (const c of chars) {
    if (!c || typeof c !== 'object') continue;
    if (THAI_SCRIPT_RE.test(`${c.name || ''} ${c.description_th || ''}`)) return 'Thai';
    if (String(c.voice_profile_hint || '').toLowerCase().includes('thai')) return 'Thai';
  }
  return '';
}

function getStyleDirective(visualStyle: string, mangaSubStyle: string): string {
  if (visualStyle === 'manga') {
    const map: Record<string, string> = {
      webtoon_color:
        'High-budget Korean webtoon / manhwa full-color digital illustration, cel-shaded skin gradients, luminous rim lighting, crisp lineart, cinematic framing',
      seinen_bw:
        'Japanese seinen manga illustration, crisp black ink lineart, dramatic screentone shading, expressive hatching, high-contrast monochrome comic art',
      anime_25d:
        'Semi-realistic 2.5D anime feature film still, painterly subsurface skin shading, expressive detailed eyes, rich atmospheric depth of field',
      dark_fantasy_comic:
        'Dark fantasy graphic novel illustration, heavy moody ink shadows, textured brushwork, intense dramatic perspective',
    };
    return map[mangaSubStyle] || map.webtoon_color;
  }
  return 'Photorealistic cinematic film still, live-action 35mm cinema quality, realistic human skin texture, natural fabric folds, volumetric atmospheric lighting, shallow depth of field';
}

function getIntensityDirective(intensity: string): string {
  if (intensity === 'explicit') {
    return 'Uncensored mature cinematic storytelling: if the scene specifies nudity, partial undressing, or explicit intimacy, describe bare bodies and clothing state faithfully and naturally in keyframe_prompt_en without censoring; if characters are clothed, describe their exact clothing accurately.';
  }
  if (intensity === 'sensual') {
    return 'Sensual, romantic, emotionally charged cinematography without explicit nudity.';
  }
  return 'Tasteful SFW dramatic cinematography.';
}

function inferCarriedSleepingChars(
  shots: any[],
  targetIdx: number,
  allChars: any[]
): string[] {
  const sleepBeatRe =
    /หลับตา|นอนหลับ|สลบ|หมดสติ|หลับใหล|หลับไหล|ผล็อยหลับ|ยังหลับ|หลับลึก|หลับอยู่|หลับสนิท|เคลิ้มหลับ|นิทรา|สิ้นสติ|ไร้สติ|หลับไป/i;
  const wakeBeatRe =
    /ตื่นขึ้น|ตื่นมา|ตื่นก่อน|ตื่นแล้ว|สะดุ้งตื่น|ลืมตา|เริ่มรู้สึกตัว|รู้สึกตัว|ได้สติ|ฟื้น(?:ขึ้น|ตัว|คืนสติ)|เบิกตากว้าง/i;
  const sleepPromptRe =
    /\b(?:eyes?\s+(?:are\s+|remain\s+)?(?:tightly\s+|gently\s+|peacefully\s+|completely\s+)?(?:closed|shut)|eyelids?\s+(?:are\s+)?(?:closed|shut)|fast\s+asleep|deeply\s+asleep|in\s+deep\s+sleep|unconscious|unresponsive|passed\s+out|drug-induced\s+haze|drugged\s+sleep)\b/i;
  const wakePromptRe =
    /\b(?:wakes?\s+up|waking\s+up|opens?\s+(?:her|his|their)\s+eyes|eyes?\s+(?:are\s+)?(?:wide\s+open|wide\s+with\s+(?:terror|shock|panic|fear|surprise)|open\s+wide|flutter\s+open|snap\s+open)|pupils?\s+dilated|regains?\s+consciousness|conscious\s+and\s+alert)\b/i;

  const charById = new Map<string, any>(allChars.map((c) => [String(c.id), c]));
  const activeSleep = new Map<string, { loc: string; ch: number }>();

  for (let i = 0; i <= targetIdx && i < shots.length; i++) {
    const s = shots[i] || {};
    const loc = String(s.location_id || '').trim();
    const ch = Number(s.chapter_index || 0);
    const cont = String(s.continuity_mode || 'new_cut').trim().toLowerCase();
    const kp = String(s.keyframe_prompt_en || '');
    const beatAll = `${s.thai_story_beat || ''} ${s.dialogue_or_narration_th || ''}`.trim();

    const visible: string[] = Array.isArray(s.character_ids) ? s.character_ids.map(String) : [];
    const tagMatches = kp.match(/\[(char_[a-z0-9_]+)\]/gi) || [];
    for (const rawTag of tagMatches) {
      const cid = rawTag.slice(1, -1);
      if (charById.has(cid) && !visible.includes(cid)) visible.push(cid);
    }

    const explicitStates = s.character_states && typeof s.character_states === 'object' ? s.character_states : {};
    const explicitAwake = new Set<string>();
    const explicitAsleep = new Set<string>();
    for (const [cid, stVal] of Object.entries<any>(explicitStates)) {
      if (!stVal || typeof stVal !== 'object') continue;
      const cons = String(stVal.consciousness || '').toLowerCase();
      const eyes = String(stVal.eyes || '').toLowerCase();
      if (cons === 'asleep' || cons === 'unconscious' || eyes === 'closed') {
        explicitAsleep.add(cid);
        activeSleep.set(cid, { loc, ch });
      } else if (cons === 'awake' && eyes === 'open') {
        explicitAwake.add(cid);
        activeSleep.delete(cid);
      }
    }

    for (const [cid, prev] of Array.from(activeSleep.entries())) {
      if (explicitAsleep.has(cid)) continue;
      if (cont === 'new_cut' && ((loc && prev.loc && loc !== prev.loc) || (ch && prev.ch && ch !== prev.ch))) {
        activeSleep.delete(cid);
        continue;
      }
      if (i === targetIdx) {
        // On target shot itself, only clear sleep if explicit wake beat or wake prompt occurs for this character
        const cObj = charById.get(cid);
        const names = [String(cObj?.name || ''), ...(Array.isArray(cObj?.aliases) ? cObj.aliases.map(String) : [])].filter(Boolean);
        if (wakeBeatRe.test(beatAll) && (visible.length <= 1 || names.some((n) => beatAll.includes(n)))) {
          activeSleep.delete(cid);
          continue;
        }
        continue;
      }
      if (wakePromptRe.test(kp) && visible.length <= 1) {
        activeSleep.delete(cid);
        continue;
      }
      const cObj = charById.get(cid);
      const names = [String(cObj?.name || ''), ...(Array.isArray(cObj?.aliases) ? cObj.aliases.map(String) : [])].filter(Boolean);
      if (wakeBeatRe.test(beatAll) && (visible.length <= 1 || names.some((n) => beatAll.includes(n)))) {
        activeSleep.delete(cid);
        continue;
      }
      activeSleep.set(cid, { loc, ch });
    }

    if (i < targetIdx) {
      for (const cid of visible) {
        if (explicitAwake.has(cid) || activeSleep.has(cid)) continue;
        const mTag = kp.match(new RegExp(`\\[${cid}\\]([\\s\\S]{0,360})`, 'i'));
        const clause = mTag ? mTag[1].split(/\[char_[a-z0-9_]+\]/i)[0] : visible.length === 1 ? kp : '';
        if (clause && sleepPromptRe.test(clause) && !wakePromptRe.test(clause)) {
          activeSleep.set(cid, { loc, ch });
        }
      }
      if (sleepBeatRe.test(beatAll) && !wakeBeatRe.test(beatAll) && visible.length > 0) {
        if (visible.length === 1 && !explicitAwake.has(visible[0])) {
          activeSleep.set(visible[0], { loc, ch });
        } else {
          let bestCid = '';
          let bestScore = 0;
          for (const cid of visible) {
            if (explicitAwake.has(cid)) continue;
            let score = 0;
            const mTag = kp.match(new RegExp(`\\[${cid}\\]([\\s\\S]{0,360})`, 'i'));
            const clause = mTag ? mTag[1].split(/\[char_[a-z0-9_]+\]/i)[0] : '';
            if (clause) {
              if (sleepPromptRe.test(clause)) score += 10;
              else if (/\b(?:lies?|lying|asleep|bed|pillow|motionless)\b/i.test(clause)) score += 4;
              if (/\b(?:stands?|standing|kneels?|kneeling|leans?|leaning|grabs?|grabbing)\b/i.test(clause)) score -= 5;
            }
            const cObj = charById.get(cid);
            const names = [String(cObj?.name || ''), ...(Array.isArray(cObj?.aliases) ? cObj.aliases.map(String) : [])].filter(Boolean);
            if (names.some((n) => beatAll.includes(n))) score += 2;
            if (score > bestScore) {
              bestScore = score;
              bestCid = cid;
            }
          }
          if (bestCid) activeSleep.set(bestCid, { loc, ch });
        }
      }
    }
  }

  return Array.from(activeSleep.keys());
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body.project || '').trim();
    const shotId = Number(body.shotId);
    const instruction = String(body.instruction || '').trim();
    const shotDraft = body.shotDraft && typeof body.shotDraft === 'object' ? body.shotDraft : null;
    const rawMode = String(body.mode || '').trim().toLowerCase();
    const validModes = ['from_scratch', 'pose_first', 'patch'] as const;
    type RepromptMode = (typeof validModes)[number];
    const requestedMode: RepromptMode | null = (validModes as readonly string[]).includes(rawMode)
      ? (rawMode as RepromptMode)
      : null;

    const llmUrl = String(body.llmUrl || process.env.LLM_URL || '').trim();
    const llmModel = String(body.llmModel || process.env.LLM_MODEL || 'qwen4-35b-a3b-uncensored').trim();
    const llmApiKey = String(body.llmApiKey || process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();
    const directorPersonaId = String(body.directorPersonaId || '').trim();
    const reqTemp = typeof body.llmTemperature === 'number' ? body.llmTemperature : undefined;
    const reqCinemaStyleId = String(body.cinemaStyleId || '').trim();

    if (!slug || !Number.isFinite(shotId)) {
      return NextResponse.json({ error: 'Invalid project or shotId' }, { status: 400 });
    }
    if (!llmUrl) {
      return NextResponse.json(
        { error: 'กรุณาตั้งค่า AI LLM Endpoint (Qwen4 หรือ OpenRouter) ในแถบเชื่อมต่อก่อนใช้ Re-Prompt ครับ' },
        { status: 400 }
      );
    }

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: `Project "${slug}" not found` }, { status: 404 });
    }

    const projMeta = safeReadJson(path.join(pdir, 'project.json')) || {};
    const bible = safeReadJson(path.join(pdir, 'bible', 'novel_bible.json')) || {};
    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const sb = safeReadJson(sbPath);
    if (!sb || !Array.isArray(sb.shots)) {
      return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
    }

    const shotIdx = sb.shots.findIndex((s: any) => Number(s.shot_id) === shotId);
    if (shotIdx < 0) {
      return NextResponse.json({ error: `Shot #${shotId} not found` }, { status: 404 });
    }

    const baseShot = sb.shots[shotIdx];
    const effectiveShot = {
      ...baseShot,
      ...(shotDraft
        ? {
            title: shotDraft.title ?? baseShot.title,
            thai_story_beat: shotDraft.thai_story_beat ?? baseShot.thai_story_beat,
            character_ids: Array.isArray(shotDraft.character_ids)
              ? shotDraft.character_ids
              : baseShot.character_ids,
            ...(shotDraft.wardrobe !== undefined ? { wardrobe: shotDraft.wardrobe } : {}),
            location_id: shotDraft.location_id ?? baseShot.location_id,
            shot_type: shotDraft.shot_type ?? baseShot.shot_type,
            camera_angle: shotDraft.camera_angle ?? baseShot.camera_angle,
            camera_movement: shotDraft.camera_movement ?? baseShot.camera_movement,
            mood: shotDraft.mood ?? baseShot.mood,
            framing_focus: shotDraft.framing_focus ?? baseShot.framing_focus,
            ...(shotDraft.pose_id !== undefined ? { pose_id: shotDraft.pose_id } : {}),
            ...(shotDraft.pose_ref_mode !== undefined ? { pose_ref_mode: shotDraft.pose_ref_mode } : {}),
            ...(shotDraft.pose_title_th !== undefined ? { pose_title_th: shotDraft.pose_title_th } : {}),
            ...(shotDraft.pose_thumb_url !== undefined ? { pose_thumb_url: shotDraft.pose_thumb_url } : {}),
            ...(shotDraft.pose_image_rel !== undefined ? { pose_image_rel: shotDraft.pose_image_rel } : {}),
            ...(shotDraft.pose_depth_rel !== undefined ? { pose_depth_rel: shotDraft.pose_depth_rel } : {}),
            lighting_lock_en: shotDraft.lighting_lock_en ?? baseShot.lighting_lock_en,
            keyframe_prompt_en: shotDraft.keyframe_prompt_en ?? baseShot.keyframe_prompt_en,
            negative_prompt_en: shotDraft.negative_prompt_en ?? baseShot.negative_prompt_en,
            motion_prompt_en: shotDraft.motion_prompt_en ?? baseShot.motion_prompt_en,
            dialogue_or_narration_th: shotDraft.dialogue_or_narration_th ?? baseShot.dialogue_or_narration_th,
          }
        : {}),
    };

    const allChars: any[] = Array.isArray(bible.characters) ? bible.characters : [];
    const allLocs: any[] = Array.isArray(bible.locations) ? bible.locations : [];
    const sceneOutfits: any[] = Array.isArray(sb.scene_outfits) ? sb.scene_outfits : [];
    const charById = new Map<string, any>(allChars.map((c) => [String(c.id), c]));
    const activeCharIds: string[] = Array.isArray(effectiveShot.character_ids) ? effectiveShot.character_ids : [];
    const carriedSleepingIds = inferCarriedSleepingChars(sb.shots, shotIdx, allChars);
    const carriedSleepingLabels = carriedSleepingIds.map((cid) => {
      const c = charById.get(cid);
      return `[${cid}] (${c?.name || cid}): ASLEEP / UNCONSCIOUS — MUST keep eyes completely closed unless this shot explicitly wakes them`;
    });

    const carriedClothingStates = inferCarriedClothingStates(
      sb.shots,
      shotIdx,
      allChars,
      sceneOutfits,
      effectiveShot
    );
    const activeCharactersPayload = buildActiveCharactersPayload(
      activeCharIds,
      allChars,
      carriedClothingStates,
      inferGenderLabel
    );
    const surroundingShotsContext = buildSurroundingShotsContext(
      sb.shots,
      shotIdx,
      allChars,
      allLocs,
      sceneOutfits,
      effectiveShot,
      carriedClothingStates
    );

    const activeLoc = allLocs.find((l) => String(l.id) === String(effectiveShot.location_id)) || null;

    // Optional persona hint
    let personaText = '';
    if (directorPersonaId) {
      const personasRaw = safeReadJson(getNovelPersonasPath());
      const list = Array.isArray(personasRaw?.personas)
        ? personasRaw.personas
        : Array.isArray(personasRaw)
        ? personasRaw
        : [];
      const found = list.find((p: any) => String(p?.id) === directorPersonaId);
      if (found?.system_persona) {
        personaText = String(found.system_persona).trim();
      }
    }

    // Single Emotion-Driven Cinematography Style (falls back to built-in default if _cinema_styles.json is missing)
    const cinemaRaw = safeReadJson(getNovelCinemaStylesPath());
    const savedCinemaList: any[] = Array.isArray(cinemaRaw?.styles)
      ? cinemaRaw.styles
      : Array.isArray(cinemaRaw)
      ? cinemaRaw
      : [];
    const activeCinemaStyle =
      savedCinemaList.find((s: any) => String(s?.id) === DEFAULT_CINEMA_STYLE_ID) ||
      DEFAULT_CINEMA_STYLES[0];
    const cinemaStyleBlock = activeCinemaStyle
      ? [
          `Cinematography & Directing Style (${activeCinemaStyle.name} — ${activeCinemaStyle.director_ref}):`,
          activeCinemaStyle.shot_grammar_prompt,
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const visualStyle = String(projMeta.visual_style || bible.visual_style || 'realistic');
    const mangaSubStyle = String(projMeta.manga_sub_style || bible.manga_sub_style || 'webtoon_color');
    const intensity = String(projMeta.intensity || 'sfw');
    const styleDir = String(bible.visual_style_prompt || getStyleDirective(visualStyle, mangaSubStyle));
    const defaultEthnicity = inferBibleDefaultEthnicity(bible);
    const isGroup = activeCharIds.length >= 4;
    const isMulti = activeCharIds.length >= 2;
    const targetWordRange = isGroup ? '220-320 words' : isMulti ? '155-220 words' : '105-165 words';

    const effectiveMode: RepromptMode =
      requestedMode || (String(effectiveShot.pose_id || '').trim() ? 'pose_first' : 'patch');
    const shouldSyncStoryBeat =
      body.syncStoryBeat !== undefined ? Boolean(body.syncStoryBeat) : effectiveMode !== 'patch';

    // Load 1-5 default bedroom couple pose guides ONLY for 2-character explicit bedroom scenes
    // when no Pose Library image is overriding the pose in pose_first mode.
    const hasPoseOverride = Boolean(String(effectiveShot.pose_id || '').trim() && effectiveMode !== 'from_scratch');
    const bedroomContextBlob = [
      activeLoc?.name || '',
      activeLoc?.visual_prompt_en || '',
      effectiveShot.location_id || '',
      effectiveShot.title || '',
      effectiveShot.thai_story_beat || '',
      effectiveShot.keyframe_prompt_en || '',
      instruction || '',
    ].join(' ');
    const isPeekingShot =
      /\b(?:frame[\s-]?within[\s-]?frame|peeking|eavesdrop|door\s+(?:crack|gap|slit|ajar))\b|แอบมอง|แอบดู|แอบซ่อน|แอบฟัง|ช่องประตู|แง้มประตู|ประตู[^\n]{0,16}ปิดไม่สนิท/i.test(
        `${effectiveShot.shot_type || ''} ${bedroomContextBlob}`
      );
    const locAndBeatBlob = [
      activeLoc?.name || '',
      activeLoc?.visual_prompt_en || '',
      effectiveShot.location_id || '',
      effectiveShot.title || '',
      effectiveShot.thai_story_beat || '',
      instruction || '',
    ].join(' ');
    const isOutdoorNonBed = isOutdoorNonBedContext(locAndBeatBlob);
    const bedroomCouplePoseGuide =
      (activeCharIds.length === 2 || (activeCharIds.length === 3 && isPeekingShot)) &&
      intensity === 'explicit' &&
      !hasPoseOverride &&
      BEDROOM_COUPLE_INTIMATE_RE.test(bedroomContextBlob)
        ? (isOutdoorNonBed
            ? formatOutdoorCouplePoseGuide(loadOutdoorCouplePoses())
            : formatBedroomCouplePoseGuide(loadBedroomCouplePoses())) +
          (activeCharIds.length === 3 && isPeekingShot
            ? '\n   - PEEKING / VOYEUR SEPARATION: The 3rd character is ONLY a concealed rear-view observer peeking from behind the foreground doorframe/edge (NEVER place the observer inside the room or duplicate them!); the 2 lovers in midground perform ONE clean couple pose from the guide above.'
            : '')
        : '';
    const femaleCount = activeCharactersPayload.filter(
      (c: any) => c.gender === 'female' || c.gender === 'girl'
    ).length;
    const maleCount = activeCharactersPayload.filter(
      (c: any) => c.gender === 'male' || c.gender === 'boy'
    ).length;
    const threesome1W2MPoseGuide =
      activeCharIds.length >= 3 &&
      !(activeCharIds.length === 3 && isPeekingShot) &&
      femaleCount === 1 &&
      maleCount >= 2 &&
      intensity === 'explicit' &&
      !hasPoseOverride &&
      (BEDROOM_COUPLE_INTIMATE_RE.test(bedroomContextBlob) || THREESOME_1W2M_RE.test(bedroomContextBlob))
        ? formatThreesome1W2MPoseGuide(loadThreesome1W2MPoses(), Math.max(0, maleCount - 2))
        : '';
    const kissingPhysicsRule =
      activeCharIds.length >= 2 && KISSING_CONTEXT_RE.test(bedroomContextBlob)
        ? KISSING_PHYSICS_RULE_EN
        : '';
    const vehicleModes = detectVehicleModes(bedroomContextBlob);
    const vehicleSeparationRule =
      vehicleModes.hasCar && vehicleModes.hasMotorcycle ? VEHICLE_MUTUAL_EXCLUSION_NOTE_EN : '';
    const carInteriorRule = vehicleModes.hasCar ? CAR_INTERIOR_RULE_EN : '';
    const motorcyclePillionRule = vehicleModes.hasMotorcycle ? MOTORCYCLE_PILLION_RULE_EN : '';

    const systemPrompt = [
      'You are an elite Film Storyboard Visual Prompt Architect & 3D Camera Continuity Fixer.',
      personaText ? `Director Persona Guidance:\n${personaText}` : '',
      cinemaStyleBlock,
      'Your task is to REWRITE and FIX a single storyboard shot prompt (`keyframe_prompt_en`, plus updated `negative_prompt_en`, `motion_prompt_en`, `shot_type`, `camera_angle`, `framing_focus`, and `character_ids` if needed) so image generation (Qwen-Image 2.1 / MiniMax-H3 / FLUX) renders the exact intended scene accurately with ZERO cloned heads/people, ZERO impossible 3D camera geometry, ZERO outfit bleed, and ZERO anatomy distortion.',
      'CRITICAL RULES:',
      '1. USER CORRECTION HAS HIGHEST PRIORITY: If the user gave a specific fix instruction (in Thai or English), obey it 100% and eliminate the problem they described.',
      '1B. STRICT CAMERA / ANGLE / FRAMING OVERRIDE (PURGE OLD CAMERA — NEVER BLEND OLD & NEW ANGLES): Whenever the user asks to change the camera angle, shot distance, framing, or perspective (e.g. changing to close-up, wide shot, high-angle/bird\'s-eye, low-angle/worm\'s-eye, top-down overhead, over-the-shoulder, side profile, rear view, POV, or macro detail), you MUST COMPLETELY DELETE AND PURGE EVERY phrase describing the old camera angle, old shot distance, old lens/crop, and old camera-facing layout from `keyframe_prompt_en`, `motion_prompt_en`, `shot_type`, `camera_angle`, and `framing_focus`. NEVER append the new angle on top of the old angle or leave conflicting words (such as leaving "wide shot", "full body", "eye-level", or "front view" inside a requested close-up or high-angle shot). Place the newly requested shot type and camera angle at the VERY BEGINNING (opening clause) of `keyframe_prompt_en`, and rebuild the entire spatial composition and visible body crop to match that new camera position 100%.',
      `2. TARGET LENGTH & SINGLE FROZEN MOMENT: Write \`keyframe_prompt_en\` in crisp photographic English (${targetWordRange} for \`full_scene\`, or 65-130 crisp macro/poetic words when \`framing_focus\` is \`face_ecu\`, \`body_detail\`, or \`object_atmosphere\`) with ZERO Thai text. Depict ONE single frozen physical instant (never chain 3-4 sequential actions into one still frame, and NEVER write time-jump endings like "the scene ends with...", "moments later", or "then collapses").`,
      '2B. FRAMING FOCUS & ARTISTIC MACRO/ECU SHOTS (WHEN REQUESTED OR FITTING THE CINEMA STYLE):',
      '   - `framing_focus` MUST be one of: `"full_scene"` | `"face_ecu"` | `"body_detail"` | `"object_atmosphere"`.',
      '   - `"face_ecu"`: Extreme Close-up used SPARINGLY ONLY for intense facial micro-emotion (shock, tears, fear, trembling lips about to touch/kiss) (`shot_type` = `"Extreme Close-up (ECU)"`). Tag the character ONCE with `[char_id]` and describe razor-thin macro depth of field.',
      '   - `"body_detail"`: Macro Body Detail used SPARINGLY ONLY for expressive non-genital details — e.g., a clenched fist in anger, trembling fingers clutching bedsheets, touching a wrist/waist/thigh/skirt hem, or bare feet (`shot_type` = `"Macro Body Detail"`). NEVER use `body_detail` / `Close-up` / `ECU` to zoom clinically into genitals or penetration (unartistic — frame lovemaking artistically in `Medium Shot` or `Medium Wide` instead!). Tag EACH involved character ONCE with `[char_id]`, explicitly state that faces and heads are intentionally cropped out of frame, and identify WHOSE hand and WHOSE body via skin tone, sleeve/cuff/shirt fabric, jewelry, and skirt/dress/pants fabric.',
      '   - `"object_atmosphere"`: Symbolic Insert / Atmospheric Cutaway with NO people in frame (`shot_type` = `"Symbolic Insert"` or `"Silhouette / Shadow"`, and set `character_ids: []` when converting to pure object/atmosphere without any person).',
      '   - For `"Frame-within-Frame"` (REQUIRED for peeking/hiding/spying/eavesdropping behind pillars, walls, doorways, curtains, blinds, or foliage), `"Reflection Shot"`, `"Top-Down Overhead"`, `"Low-Floor / Worm\'s-Eye"`, or `"POV Subjective"`, keep `framing_focus: "full_scene"` (or `"body_detail"` if only hands/feet are visible).',
      '3. STRICT 3D CAMERA LINE-OF-SIGHT & OCCLUSION PHYSICS (CRITICAL):',
      '   - OCCLUDED / REAR-VIEW / OVER-THE-SHOULDER (OTS) STRICT 2-PERSON GEOMETRY (ZERO PHANTOM 3RD SHOULDER!): Over-the-Shoulder is a CAMERA VIEWPOINT looking past ONE OF THE EXISTING `[char_id]` characters\' blurred back-of-head and shoulder — NOT an extra mystery shoulder! In a 2-person OTS shot (`[char_A]` & `[char_B]`), there are EXACTLY 2 PEOPLE TOTAL: (1) Foreground OTS anchor (`[char_A]`): seen STRICTLY from behind at the left or right foreground edge — describe ONLY the blurred back of their head, hair, ear edge, and ONE shoulder/upper-back clothing edge; FORBID ALL face, eyes, tears, mouth, expression, and front-clothing details for `[char_A]`, and NEVER tag `[char_A]` a second time later in the prompt! (2) Sharp focal subject (`[char_B]`): in the midground facing toward `[char_A]` — the ONLY person whose face/expression is visible. NEVER write generic/unowned "from behind a blurred shoulder" while showing both characters\' faces (that spawns a phantom 3rd person!). If the story beat requires seeing BOTH characters\' facial expressions at once (e.g., menacing whisper + terrified teary reaction), DO NOT use `Over-the-Shoulder` — switch `shot_type` to `Medium Close-up` or `Medium Shot` (Two-Shot / Side-Profile Two-Shot) and remove ALL "over-the-shoulder" / "blurred shoulder" wording. Same occlusion lock applies to any rear-view or chest-buried face.',
      '   - PHONES, SCREENS, BOOKS & PHOTO FRAMES (ONE SIDE ONLY): A single camera CANNOT see both the holder\'s face from the front AND the contents of the screen/page/photo they are looking at! Choose ONE: (a) Front reaction shot showing their face + ONLY the plain solid matte dark back casing/backing facing the camera (zero image on the back; NEVER describe what is displayed on screen/photo); OR (b) Over-the-Shoulder (OTS) / POV insert from behind showing the front screen/photo facing the camera naturally (holder\'s face hidden or blurred profile only).',
      '   - MOBILE PHONE CALLS — SPLIT-SCREEN (ฉากคุยโทรศัพท์มือถือ 2 ฝั่ง): ONLY when two characters in `character_ids` are the two remote callers in DIFFERENT locations talking to EACH OTHER on mobile phones (or when the user explicitly asks to split a phone-call scene into 2 sides / แบ่งซีน 2 ด้าน / 2 ฝั่ง), set `shot_type: "Split-Screen"`, keep BOTH `[char_A]` and `[char_B]` in `character_ids`, and structure `keyframe_prompt_en` as: `Vertical split-screen (diptych) divided cleanly down the exact center by ONE crisp thin vertical line into EXACTLY TWO separate side-by-side panels:` -> `LEFT PANEL:` `[char_A]` in their own room/setting holding a smartphone pressed to their ear in candid three-quarter profile facing slightly right toward the center divider, with clear emotion and lighting; `RIGHT PANEL:` `[char_B]` in their own distinct room/setting holding a smartphone pressed to their ear in candid three-quarter profile facing slightly left toward the center divider, with contrasting expression and distinct background lighting. CRITICAL EXCEPTION: If ONE character is on the phone with an off-screen 3rd person while another visible character is physically present in the SAME room watching/listening beside them, DO NOT use `Split-Screen` — stage them together in ONE normal single-frame shot (`Medium Shot` / `Two-Shot` / `Over-the-Shoulder`)! For real Split-Screen shots, NEVER include `split screen`, `split-screen`, or `multi-panel` in `negative_prompt_en` (put `both characters in same room, standing together, 3-panel, 4-panel, triptych, quad split, comic strip, grid, collage, duplicate character, cloned head` instead)!',
      '   - TV / VIDEO GAMES / WATCHING A SCREEN TOGETHER (STRICT ONE-SIDE-ONLY LAW — IDENTICAL TO PHONES!): A single camera CANNOT show both the viewers\' faces AND the TV screen in the same frame! Choose STRICTLY ONE: (a) Front Reaction Shot (SHOW FACES ONLY — ZERO TV IN FRAME): everyone sits on the sofa facing the SAME forward/diagonal off-frame direction, holding game controllers aimed forward, with flickering cool blue-and-cyan off-frame light from in front illuminating their faces. CRITICAL: NEVER write the nouns `television`, `TV`, `TV screen`, or `monitor` anywhere in `keyframe_prompt_en` (not even "light of a television screen", because image models will draw a physical TV on the wall behind them!), and put `tv, television, tv screen, monitor, tv on wall` in `negative_prompt_en`; OR (b) Rear / Over-the-Shoulder Behind Sofa (SHOW TV SCREEN ONLY — ZERO FACES): camera behind the sofa looking past the backs of their heads/shoulders (strictly seen from behind, ZERO face/eye/expression words!) straight toward the glowing TV/gaming screen on the far wall ahead.',
      vehicleSeparationRule,
      carInteriorRule,
      motorcyclePillionRule,
      '4. ONE `[char_id]` PER CHARACTER & STRICT GENDER/OUTFIT ISOLATION:',
      '   - Tag EVERY visible character with their exact `[char_id]` ONCE at introduction (NEVER repeat `[char_id]` twice and NEVER write `<image1>` or `<Picture 1>` yourself). NEVER refer to the same character using an untagged generic noun (`her son`, `the boy`, `the woman`) BEFORE introducing their `[char_id]`, or the model will spawn a duplicate person!',
      '   - Write EACH character in their OWN clearly separated sentence stating: `[char_id]` -> exact age/gender (`man`/`woman`/`boy`/`girl`) -> exact frame placement -> exact clothing / partial-undressing / nudity state -> grounded pose -> ONLY visible facial/head details.',
      '   - Keep male and female clothing descriptions strictly isolated inside their respective character sentences. STRICT CLOTHING CONTINUITY LOCK (OVERRIDES `default_outfit_en`): ALWAYS check each character\'s `wear_state`, `clothing_directive`, and the PREVIOUS & NEXT SHOTS timeline BEFORE describing any pose or clothing! In normal scenes with NO pulling, undressing, redressing, or prior undressed continuity, KEEP clothes neat, intact, and properly worn (`full`) — NEVER invent unmotivated disheveled/slipped-off-shoulder/unbuttoned/exposed-bra clothes! Conversely, if a character is already `nude` (no longer wearing clothes), NEVER put `default_outfit_en` or any clothes back on them. If their clothes were genuinely disheveled, slipped, unbuttoned, opened, lifted/hiked up, pulled down, or torn (`partial`) in earlier shots of the same scene, KEEP that exact exposed/disheveled clothing state (or progress further undressed if appropriate) — NEVER magically repair, re-button, or revert them to a neatly dressed `default_outfit_en`! NEVER copy ALL-CAPS directive labels (like `PARTIALLY UNDRESSED / DISHEVELED`) literally into `keyframe_prompt_en`. If they changed into a scene-specific outfit (`active_outfit_en`), keep that scene outfit instead of `default_outfit_en`. Pose reference images are clothing-neutral body templates — NEVER copy clothes from a pose mannequin/reference and NEVER revert characters to `default_outfit_en` just because you are imitating a pose.',
      '   - PARTIAL UNDRESSING / DISHEVELED ≠ TORN FABRIC (CRITICAL): Thai words `หลุดลุ่ย`, `หลุดบางส่วน`, `หล่นจากไหล่`, `สายเสื้อหลุด`, `เอียง`, `ยับ`, `ปลดกระดุม`, `ร่นขึ้น/ลง` mean **INTACT, UNRIPPED fabric** worn askew, slipped off one shoulder, rumpled, unbuttoned, hanging loosely, pulled aside, hiked up, or lowered — NEVER translate them as `torn`, `ripped`, `shredded`, or `damaged`! Use `torn`/`ripped` ONLY when the Thai text or user instruction explicitly says `ฉีก`, `ขาด`, `ขาดวิ่น`, or `ฉีกขาด`. Describe the exact clothing state in `keyframe_prompt_en` AND reflect it accurately in `wardrobe` (`"default"`, `"default:partial"`, `"outfit_id:full"`, `"outfit_id:partial"`, or `"nude"`). Lower garments only rest at waist/hips/thighs/knees/ankles/floor (never on elbows/arms); use `flip-flop sandals` instead of `thong sandals`. Put `torn clothes, ripped fabric, shredded dress, holes in clothing` in `negative_prompt_en` when clothes are only disheveled/slipped.',
      '   - GARMENT DISPLACEMENT PHYSICS, UNDERWEAR LAYERING & 3-ZONE OWNERLESS DISCARDED-CLOTHING PROPS (CRITICAL — REUSE `default:partial` / `outfit_id:partial`, NO DUPLICATE OUTFITS): Whenever outer clothing is pulled up, hiked up, pulled down, unbuttoned, or removed, ALWAYS state (a) original outer garment color & fabric matching the locked outfit, (b) intact anchor point (collar/sleeves on shoulders, waistband on waist/hips), (c) bunched/gathered/pooled fabric folds at ONE exact height (`mid-torso`, `just below the chest`, `above collarbone`, `waist/hips`, `mid-thigh`, `above knees`, `around ankles`, or `pooled on the floor` — legs remain inside leg openings unless stepped out), (d) 3-ZONE OWNERLESS DISCARDED-CLOTHING PROP RULE FOR REALISM (ZERO RE-CLOTHING BLEED & ZERO DUPLICATE GARMENTS!): garments merely hiked up, lifted, or undone (e.g., skirt hiked around waist or shirt still worn) STAY ON THE BODY ONLY — NEVER draw a duplicate copy on the floor! ONLY 100% REMOVED clothes/underwear may appear as realistic discarded props — and ONLY in `Wide`, `Medium Wide`, `Medium Shot`, or `Top-Down Overhead` (OMIT completely in `Close-up`, `MCU`, or `ECU`!). NEVER mention removed garments inside any `[char_id]` sentence and NEVER use possessive `his`/`her`/`[char_id]\'s` (causes image models to put the clothes back ON the character!). Place removed clothes ONLY in the FINAL background sentence as ownerless props separate from the couple, matching the real location (bedroom/house: crumpled pile of discarded garments and plain underwear on the floor beside the bed or draped over a wooden chair; bathroom/fitting room: hanging on a door hook or resting on the bench/counter; car backseat: tossed on the car floorboard or front seat; forest/alley: crumpled on the grass/ground beside the wall), and (e) the realistic inner layer! Normally humans wear **plain everyday underwear underneath outer clothing** — **women: 2 pieces (bra + panties); men: 1 piece only (briefs/boxers, NO bra/assumed undershirt)** — **UNLESS** the Thai text/beat explicitly states no underwear (`ไม่ใส่ชุดชั้นใน`, `โนบรา`, `ไม่ใส่ยกทรง`, `ไม่ใส่กางเกงใน`, `braless`, `no panties`, `commando`): hide underwear when fully clothed; lifting/unbuttoning a **woman\'s** top reveals her **bra** first (bare breasts ONLY if braless or bra also moved/removed), while lifting/unbuttoning a **man\'s** shirt reveals his **bare chest** directly (unless an undershirt is explicitly mentioned); hiking up a skirt or lowering pants/shorts reveals **panties** (women) or **briefs/boxers** (men) first (bare groin ONLY if no underwear, underwear is also moved/removed, OR it is an active sex/penetration/oral/genital-display scene — in active sex/oral scenes, ALWAYS remove the man\'s pants AND briefs/boxers and clear/remove the woman\'s panties so the lower body/groin is completely bare and unobstructed; keeping a shirt on is fine if semi-clothed, or fully `nude` if undressed!). Keep underwear plain/modest (not flashy lace unless described) and consistent across consecutive shots.',
      '   - HAND-UNDER-CLOTHING OCCLUSION & FABRIC TENTING (`ล้วงมือใต้เสื้อ`, `สอดมือเข้าในเสื้อ/กระโปรง/กางเกง`, `มุดใต้ขอบเอว` — CRITICAL WHEN CLOTHES STAY ON): NEVER describe hidden fingers directly on bare skin, and NEVER contradict states by mixing `inside collar` + `unbuttoned` + `pulled aside` + `squeezing through fabric` in the same prompt (image models render floating/clipped hands or strip the shirt off!). Describe ONLY visible surface geometry: (a) keep the outer garment worn **intact & opaque** (`full`, or `partial` only if already disheveled), (b) state ONE concrete entry edge (`bottom hem at waist`, `side hem`, `loose neckline/collar`, or `waistband`) with the visible forearm/wrist angled inward and disappearing cleanly behind the slightly lifted fabric edge casting a narrow shadowed gap over the wrist, (c) explicitly write that the **hand and fingers are completely hidden underneath the opaque fabric** (no bare fingers visible outside the shirt/skirt/shorts), and (d) describe **a distinct raised hand-shaped bulge / fabric tenting pushing outward from beneath the cloth with taut radiating tension creases** at the exact target area (chest/waist/hip/inner thigh). Keep the arm pressed naturally close to the body from below/the side. Put `hand clipping through clothes, fingers floating on top of fabric, extra hand, open unbuttoned shirt, torn fabric` in `negative_prompt_en`.',
      '   - NON-BLOOD SKIN MARKS (`รอยแดง`, `จ้ำแดง`, `รอยนิ้วมือ`, `รอยมือจับ`, `รอยบีบ`, `รอยแดงคล้ำ`, `รอยดูด`, `คิสมาร์ค`, `kiss mark`, `hickey`): Unless the scene explicitly describes blood or an open wound (`เลือด`/`บาดแผล`), NEVER write `dark red`, `crimson`, `blood-red`, `scarlet`, `red stains`, or `smears` (image models render those as wet blood smears!). Instead write **faint, soft pinkish-red, rose-tinted, or muted plum-violet subsurface flush impressions / subtle hickey (love bite) marks beneath smooth, clean, dry, intact skin**. Always use purely positive phrasing in `keyframe_prompt_en` and put `blood, bleeding, bloody smears, open wound, cuts, scratches, gore, red paint, lipstick smear` in `negative_prompt_en`.',
      '5. SPATIAL BLOCKING, STANCE, LIMBS & PROPORTIONS:',
      '   - State exact frame placement & depth for every character (far left, center-left, center-right, far right, foreground, midground, background — note: NEVER put spacing gaps between actively intimate partners!).',
      isGroup
        ? '   - GROUP SCENE (4+ CHARACTERS) — SPATIAL LAYERS ORDER: Use wider framing (Wide Shot / Medium Wide / Ensemble) and organize `keyframe_prompt_en` strictly by depth layers: `[Camera & Composition] -> [Foreground Left/Right] -> [Midground Left/Center/Right] -> [Background & Extras] -> [Lighting & Atmosphere]`. Lay out every character cleanly left-to-right and foreground-to-background so no faces merge or overlap. Place `ref_locked` main characters in clearer focus and `text_only_extra` supporting characters naturally in their scene positions.'
        : '',
      '   - SEATED AT TABLES / DESKS / COUNTERS (LOWER-BODY OCCLUSION): Whenever a character sits behind a solid table, desk, or counter, NEVER describe their shoes, heels, pumps, sneakers, socks, or lower legs — describing hidden footwear forces the image model to clip/embed the character through the table or pull their legs out sideways.',
      '   - ZERO OFF-FRAME OR DETACHED FLOATING HANDS: NEVER write "unseen hands from off-frame" or "off-frame arms gripping" in a Medium or Wide shot! Anyone touching, gripping, or resting a hand on another character MUST be placed within tight arm\'s reach (step close together — zero wide gap!) AND you MUST explicitly trace the FULL connected arm from their shoulder -> extended upper arm -> reaching forearm -> hand gripping the target (never leave their arms idle at their sides while writing "his hand rests on her arm", or the image model spawns a detached floating hand!).',
      '   - SLEEPING / UNCONSCIOUS EYE-STATE LOCK & HAIRSTYLE CONTINUITY: If the story beat says a character is asleep, unconscious, or has eyes closed (หลับ/สลบ/หลับตา), ALWAYS explicitly write "eyes completely closed" so open-eyed reference portraits never open their eyes! Keep each character\'s exact hairstyle & hair color identical to their reference/previous shot (avoid writing "reddish-brown eyes" which bleeds red dye onto black hair). For crowd scenes, space background bodies cleanly apart in soft focus so limbs never tangle.',
      '   - Explicitly state accurate relative heights and natural proportions matching perspective depth.',
      '5B. STRUCTURED POSE, WEIGHT & CONTACT BLOCKING (1 / 2 / 3 CHARACTERS — ZERO VAGUE POSES):',
      '   - NEVER use vague pose labels alone (`standing together`, `posing naturally`, `hugging closely`, `embracing`, `interacting`). For every visible character, explicitly anchor: (a) WEIGHT & SUPPORT (`both feet planted on floor`, `weight shifted onto left hip`, `elbow braced on mattress`, `back resting against wall/headboard`, `knees bent on edge of bed`), and (b) TORSO & SPINE ANGLE (`upright`, `leaning slightly forward`, `arched back`, `twisted 3/4 toward partner`). Describe gestures and hands naturally and freely without micromanaging left/right hand placement.',
      '   - 2-CHARACTER SCENES: Explicitly state (a) layer order / overlap (who is closer to the camera or overlapping whom), and (b) distance (`pressed chest-to-chest`, `arm\'s length apart`, `hips aligned`).',
      '   - 3-CHARACTER SCENES: Arrange characters in a clean triangular or staggered depth layout (`foreground left` / `midground center` / `background right`, or `left` / `center` / `right` with distinct depth planes). Specify which two characters share active contact and keep the third character cleanly separated with unmistakable limb ownership so arms/legs never merge across bodies. Set `needs_pose_ref: true` + short English `pose_hint_en` if this shot involves tricky physical contact/posture.',
      '5C. NATURAL LYING, SITTING & SLEEPING GRAVITY PHYSICS (กฎการนอนกลางเตียง/นั่งบนโซฟา-เก้าอี้ และคนหลับ/หมดสติ — ZERO LIFTED NECK, ZERO SLUMPING BESIDE BED, ZERO ARMS SINKING INTO MATTRESS!): (a) SLEEPING / UNCONSCIOUS (หลับ/สลบ/หมดสติ): upright portrait references bleed lifted, strained necks into lying shots! Always write `eyes completely closed and eyelids shut` AND explicitly anchor full dead-weight gravity: back or side of head resting heavily and flat ON TOP OF the firm pillows near the headboard / mattress (or slumped heavily sideways/back against chair backrest/armrest/shoulder if seated), hair splayed flat across the pillow/sheet, completely limp relaxed neck muscles (zero lifted head, zero tense/straining neck tendons), shoulders flat ON TOP OF the mattress, slack relaxed facial expression, and BOTH limp arms/hands clearly visible resting ON TOP OF the bedsheet/mattress. Put `lifting head, head raised off pillow, head hovering off mattress, straining neck, tense neck muscles, floating head` in `negative_prompt_en`; (b) LYING ON BED / SOFA / FLOOR (นอนกลางเตียง — ZERO ARMS SINKING INTO BED!): ALWAYS place a character lying on a bed **centered horizontally ON TOP OF the firm solid surface of the mattress**, with their **head resting flat ON TOP OF the pillows near the headboard**, full torso, hips, and legs clearly visible ABOVE the bedsheet along the length of the bed with crisp contact shadows underneath, AND **MANDATORY VISIBLE ARMS & HANDS: ALWAYS explicitly specify where BOTH arms and hands rest cleanly ON TOP OF the bedsheet/mattress/chest/stomach** (e.g., `both arms resting clearly ON TOP OF the rumpled bedsheet beside her torso with fingers loosely clutching the sheet`, or `one hand resting on her chest/stomach and the other ON TOP OF the pillow/mattress` — NEVER omit arms/hands on a bed/sofa, or the image model sinks and hides the arms inside the mattress!). Use an elevated **3/4 High-Angle (30-45° looking down onto the mattress)**, **Bed-Level Side Profile**, or **Top-Down Overhead** camera angle (NEVER write "sinking into the mattress"). Put `arms sinking into mattress, hidden arms, leaning against side of bed, slumped beside bed, sliding off bed, empty pillows behind head, body off the mattress` in `negative_prompt_en`; (c) SITTING ON CHAIR / SOFA / BED EDGE (นั่งบนเก้าอี้/โซฟา/ขอบเตียง): hips and thighs rest squarely ON TOP OF the firm seat cushion/mattress edge (zero hovering, zero sinking), state natural spine support, grounded bent knees/feet on the floor or curled on the cushion (omit hidden lower legs/shoes behind a solid table), AND ALWAYS explicitly state where BOTH arms and hands rest cleanly ON TOP OF armrests, lap, thighs, or table.',
      '6. NATURAL ANATOMY — ZERO BUST, CURVE, OR GENITAL SIZE AMPLIFICATION (LOCK PROPORTIONS TO REFERENCE!): NEVER use exaggerated size-hype words for ANY body part — FORBID `voluptuous`, `voluminous`, `large breasts`, `large rounded breasts`, `large bust`, `prominent breasts`, `huge`, `massive`, `busty`, `oversized`, `long thick penis`, `thick sturdy shaft`, `huge cock`, `massive member`, `girthy`, `giant` (image models at CFG=1.0 multiply body proportions 1.5-2x beyond the character reference!). Also NEVER translate Thai `ผิวขาว` literally as `white skin` or `pale white skin` (which renders chalky mannequin-white skin under night lighting); ALWAYS write `natural warm fair skin tone` matching the character reference. For climax/ejaculation beats, NEVER write `large amount`, `sprays out`, or `splashing onto the sheets` (renders unrealistic milk splashes!); describe ONLY `a small, realistic trail of viscous, semi-translucent milky-white fluid gently trickling on skin`. Describe strictly natural, realistic human proportions matching the character reference (`natural breasts`, `natural erect penis`, `natural proportions`).',
      '6B. NO LITERAL METAPHORS / SIMILES — TRANSLATE TO REAL HUMAN BODY LANGUAGE (ห้ามแปลคำเปรียบเปรยตรงตัว!): NEVER write poetic similes literally in `keyframe_prompt_en` (FORBID `like melting wax`, `fluid like wax`, `turned to stone`, `burning like fire`, `electric sparks`, `like a puppet`, `shattered glass` — image models literally turn human skin/clothes into glossy melted wax, stone, or flames!). ALWAYS translate metaphorical Thai sensations (e.g., `ร่างกายละลายเหมือนขี้ผึ้งที่ถูกไฟลน`, `อ่อนระทวย`, `ร้อนรุ่มราวกับไฟ`, `ตัวแข็งเป็นหิน`) into concrete, realistic human body language and facial micro-expressions: e.g., softly flushed cheeks, gently biting lower lip or parted lips, half-lidded glazed/dreamy eyes, head tilted slightly back, relaxed slumped shoulders, subtle perspiration on neck/collarbone, or one hand softly resting/caressing her own chest/collarbone/neck.',
      '7. STRICT 100% CANDID CINEMA & NATURAL 3D INTERACTION / ANATOMICAL NECK-TURN RANGE (ZERO CAMERA STARING — NEVER CHEAT FACES OUTWARD — ZERO REVERSED SEATS OR 180° NECK TWISTS): NEVER write "facing camera", "looking at camera", "eye contact with viewer", or posed portraits. For EVERY awake visible character, explicitly specify BOTH a natural head orientation (three-quarter profile, side profile, three-quarter rear view — tilt the head/chin clearly downward whenever the story describes staring at someone\'s chest/bust/body or looking down at an object below!) AND a concrete physical gaze target inside the scene (e.g., eyes angled sharply DOWN at [char_id]\'s chest/neckline with lowered eyelids, looking across the room toward the doorway/window, gazing off-frame left) — omitting gaze direction causes portrait-ref eye contact to bleed into the render! When the scene describes staring down at a character\'s chest/bust/body, NEVER force horizontal eye-to-eye contact (explicitly write `head and chin tilted downward, eyelids lowered, eyes angled sharply down at her chest, NOT looking at her face` and add `eye-to-eye contact, mutual eye contact` to `negative_prompt_en`). During face-to-face conversation, embrace, struggle, or intimate/sex acts, orient partners naturally TOWARD EACH OTHER in authentic 3D physical space (true side-profile two-shot, 3/4 diagonal, over-the-shoulder, or rear view) so torsos, hips, and limbs align naturally — NEVER twist both partners\' faces/chests outward toward the camera just to show both faces. HOWEVER, when characters are seated or walking in the SAME direction (inside a car/van, side-by-side on a sofa/bench, walking side-by-side, or front-and-rear seats), NEVER force "opposite each other" or reverse their seats! Keep BOTH torsos facing the SAME forward direction and use natural human neck/shoulder range: a 30–60° sideways glance for side-by-side partners, or a natural slight shoulder-twist + max 90–110° head-turn glancing back ("เอี้ยวตัว") for front-to-rear (NEVER impossible 180° owl-neck twists!).',
      '7B. TIGHT BODY-TO-BODY PROXIMITY IN FOREPLAY, NO FORCED EYE-CONTACT & FLUSH PELVIS CONTACT IN SEXUAL POSITIONS (ZERO AWKWARD GAP!): **CANCEL EYE-CONTACT RULE IN SEX / ORAL / KISSING SCENES (ยกเลิกกฎสบตาในฉากร่วมรัก!)**: In ANY active sex, oral, foreplay, or kissing scene, NEVER force lovers to make eye contact or gaze into each other\'s eyes (forcing mutual eye contact breaks pose geometry and causes image models to pull bodies apart!). Instead, let the woman close her eyes in pleasure (`eyes gently/tightly closed`), show half-lidded glazed eyes, bite her lower lip, tilt her head slightly back, or face forward/sideways naturally in doggy/standing-rear/kneeling poses, while the man stays hidden from behind in missionary/front poses or naturally looking down/closed-eyed in rear poses. (0) Foreplay / Caressing / Groping / Embracing (`เล้าโลม`, `ลูบไล้`, `โอบเอว`, `บีบ`, `ขยำ`, `คลำ`, `ซุกไซ้`, `กอดจูบ`): ALWAYS press partners\' bodies tightly close together (chest-to-chest, chest-to-back, or hip-to-hip with ZERO awkward standing gap between torsos!) so arms bend naturally at the elbows and hands reach waist/hips/chest/thighs/neck effortlessly without stretched or distorted limbs (add `wide gap between bodies, standing far apart, stiffly stretched arms` to `negative_prompt_en`). During active intercourse/penetration, NEVER leave an air gap between partners! Explicitly state: (a) Between-the-legs / front-facing (missionary, reclining, table-edge): the man\'s hips and waist are positioned deeply between her parted thighs with his pelvis pressed FLUSH directly against her groin/vulva (zero gap); (b) From-behind / rear-entry (doggy-style, bent over bed/table/sofa, standing behind): the man\'s waist, lower abdomen, and pelvis are pressed FLUSH and tightly sealed directly against her buttocks and rear groin (zero gap), hands gripping her hips tightly along the same 3D axis; (c) Riding / on-top: her pelvis sits FLUSH directly down onto his pelvis/groin with zero gap. **ACTIVE SEX / ORAL BARE-LOWER-BODY OVERRIDE (OVERRIDES UNDERWEAR-FIRST RULE!)**: During ANY active intercourse, penetration, oral sex, or explicit genital-display scene, ALWAYS render the participating man with his pants AND underwear (briefs/boxers) COMPLETELY REMOVED (bare hips/groin — keeping a shirt on is fine if semi-clothed, or fully `nude` if undressed) and the participating woman\'s panties removed/off so genital/pelvis contact is 100% unobstructed and natural — NEVER keep pants or briefs/boxers covering the groin during active sex/oral! Add `wearing pants during sex, wearing briefs, wearing boxers, underwear blocking groin` to `negative_prompt_en`. **ACTIVE INTIMATE HAND-CONTACT, LEG GEOMETRY & ZERO-FLOATING-ORAL LAW (ALL LOCATIONS!)**: (1) HANDS: In EVERY active sex, foreplay, or oral shot, ALWAYS explicitly specify natural active hand contact for BOTH characters (man\'s hands gripping her waist/hips/buttocks or cupping her breasts, or resting in her hair / holding her head during oral; woman\'s hands gripping his shoulders/back/thighs/anchored base or braced on bed/railing — NEVER idle or hidden behind backs!). (2) LEGS, KNEES, ONE-FACE-ONLY & ZERO BED-SINKING: NEVER describe intercourse/genitals without explicitly stating BOTH characters\' leg/knee/thigh positions! Missionary: her knees bent and raised upward with thighs spread wide apart, him between her parted thighs (NEVER straight horizontal closed legs!) — AND OBEY PALM-TO-PALM ONE-FACE-ONLY LAW: show ONLY the woman\'s face in focus while the man on top is STRICTLY SEEN FROM BEHIND / rear 3/4 angle (back of head, hair, neck, shoulders, upper back only — ZERO face/eye/expression words for the man so the model NEVER twists him sideways to cram both faces in!). Doggy on bed: her knees, shins, and hands resting cleanly ON TOP OF the flat bedsheet with hips elevated ABOVE the mattress (NEVER write "stretched horizontally" in doggy style!). Cowgirl: her knees planted ON TOP OF the mattress straddling his hips. Use `Medium Shot` at Elevated 3/4 High-Angle or Bed-Level Side Profile for on-bed sex (NEVER `Low-angle`, NEVER `Extreme Close-up` in `full_scene`, and NEVER put the bed "in the background"!). (3) ARTISTIC FRAMING & ZERO CLINICAL GENITAL ZOOMS: NEVER use `Close-up`, `Extreme Close-up (ECU)`, or `Macro Body Detail` to zoom clinically onto genitals or penetration (unartistic and causes floating/distorted anatomy!). NEVER frame a disembodied "close-up of her face and his penis", NEVER frame a standing man stroking his penis in a chest-up "Close-up", and NEVER write "holding/lifting his penis into her mouth" — ALWAYS frame lovemaking, oral, and solo-arousal beats artistically in `Medium Shot` or `Medium Wide` (`full_scene`) showing full sensual posture, bare hips/pelvis/thighs properly anchored, dramatic lighting, and room atmosphere (or cut to a tasteful Close-up of her emotional face or hands clutching the bedsheets)!',
      bedroomCouplePoseGuide,
      threesome1W2MPoseGuide,
      kissingPhysicsRule,
      '7C. REAR-VIEW / WATCHING-SCREEN SCENES & 3D GAZE: Whenever a character is strictly seen from behind or watching a computer monitor / TV / window away from the camera, write "strictly seen from behind, back of head, hair, neck, and shoulders only, face completely hidden away from camera" and FORBID all eye, mouth, gaze, or facial-expression words for that character (portrait refs otherwise twist their head back toward the lens). When a visible profile character looks at an object (monitor, phone, door, person), specify BOTH horizontal turn (left/right) AND vertical pitch (head tilted slightly downward/upward) matching the target\'s exact 3D position in the frame.',
      '7D. PEEKING / HIDING / CONCEALED OBSERVATION (CRITICAL — NEVER WRITE ONLY "partially hidden behind"!): Image models CANNOT parse abstract "standing partially hidden behind a pillar" when the character is introduced first — they render the character unobstructed IN FRONT of the pillar! For ANY peeking/hiding/spying/eavesdropping scene behind a pillar, wall corner, doorway, curtain, blinds, or foliage, order `keyframe_prompt_en` strictly from CLOSEST TO LENS -> FARTHEST using one of these 3 cinema patterns:\n' +
      '   - Pattern A (Front-Edge Concealed Peek — เห็นหน้าคนแอบดู): set `shot_type: "Frame-within-Frame"`. START `keyframe_prompt_en` with the **FOREGROUND BLOCKER** (e.g. "FOREGROUND LEFT, closest to the lens filling the left 40-50% of the frame: a wide dark out-of-focus concrete pillar / doorframe / wall edge physically blocking the left side"). Then tuck `[char_id]` deeper in MIDGROUND behind that vertical edge, explicitly stating which shoulder, half of torso, and side of face are **completely cut off and hidden behind the obstacle**, so ONLY one eye / half their face leans cautiously past the edge peering toward the off-frame target. FORBID describing occluded hands/arms (`hands clenched at his sides`) or a full unobstructed body!\n' +
      '   - Pattern B (Rear / OTS Spying Peek — มองข้ามหลังคนแอบไปหาเป้าหมาย): set `shot_type: "Over-the-Shoulder"` or `"Frame-within-Frame"`. Crop the foreground observer tightly from the NECK UP and keep them HEAVILY OUT-OF-FOCUS in foreground bokeh (blurred back of head, hair, ear edge, and clothed shirt collar only — NEVER show a sharp torso or bare back/shoulders; face completely hidden — zero eye/expression words!). Midground/background past the edge clearly reveals the target being watched in sharp focus. (Tip: for even cleaner framing, you may also use Pattern A front-edge half-face close-up for the observer peeking past a pillar, and show the target in a separate reverse shot.)\n' +
      '   - Pattern C (Gap / Slit / Curtain Aperture Peek — แอบมองลอดช่อง/มู่ลี่/ผ้าม่าน/พุ่มไม้): set `shot_type: "Frame-within-Frame"`. Close dark blurred edges on BOTH sides (cracked door gap, vertical blinds, parted curtains, foliage) tightly frame a narrow aperture around the peeking eye/face or target.',
      '7E. GOSSIP / WHISPERING / RUMOR / SOCIAL SCRUTINY SCENES (ชาวบ้านซุบซิบ / นินทา / กระซิบกระซาบ / สายตาเหยียดหยาม — CRITICAL): NEVER line villagers up in a neat straight row along the road (bus-stop look), NEVER give unnamed gossipers sharp portrait faces, NEVER invent fake tags like `[villager_1]` / `[villager_2]` / `[extra_1]` (ONLY valid bible `char_id` values may use brackets), and NEVER write abstract telling like "atmosphere filled with public scrutiny". Stage anonymous extras as an organic, asymmetric soft-focus huddle or silhouette using ONE of these 3 cinema patterns:\n' +
      '   - Pattern A (Foreground-Blur Gossip -> Sharp Protagonist Reaction — best when protagonist overhears whispers): Keep `shot_type: "Medium Shot"` or `"Medium Close-up"` with shallow depth of field. Closest to lens (filling 30-40% of left or right edge), place a heavily out-of-focus shadowed huddle of 2-3 anonymous villagers leaning heads close together (one raised hand cupped loosely beside a cheek/mouth optional, NO clear identifiable faces). Deeper in midground/background in crisp focus, place `[char_id]` pausing or walking past looking uneasy, suspicious, hurt, or downcast.\n' +
      '   - Pattern B (OTS Blurred Protagonist -> Soft-Focus Gossip Cluster — best when protagonist notices or feels scrutinized): Set `shot_type: "Over-the-Shoulder"`. Foreground edge holds the heavily blurred back of head, hair, and shoulder of `[char_id]` (face completely hidden — zero eye/expression words!). Across the alley/street in midground sits an asymmetric organic cluster of 2-4 locals softly out of focus or backlit by dim practical lanterns/moonlight, leaning heads inward with subtle sidelong glances.\n' +
      '   - Pattern C (Anonymous Silhouette / Shadow Huddle — `Silhouette / Shadow` cutaway): Warm lantern or doorway backlight casting 2-3 indistinct heads-together figures in deep shadow and shallow bokeh — zero clear faces, pure rumor tension.',
      defaultEthnicity
        ? `7F. BACKGROUND PEOPLE & UNNAMED EXTRAS ETHNICITY LOCK (CRITICAL): This story is set in a ${defaultEthnicity} context. Whenever ANY unnamed background people, bystanders, crowds, villagers, waiters, drivers, customers, office workers, students, or supporting extras appear in \`keyframe_prompt_en\`, ALWAYS explicitly describe them as local ${defaultEthnicity} people with natural dark hair (e.g., \`local ${defaultEthnicity} villagers\`, \`${defaultEthnicity} café patrons\`, \`a ${defaultEthnicity} taxi driver\`, \`everyday ${defaultEthnicity} bystanders with natural dark hair\`) — NEVER leave extras as generic unspecified \`people/crowd/bystanders/man/woman\` (which causes image models to render Western/European or random foreign faces!). Only use another ethnicity if the story beat or user instruction explicitly specifies a foreigner/tourist/different nationality.`
        : '',
      `8. Visual Style: ${styleDir}`,
      `9. Content Tone: ${getIntensityDirective(intensity)}`,
      'Return ONLY valid JSON (no markdown fences, no commentary) matching:',
      '{',
      '  "keyframe_prompt_en": "Rewritten detailed English still-frame prompt",',
      '  "negative_prompt_en": "Tailored English negative prompt preventing the fixed issue + bad proportions + outfit swap",',
      '  "motion_prompt_en": "Updated Phase 3 English motion choreography matching the new keyframe",',
      '  "shot_type": "Wide Establishing | Medium Shot | Medium Close-up | Close-up | Extreme Close-up (ECU) | Macro Body Detail | Symbolic Insert | Over-the-Shoulder | Frame-within-Frame | Split-Screen | Reflection Shot | Silhouette / Shadow | Top-Down Overhead | Low-Floor / Worm\'s-Eye | POV Subjective",',
      '  "camera_angle": "e.g. Eye-level | Low-angle | High-angle | Top-down overhead | Worm\'s-eye | Dutch angle | Three-quarter side angle",',
      '  "framing_focus": "full_scene | face_ecu | body_detail | object_atmosphere",',
      '  "character_ids": ["optional_updated_char_ids_e.g._empty_for_object_atmosphere"],',
      '  "character_states": {"char_id": {"consciousness": "awake | asleep | unconscious", "eyes": "open | closed", "posture": "standing | sitting | lying"}},',
      '  "needs_pose_ref": false,',
      '  "pose_hint_en": "",',
      '  "wardrobe": {"char_id": "outfit_id:full | outfit_id:partial | nude (MUST match the exact clothing/torn/opened/nude state written in keyframe_prompt_en)"},',
      '  "thai_story_beat": "บทบรรยายฉากภาษาไทยสั้นๆ 1-2 ประโยคที่ตรงกับภาพ/ท่าโพสใหม่และคงบริบทเรื่องและสภาพเสื้อผ้าต่อเนื่องจากฉากก่อนหน้า",',
      '  "summary_th": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าแก้ Prompt ตรงไหนบ้าง (รวมถึงการคงสภาพชุด/ความต่อเนื่อง)"',
      '}',
    ]
      .filter(Boolean)
      .join('\n');

    const isCameraChangeRequest =
      Boolean(instruction) &&
      /(?:มุมมอง|มุมกล้อง|เปลี่ยนมุม|มุมสูง|มุมต่ำ|มุมนก|มุมมด|มุมเสย|มุมกด|มุมข้าง|ด้านข้าง|ด้านหลัง|ด้านหน้า|ข้ามไหล่|โคลสอัพ|โคลสอัป|ซูม|ระยะใกล้|ระยะกลาง|ระยะไกล|มุมกว้าง|ครึ่งตัว|เต็มตัว|บนลงล่าง|ล่างขึ้นบน|ระดับสายตา|แบ่งซีน|แบ่งครึ่ง|แบ่ง\s*2\s*(?:ด้าน|ฝั่ง)|แบ่งสอง(?:ด้าน|ฝั่ง)|close[\s-]?up|ecu|wide|medium|full[\s-]?body|angle|overhead|top[\s-]?down|low[\s-]?angle|high[\s-]?angle|bird|worm|pov|ots|over[\s-]?the[\s-]?shoulder|profile|rear\s+view|from\s+behind|from\s+above|from\s+below|camera|framing|perspective|dutch|macro|zoom|split[\s-]?screen|diptych)/i.test(
        instruction
      );

    // Optionally load the selected Pose Reference image from Pose Library FIRST (always prefer standard pose image over depth map for Vision LLM accuracy)
    let poseDataUrl: string | null = null;
    const poseIdForVision = String(effectiveShot.pose_id || '').trim();
    const poseModeForVision = String(effectiveShot.pose_ref_mode || 'image').trim().toLowerCase();
    if (poseIdForVision && effectiveMode !== 'from_scratch') {
      try {
        const poseLibDir =
          process.env.POSE_LIBRARY_DIR ||
          'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\data\\pose_library';
        const relImg = String(effectiveShot.pose_image_rel || `img/${poseIdForVision}.png`).replace(/\\/g, '/');
        const relDepth = String(effectiveShot.pose_depth_rel || `img/depth/${poseIdForVision}.png`).replace(/\\/g, '/');
        const primary = path.resolve(poseLibDir, relImg);
        const fallback = path.resolve(poseLibDir, relDepth);
        const resolvedPose = fs.existsSync(primary) ? primary : fs.existsSync(fallback) ? fallback : '';
        if (resolvedPose && resolvedPose.startsWith(path.resolve(poseLibDir) + path.sep)) {
          const st = fs.statSync(resolvedPose);
          if (st.isFile() && st.size > 1000 && st.size <= 8 * 1024 * 1024) {
            const ext = path.extname(resolvedPose).toLowerCase();
            const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
            const b64 = fs.readFileSync(resolvedPose).toString('base64');
            poseDataUrl = `data:${mime};base64,${b64}`;
          }
        }
      } catch {
        poseDataUrl = null;
      }
    }

    // Load previously rendered panel image ONLY in 'patch' mode when no Pose Reference is active
    let panelDataUrl: string | null = null;
    if (effectiveMode === 'patch' && !poseDataUrl) {
      try {
        const panelRel =
          String(effectiveShot.panel_image_rel || '').trim() ||
          `storyboard/panels/shot_${String(shotId).padStart(3, '0')}.png`;
        const resolvedPanel = path.resolve(pdir, panelRel);
        if (resolvedPanel.startsWith(pdir + path.sep) && fs.existsSync(resolvedPanel)) {
          const st = fs.statSync(resolvedPanel);
          if (st.isFile() && st.size > 5000 && st.size <= 8 * 1024 * 1024) {
            const ext = path.extname(resolvedPanel).toLowerCase();
            const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
            const b64 = fs.readFileSync(resolvedPanel).toString('base64');
            panelDataUrl = `data:${mime};base64,${b64}`;
          }
        }
      } catch {
        panelDataUrl = null;
      }
    }

    const isPoseFirst = effectiveMode === 'pose_first';
    const isFromScratch = effectiveMode === 'from_scratch';

    const userPrompt = [
      `Shot #${effectiveShot.shot_id} (${effectiveShot.shot_code || ''}) — Title: ${effectiveShot.title || ''}`,
      `REWRITE MODE: ${effectiveMode.toUpperCase()}`,
      isPoseFirst && poseDataUrl
        ? `Selected Pose Reference (POSTURE & CAMERA TEMPLATE ONLY — CLOTHING-NEUTRAL): ${effectiveShot.pose_title_th || poseIdForVision} (${poseIdForVision}, render_mode=${poseModeForVision})`
        : '',
      isPoseFirst
        ? `Original Current-Shot Story Beat (PRESERVE ONGOING PLOT, WHO IS DOING WHAT & CLOTHING STATE — ADAPT PHYSICAL POSTURE TO THE POSE IMAGE): ${effectiveShot.thai_story_beat || ''}`
        : isFromScratch
        ? `Original Story Beat (BACKGROUND CONTEXT ONLY — USER MANUAL DESCRIPTION BELOW HAS 100% PRIORITY): ${effectiveShot.thai_story_beat || ''}`
        : `Thai Story Beat: ${effectiveShot.thai_story_beat || ''}`,
      effectiveShot.dialogue_or_narration_th ? `Dialogue/Narration: ${effectiveShot.dialogue_or_narration_th}` : '',
      isPoseFirst
        ? `Framing Focus Hint: ${effectiveShot.framing_focus || 'full_scene'} | Mood: ${effectiveShot.mood || ''}`
        : `Framing Focus: ${effectiveShot.framing_focus || 'full_scene'} | Mood: ${effectiveShot.mood || ''}`,
      `Lighting Lock: ${effectiveShot.lighting_lock_en || ''}`,
      isPoseFirst
        ? 'Shot Type / Camera Angle: DETERMINE STRICTLY FROM THE ATTACHED POSE IMAGE (ignore any previous angle).'
        : isFromScratch
        ? 'Shot Type / Camera Angle: DETERMINE FROM THE USER DESCRIPTION BELOW (build completely fresh).'
        : isCameraChangeRequest
        ? `Previous Shot Type / Angle (TO BE DISCARDED & REPLACED): ${effectiveShot.shot_type || 'Medium Shot'} / ${effectiveShot.camera_angle || 'Eye-level'}`
        : `Current Shot Type / Angle: ${effectiveShot.shot_type || 'Medium Shot'} / ${effectiveShot.camera_angle || 'Eye-level'}`,
      surroundingShotsContext,
      carriedSleepingLabels.length > 0
        ? `Carried-Over Character States (STRICT CONTINUITY — OBEY UNLESS EXPLICITLY WAKING UP):\n${carriedSleepingLabels.join('\n')}`
        : '',
      `Location (PLACE AT THE END OF keyframe_prompt_en IN POSE_FIRST / FROM_SCRATCH):\n${JSON.stringify(activeLoc || { id: effectiveShot.location_id, name: 'Scene location' }, null, 2)}`,
      `Active Characters & Continuity-Locked Clothing Directives (OBEY \`wear_state\` & \`clothing_directive\` 100% — NEVER revert nude/partial/torn characters back to \`default_outfit_en\`!):\n${JSON.stringify(activeCharactersPayload, null, 2)}`,
      sceneOutfits.length > 0
        ? `Known Non-Default Scene Outfits (REUSE exact \`outfit_id\` values; use \`"default"\` or \`"default:partial"\` for a character's \`default_outfit_en\` — never invent duplicates):\n${JSON.stringify(
            sceneOutfits.slice(-24).map((o: any) => ({
              outfit_id: o.outfit_id,
              char_id: o.char_id,
              label_th: o.label_th,
              outfit_prompt_en: o.outfit_prompt_en,
            })),
            null,
            2
          )}`
        : '',
      isPoseFirst && effectiveShot.keyframe_prompt_en
        ? `Original Pre-Pose Visual Context of Shot #${effectiveShot.shot_id} (USE ONLY FOR CLOTHING/UNDRESSING CONDITION, PROPS & ACTION CONTINUITY — COMPLETELY IGNORE ITS OLD POSE & OLD CAMERA ANGLE):\n${effectiveShot.keyframe_prompt_en}`
        : !isFromScratch && !isPoseFirst
        ? `Previous (broken/weak) keyframe_prompt_en:\n${effectiveShot.keyframe_prompt_en || '(empty)'}`
        : '',
      isPoseFirst
        ? [
            'CONTINUITY-LOCKED POSE-FIRST 5-STEP PIPELINE (EXECUTE IN THIS EXACT ORDER):',
            '0) STEP 0 — LOCK SCENE CONTINUITY, ACTIVE CAST & CLOTHING STATE BEFORE DESCRIBING THE POSE (MANDATORY FIRST CHECK): Read PREVIOUS SHOTS, CURRENT SHOT CAST & CLOTHING CONTINUITY, NEXT SHOTS, and each character\'s `wear_state` / `clothing_directive` ABOVE. Confirm (a) which characters remain in the scene and what ongoing action bridges Previous Shot -> Current Shot -> Next Shot, and (b) EACH character\'s EXACT current clothing condition: if `nude`, they MUST remain completely unclothed (ZERO garments, NEVER put default outfit back on); if `partial` (disheveled, slipped off shoulder, unbuttoned, pulled open, hiked up, lowered pants, or torn ONLY if the text explicitly says ฉีก/ขาด), KEEP that exact disheveled/exposed state (or progress further undressed if the pose/scene calls for it — NEVER repair or re-button their outfit, and do NOT invent tears on intact clothes); if wearing a scene-specific `active_outfit_en`, keep THAT scene outfit rather than `default_outfit_en`. Treat the attached pose reference as a clothing-neutral body template ONLY.',
            '1) STEP 1 — INSPECT POSE IMAGE & ADAPT THAI STORY BEAT (KEEPING CONTINUITY): Visually inspect the attached pose image carefully (exact posture: standing/sitting/kneeling/lying, torso lean/twist, left/right arm & hand placement, leg & knee angles, contact points, facing & gaze direction). Rewrite `thai_story_beat` (1-2 concise natural Thai sentences) so the physical action matches the pose image WHILE preserving the ongoing story events, emotional intensity, remaining characters, and their current clothing/undressing state (do NOT sanitize an undressed/intimate/tense beat into a generic clothed pose).',
            '2) STEP 2 — CAMERA ANGLE MATCHED TO POSE: Determine `shot_type` and `camera_angle` directly from the attached pose image\'s camera viewpoint and place that camera/framing clause as the VERY FIRST opening clause of `keyframe_prompt_en`.',
            '3) STEP 3 — INJECT CHARACTERS WITH LOCKED CLOTHING STATE INTO THE POSE: Place each active character (`[char_id]`, exact gender, age, hair, EXACT carried-over clothing/disheveled/opened/nude state from Step 0 — torn ONLY when explicitly described, facial expression matching the ongoing story mood) directly into the figure slots seen in the pose image, preserving left/right/front/back layout and exact limb/contact positions. Also output the accurate `wardrobe` map (`outfit_id:full`, `outfit_id:partial`, or `nude`) matching what you wrote.',
            '4) STEP 4 — APPEND SCENE/LOCATION & LIGHTING AT THE END: Append the scene location (`activeLoc`), supporting furniture/ground surfaces compatible with the pose, `lighting_lock_en`, and visual style at the VERY END of `keyframe_prompt_en`.',
            instruction
              ? `EXTRA USER DIRECTION (apply cleanly on top without breaking the pose geometry — if the user explicitly specifies clothing changes, user direction overrides Step 0):\n${instruction}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : isFromScratch
        ? [
            'FROM-SCRATCH MANUAL SCENE DESCRIPTION (SOLE SPECIFICATION — IGNORE ANY OLD PROMPT OR OLD IMAGE):',
            instruction || effectiveShot.thai_story_beat || 'Describe the scene cleanly based on characters and location.',
            'Build `keyframe_prompt_en` fresh in this clean structure: (1) camera shot type & angle matching the user description, (2) each active character with their exact `[char_id]`, continuity-locked clothing/undressing state from `clothing_directive` (unless user description specifies otherwise), grounded pose & gaze, (3) location environment, props, lighting lock & visual style at the end.',
            'Also rewrite `thai_story_beat` (1-2 concise Thai sentences) and `wardrobe` so they accurately reflect this newly described scene.',
          ].join('\n\n')
        : instruction
        ? `USER FIX INSTRUCTION (FOLLOW STRICTLY):\n${instruction}${
            isCameraChangeRequest
              ? '\n\n⚠️ CAMERA / ANGLE CHANGE DETECTED: COMPLETELY PURGE the old shot_type, camera_angle, framing, and camera perspective from both the previous prompt and the attached image. Do NOT keep any leftover camera/crop words from the previous prompt. Rebuild the entire composition from scratch around the newly requested camera view, starting `keyframe_prompt_en` with the new shot type & camera angle in the very first clause, and update `shot_type`, `camera_angle`, `framing_focus`, and `motion_prompt_en` to match.'
              : ''
          }`
        : 'USER FIX INSTRUCTION:\nRewrite this shot prompt cleanly to fix any outfit/gender confusion, obey the carried-over clothing/undressing state from PREVIOUS & NEXT SHOTS, improve spatial blocking/body posture/limb placement/proportions (+30% richer physical detail), and keep every character strictly locked to their own gender-appropriate clothing state and reference proportions.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const cleanBase = llmUrl
      .replace(/\/+$/, '')
      .replace(/\/v1\/chat\/completions$/i, '')
      .replace(/\/v1$/i, '');

    const isOpenRouter = cleanBase.includes('openrouter.ai');
    if (isOpenRouter && !llmApiKey) {
      return NextResponse.json(
        { error: 'กรุณาใส่ OpenRouter API Key ในหน้า Settings ก่อนใช้งาน Re-Prompt ครับ' },
        { status: 400 }
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (llmApiKey) {
      headers['Authorization'] = `Bearer ${llmApiKey}`;
    }
    if (isOpenRouter) {
      headers['HTTP-Referer'] = 'https://comfy.ayaigaldie.site';
      headers['X-Title'] = 'ComfyUI Novel Storyboard Re-Prompt';
    }

    const effectiveTemp = Math.max(0.15, Math.min(0.65, reqTemp !== undefined ? reqTemp : 0.35));
    const buildVisionNote = (hasPose: boolean, hasPanel: boolean): string => {
      let visionNote = '';
      if (hasPose) {
        visionNote +=
          '\n\n⚠️ ATTACHED POSE REFERENCE IMAGE (CLOTHING-NEUTRAL BODY POSTURE & CAMERA TEMPLATE): ' +
          `A standard pose reference image (${poseIdForVision}) is attached above. ` +
          'Follow the 5-step continuity-first order strictly: ' +
          '(0) FIRST lock each character\'s exact clothing/disheveled/undressing/nude state and active scene role from PREVIOUS SHOTS, NEXT SHOTS, and `clothing_directive` ABOVE — NEVER put `default_outfit_en` back onto a nude, disheveled, torn-clothed, or unbuttoned character, do NOT invent torn holes when clothes are only disheveled/slipped, and NEVER copy clothes from the pose template; ' +
          '(1) Inspect the EXACT posture, facing, head tilt, limb/hand/leg positions, and contact points visible in this pose image, and rewrite `thai_story_beat` (Thai) to match the pose while preserving the ongoing story context and clothing state; ' +
          '(2) Set `shot_type`, `camera_angle`, and the opening clause of `keyframe_prompt_en` to match this pose image\'s exact camera viewpoint; ' +
          '(3) Map each real character (`[char_id]`, identity, hair, skin tone, CONTINUITY-LOCKED clothing/undressing/nude state from Step 0, ongoing mood expression) onto the figure slots seen in the pose (do NOT render a mannequin or blank face) and output matching `wardrobe`; ' +
          '(4) Put the location environment, compatible furniture/ground surfaces, lighting lock, and visual style at the END of `keyframe_prompt_en`.' +
          (instruction ? ' Apply the extra user instruction cleanly on top where compatible.' : '');
      }
      if (hasPanel) {
        visionNote +=
          '\n\nATTACHED RENDERED IMAGE INSPECTION (VISION): The previously rendered image for this shot is attached above. ' +
          (isCameraChangeRequest
            ? 'The user is explicitly requesting a NEW CAMERA ANGLE / FRAMING. Use the attached image ONLY to see character outfits, environment continuity, and any visual defects to avoid — DO NOT preserve or copy the old camera angle, distance, or framing from this image. Completely redesign the camera placement and composition to match the new angle requested.'
            : 'Visually inspect what actually went wrong (e.g. character staring at the camera instead of candid acting, peeking/hiding character mistakenly standing unobstructed IN FRONT of the pillar/wall/doorway instead of tucked behind a close foreground blocker edge, gossiping villagers lined up awkwardly in a straight row or with sharp distracting faces instead of an out-of-focus/silhouetted organic huddle or OTS/front-blur framing, both partners twisting outward toward the lens instead of facing each other, floating air gap between waist/pelvis and partner\'s groin/buttocks in intimate poses, cloned heads/limbs, wrong clothing, or proportion drift) and rewrite `keyframe_prompt_en` to fix EVERY defect you observe while obeying the user fix instruction.');
      }
      return visionNote;
    };
    const buildLlmPayload = (withVision: boolean): Record<string, any> => {
      const hasPose = withVision && Boolean(poseDataUrl);
      const hasPanel = withVision && Boolean(panelDataUrl && !poseDataUrl);
      const hasAnyVisionImg = hasPose || hasPanel;
      const userParts: any[] = [];
      if (hasAnyVisionImg) {
        if (hasPose && poseDataUrl) {
          userParts.push({ type: 'image_url', image_url: { url: poseDataUrl } });
        }
        if (hasPanel && panelDataUrl) {
          userParts.push({ type: 'image_url', image_url: { url: panelDataUrl } });
        }
        userParts.push({ type: 'text', text: userPrompt + buildVisionNote(hasPose, hasPanel) });
      }
      const userContent: any = hasAnyVisionImg ? userParts : userPrompt;
      const payload: Record<string, any> = {
        model: llmModel || (isOpenRouter ? 'thedrummer/cydonia-24b-v4.1' : 'qwen4-35b-a3b-uncensored'),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: effectiveTemp,
        top_p: 0.88,
        max_tokens: isGroup ? 2200 : 1800,
        stream: false,
      };
      if (!isOpenRouter || payload.model.includes('thinking')) {
        payload.reasoning_effort = 'off';
      }
      return payload;
    };

    const isOllama = cleanBase.includes(':11434') || cleanBase.toLowerCase().includes('ollama');

    const callLlm = async (useVision: boolean) => {
      if (isOllama) {
        const hasPose = useVision && Boolean(poseDataUrl);
        const hasPanel = useVision && Boolean(panelDataUrl && !poseDataUrl);
        const userText = hasPose || hasPanel ? userPrompt + buildVisionNote(hasPose, hasPanel) : userPrompt;
        const userMsg: Record<string, any> = { role: 'user', content: userText };
        const ollamaImages: string[] = [];
        if (hasPose && poseDataUrl) {
          ollamaImages.push(poseDataUrl.includes(',') ? poseDataUrl.split(',', 2)[1] : poseDataUrl);
        }
        if (hasPanel && panelDataUrl) {
          ollamaImages.push(panelDataUrl.includes(',') ? panelDataUrl.split(',', 2)[1] : panelDataUrl);
        }
        if (ollamaImages.length > 0) {
          userMsg.images = ollamaImages;
        }
        const ollamaPayload: Record<string, any> = {
          model: llmModel || 'gemma4:12b',
          messages: [
            { role: 'system', content: systemPrompt },
            userMsg,
          ],
          stream: false,
          think: false,
          keep_alive: '45s',
          format: 'json',
          options: {
            num_ctx: 16384,
            num_predict: isGroup ? 2200 : 1800,
            temperature: effectiveTemp,
            top_p: 0.88,
          },
        };
        const res = await fetch(`${cleanBase}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(ollamaPayload),
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        return { upstream: res, data: json, content: String(json?.message?.content || '') };
      }

      const res = await fetch(`${cleanBase}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildLlmPayload(useVision)),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      return { upstream: res, data: json, content: String(json?.choices?.[0]?.message?.content || '') };
    };

    let usedVision = Boolean(panelDataUrl || poseDataUrl);
    let { upstream, data, content: rawContent } = await callLlm(usedVision);

    // Automatic text-only fallback if the LLM server has Vision disabled or model does not support image_url
    if (!upstream.ok && usedVision) {
      usedVision = false;
      ({ upstream, data, content: rawContent } = await callLlm(false));
    }

    if (!upstream.ok) {
      const msg =
        data?.detail ||
        data?.error?.message ||
        data?.error ||
        `LLM upstream error (HTTP ${upstream.status})`;
      return NextResponse.json({ error: msg }, { status: upstream.status });
    }

    const parsed = stripThinkingAndExtractJson<{
      keyframe_prompt_en?: string;
      negative_prompt_en?: string;
      motion_prompt_en?: string;
      shot_type?: string;
      camera_angle?: string;
      framing_focus?: string;
      character_ids?: string[];
      character_states?: Record<string, { consciousness?: string; eyes?: string; posture?: string }>;
      action_blocking?: Record<
        string,
        { spatial_slot?: string; body_facing?: string; right_hand?: string; left_hand?: string; prop_contact?: string }
      >;
      needs_pose_ref?: boolean;
      pose_hint_en?: string;
      wardrobe?: Record<string, string>;
      thai_story_beat?: string;
      summary_th?: string;
    }>(rawContent);

    if (!parsed || !parsed.keyframe_prompt_en || parsed.keyframe_prompt_en.trim().length < 30) {
      return NextResponse.json(
        { error: 'AI ส่งรูปแบบ Prompt กลับมาไม่สมบูรณ์ กรุณากด Re-Prompt อีกครั้งครับ' },
        { status: 502 }
      );
    }

    const validFocuses: NovelFramingFocus[] = ['full_scene', 'face_ecu', 'body_detail', 'object_atmosphere'];
    const rawFocus = String(parsed.framing_focus || '').trim().toLowerCase() as NovelFramingFocus;
    const nextFramingFocus: NovelFramingFocus = validFocuses.includes(rawFocus)
      ? rawFocus
      : (effectiveShot.framing_focus as NovelFramingFocus) || 'full_scene';

    const validCharSet = new Set(allChars.map((c) => String(c.id)));
    const nextCharIds =
      nextFramingFocus === 'object_atmosphere' && Array.isArray(parsed.character_ids)
        ? parsed.character_ids.filter((id) => validCharSet.has(String(id)))
        : Array.isArray(parsed.character_ids) && parsed.character_ids.length > 0
        ? parsed.character_ids.filter((id) => validCharSet.has(String(id)))
        : effectiveShot.character_ids;

    const nextCharStates =
      parsed.character_states && typeof parsed.character_states === 'object'
        ? Object.fromEntries(
            Object.entries(parsed.character_states).filter(([k, v]) => validCharSet.has(String(k)) && v && typeof v === 'object')
          )
        : effectiveShot.character_states;

    const nextActionBlocking =
      parsed.action_blocking && typeof parsed.action_blocking === 'object'
        ? Object.fromEntries(
            Object.entries(parsed.action_blocking)
              .filter(([k, v]) => validCharSet.has(String(k)) && v && typeof v === 'object')
              .map(([k, v]: [string, any]) => [
                k,
                {
                  ...(v.spatial_slot ? { spatial_slot: String(v.spatial_slot).trim().slice(0, 220) } : {}),
                  ...(v.body_facing ? { body_facing: String(v.body_facing).trim().slice(0, 220) } : {}),
                  ...(v.right_hand ? { right_hand: String(v.right_hand).trim().slice(0, 220) } : {}),
                  ...(v.left_hand ? { left_hand: String(v.left_hand).trim().slice(0, 220) } : {}),
                  ...(v.prop_contact ? { prop_contact: String(v.prop_contact).trim().slice(0, 220) } : {}),
                },
              ])
          )
        : effectiveShot.action_blocking;

    const nextStoryBeat =
      shouldSyncStoryBeat && parsed.thai_story_beat && parsed.thai_story_beat.trim()
        ? parsed.thai_story_beat.trim()
        : effectiveShot.thai_story_beat;

    const sanitized = sanitizeDisheveledAndSkinMarksPrompt(
      parsed.keyframe_prompt_en.trim(),
      (parsed.negative_prompt_en && parsed.negative_prompt_en.trim()) || effectiveShot.negative_prompt_en || '',
      `${nextStoryBeat || ''} ${effectiveShot.dialogue_or_narration_th || ''} ${instruction || ''}`
    );

    const reconciledWardrobe = reconcileShotWardrobe({
      activeCharIds: nextCharIds,
      allChars,
      existingWardrobe: effectiveShot.wardrobe || effectiveShot.wardrobe_map,
      llmWardrobe: parsed.wardrobe,
      carriedStates: carriedClothingStates,
      keyframePromptEn: sanitized.keyframePromptEn,
      thaiStoryBeat: nextStoryBeat,
      dialogueTh: effectiveShot.dialogue_or_narration_th || '',
    });

    const nextShotType = (parsed.shot_type && parsed.shot_type.trim()) || effectiveShot.shot_type;
    const isSplitScreenResult =
      /\b(?:split[\s-]?screen|diptych|two[\s-]?panel)\b/i.test(`${nextShotType || ''} ${sanitized.keyframePromptEn.slice(0, 280)}`);
    const finalNegativePromptEn = isSplitScreenResult
      ? sanitized.negativePromptEn
          .split(',')
          .map((t) => t.trim())
          .filter((t) => t && !/\b(?:split[\s-]?screen|multi[\s-]?panel|diptych|two[\s-]?panel)\b/i.test(t))
          .join(', ')
      : sanitized.negativePromptEn;

    // Merge updated fields back into storyboard.json and clear stale QA flags so the shot is ready for re-render & fresh QA
    const updatedShot = {
      ...effectiveShot,
      character_ids: nextCharIds,
      ...(nextCharStates ? { character_states: nextCharStates } : {}),
      ...(nextActionBlocking && Object.keys(nextActionBlocking).length > 0 ? { action_blocking: nextActionBlocking } : {}),
      ...(parsed.needs_pose_ref !== undefined ? { needs_pose_ref: Boolean(parsed.needs_pose_ref) } : {}),
      ...(typeof parsed.pose_hint_en === 'string' && parsed.pose_hint_en.trim()
        ? { pose_hint_en: parsed.pose_hint_en.trim().slice(0, 220) }
        : {}),
      ...(Object.keys(reconciledWardrobe).length > 0 ? { wardrobe: reconciledWardrobe } : {}),
      ...(shouldSyncStoryBeat && parsed.thai_story_beat && parsed.thai_story_beat.trim()
        ? { thai_story_beat: parsed.thai_story_beat.trim() }
        : {}),
      keyframe_prompt_en: sanitized.keyframePromptEn,
      negative_prompt_en: finalNegativePromptEn,
      motion_prompt_en:
        (parsed.motion_prompt_en && parsed.motion_prompt_en.trim()) || effectiveShot.motion_prompt_en,
      shot_type: nextShotType,
      camera_angle: (parsed.camera_angle && parsed.camera_angle.trim()) || effectiveShot.camera_angle,
      framing_focus: nextFramingFocus,
      qa_status: undefined,
      qa_score: undefined,
      qa_issues_th: undefined,
      qa_fix_suggestion: undefined,
    };

    sb.shots[shotIdx] = updatedShot;
    sb.updated_at = new Date().toISOString();
    writeJsonAtomic(sbPath, sb);

    return NextResponse.json({
      ok: true,
      shot: updatedShot,
      mode: effectiveMode,
      used_vision: usedVision,
      summary_th: (parsed.summary_th || 'เขียน Prompt ใหม่และบันทึกเรียบร้อยแล้ว').trim(),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Re-prompt failed' }, { status: 500 });
  }
}
