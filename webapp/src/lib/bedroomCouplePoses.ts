import {
  getNovelBedroomCouplePosesPath,
  getNovelOutdoorCouplePosesPath,
  getNovelThreesome1W2MPosesPath,
  safeReadJson,
} from './novelServer';

export interface BedroomCouplePosePreset {
  id: string;
  enabled?: boolean;
  name_th: string;
  when_to_use_th?: string;
  recommended_angle: string;
  pose_blueprint_en: string;
}

export const DEFAULT_BEDROOM_COUPLE_POSES: BedroomCouplePosePreset[] = [
  {
    id: 'bed_foreplay_kiss',
    enabled: true,
    name_th: 'เล้าโลม/จูบบนเตียง',
    when_to_use_th: 'จูบ ไซ้คอ เล้าโลม กอดรัดบนเตียงก่อนเข้าจังหวะหลัก',
    recommended_angle: 'Elevated 3/4 High-Angle (30-45°) or Bed-Level Side Profile',
    pose_blueprint_en:
      "Bottom partner lies flat on back across the center ON TOP OF the firm mattress with head resting on pillows; top partner leans closely over bottom partner's torso braced on one forearm/elbow beside bottom partner's shoulder while the other hand cups their cheek, waist, or hip. Chests pressed tightly close with zero awkward air gap; faces angled toward each other in natural side/3/4 profile (never staring at camera).",
  },
  {
    id: 'bed_missionary',
    enabled: true,
    name_th: 'นอนประสานตัว (Missionary — เห็นหน้าฝ่ายหญิงเท่านั้น)',
    when_to_use_th: 'นอนหงายบนเตียงแล้วอีกฝ่ายทาบทับอยู่ด้านบนแบบหันหน้าเข้าหากัน (เห็นหน้าฝ่ายหญิงชัด เห็นด้านหลังศีรษะ/แผ่นหลังฝ่ายชาย)',
    recommended_angle: "Elevated Over-the-Shoulder / 3/4 High-Angle from behind and above the man's shoulder looking down at the woman's face",
    pose_blueprint_en:
      "PALM-TO-PALM 3D OCCLUSION (ONLY WOMAN'S FACE VISIBLE — NEVER SHOW BOTH FACES!): The woman (bottom partner) lies flat on her back centered ON TOP OF the firm mattress with head resting on pillows and knees bent/parted; HER face, eyes, and emotional expression are clearly visible in sharp focus looking upward (the ONLY visible face in the frame). The man (top partner) lies directly above her between her parted thighs, forearms/hands braced on the mattress beside her shoulders and pelvis pressed FLUSH against her groin with ZERO air gap — strictly seen from behind / rear 3/4 angle showing ONLY the back of his head, hair, neck, shoulders, and upper back facing down toward her (his face is COMPLETELY HIDDEN away from camera; FORBID all descriptions of the man's eyes, mouth, or facial expression!).",
  },
  {
    id: 'bed_cowgirl_straddle',
    enabled: true,
    name_th: 'คร่อมบน (Cowgirl / Straddling)',
    when_to_use_th: 'ฝ่ายหนึ่งนอนหงายบนเตียง อีกฝ่ายนั่งคร่อมอยู่ด้านบน',
    recommended_angle: 'Bed-Level 3/4 Side Profile or Low Side Angle',
    pose_blueprint_en:
      "Bottom partner lies flat on back along the center ON TOP OF the firm mattress with head resting flat on pillows and hands gripping top partner's hips/waist; top partner sits upright or leans slightly forward straddling bottom partner's waist with knees planted firmly ON TOP OF the mattress on both sides and pelvis seated FLUSH down onto bottom partner's groin (zero hovering gap), hands braced on bottom partner's chest or shoulders.",
  },
  {
    id: 'bed_rear_doggy',
    enabled: true,
    name_th: 'ด้านหลังบนเตียง (Rear / Doggy)',
    when_to_use_th: 'คุกเข่าหรือโน้มตัวบนเตียงแล้วอีกฝ่ายเข้าจากด้านหลัง',
    recommended_angle: 'Bed-Level 90° Side Profile or Rear 3/4 Diagonal',
    pose_blueprint_en:
      "Front partner kneels on hands-and-knees or rests chest/forearms forward onto pillows across the center ON TOP OF the firm mattress with arched lower back; rear partner kneels directly behind ON TOP OF the mattress with waist, lower abdomen, and pelvis pressed FLUSH and tightly sealed against front partner's buttocks/rear groin (zero air gap), both hands gripping front partner's hips/waist along the same 3D centerline.",
  },
  {
    id: 'bed_lap_or_spooning',
    enabled: true,
    name_th: 'นั่งตักหันหน้าเข้าหากัน / นอนซ้อนหลัง (Seated Lap / Spooning)',
    when_to_use_th: 'นั่งพิงหัวเตียงนั่งตักหันหน้ากอดจูบ หรือนอนตะแคงซ้อนหลัง (spooning) บนเตียง',
    recommended_angle: 'Bed-Level Side Profile or Elevated 3/4 Side Angle',
    pose_blueprint_en:
      "(A) Seated Lap: Partner A sits upright ON TOP OF the mattress leaning back against the headboard/pillows with legs extended; Partner B sits straddling Partner A's lap facing chest-to-chest, thighs wrapping around Partner A's hips, pelvis seated FLUSH onto Partner A's groin, arms around neck/shoulders, heads in tight side profile. OR (B) Spooning: both lie on their sides facing the SAME direction centered ON TOP OF the mattress, rear partner's chest and pelvis pressed FLUSH against front partner's back and buttocks, arm wrapped securely around front partner's waist/chest.",
  },
  {
    id: 'bed_oral_edge_kneeling',
    enabled: true,
    name_th: 'ออรัลขอบเตียง (นั่งขอบเตียง-คุกเข่า)',
    when_to_use_th: '[ORAL ONLY — ใช้เฉพาะฉากใช้ปาก/อม/เลียเท่านั้น ห้ามใช้กับฉากสอดใส่ปกติ!] ฝ่ายหนึ่งนั่งพิงหรือเอนตัวที่ขอบเตียง อีกฝ่ายคุกเข่าด้านล่างใช้ปาก (อม/เลีย)',
    recommended_angle: 'Bed-Level 3/4 Side Profile or Elevated 3/4 High-Angle',
    pose_blueprint_en:
      "Receiving partner sits squarely ON TOP OF the firm mattress edge leaning slightly back on braced hands with thighs parted and feet resting on the floor; giving partner kneels directly between the parted knees on the bedroom floor/rug, torso leaning forward with head lowered close to receiving partner's groin, hands resting on receiving partner's thighs/hips (receiving partner's hand may rest gently on giving partner's hair/head). Natural side/3/4 profile gaze (never staring at camera).",
  },
  {
    id: 'bed_oral_lying_between_thighs',
    enabled: true,
    name_th: 'ออรัลบนเตียง (นอนหงาย-ก้มระหว่างขา)',
    when_to_use_th: '[ORAL ONLY — ใช้เฉพาะฉากใช้ปาก/เลีย/อมเท่านั้น ห้ามใช้กับฉากสอดใส่/Missionary!] ฝ่ายหนึ่งนอนหงายบนเตียง อีกฝ่ายก้มหน้าซุกหว่างขาใช้ปาก (เลีย/อม)',
    recommended_angle: 'Elevated 3/4 High-Angle (30-45°) or Bed-Level Side Profile',
    pose_blueprint_en:
      "Receiving partner lies flat on back centered ON TOP OF the firm mattress with head resting on pillows, back slightly arched, and knees bent/parted; giving partner lies prone or kneels low ON TOP OF the mattress between receiving partner's parted thighs, forearms braced on the mattress and hands gripping receiving partner's hips/thighs with head lowered flush between the thighs. Both bodies clearly supported ON TOP OF the mattress along the bed's length.",
  },
  {
    id: 'bed_oral_69_bed',
    enabled: true,
    name_th: 'ออรัลสลับหัวท้ายบนเตียง (69 / Mutual Oral)',
    when_to_use_th: '[ORAL ONLY — ใช้เฉพาะฉากใช้ปากพร้อมกัน (69) เท่านั้น ห้ามใช้กับฉากสอดใส่ปกติ!] นอนสลับหัวท้ายบนเตียงผลัดกันใช้ปากพร้อมกัน',
    recommended_angle: 'Bed-Level 90° Side Profile or Elevated 3/4 High-Angle',
    pose_blueprint_en:
      "Both partners lie head-to-toe on their sides (or one gently above the other) centered ON TOP OF the firm mattress along the length of the bed, bodies aligned closely in opposite directions so each partner's head rests flush at the other's groin/inner thighs while their hands grip the partner's hips and thighs for balance. Clear limb separation along the mattress with zero tangled/merged limbs and candid profile orientation.",
  },
];

export const BEDROOM_COUPLE_LOC_RE =
  /ห้องนอน|บนเตียง|เตียงนอน|ที่นอน|ฟูก|หัวเตียง|โรงแรม|ห้องพัก|\b(?:bedroom|on\s+the\s+bed|bedside|mattress|headboard|hotel\s+room|duvet|bedsheet)\b/i;

export const OUTDOOR_NONBED_LOC_RE =
  /ในป่า|กลางป่า|ป่าทึบ|ป่าไม้|พุ่มไม้|ต้นไม้|ทุ่งหญ้า|สนามหญ้า|ชายหาด|ริมทะเล|ริมน้ำ|สวนสาธารณะ|ซอกตึก|ตรอก|ซอยเปลี่ยว|หลังตึก|ข้างตึก|ข้างกำแพง|พิงกำแพง|ระเบียง|ห้องน้ำ|ฝักบัว|อ่างล้างหน้า|ชักโครก|ห้องลองชุด|ห้องลองเสื้อ|ห้องเปลี่ยนชุด|เบาะหลัง|ในรถ(?:ยนต์|ตู้)?|บันไดหนีไฟ|ลานจอดรถ|ข้างรถ|กลางแจ้ง|\b(?:forest|woods|jungle|bushes|tree\s+trunk|under\s+a\s+tree|grass|meadow|beach|park|outdoor|outdoors|outside|alley|alleyway|narrow\s+alley|back\s+alley|against\s+(?:the\s+)?(?:concrete\s+|brick\s+)?wall|balcony|bathroom|shower|restroom|toilet\s+stall|sink\s+counter|fitting\s+room|changing\s+room|dressing\s+room|car\s+backseat|back\s*seat|inside\s+(?:the\s+)?(?:car|van|sedan|suv)|stairwell|parking\s+lot|beside\s+the\s+car)\b/i;

export function isOutdoorNonBedContext(text: string): boolean {
  const t = String(text || '');
  return OUTDOOR_NONBED_LOC_RE.test(t) && !BEDROOM_COUPLE_LOC_RE.test(t);
}

export const DEFAULT_OUTDOOR_COUPLE_POSES: BedroomCouplePosePreset[] = [
  {
    id: 'outdoor_standing_rear_wall',
    enabled: true,
    name_th: '★ ท่าหลักมาตรฐาน: ยืนเข้าด้านหลัง W ยัน/พิงวัตถุ (DEFAULT Standing Rear — W Braced on Wall/Tree/Railing/Car)',
    when_to_use_th: 'DEFAULT ท่าหลักมาตรฐานอันดับ 1 สำหรับร่วมรักนอกสถานที่/ที่แคบทุกแบบ (ซอกตึก ป่า ระเบียง ห้องน้ำ ห้องลองชุด ข้างรถ) เว้นแต่บทจะระบุท่าอื่นเจาะจง',
    recommended_angle: 'Eye-Level 90° Side Profile or Rear 3/4 Diagonal (Medium Shot / Medium Wide)',
    pose_blueprint_en:
      "DEFAULT PRIMARY OUTDOOR/CONFINED POSE — ZERO BED/MATTRESS/PILLOWS: Both partners stand on the real ground/pavement/floor. The woman stands leaning slightly forward with BOTH palms or forearms braced/resting firmly against a real solid support in the scene (concrete alley wall, tree trunk, railing, fitting-room wall/mirror, bathroom counter/tiled wall, car hood/side panel, or table edge), back gently arched and feet planted shoulder-width apart with hips tilted back; her lower body is bare (skirt hiked up around waist with panties removed, or pants and panties completely removed). The man stands directly behind her with feet planted apart, his bare lower body/pelvis (pants and briefs completely removed — upper shirt may remain on if hurried/semi-clothed) pressed FLUSH against her buttocks/rear groin with ZERO air gap; his hands actively grip her hips/waist or reach around to cup her breasts. Woman's face visible in 3/4 profile biting her lip or eyes half-lidded.",
  },
  {
    id: 'outdoor_standing_wall_front',
    enabled: true,
    name_th: 'ยืนพิงกำแพง/ต้นไม้หันหน้า (Standing Front Against Wall/Tree — เห็นหน้าฝ่ายหญิงเท่านั้น)',
    when_to_use_th: 'หญิงแผ่นหลังพิงกำแพงซอกตึกหรือลำต้นไม้ หันหน้าเข้าหากันในท่าอุ้ม/ยกขาเกี่ยวเอว',
    recommended_angle: "3/4 Over-the-Shoulder / Side-Diagonal Medium Shot behind the man looking at the woman's face",
    pose_blueprint_en:
      "ZERO BED/MATTRESS/PILLOWS & PALM-TO-PALM ONE-FACE-ONLY LAW: The woman stands with her back pressed squarely against the brick/concrete alley wall or tree trunk, one leg (or both legs) lifted and bent around the man's waist/hips while her arms wrap tightly around his neck/shoulders; HER face is clearly visible in sharp focus with eyes half-lidded or biting her lip (the ONLY visible face in frame). The man stands flush in front of her between her parted thighs, his bare pelvis/hips (pants and underwear completely removed) pressed FLUSH against her groin with ZERO air gap, both hands firmly gripping under her buttocks/thighs to support her weight — strictly seen from behind / rear 3/4 angle showing ONLY the back of his head, hair, shoulders, and upper back.",
  },
  {
    id: 'outdoor_kneeling_oral',
    enabled: true,
    name_th: 'ยืน-คุกเข่าออรัลนอกสถานที่ (Outdoor Standing-Kneeling Oral)',
    when_to_use_th: 'ฉากออรัลในซอกตึก ป่า ระเบียง ห้องน้ำ หรือมุมลับตาคน (ฝ่ายชายยืน ฝ่ายหญิงคุกเข่า)',
    recommended_angle: "Eye-Level 3/4 Side Profile Medium Shot (showing man's bare hips/pelvis anchored cleanly — NEVER disembodied close-up!)",
    pose_blueprint_en:
      "ZERO BED/MATTRESS/PILLOWS & PELVIS-ANCHOR LAW: Framed in a Medium Shot showing the man from chest to thighs so his bare lower torso, hips, pelvis, and upper thighs are clearly anchored in front of her face. The man stands with his back leaning slightly against the alley wall, tree trunk, or railing, pants and underwear completely removed (bare hips/groin cleanly visible), one hand resting actively in her hair / holding the side of her head and the other braced against the wall/tree (NEVER hands hidden behind back and NEVER holding/lifting a detached penis!). The woman kneels on the real ground/pavement/forest floor directly in front of his pelvis at matching height, her mouth/face flush at his groin while her hands grip his thighs or wrap around the anchored base right at his pelvis.",
  },
  {
    id: 'outdoor_forest_ground',
    enabled: true,
    name_th: 'นอนบนพื้นหญ้า/ผ้าปูในป่า (Outdoor Forest/Grass Ground Lying — ไม่มีเตียง)',
    when_to_use_th: 'ฉากร่วมรักแบบนอนในป่า ทุ่งหญ้า ชายหาด หรือบนเสื่อ/เสื้อคลุมปูพื้น (ห้ามใช้ในซอกตึกปูนเปลือยเว้นแต่บทสั่ง)',
    recommended_angle: 'Elevated 3/4 High-Angle (30-45° looking down onto the ground/grass) or Ground-Level Side Profile (Medium Shot / Medium Wide)',
    pose_blueprint_en:
      "ZERO BED/MATTRESS/PILLOWS & ONE-FACE-ONLY LAW: Both partners rest cleanly ON TOP OF the natural forest floor, soft grass, fallen leaves, sand, or a spread jacket/blanket (NEVER conjure a mattress, bedframe, or bedroom pillows!). The woman lies on her back on the grass/jacket with knees bent and raised upward, thighs spread wide apart, hands gripping his shoulders/back or clutching the grass/jacket; HER face is clearly visible in sharp focus. The man kneels or lies directly above her between her parted thighs, completely bare from the waist down (pants and briefs completely removed), pelvis pressed FLUSH against her groin with ZERO air gap, hands gripping her waist or cupping her breasts — strictly seen from behind / rear 3/4 angle showing ONLY the back of his head, hair, shoulders, and upper back.",
  },
  {
    id: 'confined_car_backseat_lap',
    enabled: true,
    name_th: 'นั่งคร่อมบนตักเบาะหลังรถ / ม้านั่งห้องลองชุด / ห้องน้ำ (Confined Seated Lap / Backseat Cowgirl)',
    when_to_use_th: 'ร่วมรักในพื้นที่แคบเพดานต่ำ เช่น เบาะหลังรถยนต์ ม้านั่งห้องลองชุด หรือฝาชักโครกห้องน้ำ แบบนั่งคร่อมหันหน้าเข้าหากัน',
    recommended_angle: 'Side-Door 3/4 Profile Medium Shot (looking inside the cramped car backseat or narrow stall — NEVER conjure a bed or reverse front seats!)',
    pose_blueprint_en:
      'ZERO BED/MATTRESS & CRAMPED REAL-INTERIOR GEOMETRY: The man sits leaning back squarely against the car backseat upholstery (or narrow fitting-room bench / closed toilet seat), completely bare from the waist down (pants and briefs completely removed; upper shirt may stay on if hurried), his hands actively gripping her hips, waist, or buttocks. The woman sits straddling his lap facing chest-to-chest with her knees bent and planted cleanly ON TOP OF the seat cushion on either side of his thighs (legs bent under the low car roof), her bare lower body/pelvis seated FLUSH down onto his groin with ZERO air gap, her hands braced firmly on his shoulders or the seat backrest behind him. Keep the tight real interior (car ceiling, side window, door panel, front seatbacks facing forward, OR fitting-room curtain/mirror/tiles) clearly visible.',
  },
  {
    id: 'confined_backseat_or_counter_rear',
    enabled: true,
    name_th: 'โน้มตัวพาดเบาะหลังรถ / เคาน์เตอร์ห้องน้ำเข้าด้านหลัง (Backseat / Counter Rear-Entry)',
    when_to_use_th: 'หญิงโน้มตัวมือยันพนักเบาะหลังรถยนต์ เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ หรือกระจกห้องลองชุด แล้วชายเข้าด้านหลัง',
    recommended_angle: 'Side-Door 90° Side Profile or Rear 3/4 Medium Shot inside the tight space',
    pose_blueprint_en:
      "ZERO BED/MATTRESS & TIGHT-SPACE SURFACE CONTACT: The woman leans forward with her forearms/palms braced firmly ON TOP OF the car backseat cushion/backrest (kneeling on the backseat under the low roof) OR leaning forward gripping the bathroom sink counter/mirror edge/fitting-room bench, her lower back arched and hips tilted back with lower body completely bare (panties removed). The man kneels directly behind her on the backseat (or stands planted behind her on the bathroom/fitting-room floor), completely bare from the waist down (pants and underwear completely removed), his pelvis pressed FLUSH against her buttocks/rear groin with ZERO air gap while both hands firmly grip her hips/waist. Woman's face visible in 3/4 profile biting her lip or glancing back over her shoulder.",
  },
];

export function loadOutdoorCouplePoses(): BedroomCouplePosePreset[] {
  const raw = safeReadJson<any>(getNovelOutdoorCouplePosesPath());
  const rawList: any[] = Array.isArray(raw?.poses)
    ? raw.poses
    : Array.isArray(raw)
    ? raw
    : [];

  const maxPosesRaw = Number(raw?.max_poses_for_llm);
  const maxPoses = Number.isFinite(maxPosesRaw)
    ? Math.max(1, Math.min(8, Math.round(maxPosesRaw)))
    : 6;

  const valid = rawList
    .filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        p.enabled !== false &&
        String(p.pose_blueprint_en || '').trim().length > 0
    )
    .map((p, idx) => ({
      id: String(p.id || `outdoor_pose_${idx + 1}`).trim(),
      enabled: true,
      name_th: String(p.name_th || p.id || `Outdoor Pose ${idx + 1}`).trim(),
      when_to_use_th: p.when_to_use_th ? String(p.when_to_use_th).trim() : '',
      recommended_angle: String(p.recommended_angle || 'Eye-Level 3/4 Side Profile (Medium Shot)').trim(),
      pose_blueprint_en: String(p.pose_blueprint_en || '').trim(),
    }));

  const source = valid.length > 0 ? valid : DEFAULT_OUTDOOR_COUPLE_POSES;
  return source.slice(0, maxPoses);
}

export function formatOutdoorCouplePoseGuide(poses: BedroomCouplePosePreset[]): string {
  if (!poses || poses.length === 0) return '';
  const lines = poses.map((p, idx) => {
    const whenPart = p.when_to_use_th ? ` [Use when: ${p.when_to_use_th}]` : '';
    return `     ${idx + 1}) ${p.id} (${p.name_th})${whenPart} | Angle: ${p.recommended_angle} -> ${p.pose_blueprint_en}`;
  });
  return (
    '7B-2. DEFAULT OUTDOOR / NON-BED COUPLE POSE GUIDE (FOREST, ALLEYWAY, BALCONY, BATHROOM, STANDING — ZERO PHANTOM BED/MATTRESS!): ' +
    'This scene takes place OUTDOORS or in a NON-BED location (forest, alley, against a wall/tree, balcony, bathroom, stairwell, or beside a vehicle). ' +
    'STRICT SURFACE LOCK: NEVER conjure a bed, mattress, bedsheet, duvet, or bedroom pillows in an outdoor/alley/forest/bathroom/fitting-room/car scene! ' +
    'DEFAULT STANDARD OUTDOOR POSE PRIORITY: Unless the story beat explicitly specifies oral, car backseat sitting, lying on forest grass, or front-facing lift, DEFAULT to Pose #1 (`outdoor_standing_rear_wall`: standing rear-entry with the woman bracing/touching her hands against a real wall, tree trunk, railing, counter, or car while the man stands flush behind her)! ' +
    'PICK the ONE closest outdoor/confined pose below matching the story beat and real physical surface, ' +
    "keep the man's lower body completely bare (pants & underwear removed; upper shirt may remain on if hurried/semi-clothed), enforce active hand contact for BOTH partners, " +
    "obey the Palm-to-Palm One-Face-Only Law (show ONLY the woman's face in front-facing poses), and keep oral pelvis-anchored in Medium Shot:\n" +
    lines.join('\n')
  );
}

export const BEDROOM_COUPLE_INTIMATE_RE =
  /เปลือย|ถอด(?:เสื้อ|ผ้า|กางเกง|กระโปรง|ชุด)|เปลื้อง|ลูบไล้|จูบ|คราง|สอดใส่|เสพสม|กาม|ตัณหา|เรือนร่าง|หน้าอก|เต้านม|สะโพก|ท่วงท่า|ร่วมรัก|ข่มขืน|ดูด(?:นม|ปาก|เม็ด|เลีย|กลืน)?|เลีย|อม(?:ให้|แก่น|ลำ|แท่ง|ของ)?|ออรัล|ใช้ปาก|ซอย(?:สะโพก|ถี่|ยิก)|กระแทก|สวาท|เสียว|เสร็จสม|เล้าโลม|กอดรัด|คร่อม|ซ้อนหลัง|นั่งตัก|ท่าโพส|ท่าทาง|\b(?:naked|nude|undress(?:ed|ing)?|sex(?:ual)?|intercourse|penetrat(?:e|ing|ion)|thrust(?:s|ing)?|moan(?:s|ing)?|breasts?|nipples?|buttocks?|groin|pelvis|oral|blowjob|cunnilingus|69|cowgirl|doggy|missionary|spooning|foreplay|straddl(?:e|ing)|intimate|embrace|kiss(?:ing)?)\b/i;

export const KISSING_CONTEXT_RE =
  /จูบ|จุมพิต|บดจูบ|ประกบปาก|แลกลิ้น|หอมแก้ม|ซุกไซ้|ไซ้คอ|\b(?:kiss(?:es|ed|ing)?|smooch(?:ing)?|make\s+out|making\s+out|lips?\s+press(?:ed|ing)?)\b/i;

export const KISSING_PHYSICS_RULE_EN =
  '7B-3. KISSING PHYSICS & ACTUAL LIP-TO-LIP CONTACT (กฎการจูบ — ZERO HOVERING FACES / ZERO ALMOST-KISS GAP!): ' +
  "NEVER write vague 'sharing a kiss', 'kissing passionately', 'about to kiss', 'leaning in to kiss', or 'faces close together' — image models render those as two people staring inches apart without kissing! " +
  'ALWAYS frame a kiss in a tight **90-degree lateral Side Profile (true profile-to-profile)** `Close-up` or `Medium Close-up` so both noses, chins, and pressed lips interlock cleanly (NEVER front-facing!). ' +
  '(a) Mouth-to-mouth kiss (`จูบปาก`/`จูบกัน`/`บดจูบ`/`ประกบปาก`/`แลกลิ้น`): explicitly write `their lips pressed firmly and directly together in a real mouth-to-mouth kiss with ZERO air gap between their mouths`, `heads tilted slightly in opposite directions so noses brush past each other naturally`, `both characters\' eyes gently or tightly closed`, one hand cupping the partner\'s cheek/jawline/back of neck, and chests pressed tightly close together; ' +
  '(b) Cheek/forehead/neck kiss (`หอมแก้ม`/`จูบแก้ม`/`จูบหน้าผาก`/`จูบคอ`/`ไซ้คอ`): explicitly write `lips pressed directly and flush against the partner\'s cheek/forehead/neck skin with ZERO air gap` and eyes closed. ' +
  'Add `gap between lips, hovering faces, almost kissing, faces apart, looking at each other without kissing, open eyes staring, facing camera` to `negative_prompt_en`.';

export function loadBedroomCouplePoses(): BedroomCouplePosePreset[] {
  const raw = safeReadJson<any>(getNovelBedroomCouplePosesPath());
  const rawList: any[] = Array.isArray(raw?.poses)
    ? raw.poses
    : Array.isArray(raw)
    ? raw
    : [];

  const maxPosesRaw = Number(raw?.max_poses_for_llm);
  const maxPoses = Number.isFinite(maxPosesRaw)
    ? Math.max(1, Math.min(10, Math.round(maxPosesRaw)))
    : 8;

  const valid = rawList
    .filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        p.enabled !== false &&
        String(p.pose_blueprint_en || '').trim().length > 0
    )
    .map((p, idx) => ({
      id: String(p.id || `bed_pose_${idx + 1}`).trim(),
      enabled: true,
      name_th: String(p.name_th || p.id || `Pose ${idx + 1}`).trim(),
      when_to_use_th: p.when_to_use_th ? String(p.when_to_use_th).trim() : '',
      recommended_angle: String(p.recommended_angle || 'Bed-Level 3/4 Side Profile').trim(),
      pose_blueprint_en: String(p.pose_blueprint_en || '').trim(),
    }));

  const source = valid.length > 0 ? valid : DEFAULT_BEDROOM_COUPLE_POSES;
  return source.slice(0, maxPoses);
}

export function formatBedroomCouplePoseGuide(poses: BedroomCouplePosePreset[]): string {
  if (!poses || poses.length === 0) return '';
  const lines = poses.map((p, idx) => {
    const whenPart = p.when_to_use_th ? ` [Use when: ${p.when_to_use_th}]` : '';
    return `     ${idx + 1}) ${p.id} (${p.name_th})${whenPart} | Angle: ${p.recommended_angle} -> ${p.pose_blueprint_en}`;
  });
  return (
    '7B-2. DEFAULT BEDROOM COUPLE POSE GUIDE (PRESET TEMPLATES FOR 2-PERSON INTIMATE & ORAL BEDROOM SCENES): ' +
    'When staging 2 characters together intimately on/around a bed in a bedroom, PICK the ONE closest default pose below that matches the story beat (or user instruction), map each real `[char_id]` cleanly into the two body roles (Bottom/Top or Front/Rear or Partner A/B), and follow its exact spatial alignment, mattress contact, flush pelvis contact, and recommended camera angle instead of inventing vague or tangled poses. ' +
    "ONE-FACE-ONLY PALM-TO-PALM LAW FOR MISSIONARY / CHEST-TO-CHEST ON BED: When one partner lies directly on top of the other facing down (like two palms pressed together), NEVER try to show BOTH faces at once! Show ONLY the woman's face clearly in focus while the man on top is strictly seen from behind (back of head, hair, neck, shoulders, upper back only — ZERO face/eye/expression words for the occluded top partner!). " +
    "ORAL ANATOMY & PELVIS-ANCHOR LAW (ZERO FLOATING / DETACHED GENITALS): Male genitals are permanently attached to the center of the man's own pelvis/crotch and can NEVER float, detach, or be held away from his waist! In ANY oral scene, ALWAYS position the giving partner's face and mouth DIRECTLY FLUSH against the receiving partner's pelvis/groin at matching height (zero air gap), keep the man's hands on the partner's hair/head/shoulders (NEVER write 'holding his penis and putting it into her mouth' or 'lifting/carrying his penis toward her', which causes floating detached objects!). Add `detached penis, floating penis, disembodied genitals, holding detached object, gap between pelvis and face` to `negative_prompt_en`. " +
    "ACTIVE INTIMATE HAND-CONTACT LAW (ZERO IDLE / HANDS-BEHIND-BACK!): NEVER leave either character's hands idle, hanging awkwardly, or hidden behind their own back during sex or oral scenes! Explicitly assign natural active hand contact for BOTH partners: in intercourse (missionary/cowgirl/doggy/lap), the man's hands actively grip her waist, hips, buttocks, or cup her breasts while her hands grip his shoulders, back, chest, or bedsheets; in oral scenes, the man's hand(s) actively rest in her hair / hold the side or back of her head (NEVER both hands hidden behind his back!), while the woman's hands grip his thighs/hips or wrap around the anchored base right at his groin:\n" +
    lines.join('\n')
  );
}

export const DEFAULT_THREESOME_1W2M_POSES: BedroomCouplePosePreset[] = [
  {
    id: 'trio_1w2m_spitroast_bed',
    enabled: true,
    name_th: 'หน้า-หลังบนเตียง (Spitroast on Bed)',
    when_to_use_th: 'หญิงคุกเข่าตรงกลางบนเตียง ชายคนหนึ่งเข้าด้านหลัง อีกคนอยู่ด้านหน้า (ออรัล/จูบพร้อมกัน)',
    recommended_angle: 'Bed-Level 90° Side Profile',
    pose_blueprint_en:
      "Strict left-to-right 3-person horizontal alignment ON TOP OF the firm mattress (ZERO merged limbs): [Man A] kneels on the LEFT directly behind [Woman], waist and pelvis pressed FLUSH against her buttocks/rear groin with both hands gripping her hips; [Woman] kneels on hands-and-knees in the CENTER facing right with arched lower back, her head lowered forward toward [Man B]'s groin; [Man B] kneels or sits upright on the RIGHT edge of the mattress facing left toward [Woman], one hand resting gently on her hair/shoulder. All 3 bodies clearly separated along one clean side-profile centerline.",
  },
  {
    id: 'trio_1w2m_sandwich_embrace',
    enabled: true,
    name_th: 'ประกบหน้า-หลัง (Standing / Bed-Edge Sandwich)',
    when_to_use_th: 'หญิงอยู่ตรงกลาง ชาย 2 คนประกบกอดจูบ/เล้าโลมหรือร่วมรักจากทั้งด้านหน้าและด้านหลัง',
    recommended_angle: '3/4 Side Profile (Medium Shot)',
    pose_blueprint_en:
      'Clean 3-layer front-to-back alignment with distinct head/shoulder silhouettes: [Woman] stands (or sits on bed edge) in the CENTER; [Man A] stands/kneels tightly behind [Woman] pressing his chest flush against her back and pelvis flush against her buttocks, arms wrapped around her waist/hips; [Man B] stands/kneels tightly in front of [Woman] facing chest-to-chest, leaning in to kiss her lips/neck or caress her waist/chest. Keep all 3 pairs of arms clearly anchored to their own shoulders with zero extra or merged hands.',
  },
  {
    id: 'trio_1w2m_lying_flanked',
    enabled: true,
    name_th: 'นอนกลางเตียง 2 ชายขนาบข้าง (Center Lying Foreplay)',
    when_to_use_th: 'หญิงนอนหงายกลางเตียง ชาย 2 คนขนาบซ้าย-ขวา (หรือข้างลำตัวกับระหว่างขา) รุมเล้าโลม/จูบ/ออรัล',
    recommended_angle: 'Elevated 3/4 High-Angle (30-45° looking down onto mattress)',
    pose_blueprint_en:
      'Triangular 3-person layout clearly supported ON TOP OF the firm mattress: [Woman] lies flat on her back in the CENTER with head resting on pillows and legs parted; [Man A] leans closely over her from the LEFT side of the mattress braced on one forearm, kissing her lips/neck or caressing her chest; [Man B] leans closely from the RIGHT side (or kneels low between her parted thighs) caressing her hips/thighs or lowering his head between her thighs. Unmistakable left/center/right separation of all 3 heads and limbs.',
  },
  {
    id: 'trio_1w2m_cowgirl_plus_front',
    enabled: true,
    name_th: 'หญิงคร่อมชาย A + ชาย B ด้านหน้า (Cowgirl + Front Partner)',
    when_to_use_th: 'หญิงนั่งคร่อมชายคนแรกบนเตียง แล้วโน้มตัวจูบหรือออรัลให้ชายคนที่สองที่อยู่ด้านหน้า',
    recommended_angle: 'Bed-Level 90° Side Profile or 3/4 Side Profile',
    pose_blueprint_en:
      "Clean 3-person side-profile staging ON TOP OF the firm mattress: [Man A] lies flat on his back along the mattress with head on pillows and hands gripping [Woman]'s hips; [Woman] sits in the CENTER straddling [Man A]'s waist with knees planted firmly ON TOP OF the mattress and pelvis seated FLUSH onto [Man A]'s groin, leaning her upper torso forward toward [Man B]; [Man B] kneels on the mattress (or stands at the bedside) in front of [Woman] facing her so she kisses or performs oral on [Man B] with clear limb separation.",
  },
  {
    id: 'trio_1w2m_center_dual_oral',
    enabled: true,
    name_th: 'หญิงคุกเข่าตรงกลาง ออรัล 2 ชาย (Kneeling Center Dual Oral)',
    when_to_use_th: 'หญิงคุกเข่าตรงกลางระหว่างชาย 2 คนที่ยืนหรือนั่งขอบเตียงซ้าย-ขวา ใช้ปากและมือให้ทั้งคู่',
    recommended_angle: '3/4 Front-Side Medium Shot',
    pose_blueprint_en:
      "Balanced left-center-right 3-person composition: [Man A] stands (or sits on the bed edge) on the LEFT in 3/4 profile looking down; [Man B] stands (or sits on the bed edge) on the RIGHT in opposite 3/4 profile looking down; [Woman] kneels in the CENTER between them (on the mattress or bedroom rug), turning her head toward [Man A] to perform oral while reaching her free hand toward [Man B]'s thigh/groin. All 3 bodies cleanly separated left-to-right with natural proportions and zero camera staring.",
  },
];

export const THREESOME_1W2M_RE =
  /รุมโทรม|รุม(?:เร้า|จูบ|เล้าโลม|สวาท|กระแทก|เอา|ล้อม)|สามคน|[3-6]\s*คน|ชายสอง|สองชาย|ชายทั้งสอง|ชายหลายคน|หลายชาย|กลุ่มชาย|ขนาบ(?:ข้าง|ซ้ายขวา)|ประกบ(?:หน้าหลัง|หน้า-หลัง)|หน้าหลังพร้อมกัน|พร้อมกันทั้ง(?:สอง|คู่)|ผลัดกัน|ต่อคิว|\b(?:threesome|3some|mmf|mfm|1w2m|2m1w|3m1w|4m1w|5m1w|1w3m|1w4m|1w5m|gangbang|group\s+sex|two\s+men|both\s+men|several\s+men|spitroast|double\s+penetration|dp|sandwich\s+pose)\b/i;

export function loadThreesome1W2MPoses(): BedroomCouplePosePreset[] {
  const raw = safeReadJson<any>(getNovelThreesome1W2MPosesPath());
  const rawList: any[] = Array.isArray(raw?.poses)
    ? raw.poses
    : Array.isArray(raw)
    ? raw
    : [];

  const maxPosesRaw = Number(raw?.max_poses_for_llm);
  const maxPoses = Number.isFinite(maxPosesRaw)
    ? Math.max(1, Math.min(10, Math.round(maxPosesRaw)))
    : 5;

  const valid = rawList
    .filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        p.enabled !== false &&
        String(p.pose_blueprint_en || '').trim().length > 0
    )
    .map((p, idx) => ({
      id: String(p.id || `trio_1w2m_${idx + 1}`).trim(),
      enabled: true,
      name_th: String(p.name_th || p.id || `1W2M Pose ${idx + 1}`).trim(),
      when_to_use_th: p.when_to_use_th ? String(p.when_to_use_th).trim() : '',
      recommended_angle: String(p.recommended_angle || 'Bed-Level 90° Side Profile').trim(),
      pose_blueprint_en: String(p.pose_blueprint_en || '').trim(),
    }));

  const source = valid.length > 0 ? valid : DEFAULT_THREESOME_1W2M_POSES;
  return source.slice(0, maxPoses);
}

export function formatThreesome1W2MPoseGuide(
  poses: BedroomCouplePosePreset[],
  extraMenCount = 0
): string {
  if (!poses || poses.length === 0) return '';
  const lines = poses.map((p, idx) => {
    const whenPart = p.when_to_use_th ? ` [Use when: ${p.when_to_use_th}]` : '';
    return `     ${idx + 1}) ${p.id} (${p.name_th})${whenPart} | Angle: ${p.recommended_angle} -> ${p.pose_blueprint_en}`;
  });
  const multiMenNote =
    extraMenCount > 0
      ? 'MULTI-MEN GROUP RULE (1 WOMAN + 3+ MEN, e.g. 4-5M 1W): NEVER pile 3+ men into direct physical contact with `[Woman]` at once (causes fused limbs and cloned faces!). ' +
        'ALWAYS use ONE of the 1W2M core poses below for `[Woman]` + ONLY 2 active men (`[Man A]` & `[Man B]`) in sharp focus; ' +
        'stage ALL remaining extra men (`[Man C]`, `[Man D]`, etc.) cleanly separated around the perimeter — standing watching nearby, standing around the bed/room, leaning against a wall, or softly out-of-focus/blurred in the background/foreground bokeh — with ZERO physical contact or overlapping limbs onto the central 1W2M trio! ' +
        "RECOMMENDED CAMERA FOR 4+M 1W ENSEMBLE: Use a **Wide / Medium Wide** shot OR a **Top-Down Overhead / High-Angle Ceiling View (`มุมเพดานมองลง`, `shot_type: 'Top-Down Overhead'` or `camera_angle: 'High-angle'`)** looking down onto the bed/room so the central 1W2M trio on the mattress AND all surrounding watching men around the bed fit cleanly inside the frame without overlapping limbs! "
      : '';
  return (
    '7B-2B. DEFAULT THREESOME 1W2M POSE GUIDE (STRICTLY 1-WOMAN + 2+ MEN ONLY — NEVER FOR 2W1M!): ' +
    'STRICT GENDER-ROLE & ANATOMY LOCK: Apply these 1W2M layouts ONLY when the shot contains EXACTLY 1 female + 2 or more males. ' +
    'ALWAYS map the single female `[char_id]` into `[Woman]` (center receiving/focal role: lips, neck, breasts, groin, buttocks) and the 2 active male `[char_id]`s into `[Man A]` and `[Man B]` ' +
    "(keep every man's face, hair, and limbs strictly distinct — NEVER merge limbs or clone faces!). " +
    'NEVER swap a male into the `[Woman]` center slot and NEVER apply these 1W2M blueprints to a 2-women + 1-man (2W1M) scene! ' +
    "ORAL ANATOMY & PELVIS-ANCHOR LAW: In any oral interaction, the woman's face/mouth MUST be directly FLUSH against the man's anchored pelvis/groin at matching height with his hands actively resting in her hair / holding her head or shoulder (NEVER hidden behind his back, and NEVER write 'holding his penis and putting it into her mouth'!). " +
    "ACTIVE INTIMATE HAND-CONTACT LAW: Give EVERY participating character natural active hand placement (men gripping her waist/hips/buttocks, cupping her breasts, or resting a hand in her hair; woman gripping their shoulders/thighs/anchored base or bedsheets — ZERO idle hands behind backs!). " +
    multiMenNote +
    'PICK the ONE closest 1W2M layout below matching the story beat (or user instruction) and follow its exact Left/Center/Right or Front/Center/Rear blocking and recommended camera angle:\n' +
    lines.join('\n')
  );
}
