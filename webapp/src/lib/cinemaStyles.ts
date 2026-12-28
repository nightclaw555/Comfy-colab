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
      '- MEDIUM / TWO-SHOT / OVER-THE-SHOULDER (มุมกลาง / ข้ามไหล่): Use for natural physical actions, grounded movement, and back-and-forth dialogue where spatial relationship and eye-line between characters carry the scene.',
      '- FRAME-WITHIN-FRAME / CONCEALED PEEKING (แอบมอง / แอบซ่อนหลังเสา-ประตู-ม่าน): Use whenever a character hides, peeks, eavesdrops, or observes secretly behind a pillar, wall corner, doorway, curtain, blinds, or foliage. Place the blocking obstacle in the CLOSE FOREGROUND (dark/out-of-focus vertical edge filling 35-50% of one side, or both sides for a narrow gap) so it physically cuts across and hides half the character\'s torso/shoulder/face; NEVER start with an unobstructed shot saying only "hidden behind".',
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
