export type GenerationMode = 't2v' | 'i2v' | 't2i' | 'i2i';
export type TaskMode = 'tiktok' | 'nsfw_motion' | 'music_video' | 'image_gen' | 'nsfw_image';
export type ExtensionStrategy = 'last_frame' | 'multi_angle' | 'storyboard';
export type GenerationStyle = 'sequential_storyboard' | 'single_pass_take';
export type ModelEngine = TaskMode | 'minimax' | 'wan22' | 'wan21'; // Backward compatibility
export type ImagePrecisionMode = 'auto' | 'bf16_80gb' | 'int8_fast';
export type NormalImageEngine = 'minimax_4k' | 'qwen21';
export type NsfwImageEngine = 'qwen21_uncensored' | 'minimax_4k_nsfw';
export type QwenReferenceMode = 'vision_ref' | 'pixel_edit';

export interface PromptConfig {
  taskMode: TaskMode;
  modelEngine?: ModelEngine;
  mode: GenerationMode;
  generationStyle?: GenerationStyle;
  imagePrecision?: ImagePrecisionMode;
  normalImageEngine?: NormalImageEngine;
  nsfwImageEngine?: NsfwImageEngine;
  qwenRefMode?: QwenReferenceMode;
  qwenClipName?: string;
  positivePrompt: string;
  audioPrompt: string;
  negativePrompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1' | '21:9' | '4:3' | '3:4';
  width: number;
  height: number;
  frames: number;
  steps: number;
  cfg: number;
  seed: number;
  randomizeSeed: boolean;
  turboLoraStrength: number;
  uncensoredLoraStrength: number;
  inputImageBase64?: string;
  inputImageFilename?: string;
  inputImageWidth?: number;
  inputImageHeight?: number;
  referenceVideoBase64?: string;
  referenceVideoFilename?: string;
  originalThaiPrompt?: string;
  originalThaiAudioPrompt?: string;

  // Multi-shot Sequential Extension (5s + 5s + 5s... up to 1-2 minutes)
  totalDurationSeconds?: number;
  segmentCount?: number;
  currentSegmentIndex?: number;
  extensionStrategy?: ExtensionStrategy;
  storyboardPrompts?: string[];
  storyGroupId?: string;
  masterAnchorImageFilename?: string;
  masterAnchorImageBase64?: string;
  lockMasterCharacter?: boolean;

  // Multi-image variation batch from 1 prompt (e.g. 1, 2, 3, 4 images for culling)
  batchGroupId?: string;
  variationIndex?: number;
  variationTotal?: number;
}

export type QueueItemStatus = 'pending' | 'uploading' | 'queued' | 'rendering' | 'completed' | 'failed';

export interface QueueItem {
  id: string;
  createdAt: number;
  config: PromptConfig;
  status: QueueItemStatus;
  progress?: number; // 0-100
  promptId?: string;
  error?: string;
  outputVideoUrl?: string;
  outputFilename?: string;
  durationSeconds?: number;
  usedSeed?: number;
}

export interface GpuStats {
  name: string;
  memory_total_mb: number;
  memory_used_mb: number;
  memory_free_mb: number;
  utilization_gpu_pct: number;
  temperature_c: number;
}

export interface SidecarHealth {
  status: string;
  uptime_seconds: number;
  uptime_formatted: string;
  gpu?: GpuStats;
  comfy_running: boolean;
  llm_running?: boolean;
  llm_port?: number;
  llm_model?: string | null;
  llm_profile?: string | null;
  llm_vision_enabled?: boolean;
  server_mode?: 'comfy_and_llm' | 'llm_only' | 'comfy_only' | 'standby';
}

export type LlmProviderMode = 'colab_local' | 'openrouter' | 'custom_api';

export interface ConnectionConfig {
  comfyUrl: string;
  sidecarUrl: string;
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey?: string;
  isConnected: boolean;
  isSidecarConnected: boolean;
  isLlmConnected: boolean;
  gpuStats?: GpuStats;
  availableTextEncoders?: string[];
  llmModel?: string;
  llmProfile?: string;
  llmVisionEnabled?: boolean;
  serverMode?: string;
  lastChecked?: number;
}

export type PromptPlusStyle = 'nsfw_photo' | 'manga_comic' | 'cinematic_video' | 'image_4k';
export type PromptDetailLevel = 'concise' | 'detailed' | 'ultra';
export type PromptIntensity = 'sfw' | 'sensual' | 'explicit';
export type PromptLighting =
  | 'auto'
  | 'natural'
  | 'golden_hour'
  | 'neon_night'
  | 'chiaroscuro'
  | 'studio_softbox';
export type MangaSubStyle = 'seinen_bw' | 'webtoon_color' | 'anime_25d' | 'dark_fantasy_comic';

export interface StoryboardPanel {
  panelNumber: number;
  title: string;
  thaiSummary: string;
  shotType: string;
  mood: string;
  visualPrompt: string;
  audioPrompt?: string;
  negativePrompt?: string;
}

export interface SavedPromptEntry {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  kind: 'single' | 'storyboard';
  style: PromptPlusStyle;
  inputThai: string;
  expandedPrompt: string;
  audioPrompt?: string;
  negativePrompt?: string;
  characterBible?: string;
  panels?: StoryboardPanel[];
  targetTaskMode?: TaskMode;
  referenceImageFilename?: string;
}

export interface PromptVaultPayload {
  version: number;
  updatedAt: number;
  prompts: SavedPromptEntry[];
  pendingQueue: QueueItem[];
}
