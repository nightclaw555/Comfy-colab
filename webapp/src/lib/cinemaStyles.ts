import { NovelCinemaStyle } from '../types';

export const DEFAULT_CINEMA_STYLE_ID = 'classic_balanced';

export const DEFAULT_CINEMA_STYLES: NovelCinemaStyle[] = [
  {
    id: 'classic_balanced',
    name: '🎥 กำกับภาพยนตร์ตามอารมณ์เรื่อง',
    director_ref: 'Emotion-Driven Cinema Direction',
    description_th:
      'เลือกขนาดภาพและมุมกล้องตามอารมณ์และอำนาจของตัวละครในนิยายจริง ไม่สุ่มมุม — มุมกว้างเมื่อเปิดฉาก/โดดเดี่ยว, มุมกลาง-ข้ามไหล่เมื่อสนทนา, ซูมใกล้/ECU เฉพาะจุดพีคทางอารมณ์, มุมกด (เพดาน) เมื่ออ่อนแอ/ถูกกดดัน, มุมเสย (งัดขึ้น) เมื่อมีอำนาจ/น่าเกรงขาม',
    default_artistic_ratio: 0,
    preferred_inserts: [],
    shot_grammar_prompt: [
      'Directing Style: Emotion-Driven Cinema Direction (Every camera distance and angle MUST be motivated by the novel\'s emotional beat and character power dynamics — NEVER randomize angles).',
      '- WIDE / EXTREME WIDE (มุมกว้าง / เปิดฉาก): Use ONLY when establishing a new location, revealing architectural/landscape grandeur, framing 4+ characters together, or visually emphasizing loneliness, emotional distance, or a small vulnerable figure dwarfed by their surroundings.',
      '- MEDIUM / TWO-SHOT / OVER-THE-SHOULDER (มุมกลาง / ข้ามไหล่): Use for natural physical actions, grounded movement, and back-and-forth dialogue where spatial relationship and eye-line between characters carry the scene. CRITICAL OTS RULE: Over-the-Shoulder is a 2-person camera viewpoint looking past ONE EXISTING character\'s blurred back-of-head/shoulder (strictly seen from behind — ZERO face, eyes, tears, or expression for that foreground person) toward the OTHER character\'s sharp visible face; NEVER add an extra unnamed 3rd foreground shoulder, and if BOTH characters\' facial expressions must be seen at once, use a Medium Close-up / Close-up Two-Shot instead of Over-the-Shoulder.',
      '- FRAME-WITHIN-FRAME / CONCEALED PEEKING (แอบมอง / แอบซ่อนหลังเสา-ประตู-ม่าน): Use whenever a character hides, peeks, eavesdrops, or observes secretly behind a pillar, wall corner, doorway, ajar door, curtain, blinds, or foliage. Peeking shots do NOT need to show the observer\'s face — showing only a subtle partial cue (back of head/hair, faint edge of one ear, blurred shoulder, or dark edge silhouette) immediately signals secret observation and unlocks rear-view head reference (`__head_back.png`). Order Z-depth strictly CLOSEST-TO-LENS -> FARTHEST in positive visual language (describe the real obstacle color, material, and natural room shading; never describe a fake black bar): (1) full-height solid foreground obstacle -> (2) observer tucked right behind its edge from rear/back-3/4 view (back of head, ear edge, blurred shoulder; zero face/gaze words) -> (3) open spatial depth gap -> (4) target/pair smaller along the SAME forward line-of-sight in midground/background, unaware.',
      '- GOSSIP / WHISPERING / SOCIAL SCRUTINY (ชาวบ้านซุบซิบ / นินทา / สายตาเหยียดหยาม): Never line villagers up in a neat straight row or give unnamed extras sharp portrait faces or fake `[villager_1]` tags. Choose one cinematic pattern: (A) Foreground-blur gossip (blurred/silhouetted 2–3 person huddle leaning close with cupped hand, zero clear faces) framing the sharp focal character reacting in midground; (B) Over-the-Shoulder past the blurred back-of-head/shoulder of the focal character toward a soft-focus, backlit organic cluster of locals whispering together; or (C) Silhouette/Shadow cutaway of anonymous huddled figures under warm lantern/doorway backlight.',
      '- SPLIT-SCREEN PHONE CALLS (แบ่งซีน 2 ฝั่ง — ฉากคุยโทรศัพท์มือถือ): Whenever two characters in different locations talk on mobile phones, use `shot_type: "Split-Screen"` divided cleanly down the center by a crisp thin vertical line — LEFT PANEL showing one caller in their own location holding a smartphone to their ear, RIGHT PANEL showing the other caller in their own separate location holding a smartphone to their ear — so the viewer clearly sees who is talking to whom without impossibly placing both characters in the same room.',
      '- CLOSE-UP / EXTREME CLOSE-UP (ECU) / MACRO DETAIL (ซูมใกล้ / เจาะตา-ปาก-มือ): Use ONLY at genuine emotional peaks, quiet realizations, hidden tension, shock, heartbreak, intimacy, or a decisive micro-gesture/key prop explicitly described in the novel (e.g., trembling fingers, welling tears, clenched fist, whispered line). NEVER zoom in randomly during neutral exposition.',
      '- HIGH-ANGLE / TOP-DOWN OVERHEAD (มุมกด / มุมเพดานมองลง): Use ONLY when a character is vulnerable, powerless, trapped, overwhelmed, defeated, judged, lying exhausted/helpless on a bed or floor, or when an overhead view meaningfully reveals spatial isolation or geometry.',
      '- LOW-ANGLE / WORM\'S-EYE (มุมเสย / งัดขึ้น): Use ONLY when a character asserts dominance, authority, intimidation, menace, heroic resolve, or emotional triumph — looking UP at them to make them feel imposing or towering.',
      '- EYE-LEVEL (ระดับสายตา): Default empathetic perspective when characters are on equal footing.',
      '- DUTCH ANGLE (กล้องเอียง): Use sparingly ONLY for sudden psychological disorientation, vertigo, panic, or betrayal.',
      '- EMOTIONAL ARC & PACING: Match shot progression to the scene\'s emotional curve (e.g., Wide to orient -> Medium/OTS as tension builds -> Close-up/ECU at the emotional peak -> Wide or High-Angle for quiet aftermath). Never insert gimmicky angles that contradict the mood.',
    ].join('\n'),
    is_builtin: true,
  },
];
