export type GenerationMode = 't2v' | 'i2v' | 't2i' | 'i2i';
export type TaskMode = 'tiktok' | 'nsfw_motion' | 'music_video' | 'image_gen' | 'nsfw_image' | 'video_upscale_4k';
export type ExtensionStrategy = 'last_frame' | 'multi_angle' | 'storyboard';
export type GenerationStyle = 'sequential_storyboard' | 'single_pass_take';
export type ModelEngine = TaskMode | 'minimax' | 'wan22' | 'wan21'; // Backward compatibility
export type ImagePrecisionMode = 'auto' | 'bf16_80gb' | 'int8_fast';
export type NormalImageEngine = 'minimax_4k' | 'qwen21';
export type NsfwImageEngine = 'qwen21_uncensored' | 'minimax_4k_nsfw';
export type QwenReferenceMode = 'vision_ref' | 'pixel_edit';
export type VideoQualityProfile = 'turbo_fast' | 'natural_master';
export type VideoReferenceMode = 'i2v_first_frame' | 'r2v_character_ref';
export type VideoR2vCheckpoint = 'hybrid' | 'pure_ref2va';
export type VideoRenderEngine = 'comfy_native' | 'tela_engine';
export type TelaStepCacheMode = '' | 'tea' | 'reuse' | 'reuse+tea';
export type VideoUpscalerEngine = 'relayvsr_x2' | 'relayvsr_x4' | 'seedvr2_7b_2x' | 'seedvr2_7b_3x';
export type SeedVR2ColorFix = 'lab' | 'wavelet' | 'adain' | 'none';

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
  videoQualityProfile?: VideoQualityProfile;
  videoRefMode?: VideoReferenceMode;
  videoR2vCheckpoint?: VideoR2vCheckpoint;
  videoRenderEngine?: VideoRenderEngine;
  telaStepCache?: TelaStepCacheMode;
  enableSparkAttention?: boolean;
  sparkKeepPercent?: number;
  enableContextWindows?: boolean;
  contextWindowLength?: number;
  contextSequentialSteps?: number;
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
  lastFrameImageBase64?: string;
  lastFrameImageFilename?: string;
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

  // Studio 4K Video Upscaler (RelayVSR 2x/4x & SeedVR2 7B Sharp)
  upscalerEngine?: VideoUpscalerEngine;
  upscaleSourceFilename?: string;
  upscaleSourceOutputFilename?: string;
  upscaleDetail?: number;
  upscaleColorFix?: SeedVR2ColorFix;
  upscaleCrf?: number;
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
  tela_running?: boolean;
  tela_port?: number;
  llm_running?: boolean;
  llm_port?: number;
  llm_model?: string | null;
  llm_profile?: string | null;
  llm_vision_enabled?: boolean;
  server_mode?: 'comfy_and_llm' | 'llm_only' | 'comfy_only' | 'standby';
}

export type LlmProviderMode = 'colab_local' | 'ollama_local' | 'openrouter' | 'custom_api';

export interface ConnectionConfig {
  comfyUrl: string;
  sidecarUrl: string;
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey?: string;
  isConnected: boolean;
  isSidecarConnected: boolean;
  isLlmConnected: boolean;
  isTelaConnected?: boolean;
  gpuStats?: GpuStats;
  availableTextEncoders?: string[];
  llmModel?: string;
  ollamaModels?: string[];
  llmProfile?: string;
  llmVisionEnabled?: boolean;
  serverMode?: string;
  lastChecked?: number;
}

export type PromptPlusStyle =
  | 'nsfw_photo'
  | 'manga_comic'
  | 'cinematic_video'
  | 'candid_natural_video'
  | 'candid_natural_photo'
  | 'image_4k';
export type PromptDetailLevel = 'concise' | 'detailed' | 'ultra';
export type PromptIntensity = 'sfw' | 'sensual' | 'explicit';
export type PromptLighting =
  | 'auto'
  | 'everyday_indoor'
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

// ---------------------------------------------------------------------------
// AI Novel Storyboard Studio (Phase 0 -> Phase 1 -> Phase 2 -> Phase 3 Ready)
// ---------------------------------------------------------------------------
export type NovelVisualStyle = 'realistic' | 'manga';
export type NovelImageEngine = 'auto' | 'minimax_h3' | 'qwen21' | 'local_flux';
export type NovelAspectRatio = '16:9' | '9:16' | '1:1';
export type NovelFramingFocus = 'full_scene' | 'face_ecu' | 'body_detail' | 'object_atmosphere';

export interface LocalHubModelInfo {
  name: string;
  display_name: string;
  category: string;
  family_label: string;
  companion_summary: string;
  size_gb?: number;
  supports_multi_ref: boolean;
  default_steps: number;
  default_cfg: number;
}

export interface NovelCinemaStyle {
  id: string;
  name: string;
  director_ref: string;
  description_th: string;
  default_artistic_ratio: number;
  shot_grammar_prompt: string;
  preferred_inserts: string[];
  is_builtin?: boolean;
  updated_at?: string;
}

export interface NovelCharacter {
  id: string;
  name: string;
  role: string;
  aliases: string[];
  description_th: string;
  visual_anchor_en: string;
  portrait_prompt_en: string;
  default_outfit_en: string;
  voice_profile_hint?: string;
  ref_image_rel: string;
  skip_ref?: boolean;
}

export interface NovelLocation {
  id: string;
  name: string;
  description_th: string;
  visual_prompt_en: string;
  lighting_lock_en: string;
  ref_image_rel: string;
}

export interface NovelBible {
  title: string;
  genre: string;
  logline_th: string;
  visual_style: NovelVisualStyle;
  manga_sub_style: MangaSubStyle;
  visual_style_prompt: string;
  global_color_palette: string;
  updated_at?: string;
  characters: NovelCharacter[];
  locations: NovelLocation[];
}

export interface NovelShot {
  shot_id: number;
  shot_code: string;
  chapter_index: number;
  chapter_title: string;
  scene_index: number;
  title: string;
  thai_story_beat: string;
  character_ids: string[];
  character_states?: Record<string, { consciousness?: string; eyes?: string; posture?: string }>;
  location_id: string;
  shot_type: string;
  camera_angle: string;
  camera_movement: string;
  mood: string;
  framing_focus?: NovelFramingFocus;
  pose_id?: string | null;
  pose_ref_mode?: 'image' | 'depth' | null;
  pose_title_th?: string | null;
  pose_thumb_url?: string | null;
  pose_image_rel?: string | null;
  pose_depth_rel?: string | null;
  continuity_mode: 'new_cut' | 'continue_prev';
  estimated_duration_sec: number;
  lighting_lock_en: string;
  keyframe_prompt_en: string;
  negative_prompt_en: string;
  motion_prompt_en: string;
  audio_prompt_en: string;
  dialogue_or_narration_th: string;
  panel_image_rel: string;
  panel_status: 'pending' | 'completed' | 'failed';
  panel_engine_used?: string | null;
  qa_status?: 'pass' | 'warn' | 'fail' | null;
  qa_score?: number | null;
  qa_issues_th?: string[];
  qa_fix_suggestion?: string;
  qa_checked_at?: string | null;
  video_status: 'pending' | 'completed' | 'failed';
  video_rel?: string | null;
}

export interface NovelStoryboard {
  title: string;
  visual_style: NovelVisualStyle;
  manga_sub_style: MangaSubStyle;
  aspect_ratio: NovelAspectRatio;
  updated_at?: string;
  total_shots: number;
  shots: NovelShot[];
}

export interface NovelChapterSummary {
  chapter_index: number;
  title: string;
  char_count: number;
  chunk_count: number;
  text?: string;
}

export interface NovelParsedSummary {
  source_filename: string;
  parsed_at: string;
  total_chars: number;
  total_chapters: number;
  total_chunks: number;
  chapters: NovelChapterSummary[];
}

export interface NovelDirectorPersona {
  id: string;
  name: string;
  genre_tag: string;
  description_th: string;
  temperature: number;
  system_persona: string;
  is_builtin?: boolean;
  updated_at?: string;
}

export interface NovelProjectConfig {
  slug: string;
  title: string;
  visual_style: NovelVisualStyle;
  manga_sub_style: MangaSubStyle;
  intensity: PromptIntensity;
  aspect_ratio: NovelAspectRatio;
  image_engine: NovelImageEngine;
  local_model?: string;
  director_persona_id?: string;
  llm_temperature?: number;
  cinema_style_id?: string;
  artistic_shot_ratio?: number;
  source_filename: string;
  created_at: string;
  updated_at: string;
}

export interface NovelProject {
  slug: string;
  project: NovelProjectConfig;
  parsedSummary: NovelParsedSummary | null;
  bible: NovelBible | null;
  storyboard: NovelStoryboard | null;
  files: {
    refs: Record<string, { size: number; mtimeMs: number }>;
    locations: Record<string, { size: number; mtimeMs: number }>;
    panels: Record<string, { size: number; mtimeMs: number }>;
  };
}

// ---------------------------------------------------------------------------
// AI Novel Writer Studio (Qwen4 Multi-Chapter Interactive Novel Writing)
// ---------------------------------------------------------------------------
export type NovelWriterPov = 'third_limited' | 'third_omniscient' | 'first_person';
export type NovelWriterChapterStatus = 'outline' | 'draft' | 'approved';
export type NovelWriterCharacterRole =
  | 'protagonist'
  | 'love_interest'
  | 'antagonist'
  | 'supporting'
  | 'other';
export type NovelWriterReasoningEffort = 'off' | 'low' | 'medium';

export interface NovelWriterCharacter {
  id: string;
  name: string;
  role: NovelWriterCharacterRole;
  age_gender: string;
  appearance: string;
  personality: string;
  speech_style: string;
  background_motivation: string;
  relationships: string;
  user_seed?: string;
  ai_designed?: boolean;
}

export interface NovelWriterRevisionEntry {
  timestamp: string;
  note: string;
  char_count: number;
  content: string;
}

export interface NovelWriterChapter {
  chapter_number: number;
  title: string;
  guide_summary: string;
  key_scenes: string[];
  featured_character_ids: string[];
  mood_tone: string;
  cliffhanger_hook: string;
  author_notes: string;
  content: string;
  status: NovelWriterChapterStatus;
  continuity_summary: string;
  revision_history: NovelWriterRevisionEntry[];
  estimated_tokens?: number;
  last_prompt_tokens?: number;
  last_output_tokens?: number;
  updated_at: string;
}

export interface NovelWriterStylePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  language_tone: string;
  pronoun_rules: string;
  must_do_rules: string;
  must_not_do_rules: string;
  is_builtin?: boolean;
  updated_at?: string;
}

export interface NovelWriterProject {
  slug: string;
  title: string;
  genre: string;
  synopsis: string;
  world_setting: string;
  writing_style_preset_id?: string;
  writing_style: string;
  pronoun_rules?: string;
  must_do_rules?: string;
  must_not_do_rules?: string;
  story_bible_notes: string;
  pov: NovelWriterPov;
  intensity: PromptIntensity;
  language: 'th' | 'en';
  strict_thai_lock?: boolean;
  target_chapters: number;
  context_limit_tokens: number;
  context_limit_source: 'auto_detected' | 'profile_estimate' | 'manual';
  target_output_ratio: number;
  temperature: number;
  reasoning_effort: NovelWriterReasoningEffort;
  characters: NovelWriterCharacter[];
  chapters: NovelWriterChapter[];
  created_at: string;
  updated_at: string;
}
