import {
  LlmProviderMode,
  MangaSubStyle,
  NormalImageEngine,
  NsfwImageEngine,
  PromptDetailLevel,
  PromptIntensity,
  PromptLighting,
  PromptPlusStyle,
  StoryboardPanel,
  StoryboardPromptFormat,
  TaskMode,
  VideoReferenceMode,
} from '../types';

export interface LlmModelPreset {
  id: string;
  label: string;
  badge: string;
  supportsVision: boolean;
  priceNote: string;
}

export const OPENROUTER_PRESET_MODELS: LlmModelPreset[] = [
  {
    id: 'thedrummer/cydonia-24b-v4.1',
    label: 'Cydonia 24B v4.1 (NSFW + Storyboard)',
    badge: 'แนะนำ',
    supportsVision: false,
    priceNote: '$0.30/$0.50 per 1M',
  },
  {
    id: 'cognitivecomputations/dolphin-mistral-24b-venice-edition',
    label: 'Venice Uncensored (Dolphin 24B)',
    badge: 'Uncensored',
    supportsVision: false,
    priceNote: '$0.20/$0.90 per 1M',
  },
  {
    id: 'thedrummer/skyfall-36b-v2',
    label: 'Skyfall 36B v2 (บรรยายละเอียดมาก)',
    badge: '36B Pro',
    supportsVision: false,
    priceNote: '$0.55/$0.80 per 1M',
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    label: 'Qwen4 35B A3B (อ่านรูป Vision ได้)',
    badge: '👁️ Vision',
    supportsVision: true,
    priceNote: '$0.06/$0.36 per 1M',
  },
  {
    id: 'nousresearch/hermes-4-405b',
    label: 'Hermes 4 405B (ฉลาดสุด/Storyboard ซับซ้อน)',
    badge: '405B',
    supportsVision: false,
    priceNote: '$1.00/$3.00 per 1M',
  },
  {
    id: 'gryphe/mythomax-l2-13b',
    label: 'MythoMax L2 13B (ประหยัดสุด)',
    badge: 'Budget',
    supportsVision: false,
    priceNote: '$0.08/$0.11 per 1M',
  },
];

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'gemma4:12b';

export function isOllamaEndpoint(url?: string): boolean {
  const u = (url || '').trim().toLowerCase();
  if (!u) return false;
  return u.includes(':11434') || u.includes('ollama');
}

export function pickPreferredOllamaModel(models?: string[], currentModel?: string): string {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (currentModel && list.includes(currentModel)) return currentModel;
  const gemma4 = list.find((m) => m.toLowerCase().includes('gemma4'));
  if (gemma4) return gemma4;
  if (list.length > 0) return list[0];
  return currentModel && !currentModel.includes('qwen4-35b') ? currentModel : DEFAULT_OLLAMA_MODEL;
}

export function formatOllamaModelLabel(modelId?: string): string {
  const raw = (modelId || '').trim();
  if (!raw) return DEFAULT_OLLAMA_MODEL;
  const lower = raw.toLowerCase();
  if (lower.includes('gemma4')) {
    if (lower.includes('uncensored')) return 'Gemma4 Uncensored';
    return 'Gemma4 Official';
  }
  return raw;
}

export function formatColabModelLabel(modelId?: string): string {
  const raw = (modelId || '').trim().split('/').pop() || '';
  if (!raw) return 'Colab LLM';
  const lower = raw.toLowerCase();
  if (lower.includes('gemma4-26b') || lower.includes('gemma-4-26b')) return 'Gemma4 26B-A4B';
  if (lower.includes('gemma4-31b') || lower.includes('gemma-4-31b')) return 'Gemma4 31B';
  if (lower.includes('gemma4-12b') || lower.includes('gemma-4-12b')) return 'Gemma4 12B';
  if (lower.includes('muse-glimmer-1.5-30b') || lower.includes('muse-glimmer-1_5-30b')) return 'Muse Glimmer 1.5 30B';
  if (lower.includes('qwen4-35b')) return 'Qwen4 35B-A3B';
  return raw
    .replace(/-uncensored/gi, '')
    .replace(/-heretic/gi, '')
    .replace(/-unbound/gi, '')
    .trim() || 'Colab LLM';
}

export function modelSupportsVision(
  providerMode: LlmProviderMode,
  modelId?: string,
  sidecarVisionEnabled?: boolean
): boolean {
  if (providerMode === 'colab_local') {
    return sidecarVisionEnabled !== false;
  }
  if (providerMode === 'custom_api') {
    return true;
  }
  const m = (modelId || '').toLowerCase();
  if (providerMode === 'ollama_local') {
    return /gemma4|gemma3|llava|vl|vision|minicpm-v|qwen3\.5|qwen3-vl|qwen4|llama3\.2-vision|pixtral|mistral-small/.test(m);
  }
  const preset = OPENROUTER_PRESET_MODELS.find((p) => p.id.toLowerCase() === m);
  if (preset) return preset.supportsVision;
  return /qwen4|gemma4|vl|vision|gpt-4o|gemini|claude-3|mistral-small-3|mistral-small-2603/.test(m);
}

export interface LlmMessageContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | LlmMessageContentPart[];
}

export interface ExpandPromptParams {
  inputText: string;
  style: PromptPlusStyle;
  detailLevel: PromptDetailLevel;
  intensity: PromptIntensity;
  lighting: PromptLighting;
  mangaSubStyle?: MangaSubStyle;
  taskMode?: TaskMode;
  normalImageEngine?: NormalImageEngine;
  nsfwImageEngine?: NsfwImageEngine;
  videoRefMode?: VideoReferenceMode;
  hasReferenceImage?: boolean;
  hasReferenceVideo?: boolean;
  referenceImageBase64?: string;
  useVision?: boolean;
}

export interface ExpandPromptResult {
  expandedPrompt: string;
  audioPrompt: string;
  negativePrompt: string;
  thaiSummary: string;
  rawText: string;
}

export interface StoryboardGenerateParams {
  thaiPlot: string;
  panelCount: number;
  style: PromptPlusStyle;
  intensity: PromptIntensity;
  lighting: PromptLighting;
  mangaSubStyle?: MangaSubStyle;
  taskMode?: TaskMode;
  normalImageEngine?: NormalImageEngine;
  nsfwImageEngine?: NsfwImageEngine;
  videoRefMode?: VideoReferenceMode;
  promptFormat?: StoryboardPromptFormat;
  hasReferenceImage?: boolean;
  referenceImageBase64?: string;
  useVision?: boolean;
  existingCharacterBible?: string;
}

export function extractMotionOnlyFromSixSection(visualPrompt: string): string {
  if (!visualPrompt) return '';
  const match = visualPrompt.match(
    /(?:^|\n)\s*(?:6\.\s*)?(?:Motion\s*&\s*Performance|Motion|Pose\s*&\s*Expression)\s*:\s*([\s\S]+?)(?=\n\s*(?:\d+\.\s*)?[A-Za-z][A-Za-z\s&]+:|$)/i
  );
  return match?.[1]?.trim() || '';
}

export interface StoryboardGenerateResult {
  title: string;
  characterBible: string;
  panels: StoryboardPanel[];
  rawText: string;
}

export function normalizeLlmBaseUrl(llmEndpoint: string): string {
  const clean = (llmEndpoint || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  return clean.replace(/\/v1\/chat\/completions$/i, '').replace(/\/v1$/i, '');
}

export async function resizeImageDataUrl(
  dataUrl: string,
  maxDim: number = 768,
  quality: number = 0.82
): Promise<string> {
  if (typeof window === 'undefined' || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const targetW = Math.max(64, Math.round(w * scale));
        const targetH = Math.max(64, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function getLightingDirective(lighting: PromptLighting): string {
  switch (lighting) {
    case 'everyday_indoor':
      return 'ordinary practical indoor ceiling downlights and soft ambient room bounce, flat neutral ungraded Rec.709 everyday color tone, soft natural shadow falloff, authentic everyday white balance, subtle real-camera exposure softness, strictly NO dramatic rim light, NO teal-and-orange cinematic color grading, NO glossy beauty softbox sheen';
    case 'natural':
      return 'soft natural window/daylight illumination, authentic realistic shadows, organic color temperature';
    case 'golden_hour':
      return 'warm golden hour sunlight, rich amber rim lighting, soft sun flare, glowing skin highlights';
    case 'neon_night':
      return 'moody night atmosphere, glowing cyan and magenta neon reflections, wet surface specular highlights, high contrast';
    case 'chiaroscuro':
      return 'dramatic chiaroscuro studio lighting, deep sculpted shadows, crisp rim light tracing silhouette contours';
    case 'studio_softbox':
      return 'high-end beauty softbox key light, balanced fill, clean specular skin sheen, commercial editorial polish';
    default:
      return 'choose the most evocative, realistic lighting that matches the scene mood and time of day';
  }
}

function getIntensityDirective(intensity: PromptIntensity, style: PromptPlusStyle): string {
  if (intensity === 'sfw') {
    return 'Keep content tastefully artistic and non-explicit, focusing on elegance, fashion, mood, and storytelling.';
  }
  if (intensity === 'sensual') {
    return 'Sensual, alluring, intimate boudoir/glamour aesthetic; emphasize seductive expression, body curves, fabric drape, skin texture, and evocative mood without crude wording.';
  }
  if (style === 'manga_comic') {
    return 'Uncensored adult/mature manga/ecchi visual storytelling when requested by user; describe anatomy, poses, clothing state, facial arousal/emotion, and dramatic framing vividly and faithfully.';
  }
  return 'Uncensored photorealistic adult/NSFW prompt when requested by user; describe anatomy, skin texture/pores, intimate pose, fabric/nudity details, moisture/perspiration, and passionate facial expression vividly and tastefully in natural photographic prose (avoid spammy tag lists).';
}

function getMangaDirective(sub?: MangaSubStyle): string {
  switch (sub) {
    case 'seinen_bw':
      return 'Japanese seinen manga style, crisp ink lineart, dramatic screentone shading, expressive hatching, monochrome black and white with deep ink contrast, comic panel composition.';
    case 'webtoon_color':
      return 'High-budget Korean webtoon / manhwa full-color digital illustration, cel-shaded skin gradients, luminous rim lighting, clean crisp lineart, vertical cinematic framing.';
    case 'anime_25d':
      return 'Semi-realistic 2.5D anime illustration, painterly subsurface skin shading, expressive detailed eyes, rich atmospheric depth of field, cinematic anime movie still.';
    case 'dark_fantasy_comic':
      return 'Dark fantasy graphic novel illustration, moody heavy ink shadows, textured brushwork, intense dramatic perspective, cinematic color grading.';
    default:
      return 'Detailed Japanese manga / webtoon illustration with clear composition, lighting, and expressive character acting.';
  }
}

function getReferenceTagInstruction(params: {
  hasReferenceImage?: boolean;
  taskMode?: TaskMode;
  normalImageEngine?: NormalImageEngine;
  nsfwImageEngine?: NsfwImageEngine;
  videoRefMode?: VideoReferenceMode;
}): string {
  if (!params.hasReferenceImage) return '';
  if (
    (params.taskMode === 'nsfw_image' && params.nsfwImageEngine !== 'minimax_4k_nsfw') ||
    (params.taskMode === 'image_gen' && params.normalImageEngine === 'qwen21')
  ) {
    return 'IMPORTANT: A reference image is attached for Qwen-Image 2.1. Naturally include `<image1>` when referring to the main character/subject (e.g., "Using <image1> as the character reference, ..."). Explicitly preserve the EXACT face, hair, natural body build, and proportional bust/body scale from `<image1>` — NEVER add exaggerated bust/curve hype words ("huge breasts", "massive bust", "voluptuous") that distort proportions away from the reference. Describe the new outfit, pose, expression, lighting, and background clearly while preserving identity and body consistency.';
  }
  if (params.taskMode === 'image_gen' || params.nsfwImageEngine === 'minimax_4k_nsfw') {
    return 'IMPORTANT: A reference image is attached for MiniMax I2I. Include `<Picture 1>` naturally when referring to the reference subject/scene, and explicitly preserve their exact face, hair, and natural true-to-reference body & bust proportions without exaggeration.';
  }
  if (params.videoRefMode === 'r2v_character_ref') {
    return 'IMPORTANT: A character reference image is attached for MiniMax-H3 Reference-to-Video (R2V, NOT pixel-locked first frame). Naturally include `<Picture 1>` when identifying the person (e.g., "Use <Picture 1> as the character reference...") to preserve exact face, hair, and natural body proportions, while describing full-body continuous motion, posture, camera perspective, and scene freely right from frame 1.';
  }
  return 'A first-frame reference image is attached for Image-to-Video. Describe continuous whole-body motion, subtle weight transfer, breathing, expression evolution, secondary cloth/hair inertia, and organic handheld camera drift starting seamlessly from the reference image.';
}

export function isVideoPromptMode(style: PromptPlusStyle, taskMode?: TaskMode): boolean {
  if (taskMode === 'tiktok' || taskMode === 'nsfw_motion' || taskMode === 'music_video') {
    return true;
  }
  if (taskMode === 'image_gen' || taskMode === 'nsfw_image') {
    return false;
  }
  return style === 'cinematic_video' || style === 'candid_natural_video';
}

function getDetailWordRange(detail: PromptDetailLevel): string {
  if (detail === 'concise') return '85-125 words';
  if (detail === 'ultra') return '195-285 words';
  return '130-195 words';
}

export function buildExpandMessages(params: ExpandPromptParams): LlmMessage[] {
  const isVideo = isVideoPromptMode(params.style, params.taskMode);
  const isVideoMotionRef = isVideo && Boolean(params.hasReferenceVideo);
  const isVideoLockedRef =
    isVideo &&
    !isVideoMotionRef &&
    Boolean(params.hasReferenceImage) &&
    params.videoRefMode !== 'r2v_character_ref';
  const isVideoR2vRef =
    isVideo &&
    !isVideoMotionRef &&
    Boolean(params.hasReferenceImage) &&
    params.videoRefMode === 'r2v_character_ref';

  const detailRange = getDetailWordRange(params.detailLevel);
  const lightingRule = getLightingDirective(params.lighting);
  const intensityRule = getIntensityDirective(params.intensity, params.style);
  const refTagRule = isVideoMotionRef
    ? params.hasReferenceImage
      ? 'IMPORTANT: Both a character reference image (`<Picture 1>`) AND a reference motion video are attached. Reference `<Picture 1>` in Section 1 (Subject) to lock exact face, hair, skin tone, and natural body proportions.'
      : 'IMPORTANT: A reference motion video is attached. Defer ALL movement, choreography, posture changes, and timing to the reference video.'
    : getReferenceTagInstruction(params);

  const mediaDirective = !isVideo
    ? 'TARGET OUTPUT MEDIA: STILL IMAGE (single frozen frame, NOT a video). Describe composition, static pose/stance, facial expression, outfit, environment, lighting, and camera framing. Do NOT describe temporal motion sequences; set "audioPrompt" to "".'
    : isVideoMotionRef
    ? [
        'TARGET OUTPUT MEDIA: TELA REFERENCE-VIDEO GENERATION (audio: forced, locked to the attached reference video).',
        'STRICT 6-SECTION STRUCTURE: Write `expandedPrompt` formatted with these exact 6 labeled sections separated by blank lines:',
        '1. Subject: Describe the character identity, face, hair, and natural body proportions (if a reference image is attached, start with `Use <Picture 1> as the character reference...`).',
        '2. Outfit: Describe the exact clothing, fabric texture, fit, and accessories.',
        '3. Setting: Describe the background environment, architecture, and props.',
        '4. Lighting: Describe natural/practical lighting direction, color tone, and shadows.',
        '5. Camera: Describe framing, shot scale, lens feel, and aspect-appropriate composition that matches the reference video.',
        '6. Motion & Performance: Explicitly state that the character follows the exact motion, choreography, posture transitions, timing, and rhythm of the attached reference video, with natural hair/cloth inertia and subtle lifelike facial expression.',
        'CRITICAL ANTI-CONFLICT RULE: DO NOT invent, narrate, or override specific dance moves, arm/hand gestures, spins, steps, hip/shoulder choreography, or custom motion sequences in ANY section! Let the reference video drive 100% of the motion and timing.',
        'AUDIO RULE: Set "audioPrompt" to "" (empty string) because Tela uses `audio: forced` to lock directly to the reference video audio track.',
      ].join('\n')
    : isVideoLockedRef
    ? [
        'TARGET OUTPUT MEDIA: VIDEO CLIP WITH EXISTING REFERENCE IMAGE (Image-to-Video / First-Frame Reference).',
        'CRITICAL SCENE & LIGHTING PRESERVATION RULE: The scene, background environment, props, subject appearance, outfit, and lighting are ALREADY defined and locked by the reference image. DO NOT redefine, re-describe, or invent a new scene, background, outfit, or lighting setup.',
        'PHYSICS & NATURAL MOTION FOCUS: Focus exclusively on bringing the existing image to life with realistic physical dynamics and natural movement starting seamlessly from frame 1:',
        '1) Natural human/character kinematics: coupled whole-body micro-motion across every frame (natural chest/ribcage breathing, subtle weight shift through hips/knees/feet, relaxed shoulder and neck counter-balance, organic eye blinking and gaze shifts, natural facial micro-expressions, realistic limb/hand movement with natural momentum and ease-in/ease-out — never stiff or robotic).',
        '2) Object & secondary physics: natural gravity, inertia, momentum, and air resistance on hair strands, fabric folds/drape, straps, liquids/water, curtains, foliage, dust/steam, plus realistic physical contact and interaction with objects/surfaces in the scene (e.g. weight depression on cushions, props shifting naturally when touched).',
        '3) Organic camera: keep camera movement subtle and natural (gentle handheld breathing or smooth subtle drift) without altering the existing scene or lighting.',
      ].join('\n')
    : isVideoR2vRef
    ? 'TARGET OUTPUT MEDIA: VIDEO CLIP WITH CHARACTER REFERENCE (Reference-to-Video / R2V). Preserve the character identity (`<Picture 1>`) and focus strongly on realistic whole-body kinematics, natural physics (gravity, momentum, weight transfer, hair/cloth inertia), natural interaction with scene objects, and matching `audioPrompt`. Only describe setting/lighting if the user idea asks for a specific new environment — do not override with unnecessary artificial lighting.'
    : 'TARGET OUTPUT MEDIA: VIDEO CLIP (Text-to-Video, no reference image). Establish the scene, subject, lighting, camera choreography, continuous whole-body motion, realistic physics (gravity, momentum, cloth/hair/object inertia), and matching `audioPrompt`.';

  let styleSpec = '';
  if (isVideoMotionRef) {
    styleSpec =
      'Target engine: Tela Engine MiniMax-H3 Reference-to-Video with forced reference audio. Produce a clean, consistent 6-section English prompt (Subject / Outfit / Setting / Lighting / Camera / Motion & Performance). Preserve exact subject identity and clothing without inventing or describing specific dance moves or custom choreography.';
  } else if (isVideoLockedRef) {
    if (params.style === 'candid_natural_video') {
      styleSpec =
        'Target engine: MiniMax-H3 Natural Everyday Realism Video + Audio (from existing first frame). Focus on ONE grounded, physically coherent action over 3-5 seconds with coupled whole-body micro-motion, natural cloth/hair/object inertia, subtle handheld camera breathing, and authentic everyday `audioPrompt` (room tone, breathing, soft footsteps, cloth rustle, object foley — no cinematic score). Do NOT re-specify lens, color grading, lighting, or background details already in the reference image.';
    } else {
      styleSpec =
        'Target engine: MiniMax-H3 Audio-Video Generator (from existing first frame). Write vivid continuous motion prose focusing on natural character movement, limb/expression dynamics, realistic cloth/hair/water/object physics, subtle organic camera movement, AND a matching rich `audioPrompt` (ambient room tone, foley sounds, breathing/footsteps). Do NOT redefine the scene, background, outfit, or lighting already present in the reference image.';
    }
  } else if (params.style === 'nsfw_photo') {
    styleSpec =
      'Target engine: Photorealistic Diffusion / Qwen-Image 2.1 / MiniMax. Write rich photographic English prose covering: (1) exact subject spatial blocking (left/right/foreground/midground), grounded standing/sitting/lying stance, torso orientation, clear arm/hand/leg placement, natural anatomy, relative height & scale when multiple people appear, facial expression & gaze; (2) specific clothing/lingerie/nudity textures & fit; (3) skin pores, subsurface sheen, hair strands; (4) detailed environment/background props; (5) lighting direction/color, camera lens (e.g., 85mm f/1.4, medium format), shallow depth of field.';
  } else if (params.style === 'manga_comic') {
    styleSpec = `Target engine: Manga/Comic Illustration. ${getMangaDirective(params.mangaSubStyle)} Cover camera angle, explicit character spatial placement (left/right/foreground/midground), grounded standing/sitting stance, exact torso/arm/hand/leg poses, consistent relative heights & body proportions when multiple characters appear, facial acting/expression, outfit/folds, background architecture/props, atmospheric effects (speed lines, dust, steam, rain), and lighting contrast.`;
  } else if (params.style === 'candid_natural_video') {
    styleSpec =
      'Target engine: MiniMax-H3 Natural Everyday Realism Video + Audio. CRITICAL ANTI-AI AESTHETIC: Write natural candid smartphone video prose (26-35mm eye-level lens, deep focus f/5.6-f/8 where background objects remain naturally legible rather than melted into shallow bokeh, ordinary ungraded Rec.709 color tone, flat realistic practical indoor/daylight exposure, subtle consumer camera sensor softness, natural unretouched skin, everyday imperfect background details — strictly avoid "cinematic", "8K", "volumetric rim light", "teal and orange", or "editorial studio polish"). CRITICAL CONTINUOUS FULL-BODY KINEMATIC CHAIN: Never leave the torso, shoulders, or background frozen while only one limb moves. Explicitly describe coupled whole-body micro-motion happening continuously across every frame — natural ribcage/chest breathing, subtle weight shift through hips and knees, relaxed shoulder and neck counter-balance, organic eye blinking and subtle gaze shifts, realistic hair strand inertia and fabric creases shifting with body movement, PLUS tiny organic handheld smartphone camera breathing/micro-parallax. Focus on ONE grounded, physically coherent action over 3-5 seconds without impossible fast hand/limb blur. Generate a matching authentic everyday `audioPrompt` (realistic room tone, subtle breathing, soft footsteps, cloth rustle, natural unedited microphone ambience, no cinematic background score).';
  } else if (params.style === 'candid_natural_photo') {
    styleSpec =
      'Target engine: Natural Candid Keyframe Photography (Qwen-Image 2.1 / MiniMax-H3-Image) optimized as an ultra-realistic starting frame for video. CRITICAL ANTI-AI AESTHETIC: Casual eye-level smartphone snapshot feel, 28mm wide lens, deep focus (f/5.6, background furniture/walls/everyday objects naturally clear without artificial bokeh), ordinary practical indoor ceiling/window lighting, neutral ungraded everyday Rec.709 colors, natural skin texture with slight ambient shadow noise (never airbrushed or glossy), authentic cotton/denim fabric folds, grounded natural body posture and proportions, and realistic ordinary background details. Strictly avoid cinematic grading, rim light, or commercial studio polish.';
  } else if (params.style === 'cinematic_video') {
    styleSpec =
      'Target engine: MiniMax-H3 Audio-Video Generator. Write vivid continuous motion prose: camera movement (dolly, tracking, orbit, slow push-in), explicit starting stance/spatial blocking & clear character movement/limb motion/expressions with accurate relative body proportions, natural cloth/hair/water physics, lighting evolution, AND generate a matching rich `audioPrompt` describing ambient room tone, foley sounds, breathing/footsteps, and subtle soundtrack.';
  } else {
    styleSpec =
      'Target engine: 4K Commercial / Editorial Photography. Write ultra-sharp commercial prompt prose covering subject styling, exact standing/sitting stance, spatial placement, limb/hand posture, accurate body proportions & relative heights when multiple subjects appear, surface materials, studio/environmental lighting, reflections, depth of field, and medium-format 100MP clarity.';
  }

  const lightingInstruction = isVideoLockedRef
    ? 'Lighting rule: DO NOT specify, alter, or add lighting descriptions — preserve the exact lighting already present in the reference image.'
    : isVideoR2vRef && params.lighting === 'auto'
    ? ''
    : `Lighting direction: ${lightingRule}.`;

  const visionInstruction =
    params.useVision && params.referenceImageBase64
      ? isVideoLockedRef
        ? 'A first-frame reference image is attached. Inspect the people, clothing, and objects in the frame ONLY to animate them accurately (which hair, fabric, objects, or limbs should move and interact with realistic physics). Do NOT waste words re-describing static background, outfit, or lighting already visible in the image.'
        : 'An image is provided. Inspect the subject (face, hair, skin tone, physique, outfit, setting) carefully and weave matching visual continuity details into the prompt.'
      : '';

  const thaiSummaryInstruction = isVideoMotionRef
    ? '  "thaiSummary": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าจัดโครงสร้าง Prompt แบบ 6-Section และล็อกการเคลื่อนไหว/เสียงตามคลิปอ้างอิงอย่างไร (โดยไม่เขียนท่าเต้นทับ)"'
    : isVideoLockedRef
    ? '  "thaiSummary": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าเพิ่มการขยับตัว ความสมจริงทางฟิสิกส์ และปฏิสัมพันธ์กับวัตถุในฉากอะไรบ้าง (โดยคงฉากและแสงเดิมตามภาพอ้างอิง)"'
    : isVideo
    ? '  "thaiSummary": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าขยายการเคลื่อนไหว ฟิสิกส์ มุมกล้อง แสง และฉากอะไรเพิ่มเข้าไปบ้าง"'
    : '  "thaiSummary": "สรุปสั้นๆ ภาษาไทย 1-2 ประโยคว่าขยายแสง อารมณ์ ชุด และฉากอะไรเพิ่มเข้าไปบ้าง"';

  const detailInstruction = isVideoMotionRef
    ? 'Detail length for expandedPrompt: concise, crisp 6-section structure (~110-185 words total). Use the exact headings: Subject:, Outfit:, Setting:, Lighting:, Camera:, Motion & Performance:.'
    : `Detail length for expandedPrompt: ${detailRange} of vivid descriptive English (no filler labels like "Subject:" inside the prompt itself). Whenever 2+ people appear, clearly specify each person's frame placement (left/right/foreground/midground), grounded stance/posture, arm/hand/leg positions, and consistent relative height/scale so proportions never distort.`;

  const systemPrompt = [
    'You are an elite AI Art Director, Cinematographer, and Prompt Engineer.',
    'The user will provide a brief idea (often in Thai or mixed Thai/English). Understand every nuance, cultural context, and intent accurately.',
    mediaDirective,
    styleSpec,
    detailInstruction,
    lightingInstruction,
    intensityRule,
    refTagRule,
    visionInstruction,
    'Return ONLY valid JSON with these exact keys (no markdown fences, no commentary):',
    '{',
    '  "expandedPrompt": "Rich English prompt ready for generation",',
    `  "audioPrompt": "${isVideo && !isVideoMotionRef ? 'English sound/foley/ambience prompt matching the video physics and motion' : 'Empty string ""'}",`,
    '  "negativePrompt": "Concise tailored English negative prompt avoiding artifacts, bad anatomy, plastic skin, unwanted styles",',
    thaiSummaryInstruction,
    '}',
  ]
    .filter(Boolean)
    .join('\n\n');

  const userText = `User idea:\n${params.inputText.trim()}`;
  const userContent: string | LlmMessageContentPart[] =
    params.useVision && params.referenceImageBase64
      ? [
          { type: 'image_url', image_url: { url: params.referenceImageBase64 } },
          { type: 'text', text: userText },
        ]
      : userText;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}

export function buildRefineMessages(params: {
  currentPrompt: string;
  originalThai: string;
  action: 'more_detail' | 'shorter' | 'reroll';
  style: PromptPlusStyle;
  intensity: PromptIntensity;
  taskMode?: TaskMode;
  hasReferenceImage?: boolean;
  hasReferenceVideo?: boolean;
  videoRefMode?: VideoReferenceMode;
}): LlmMessage[] {
  const isVideo = isVideoPromptMode(params.style, params.taskMode);
  const isVideoMotionRef = isVideo && Boolean(params.hasReferenceVideo);
  const isVideoLockedRef =
    isVideo &&
    !isVideoMotionRef &&
    Boolean(params.hasReferenceImage) &&
    params.videoRefMode !== 'r2v_character_ref';

  const mediaNote = !isVideo
    ? 'TARGET OUTPUT MEDIA: STILL IMAGE (single frozen frame). Set "audioPrompt" to "".'
    : isVideoMotionRef
    ? 'TARGET OUTPUT MEDIA: TELA REFERENCE-VIDEO GENERATION (6-Section prompt, audio: forced). MUST keep the exact 6-section headings (Subject:, Outfit:, Setting:, Lighting:, Camera:, Motion & Performance:). NEVER invent or describe specific dance moves, arm/hand gestures, steps, or custom choreography — defer 100% of motion and timing to the reference video. Set "audioPrompt" to "".'
    : isVideoLockedRef
    ? 'TARGET OUTPUT MEDIA: VIDEO CLIP WITH LOCKED REFERENCE IMAGE (Image-to-Video). Preserve the exact scene, background, outfit, and lighting from the reference image — DO NOT redefine or invent a new scene or lighting. Focus only on realistic physics, gravity, inertia, and natural movement of people and objects in the scene.'
    : 'TARGET OUTPUT MEDIA: VIDEO CLIP. Focus on continuous natural motion, physical realism, and matching "audioPrompt".';

  const instruction = isVideoMotionRef
    ? params.action === 'more_detail'
      ? 'Refine the 6-section prompt with richer visual detail in Subject, Outfit, Setting, Lighting, and Camera — keeping Motion & Performance strictly deferred to the reference video with NO invented dance moves.'
      : params.action === 'shorter'
      ? 'Tighten the 6-section prompt to crisp, high-signal wording (~90-125 words) while keeping all 6 section headings and deferring all motion to the reference video.'
      : 'Reimagine the Outfit, Setting, or Lighting details while keeping the exact 6-section structure, character identity, and Motion & Performance strictly locked to the reference video.'
    : isVideoLockedRef
    ? params.action === 'more_detail'
      ? 'Enrich the motion and physical realism by ~30% with finer coupled whole-body kinematics (breathing, weight shift, shoulder/neck balance, blinking), natural hair/fabric/object inertia, gravity, and realistic physical contact with props — WITHOUT adding or changing scene, background, outfit, or lighting.'
      : params.action === 'shorter'
      ? 'Tighten and condense the prompt to ~80-110 high-impact words focusing on core natural movement, physical realism, and object/subject dynamics without redefining scene or lighting.'
      : 'Reimagine the motion choreography and physical interaction with fresh natural timing and subtle organic camera drift while keeping the exact same scene, lighting, and starting state.'
    : params.action === 'more_detail'
    ? 'Enrich and expand the prompt by ~30% with finer spatial blocking, exact standing/sitting posture, arm/hand/leg placement, accurate relative character heights/proportions, fabric weave, skin texture/lighting interplay, atmospheric particles, subtle emotion, and foreground/background depth.'
    : params.action === 'shorter'
    ? 'Tighten and condense the prompt to ~80-110 high-impact words while preserving character stance/pose, lighting, mood, wardrobe, and composition.'
    : 'Reimagine the same core concept from a fresh cinematic angle, lighting setup, and framing while keeping character blocking, posture, proportions, and user intent intact.';

  return [
    {
      role: 'system',
      content: [
        'You are an expert Prompt Editor.',
        mediaNote,
        getIntensityDirective(params.intensity, params.style),
        instruction,
        'Return ONLY valid JSON: { "expandedPrompt": "...", "audioPrompt": "...", "negativePrompt": "...", "thaiSummary": "สรุปสิ่งที่ปรับปรุงเป็นภาษาไทย" }',
      ].join('\n\n'),
    },
    {
      role: 'user',
      content: `Original Thai idea: ${params.originalThai || '(none)'}\n\nCurrent English prompt:\n${params.currentPrompt}`,
    },
  ];
}

export function buildStoryboardMessages(params: StoryboardGenerateParams): LlmMessage[] {
  const isVideo =
    params.style === 'cinematic_video' || params.style === 'candid_natural_video';
  const useSixSection = params.promptFormat === 'six_section';
  const sixthHeading = isVideo ? 'Motion & Performance' : 'Pose & Expression';
  const refTagRule = getReferenceTagInstruction({
    hasReferenceImage: params.hasReferenceImage,
    taskMode: params.taskMode,
    nsfwImageEngine: params.nsfwImageEngine,
  });

  const styleNote =
    params.style === 'manga_comic'
      ? `Manga/Comic style: ${getMangaDirective(params.mangaSubStyle)}`
      : params.style === 'nsfw_photo'
      ? 'Photorealistic uncensored cinematic photo-story style with consistent character appearance and realistic lighting.'
      : params.style === 'candid_natural_video'
      ? 'Natural everyday candid smartphone sequential video shots (3-5 seconds each, 1 grounded physical action per cut). Every shot MUST use ungraded ordinary practical lighting, deep focus 28mm eye-level phone framing, subtle handheld camera breathing, continuous full-body coupled micro-motion (chest breathing, weight shift, shoulder counter-balance, natural hair/cloth inertia, blinking), and matching everyday room-tone/foley audioPrompt (no cinematic score).'
      : params.style === 'candid_natural_photo'
      ? 'Natural everyday candid smartphone keyframe photo sequence (28mm eye-level, deep focus, ordinary practical room/daylight, ungraded neutral Rec.709 color, realistic unretouched skin and everyday props, ready to animate in I2V/R2V).'
      : params.style === 'cinematic_video'
      ? 'Cinematic sequential video shots (5 seconds each) with smooth motion, camera choreography, and matching audioPrompt per shot.'
      : 'High-resolution 4K editorial photo sequence.';

  const formatInstruction = useSixSection
    ? [
        `HYBRID 6-SECTION FORMAT (STRICT): Write EVERY panel's \`visualPrompt\` with these exact 6 labeled sections separated by blank lines:`,
        `- Subject: Consistent character identity, face, hair, skin tone, natural body proportions (repeat key anchors from characterBible; if a reference image is attached, naturally include \`<image1>\` or \`<Picture 1>\` as instructed).`,
        `- Outfit: Exact clothing, fabric texture, fit, and accessories (keep consistent unless the story explicitly changes outfit).`,
        `- Setting: Background environment, architecture, and key props with clear spatial placement.`,
        `- Lighting: Light direction, color tone, and shadow character.`,
        `- Camera: Shot scale, camera angle, lens feel, depth of field, and composition.`,
        `- ${sixthHeading}: ${
          isVideo
            ? 'Continuous whole-body motion, posture transitions, expression evolution, secondary cloth/hair inertia, and organic camera movement for this shot.'
            : 'Grounded static pose, frame position (left/right/foreground/midground), torso/arm/hand/leg placement, relative height/scale when 2+ characters appear, and facial expression/gaze.'
        }`,
        `CRITICAL HYBRID I2V RULE: Also output a separate \`motionPrompt\` field for EVERY panel (45-85 words). \`motionPrompt\` MUST be ready for locked first-frame Image-to-Video (I2V): describe ONLY natural continuous whole-body micro-motion (breathing, weight shift, shoulder/neck balance, eye blink/gaze, limb/expression dynamics), secondary cloth/hair/object physics (gravity, inertia, contact), and subtle organic camera drift starting seamlessly from that panel's keyframe. DO NOT repeat Subject appearance, Outfit, Setting, or Lighting inside \`motionPrompt\`!`,
      ].join('\n')
    : '';

  const visualPromptSchema = useSixSection
    ? `      "visualPrompt": "Full 6-section English prompt separated by blank lines using exact headings: Subject:, Outfit:, Setting:, Lighting:, Camera:, ${sixthHeading}: (total ~135-210 words; keep Subject & Outfit strictly consistent across panels)",\n      "motionPrompt": "Dedicated 45-85 word I2V-only motion & physics prompt starting seamlessly from this panel's keyframe (NO repeated Subject/Outfit/Setting/Lighting descriptions)",`
    : '      "visualPrompt": "Full detailed English generation prompt (120-185 words, or 145-210 words when 2+ characters appear) including character anchors, explicit frame positions, grounded standing/sitting stance, torso/arm/hand/leg placement, relative height & body proportions, clothing, expression/gaze, lighting, background, style/lens",';

  const systemPrompt = [
    'You are an expert Manga/Comic Storyboard Director and Visual Prompt Architect.',
    `Break the user's story plot into EXACTLY ${params.panelCount} sequential, cohesive panels/shots.`,
    styleNote,
    formatInstruction,
    `Lighting guideline: ${getLightingDirective(params.lighting)}.`,
    getIntensityDirective(params.intensity, params.style),
    refTagRule,
    'CRITICAL CONSISTENCY & MULTI-CHARACTER PROPORTION RULE: First define a detailed `characterBible` (face, hair color/style, eye color, approximate height & body build/proportions, base outfit). Then in EVERY panel `visualPrompt`, repeat key character anchors AND explicitly describe each person\'s frame position (left/right/foreground/midground), grounded standing/sitting stance, torso angle, clear arm/hand/leg placement, and relative height/scale between characters so multi-person scenes keep natural anatomy and proportions.',
    params.existingCharacterBible
      ? `Use/refine this Character Bible provided by the user:\n${params.existingCharacterBible}`
      : '',
    params.useVision && params.referenceImageBase64
      ? 'Inspect the attached character reference image carefully and base the `characterBible` on the exact person/character shown.'
      : '',
    'Return ONLY valid JSON (no markdown fences) matching this exact schema:',
    '{',
    '  "title": "ชื่อเรื่องภาษาไทยหรืออังกฤษสั้นๆ",',
    '  "characterBible": "Consistent English visual description of main character(s) and wardrobe",',
    '  "panels": [',
    '    {',
    '      "panelNumber": 1,',
    '      "title": "Short shot title",',
    '      "thaiSummary": "คำอธิบายเหตุการณ์ในช่องนี้ภาษาไทย",',
    '      "shotType": "e.g., Wide Establishing / Close-up / Low Angle / Over-the-Shoulder",',
    '      "mood": "e.g., Tense, Sensual, Dramatic, Melancholic",',
    visualPromptSchema,
    isVideo
      ? '      "audioPrompt": "Matching English sound/ambience/music for this 5s clip",'
      : '      "audioPrompt": "",',
    '      "negativePrompt": "Tailored English negative prompt"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n\n');

  const userText = `Create a ${params.panelCount}-panel storyboard from this plot:\n\n${params.thaiPlot.trim()}`;
  const userContent: string | LlmMessageContentPart[] =
    params.useVision && params.referenceImageBase64
      ? [
          { type: 'image_url', image_url: { url: params.referenceImageBase64 } },
          { type: 'text', text: userText },
        ]
      : userText;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}

export function buildSinglePanelRegenMessages(params: {
  characterBible: string;
  panel: StoryboardPanel;
  tweakNoteThai?: string;
  style: PromptPlusStyle;
  intensity: PromptIntensity;
  mangaSubStyle?: MangaSubStyle;
  promptFormat?: StoryboardPromptFormat;
  hasReferenceImage?: boolean;
  taskMode?: TaskMode;
  nsfwImageEngine?: NsfwImageEngine;
}): LlmMessage[] {
  const isVideo =
    params.style === 'cinematic_video' || params.style === 'candid_natural_video';
  const useSixSection = params.promptFormat === 'six_section';
  const sixthHeading = isVideo ? 'Motion & Performance' : 'Pose & Expression';
  const refTagRule = getReferenceTagInstruction({
    hasReferenceImage: params.hasReferenceImage,
    taskMode: params.taskMode,
    nsfwImageEngine: params.nsfwImageEngine,
  });

  const formatNote = useSixSection
    ? `STRICT 6-SECTION FORMAT: Format \`visualPrompt\` with these exact 6 headings separated by blank lines: Subject:, Outfit:, Setting:, Lighting:, Camera:, ${sixthHeading}: (~135-210 words). Also generate a separate \`motionPrompt\` (45-85 words) for locked first-frame I2V focusing ONLY on continuous whole-body motion, secondary cloth/hair/object physics, and subtle camera drift — DO NOT repeat Subject, Outfit, Setting, or Lighting inside \`motionPrompt\`.`
    : 'Write a rich 120-185 word English `visualPrompt` (145-210 words when 2+ characters appear) that explicitly specifies each person\'s frame position (left/right/foreground/midground), grounded standing/sitting stance, torso angle, clear arm/hand/leg placement, relative height & natural proportions, clothing, expression, environment, and lighting.';

  const jsonSchema = useSixSection
    ? '{ "title": "...", "thaiSummary": "...", "shotType": "...", "mood": "...", "visualPrompt": "...", "motionPrompt": "...", "audioPrompt": "...", "negativePrompt": "..." }'
    : '{ "title": "...", "thaiSummary": "...", "shotType": "...", "mood": "...", "visualPrompt": "...", "audioPrompt": "...", "negativePrompt": "..." }';

  return [
    {
      role: 'system',
      content: [
        'You are regenerating a single panel of a visual storyboard while keeping the Character Bible 100% consistent.',
        formatNote,
        params.style === 'manga_comic' ? getMangaDirective(params.mangaSubStyle) : '',
        getIntensityDirective(params.intensity, params.style),
        refTagRule,
        `Return ONLY valid JSON for one panel:\n${jsonSchema}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      role: 'user',
      content: [
        `Character Bible:\n${params.characterBible}`,
        `Panel #${params.panel.panelNumber} current Thai summary: ${params.panel.thaiSummary}`,
        `Current visualPrompt: ${params.panel.visualPrompt}`,
        params.panel.motionPrompt ? `Current motionPrompt: ${params.panel.motionPrompt}` : '',
        params.tweakNoteThai ? `User tweak request (Thai): ${params.tweakNoteThai}` : 'Create an improved, richer variation of this panel.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

export function stripThinkingAndExtractJson<T = any>(rawText: string): T | null {
  if (!rawText) return null;
  let cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting the outermost JSON object
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = cleaned.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // Fallback: ignore parse failure
    }
  }
  return null;
}

export async function callPromptPlusLlm(
  llmEndpoint: string,
  options: {
    messages: LlmMessage[];
    temperature?: number;
    top_p?: number;
    max_tokens?: number;
    reasoning_effort?: 'off' | 'low' | 'medium' | 'high';
    model?: string;
    apiKey?: string;
  },
  onStreamText?: (partialText: string) => void
): Promise<string> {
  const baseUrl = normalizeLlmBaseUrl(llmEndpoint);
  if (!baseUrl) {
    throw new Error('กรุณาตั้งค่า AI Prompt Plus Endpoint URL ในหน้า Settings ก่อนครับ');
  }

  const isOpenRouter = baseUrl.includes('openrouter.ai');
  const isOllama = isOllamaEndpoint(baseUrl);
  const trimmedKey = (options.apiKey || '').trim();
  if (isOpenRouter && !trimmedKey) {
    throw new Error('กรุณาใส่ OpenRouter API Key (sk-or-...) ในหน้า Settings ก่อนใช้งานโหมด API ครับ');
  }

  const activeModel =
    options.model ||
    (isOpenRouter ? 'thedrummer/cydonia-24b-v4.1' : isOllama ? DEFAULT_OLLAMA_MODEL : 'qwen4-35b-a3b-uncensored');

  const requestBody: Record<string, any> = {
    model: activeModel,
    messages: options.messages,
    temperature: options.temperature ?? 0.7,
    top_p: options.top_p ?? 0.85,
    max_tokens: options.max_tokens ?? 1600,
    stream: true,
  };

  if (options.reasoning_effort && !isOllama && (!isOpenRouter || activeModel.includes('thinking'))) {
    requestBody.reasoning_effort = options.reasoning_effort;
  }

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
    headers['X-Title'] = 'ComfyUI Studio Prompt Plus';
  }

  // 1. Primary path: Direct CORS streaming to OpenRouter / Colab Sidecar / Ollama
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
      const numPredict = Math.max(256, options.max_tokens ?? 1600);
      const numCtx = Math.max(16384, Math.min(32768, numPredict + 6144));
      const enableThink = Boolean(options.reasoning_effort && options.reasoning_effort !== 'off');

      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json' },
        body: JSON.stringify({
          model: activeModel,
          messages: ollamaMessages,
          stream: true,
          think: enableThink,
          options: {
            num_ctx: numCtx,
            num_predict: numPredict,
            temperature: options.temperature ?? 0.7,
            top_p: options.top_p ?? 0.85,
          },
        }),
      });
      if (res.ok && res.body) {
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
            if (!line) continue;
            try {
              const parsed = JSON.parse(line);
              const delta = parsed?.message?.content;
              if (typeof delta === 'string' && delta.length > 0) {
                fullText += delta;
                if (onStreamText) onStreamText(fullText);
              }
            } catch {
              // Skip incomplete NDJSON line
            }
          }
        }
        if (fullText.trim()) return fullText;
      }
      // Fall through to Next.js /api/prompt-plus proxy if direct CORS fails
      throw new Error('Ollama direct stream fallback');
    }

    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
    });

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
                if (onStreamText) onStreamText(fullText);
              }
            } catch {
              // Skip incomplete SSE chunk
            }
          }
        }
        if (fullText.trim()) {
          return fullText;
        }
      } else {
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string') {
          if (onStreamText) onStreamText(content);
          return content;
        }
      }
    } else {
      const errJson = await res.json().catch(() => ({}));
      const errDetail = errJson?.detail || errJson?.error?.message || errJson?.error;
      if (res.status === 401 || res.status === 403) {
        throw new Error(errDetail || 'API Key ไม่ถูกต้องหรือหมดสิทธิ์ใช้งาน กรุณาตรวจสอบ Key ใน Settings');
      }
      if (res.status === 402) {
        throw new Error(errDetail || 'เครดิตบน OpenRouter ไม่เพียงพอ กรุณาเติมเครดิตหรือสลับไปใช้โหมดไม่ใช้ API (Colab)');
      }
      if (res.status === 400 || res.status === 429) {
        throw new Error(errDetail || `คำขอไม่สำเร็จ (HTTP ${res.status})`);
      }
      if (res.status === 503 || res.status === 502) {
        throw new Error(
          errDetail ||
            (isOllama
              ? 'Ollama Local ยังไม่ได้เปิดทำงาน หรือยังไม่ได้โหลดโมเดลนี้'
              : 'Qwen4 Prompt Server ยังไม่ได้เปิดทำงานบน Colab หรือ Local')
        );
      }
    }
  } catch (directErr: any) {
    if (
      directErr?.message?.includes('Qwen4 Prompt Server') ||
      directErr?.message?.includes('API Key') ||
      directErr?.message?.includes('OpenRouter') ||
      directErr?.message?.includes('HTTP 4')
    ) {
      throw directErr;
    }
  }

  // 2. Fallback path: Non-streaming via Next.js server route /api/prompt-plus
  const apiRes = await fetch('/api/prompt-plus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      llmEndpoint: baseUrl,
      ...requestBody,
      apiKey: trimmedKey || undefined,
      stream: false,
    }),
  });

  const apiData = await apiRes.json().catch(() => ({}));
  if (!apiRes.ok || !apiData?.content) {
    throw new Error(apiData?.error || `ไม่สามารถเรียก AI Prompt Plus ได้ (HTTP ${apiRes.status})`);
  }
  if (onStreamText) onStreamText(apiData.content);
  return apiData.content;
}

export function parseExpandResponse(rawText: string, fallbackThai: string): ExpandPromptResult {
  const parsed = stripThinkingAndExtractJson<{
    expandedPrompt?: string;
    audioPrompt?: string;
    negativePrompt?: string;
    thaiSummary?: string;
  }>(rawText);

  if (parsed && parsed.expandedPrompt) {
    return {
      expandedPrompt: parsed.expandedPrompt.trim(),
      audioPrompt: (parsed.audioPrompt || '').trim(),
      negativePrompt: (parsed.negativePrompt || '').trim(),
      thaiSummary: (parsed.thaiSummary || fallbackThai).trim(),
      rawText,
    };
  }

  const plain = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return {
    expandedPrompt: plain,
    audioPrompt: '',
    negativePrompt: '',
    thaiSummary: fallbackThai,
    rawText,
  };
}

export function parseStoryboardResponse(rawText: string, fallbackTitle: string): StoryboardGenerateResult {
  const parsed = stripThinkingAndExtractJson<{
    title?: string;
    characterBible?: string;
    panels?: Array<Partial<StoryboardPanel>>;
  }>(rawText);

  if (!parsed || !Array.isArray(parsed.panels) || parsed.panels.length === 0) {
    throw new Error('โมเดลไม่ได้ส่งข้อมูล Storyboard JSON ที่สมบูรณ์กลับมา ลองกดสร้างใหม่อีกครั้งครับ');
  }

  const panels: StoryboardPanel[] = parsed.panels.map((p, idx) => ({
    panelNumber: typeof p.panelNumber === 'number' ? p.panelNumber : idx + 1,
    title: (p.title || `Panel ${idx + 1}`).trim(),
    thaiSummary: (p.thaiSummary || '').trim(),
    shotType: (p.shotType || 'Medium Shot').trim(),
    mood: (p.mood || 'Cinematic').trim(),
    visualPrompt: (p.visualPrompt || '').trim(),
    motionPrompt: (p.motionPrompt || '').trim(),
    audioPrompt: (p.audioPrompt || '').trim(),
    negativePrompt: (p.negativePrompt || '').trim(),
  }));

  return {
    title: (parsed.title || fallbackTitle || 'Untitled Storyboard').trim(),
    characterBible: (parsed.characterBible || '').trim(),
    panels,
    rawText,
  };
}
