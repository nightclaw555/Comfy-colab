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
      '- FRAME-WITHIN-FRAME / CONCEALED PEEKING (แอบมอง / แอบซ่อนหลังเสา-ประตู-ม่าน): Use whenever a character hides, peeks, eavesdrops, or observes secretly behind a pillar, wall corner, doorway, ajar door, curtain, blinds, or foliage. Prefer EITHER: (A) 2-Shot Cutaway (Shot 1: tight `Frame-within-Frame` front-edge close-up of the fully clothed observer peeking half-face/one eye past the pillar or doorframe toward off-frame; Shot 2: the target scene they are secretly watching); OR (B) 1-Shot Rear/OTS Peek where the foreground observer is cropped tightly from NECK-UP and HEAVILY OUT-OF-FOCUS in foreground bokeh (blurred back of head/hair, faint ear edge, clothed collar only — zero bare back/shoulders, zero face/gaze words) looking past the obstacle toward the sharply focused target along the SAME forward line-of-sight.',
      '- GOSSIP / WHISPERING / SOCIAL SCRUTINY (ชาวบ้านซุบซิบ / นินทา / สายตาเหยียดหยาม): Never line villagers up in a neat straight row or give unnamed extras sharp portrait faces or fake `[villager_1]` tags. Choose one cinematic pattern: (A) Foreground-blur gossip (blurred/silhouetted 2–3 person huddle leaning close with cupped hand, zero clear faces) framing the sharp focal character reacting in midground; (B) Over-the-Shoulder past the blurred back-of-head/shoulder of the focal character toward a soft-focus, backlit organic cluster of locals whispering together; or (C) Silhouette/Shadow cutaway of anonymous huddled figures under warm lantern/doorway backlight.',
      '- SPLIT-SCREEN PHONE CALLS (แบ่งซีน 2 ฝั่ง — ฉากคุยโทรศัพท์มือถือ): ONLY when two characters in `character_ids` are the two remote callers in DIFFERENT locations talking to EACH OTHER on mobile phones, use `shot_type: "Split-Screen"` divided cleanly down the exact center by ONE crisp thin vertical line into EXACTLY 2 panels (never 3 or 4) — LEFT PANEL showing one caller in their own location holding a smartphone to their ear, RIGHT PANEL showing the other caller in their own separate location holding a smartphone to their ear. CRITICAL EXCEPTION: If ONE character is on the phone with an off-screen 3rd person while another character in `character_ids` is physically present in the SAME room watching/beside them, NEVER use Split-Screen — frame them together in ONE normal single-frame shot (Medium Shot / Two-Shot / OTS).',
      '- CLOSE-UP / EXTREME CLOSE-UP (ECU) / MACRO DETAIL (ซูมใกล้ / เจาะสีหน้า-มือ-ปาก — ใช้เฉพาะจุดพีค ไม่ใช้พร่ำเพรื่อ!): Use SPARINGLY (max ~10-15% of shots) ONLY for intense facial emotions/reactions (shock, tears, fear, suppressed moan on face), symbolic emotional gestures (a clenched fist in anger, fingers gripping bedsheets), or anticipatory sensual tension (lips parting just before a kiss/touch). NEVER overuse Close-up/ECU for routine dialogue or body actions, and NEVER use Close-up/ECU/Macro Detail to zoom clinically into genitals or penetration (unartistic!) — frame lovemaking/intimate action artistically in Medium Shot or Medium Wide showing full body language, lighting, and atmosphere.',
      '- HIGH-ANGLE / TOP-DOWN OVERHEAD (มุมกด / มุมเพดานมองลง): Use ONLY when a character is vulnerable, powerless, trapped, overwhelmed, defeated, judged, lying exhausted/helpless on a bed or floor, or when an overhead view meaningfully reveals spatial isolation or geometry.',
      '- LOW-ANGLE / WORM\'S-EYE (มุมเสย / งัดขึ้น): Use ONLY when a character asserts dominance, authority, intimidation, menace, heroic resolve, or emotional triumph — looking UP at them to make them feel imposing or towering.',
      '- EYE-LEVEL (ระดับสายตา): Default empathetic perspective when characters are on equal footing.',
      '- DUTCH ANGLE (กล้องเอียง): Use sparingly ONLY for sudden psychological disorientation, vertigo, panic, or betrayal.',
      '- EMOTIONAL ARC & PACING: Match shot progression to the scene\'s emotional curve (e.g., Wide to orient -> Medium/OTS as tension builds -> Close-up/ECU at the emotional peak -> Wide or High-Angle for quiet aftermath). Never insert gimmicky angles that contradict the mood.',
    ].join('\n'),
    is_builtin: true,
  },
];
