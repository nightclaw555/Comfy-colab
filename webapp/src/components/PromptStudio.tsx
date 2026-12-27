'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Video,
  Image as ImageIcon,
  Sliders,
  Play,
  Languages,
  Loader2,
  Plus,
  Volume2,
  Music,
  ShoppingBag,
  Flame,
  Upload,
  Wand2,
  Globe,
  X,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  Layers,
  Cpu,
  Columns,
  ArrowRight,
  BookOpen,
  BookMarked,
  Link2,
} from 'lucide-react';
import {
  PromptConfig,
  GenerationMode,
  TaskMode,
  ExtensionStrategy,
  GenerationStyle,
  ImagePrecisionMode,
  NormalImageEngine,
  NsfwImageEngine,
  QwenReferenceMode,
  VideoQualityProfile,
  VideoReferenceMode,
  VideoR2vCheckpoint,
  VideoRenderEngine,
  TelaStepCacheMode,
  TelaAudioMode,
  SavedPromptEntry,
  LlmProviderMode,
} from '../types';
import { ComfyApiClient } from '../lib/comfyApi';
import { PromptPlusPanel } from './PromptPlusPanel';
import { snapFramesToMiniMaxGrid } from '../lib/workflowBuilder';
import {
  AspectRatioChoice,
  cropImageToAspectRatio,
  detectTargetAspectRatio,
  detectVideoAspectRatio,
  getImageDimensions,
  getOrientationLabel,
} from '../lib/imageRatio';

interface PromptStudioProps {
  onAddToQueue: (config: PromptConfig | PromptConfig[], autoStart: boolean) => void;
  isConnected: boolean;
  isTelaConnected?: boolean;
  sidecarUrl?: string;
  isSidecarConnected?: boolean;
  gpuName?: string;
  vramTotalMb?: number;
  availableTextEncoders?: string[];
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey?: string;
  llmModel?: string;
  ollamaModels?: string[];
  isLlmConnected: boolean;
  llmProfile?: string;
  llmVisionEnabled?: boolean;
  onSwitchLlmMode: (mode: LlmProviderMode) => void;
  onChangeLlmModel: (model: string) => void;
  vaultCount: number;
  onOpenStoryboard: () => void;
  onOpenVault: () => void;
  onSaveToVault: (entry: SavedPromptEntry) => void;
  incomingVaultPrompt?: {
    entry: SavedPromptEntry;
    timestamp: number;
  } | null;
  incomingImageForVideo?: {
    url: string;
    filename: string;
    promptText?: string;
    timestamp: number;
  } | null;
}

// -------------------------------------------------------------
// Presets by Task Mode (Including 4K Image Studio!)
// -------------------------------------------------------------
const IMAGE_4K_PRESETS = [
  {
    name: '💎 ภาพถ่ายสินค้าโฆษณา 4K',
    prompt:
      'Ultra-high-resolution 4K commercial product photography of a luxury glass serum bottle on wet black marble, crystal clear water droplets, dramatic studio rim lighting, razor-sharp reflections, photorealistic.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '📸 นางแบบแฟชั่นสตูดิโอ 4K',
    prompt:
      'Editorial high-fashion portrait of a stunning Asian model in modern luxury designer attire, natural skin texture and pores, soft golden hour studio lighting, medium format camera 100MP look, 4K native.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '🍹 อาหาร & เครื่องดื่มพรีเมียม',
    prompt:
      'Commercial food photography, iced matcha latte with rich creamy milk swirl in a crystal glass, condensation droplets, sunlit wooden cafe table, shallow depth of field, vibrant colors, 4K.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '🪄 แก้ไขฉากหลังสินค้า (<Picture 1>)',
    prompt:
      'Edit <Picture 1> by placing the subject onto a luxury sunlit travertine stone podium surrounded by soft tropical palm shadows and crystal water ripples, studio commercial lighting, 4K.',
    mode: 'i2i' as GenerationMode,
  },
];

const NSFW_IMAGE_PRESETS = [
  {
    name: '🔥 Sensual Boudoir Portrait (พอร์ตเทรตเซ็กซี่สมจริง)',
    prompt:
      'Intimate sensual boudoir photography of a gorgeous young woman on silk sheets, alluring eye contact, hyper-detailed realistic skin pores and texture, natural anatomical proportions, warm golden bedroom rim lighting, shallow depth of field, 85mm f/1.4 lens.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '👙 Luxury Poolside Glamour (บิกินี่/ริมสระหรู)',
    prompt:
      'Full body glamour photography of a stunning curvy model at a sunlit infinity pool, wet glistening skin with water droplets, natural body physics and anatomy, vibrant tropical sunlight, crystal clear reflections, ultra-photorealistic.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '💋 Artistic Nude Silhouette (ศิลปะสรีระ & แสงเงา)',
    prompt:
      'Fine art sensual nude photography, dramatic chiaroscuro studio rim lighting highlighting natural body curves and skin texture, soft warm shadows, artistic pose, medium format hasselblad photorealism, 8k uhd.',
    mode: 't2i' as GenerationMode,
  },
  {
    name: '🚿 Wet Skin & Steam Shower (ฉากห้องน้ำไอน้ำสมจริง)',
    prompt:
      'Close-up photorealistic shot in a luxury glass shower, warm steam and water droplets on glowing skin, wet hair, intimate expression, soft cinematic mood lighting, hyper-detailed skin texture.',
    mode: 't2i' as GenerationMode,
  },
];

const TIKTOK_PRESETS = [
  {
    name: '🧴 สกินแคร์ / เซรั่ม',
    prompt:
      'Commercial product advertisement for a glowing luxury skincare glass dropper bottle, water splash droplets in slow motion, studio beauty lighting, ultra-detailed glass reflections, elegant pastel background, 4k commercial grade.',
    audio:
      'gentle satisfying water droplet splash, soothing spa background ambiance, crisp high-end cosmetic aesthetic sound',
  },
  {
    name: '👗 แฟชั่น / เสื้อผ้า',
    prompt:
      'Trendy fashion model posing smoothly in streetwear outfit, urban neon city street at golden hour, dynamic smooth camera orbit, vibrant colors, premium commercial look.',
    audio:
      'upbeat modern lofi fashion beat, subtle ambient city atmosphere, trendy clean acoustic resonance',
  },
  {
    name: '🎧 หูฟัง / เทคโนโลยี',
    prompt:
      'Futuristic wireless gaming headphones floating in mid-air, dynamic RGB ambient lighting pulses, magnetic dust particles, smooth 360 rotation, high-tech product commercial.',
    audio:
      'high tech electronic hum, crisp acoustic snap, futuristic spatial sound effects, bass sweep',
  },
  {
    name: '☕ กาแฟ & เครื่องดื่ม',
    prompt:
      'Iced caramel latte in a tall clear glass, rich espresso poured over ice cubes in ultra slow motion, swirling cream, soft cafe daylight, condensation on glass.',
    audio:
      'satisfying ice cube clinking in glass, pouring liquid sound, warm cozy ambient coffee shop background',
  },
];

const NSFW_MOTION_PRESETS = [
  {
    name: '🔥 Motion Mimic Dance (6-Section ตามคลิป)',
    prompt: [
      'Subject: Use <Picture 1> as the character reference, preserving the exact face, hairstyle, skin tone, and natural body proportions.',
      'Outfit: Keep the exact clothing, fabric texture, and accessories matching the character reference.',
      'Setting: Realistic everyday indoor environment consistent with the reference image and video framing.',
      'Lighting: Soft natural practical lighting with authentic shadows and ungraded neutral skin tones.',
      'Camera: Steady framing and perspective matching the aspect ratio and shot scale of the reference video.',
      'Motion & Performance: Follow the exact motion, choreography, posture transitions, timing, and rhythm of the attached reference video, with natural hair and cloth inertia and lifelike facial expressions.',
    ].join('\n\n'),
    audio: '',
  },
  {
    name: '💋 Sensual Portrait (พอร์ตเทรตธรรมชาติ)',
    prompt:
      'Close-up intimate cinematic portrait, alluring gaze towards the camera, soft natural lighting, hyper-detailed skin pores and texture, gentle hair movement, photorealistic 8k.',
    audio: 'intimate soft whispering room tone, gentle relaxing ambient acoustic warmth',
  },
  {
    name: '💃 Romantic Movement',
    prompt:
      'Full body artistic movement, seductive confident stride, silk dress fluttering gracefully with natural physics, warm golden hour backlight, luxury hotel suite setting.',
    audio: 'elegant warm ambient lounge melody, gentle fabric rustle sounds, clean acoustic space',
  },
];

const MUSIC_VIDEO_PRESETS = [
  {
    name: '🌆 Synthwave Cyberpunk',
    prompt:
      'Cinematic music video, retro sports car speeding through a rain-slicked futuristic neon metropolis at night, reflections of purple and cyan billboards, dynamic cinematic tracking shot, 80s synthwave aesthetic.',
    audio:
      'heavy analog synthwave bassline, punchy 80s drum groove, arpeggiated electronic synthesizer, retro futuristic drive sound',
  },
  {
    name: '🎸 Indie Acoustic Sunset',
    prompt:
      'Acoustic musician silhouette playing guitar on a misty ocean cliff during vibrant golden sunset, dramatic clouds, wind in hair, emotional cinematic camera push-in, lens flare.',
    audio:
      'warm acoustic guitar fingerpicking, rich stereo reverb, gentle rolling ocean waves, emotive resonant strings',
  },
  {
    name: '🎆 EDM Rave Festival',
    prompt:
      'High energy festival main stage crowd, laser beams cutting through fog, confetti explosion, pulsating colorful strobe lights, euphoric ecstatic atmosphere, ultra-fast camera zoom.',
    audio:
      'massive festival EDM drop, heavy sub-bass vibration, euphoric synth leads, cheering roaring crowd ambiance',
  },
];

const AMBIENT_PRESETS = [
  {
    label: '✨ เสียงบรรยากาศนุ่มนวล',
    prompt:
      'subtle natural ambient sound, gentle cinematic background atmosphere, clean high fidelity stereo, calm peaceful acoustics',
  },
  {
    label: '🌊 คลื่นทะเล & ลม',
    prompt:
      'gentle ocean waves washing ashore, soft sea breeze, calming coastal ambiance, clear soothing water sounds',
  },
  {
    label: '☕ คาเฟ่ & สตูดิโอ',
    prompt:
      'warm cozy room tone, soft indoor acoustic atmosphere, calm peaceful background, low reverb',
  },
  {
    label: '🔇 เงียบสงบ (Minimal)',
    prompt: 'very faint soft room tone, almost silent, subtle clean background, no loud sounds',
  },
];

const IMAGE_RESOLUTIONS = [
  { label: '🔥 4K Square (1:1)', w: 4096, h: 4096, ratio: '1:1' as const, badge: '16.7 MP' },
  { label: '🖥️ 4K Landscape (16:9)', w: 3840, h: 2160, ratio: '16:9' as const, badge: 'Ultra HD' },
  { label: '📱 4K Vertical (9:16)', w: 2160, h: 3840, ratio: '9:16' as const, badge: 'TikTok 4K' },
  { label: '⚡ 2K Square Fast (1:1)', w: 2048, h: 2048, ratio: '1:1' as const, badge: 'เร็ว 2 เท่า' },
  { label: '📱 2K Vertical (9:16)', w: 1536, h: 2688, ratio: '9:16' as const, badge: 'Stories' },
  { label: '🖥️ 2K Landscape (16:9)', w: 2688, h: 1536, ratio: '16:9' as const, badge: 'Cinema' },
];

const NSFW_QWEN21_RESOLUTIONS = [
  { label: '📱 แนวตั้ง Portrait (9:16)', w: 864, h: 1536, ratio: '9:16' as const, badge: 'แนะนำ Qwen 2.1' },
  { label: '🖥️ แนวนอน Landscape (16:9)', w: 1536, h: 864, ratio: '16:9' as const, badge: 'Cinematic' },
  { label: '⬜ จัตุรัส Square HD (1:1)', w: 1280, h: 1280, ratio: '1:1' as const, badge: 'Close-Up' },
  { label: '🔥 2K Portrait Ultra (9:16)', w: 1152, h: 2048, ratio: '9:16' as const, badge: 'Native 2K' },
  { label: '🔥 2K Square Ultra (1:1)', w: 2048, h: 2048, ratio: '1:1' as const, badge: 'Native 2K' },
];

const MINI_MAX_FRAME_OPTIONS = [
  124, 141, 158, 175, 192, 209, 226, 243, 260, 277, 294, 311, 328, 345, 362, 481, 719,
];

const SIX_SECTION_TEMPLATE = [
  'Subject: Use <Picture 1> as the character reference, preserving the exact face, hairstyle, skin tone, and natural body proportions.',
  'Outfit: Keep the clothing, fit, and fabric details consistent with the reference image.',
  'Setting: Natural everyday indoor setting matching the framing of the reference video.',
  'Lighting: Soft practical lighting with realistic shadows and neutral natural color.',
  'Camera: Steady framing and lens perspective matching the reference video aspect ratio.',
  'Motion & Performance: Follow the exact motion, choreography, posture transitions, timing, and rhythm of the attached reference video, with natural hair and fabric inertia.',
].join('\n\n');

const DANCE_CONFLICT_REGEX =
  /\b(raises?\s+(her|his|both)\s+arms?|waves?\s+(her|his)\s+hands?|spins?\s+around|twirls?|hip\s+sway|swaying\s+hips|arm\s+extensions?|steps?\s+(left|right|forward|back)|twerks?|kicks?|jumps?\s+up|hand\s+gestures?|dance\s+moves?\s+like)\b|(?:ยกแขน|โบกมือ|หมุนตัว|สะบัดผม|โยกสะโพก|ก้าวขา|กระโดด|ท่าเต้น(?:ใหม่|คือ))/i;

export const PromptStudio: React.FC<PromptStudioProps> = ({
  onAddToQueue,
  isConnected,
  isTelaConnected = false,
  sidecarUrl = '',
  isSidecarConnected = false,
  gpuName = '',
  vramTotalMb = 0,
  availableTextEncoders = [],
  llmUrl,
  llmProviderMode,
  llmApiKey,
  llmModel,
  ollamaModels,
  isLlmConnected,
  llmProfile,
  llmVisionEnabled,
  onSwitchLlmMode,
  onChangeLlmModel,
  vaultCount,
  onOpenStoryboard,
  onOpenVault,
  onSaveToVault,
  incomingVaultPrompt,
  incomingImageForVideo,
}) => {
  // Wizard Layout Mode: 'columns' (Canva/CapCut 1-2-3 side-by-side) or 'step' (focused single step)
  const [wizardLayout, setWizardLayout] = useState<'columns' | 'step'>('columns');
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);

  // Core Task & Generation Mode (Default to the new 4K Image Studio!)
  const [taskMode, setTaskMode] = useState<TaskMode>('image_gen');
  const [mode, setMode] = useState<GenerationMode>('t2i');
  const [imagePrecision, setImagePrecision] = useState<ImagePrecisionMode>('int8_fast');
  const [normalImageEngine, setNormalImageEngine] = useState<NormalImageEngine>('minimax_4k');
  const [nsfwImageEngine, setNsfwImageEngine] = useState<NsfwImageEngine>('qwen21_uncensored');
  const [qwenRefMode, setQwenRefMode] = useState<QwenReferenceMode>('vision_ref');
  const [videoQualityProfile, setVideoQualityProfile] =
    useState<VideoQualityProfile>('natural_master');
  const [videoRefMode, setVideoRefMode] = useState<VideoReferenceMode>('i2v_first_frame');
  const [videoR2vCheckpoint, setVideoR2vCheckpoint] = useState<VideoR2vCheckpoint>('hybrid');

  const [positivePrompt, setPositivePrompt] = useState(IMAGE_4K_PRESETS[0].prompt);
  const [audioPrompt, setAudioPrompt] = useState(TIKTOK_PRESETS[0].audio);
  const [negativePrompt, setNegativePrompt] = useState(
    'blur, jitter, low quality, artifacts, watermark, cartoonish, static noise, distorted audio'
  );
  const [savedOriginalThaiPrompt, setSavedOriginalThaiPrompt] = useState<string>('');

  const [aspectRatio, setAspectRatio] = useState<AspectRatioChoice>('1:1');
  const [width, setWidth] = useState(4096);
  const [height, setHeight] = useState(4096);
  const [frames, setFrames] = useState(124);
  const [steps, setSteps] = useState(6);
  const [cfg, setCfg] = useState(1.0);
  const [seed, setSeed] = useState(42);
  const [randomizeSeed, setRandomizeSeed] = useState(true);
  const [turboLoraStrength, setTurboLoraStrength] = useState(1.0);
  const [uncensoredLoraStrength, setUncensoredLoraStrength] = useState(0.5);
  const [imageBatchCount, setImageBatchCount] = useState<number>(1);

  // Video Duration & Storyboard States
  // Default to Single-Pass native continuous take (5s=124f, 10s=243f, 15s=362f, 20s=481f, 30s=719f)
  const [generationStyle, setGenerationStyle] = useState<GenerationStyle>('single_pass_take');
  const [singlePassDuration, setSinglePassDuration] = useState<number>(5);
  const [totalDuration, setTotalDuration] = useState<number>(5);
  const [extensionStrategy, setExtensionStrategy] = useState<ExtensionStrategy>('last_frame');

  // ComfyUI v0.49.0 Optimizations & Tela Video Engine (Default: Tela Engine on L4)
  const [videoRenderEngine, setVideoRenderEngine] = useState<VideoRenderEngine>('tela_engine');
  const [telaStepCache, setTelaStepCache] = useState<TelaStepCacheMode>('');
  const [telaAudioMode, setTelaAudioMode] = useState<TelaAudioMode>('generate');
  const [enableSparkAttention, setEnableSparkAttention] = useState<boolean>(true);
  const [sparkKeepPercent, setSparkKeepPercent] = useState<number>(20);
  const [enableContextWindows, setEnableContextWindows] = useState<boolean>(false);

  // File uploads & URL states
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [rawImagePreview, setRawImagePreview] = useState<string | null>(null);
  const [rawImageSize, setRawImageSize] = useState<{ width: number; height: number } | null>(null);
  const [inputImageFilename, setInputImageFilename] = useState<string>('');
  const [inputImageSize, setInputImageSize] = useState<{ width: number; height: number } | null>(null);
  const [autoRatioEnabled, setAutoRatioEnabled] = useState<boolean>(true);
  const [autoCropEnabled, setAutoCropEnabled] = useState<boolean>(true);
  const [croppedToRatio, setCroppedToRatio] = useState<AspectRatioChoice | null>(null);
  const [lastFramePreview, setLastFramePreview] = useState<string | null>(null);
  const [lastFrameFilename, setLastFrameFilename] = useState<string>('');
  const [imageSourceMode, setImageSourceMode] = useState<'file' | 'url'>('file');
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [isFetchingImage, setIsFetchingImage] = useState(false);

  const [referenceVideoBase64, setReferenceVideoBase64] = useState<string | null>(null);
  const [referenceVideoPreviewUrl, setReferenceVideoPreviewUrl] = useState<string | null>(null);
  const [referenceVideoFilename, setReferenceVideoFilename] = useState<string>('');
  const [videoSourceMode, setVideoSourceMode] = useState<'url' | 'file'>('url');
  const [referenceVideoUrlInput, setReferenceVideoUrlInput] = useState<string>('');
  const [referenceVideoStartSec, setReferenceVideoStartSec] = useState<string>('0');
  const [referenceVideoCookieSource, setReferenceVideoCookieSource] = useState<string>('');
  const [isDownloadingVideo, setIsDownloadingVideo] = useState<boolean>(false);
  const [referenceVideoMeta, setReferenceVideoMeta] = useState<{
    title?: string;
    duration?: number | null;
    width?: number | null;
    height?: number | null;
    sizeMb?: number;
    source?: 'url' | 'file';
  } | null>(null);
  const [referenceVideoError, setReferenceVideoError] = useState<string | null>(null);
  const [hasStaleRefWarning, setHasStaleRefWarning] = useState<boolean>(false);
  const prevConnectedRef = useRef<boolean>(isConnected);

  // Translation & UI Drawer states
  const [autoTranslate, setAutoTranslate] = useState(true);
  const [isTranslating, setIsTranslating] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const is80GB = vramTotalMb >= 70000 || gpuName.toLowerCase().includes('80gb');
  const activeGpuLabel =
    gpuName && !gpuName.toLowerCase().includes('unavailable')
      ? gpuName.replace(/^NVIDIA\s+/i, '').trim()
      : 'L4 24GB';

  // Warn if ComfyUI reconnected (e.g. after Colab restart) while a URL-downloaded ref video filename is still lingering
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = isConnected;
    if (!wasConnected && isConnected) {
      if (referenceVideoFilename && !referenceVideoBase64) {
        setHasStaleRefWarning(true);
      }
      if (inputImageFilename && !imagePreview) {
        setHasStaleRefWarning(true);
      }
    }
  }, [isConnected, referenceVideoFilename, referenceVideoBase64, inputImageFilename, imagePreview]);

  // When user clicks "Send 4K/NSFW Image to Video I2V" in the Gallery
  useEffect(() => {
    if (incomingImageForVideo) {
      const isNsfwImg =
        incomingImageForVideo.filename.toLowerCase().includes('nsfw') ||
        taskMode === 'nsfw_image';
      const targetTask: TaskMode = isNsfwImg ? 'nsfw_motion' : 'tiktok';
      setTaskMode(targetTask);
      setMode('i2v');
      const useNatural = videoQualityProfile === 'natural_master';
      setSteps(useNatural ? 24 : 8);
      setCfg(1.0);
      setTurboLoraStrength(useNatural ? 0 : 1.0);
      setInputImageFilename(incomingImageForVideo.filename);
      void processIncomingReferenceImage(incomingImageForVideo.url, targetTask, videoQualityProfile);
      if (incomingImageForVideo.promptText) {
        setPositivePrompt(incomingImageForVideo.promptText);
      }
      setActiveStep(2);
    }
  }, [incomingImageForVideo]);

  // When user loads a saved prompt from Prompt Vault
  useEffect(() => {
    if (incomingVaultPrompt?.entry) {
      const entry = incomingVaultPrompt.entry;
      if (entry.targetTaskMode && entry.targetTaskMode !== taskMode) {
        handleSelectTaskMode(entry.targetTaskMode, { preservePrompt: true });
      }
      setPositivePrompt(entry.expandedPrompt || '');
      if (entry.audioPrompt) setAudioPrompt(entry.audioPrompt);
      if (entry.negativePrompt) setNegativePrompt(entry.negativePrompt);
      if (entry.inputThai) setSavedOriginalThaiPrompt(entry.inputThai);
      setActiveStep(2);
    }
  }, [incomingVaultPrompt]);

  const containsThai = (text: string) => /[\u0E00-\u0E7F]/.test(text);

  const translateText = async (text: string): Promise<string> => {
    if (!text.trim() || !containsThai(text)) return text;
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      return data.translatedText || text;
    } catch {
      return text;
    }
  };

  const isImageTask = taskMode === 'image_gen' || taskMode === 'nsfw_image';
  const isUsingQwenImage =
    (taskMode === 'nsfw_image' && nsfwImageEngine === 'qwen21_uncensored') ||
    (taskMode === 'image_gen' && normalImageEngine === 'qwen21');
  const isUsingMiniMaxImage =
    (taskMode === 'image_gen' && normalImageEngine === 'minimax_4k') ||
    (taskMode === 'nsfw_image' && nsfwImageEngine === 'minimax_4k_nsfw');

  const handleManualTranslate = async () => {
    if (!positivePrompt.trim()) return;
    setIsTranslating(true);
    try {
      const enVisual = await translateText(positivePrompt);
      setPositivePrompt(enVisual);
      if (!isImageTask && audioPrompt.trim() && containsThai(audioPrompt)) {
        const enAudio = await translateText(audioPrompt);
        setAudioPrompt(enAudio);
      }
    } finally {
      setIsTranslating(false);
    }
  };

  // Switch task mode cleanly with optimal defaults (without wiping custom/vault prompts)
  const handleSelectTaskMode = (
    newTask: TaskMode,
    options?: { preservePrompt?: boolean }
  ) => {
    const defaultPrompts = new Set([
      IMAGE_4K_PRESETS[0].prompt,
      NSFW_IMAGE_PRESETS[0].prompt,
      TIKTOK_PRESETS[0].prompt,
      NSFW_MOTION_PRESETS[0].prompt,
      MUSIC_VIDEO_PRESETS[0].prompt,
    ]);
    const defaultAudios = new Set([
      TIKTOK_PRESETS[0].audio,
      NSFW_MOTION_PRESETS[0].audio,
      MUSIC_VIDEO_PRESETS[0].audio,
    ]);
    const shouldReplacePrompt =
      !options?.preservePrompt &&
      (!positivePrompt.trim() || defaultPrompts.has(positivePrompt));
    const shouldReplaceAudio =
      !options?.preservePrompt &&
      (!audioPrompt.trim() || defaultAudios.has(audioPrompt));

    setTaskMode(newTask);
    if (newTask === 'image_gen') {
      setMode(imagePreview ? 'i2i' : 't2i');
      if (normalImageEngine === 'qwen21') {
        setWidth(864);
        setHeight(1536);
        setAspectRatio('9:16');
        setSteps(8);
        setCfg(1.0);
        setTurboLoraStrength(1.0);
      } else {
        setWidth(4096);
        setHeight(4096);
        setAspectRatio('1:1');
        setSteps(6);
        setCfg(1.0);
      }
      if (shouldReplacePrompt) setPositivePrompt(IMAGE_4K_PRESETS[0].prompt);
    } else if (newTask === 'nsfw_image') {
      setMode(imagePreview ? 'i2i' : 't2i');
      if (nsfwImageEngine === 'minimax_4k_nsfw') {
        setWidth(2160);
        setHeight(3840);
        setAspectRatio('9:16');
        setSteps(6);
        setCfg(1.0);
      } else {
        setWidth(864);
        setHeight(1536);
        setAspectRatio('9:16');
        setSteps(8);
        setCfg(1.0);
        setTurboLoraStrength(1.0);
      }
      if (shouldReplacePrompt) setPositivePrompt(NSFW_IMAGE_PRESETS[0].prompt);
    } else if (newTask === 'tiktok') {
      const useNatural = videoQualityProfile === 'natural_master';
      setMode(imagePreview ? 'i2v' : 't2v');
      const targetRatio =
        autoRatioEnabled && rawImageSize
          ? detectTargetAspectRatio(rawImageSize.width, rawImageSize.height)
          : '9:16';
      setAspectRatio(targetRatio);
      applyVideoResolution(targetRatio, videoQualityProfile);
      setSteps(useNatural ? 24 : 8);
      setCfg(1.0);
      setTurboLoraStrength(useNatural ? 0 : 1.0);
      if (shouldReplacePrompt) setPositivePrompt(TIKTOK_PRESETS[0].prompt);
      if (shouldReplaceAudio) setAudioPrompt(TIKTOK_PRESETS[0].audio);
    } else if (newTask === 'nsfw_motion') {
      const useNatural = videoQualityProfile === 'natural_master';
      setMode(imagePreview ? 'i2v' : 't2v');
      const targetRatio =
        autoRatioEnabled && rawImageSize
          ? detectTargetAspectRatio(rawImageSize.width, rawImageSize.height)
          : '9:16';
      setAspectRatio(targetRatio);
      applyVideoResolution(targetRatio, videoQualityProfile);
      setSteps(useNatural ? 24 : 8);
      setCfg(1.0);
      setTurboLoraStrength(useNatural ? 0 : 0.9);
      setUncensoredLoraStrength(0.5);
      if (shouldReplacePrompt) setPositivePrompt(NSFW_MOTION_PRESETS[0].prompt);
      if (shouldReplaceAudio) setAudioPrompt(NSFW_MOTION_PRESETS[0].audio);
    } else if (newTask === 'music_video') {
      const useNatural = videoQualityProfile === 'natural_master';
      setMode(imagePreview ? 'i2v' : 't2v');
      const targetRatio =
        autoRatioEnabled && rawImageSize
          ? detectTargetAspectRatio(rawImageSize.width, rawImageSize.height)
          : '16:9';
      setAspectRatio(targetRatio);
      applyVideoResolution(targetRatio, videoQualityProfile);
      setSteps(useNatural ? 24 : 8);
      setCfg(1.0);
      setTurboLoraStrength(useNatural ? 0 : 1.0);
      if (shouldReplacePrompt) setPositivePrompt(MUSIC_VIDEO_PRESETS[0].prompt);
      if (shouldReplaceAudio) setAudioPrompt(MUSIC_VIDEO_PRESETS[0].audio);
    }
  };

  const applyVideoResolution = (
    ratio: AspectRatioChoice,
    profile: VideoQualityProfile
  ) => {
    const isNatural = profile === 'natural_master';
    if (ratio === '9:16') {
      setWidth(isNatural ? 704 : 576);
      setHeight(isNatural ? 1248 : 1024);
    } else if (ratio === '3:4') {
      setWidth(isNatural ? 768 : 576);
      setHeight(isNatural ? 1024 : 768);
    } else if (ratio === '4:3') {
      setWidth(isNatural ? 1024 : 768);
      setHeight(isNatural ? 768 : 576);
    } else if (ratio === '16:9') {
      setWidth(isNatural ? 1248 : 1024);
      setHeight(isNatural ? 704 : 576);
    } else {
      setWidth(isNatural ? 896 : 768);
      setHeight(isNatural ? 896 : 768);
    }
  };

  const syncSettingsFromReferenceVideo = (
    vidW?: number | null,
    vidH?: number | null,
    durationSec?: number | null
  ) => {
    setVideoRenderEngine('tela_engine');
    setEnableSparkAttention(true);
    setTelaAudioMode('forced');
    setGenerationStyle('single_pass_take');

    if (vidW && vidH && vidW > 0 && vidH > 0) {
      const detected = detectVideoAspectRatio(vidW, vidH);
      setAspectRatio(detected);
      applyVideoResolution(detected, videoQualityProfile);
    }

    if (durationSec && durationSec > 0) {
      const matchedFrames = snapFramesToMiniMaxGrid(Math.round(durationSec * 24));
      setFrames(matchedFrames);
      const approxSec = Math.max(5, Math.round(matchedFrames / 24));
      setTotalDuration(approxSec);
      setSinglePassDuration(approxSec);
      if (matchedFrames > 362) {
        setEnableContextWindows(true);
      }
    }
  };

  const handleSelectVideoQualityProfile = (profile: VideoQualityProfile) => {
    setVideoQualityProfile(profile);
    applyVideoResolution(aspectRatio, profile);
    if (profile === 'natural_master') {
      setSteps(24);
      setCfg(1.0);
      setTurboLoraStrength(0);
    } else {
      setSteps(8);
      setCfg(1.0);
      setTurboLoraStrength(taskMode === 'nsfw_motion' ? 0.9 : 1.0);
    }
  };

  const applyResolutionForRatio = (
    ratio: AspectRatioChoice,
    targetTask: TaskMode,
    profile: VideoQualityProfile
  ) => {
    setAspectRatio(ratio);
    if (targetTask === 'image_gen' || targetTask === 'nsfw_image') {
      const useQwenList =
        (targetTask === 'image_gen' && normalImageEngine === 'qwen21') ||
        (targetTask === 'nsfw_image' && nsfwImageEngine !== 'minimax_4k_nsfw');
      const list = useQwenList ? NSFW_QWEN21_RESOLUTIONS : IMAGE_RESOLUTIONS;
      const matched = list.find((item) => item.ratio === ratio) || list[0];
      if (matched) {
        setWidth(matched.w);
        setHeight(matched.h);
      }
      return;
    }
    applyVideoResolution(ratio, profile);
  };

  const recropAttachedImage = async (
    targetRatio: AspectRatioChoice,
    sourceOverride?: string,
    dimsOverride?: { width: number; height: number } | null
  ) => {
    const src = sourceOverride || rawImagePreview || imagePreview;
    if (!src) return;
    const cropped = await cropImageToAspectRatio(src, targetRatio);
    setImagePreview(cropped.dataUrl);
    if (cropped.width > 0 && cropped.height > 0) {
      setInputImageSize({ width: cropped.width, height: cropped.height });
    } else if (dimsOverride) {
      setInputImageSize(dimsOverride);
    }
    setCroppedToRatio(cropped.wasCropped ? targetRatio : null);
  };

  const processIncomingReferenceImage = async (
    src: string,
    targetTask: TaskMode = taskMode,
    profile: VideoQualityProfile = videoQualityProfile
  ) => {
    setRawImagePreview(src);
    setCroppedToRatio(null);
    const dims = await getImageDimensions(src);
    if (!dims) {
      setImagePreview(src);
      setRawImageSize(null);
      setInputImageSize(null);
      return;
    }
    setRawImageSize(dims);
    const hasRefVideo =
      targetTask !== 'image_gen' &&
      targetTask !== 'nsfw_image' &&
      Boolean(referenceVideoFilename);
    const targetRatio = hasRefVideo
      ? aspectRatio
      : autoRatioEnabled
      ? detectTargetAspectRatio(dims.width, dims.height)
      : aspectRatio;
    if (autoRatioEnabled && !hasRefVideo) {
      applyResolutionForRatio(targetRatio, targetTask, profile);
    }
    if (autoCropEnabled) {
      await recropAttachedImage(targetRatio, src, dims);
    } else {
      setImagePreview(src);
      setInputImageSize(dims);
    }
  };

  const handleVideoAspectRatio = (ratio: AspectRatioChoice) => {
    setAspectRatio(ratio);
    applyVideoResolution(ratio, videoQualityProfile);
    if (autoCropEnabled && (rawImagePreview || imagePreview)) {
      void recropAttachedImage(ratio);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setInputImageFilename(file.name);
    setHasStaleRefWarning(false);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      void processIncomingReferenceImage(dataUrl, taskMode, videoQualityProfile);
      if (taskMode === 'image_gen' || taskMode === 'nsfw_image') {
        setMode('i2i');
      } else {
        setMode('i2v');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFetchImageFromUrl = async () => {
    if (!imageUrlInput.trim()) return;
    setIsFetchingImage(true);
    try {
      const res = await fetch('/api/fetch-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: imageUrlInput.trim(), expectedType: 'image' }),
      });
      const data = await res.json();
      const fetchedDataUrl = data.dataUrl || data.base64;
      if (!res.ok || !fetchedDataUrl) {
        throw new Error(data.error || 'ไม่สามารถดึงรูปภาพจากลิงก์นี้ได้');
      }
      setInputImageFilename(data.filename || 'remote_image.png');
      setHasStaleRefWarning(false);
      await processIncomingReferenceImage(fetchedDataUrl, taskMode, videoQualityProfile);
      setMode(taskMode === 'image_gen' || taskMode === 'nsfw_image' ? 'i2i' : 'i2v');
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsFetchingImage(false);
    }
  };

  const handleLastFrameUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLastFrameFilename(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      setLastFramePreview(ev.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  const clearReferenceVideo = () => {
    setReferenceVideoBase64(null);
    setReferenceVideoPreviewUrl(null);
    setReferenceVideoFilename('');
    setReferenceVideoMeta(null);
    setReferenceVideoError(null);
    setTelaAudioMode('generate');
    setHasStaleRefWarning(false);
  };

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReferenceVideoError(null);
    setHasStaleRefWarning(false);
    setReferenceVideoFilename(file.name);
    const baseSizeMb = Number((file.size / (1024 * 1024)).toFixed(2));
    setReferenceVideoMeta({
      title: file.name,
      sizeMb: baseSizeMb,
      source: 'file',
    });

    // Probe width, height, and duration locally so we can auto-sync Tela size, audio=forced & 17k+5 frames
    syncSettingsFromReferenceVideo(null, null, null);
    const probeUrl = URL.createObjectURL(file);
    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.muted = true;
    const cleanupProbe = () => {
      probeVideo.onloadedmetadata = null;
      probeVideo.onerror = null;
      URL.revokeObjectURL(probeUrl);
    };
    probeVideo.onloadedmetadata = () => {
      const vw = probeVideo.videoWidth || null;
      const vh = probeVideo.videoHeight || null;
      const dur =
        Number.isFinite(probeVideo.duration) && probeVideo.duration > 0
          ? Number(probeVideo.duration.toFixed(2))
          : null;
      setReferenceVideoMeta({
        title: file.name,
        duration: dur,
        width: vw,
        height: vh,
        sizeMb: baseSizeMb,
        source: 'file',
      });
      syncSettingsFromReferenceVideo(vw, vh, dur);
      cleanupProbe();
    };
    probeVideo.onerror = () => {
      cleanupProbe();
    };
    probeVideo.src = probeUrl;

    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      setReferenceVideoBase64(dataUrl);
      setReferenceVideoPreviewUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadReferenceVideo = async () => {
    const trimmedUrl = referenceVideoUrlInput.trim();
    if (!trimmedUrl) {
      setReferenceVideoError('กรุณาวางลิงก์คลิปก่อนกดดึงครับ');
      return;
    }
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      setReferenceVideoError('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://');
      return;
    }
    const cleanSidecar = (sidecarUrl || '').trim().replace(/\/+$/, '');
    if (!cleanSidecar || !isSidecarConnected) {
      setReferenceVideoError(
        'ยังไม่ได้เชื่อมต่อ Local Sidecar (port 8189) กรุณาเปิด Sidecar ก่อนดึงคลิปจากลิงก์ครับ'
      );
      return;
    }

    const parsedStart = Number.parseFloat(referenceVideoStartSec);
    const startSec = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 0;

    setIsDownloadingVideo(true);
    setReferenceVideoError(null);
    try {
      const res = await ComfyApiClient.downloadReferenceVideoFromUrl(
        cleanSidecar,
        trimmedUrl,
        startSec,
        undefined,
        referenceVideoCookieSource || undefined
      );
      if (!res?.success || !res.input_filename) {
        throw new Error('Sidecar ไม่ได้ส่งชื่อไฟล์คลิปกลับมา');
      }
      // Do NOT set referenceVideoBase64 here: file is already saved inside ComfyUI/input/
      setReferenceVideoBase64(null);
      setHasStaleRefWarning(false);
      setReferenceVideoFilename(res.input_filename);
      const previewPath = res.preview_path || `/inputs/${encodeURIComponent(res.input_filename)}`;
      setReferenceVideoPreviewUrl(
        `/api/proxy?targetUrl=${encodeURIComponent(`${cleanSidecar}${previewPath}`)}`
      );
      setReferenceVideoMeta({
        title: res.title || res.input_filename,
        duration: res.duration_seconds ?? null,
        width: res.width ?? null,
        height: res.height ?? null,
        sizeMb: res.size_mb,
        source: 'url',
      });
      syncSettingsFromReferenceVideo(res.width ?? null, res.height ?? null, res.duration_seconds ?? null);
    } catch (err: any) {
      setReferenceVideoError(err?.message || 'ดาวน์โหลดคลิปจากลิงก์ไม่สำเร็จ');
    } finally {
      setIsDownloadingVideo(false);
    }
  };

  const handleSubmit = async (autoStart: boolean) => {
    let finalVisualPrompt = positivePrompt.trim();
    let finalAudioPrompt = audioPrompt.trim();
    const originalThaiPrompt = containsThai(finalVisualPrompt)
      ? finalVisualPrompt
      : savedOriginalThaiPrompt || undefined;
    const originalThaiAudioPrompt = containsThai(finalAudioPrompt) ? finalAudioPrompt : undefined;

    if (autoTranslate && (originalThaiPrompt || originalThaiAudioPrompt)) {
      setIsTranslating(true);
      try {
        if (originalThaiPrompt) {
          finalVisualPrompt = await translateText(finalVisualPrompt);
          setPositivePrompt(finalVisualPrompt);
        }
        if (!isImageTask && originalThaiAudioPrompt) {
          finalAudioPrompt = await translateText(finalAudioPrompt);
          setAudioPrompt(finalAudioPrompt);
        }
      } finally {
        setIsTranslating(false);
      }
    }

    const effectiveImageSteps = isUsingMiniMaxImage
      ? 6
      : isUsingQwenImage
      ? steps >= 4
        ? steps
        : 8
      : steps;

    const effectiveImageCfg = isUsingMiniMaxImage
      ? 1.0
      : isUsingQwenImage
      ? cfg >= 1.0
        ? cfg
        : 1.0
      : cfg;

    const baseConfig: PromptConfig = {
      taskMode,
      modelEngine: taskMode,
      mode,
      imagePrecision,
      normalImageEngine: taskMode === 'image_gen' ? normalImageEngine : undefined,
      nsfwImageEngine: taskMode === 'nsfw_image' ? nsfwImageEngine : undefined,
      qwenRefMode: isUsingQwenImage ? qwenRefMode : undefined,
      videoQualityProfile: !isImageTask ? videoQualityProfile : undefined,
      videoRefMode: !isImageTask ? videoRefMode : undefined,
      videoR2vCheckpoint: !isImageTask ? videoR2vCheckpoint : undefined,
      videoRenderEngine: !isImageTask ? videoRenderEngine : undefined,
      telaStepCache: !isImageTask && videoRenderEngine === 'tela_engine' ? telaStepCache : undefined,
      telaAudioMode: !isImageTask && videoRenderEngine === 'tela_engine' ? telaAudioMode : undefined,
      enableSparkAttention: !isImageTask ? enableSparkAttention : undefined,
      sparkKeepPercent: !isImageTask && enableSparkAttention ? sparkKeepPercent : undefined,
      enableContextWindows: !isImageTask
        ? enableContextWindows || (generationStyle === 'single_pass_take' && frames > 362)
        : undefined,
      contextWindowLength: !isImageTask ? 124 : undefined,
      generationStyle,
      positivePrompt: finalVisualPrompt,
      audioPrompt: isImageTask || (videoRenderEngine === 'tela_engine' && telaAudioMode !== 'generate') ? '' : finalAudioPrompt,
      negativePrompt,
      aspectRatio,
      width,
      height,
      frames: isImageTask ? 1 : snapFramesToMiniMaxGrid(frames),
      steps: effectiveImageSteps,
      cfg: effectiveImageCfg,
      seed,
      randomizeSeed,
      turboLoraStrength,
      uncensoredLoraStrength,
      inputImageBase64: imagePreview || undefined,
      inputImageFilename: inputImageFilename || undefined,
      inputImageWidth: inputImageSize?.width,
      inputImageHeight: inputImageSize?.height,
      lastFrameImageBase64:
        !isImageTask && videoRefMode === 'i2v_first_frame' ? lastFramePreview || undefined : undefined,
      lastFrameImageFilename:
        !isImageTask && videoRefMode === 'i2v_first_frame' ? lastFrameFilename || undefined : undefined,
      referenceVideoBase64: referenceVideoBase64 || undefined,
      referenceVideoFilename: referenceVideoFilename || undefined,
      originalThaiPrompt,
      originalThaiAudioPrompt,
      totalDurationSeconds:
        isImageTask
          ? 0
          : generationStyle === 'single_pass_take'
          ? singlePassDuration
          : totalDuration,
    };

    // Multi-image variations from 1 prompt (1, 2, 3, 4 images for culling)
    if (isImageTask && imageBatchCount > 1) {
      const batchGroupId = `batch_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const usedSeeds = new Set<number>();
      const baseSeedNum = Number.isFinite(baseConfig.seed) ? baseConfig.seed : 42;
      const batchConfigs: PromptConfig[] = Array.from({ length: imageBatchCount }, (_, idx) => {
        let variationSeed: number;
        if (baseConfig.randomizeSeed) {
          do {
            variationSeed = Math.floor(Math.random() * 9007199254740991);
          } while (usedSeeds.has(variationSeed));
        } else {
          variationSeed = baseSeedNum + idx;
        }
        usedSeeds.add(variationSeed);
        return {
          ...baseConfig,
          batchGroupId,
          variationIndex: idx + 1,
          variationTotal: imageBatchCount,
          seed: variationSeed,
          randomizeSeed: false,
        };
      });
      onAddToQueue(batchConfigs, autoStart);
      return;
    }

    // Multi-shot sequential video support (5s + 5s + ... with Last-Frame Chaining + Auto-Merge)
    const numSegments = Math.max(1, Math.floor(totalDuration / 5));
    if (
      !isImageTask &&
      generationStyle === 'sequential_storyboard' &&
      numSegments > 1
    ) {
      // Split into per-shot beats ONLY if user wrote explicit scene markers/transitions;
      // otherwise instruct shots 2..N to smoothly continue motion from the previous shot's last frame.
      const sourceForSplit = (originalThaiPrompt || finalVisualPrompt).trim();
      let explicitBeats: string[] = [];
      const bracketSplit = sourceForSplit
        .split(/\[(?:ฉาก|shot|scene|part|ตอนที่)?\s*\d+\]/i)
        .map((s) => s.trim())
        .filter(Boolean);
      if (bracketSplit.length >= 2) {
        explicitBeats = bracketSplit;
      } else {
        const numberedSplit = sourceForSplit
          .split(/\n?\s*(?:\d+[\.\)]|\bช็อตที่\s*\d+:?|\bฉากที่\s*\d+:?|\bตอนที่\s*\d+:?)\s*/i)
          .map((s) => s.trim())
          .filter(Boolean);
        if (numberedSplit.length >= 2) {
          explicitBeats = numberedSplit;
        } else {
          const transitionSplit = sourceForSplit
            .split(/\s*(?:จากนั้น|หลังจากนั้น|ต่อมา|ถัดมา|และในที่สุด|\band then\b|\bafter that\b|\bthen\b|\bnext\b)\s*/i)
            .map((s) => s.trim())
            .filter(Boolean);
          if (transitionSplit.length >= 2) {
            explicitBeats = transitionSplit;
          }
        }
      }

      let shotPrompts: string[] = [];
      if (explicitBeats.length >= 2) {
        const translatedBeats = await Promise.all(
          explicitBeats.map(async (beat) =>
            autoTranslate && containsThai(beat) ? await translateText(beat) : beat
          )
        );
        shotPrompts = Array.from({ length: numSegments }, (_, idx) => {
          const beatText = translatedBeats[Math.min(idx, translatedBeats.length - 1)];
          return idx === 0
            ? beatText
            : `Seamless continuous motion continuing directly from the previous frame: ${beatText}`;
        });
      } else {
        shotPrompts = Array.from({ length: numSegments }, (_, idx) =>
          idx === 0
            ? finalVisualPrompt
            : `Seamless continuous continuation from the previous frame, smooth uninterrupted action and natural progression (part ${idx + 1} of ${numSegments}): ${finalVisualPrompt}`
        );
      }

      const groupId = `story_${Date.now()}`;
      const segmentConfigs: PromptConfig[] = Array.from({ length: numSegments }, (_, idx) => ({
        ...baseConfig,
        frames: 124, // Each chained segment is 5.1s (124 frames)
        positivePrompt: shotPrompts[idx],
        // CRITICAL: Only Shot 1 uses the user's initial reference image;
        // Shots 2..N receive the extracted last frame of the previous shot automatically!
        inputImageBase64: idx === 0 ? baseConfig.inputImageBase64 : undefined,
        inputImageFilename: idx === 0 ? baseConfig.inputImageFilename : undefined,
        storyGroupId: groupId,
        segmentCount: numSegments,
        currentSegmentIndex: idx + 1,
        extensionStrategy,
        seed: baseConfig.randomizeSeed
          ? Math.floor(Math.random() * 9007199254740991)
          : baseConfig.seed + idx,
        randomizeSeed: false,
      }));
      onAddToQueue(segmentConfigs, autoStart);
      return;
    }

    onAddToQueue(baseConfig, autoStart);
  };

  return (
    <div className="bg-studio-900 border border-studio-800 rounded-2xl p-5 shadow-lg space-y-5">
      {/* ================================================================= */}
      {/* WIZARD HEADER & STEP PROGRESS BAR (1 -> 2 -> 3)                   */}
      {/* ================================================================= */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-studio-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <span>สตูดิโอสร้างภาพ 4K & วิดีโอพร้อมเสียง (Guided 1-2-3 Wizard)</span>
          </h2>
          <p className="text-xs text-gray-400 mt-0.5">
            ทำตาม 3 ขั้นตอนง่ายๆ ด้านล่าง: เลือกประเภทงาน → ใส่คำสั่ง/รูปต้นแบบ → กดสั่งรันบน GPU
          </p>
        </div>

        {/* Quick Actions + Layout Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={onOpenStoryboard}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600/25 to-indigo-600/25 hover:from-fuchsia-600/40 hover:to-indigo-600/40 border border-fuchsia-500/40 text-fuchsia-200 text-xs font-bold transition shadow-sm"
          >
            <BookOpen className="w-3.5 h-3.5 text-fuchsia-300" />
            <span>📖 สร้าง Storyboard การ์ตูน/มังงะ</span>
          </button>

          <button
            type="button"
            onClick={onOpenVault}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-200 text-xs font-semibold transition"
          >
            <BookMarked className="w-3.5 h-3.5 text-indigo-400" />
            <span>คลังพรอมต์ ({vaultCount})</span>
          </button>

          <div className="flex items-center space-x-1.5 bg-studio-950 p-1 rounded-xl border border-studio-800">
            <button
              type="button"
              onClick={() => setWizardLayout('columns')}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                wizardLayout === 'columns'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              <span>แสดงครบ 3 ขั้นในหน้าเดียว</span>
            </button>
            <button
              type="button"
              onClick={() => setWizardLayout('step')}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                wizardLayout === 'step'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>แสดงทีละขั้นตอน</span>
            </button>
          </div>
        </div>
      </div>

      {/* Stepper Pills */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveStep(1)}
          className={`p-3 rounded-xl border text-left transition flex items-center justify-between ${
            activeStep === 1
              ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm'
              : 'bg-studio-950 border-studio-800 text-gray-300 hover:border-studio-700'
          }`}
        >
          <div className="flex items-center space-x-2.5">
            <span
              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                activeStep === 1 ? 'bg-indigo-600 text-white' : 'bg-studio-800 text-indigo-400'
              }`}
            >
              1
            </span>
            <div>
              <div className="text-xs font-bold">ขั้นที่ 1: เลือกประเภทงาน</div>
              <div className="text-[11px] text-indigo-300">
                {taskMode === 'image_gen'
                  ? normalImageEngine === 'qwen21'
                    ? '✨ สร้างภาพนิ่ง (Qwen-Image 2.1)'
                    : '🖼️ สร้างภาพนิ่ง 4K (MiniMax-H3-Image)'
                  : taskMode === 'nsfw_image'
                  ? '🔞 สร้างภาพนิ่ง NSFW (Photoreal & 4K)'
                  : taskMode === 'tiktok'
                  ? '📱 วิดีโอโฆษณา TikTok'
                  : taskMode === 'nsfw_motion'
                  ? '💃 วิดีโอเต้น Motion Mimic'
                  : '🎵 มิวสิกวิดีโอ & ภาพยนตร์'}
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-500" />
        </button>

        <button
          type="button"
          onClick={() => setActiveStep(2)}
          className={`p-3 rounded-xl border text-left transition flex items-center justify-between ${
            activeStep === 2
              ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm'
              : 'bg-studio-950 border-studio-800 text-gray-300 hover:border-studio-700'
          }`}
        >
          <div className="flex items-center space-x-2.5">
            <span
              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                activeStep === 2 ? 'bg-indigo-600 text-white' : 'bg-studio-800 text-indigo-400'
              }`}
            >
              2
            </span>
            <div>
              <div className="text-xs font-bold">ขั้นที่ 2: คำสั่ง & รูปต้นแบบ</div>
              <div className="text-[11px] text-gray-400 truncate max-w-[180px]">
                {imagePreview ? `แนบรูป: ${inputImageFilename}` : 'พิมพ์ไทย/อังกฤษ แปลอัตโนมัติ'}
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-500" />
        </button>

        <button
          type="button"
          onClick={() => setActiveStep(3)}
          className={`p-3 rounded-xl border text-left transition flex items-center justify-between ${
            activeStep === 3
              ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm'
              : 'bg-studio-950 border-studio-800 text-gray-300 hover:border-studio-700'
          }`}
        >
          <div className="flex items-center space-x-2.5">
            <span
              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                activeStep === 3 ? 'bg-indigo-600 text-white' : 'bg-studio-800 text-indigo-400'
              }`}
            >
              3
            </span>
            <div>
              <div className="text-xs font-bold">ขั้นที่ 3: ขนาดภาพ & สั่งรัน</div>
              <div className="text-[11px] text-emerald-400">
                {width}×{height}
                {isImageTask && imageBatchCount > 1 ? ` • ${imageBatchCount} รูป` : ''} •{' '}
                {isUsingMiniMaxImage ? '6 Steps' : `${steps} Steps`}
              </div>
            </div>
          </div>
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
        </button>
      </div>

      {/* ================================================================= */}
      {/* 3-COLUMN WIZARD BODY                                              */}
      {/* ================================================================= */}
      <div
        className={
          wizardLayout === 'columns'
            ? 'grid grid-cols-1 xl:grid-cols-12 gap-5 items-start'
            : 'space-y-5'
        }
      >
        {/* --------------------------------------------------------------- */}
        {/* STEP 1: CHOOSE TASK MODE & SUB-MODE                             */}
        {/* --------------------------------------------------------------- */}
        {(wizardLayout === 'columns' || activeStep === 1) && (
          <div
            onClick={() => setActiveStep(1)}
            className={`${
              wizardLayout === 'columns' ? 'xl:col-span-4' : ''
            } bg-studio-950/90 border rounded-2xl p-4 space-y-4 transition ${
              activeStep === 1 ? 'border-indigo-500/60' : 'border-studio-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                1️⃣ เลือกสิ่งที่คุณอยากสร้าง
              </span>
              <span className="text-[11px] text-gray-400">คลิกเลือก 1 โหมด</span>
            </div>

            <div className="space-y-2.5">
              {/* Card 1: 4K Image Studio */}
              <button
                type="button"
                onClick={() => handleSelectTaskMode('image_gen')}
                className={`w-full p-3.5 rounded-xl border text-left transition ${
                  taskMode === 'image_gen'
                    ? 'bg-studio-950 bg-gradient-to-r from-amber-500/15 via-indigo-500/15 to-purple-500/15 border-amber-400/70 shadow-md'
                    : 'bg-studio-900 border-studio-800 hover:border-studio-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <ImageIcon className="w-4 h-4 text-amber-400" />
                    <span className="text-sm font-bold text-white">
                      🖼️ สร้างภาพนิ่ง 4K / แก้ไขภาพ
                    </span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-black">
                    H3-4K + Qwen 2.1
                  </span>
                </div>
                <p className="text-xs text-gray-300 mt-1.5 leading-relaxed">
                  รองรับ <strong>MiniMax-H3 4K แท้ (4096×4096)</strong> และ{' '}
                  <strong>Qwen-Image 2.1 (Omni Turbo 8-Step)</strong> สร้างใหม่หรือแก้ไขภาพได้ทันที
                </p>
              </button>

              {/* Card 1B: NSFW Image Studio (Always visible) */}
              <button
                type="button"
                onClick={() => handleSelectTaskMode('nsfw_image')}
                className={`w-full p-3.5 rounded-xl border text-left transition ${
                  taskMode === 'nsfw_image'
                    ? 'bg-gradient-to-r from-rose-600/25 via-pink-600/20 to-purple-600/20 border-rose-400 shadow-md'
                    : 'bg-studio-900 border-rose-500/35 hover:border-rose-400/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 min-w-0">
                    <Flame className="w-4 h-4 text-rose-400 shrink-0" />
                    <span className="text-sm font-bold text-white truncate">
                      🔞 สร้างภาพนิ่ง NSFW (Photoreal & 4K)
                    </span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-500 text-white shrink-0">
                    ใหม่! Qwen 2.1 + 4K
                  </span>
                </div>
                <p className="text-xs text-rose-100/80 mt-1.5 leading-relaxed">
                  รองรับ <strong>Qwen-Image 2.1 Uncensored (Omni Turbo 8-Step)</strong> และ{' '}
                  <strong>MiniMax-H3 4K + MysticXXX</strong> ส่งต่อทำคลิปขยับได้ทันที
                </p>
              </button>

              {/* Card 2: TikTok Commercial Video */}
              <button
                type="button"
                onClick={() => handleSelectTaskMode('tiktok')}
                className={`w-full p-3.5 rounded-xl border text-left transition ${
                  taskMode === 'tiktok'
                    ? 'bg-indigo-600/20 border-indigo-500 shadow-md'
                    : 'bg-studio-900 border-studio-800 hover:border-studio-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <ShoppingBag className="w-4 h-4 text-indigo-400" />
                    <span className="text-sm font-bold text-white">
                      📱 วิดีโอโฆษณา TikTok (พร้อมเสียง)
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                    9:16 Рекомендуем
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  สร้างคลิปโฆษณาสินค้า/นางแบบแนวตั้ง พร้อมเสียงเอฟเฟกต์สเตอริโอใน 8 Steps
                </p>
              </button>

              {/* Card 3: NSFW & Motion Mimic */}
              <button
                type="button"
                onClick={() => handleSelectTaskMode('nsfw_motion')}
                className={`w-full p-3.5 rounded-xl border text-left transition ${
                  taskMode === 'nsfw_motion'
                    ? 'bg-rose-600/20 border-rose-500 shadow-md'
                    : 'bg-studio-900 border-studio-800 hover:border-studio-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Flame className="w-4 h-4 text-rose-400" />
                    <span className="text-sm font-bold text-white">
                      💃 วิดีโอเต้นตามคลิป / Uncensored
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/20 text-rose-300">
                    Hybrid + MysticXXX
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  ใช้รูปตัวละคร + คลิปท่าทางต้นแบบ เพื่อสร้างวิดีโอเต้นหรือเคลื่อนไหวสมจริง
                </p>
              </button>

              {/* Card 4: Music Video & Storyboard */}
              <button
                type="button"
                onClick={() => handleSelectTaskMode('music_video')}
                className={`w-full p-3.5 rounded-xl border text-left transition ${
                  taskMode === 'music_video'
                    ? 'bg-cyan-600/20 border-cyan-500 shadow-md'
                    : 'bg-studio-900 border-studio-800 hover:border-studio-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Music className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-bold text-white">
                      🎵 มิวสิกวิดีโอ & ภาพยนตร์ต่อเนื่อง
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                    5s – 60s
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  งานภาพยนตร์แนวนอน 16:9 รองรับการต่อความยาวหลายช็อตอัตโนมัติพร้อมดนตรี
                </p>
              </button>
            </div>

            {/* Sub-Mode Toggle inside Step 1 */}
            <div className="pt-2 border-t border-studio-800 space-y-2">
              <label className="block text-xs font-semibold text-gray-300">
                รูปแบบการตั้งต้น (Input Mode):
              </label>
              {isImageTask ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('t2i')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                      mode === 't2i'
                        ? taskMode === 'nsfw_image'
                          ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                          : 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-studio-900 border-studio-800 text-gray-400'
                    }`}
                  >
                    ✨ สร้างภาพใหม่ (T2I)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('i2i')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                      mode === 'i2i'
                        ? taskMode === 'nsfw_image'
                          ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                          : 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-studio-900 border-studio-800 text-gray-400'
                    }`}
                  >
                    🪄 แก้ไขจากรูป (I2I)
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('t2v')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                      mode === 't2v'
                        ? 'bg-indigo-600/25 border-indigo-400 text-indigo-200'
                        : 'bg-studio-900 border-studio-800 text-gray-400'
                    }`}
                  >
                    ✍️ สร้างจากข้อความ (T2V)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('i2v')}
                    className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                      mode === 'i2v'
                        ? 'bg-indigo-600/25 border-indigo-400 text-indigo-200'
                        : 'bg-studio-900 border-studio-800 text-gray-400'
                    }`}
                  >
                    🖼️ นำรูปมาขยับ (I2V)
                  </button>
                </div>
              )}
            </div>

            {wizardLayout === 'step' && (
              <button
                type="button"
                onClick={() => setActiveStep(2)}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
              >
                ไปขั้นที่ 2: ใส่คำสั่ง & รูปต้นแบบ →
              </button>
            )}
          </div>
        )}

        {/* --------------------------------------------------------------- */}
        {/* STEP 2: PROMPT, PRESETS & REFERENCE MEDIA                       */}
        {/* --------------------------------------------------------------- */}
        {(wizardLayout === 'columns' || activeStep === 2) && (
          <div
            onClick={() => setActiveStep(2)}
            className={`${
              wizardLayout === 'columns' ? 'xl:col-span-5' : ''
            } bg-studio-950/90 border rounded-2xl p-4 space-y-4 transition ${
              activeStep === 2 ? 'border-indigo-500/60' : 'border-studio-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                2️⃣ ใส่คำสั่ง Prompt & รูปอ้างอิง
              </span>
              <label className="flex items-center space-x-1.5 text-xs text-emerald-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoTranslate}
                  onChange={(e) => setAutoTranslate(e.target.checked)}
                  className="rounded accent-emerald-500"
                />
                <span>แปลไทย → อังกฤษอัตโนมัติ</span>
              </label>
            </div>

            {/* AI Prompt Plus (Qwen4 Colab / Ollama Local Gemma 4 / OpenRouter API) */}
            <PromptPlusPanel
              llmUrl={llmUrl}
              llmProviderMode={llmProviderMode}
              llmApiKey={llmApiKey}
              llmModel={llmModel}
              ollamaModels={ollamaModels}
              isLlmConnected={isLlmConnected}
              llmProfile={llmProfile}
              llmVisionEnabled={llmVisionEnabled}
              onSwitchLlmMode={onSwitchLlmMode}
              onChangeLlmModel={onChangeLlmModel}
              taskMode={taskMode}
              normalImageEngine={normalImageEngine}
              nsfwImageEngine={nsfwImageEngine}
              videoRefMode={!isImageTask ? videoRefMode : undefined}
              positivePrompt={positivePrompt}
              audioPrompt={audioPrompt}
              negativePrompt={negativePrompt}
              imagePreview={imagePreview}
              inputImageFilename={inputImageFilename}
              hasReferenceVideo={!isImageTask && Boolean(referenceVideoFilename)}
              onApplyExpanded={(res) => {
                setPositivePrompt(res.expandedPrompt);
                if (res.audioPrompt) setAudioPrompt(res.audioPrompt);
                if (res.negativePrompt) setNegativePrompt(res.negativePrompt);
                if (res.originalThai) setSavedOriginalThaiPrompt(res.originalThai);
              }}
              onSaveToVault={onSaveToVault}
            />

            {/* Main Visual Prompt Input */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white">
                  {taskMode === 'image_gen'
                    ? normalImageEngine === 'qwen21'
                      ? 'คำบรรยายภาพ Qwen-Image 2.1 (พิมพ์ภาษาไทยหรืออังกฤษได้เลย)'
                      : 'คำบรรยายภาพ 4K (พิมพ์ภาษาไทยหรืออังกฤษได้เลย)'
                    : taskMode === 'nsfw_image'
                    ? '🔞 คำบรรยายภาพ NSFW (พิมพ์ประโยคอธิบายภาพไทยหรืออังกฤษได้เลย)'
                    : 'คำบรรยายฉากและท่าทางวิดีโอ (พิมพ์ไทยหรืออังกฤษ)'}
                </label>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!isImageTask && referenceVideoFilename && (
                    <button
                      type="button"
                      onClick={() => {
                        setPositivePrompt(SIX_SECTION_TEMPLATE);
                        setTelaAudioMode('forced');
                      }}
                      className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 text-[11px] font-semibold hover:bg-cyan-500/30 transition"
                    >
                      + เทมเพลต 6-Section (ตามคลิป)
                    </button>
                  )}

                  {!isImageTask && imagePreview && videoRefMode === 'r2v_character_ref' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPositivePrompt((prev) =>
                            prev.includes('<Picture 1>')
                              ? prev
                              : `Use <Picture 1> as the character reference. ${prev}`
                          )
                        }
                        className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold"
                      >
                        + แทรก &lt;Picture 1&gt; (R2V)
                      </button>
                    )}

                  {isUsingMiniMaxImage && mode === 'i2i' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPositivePrompt((prev) =>
                            prev.includes('<Picture 1>') ? prev : `Edit <Picture 1> ${prev}`
                          )
                        }
                        className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-semibold"
                      >
                        + แทรก &lt;Picture 1&gt;
                      </button>
                    )}

                  {isUsingQwenImage && mode === 'i2i' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPositivePrompt((prev) =>
                            prev.includes('<image1>')
                              ? prev
                              : `Using <image1> as the character reference, ${prev}`
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          taskMode === 'nsfw_image'
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        + แทรก &lt;image1&gt;
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={handleManualTranslate}
                    disabled={isTranslating}
                    className="flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-xs font-medium transition"
                  >
                    {isTranslating ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Languages className="w-3 h-3" />
                    )}
                    <span>แปลเป็นอังกฤษตอนนี้</span>
                  </button>
                </div>
              </div>

              <textarea
                rows={4}
                value={positivePrompt}
                onChange={(e) => setPositivePrompt(e.target.value)}
                placeholder="พิมพ์สิ่งที่ต้องการสร้างเป็นภาษาไทยหรืออังกฤษ เช่น นางแบบถือขวดเซรั่มท่ามกลางหยดน้ำ แสงสตูดิโอ 4K..."
                className="w-full rounded-xl bg-studio-900 border border-studio-800 focus:border-indigo-500 p-3 text-xs text-gray-100 leading-relaxed focus:outline-none"
              />
            </div>

            {/* Reference Image Upload Box (Shown prominently when in I2I / I2V or optional) */}
            <div className="bg-studio-900 border border-studio-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-200 flex items-center space-x-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {isUsingQwenImage
                      ? 'รูปอ้างอิงตัวละคร / ต้นแบบ (Qwen 2.1 Reference / <image1>)'
                      : isImageTask
                      ? 'รูปอ้างอิงสำหรับแก้ไขภาพ (MiniMax I2I / <Picture 1>)'
                      : videoRefMode === 'r2v_character_ref'
                      ? 'รูปตัวละครอ้างอิง (R2V Character Ref / <Picture 1>)'
                      : 'รูปภาพต้นแบบสำหรับขยับเป็นวิดีโอ (First Frame)'}
                  </span>
                </span>

                <div className="flex bg-studio-950 p-0.5 rounded-lg border border-studio-800 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setImageSourceMode('file')}
                    className={`px-2 py-0.5 rounded ${
                      imageSourceMode === 'file' ? 'bg-indigo-600 text-white' : 'text-gray-400'
                    }`}
                  >
                    อัปโหลดไฟล์
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageSourceMode('url')}
                    className={`px-2 py-0.5 rounded ${
                      imageSourceMode === 'url' ? 'bg-indigo-600 text-white' : 'text-gray-400'
                    }`}
                  >
                    วางลิงก์ URL
                  </button>
                </div>
              </div>

              {imagePreview ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between bg-studio-950 p-2.5 rounded-xl border border-emerald-500/40">
                    <div className="flex items-center space-x-3 min-w-0">
                      <img
                        src={imagePreview}
                        alt="Reference"
                        className="w-12 h-12 rounded-lg object-cover border border-studio-700"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-emerald-300 truncate">
                          ✓ แนบรูปแล้ว: {inputImageFilename}
                        </div>
                        <div className="text-[11px] text-gray-400">
                          {isImageTask
                            ? 'พร้อมใช้เป็นรูปอ้างอิง / แก้ไขภาพ (Image-to-Image)'
                            : videoRefMode === 'r2v_character_ref'
                            ? 'พร้อมใช้เป็น Character Ref (R2V — ไม่ตรึงเฟรมแรก ตัวละครขยับอิสระ)'
                            : 'พร้อมใช้เป็นเฟรมแรกของวิดีโอ (I2V First-Frame)'}
                        </div>
                        {inputImageSize && (
                          <div className="text-[10px] text-amber-300/90 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>
                              📐 {inputImageSize.width}×{inputImageSize.height} ·{' '}
                              {getOrientationLabel(inputImageSize.width, inputImageSize.height)}
                            </span>
                            {croppedToRatio && (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-semibold">
                                ✂️ ตัดขอบ {croppedToRatio} แล้ว
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setImagePreview(null);
                        setRawImagePreview(null);
                        setRawImageSize(null);
                        setCroppedToRatio(null);
                        setInputImageFilename('');
                        setInputImageSize(null);
                        setLastFramePreview(null);
                        setLastFrameFilename('');
                        setMode(isImageTask ? 't2i' : 't2v');
                      }}
                      className="p-1.5 rounded-lg bg-studio-900 hover:bg-rose-600/20 text-gray-400 hover:text-rose-400"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Auto Ratio & Crop-to-Ratio Bar */}
                  <div className="bg-studio-950/90 border border-studio-800 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center space-x-1.5 text-emerald-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoRatioEnabled}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setAutoRatioEnabled(next);
                            if (next && rawImageSize) {
                              const detected = detectTargetAspectRatio(
                                rawImageSize.width,
                                rawImageSize.height
                              );
                              applyResolutionForRatio(detected, taskMode, videoQualityProfile);
                              if (autoCropEnabled) {
                                void recropAttachedImage(detected);
                              }
                            }
                          }}
                          className="rounded accent-emerald-500"
                        />
                        <span>📐 Auto Ratio ตามรูป</span>
                      </label>
                      <label className="flex items-center space-x-1.5 text-amber-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoCropEnabled}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setAutoCropEnabled(next);
                            if (next) {
                              void recropAttachedImage(aspectRatio);
                            } else if (rawImagePreview) {
                              setImagePreview(rawImagePreview);
                              setInputImageSize(rawImageSize);
                              setCroppedToRatio(null);
                            }
                          }}
                          className="rounded accent-amber-500"
                        />
                        <span>✂️ ตัดขอบตรงสัดส่วนอัตโนมัติ</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-1">
                      {(['9:16', '16:9', '1:1'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            applyResolutionForRatio(r, taskMode, videoQualityProfile);
                            void recropAttachedImage(r);
                          }}
                          className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition ${
                            croppedToRatio === r || (!croppedToRatio && aspectRatio === r)
                              ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                              : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-white'
                          }`}
                          title={`ตัดขอบรูปให้ตรงสัดส่วน ${r} และตั้งค่าคลิป/ภาพเป็น ${r}`}
                        >
                          ✂️ {r}
                        </button>
                      ))}
                      {croppedToRatio && rawImagePreview && (
                        <button
                          type="button"
                          onClick={() => {
                            setImagePreview(rawImagePreview);
                            setInputImageSize(rawImageSize);
                            setCroppedToRatio(null);
                          }}
                          className="px-2 py-0.5 rounded border border-studio-700 bg-studio-900 text-gray-300 hover:text-white text-[10px]"
                          title="คืนค่ารูปต้นฉบับก่อนตัดขอบ"
                        >
                          ↩️ ต้นฉบับ
                        </button>
                      )}
                    </div>
                  </div>

                  {!isImageTask && (
                    <div className="bg-studio-950/90 border border-emerald-500/30 rounded-xl p-2.5 space-y-2">
                      <div className="text-[11px] font-semibold text-emerald-300">
                        โหมดการใช้รูปในวิดีโอ MiniMax-H3 (วิธีปลดล็อกให้ขยับทั้งตัว):
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setVideoRefMode('i2v_first_frame')}
                          className={`p-2 rounded-lg border text-left text-[11px] transition ${
                            videoRefMode === 'i2v_first_frame'
                              ? 'bg-indigo-500/20 border-indigo-400 text-white'
                              : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                          }`}
                        >
                          <div className="font-bold">🎞️ ยึดเป็นเฟรมแรก (I2V / FL2VA)</div>
                          <div className="text-[10px] opacity-80 mt-0.5">
                            เริ่มต่อจากภาพนี้เป๊ะ 100% + ใส่เฟรมสุดท้าย (Last Frame) ล็อกปลายทางได้
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setVideoRefMode('r2v_character_ref')}
                          className={`p-2 rounded-lg border text-left text-[11px] transition ${
                            videoRefMode === 'r2v_character_ref'
                              ? 'bg-emerald-500/20 border-emerald-400 text-white'
                              : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                          }`}
                        >
                          <div className="font-bold">🧍 อ้างอิงตัวละคร ขยับอิสระ (R2V)</div>
                          <div className="text-[10px] opacity-80 mt-0.5">
                            ใช้ &lt;Picture 1&gt; คงหน้า/หุ่น/ชุด แต่ไม่ตรึงเฟรม 0 แก้ปัญหาตัวแข็งขยับแค่แขน!
                          </div>
                        </button>
                      </div>

                      {videoRefMode === 'r2v_character_ref' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-studio-800/80 text-[11px]">
                          <span className="text-gray-400">โมเดล R2V:</span>
                          <select
                            value={videoR2vCheckpoint}
                            onChange={(e) =>
                              setVideoR2vCheckpoint(e.target.value as VideoR2vCheckpoint)
                            }
                            className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-emerald-200 focus:outline-none"
                          >
                            <option value="hybrid">
                              Hybrid FL2VA+REF2VA (พร้อมใช้ทันทีบน Colab เดิม)
                            </option>
                            <option value="pure_ref2va">
                              Official Pure REF2VA (สี/Motion ธรรมชาติสุด — ต้องอัปเดต Colab)
                            </option>
                          </select>
                        </div>
                      )}

                      {videoRefMode === 'i2v_first_frame' && (
                        <div className="pt-1.5 border-t border-studio-800/80 space-y-1.5">
                          <div className="text-[11px] text-indigo-300 font-semibold">
                            🎯 เฟรมสุดท้าย (Last Frame - ตัวเลือกเสริม FL2VA ล็อกท่าปลายทาง):
                          </div>
                          {lastFramePreview ? (
                            <div className="flex items-center justify-between bg-studio-900 p-2 rounded-lg border border-indigo-500/40">
                              <div className="flex items-center space-x-2 min-w-0">
                                <img
                                  src={lastFramePreview}
                                  alt="Last Frame"
                                  className="w-9 h-9 rounded object-cover border border-studio-700"
                                />
                                <span className="text-[11px] text-indigo-200 truncate">
                                  ✓ Last Frame: {lastFrameFilename}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setLastFramePreview(null);
                                  setLastFrameFilename('');
                                }}
                                className="text-[11px] text-rose-400 hover:underline ml-2"
                              >
                                ลบออก
                              </button>
                            </div>
                          ) : (
                            <label className="block border border-dashed border-studio-700 hover:border-indigo-400 rounded-lg p-2 text-center cursor-pointer bg-studio-900/60 text-[11px] text-gray-300">
                              ➕ คลิกแนบรูปเฟรมสุดท้าย (Last Frame) เพื่อล็อกไม่ให้รูปร่างไหลช่วงท้ายคลิป
                              <input
                                type="file"
                                accept="image/*"
                                onChange={handleLastFrameUpload}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {isUsingQwenImage && (
                    <div
                      className={`bg-studio-950/90 border rounded-xl p-2.5 space-y-1.5 ${
                        taskMode === 'nsfw_image' ? 'border-rose-500/30' : 'border-amber-500/30'
                      }`}
                    >
                      <div
                        className={`text-[11px] font-semibold ${
                          taskMode === 'nsfw_image' ? 'text-rose-300' : 'text-amber-300'
                        }`}
                      >
                        {taskMode === 'nsfw_image'
                          ? 'โหมดการใช้รูปอ้างอิง (Qwen 2.1 NSFW Reference Mode):'
                          : 'โหมดการใช้รูปอ้างอิง (Qwen 2.1 Reference Mode):'}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setQwenRefMode('vision_ref')}
                          className={`p-2 rounded-lg border text-left text-[11px] transition ${
                            qwenRefMode === 'vision_ref'
                              ? taskMode === 'nsfw_image'
                                ? 'bg-rose-500/20 border-rose-400 text-white'
                                : 'bg-amber-500/20 border-amber-400 text-white'
                              : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                          }`}
                        >
                          <div className="font-bold">
                            {taskMode === 'nsfw_image'
                              ? '🎭 อ้างอิงใบหน้า/ตัวละคร สร้างฉากใหม่ (แนะนำ NSFW)'
                              : '🎭 อ้างอิงใบหน้า/ตัวละคร สร้างฉากใหม่'}
                          </div>
                          <div className="text-[10px] opacity-80 mt-0.5">
                            VAE Ref 768px + ผืนผ้าใบใหม่ รักษาหน้าเดิมแต่เปลี่ยนชุด/ท่าทาง/ฉากได้อิสระ
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setQwenRefMode('pixel_edit')}
                          className={`p-2 rounded-lg border text-left text-[11px] transition ${
                            qwenRefMode === 'pixel_edit'
                              ? 'bg-amber-500/20 border-amber-400 text-white'
                              : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                          }`}
                        >
                          <div className="font-bold">🪄 แก้ไขภาพเดิมตามสัดส่วนต้นฉบับ (Direct Edit)</div>
                          <div className="text-[10px] opacity-80 mt-0.5">
                            VAE Ref 1024px คงโครงสร้างและสัดส่วนภาพต้นฉบับ แก้ตามคำสั่ง
                          </div>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : imageSourceMode === 'file' ? (
                <label className="flex flex-col items-center justify-center border border-dashed border-studio-700 hover:border-indigo-500 rounded-xl p-3.5 cursor-pointer bg-studio-950/60 transition">
                  <span className="text-xs text-gray-300 font-medium">
                    📤 คลิกเลือกไฟล์รูปภาพ (.png, .jpg, .webp)
                  </span>
                  <span className="text-[11px] text-gray-500 mt-0.5">
                    (หากไม่แนบรูป ระบบจะสร้างใหม่จากข้อความล้วน)
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    placeholder="วางลิงก์รูปภาพ https://..."
                    className="flex-1 bg-studio-950 border border-studio-800 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={handleFetchImageFromUrl}
                    disabled={isFetchingImage}
                    className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    {isFetchingImage ? 'กำลังดึง...' : 'ดึงรูป'}
                  </button>
                </div>
              )}
            </div>

            {/* Reference Motion Video (URL via yt-dlp or local .mp4) — available for all video modes */}
            {!isImageTask && taskMode !== 'video_upscale_4k' && (
              <div className="bg-studio-900 border border-rose-500/30 rounded-xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-rose-300">
                    💃 คลิปวิดีโอท่าทางต้นแบบ (Reference Motion Video - ตัวเลือกเสริม)
                  </span>
                  <div className="flex items-center gap-1 bg-studio-950 p-0.5 rounded-lg border border-studio-800">
                    <button
                      type="button"
                      onClick={() => setVideoSourceMode('url')}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition flex items-center gap-1 ${
                        videoSourceMode === 'url'
                          ? 'bg-rose-600/30 text-rose-200 border border-rose-500/40'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <Link2 className="w-3 h-3" />
                      <span>วางลิงก์ (FB/TT/IG/YT)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoSourceMode('file')}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition flex items-center gap-1 ${
                        videoSourceMode === 'file'
                          ? 'bg-rose-600/30 text-rose-200 border border-rose-500/40'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <Upload className="w-3 h-3" />
                      <span>อัปโหลด .mp4</span>
                    </button>
                  </div>
                </div>

                {referenceVideoFilename ? (
                  <div className="bg-studio-950 p-2.5 rounded-xl border border-emerald-500/40 space-y-2">
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="text-emerald-300 font-medium truncate">
                          ✓ แนบคลิปท่าทางแล้ว: {referenceVideoFilename}
                        </div>
                        <div className="text-[11px] text-gray-400 flex flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                          {referenceVideoMeta?.title && (
                            <span className="truncate max-w-[240px]">{referenceVideoMeta.title}</span>
                          )}
                          {referenceVideoMeta?.width && referenceVideoMeta?.height ? (
                            <span>📐 {referenceVideoMeta.width}×{referenceVideoMeta.height}</span>
                          ) : null}
                          {referenceVideoMeta?.duration != null && (
                            <span>⏱ {referenceVideoMeta.duration} วิ</span>
                          )}
                          {referenceVideoMeta?.sizeMb != null && (
                            <span>💾 {referenceVideoMeta.sizeMb} MB</span>
                          )}
                          <span>
                            {referenceVideoMeta?.source === 'url'
                              ? '• ดึงเข้า input/ แล้ว'
                              : '• ไฟล์ในเครื่อง'}
                          </span>
                        </div>
                        {hasStaleRefWarning && referenceVideoMeta?.source === 'url' && (
                          <div className="text-[11px] text-amber-300 bg-amber-950/50 border border-amber-500/40 rounded-lg px-2 py-1 mt-1">
                            ⚠️ Colab เพิ่งเชื่อมต่อใหม่ — กรุณากดลบและดึงคลิปอ้างอิง/อัปโหลดรูปใหม่อีกครั้งเพื่อป้องกัน Node 140 error
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={clearReferenceVideo}
                        className="text-rose-400 hover:underline shrink-0 text-[11px]"
                      >
                        ลบออก
                      </button>
                    </div>
                    {referenceVideoPreviewUrl && (
                      <video
                        src={referenceVideoPreviewUrl}
                        controls
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full max-h-48 rounded-lg bg-black border border-studio-800"
                      />
                    )}
                  </div>
                ) : videoSourceMode === 'url' ? (
                  <div className="space-y-2">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        value={referenceVideoUrlInput}
                        onChange={(e) => setReferenceVideoUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleDownloadReferenceVideo();
                          }
                        }}
                        placeholder="วางลิงก์ Facebook Reel / TikTok / IG / YouTube..."
                        className="flex-1 bg-studio-950 border border-studio-800 focus:border-rose-500 rounded-xl px-3 py-2 text-xs text-white placeholder:text-gray-500"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1.5 bg-studio-950 border border-studio-800 rounded-xl px-2.5 py-2 text-[11px] text-gray-300 whitespace-nowrap">
                          <span>เริ่มวิ</span>
                          <input
                            type="number"
                            min={0}
                            step={0.5}
                            value={referenceVideoStartSec}
                            onChange={(e) => setReferenceVideoStartSec(e.target.value)}
                            className="w-12 bg-transparent text-white text-xs text-center focus:outline-none"
                          />
                        </label>
                        <select
                          value={referenceVideoCookieSource}
                          onChange={(e) => setReferenceVideoCookieSource(e.target.value)}
                          title="เลือกแหล่ง Cookie กรณีลิงก์ FB/IG ต้องล็อกอิน"
                          className="bg-studio-950 border border-studio-800 rounded-xl px-2 py-2 text-[11px] text-gray-200 focus:outline-none focus:border-rose-500"
                        >
                          <option value="">ไม่ใช้ Cookie</option>
                          <option value="cookies_file">ใช้ cookies.txt</option>
                          <option value="firefox">Cookie: Firefox</option>
                          <option value="edge">Cookie: Edge</option>
                          <option value="chrome">Cookie: Chrome</option>
                        </select>
                        <button
                          type="button"
                          onClick={handleDownloadReferenceVideo}
                          disabled={isDownloadingVideo}
                          className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition"
                        >
                          {isDownloadingVideo ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>กำลังดึง...</span>
                            </>
                          ) : (
                            <span>ดึงคลิป .mp4</span>
                          )}
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-gray-400">
                      ระบบจะใช้ <code className="text-rose-300">yt-dlp</code> ใน Sidecar ดาวน์โหลดเป็น .mp4 เก็บเข้า <code className="text-gray-300">ComfyUI/input/</code> ให้อัตโนมัติ (แนะนำระบุวิที่ต้องการเริ่มท่า ถ้าคลิปยาว)
                    </p>
                  </div>
                ) : (
                  <label className="block border border-dashed border-studio-700 hover:border-rose-400 rounded-xl p-3 text-center cursor-pointer bg-studio-950/60 text-xs text-gray-300 transition">
                    📹 คลิกอัปโหลดคลิปท่าทางต้นแบบ (.mp4)
                    <input
                      type="file"
                      accept="video/*"
                      onChange={handleVideoUpload}
                      className="hidden"
                    />
                  </label>
                )}

                {referenceVideoError && (
                  <div className="text-[11px] text-rose-300 bg-rose-950/50 border border-rose-500/40 rounded-lg px-2.5 py-1.5 whitespace-pre-line">
                    ⚠️ {referenceVideoError}
                  </div>
                )}
              </div>
            )}

            {/* Synchronized Stereo Audio Prompt (Hidden in 4K/NSFW Image Mode!) */}
            {!isImageTask && (
              <div className="bg-studio-900 border border-studio-800 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-300 flex items-center space-x-1.5">
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>เสียงสเตอริโอประกอบคลิป (Audio Prompt)</span>
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AMBIENT_PRESETS.map((ap, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setAudioPrompt(ap.prompt)}
                      className="px-2 py-0.5 rounded bg-studio-950 hover:bg-indigo-500/20 text-[11px] text-gray-300 border border-studio-800"
                    >
                      {ap.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={audioPrompt}
                  onChange={(e) => setAudioPrompt(e.target.value)}
                  placeholder="บรรยายเสียงเพลงหรือเสียงเอฟเฟกต์ที่ต้องการ..."
                  className="w-full rounded-xl bg-studio-950 border border-studio-800 px-3 py-2 text-xs text-gray-200"
                />
              </div>
            )}

            {wizardLayout === 'step' && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveStep(1)}
                  className="px-4 py-2.5 rounded-xl border border-studio-700 text-xs text-gray-300"
                >
                  ← ย้อนกลับ
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStep(3)}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
                >
                  ไปขั้นที่ 3: เลือกขนาด & สั่งรัน →
                </button>
              </div>
            )}
          </div>
        )}

        {/* --------------------------------------------------------------- */}
        {/* STEP 3: RESOLUTION, GPU PRECISION & LAUNCH ACTIONS              */}
        {/* --------------------------------------------------------------- */}
        {(wizardLayout === 'columns' || activeStep === 3) && (
          <div
            onClick={() => setActiveStep(3)}
            className={`${
              wizardLayout === 'columns' ? 'xl:col-span-3' : ''
            } bg-studio-950/90 border rounded-2xl p-4 space-y-4 transition ${
              activeStep === 3 ? 'border-indigo-500/60' : 'border-studio-800'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                3️⃣ ตั้งค่าขนาด & สั่งรัน
              </span>
              <span className="text-[11px] text-gray-400">พร้อมส่งเข้า GPU</span>
            </div>

            {/* Resolution Selector: NSFW Image vs 4K Image vs Video */}
            {taskMode === 'nsfw_image' ? (
              <div className="space-y-3">
                {/* NSFW Image Model Engine Picker */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-rose-300">
                    🔞 เลือกโมเดลสร้างภาพ NSFW (Model Engine):
                  </label>
                  <div className="space-y-1.5">
                    {[
                      {
                        id: 'qwen21_uncensored' as NsfwImageEngine,
                        title: '🔥 Qwen-Image 2.1 Uncensored (Omni Turbo)',
                        desc: 'Qwen 2.1 Uncensored คุณภาพสูงระดับ 2K ผิวและสรีระสมจริง รองรับ T2I & แก้ภาพ I2I เจนไว 8 Steps (~6–8 วิ)',
                        w: 864,
                        h: 1536,
                        steps: 8,
                        cfg: 1.0,
                      },
                      {
                        id: 'minimax_4k_nsfw' as NsfwImageEngine,
                        title: '💎 MiniMax-H3 4K + MysticXXX LoRA',
                        desc: 'โมเดลภาพ 4K แท้ (สูงสุด 4096×4096) พ่วง LoRA ปลดล็อกสรีระใน 6 Steps',
                        w: 2160,
                        h: 3840,
                        steps: 6,
                        cfg: 1.0,
                      },
                    ].map((eng) => {
                      const active = nsfwImageEngine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => {
                            setNsfwImageEngine(eng.id);
                            setWidth(eng.w);
                            setHeight(eng.h);
                            setAspectRatio('9:16');
                            setSteps(eng.steps);
                            setCfg(eng.cfg);
                            setTurboLoraStrength(1.0);
                          }}
                          className={`w-full p-2.5 rounded-xl border text-left transition ${
                            active
                              ? 'bg-rose-500/20 border-rose-400 text-white shadow'
                              : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                          }`}
                        >
                          <div className="text-xs font-bold flex items-center justify-between">
                            <span>{eng.title}</span>
                            {active && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500 text-white">
                                ใช้อยู่
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5">{eng.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Qwen 2.1 Sampling Profile + VLM Status */}
                {nsfwImageEngine === 'qwen21_uncensored' && (() => {
                  const hasAbliteratedQwen = availableTextEncoders.some((n) =>
                    /qwen3.*vl.*(abliterated|heretic)/i.test(n)
                  );
                  const hasStandardQwen = availableTextEncoders.includes(
                    'qwen3vl_8b_int8_convrot.safetensors'
                  );
                  return (
                    <div className="space-y-2">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-rose-200">
                          ⚡ โหมดความเร็ว vs ความแม่นยำ NSFW (Sampling Profile):
                        </label>
                        <div className="grid grid-cols-1 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSteps(8);
                              setCfg(1.0);
                              setTurboLoraStrength(1.0);
                            }}
                            className={`p-2 rounded-xl border text-left text-[11px] transition ${
                              turboLoraStrength > 0
                                ? 'bg-rose-500/20 border-rose-400 text-white'
                                : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                            }`}
                          >
                            <div className="font-bold">⚡ Turbo 8 Steps (เร็ว ~8 วิ • CFG 1.0)</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSteps(35);
                              setCfg(5.0);
                              setTurboLoraStrength(0);
                            }}
                            className={`p-2 rounded-xl border text-left text-[11px] transition ${
                              turboLoraStrength === 0
                                ? 'bg-amber-500/20 border-amber-400 text-white'
                                : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                            }`}
                          >
                            <div className="font-bold">
                              🔥 Uncensored 35 Steps (ตามคำสั่ง NSFW แรงสุด • CFG 5.0)
                            </div>
                            <div className="text-[10px] text-gray-400 mt-0.5">
                              แนะนำเมื่อใช้รูปอ้างอิงมีชุดแล้ว Turbo ยังติดชุดเดิม
                            </div>
                          </button>
                        </div>
                      </div>

                      {isConnected && availableTextEncoders.length > 0 && (
                        hasAbliteratedQwen ? (
                          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300">
                            ✅ VLM Text Encoder: Abliterated (ปลดล็อกเซ็นเซอร์ภาพอ้างอิงแล้ว)
                          </div>
                        ) : hasStandardQwen ? (
                          <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
                            ⚠️ VLM: Standard (ยังเป็นตัวเดิม — แนะนำรัน Colab ใหม่เพื่อโหลดตัว Abliterated)
                          </div>
                        ) : null
                      )}
                    </div>
                  );
                })()}

                {/* Resolution List for Selected NSFW Engine */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-gray-200">
                    📐 เลือกสัดส่วนและความละเอียดภาพ:
                  </label>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(nsfwImageEngine === 'minimax_4k_nsfw'
                      ? IMAGE_RESOLUTIONS
                      : NSFW_QWEN21_RESOLUTIONS
                    ).map((res, idx) => {
                      const isSelected = width === res.w && height === res.h;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setWidth(res.w);
                            setHeight(res.h);
                            setAspectRatio(res.ratio);
                          }}
                          className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between transition ${
                            isSelected
                              ? 'bg-rose-500/20 border-rose-400 text-white font-bold'
                              : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                          }`}
                        >
                          <span>{res.label}</span>
                          <span className="font-mono text-[11px] text-rose-300">
                            {res.w}×{res.h} ({res.badge})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {nsfwImageEngine === 'minimax_4k_nsfw' && (
                  <div className="p-2.5 rounded-xl bg-studio-900 border border-rose-500/30 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-rose-200 font-semibold">
                        ระดับ MysticXXX Uncensored LoRA:
                      </span>
                      <span className="font-mono text-rose-300">{uncensoredLoraStrength.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1.2}
                      step={0.05}
                      value={uncensoredLoraStrength}
                      onChange={(e) => setUncensoredLoraStrength(parseFloat(e.target.value))}
                      className="w-full accent-rose-500"
                    />
                  </div>
                )}
              </div>
            ) : taskMode === 'image_gen' ? (
              <div className="space-y-3">
                {/* Normal Image Model Engine Picker */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-amber-300">
                    🧠 เลือกโมเดลสร้างภาพ (Model Engine):
                  </label>
                  <div className="space-y-1.5">
                    {[
                      {
                        id: 'minimax_4k' as NormalImageEngine,
                        title: '💎 MiniMax-H3 4K Studio',
                        desc: 'โมเดลภาพ 4K แท้ (สูงสุด 4096×4096) คมชัดระดับสตูดิโอ เจนไว 6 Steps (~6 วิ)',
                        w: 4096,
                        h: 4096,
                        ratio: '1:1' as const,
                        steps: 6,
                        cfg: 1.0,
                      },
                      {
                        id: 'qwen21' as NormalImageEngine,
                        title: '✨ Qwen-Image 2.1 (Omni Turbo)',
                        desc: 'โมเดลภาพคุณภาพสูงระดับ 2K แสงและรายละเอียดสมจริง รองรับ T2I & แก้ภาพ I2I เจนไว 8 Steps (~6–8 วิ)',
                        w: 864,
                        h: 1536,
                        ratio: '9:16' as const,
                        steps: 8,
                        cfg: 1.0,
                      },
                    ].map((eng) => {
                      const active = normalImageEngine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => {
                            setNormalImageEngine(eng.id);
                            setWidth(eng.w);
                            setHeight(eng.h);
                            setAspectRatio(eng.ratio);
                            setSteps(eng.steps);
                            setCfg(eng.cfg);
                            setTurboLoraStrength(1.0);
                          }}
                          className={`w-full p-2.5 rounded-xl border text-left transition ${
                            active
                              ? 'bg-amber-500/20 border-amber-400 text-white shadow'
                              : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                          }`}
                        >
                          <div className="text-xs font-bold flex items-center justify-between">
                            <span>{eng.title}</span>
                            {active && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500 text-black font-bold">
                                ใช้อยู่
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5">{eng.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Qwen 2.1 Sampling Profile + VLM Status (Normal Image) */}
                {normalImageEngine === 'qwen21' && (() => {
                  const hasAbliteratedQwen = availableTextEncoders.some((n) =>
                    /qwen3.*vl.*(abliterated|heretic)/i.test(n)
                  );
                  const hasStandardQwen = availableTextEncoders.includes(
                    'qwen3vl_8b_int8_convrot.safetensors'
                  );
                  return (
                    <div className="space-y-2">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-amber-200">
                          ⚡ โหมดความเร็ว vs ความละเอียด (Sampling Profile):
                        </label>
                        <div className="grid grid-cols-1 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSteps(8);
                              setCfg(1.0);
                              setTurboLoraStrength(1.0);
                            }}
                            className={`p-2 rounded-xl border text-left text-[11px] transition ${
                              turboLoraStrength > 0
                                ? 'bg-amber-500/20 border-amber-400 text-white'
                                : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                            }`}
                          >
                            <div className="font-bold">⚡ Turbo 8 Steps (เร็ว ~8 วิ • CFG 1.0)</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSteps(35);
                              setCfg(5.0);
                              setTurboLoraStrength(0);
                            }}
                            className={`p-2 rounded-xl border text-left text-[11px] transition ${
                              turboLoraStrength === 0
                                ? 'bg-indigo-500/20 border-indigo-400 text-white'
                                : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                            }`}
                          >
                            <div className="font-bold">
                              🎨 High Quality 35 Steps (ละเอียดตามคำสั่งสูงสุด • CFG 5.0)
                            </div>
                            <div className="text-[10px] text-gray-400 mt-0.5">
                              ปิด Turbo LoRA เพื่อรายละเอียดสูงสุดและคุม Prompt ซับซ้อนได้แม่นยำ
                            </div>
                          </button>
                        </div>
                      </div>

                      {isConnected && availableTextEncoders.length > 0 && (
                        hasAbliteratedQwen || hasStandardQwen ? (
                          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300">
                            ✅ พร้อมใช้งาน Qwen3-VL 8B Text Encoder ({hasAbliteratedQwen ? 'Abliterated' : 'Standard'})
                          </div>
                        ) : null
                      )}
                    </div>
                  );
                })()}

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-gray-200">
                    {normalImageEngine === 'qwen21'
                      ? '📐 เลือกสัดส่วนและความละเอียดภาพ (Qwen-Image 2.1):'
                      : '📐 เลือกความละเอียดภาพ (สูงสุด 4K แท้):'}
                  </label>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(normalImageEngine === 'qwen21'
                      ? NSFW_QWEN21_RESOLUTIONS
                      : IMAGE_RESOLUTIONS
                    ).map((res, idx) => {
                      const isSelected = width === res.w && height === res.h;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setWidth(res.w);
                            setHeight(res.h);
                            setAspectRatio(res.ratio);
                          }}
                          className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between transition ${
                            isSelected
                              ? 'bg-amber-500/20 border-amber-400 text-white font-bold'
                              : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                          }`}
                        >
                          <span>{res.label}</span>
                          <span className="font-mono text-[11px] text-amber-300">
                            {res.w}×{res.h} ({res.badge})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Precision Selector for L4 24GB (MiniMax 4K only) */}
                {normalImageEngine === 'minimax_4k' && (
                  <div className="pt-2 space-y-1.5">
                    <label className="block text-xs font-bold text-gray-200">
                      🧠 โมเดลความละเอียดภาพ (L4 24GB):
                    </label>
                    <select
                      value={imagePrecision}
                      onChange={(e) => setImagePrecision(e.target.value as ImagePrecisionMode)}
                      className="w-full rounded-xl bg-studio-900 border border-studio-800 px-3 py-2 text-xs text-white"
                    >
                      <option value="int8_fast">
                        ⚡ INT8 ConvRot (21GB — แนะนำสำหรับ L4 24GB เร็วและคมชัด)
                      </option>
                      <option value="auto">
                        🤖 Auto-Select ({gpuName ? `${activeGpuLabel} = INT8` : 'L4 24GB INT8'})
                      </option>
                      <option value="bf16_80gb">
                        💎 Force BF16 Alias (สำรองเฉพาะการ์ดจอ 48GB+)
                      </option>
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Video Render Engine Selector (ComfyUI Native v0.49 vs Tela C++/CUDA) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-cyan-300">
                    🚀 Video Render Engine (L4 24GB):
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setVideoRenderEngine('tela_engine');
                        setEnableSparkAttention(true);
                      }}
                      className={`p-2 rounded-xl border text-left transition ${
                        videoRenderEngine === 'tela_engine'
                          ? 'bg-cyan-500/20 border-cyan-400 text-white shadow'
                          : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                      }`}
                    >
                      <div className="text-[11px] font-bold flex items-center justify-between gap-1">
                        <span>🚀 Tela Engine (แนะนำ)</span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded-full ${
                            isTelaConnected
                              ? 'bg-emerald-500/25 text-emerald-300'
                              : 'bg-studio-800 text-gray-400'
                          }`}
                        >
                          {isTelaConnected ? 'Online' : 'Standby'}
                        </span>
                      </div>
                      <div className="text-[10px] text-cyan-200/80 mt-0.5">L4 หลัก · C++/CUDA · รองรับ Forced Audio</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoRenderEngine('comfy_native')}
                      className={`p-2 rounded-xl border text-left transition ${
                        videoRenderEngine === 'comfy_native'
                          ? 'bg-amber-600/25 border-amber-400 text-white shadow'
                          : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                      }`}
                    >
                      <div className="text-[11px] font-bold">🧩 ComfyUI Native</div>
                      <div className="text-[10px] text-amber-300/90 mt-0.5">⚠️ ไม่แนะนำบน L4 (NVFP4)</div>
                    </button>
                  </div>
                </div>

                {/* Tela Audio Mode Toggle */}
                {videoRenderEngine === 'tela_engine' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-emerald-300">
                        🔊 โหมดเสียง Tela (`audio`):
                      </label>
                      {referenceVideoFilename && telaAudioMode === 'forced' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold">
                          ล็อกจังหวะตรงคลิป
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTelaAudioMode('forced')}
                        className={`p-2 rounded-xl border text-left transition ${
                          telaAudioMode === 'forced'
                            ? 'bg-emerald-500/20 border-emerald-400 text-white shadow'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        <div className="text-[11px] font-bold">🎵 forced (แนะนำคลิปเต้น)</div>
                        <div className="text-[10px] text-gray-400 mt-0.5">ใช้เสียงและล็อกจังหวะคลิปอ้างอิง</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTelaAudioMode('generate')}
                        className={`p-2 rounded-xl border text-left transition ${
                          telaAudioMode === 'generate'
                            ? 'bg-indigo-500/20 border-indigo-400 text-white shadow'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        <div className="text-[11px] font-bold">✨ generate (สร้างเสียงใหม่)</div>
                        <div className="text-[10px] text-gray-400 mt-0.5">ใช้เมื่อไม่มีคลิปอ้างอิง</div>
                      </button>
                    </div>
                  </div>
                )}

                {/* Video Quality & Motion Naturalism Profile Picker */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-emerald-300">
                    ✨ โปรไฟล์คุณภาพและการเคลื่อนไหว (MiniMax-H3):
                  </label>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => handleSelectVideoQualityProfile('natural_master')}
                      className={`w-full p-2.5 rounded-xl border text-left transition ${
                        videoQualityProfile === 'natural_master'
                          ? 'bg-emerald-500/15 border-emerald-400 text-white shadow'
                          : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                      }`}
                    >
                      <div className="text-xs font-bold flex items-center justify-between gap-2">
                        <span>🎬 Natural Master (Base 24 Steps · ปิด Turbo)</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500 text-black font-bold shrink-0">
                          เนียนสุด
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                        ใช้ res_multistep 24 Steps + 720p ({aspectRatio === '9:16' ? '704×1248' : aspectRatio === '16:9' ? '1248×704' : '896×896'}) สีธรรมดาเป็นธรรมชาติ และปลดล็อกฟิสิกส์การขยับทุกส่วนของร่างกาย
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectVideoQualityProfile('turbo_fast')}
                      className={`w-full p-2.5 rounded-xl border text-left transition ${
                        videoQualityProfile === 'turbo_fast'
                          ? 'bg-indigo-500/20 border-indigo-400 text-white shadow'
                          : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                      }`}
                    >
                      <div className="text-xs font-bold flex items-center justify-between gap-2">
                        <span>⚡ Fast Preview (Turbo LoRA 8 Steps)</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/30 text-indigo-200 shrink-0">
                          เรนเดอร์ไว
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                        เรนเดอร์เร็ว ~30 วิ เหมาะสำหรับเทสต์มุมกล้อง/จังหวะก่อนสลับไปเรนเดอร์จริง
                      </div>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-gray-200">
                      📐 สัดส่วนวิดีโอ (Aspect Ratio):
                    </label>
                    <span className="font-mono text-[11px] text-cyan-300">
                      {width}×{height}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {(['9:16', '3:4', '1:1', '4:3', '16:9'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => handleVideoAspectRatio(r)}
                        className={`py-2 px-1 rounded-xl border text-[11px] font-semibold transition ${
                          aspectRatio === r
                            ? 'bg-indigo-600 text-white border-indigo-400'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  {referenceVideoMeta?.width && referenceVideoMeta?.height ? (
                    <button
                      type="button"
                      onClick={() =>
                        syncSettingsFromReferenceVideo(
                          referenceVideoMeta.width,
                          referenceVideoMeta.height,
                          referenceVideoMeta.duration
                        )
                      }
                      className="w-full py-1.5 px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold transition"
                    >
                      🎯 ซิงก์สัดส่วน &amp; เฟรมตามคลิป ({referenceVideoMeta.width}×{referenceVideoMeta.height}
                      {referenceVideoMeta.duration ? ` · ${referenceVideoMeta.duration}s` : ''})
                    </button>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-gray-200">
                      ⏱️ ความยาวคลิป &amp; เฟรม (`17k + 5` @ 24fps):
                    </label>
                    <span className="font-mono text-[11px] text-emerald-300">
                      {snapFramesToMiniMaxGrid(frames)}f ≈ {(snapFramesToMiniMaxGrid(frames) / 24).toFixed(1)}s
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[
                      { sec: 5, f: 124 },
                      { sec: 10, f: 243 },
                      { sec: 15, f: 362 },
                      { sec: 20, f: 481 },
                      { sec: 30, f: 719 },
                    ].map(({ sec, f }) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => {
                          setTotalDuration(sec);
                          setSinglePassDuration(sec);
                          setFrames(f);
                          if (f > 362) {
                            setEnableContextWindows(true);
                          }
                        }}
                        className={`py-2 rounded-xl border text-xs font-semibold transition ${
                          totalDuration === sec && Math.abs(frames - f) <= 5
                            ? 'bg-indigo-600/30 border-indigo-400 text-white shadow-sm'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        {sec} วิ
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-gray-400 whitespace-nowrap">เลือกเฟรมละเอียด:</span>
                    <select
                      value={snapFramesToMiniMaxGrid(frames)}
                      onChange={(e) => {
                        const nextF = Number(e.target.value);
                        setFrames(nextF);
                        const approxSec = Math.max(5, Math.round(nextF / 24));
                        setTotalDuration(approxSec);
                        setSinglePassDuration(approxSec);
                        if (nextF > 362) {
                          setEnableContextWindows(true);
                        }
                      }}
                      className="flex-1 rounded-lg bg-studio-900 border border-studio-700 px-2 py-1 text-[11px] text-emerald-200 font-mono focus:outline-none focus:border-emerald-400"
                    >
                      {MINI_MAX_FRAME_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt} เฟรม (≈ {(opt / 24).toFixed(1)} วินาที)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Continuous Long Video Mode Selector (Shown whenever duration > 5s) */}
                {totalDuration > 5 && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-xs font-bold text-indigo-300">
                      🎬 วิธีสร้างคลิปยาว {totalDuration} วินาทีให้ต่อเนื่องเป็นคลิปเดียว:
                    </label>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setGenerationStyle('single_pass_take');
                          setSinglePassDuration(totalDuration);
                          if (totalDuration >= 15) {
                            setEnableContextWindows(true);
                          }
                        }}
                        className={`w-full p-2.5 rounded-xl border text-left transition ${
                          generationStyle === 'single_pass_take'
                            ? 'bg-emerald-500/15 border-emerald-400 text-white shadow'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        <div className="text-xs font-bold flex items-center justify-between gap-2">
                          <span>🔥 เจนรวดเดียว 1 คลิปต่อเนื่อง (Single-Pass{totalDuration >= 15 ? ' + Context Windows' : ''})</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500 text-black font-bold shrink-0">
                            แนะนำ
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                          สร้างคลิปเดียวต่อเนื่อง {totalDuration}s ({totalDuration >= 30 ? '719' : totalDuration >= 20 ? '481' : totalDuration >= 15 ? '362' : '243'} เฟรม) ไม่มีรอยต่อ ภาพและเสียงไหลลื่น (รองรับ L4 24GB ด้วย Sequential Context Windows v0.49)
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGenerationStyle('sequential_storyboard')}
                        className={`w-full p-2.5 rounded-xl border text-left transition ${
                          generationStyle === 'sequential_storyboard'
                            ? 'bg-indigo-500/20 border-indigo-400 text-white shadow'
                            : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                        }`}
                      >
                        <div className="text-xs font-bold flex items-center justify-between gap-2">
                          <span>🔗 ต่อเฟรมสุดท้าย + รวมคลิปอัตโนมัติ (5s × {Math.floor(totalDuration / 5)})</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/30 text-indigo-200 shrink-0">
                            ประหยัด VRAM
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                          ดึงเฟรมสุดท้ายของแต่ละช็อตมาเจนต่อทีละ 5s แล้วใช้ FFmpeg รวมเป็นคลิปเดียว {totalDuration}s อัตโนมัติ (เขียนคำเชื่อม &quot;จากนั้น / แล้ว&quot; หรือ &quot;1. ... 2. ...&quot; เพื่อแบ่งเหตุการณ์ได้)
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {/* ComfyUI v0.49.0 Video Acceleration & Context Windows Controls */}
                <div className="pt-2 border-t border-studio-800/80 space-y-2">
                  <div className="text-[11px] font-bold text-cyan-300 flex items-center justify-between">
                    <span>⚡ ComfyUI v0.49.0 L4 Acceleration</span>
                    <span className="text-[10px] text-gray-400 font-normal">Native Core</span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-studio-900/90 border border-studio-800 space-y-2">
                    <label className="flex items-start justify-between gap-2 cursor-pointer">
                      <div>
                        <div className="text-xs font-semibold text-white">⚡ Spark Attention (เร่งความเร็ว L4)</div>
                        <div className="text-[10px] text-gray-400 leading-relaxed">
                          ลดเวลาเจนโหมด Natural 24 Steps &amp; R2V Motion Mimic โดยคง Text+Audio ไว้ 100%
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enableSparkAttention}
                        onChange={(e) => setEnableSparkAttention(e.target.checked)}
                        className="mt-0.5 accent-cyan-400"
                      />
                    </label>
                    {enableSparkAttention && (
                      <div className="flex items-center justify-between pt-1 border-t border-studio-800/70 text-[11px]">
                        <span className="text-gray-400">ความละเอียด Attention (Keep %):</span>
                        <div className="flex gap-1">
                          {[15, 20, 30].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => setSparkKeepPercent(pct)}
                              className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                sparkKeepPercent === pct
                                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                  : 'bg-studio-950 border-studio-800 text-gray-400'
                              }`}
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {totalDuration >= 10 && generationStyle === 'single_pass_take' && (
                    <label className="p-2.5 rounded-xl bg-studio-900/90 border border-studio-800 flex items-start justify-between gap-2 cursor-pointer">
                      <div>
                        <div className="text-xs font-semibold text-white">🎞️ Sequential Context Windows (v0.49)</div>
                        <div className="text-[10px] text-gray-400 leading-relaxed">
                          แบ่งหน้าต่างซ้อนภาพต่อเนื่อง 124 เฟรม กัน L4 24GB OOM และลดภาพซ้อนรอยต่อ ({totalDuration >= 15 ? 'เปิดอัตโนมัติสำหรับ ≥15 วิ' : 'แนะนำถ้าใช้ความละเอียด 720p'})
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enableContextWindows || totalDuration >= 15}
                        disabled={totalDuration >= 15}
                        onChange={(e) => setEnableContextWindows(e.target.checked)}
                        className="mt-0.5 accent-emerald-400"
                      />
                    </label>
                  )}

                  {videoRenderEngine === 'tela_engine' && !(enableContextWindows || totalDuration >= 15) && (
                    <div className="p-2.5 rounded-xl bg-studio-900/90 border border-cyan-500/30 flex items-center justify-between gap-2 text-[11px]">
                      <div>
                        <div className="font-semibold text-cyan-200">⚡ Tela TeaCache (เร่ง Sampling)</div>
                        <div className="text-[10px] text-gray-400">ข้ามการคำนวณ step ที่คล้ายกัน (แนะนำสำหรับ Turbo/Preview)</div>
                      </div>
                      <select
                        value={telaStepCache}
                        onChange={(e) => setTelaStepCache(e.target.value as TelaStepCacheMode)}
                        className="rounded-lg bg-studio-950 border border-studio-700 px-2 py-1 text-[11px] text-white"
                      >
                        <option value="">ปิด (คุณภาพเต็ม)</option>
                        <option value="tea">TeaCache (เร็วขึ้น)</option>
                        <option value="reuse+tea">Reuse + TeaCache</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Multi-Image Count Selector (1, 2, 3, 4 images per 1 prompt for culling) */}
            {isImageTask && (
              <div className="pt-2 border-t border-studio-800 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-200 flex items-center space-x-1.5">
                    <Layers
                      className={`w-3.5 h-3.5 ${
                        taskMode === 'nsfw_image' ? 'text-rose-400' : 'text-amber-400'
                      }`}
                    />
                    <span>จำนวนรูปที่สร้างต่อ 1 คำสั่ง:</span>
                  </label>
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                      imageBatchCount > 1
                        ? taskMode === 'nsfw_image'
                          ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                          : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                        : 'bg-studio-900 text-gray-400 border-studio-800'
                    }`}
                  >
                    {imageBatchCount} รูป
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[1, 2, 3, 4].map((count) => {
                    const active = imageBatchCount === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => setImageBatchCount(count)}
                        className={`py-2 px-1 rounded-xl border text-xs font-bold transition flex flex-col items-center justify-center ${
                          active
                            ? taskMode === 'nsfw_image'
                              ? 'bg-rose-500/25 border-rose-400 text-white shadow'
                              : 'bg-amber-500/25 border-amber-400 text-white shadow'
                            : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200 hover:border-studio-700'
                        }`}
                      >
                        <span>{count} รูป</span>
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] text-gray-400 leading-relaxed">
                  {imageBatchCount === 1
                    ? 'สร้างครั้งละ 1 รูป (หากอยากสร้างหลายแบบไว้คัดเลือกเอง กดเลือก 2, 3 หรือ 4 รูป)'
                    : `✨ สร้างทีเดียว ${imageBatchCount} รูป (${
                        randomizeSeed ? 'สุ่ม Seed ต่างกันทุกรูป' : `เรียง Seed ${seed}–${seed + imageBatchCount - 1}`
                      }) แล้วเปรียบเทียบคัดเก็บ/ลบทิ้งได้ทันทีในแกลเลอรี`}
                </p>
              </div>
            )}

            {/* Collapsible Advanced Settings */}
            <div className="pt-2 border-t border-studio-800">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="w-full flex items-center justify-between text-xs text-gray-400 hover:text-white py-1"
              >
                <span className="flex items-center space-x-1.5">
                  <Sliders className="w-3.5 h-3.5" />
                  <span>ตั้งค่าขั้นสูง (Seed, Steps, LoRA)</span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition ${showAdvanced ? 'rotate-180' : ''}`}
                />
              </button>

              {showAdvanced && (
                <div className="mt-2.5 p-3 rounded-xl bg-studio-900 border border-studio-800 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-400">Sampling Steps:</span>
                    <input
                      type="number"
                      min={4}
                      max={50}
                      value={steps}
                      onChange={(e) => setSteps(Number(e.target.value))}
                      className="w-16 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                    />
                  </div>
                  {!isImageTask && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400">Turbo LoRA (0 = Natural Base):</span>
                        <input
                          type="number"
                          min={0}
                          max={1.2}
                          step={0.1}
                          value={turboLoraStrength}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setTurboLoraStrength(v);
                            setVideoQualityProfile(v <= 0 ? 'natural_master' : 'turbo_fast');
                          }}
                          className="w-16 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                        />
                      </div>
                      {taskMode === 'nsfw_motion' && (
                        <div className="flex items-center justify-between">
                          <span className="text-gray-400">MysticXXX LoRA (0 = สี/ผิวธรรมชาติสุด):</span>
                          <input
                            type="number"
                            min={0}
                            max={1.0}
                            step={0.1}
                            value={uncensoredLoraStrength}
                            onChange={(e) => setUncensoredLoraStrength(Number(e.target.value))}
                            className="w-16 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                          />
                        </div>
                      )}
                    </>
                  )}
                  {isUsingQwenImage && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400">CFG Scale (1.0 = Turbo):</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          step={0.5}
                          value={cfg}
                          onChange={(e) => setCfg(Number(e.target.value))}
                          className="w-16 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400">Turbo LoRA (0 = ปิดเพื่อใช้ 35 Steps):</span>
                        <input
                          type="number"
                          min={0}
                          max={1.2}
                          step={0.1}
                          value={turboLoraStrength}
                          onChange={(e) => setTurboLoraStrength(Number(e.target.value))}
                          className="w-16 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                        />
                      </div>
                    </>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-gray-400">สุ่ม Seed ใหม่ทุกครั้ง:</span>
                    <input
                      type="checkbox"
                      checked={randomizeSeed}
                      onChange={(e) => setRandomizeSeed(e.target.checked)}
                      className="accent-indigo-500"
                    />
                  </div>
                  {!randomizeSeed && (
                    <div className="flex items-center justify-between">
                      <span className="text-gray-400">Seed:</span>
                      <input
                        type="number"
                        value={seed}
                        onChange={(e) => setSeed(Number(e.target.value))}
                        className="w-28 bg-studio-950 border border-studio-700 rounded px-2 py-1 text-right text-white"
                      />
                    </div>
                  )}
                  <div>
                    <span className="text-gray-400 block mb-1">Negative Prompt:</span>
                    <textarea
                      rows={2}
                      value={negativePrompt}
                      onChange={(e) => setNegativePrompt(e.target.value)}
                      className="w-full bg-studio-950 border border-studio-700 rounded p-2 text-[11px] text-gray-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Job Summary Box */}
            <div className="p-3 rounded-xl bg-studio-900 border border-studio-800 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-gray-400">โหมดที่เลือก:</span>
                <span className="font-bold text-white">
                  {taskMode === 'nsfw_image'
                    ? nsfwImageEngine === 'qwen21_uncensored'
                      ? '🔞 Qwen-Image 2.1 Uncensored'
                      : '🔞 MiniMax 4K + MysticXXX'
                    : taskMode === 'image_gen'
                    ? normalImageEngine === 'qwen21'
                      ? mode === 'i2i'
                        ? '✨ แก้ไขภาพ Qwen 2.1 (I2I)'
                        : '✨ สร้างภาพ Qwen-Image 2.1 (T2I)'
                      : mode === 'i2i'
                      ? '🪄 แก้ไขภาพ 4K (I2I)'
                      : '🖼️ สร้างภาพนิ่ง 4K (T2I)'
                    : `🎬 วิดีโอ (${mode.toUpperCase()}) · ${videoRenderEngine === 'tela_engine' ? '🚀 Tela' : 'ComfyUI'}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">ความละเอียด:</span>
                <span className="font-mono text-indigo-300">
                  {width}×{height} ({isUsingMiniMaxImage ? '6 Steps' : `${steps} Steps`})
                </span>
              </div>
              {isImageTask && (
                <div className="flex justify-between">
                  <span className="text-gray-400">จำนวนภาพ:</span>
                  <span className="font-bold text-amber-300">
                    {imageBatchCount} รูป {imageBatchCount > 1 ? '(ชุดคัดเลือก)' : ''}
                  </span>
                </div>
              )}
              {!isImageTask && (
                <div className="flex justify-between">
                  <span className="text-gray-400">ความยาว & โหมด:</span>
                  <span className="font-bold text-emerald-300">
                      {generationStyle === 'single_pass_take'
                        ? `${snapFramesToMiniMaxGrid(frames)}f (≈ ${(snapFramesToMiniMaxGrid(frames) / 24).toFixed(1)}s คลิปเดียว)`
                        : `${totalDuration}s (ต่อเฟรมสุดท้าย ${Math.floor(totalDuration / 5)} ช็อต → รวมอัตโนมัติ)`}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-400">เวลาเรนเดอร์บน {activeGpuLabel}:</span>
                  <span className="text-emerald-400 font-semibold">
                    {isUsingQwenImage
                      ? turboLoraStrength > 0
                        ? imageBatchCount > 1
                          ? `~${6 * imageBatchCount}–${8 * imageBatchCount} วินาที (${imageBatchCount} รูป)`
                          : '~6 – 8 วินาที / ภาพ'
                        : imageBatchCount > 1
                        ? `~${((30 * imageBatchCount) / 60).toFixed(1)}–${((45 * imageBatchCount) / 60).toFixed(1)} นาที (${imageBatchCount} รูป)`
                        : '~30 – 45 วินาที / ภาพ (CFG 5.0)'
                      : isImageTask
                      ? imageBatchCount > 1
                        ? `~${5 * imageBatchCount}–${8 * imageBatchCount} วินาที (${imageBatchCount} รูป)`
                        : '~5 – 8 วินาที / ภาพ'
                      : totalDuration <= 5
                      ? '~1 – 1.5 นาที / คลิป'
                      : generationStyle === 'single_pass_take'
                      ? singlePassDuration >= 30
                        ? '~6 – 9 นาที (Context Windows 30s)'
                        : singlePassDuration >= 20
                        ? '~4 – 6 นาที (Context Windows 20s)'
                        : singlePassDuration >= 15
                        ? '~3 – 4.5 นาที (1 คลิป 15s)'
                        : '~2 – 3 นาที (1 คลิป 10s)'
                      : `~${Math.floor(totalDuration / 5)} – ${Math.ceil((totalDuration / 5) * 1.4)} นาที (${Math.floor(totalDuration / 5)} ช็อต + รวมคลิป)`}
                </span>
              </div>
            </div>

            {/* Compact 6-Point Tela Pre-Flight Checklist (Video Mode) */}
            {!isImageTask && (() => {
              const hasRefVid = Boolean(referenceVideoFilename);
              const safeFrames = snapFramesToMiniMaxGrid(frames);
              const isTelaSelected = videoRenderEngine === 'tela_engine';
              const refMediaOk = !hasStaleRefWarning && (mode !== 'i2v' || Boolean(imagePreview || inputImageFilename));
              const hasSixSection =
                /Subject:/i.test(positivePrompt) &&
                /Outfit:/i.test(positivePrompt) &&
                /Setting:/i.test(positivePrompt) &&
                /Motion/i.test(positivePrompt);
              const hasDanceConflict = hasRefVid && DANCE_CONFLICT_REGEX.test(positivePrompt);
              const promptCheckOk = !hasRefVid || (hasSixSection && !hasDanceConflict);
              const audioCheckOk = !hasRefVid || (isTelaSelected && telaAudioMode === 'forced');
              const expectedRatio =
                hasRefVid && referenceVideoMeta?.width && referenceVideoMeta?.height
                  ? detectVideoAspectRatio(referenceVideoMeta.width, referenceVideoMeta.height)
                  : null;
              const sizeCheckOk = !expectedRatio || aspectRatio === expectedRatio;
              const expectedFrames =
                hasRefVid && referenceVideoMeta?.duration && referenceVideoMeta.duration > 0
                  ? snapFramesToMiniMaxGrid(Math.round(referenceVideoMeta.duration * 24))
                  : null;
              const framesCheckOk = !expectedFrames || Math.abs(safeFrames - expectedFrames) <= 17;

              const checks = [
                {
                  ok: isTelaSelected,
                  label: isTelaSelected ? '1. เอนจิน: Tela Engine' : '1. เอนจิน: Native (เสี่ยง NVFP4 บน L4)',
                },
                {
                  ok: refMediaOk,
                  label: hasStaleRefWarning
                    ? '2. สื่ออ้างอิง: Colab รีสตาร์ท (กรุณาอัปโหลดใหม่)'
                    : '2. รูป/คลิปอ้างอิง: พร้อมใช้งาน',
                },
                {
                  ok: promptCheckOk,
                  label: !hasRefVid
                    ? '3. Prompt: โหมดปกติ (ไม่มีคลิปอ้างอิง)'
                    : hasDanceConflict
                    ? '3. Prompt: พบคำบรรยายท่าเต้นทับคลิป'
                    : hasSixSection
                    ? '3. Prompt: 6-Section ไม่ขัดกับคลิป'
                    : '3. Prompt: แนะนำกด + เทมเพลต 6-Section',
                },
                {
                  ok: audioCheckOk,
                  label: !hasRefVid
                    ? `4. Audio: ${telaAudioMode}`
                    : telaAudioMode === 'forced'
                    ? '4. Audio: forced (ล็อกตรงคลิป)'
                    : '4. Audio: แนะนำตั้ง forced',
                },
                {
                  ok: sizeCheckOk,
                  label: expectedRatio
                    ? sizeCheckOk
                      ? `5. ขนาด: ${width}×${height} ตรง ${expectedRatio}`
                      : `5. ขนาด: ${aspectRatio} ไม่ตรงคลิป (${expectedRatio})`
                    : `5. ขนาด: ${width}×${height} (${aspectRatio})`,
                },
                {
                  ok: framesCheckOk,
                  label: expectedFrames
                    ? framesCheckOk
                      ? `6. เฟรม: ${safeFrames}f ตรงคลิป (~${(safeFrames / 24).toFixed(1)}s)`
                      : `6. เฟรม: ${safeFrames}f (คลิปควรใช้ ~${expectedFrames}f)`
                    : `6. เฟรม: ${safeFrames}f (17k+5 ≈ ${(safeFrames / 24).toFixed(1)}s)`,
                },
              ];
              const passedCount = checks.filter((c) => c.ok).length;

              return (
                <div
                  className={`p-2.5 rounded-xl border text-[11px] space-y-1.5 ${
                    passedCount === 6
                      ? 'bg-emerald-950/25 border-emerald-500/40'
                      : 'bg-amber-950/25 border-amber-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className={passedCount === 6 ? 'text-emerald-300' : 'text-amber-300'}>
                      ✅ เช็กก่อนกด Generate (Tela 6 ข้อ)
                    </span>
                    <span
                      className={`font-mono px-1.5 py-0.5 rounded-full text-[10px] ${
                        passedCount === 6
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-200'
                      }`}
                    >
                      {passedCount}/6
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-0.5">
                    {checks.map((c, idx) => (
                      <div
                        key={idx}
                        className={`flex items-start gap-1.5 leading-snug ${
                          c.ok ? 'text-emerald-200/90' : 'text-amber-200'
                        }`}
                      >
                        <span className="shrink-0">{c.ok ? '✓' : '⚠'}</span>
                        <span>{c.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Primary Launch Buttons */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => handleSubmit(true)}
                disabled={isTranslating}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-500 hover:to-pink-500 text-white text-xs font-bold shadow-lg shadow-indigo-600/25 flex items-center justify-center space-x-2 transition"
              >
                {isTranslating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังแปลภาษาไทย → อังกฤษ...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>
                      {taskMode === 'nsfw_image'
                        ? imageBatchCount > 1
                          ? `🔞 สร้างภาพ NSFW ทันที (${imageBatchCount} รูป)`
                          : '🔞 สร้างภาพ NSFW ทันที (Render Now)'
                        : taskMode === 'image_gen'
                        ? normalImageEngine === 'qwen21'
                          ? imageBatchCount > 1
                            ? `✨ สร้างภาพ Qwen 2.1 ทันที (${imageBatchCount} รูป)`
                            : '✨ สร้างภาพ Qwen 2.1 ทันที (Render Now)'
                          : imageBatchCount > 1
                          ? `🚀 สร้างภาพ 4K ทันที (${imageBatchCount} รูป)`
                          : '🚀 สร้างภาพ 4K ทันที (Render Now)'
                        : '🚀 สร้างวิดีโอทันที (Render Now)'}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={isTranslating}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center space-x-1.5 transition border ${
                  !isConnected
                    ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border-emerald-500/40'
                    : 'bg-studio-900 hover:bg-studio-800 text-gray-200 border-studio-700'
                }`}
              >
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>
                  {!isConnected
                    ? isImageTask && imageBatchCount > 1
                      ? `💾 เก็บเข้าคิวรอเรนเดอร์ (+${imageBatchCount} รูป)`
                      : '💾 เก็บเข้าคิวรอเรนเดอร์ L4 (บันทึกถาวรข้ามเครื่อง)'
                    : isImageTask && imageBatchCount > 1
                    ? `เก็บเข้าคิว Batch (+${imageBatchCount} รูป)`
                    : 'เก็บเข้าคิว Batch (เตรียมไว้รันพร้อมกัน)'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
