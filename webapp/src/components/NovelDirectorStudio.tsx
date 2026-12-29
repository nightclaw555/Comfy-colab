'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import PosePickerModal, { PoseLibraryItem } from './PosePickerModal';
import PanelInpaintModal from './PanelInpaintModal';
import { MangaPageComposer } from './MangaPageComposer';
import {
  BookOpen,
  Upload,
  Sparkles,
  Users,
  MapPin,
  Image as ImageIcon,
  Film,
  Save,
  RefreshCw,
  Trash2,
  Plus,
  Eye,
  Play,
  Square,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  X,
  FileText,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Sliders,
  RotateCcw,
  CopyPlus,
  Wand2,
  Languages,
  Check,
  Paintbrush,
  Lock,
} from 'lucide-react';
import {
  ConnectionConfig,
  LlmProviderMode,
  LocalHubModelInfo,
  MangaSubStyle,
  NovelAspectRatio,
  NovelBible,
  NovelCharacter,
  NovelCinemaStyle,
  NovelDirectorPersona,
  NovelImageEngine,
  NovelLocation,
  NovelProject,
  NovelShot,
  NovelVisualStyle,
  PromptConfig,
  PromptIntensity,
  QueueItem,
  VideoQualityProfile,
} from '../types';
import { DEFAULT_OLLAMA_MODEL, OPENROUTER_PRESET_MODELS, formatColabModelLabel, formatOllamaModelLabel } from '../lib/promptPlus';
import { triggerStudioAlert } from '../lib/studioAlerts';
import { containsThai, translateBatchLightweight, translateLightweight } from '../lib/lightTranslate';
import { BilingualPromptField } from './BilingualPromptField';

type ShotThaiField = 'keyframe_prompt_en' | 'motion_prompt_en' | 'audio_prompt_en';
type QuickInsertCategory = 'chars' | 'camera' | 'light';

interface PromptQuickSnippet {
  label: string;
  en: string;
  th: string;
  prepend?: boolean;
  /** 'shot_type' replaces existing shot distance & updates shot.shot_type/framing_focus;
   *  'camera_angle' replaces existing camera angle & updates shot.camera_angle;
   *  undefined = normal text insert (e.g. pose/blocking or lighting). */
  cameraKind?: 'shot_type' | 'camera_angle';
  shotTypeValue?: string;
  cameraAngleValue?: string;
  framingFocusValue?: 'full_scene' | 'face_ecu' | 'body_detail' | 'object_atmosphere';
}

const PROMPT_CAMERA_SNIPPETS: PromptQuickSnippet[] = [
  {
    label: '📷 Close-up',
    en: 'intimate close-up shot, shallow depth of field,',
    th: 'ภาพระยะใกล้ (Close-up) ชัดตื้นหน้าชัดหลังเบลอ,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Close-up',
    framingFocusValue: 'full_scene',
  },
  {
    label: '👁️ ECU ตา/ปาก',
    en: 'extreme close-up (ECU) focusing tightly on eyes and lips, razor-thin depth of field,',
    th: 'ภาพซูมใกล้มาก (ECU) เน้นดวงตาและริมฝีปาก ระยะชัดตื้นจัด,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Extreme Close-up (ECU)',
    framingFocusValue: 'face_ecu',
  },
  {
    label: '✋ ซูมมือ/ผิว',
    en: 'tight macro detail shot of hands and skin texture, face cropped out of frame,',
    th: 'ภาพโคลสอัพซูมมือและรายละเอียดผิว ไม่เห็นใบหน้า,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Macro Body Detail',
    framingFocusValue: 'body_detail',
  },
  {
    label: '🎞️ ครึ่งตัว (Medium)',
    en: 'medium shot framing waist-up, natural candid posture,',
    th: 'ภาพระยะกลางครึ่งตัว ท่าทางเป็นธรรมชาติ,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Medium Shot',
    framingFocusValue: 'full_scene',
  },
  {
    label: '🌄 มุมกว้าง (Wide)',
    en: 'wide establishing shot showing full environment and spatial depth,',
    th: 'ภาพมุมกว้างเห็นฉากและบรรยากาศทั้งหมด,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Wide Establishing',
    framingFocusValue: 'full_scene',
  },
  {
    label: '🪞 ข้ามไหล่ (OTS)',
    en: "over-the-shoulder perspective shot looking past the foreground listener's blurred back of head and shoulder toward the sharp speaker,",
    th: 'มุมกล้องมองข้ามไหล่ของตัวละครฝั่งผู้ฟัง (เห็นเฉพาะด้านหลังศีรษะและไหล่เบลอ ไม่เห็นหน้า) มองตรงไปยังใบหน้าผู้พูด,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Over-the-Shoulder',
    framingFocusValue: 'full_scene',
  },
  {
    label: '📱 แบ่ง 2 ฝั่ง (Split-Screen)',
    en: 'vertical split-screen (diptych) divided cleanly down the exact center by a crisp thin vertical line into two separate side-by-side locations showing both callers on mobile phones,',
    th: 'แบ่งซีนเป็น 2 ด้านซ้าย-ขวา (Split-Screen) คั่นตรงกลางด้วยเส้นแบ่งแนวตั้งคมชัด แสดงตัวละครทั้งสองฝ่ายกำลังถือโทรศัพท์มือถือแนบหูคุยกันจากคนละสถานที่,',
    prepend: true,
    cameraKind: 'shot_type',
    shotTypeValue: 'Split-Screen',
    framingFocusValue: 'full_scene',
  },
  {
    label: '🐜 มุมมด/เสยต่ำ',
    en: "extreme worm's-eye low-angle shot, camera placed flat on the floor tilted steeply upward toward the ceiling, dramatic upward foreshortening with subject towering over the lens,",
    th: 'มุมมองมด (กล้องวางแนบพื้นเสยขึ้น 60 องศาเห็นเพดานด้านบน ตัวละครสูงตระหง่านเหนือกล้อง),',
    prepend: true,
    cameraKind: 'camera_angle',
    cameraAngleValue: "Low-angle worm's-eye view",
  },
  {
    label: '🦅 มุมนก/มุมสูงกด',
    en: "steep bird's-eye high-angle overhead shot, camera mounted high near the ceiling looking steeply downward toward the floor, dramatic downward foreshortening,",
    th: 'มุมมองนก (กล้องอยู่สูงระดับเพดานกดลง 60 องศาเห็นพื้นด้านล่าง),',
    prepend: true,
    cameraKind: 'camera_angle',
    cameraAngleValue: "High-angle bird's-eye view",
  },
  {
    label: '👁️ ระดับสายตา',
    en: 'eye-level natural cinema camera angle,',
    th: 'มุมกล้องระดับสายตาธรรมชาติ,',
    prepend: true,
    cameraKind: 'camera_angle',
    cameraAngleValue: 'Eye-level',
  },
  {
    label: '🔥 หว่างขา/เอวชิดเป้า',
    en: 'his hips positioned tightly between her parted thighs with his pelvis pressed flush directly against her groin with zero air gap, candid three-quarter side angle,',
    th: 'สะโพกและเอวผู้ชายแทรกแนบชิดระหว่างต้นขาทั้งสองข้างของฝ่ายหญิง เอวและเป้าแนบสนิทติดอวัยวะของฝ่ายหญิงไม่มีช่องว่าง มุมแคนดิดเฉียงข้าง,',
  },
  {
    label: '🔥 เข้าด้านหลัง/เอวชิดก้น',
    en: 'positioned tightly behind her with his waist and pelvis pressed flush directly against her buttocks and rear groin with zero air gap, hands gripping her hips, candid side-profile angle,',
    th: 'ประชิดจากด้านหลังโดยเอวและสะโพกผู้ชายแนบสนิทติดบั้นท้ายและอวัยวะด้านหลังของฝ่ายหญิงไม่มีช่องว่าง มือจับสะโพกแน่น มุมแคนดิดด้านข้าง,',
  },
];

function stripConflictingCameraPhrases(
  text: string,
  kind: 'shot_type' | 'camera_angle',
  isThai: boolean
): string {
  let cleaned = text;
  // 1. Strip exact previously inserted presets of the same kind
  for (const sn of PROMPT_CAMERA_SNIPPETS) {
    if (sn.cameraKind !== kind) continue;
    const target = isThai ? sn.th : sn.en;
    if (!target) continue;
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\s*${escaped}\\s*`, 'gi'), ' ');
  }

  // 2. Strip generic free-form shot-type or camera-angle clauses so old & new never conflict
  if (kind === 'shot_type') {
    if (isThai) {
      cleaned = cleaned.replace(
        /(?:ภาพระยะใกล้\s*(?:\([^)]*\))?[^,。\n]*|ภาพซูมใกล้มาก[^,。\n]*|ภาพโคลสอัพ[^,。\n]*|ภาพโคลสอัป[^,。\n]*|ภาพระยะกลาง[^,。\n]*|ภาพมุมกว้าง[^,。\n]*|ภาพเต็มตัว[^,。\n]*|ภาพครึ่งตัว[^,。\n]*|มุมกล้องมองข้ามไหล่[^,。\n]*|ช็อตมุมกว้าง[^,。\n]*|ช็อตระยะใกล้[^,。\n]*|ช็อตครึ่งตัว[^,。\n]*|ช็อตเต็มตัว[^,。\n]*),?\s*/gi,
        ''
      );
    } else {
      cleaned = cleaned.replace(
        /\b(?:(?:intimate|tight|dramatic|cinematic|candid|wide|expansive|tightly\s+cropped)\s+)?(?:extreme\s+close[\s-]?up(?:\s*\(ecu\))?|medium\s+close[\s-]?up|close[\s-]?up|macro\s+(?:body\s+)?detail|wide\s+establishing|establishing|wide|medium\s+wide|medium|full[\s-]?body|full[\s-]?length|waist[\s-]?up|chest[\s-]?up|head[\s-]?to[\s-]?toe|full|two|over[\s-]?the[\s-]?shoulder(?:\s+perspective)?)\s+(?:shot|framing|frame|view|crop)(?:\s+(?:of|framing|showing|focusing(?:\s+tightly)?\s+on))?\s*(?:,)?\s*/gi,
        ''
      );
      cleaned = cleaned.replace(/\b(?:shallow|razor-thin)\s+depth\s+of\s+field\s*,?\s*/gi, '');
      cleaned = cleaned.replace(/\b(?:framed\s+from\s+(?:the\s+)?(?:waist|chest|shoulders|knees|head)[\s-]+(?:up|to\s+toe)|tightly\s+cropped\s+on\s+[^,.\n]+)\s*,?\s*/gi, '');
    }
  } else {
    if (isThai) {
      cleaned = cleaned.replace(
        /(?:มุมมองมด[^,。\n]*|มุมมองนก[^,。\n]*|มุมกล้องเสย[^,。\n]*|มุมกล้องมุมสูง[^,。\n]*|มุมกล้องระดับสายตา[^,。\n]*|มุมต่ำ[^,。\n]*|มุมสูง[^,。\n]*|มุมกด[^,。\n]*|มุมเสย[^,。\n]*|มุมด้านข้าง[^,。\n]*|มุมเฉียง[^,。\n]*|มุมด้านหลัง[^,。\n]*),?\s*/gi,
        ''
      );
    } else {
      cleaned = cleaned.replace(
        /\b(?:(?:dramatic|steep|sharp|extreme|natural|cinema|candid)\s+)?(?:low[\s-]?angle(?:\s+worm['’]?s?[\s-]?eye(?:\s+view)?)?|worm['’]?s?[\s-]?eye(?:\s+view)?|high[\s-]?angle(?:\s+bird['’]?s?[\s-]?eye(?:\s+view)?)?|bird['’]?s?[\s-]?eye(?:\s+view)?|top[\s-]?down(?:\s+overhead)?|overhead|eye[\s-]?level|dutch\s+angle|tilted\s+camera|three[\s-]?quarter\s+(?:side\s+|rear\s+)?(?:angle|view)|side[\s-]?profile(?:\s+angle|\s+view)?|rear[\s-]?view(?:\s+angle)?|front[\s-]?view(?:\s+angle)?)(?:\s+(?:cinema\s+)?(?:camera\s+)?(?:angle|perspective|view|shot))?(?:\s+looking\s+(?:sharply\s+|steeply\s+)?(?:upward|downward|up|down)(?:\s+(?:toward\s+[^,.\n]+|from\s+(?:near\s+ground\s+level|above|below|high\s+above)))?)?\s*,?\s*/gi,
        ''
      );
      cleaned = cleaned.replace(/\b(?:camera\s+(?:mounted|positioned|placed)\s+[^,.\n]+|dramatic\s+(?:downward|upward)\s+foreshortening|shot\s+from\s+(?:above|below|behind|high\s+above|ground\s+level))\s*,?\s*/gi, '');
    }
  }

  return cleaned
    .replace(/^[\s,;]+/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*,+/g, ',')
    .trim();
}

const PROMPT_LIGHTING_SNIPPETS: PromptQuickSnippet[] = [
  {
    label: '🌅 แสงทองอบอุ่น',
    en: 'warm golden-hour sunlight streaming through window, soft rim light',
    th: 'แสงแดดอบอุ่นยามเย็นส่องผ่านหน้าต่าง มีแสงขอบนุ่มนวล',
  },
  {
    label: '🌙 กลางคืน/นีออน',
    en: 'moody night lighting, cinematic neon reflections and deep shadows',
    th: 'แสงกลางคืนบรรยากาศหม่น สะท้อนแสงนีออนและเงาลึก',
  },
  {
    label: '💡 แสงเงาดราม่า',
    en: 'dramatic chiaroscuro lighting, strong light and shadow contrast',
    th: 'แสงเงาจัดแบบภาพยนตร์ ตัดแสงกับเงาคมชัด',
  },
  {
    label: '🪟 แสงลอดหน้าต่าง',
    en: 'soft directional window light casting natural shadows across the room',
    th: 'แสงธรรมชาติลอดผ่านหน้าต่างทอดเงาลงในห้อง',
  },
  {
    label: '🌫️ หมอก/นุ่มฟุ้ง',
    en: 'soft misty atmosphere, dreamy rim lighting, gentle bokeh',
    th: 'บรรยากาศหมอกนุ่มฟุ้ง แสงขอบชวนฝัน โบเก้ละมุน',
  },
  {
    label: '🎬 ฟิล์ม 35mm',
    en: '35mm cinema film aesthetic, subtle film grain, natural skin texture',
    th: 'โทนภาพยนตร์ฟิล์ม 35mm เกรนละเอียด ผิวสมจริง',
  },
  {
    label: '🔍 ชัดตื้นโบเก้',
    en: 'shallow depth of field, creamy background bokeh, crisp subject focus',
    th: 'ระยะชัดตื้น โบเก้หลังละลาย โฟกัสตัวแบบคมชัด',
  },
];

interface NovelDirectorStudioProps {
  connection: ConnectionConfig;
  preferredSlug?: string;
  onRefreshConnection: () => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'warn') => void;
  onSwitchLlmMode: (mode: LlmProviderMode) => void;
  onChangeLlmModel: (model: string) => void;
  onSendShotToVideoQueue: (item: QueueItem) => void;
}

interface ActiveJob {
  id: string;
  stage: string;
  project: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  exitCode: number | null;
  logs: string[];
}

const MANGA_SUB_STYLES: Array<{ id: MangaSubStyle; label: string }> = [
  { id: 'webtoon_color', label: 'Webtoon สีเต็ม' },
  { id: 'seinen_bw', label: 'มังงะขาวดำ Seinen' },
  { id: 'anime_25d', label: 'Anime 2.5D' },
  { id: 'dark_fantasy_comic', label: 'Dark Fantasy' },
];

const isMiniMaxH3LocalModel = (name?: string) => {
  const low = String(name || '').toLowerCase();
  return (
    low.includes('minimax') &&
    (low.includes('h3-image') || low.includes('h3_image') || low.includes('h3image'))
  );
};

const isFluxNativeRefLocalModel = (name?: string) => {
  const low = String(name || '').toLowerCase();
  return (
    low.includes('flux3') ||
    low.includes('flux-3') ||
    low.includes('klein') ||
    low.includes('moody') ||
    low.includes('miracle')
  );
};

const FALLBACK_LOCAL_MODELS: LocalHubModelInfo[] = [
  {
    name: 'qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors',
    display_name: 'Qwen 2.1 ChatR Labs Omni [Uncensored + Turbo 8-Step]',
    category: 'qwen',
    family_label: 'Qwen-Image-2.1',
    companion_summary: 'Qwen3-VL 8B Heretic + Qwen 2.1 VAE',
    supports_multi_ref: true,
    default_steps: 8,
    default_cfg: 1,
  },
  {
    name: 'rayQwen21_turboV13Int8convrot.safetensors',
    display_name: 'RayQwen 2.1 Turbo V1.3 [Heretic NSFW]',
    category: 'qwen',
    family_label: 'Qwen-Image-2.1',
    companion_summary: 'Qwen3-VL 8B Heretic + Qwen 2.1 VAE',
    supports_multi_ref: true,
    default_steps: 8,
    default_cfg: 1,
  },
  {
    name: 'minimax_h3_image_pruned_int8_convrot.safetensors',
    display_name: 'MiniMax-H3-Image INT8 ConvRot [Tela Engine ⚡ คุณภาพสูงสุด]',
    category: 'minimax',
    family_label: 'MiniMax-H3-Image (Tela INT8)',
    companion_summary: 'Tela Bare-Metal · Qwen3-VL 32B INT4 + H3 Image VAE',
    supports_multi_ref: true,
    default_steps: 6,
    default_cfg: 1,
  },
  {
    name: 'minimax-h3-image-int4.safetensors',
    display_name: 'MiniMax-H3-Image INT4 [Tela Engine ⚡ เร็ว]',
    category: 'minimax',
    family_label: 'MiniMax-H3-Image (Tela INT4)',
    companion_summary: 'Tela Bare-Metal · Qwen3-VL 32B INT4 + H3 Image VAE',
    supports_multi_ref: true,
    default_steps: 6,
    default_cfg: 1,
  },
  {
    name: 'moodyDesireMix_v31_fp8.safetensors',
    display_name: 'MoodyDesireMix v3.1 FP8 [FLUX.2 Klein 9B]',
    category: 'klein',
    family_label: 'FLUX.2 Klein 9B',
    companion_summary: 'Qwen3 8B + FLUX.2 VAE',
    supports_multi_ref: true,
    default_steps: 8,
    default_cfg: 2,
  },
  {
    name: 'flux3Klein_klein_pruned_int8.safetensors',
    display_name: 'FLUX.3 Klein (Pruned INT8)',
    category: 'flux3',
    family_label: 'FLUX.3 Klein',
    companion_summary: 'Qwen3-VL 4B + FLUX.2 VAE',
    supports_multi_ref: true,
    default_steps: 8,
    default_cfg: 1,
  },
];

export const NovelDirectorStudio: React.FC<NovelDirectorStudioProps> = ({
  connection,
  preferredSlug,
  onRefreshConnection,
  onNotify,
  onSwitchLlmMode,
  onChangeLlmModel,
  onSendShotToVideoQueue,
}) => {
  const [projects, setProjects] = useState<NovelProject[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [phase, setPhase] = useState<0 | 1 | 2 | 3>(0);
  const [loadingProjects, setLoadingProjects] = useState(false);

  // Upload / Phase 0 form
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [novelPasteText, setNovelPasteText] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadSlug, setUploadSlug] = useState('');
  const [uploadStyle, setUploadStyle] = useState<NovelVisualStyle>('realistic');
  const [uploadMangaSub, setUploadMangaSub] = useState<MangaSubStyle>('webtoon_color');
  const [uploadIntensity, setUploadIntensity] = useState<PromptIntensity>('sfw');
  const [uploadAspect, setUploadAspect] = useState<NovelAspectRatio>('16:9');
  const [uploadEngine, setUploadEngine] = useState<NovelImageEngine>('auto');
  const [localModels, setLocalModels] = useState<LocalHubModelInfo[]>([]);
  const [localHubOnline, setLocalHubOnline] = useState<boolean>(false);
  const [defaultLocalModel, setDefaultLocalModel] = useState<string>(
    'qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors'
  );
  const [uploadLocalModel, setUploadLocalModel] = useState<string>(
    'qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors'
  );
  const uploadLocalModelTouchedRef = useRef(false);
  const [isUploading, setIsUploading] = useState(false);
  const [forceAnalyze, setForceAnalyze] = useState(false);

  // Phase 1 Bible editing state
  const [draftBible, setDraftBible] = useState<NovelBible | null>(null);
  const [savingBible, setSavingBible] = useState(false);
  const [translatingOutfitCharId, setTranslatingOutfitCharId] = useState<string | null>(null);
  const [enhancingOutfitCharId, setEnhancingOutfitCharId] = useState<string | null>(null);
  const [syncingOutfitCharId, setSyncingOutfitCharId] = useState<string | null>(null);
  const [outfitFieldVer, setOutfitFieldVer] = useState<Record<string, number>>({});
  const isBibleDirtyRef = useRef(false);
  const prevBibleSlugRef = useRef<string | null>(null);
  const [includeLocationsOnGen, setIncludeLocationsOnGen] = useState(false);
  const [includeAngleHeadsOnGen, setIncludeAngleHeadsOnGen] = useState(true);
  const [showLocationsSection, setShowLocationsSection] = useState(true);

  // Phase 2 Storyboard state
  const [sbChapterFilter, setSbChapterFilter] = useState<number | 'all'>('all');
  const [shotsPerChapter, setShotsPerChapter] = useState<number>(6);
  const [forceStoryboard, setForceStoryboard] = useState(false);
  const [maxPanelsInput, setMaxPanelsInput] = useState('');
  const [useLocationRef, setUseLocationRef] = useState(true);
  const [twoPassLocationReangle, setTwoPassLocationReangle] = useState(false);
  const [autoDisconnect, setAutoDisconnect] = useState(false);
  const [forcePanels, setForcePanels] = useState(false);
  const [expandedShotIds, setExpandedShotIds] = useState<Record<number, boolean>>({});
  const [quickInsertTabByShot, setQuickInsertTabByShot] = useState<
    Record<number, QuickInsertCategory | null>
  >({});
  const keyframeTextareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});
  const [shotDrafts, setShotDrafts] = useState<Record<number, NovelShot>>({});
  const [dirtyShotIds, setDirtyShotIds] = useState<Record<number, boolean>>({});
  const [savingShotId, setSavingShotId] = useState<number | null>(null);
  const [repromptOpenShotId, setRepromptOpenShotId] = useState<number | null>(null);
  const [repromptNotes, setRepromptNotes] = useState<Record<number, string>>({});
  const [repromptModeByShot, setRepromptModeByShot] = useState<
    Record<number, 'from_scratch' | 'pose_first' | 'patch'>
  >({});
  const [syncStoryBeatByShot, setSyncStoryBeatByShot] = useState<Record<number, boolean>>({});
  const [posePickerShot, setPosePickerShot] = useState<NovelShot | null>(null);
  const [inpaintShot, setInpaintShot] = useState<NovelShot | null>(null);
  const [mediaBustVersion, setMediaBustVersion] = useState<number>(0);
  const [autoPickingPoseId, setAutoPickingPoseId] = useState<number | null>(null);
  const [repromptingShotId, setRepromptingShotId] = useState<number | null>(null);
  const [shotThaiDrafts, setShotThaiDrafts] = useState<
    Record<number, Partial<Record<ShotThaiField, string>>>
  >({});
  const [translatingShotId, setTranslatingShotId] = useState<number | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; title: string } | null>(null);

  // Running job tracking
  const [activeJob, setActiveJob] = useState<ActiveJob | null>(null);
  const [jobDoneBanner, setJobDoneBanner] = useState<{
    status: 'completed' | 'failed' | 'cancelled';
    stage: string;
    message: string;
    finishedAt: number;
  } | null>(null);
  const [autoScrollLog, setAutoScrollLog] = useState(true);
  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const consoleSectionRef = useRef<HTMLDivElement | null>(null);

  const getStageLabel = (stage: string) => {
    switch (stage) {
      case 'parse':
        return 'อ่านไฟล์และแบ่งบท';
      case 'analyze':
        return 'สร้าง Character & Location Bible';
      case 'storyboard':
        return 'แตก Storyboard';
      case 'gen-refs':
        return 'เจนภาพ Ref ตัวละคร/ฉาก';
      case 'vision-sync':
        return 'ซิงก์ลักษณะตัวละคร (Vision)';
      case 'gen-panels':
        return 'เจนภาพ Storyboard';
      case 'vision-qa':
        return 'ตรวจคุณภาพภาพ (Vision QA)';
      default:
        return stage.toUpperCase();
    }
  };

  // Qwen4 Director Persona library & editor state
  const [personas, setPersonas] = useState<NovelDirectorPersona[]>([]);
  const [showPersonaEditor, setShowPersonaEditor] = useState(false);
  const [personaDraft, setPersonaDraft] = useState<NovelDirectorPersona | null>(null);
  const [savingPersona, setSavingPersona] = useState(false);

  // Cinematography / Film Directing Style library & editor state
  const [cinemaStyles, setCinemaStyles] = useState<NovelCinemaStyle[]>([]);
  const [showCinemaStyleEditor, setShowCinemaStyleEditor] = useState(false);
  const [cinemaStyleDraft, setCinemaStyleDraft] = useState<NovelCinemaStyle | null>(null);
  const [savingCinemaStyle, setSavingCinemaStyle] = useState(false);

  // Keep latest onNotify in a ref so loadProjects & polling intervals never reset on parent re-renders
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);
  const appliedPreferredRef = useRef<string>('');

  const loadProjects = useCallback(async (silent = false) => {
    if (!silent) setLoadingProjects(true);
    try {
      const res = await fetch(`/api/novel/projects?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      const list: NovelProject[] = data.projects || [];
      setProjects(list);
      if (list.length > 0) {
        setSelectedSlug((prev) => {
          if (
            preferredSlug &&
            appliedPreferredRef.current !== preferredSlug &&
            list.some((p) => p.slug === preferredSlug)
          ) {
            appliedPreferredRef.current = preferredSlug;
            return preferredSlug;
          }
          if (prev && list.some((p) => p.slug === prev)) return prev;
          return list[0].slug;
        });
      } else {
        setSelectedSlug('');
      }
    } catch (e: any) {
      if (!silent) onNotifyRef.current(`โหลดโปรเจกต์นิยายไม่สำเร็จ: ${e.message}`, 'warn');
    } finally {
      if (!silent) setLoadingProjects(false);
    }
  }, [preferredSlug]);

  const loadPersonas = useCallback(async () => {
    try {
      const res = await fetch(`/api/novel/personas?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.personas)) {
        setPersonas(data.personas);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadCinemaStyles = useCallback(async () => {
    try {
      const res = await fetch(`/api/novel/cinema-styles?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.styles)) {
        setCinemaStyles(data.styles);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadLocalModels = useCallback(async () => {
    try {
      const res = await fetch(`/api/novel/local-models?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setLocalHubOnline(Boolean(data.online));
      if (Array.isArray(data.models)) {
        setLocalModels(data.models);
      }
      if (data.default_model) {
        setDefaultLocalModel(String(data.default_model));
        if (!uploadLocalModelTouchedRef.current) {
          setUploadLocalModel(String(data.default_model));
        }
      }
    } catch {
      setLocalHubOnline(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
    loadPersonas();
    loadCinemaStyles();
    loadLocalModels();
    // Re-attach to any still-running background job (e.g. after tab switch or page reload)
    (async () => {
      try {
        const res = await fetch(`/api/novel/run?_t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const running = (data.jobs || []).find((j: ActiveJob) => j.status === 'running');
        if (running) setActiveJob(running);
      } catch {
        // ignore
      }
    })();
  }, [loadProjects]);

  // Refresh images automatically when user returns to this browser tab
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadProjects(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadProjects]);

  const currentProject = projects.find((p) => p.slug === selectedSlug) || null;
  const activePersonaId = currentProject?.project.director_persona_id || 'strict_faithful';
  const activePersona =
    personas.find((p) => p.id === activePersonaId) ||
    personas.find((p) => p.id === 'strict_faithful') ||
    personas[0] ||
    null;

  useEffect(() => {
    if (activePersona) {
      setPersonaDraft({ ...activePersona });
    }
  }, [activePersona?.id, activePersona?.updated_at]);

  const activeCinemaStyleId = 'classic_balanced';
  const activeCinemaStyle =
    cinemaStyles.find((s) => s.id === 'classic_balanced') ||
    cinemaStyles[0] ||
    null;

  useEffect(() => {
    if (activeCinemaStyle) {
      setCinemaStyleDraft({
        ...activeCinemaStyle,
        preferred_inserts: [],
      });
    }
  }, [activeCinemaStyle?.id, activeCinemaStyle?.updated_at]);

  useEffect(() => {
    const slugNow = currentProject?.slug || null;
    const slugChanged = slugNow !== prevBibleSlugRef.current;
    prevBibleSlugRef.current = slugNow;
    if (!currentProject?.bible) {
      isBibleDirtyRef.current = false;
      setDraftBible(null);
      return;
    }
    if (slugChanged || !isBibleDirtyRef.current) {
      isBibleDirtyRef.current = false;
      setDraftBible(JSON.parse(JSON.stringify(currentProject.bible)));
    }
  }, [currentProject?.slug, currentProject?.bible?.updated_at]);

  useEffect(() => {
    if (currentProject?.storyboard?.shots) {
      const map: Record<number, NovelShot> = {};
      for (const s of currentProject.storyboard.shots) {
        map[s.shot_id] = { ...s };
      }
      setShotDrafts(map);
    } else {
      setShotDrafts({});
    }
    setShotThaiDrafts({});
    setDirtyShotIds({});
  }, [currentProject?.slug, currentProject?.storyboard?.updated_at, currentProject?.storyboard?.total_shots]);

  // Scroll ONLY inside the log box (never scroll the outer page)
  useEffect(() => {
    const box = logBoxRef.current;
    if (!box || !autoScrollLog) return;
    box.scrollTop = box.scrollHeight;
  }, [activeJob?.logs.length, autoScrollLog]);

  // Poll active job status/logs every 2s (stable dependencies so interval never resets)
  const activeJobId = activeJob?.id;
  const activeJobStatus = activeJob?.status;
  useEffect(() => {
    if (!activeJobId || activeJobStatus !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/novel/run?jobId=${encodeURIComponent(activeJobId)}&_t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (res.status === 404) {
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'failed',
                  logs: [
                    ...prev.logs,
                    '[Warn] ไม่พบ Job บนเซิร์ฟเวอร์แล้ว (อาจเกิดจากเซิร์ฟเวอร์รีสตาร์ทระหว่างทำงาน)',
                  ],
                }
              : null
          );
          setJobDoneBanner({
            status: 'failed',
            stage: activeJob?.stage || 'job',
            message: 'การเชื่อมต่อกับ Job ขาดหาย (เซิร์ฟเวอร์อาจรีสตาร์ท) — กรุณากดรันใหม่อีกครั้ง',
            finishedAt: Date.now(),
          });
          await loadProjects(true);
          return;
        }
        if (!res.ok) return;
        const jobData: ActiveJob = await res.json();
        setActiveJob(jobData);
        if (jobData.status !== 'running') {
          await loadProjects(true);
          const stageLabel = getStageLabel(jobData.stage);
          const playSound =
            typeof window !== 'undefined' && localStorage.getItem('studio_sound_alert_v1') !== 'false';
          if (jobData.status === 'completed') {
            setJobDoneBanner({
              status: 'completed',
              stage: jobData.stage,
              message: `งาน "${stageLabel}" สำเร็จสมบูรณ์แล้ว!`,
              finishedAt: Date.now(),
            });
            onNotifyRef.current(`✅ งาน "${stageLabel}" เสร็จสมบูรณ์!`, 'success');
            triggerStudioAlert({
              title: `✅ Novel Studio: ${stageLabel} เสร็จแล้ว!`,
              body: `โปรเจกต์ ${jobData.project} ประมวลผลเสร็จสมบูรณ์`,
              soundKind: 'render_done',
              playSound,
            });
            if (jobData.stage === 'analyze') setPhase(1);
            if (jobData.stage === 'storyboard') setPhase(2);
          } else if (jobData.status === 'failed') {
            setJobDoneBanner({
              status: 'failed',
              stage: jobData.stage,
              message: `งาน "${stageLabel}" ล้มเหลว (คลิก "ดู Log" เพื่อตรวจสอบรายละเอียด)`,
              finishedAt: Date.now(),
            });
            onNotifyRef.current(`งาน "${stageLabel}" ล้มเหลว (ดูรายละเอียดใน Log)`, 'warn');
          } else if (jobData.status === 'cancelled') {
            setJobDoneBanner({
              status: 'cancelled',
              stage: jobData.stage,
              message: `ยกเลิกงาน "${stageLabel}" เรียบร้อยแล้ว`,
              finishedAt: Date.now(),
            });
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeJobId, activeJobStatus, loadProjects]);

  // Dedicated auto-refresh timer for newly generated images every 3s while any job is running
  useEffect(() => {
    if (activeJobStatus !== 'running') return;
    const imgTimer = setInterval(() => {
      loadProjects(true);
    }, 3000);
    return () => clearInterval(imgTimer);
  }, [activeJobStatus, loadProjects]);

  const mediaUrl = (relPath: string, mtimeMs?: number) => {
    if (!currentProject || !relPath) return '';
    const v = mtimeMs ? `&t=${mtimeMs}` : '';
    return `/api/novel/media?project=${encodeURIComponent(currentProject.slug)}&path=${encodeURIComponent(relPath)}${v}`;
  };

  const handlePatchProject = async (updates: Partial<NovelProject['project']>) => {
    if (!currentProject) return;
    try {
      const res = await fetch('/api/novel/projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: currentProject.slug, ...updates }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Update failed');
      }
      await loadProjects();
    } catch (e: any) {
      onNotify(`บันทึกการตั้งค่าไม่สำเร็จ: ${e.message}`, 'warn');
    }
  };

  const handleUploadNovel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile && !novelPasteText.trim()) {
      onNotify('กรุณาเลือกไฟล์ .pdf / .md / .txt หรือวางเนื้อหานิยายก่อนครับ', 'warn');
      return;
    }
    setIsUploading(true);
    try {
      const fd = new FormData();
      if (uploadFile) fd.append('file', uploadFile);
      if (novelPasteText.trim()) fd.append('novelText', novelPasteText.trim());
      if (uploadTitle.trim()) fd.append('title', uploadTitle.trim());
      if (uploadSlug.trim()) fd.append('projectSlug', uploadSlug.trim());
      fd.append('visualStyle', uploadStyle);
      fd.append('mangaSubStyle', uploadMangaSub);
      fd.append('intensity', uploadIntensity);
      fd.append('aspectRatio', uploadAspect);
      fd.append('imageEngine', uploadEngine);
      if (uploadLocalModel) fd.append('localModel', uploadLocalModel);

      const res = await fetch('/api/novel/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Upload failed');
      }
      await loadProjects();
      setSelectedSlug(data.slug);
      setShowUploadModal(false);
      setUploadFile(null);
      setNovelPasteText('');
      setUploadTitle('');
      setUploadSlug('');
      setPhase(0);
      onNotify(
        `นำเข้านิยาย "${data.project?.title}" สำเร็จ (${data.parsedSummary?.total_chapters || 0} บท, ${data.parsedSummary?.total_chunks || 0} chunks)`,
        'success'
      );
    } catch (err: any) {
      onNotify(err?.message || 'นำเข้านิยายไม่สำเร็จ', 'warn');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!currentProject) return;
    if (!window.confirm(`ต้องการลบโปรเจกต์ "${currentProject.project.title}" และไฟล์ทั้งหมดในดิสก์ใช่ไหม?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/novel/projects?project=${encodeURIComponent(currentProject.slug)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed');
      await loadProjects();
      onNotify('ลบโปรเจกต์แล้ว', 'info');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    }
  };

  const startNovelJob = async (stage: string, extra: Record<string, any> = {}) => {
    if (!currentProject) return;
    if (activeJob?.status === 'running') {
      onNotify('มีงานกำลังทำงานอยู่ กรุณารอสักครู่หรือกดยกเลิกก่อนครับ', 'warn');
      return;
    }
    const payload: Record<string, any> = {
      stage,
      project: currentProject.slug,
      llmUrl: connection.llmUrl,
      llmModel: connection.llmModel,
      llmApiKey: connection.llmApiKey,
      directorPersonaId: activePersonaId,
      llmTemperature: activePersona?.temperature,
      cinemaStyleId: 'classic_balanced',
      artisticShotRatio: 0,
      comfyUrl: connection.comfyUrl,
      sidecarUrl: connection.sidecarUrl,
      visualStyle: currentProject.project.visual_style,
      mangaSubStyle: currentProject.project.manga_sub_style,
      intensity: currentProject.project.intensity,
      aspectRatio: currentProject.project.aspect_ratio,
      imageEngine: currentProject.project.image_engine,
      localModel: currentProject.project.local_model || defaultLocalModel,
      ...extra,
    };

    try {
      const res = await fetch('/api/novel/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'เริ่มงานไม่สำเร็จ', 'warn');
        return;
      }
      setJobDoneBanner(null);
      setActiveJob({
        id: data.jobId,
        stage,
        project: currentProject.slug,
        status: 'running',
        exitCode: null,
        logs: [`Starting stage: ${stage}...`],
      });
    } catch (e: any) {
      onNotify(`Error: ${e.message}`, 'warn');
    }
  };

  const cancelActiveJob = async () => {
    if (!activeJob) return;
    try {
      await fetch(`/api/novel/run?jobId=${encodeURIComponent(activeJob.id)}`, { method: 'DELETE' });
    } catch {
      // ignore network error and still clear local running state
    }
    setActiveJob((prev) =>
      prev ? { ...prev, status: 'cancelled', logs: [...prev.logs, '[Cancelled by user]'] } : null
    );
    setJobDoneBanner({
      status: 'cancelled',
      stage: activeJob.stage,
      message: `ยกเลิกงาน "${getStageLabel(activeJob.stage)}" เรียบร้อยแล้ว`,
      finishedAt: Date.now(),
    });
    loadProjects();
  };

  const handleSavePersona = async (createNew = false) => {
    if (!personaDraft) return;
    const targetName = createNew
      ? window.prompt('ตั้งชื่อ Preset คาแร็กเตอร์ AI ใหม่ (เช่น นิยายจีนกำลังภายใน / สืบสวนเข้มข้น):', `${personaDraft.name} (Copy)`)
      : personaDraft.name;
    if (createNew && (!targetName || !targetName.trim())) return;

    setSavingPersona(true);
    try {
      const res = await fetch('/api/novel/personas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: createNew ? '' : personaDraft.id,
          name: (targetName || personaDraft.name).trim(),
          genre_tag: personaDraft.genre_tag,
          description_th: personaDraft.description_th,
          temperature: personaDraft.temperature,
          system_persona: personaDraft.system_persona,
          createNew,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save persona failed');
      if (Array.isArray(data.personas)) setPersonas(data.personas);
      if (data.persona) {
        setPersonaDraft({ ...data.persona });
        if (currentProject) {
          await handlePatchProject({ director_persona_id: data.persona.id });
        }
      }
      onNotify(
        createNew
          ? `สร้างและเลือก Preset "${data.persona?.name}" แล้ว!`
          : `บันทึกการแก้ไขคาแร็กเตอร์ "${data.persona?.name}" แล้ว`,
        'success'
      );
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleResetPersona = async () => {
    if (!personaDraft || !personaDraft.is_builtin) return;
    if (!window.confirm(`รีเซ็ต "${personaDraft.name}" กลับเป็นค่าเริ่มต้นของระบบใช่ไหม?`)) return;
    setSavingPersona(true);
    try {
      const res = await fetch('/api/novel/personas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset', id: personaDraft.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      if (Array.isArray(data.personas)) setPersonas(data.personas);
      if (data.persona) setPersonaDraft({ ...data.persona });
      onNotify(`รีเซ็ต "${personaDraft.name}" กลับเป็นค่าเริ่มต้นแล้ว`, 'info');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleDeletePersona = async () => {
    if (!personaDraft || personaDraft.is_builtin) return;
    if (!window.confirm(`ต้องการลบ Preset "${personaDraft.name}" ใช่ไหม?`)) return;
    setSavingPersona(true);
    try {
      const res = await fetch(`/api/novel/personas?id=${encodeURIComponent(personaDraft.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      if (Array.isArray(data.personas)) setPersonas(data.personas);
      if (currentProject) {
        await handlePatchProject({ director_persona_id: 'strict_faithful' });
      }
      onNotify(`ลบ Preset "${personaDraft.name}" แล้ว`, 'info');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleSaveCinemaStyle = async () => {
    if (!cinemaStyleDraft) return;
    setSavingCinemaStyle(true);
    try {
      const res = await fetch('/api/novel/cinema-styles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'classic_balanced',
          name: cinemaStyleDraft.name.trim(),
          director_ref: cinemaStyleDraft.director_ref,
          description_th: cinemaStyleDraft.description_th,
          default_artistic_ratio: 0,
          shot_grammar_prompt: cinemaStyleDraft.shot_grammar_prompt,
          preferred_inserts: [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save cinema style failed');
      if (Array.isArray(data.styles)) setCinemaStyles(data.styles);
      if (data.style) {
        setCinemaStyleDraft({ ...data.style });
        if (currentProject) {
          await handlePatchProject({
            cinema_style_id: 'classic_balanced',
            artistic_shot_ratio: 0,
          });
        }
      }
      onNotify(`บันทึกคำสั่งกำกับภาพ "${data.style?.name}" แล้ว`, 'success');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingCinemaStyle(false);
    }
  };

  const handleResetCinemaStyle = async () => {
    if (!cinemaStyleDraft) return;
    if (!window.confirm('รีเซ็ตคำสั่งกำกับภาพกลับเป็นค่าเริ่มต้นของระบบใช่ไหม?')) return;
    setSavingCinemaStyle(true);
    try {
      const res = await fetch('/api/novel/cinema-styles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset', id: 'classic_balanced' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      if (Array.isArray(data.styles)) setCinemaStyles(data.styles);
      if (data.style) setCinemaStyleDraft({ ...data.style });
      onNotify('รีเซ็ตคำสั่งกำกับภาพกลับเป็นค่าเริ่มต้นแล้ว', 'info');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingCinemaStyle(false);
    }
  };

  const handleSaveBible = async () => {
    if (!currentProject || !draftBible) return;
    setSavingBible(true);
    try {
      const res = await fetch('/api/novel/bible', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          title: draftBible.title,
          genre: draftBible.genre,
          logline_th: draftBible.logline_th,
          visual_style_prompt: draftBible.visual_style_prompt,
          global_color_palette: draftBible.global_color_palette,
          outfit_guidance_th: draftBible.outfit_guidance_th || '',
          characters: draftBible.characters,
          locations: draftBible.locations,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Save Bible failed');
      }
      isBibleDirtyRef.current = false;
      await loadProjects();
      onNotify('บันทึก Character & Location Bible แล้ว', 'success');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingBible(false);
    }
  };

  const saveBibleAndGenRefs = async (extra: Record<string, any> = {}) => {
    if (currentProject && draftBible) {
      try {
        await fetch('/api/novel/bible', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project: currentProject.slug,
            title: draftBible.title,
            genre: draftBible.genre,
            logline_th: draftBible.logline_th,
            visual_style_prompt: draftBible.visual_style_prompt,
            global_color_palette: draftBible.global_color_palette,
            outfit_guidance_th: draftBible.outfit_guidance_th || '',
            characters: draftBible.characters,
            locations: draftBible.locations,
          }),
        });
        isBibleDirtyRef.current = false;
      } catch {
        // non-fatal; proceed with gen-refs
      }
    }
    await startNovelJob('gen-refs', extra);
  };

  const handleUploadEntityRef = async (
    kind: 'character' | 'location' | 'outfit',
    entityId: string,
    file: File,
    slot: 'full_body' | 'head_bust' | 'head_side' | 'head_back' | 'outfit' = 'full_body'
  ) => {
    if (!currentProject) return;
    try {
      const fd = new FormData();
      fd.append('project', currentProject.slug);
      fd.append('kind', kind);
      fd.append('slot', slot);
      fd.append('entityId', entityId);
      fd.append('file', file);
      const res = await fetch('/api/novel/bible', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload ref failed');
      // Optimistically sync upload lock flags into draftBible to avoid race overwrites
      if (draftBible) {
        if (kind === 'outfit' || slot === 'outfit') {
          const nextUploadedOutfits = Array.from(
            new Set([...(draftBible.uploaded_outfits || []), entityId])
          );
          setDraftBible({ ...draftBible, uploaded_outfits: nextUploadedOutfits });
        } else if (kind === 'location') {
          const nextLocs = draftBible.locations.map((l) =>
            l.id === entityId ? { ...l, uploaded_custom: true, ref_image_rel: data.ref_image_rel || l.ref_image_rel } : l
          );
          setDraftBible({ ...draftBible, locations: nextLocs });
        } else {
          const nextChars = draftBible.characters.map((c) => {
            if (c.id !== entityId) return c;
            const nextSlots = Array.from(new Set([...(c.uploaded_slots || []).map((s) => s.toLowerCase()), slot]));
            const patch: Partial<NovelCharacter> = { uploaded_slots: nextSlots };
            if (slot === 'head_bust') patch.head_ref_image_rel = data.ref_image_rel;
            if (slot === 'head_side') patch.head_side_ref_rel = data.ref_image_rel;
            if (slot === 'head_back') patch.head_back_ref_rel = data.ref_image_rel;
            if (slot === 'full_body') patch.ref_image_rel = data.ref_image_rel;
            return { ...c, ...patch };
          });
          setDraftBible({ ...draftBible, characters: nextChars });
        }
      }
      await loadProjects();
      const slotLabelMap: Record<string, string> = {
        head_bust: 'หัว+ไหล่ (3/4)',
        head_side: 'มุมข้าง 90°',
        head_back: 'มุมหลัง',
        full_body: 'เต็มตัว+ชุด',
        outfit: 'ชุดฉาก',
      };
      const slotLabel = kind === 'location' ? 'สถานที่' : slotLabelMap[slot] || slot;
      onNotify(`อัปโหลดรูป [${slotLabel}] สำหรับ ${entityId} แล้ว (ล็อกไว้ไม่เจนทับอัตโนมัติ)`, 'success');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    }
  };

  const handleToggleSlotLock = async (
    charId: string,
    slot: 'full_body' | 'head_bust' | 'head_side' | 'head_back',
    nextLocked: boolean,
    label: string
  ) => {
    if (!currentProject) return;
    try {
      const res = await fetch('/api/novel/bible', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          toggleSlotLock: { entityId: charId, slot, locked: nextLocked },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Toggle slot lock failed');
      if (data.bible) {
        setDraftBible(data.bible);
      } else if (draftBible) {
        const nextChars = draftBible.characters.map((c) => {
          if (c.id !== charId) return c;
          const prevSlots = (c.uploaded_slots || []).map((s) => String(s).toLowerCase());
          const uploaded_slots = nextLocked
            ? Array.from(new Set([...prevSlots, slot]))
            : prevSlots.filter((s) => s !== slot);
          return { ...c, uploaded_slots };
        });
        setDraftBible({ ...draftBible, characters: nextChars });
      }
      await loadProjects(true);
      onNotify(
        nextLocked
          ? `ล็อกรูป [${label}] แล้ว — ระบบจะไม่เจนทับช่องนี้`
          : `ปลดล็อกรูป [${label}] แล้ว`,
        'success'
      );
    } catch (e: any) {
      onNotify(e.message, 'warn');
    }
  };

  const handleDeleteEntityRef = async (
    kind: 'character' | 'location' | 'outfit',
    entityId: string,
    slot: 'full_body' | 'head_bust' | 'head_side' | 'head_back' | 'outfit' | 'location',
    isLocked: boolean,
    label: string
  ) => {
    if (!currentProject) return;
    if (isLocked) {
      const ok = window.confirm(
        `รูปช่อง "${label}" เป็นรูปอ้างอิงที่คุณอัปโหลดและล็อกไว้\nต้องการลบรูปนี้ทิ้งจริงหรือไม่?`
      );
      if (!ok) return;
    }
    try {
      const res = await fetch('/api/novel/bible', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          kind,
          slot,
          entityId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete ref failed');
      if (data.bible) {
        setDraftBible(data.bible);
      }
      await loadProjects(true);
      onNotify(`ลบรูป [${label}] แล้ว — กดเจนซ่อมเฉพาะมุมที่ขาดได้เลย`, 'success');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    }
  };

  const handleAddCharacter = () => {
    if (!draftBible) return;
    const idx = draftBible.characters.length + 1;
    const newId = `char_custom_${Date.now().toString(36).slice(-4)}`;
    const newChar: NovelCharacter = {
      id: newId,
      name: `ตัวละครใหม่ #${idx}`,
      role: 'supporting',
      aliases: [],
      description_th: '',
      visual_anchor_en: 'young adult, expressive eyes, natural proportions, detailed face',
      portrait_prompt_en: 'clean head-and-shoulders portrait facing camera, clear facial features',
      default_outfit_en: 'casual modern attire',
      ref_image_rel: `bible/refs/${newId}.png`,
    };
    setDraftBible({ ...draftBible, characters: [...draftBible.characters, newChar] });
  };

  const setShotFieldThaiDraft = (
    shotId: number,
    field: ShotThaiField,
    draft: string | undefined
  ) => {
    setShotThaiDrafts((prev) => {
      const curr = { ...(prev[shotId] || {}) };
      if (draft === undefined) {
        delete curr[field];
      } else {
        curr[field] = draft;
      }
      if (Object.keys(curr).length === 0) {
        const next = { ...prev };
        delete next[shotId];
        return next;
      }
      return { ...prev, [shotId]: curr };
    });
  };

  const handleTranslateShotToThai = async (shot: NovelShot) => {
    if (translatingShotId !== null) return;
    setExpandedShotIds((prev) => ({ ...prev, [shot.shot_id]: true }));
    const fieldsToTranslate: ShotThaiField[] = [];
    const texts: string[] = [];

    if (shot.keyframe_prompt_en?.trim()) {
      fieldsToTranslate.push('keyframe_prompt_en');
      texts.push(shot.keyframe_prompt_en);
    }
    if (shot.motion_prompt_en?.trim()) {
      fieldsToTranslate.push('motion_prompt_en');
      texts.push(shot.motion_prompt_en);
    }
    if (shot.audio_prompt_en?.trim()) {
      fieldsToTranslate.push('audio_prompt_en');
      texts.push(shot.audio_prompt_en);
    }
    if (fieldsToTranslate.length === 0) return;

    setTranslatingShotId(shot.shot_id);
    try {
      const translated = await translateBatchLightweight(texts, 'en2th');
      const nextMap: Partial<Record<ShotThaiField, string>> = {};
      fieldsToTranslate.forEach((f, idx) => {
        nextMap[f] = translated[idx] ?? texts[idx];
      });
      setShotThaiDrafts((prev) => ({
        ...prev,
        [shot.shot_id]: { ...(prev[shot.shot_id] || {}), ...nextMap },
      }));
    } catch (e: any) {
      onNotify(e?.message || 'แปลเป็นภาษาไทยไม่สำเร็จ', 'warn');
    } finally {
      setTranslatingShotId(null);
    }
  };

  const resolveShotToEnglish = async (shot: NovelShot): Promise<NovelShot> => {
    const draftsForShot = shotThaiDrafts[shot.shot_id] || {};
    const fields: ShotThaiField[] = ['keyframe_prompt_en', 'motion_prompt_en', 'audio_prompt_en'];
    const pendingFields: ShotThaiField[] = [];
    const sourceTexts: string[] = [];

    for (const f of fields) {
      const thDraft = draftsForShot[f];
      if (thDraft !== undefined) {
        pendingFields.push(f);
        sourceTexts.push(thDraft);
      } else if (containsThai(shot[f])) {
        pendingFields.push(f);
        sourceTexts.push(shot[f]);
      }
    }

    if (pendingFields.length === 0) return shot;

    setTranslatingShotId(shot.shot_id);
    try {
      const translated = await translateBatchLightweight(sourceTexts, 'th2en');
      const updatedShot: NovelShot = { ...shot };
      pendingFields.forEach((f, idx) => {
        updatedShot[f] = translated[idx] ?? sourceTexts[idx];
      });
      setShotDrafts((prev) => ({ ...prev, [shot.shot_id]: updatedShot }));
      setShotThaiDrafts((prev) => {
        if (!prev[shot.shot_id]) return prev;
        const next = { ...prev };
        delete next[shot.shot_id];
        return next;
      });
      return updatedShot;
    } finally {
      setTranslatingShotId(null);
    }
  };

  const handleTranslateShotBackToEn = async (shot: NovelShot) => {
    if (translatingShotId !== null) return;
    try {
      await resolveShotToEnglish(shot);
      onNotify(`แปล Shot #${shot.shot_id} กลับเป็นภาษาอังกฤษพร้อมใช้งานแล้ว`, 'success');
    } catch (e: any) {
      onNotify(e?.message || 'แปลกลับเป็นภาษาอังกฤษไม่สำเร็จ', 'warn');
    }
  };

  const handleSaveShot = async (shot: NovelShot, silent = false): Promise<boolean> => {
    if (!currentProject) return false;
    setSavingShotId(shot.shot_id);
    try {
      const resolvedShot = await resolveShotToEnglish(shot);
      const knownCharIds = new Set(
        (currentProject.bible?.characters || []).map((c) => c.id)
      );
      const taggedIds: string[] = [];
      const tagRegex = /\[(char_[a-zA-Z0-9_-]+)\]/g;
      let tagMatch: RegExpExecArray | null;
      while ((tagMatch = tagRegex.exec(resolvedShot.keyframe_prompt_en || '')) !== null) {
        const cid = tagMatch[1];
        if (knownCharIds.has(cid) && !taggedIds.includes(cid)) {
          taggedIds.push(cid);
        }
      }
      const syncedCharacterIds =
        taggedIds.length > 0 ? taggedIds.slice(0, 8) : resolvedShot.character_ids;
      const res = await fetch('/api/novel/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          shotId: resolvedShot.shot_id,
          updates: {
            title: resolvedShot.title,
            thai_story_beat: resolvedShot.thai_story_beat,
            character_ids: syncedCharacterIds,
            ...(resolvedShot.wardrobe !== undefined ? { wardrobe: resolvedShot.wardrobe } : {}),
            location_id: resolvedShot.location_id,
            shot_type: resolvedShot.shot_type,
            camera_angle: resolvedShot.camera_angle,
            camera_movement: resolvedShot.camera_movement,
            mood: resolvedShot.mood,
            framing_focus: resolvedShot.framing_focus,
            pose_id: resolvedShot.pose_id ?? null,
            pose_ref_mode: resolvedShot.pose_ref_mode ?? null,
            pose_title_th: resolvedShot.pose_title_th ?? null,
            pose_thumb_url: resolvedShot.pose_thumb_url ?? null,
            pose_image_rel: resolvedShot.pose_image_rel ?? null,
            pose_depth_rel: resolvedShot.pose_depth_rel ?? null,
            continuity_mode: resolvedShot.continuity_mode,
            estimated_duration_sec: resolvedShot.estimated_duration_sec,
            lighting_lock_en: resolvedShot.lighting_lock_en,
            keyframe_prompt_en: resolvedShot.keyframe_prompt_en,
            negative_prompt_en: resolvedShot.negative_prompt_en,
            motion_prompt_en: resolvedShot.motion_prompt_en,
            audio_prompt_en: resolvedShot.audio_prompt_en,
            dialogue_or_narration_th: resolvedShot.dialogue_or_narration_th,
          },
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Save shot failed');
      }
      setDirtyShotIds((prev) => {
        if (!prev[shot.shot_id]) return prev;
        const next = { ...prev };
        delete next[shot.shot_id];
        return next;
      });
      await loadProjects(true);
      if (!silent) {
        onNotify(`บันทึก Shot #${resolvedShot.shot_id} แล้ว`, 'success');
      }
      return true;
    } catch (e: any) {
      onNotify(e.message, 'warn');
      return false;
    } finally {
      setSavingShotId(null);
    }
  };

  const handleRePromptShot = async (
    shot: NovelShot,
    alsoRenderImage = false,
    modeOverride?: 'from_scratch' | 'pose_first' | 'patch'
  ) => {
    if (!currentProject) return;
    if (repromptingShotId !== null) return;
    const effectiveMode: 'from_scratch' | 'pose_first' | 'patch' =
      modeOverride || repromptModeByShot[shot.shot_id] || (shot.pose_id ? 'pose_first' : 'from_scratch');
    const syncStoryBeat = syncStoryBeatByShot[shot.shot_id] ?? effectiveMode !== 'patch';
    const instruction = (repromptNotes[shot.shot_id] || '').trim();
    if (effectiveMode === 'from_scratch' && !instruction) {
      onNotify(
        'กรุณาพิมพ์คำอธิบายฉากที่ต้องการก่อน หรือสลับไปโหมด Pose-First / แก้จากภาพเดิมครับ',
        'warn'
      );
      return;
    }
    setRepromptingShotId(shot.shot_id);
    try {
      const res = await fetch('/api/novel/reprompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          shotId: shot.shot_id,
          instruction,
          mode: effectiveMode,
          syncStoryBeat,
          shotDraft: shot,
          llmUrl: connection.llmUrl,
          llmModel: connection.llmModel,
          llmApiKey: connection.llmApiKey,
          directorPersonaId: activePersonaId,
          llmTemperature: activePersona?.temperature,
          cinemaStyleId: activeCinemaStyleId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.shot) {
        throw new Error(data?.error || 'Re-Prompt ไม่สำเร็จ');
      }
      setShotDrafts((prev) => ({
        ...prev,
        [shot.shot_id]: data.shot,
      }));
      setShotThaiDrafts((prev) => {
        if (!prev[shot.shot_id]) return prev;
        const next = { ...prev };
        delete next[shot.shot_id];
        return next;
      });
      setDirtyShotIds((prev) => {
        if (!prev[shot.shot_id]) return prev;
        const next = { ...prev };
        delete next[shot.shot_id];
        return next;
      });
      setExpandedShotIds((prev) => ({ ...prev, [shot.shot_id]: true }));
      setRepromptOpenShotId(null);
      await loadProjects(true);
      onNotify(
        `✨ Re-Prompt [${data.mode || effectiveMode}]${data.used_vision ? ' (👁️ Vision)' : ''} Shot #${shot.shot_id} สำเร็จ: ${
          data.summary_th || 'อัปเดต Prompt แล้ว'
        }`,
        'success'
      );
      if (alsoRenderImage) {
        await startNovelJob('gen-panels', {
          shotId: shot.shot_id,
          useLocationRef,
          twoPassLocationReangle: useLocationRef && twoPassLocationReangle,
          force: true,
        });
      }
    } catch (e: any) {
      onNotify(`Re-Prompt ล้มเหลว: ${e?.message || e}`, 'warn');
    } finally {
      setRepromptingShotId(null);
    }
  };

  const handleAutoPickPose = async (shot: NovelShot, autoDescribe = true) => {
    const personCount = shot.character_ids?.length || 0;
    if (personCount === 0) {
      onNotify('ฉากนี้ยังไม่มีตัวละคร (0 คน) กรุณาเลือกตัวละครก่อนใช้ Auto-Pose', 'warn');
      return;
    }
    setAutoPickingPoseId(shot.shot_id);
    try {
      const res = await fetch('/api/novel/poses/auto-pick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          person_count: personCount,
          exclude_ids: shot.pose_id ? [shot.pose_id] : [],
          intensity: currentProject?.project?.intensity || 'sfw',
          camera_angle: shot.camera_angle || '',
          title: shot.title || '',
          thai_story_beat: shot.thai_story_beat || '',
          keyframe_prompt_en: shot.keyframe_prompt_en || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.pose) {
        onNotify(
          data?.error || 'ไม่พบท่าโพสที่ตรงจำนวนตัวละคร — เปิดหน้าต่างให้เลือกเองครับ',
          'warn'
        );
        setPosePickerShot(shot);
        return;
      }
      const mode: 'image' | 'depth' = data.pose_ref_mode || 'image';
      const updated: NovelShot = {
        ...shot,
        pose_id: data.pose.id,
        pose_ref_mode: mode,
        pose_title_th: data.pose.title_th,
        pose_thumb_url:
          mode === 'depth' && data.pose.has_depth ? data.pose.depth_url : data.pose.thumb_url,
        pose_image_rel: data.pose.image_rel,
        pose_depth_rel: data.pose.depth_rel,
      };
      await handleSaveShot(updated, false);
      setRepromptModeByShot((prev) => ({ ...prev, [shot.shot_id]: 'pose_first' }));
      if (autoDescribe) {
        await handleRePromptShot(updated, false, 'pose_first');
      }
    } catch (e: any) {
      onNotify(e?.message || 'Auto-Pose ไม่สำเร็จ — เปิดหน้าต่างให้เลือกเองครับ', 'warn');
      setPosePickerShot(shot);
    } finally {
      setAutoPickingPoseId(null);
    }
  };

  const handleSendToVideoQueue = async (
    shot: NovelShot,
    profile: VideoQualityProfile = 'turbo_fast'
  ) => {
    if (!currentProject) return;
    const panelFname = `shot_${String(shot.shot_id).padStart(3, '0')}.png`;
    const meta = currentProject.files.panels[panelFname];
    if (!meta) {
      onNotify('กรุณาเจนภาพ Storyboard ช็อตนี้ให้เสร็จก่อนส่งเข้าคิววิดีโอครับ', 'warn');
      return;
    }

    try {
      const resolvedShot = await resolveShotToEnglish(shot);
      const url = mediaUrl(resolvedShot.panel_image_rel || `storyboard/panels/${panelFname}`, meta.mtimeMs);
      const res = await fetch(url);
      if (!res.ok) throw new Error('โหลดภาพ Storyboard ไม่สำเร็จ');
      const blob = await res.blob();
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('FileReader failed'));
        reader.readAsDataURL(blob);
      });

      const aspect = currentProject.project.aspect_ratio;
      const isNatural = profile === 'natural_master';
      const dims =
        aspect === '9:16'
          ? isNatural
            ? { w: 704, h: 1248 }
            : { w: 576, h: 1024 }
          : aspect === '1:1'
          ? isNatural
            ? { w: 896, h: 896 }
            : { w: 768, h: 768 }
          : isNatural
          ? { w: 1248, h: 704 }
          : { w: 1024, h: 576 };

      const dur = resolvedShot.estimated_duration_sec || 5;
      const frames = dur <= 3 ? 73 : dur >= 10 ? 243 : 124;

      const config: PromptConfig = {
        taskMode: currentProject.project.intensity === 'explicit' ? 'nsfw_motion' : 'music_video',
        mode: 'i2v',
        videoQualityProfile: profile,
        videoRefMode: 'i2v_first_frame',
        positivePrompt: `${resolvedShot.motion_prompt_en || resolvedShot.keyframe_prompt_en}. Lighting: ${resolvedShot.lighting_lock_en}`,
        audioPrompt: resolvedShot.audio_prompt_en || 'subtle cinematic ambient sound',
        negativePrompt: resolvedShot.negative_prompt_en || 'blurry, jitter, distorted face',
        aspectRatio: aspect,
        width: dims.w,
        height: dims.h,
        frames,
        steps: isNatural ? 24 : 8,
        cfg: 1.0,
        seed: Math.floor(Math.random() * 9007199254740991),
        randomizeSeed: true,
        turboLoraStrength: isNatural
          ? 0
          : currentProject.project.intensity === 'explicit'
          ? 0.9
          : 1.0,
        uncensoredLoraStrength: currentProject.project.intensity === 'explicit' ? 0.5 : 0,
        inputImageBase64: base64,
        inputImageFilename: `${currentProject.slug}_${panelFname}`,
        originalThaiPrompt: `[${resolvedShot.shot_code}] ${resolvedShot.thai_story_beat}`,
      };

      const item: QueueItem = {
        id: `novel_vid_${Date.now()}_${shot.shot_id}`,
        createdAt: Date.now(),
        config,
        status: 'pending',
      };
      onSendShotToVideoQueue(item);
      onNotify(
        `ส่ง Shot #${shot.shot_id} เข้าคิว MiniMax-H3 I2V (${
          isNatural ? `Natural Master 24 Steps · ${dims.w}×${dims.h}` : `Fast Preview 8 Steps · ${dims.w}×${dims.h}`
        }) ใน Studio หลักแล้ว!`,
        'success'
      );
    } catch (e: any) {
      onNotify(e.message, 'warn');
    }
  };

  const shots: NovelShot[] = currentProject?.storyboard?.shots || [];
  const filteredShots =
    sbChapterFilter === 'all'
      ? shots
      : shots.filter((s) => Number(s.chapter_index) === Number(sbChapterFilter));
  const completedPanelCount = shots.filter((s) => {
    const fname = `shot_${String(s.shot_id).padStart(3, '0')}.png`;
    return Boolean(currentProject?.files.panels[fname]);
  }).length;

  const characters = draftBible?.characters || [];
  const locations = draftBible?.locations || [];

  return (
    <div className="bg-studio-900 border border-studio-800 rounded-2xl p-5 shadow-lg space-y-5">
      {/* Top Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-studio-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center space-x-2">
            <BookOpen className="w-5 h-5 text-fuchsia-400" />
            <span>AI Novel Storyboard Studio (PDF/MD → Character Bible → Storyboard → Video-Ready)</span>
          </h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Phase 0 หั่นนิยาย (0 เครดิต) → Phase 1 AI สร้าง Bible &amp; Storyboard → Phase 2 เจนภาพล็อกหน้าตัวละครหลายมุม → Phase 3 จัดหน้ามังงะ &amp; บอลลูนคำพูด (PNG/PDF)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="bg-studio-950 border border-studio-700 rounded-lg px-3 py-1.5 text-xs text-white max-w-[240px]"
          >
            {projects.length === 0 && <option value="">ยังไม่มีโปรเจกต์นิยาย</option>}
            {projects.map((p) => (
              <option key={p.slug} value={p.slug}>
                📖 {p.project.title} ({p.slug})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setShowUploadModal((v) => {
                if (!v) {
                  setUploadFile(null);
                  setNovelPasteText('');
                  setUploadTitle('');
                  setUploadSlug('');
                }
                return !v;
              });
            }}
            className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>อัปโหลดนิยายใหม่</span>
          </button>

          <button
            type="button"
            onClick={() => loadProjects(false)}
            disabled={loadingProjects}
            className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-xs flex items-center space-x-1"
            title="รีเฟรชโปรเจกต์"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
          </button>

          {currentProject && (
            <button
              type="button"
              onClick={handleDeleteProject}
              className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-rose-900/70 text-gray-400 hover:text-rose-200 text-xs"
              title="ลบโปรเจกต์นี้"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Connection & LLM Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-studio-950/70 border border-studio-800 rounded-xl px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`px-2.5 py-1 rounded-lg border font-medium ${
              connection.isLlmConnected
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            🧠 AI / LLM: {connection.isLlmConnected ? 'Online' : 'Offline (เช็ก Settings)'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-lg border font-medium ${
              connection.isConnected
                ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                : localHubOnline
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-studio-900 border-studio-700 text-gray-400'
            }`}
          >
            🎨 ComfyUI GPU:{' '}
            {connection.isConnected
              ? connection.gpuStats?.name || 'Online'
              : localHubOnline
              ? 'Local PC Ready (Qwen2.1 / FLUX)'
              : 'Offline'}
          </span>
          <button
            type="button"
            onClick={() => {
              onRefreshConnection();
              loadLocalModels();
            }}
            className="text-[11px] text-cyan-400 hover:text-cyan-300 underline"
          >
            เช็กการเชื่อมต่อใหม่
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center space-x-1 bg-studio-900 p-1 rounded-lg border border-studio-800 text-[11px]">
            <button
              type="button"
              onClick={() => onSwitchLlmMode('colab_local')}
              className={`px-2 py-1 rounded font-semibold transition ${
                connection.llmProviderMode === 'colab_local'
                  ? 'bg-fuchsia-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              🖥️ {connection.llmProviderMode === 'colab_local' && connection.isLlmConnected ? `Colab: ${formatColabModelLabel(connection.llmModel)}` : 'Colab LLM'}
            </button>
            <button
              type="button"
              onClick={() => onSwitchLlmMode('ollama_local')}
              className={`px-2 py-1 rounded font-semibold transition ${
                connection.llmProviderMode === 'ollama_local'
                  ? 'bg-emerald-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              🦙 Gemma 4 Local
            </button>
            <button
              type="button"
              onClick={() => onSwitchLlmMode('openrouter')}
              className={`px-2 py-1 rounded font-semibold transition ${
                connection.llmProviderMode === 'openrouter'
                  ? 'bg-cyan-600 text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              ⚡ OpenRouter API
            </button>
          </div>
          {connection.llmProviderMode === 'ollama_local' && (
            <select
              value={connection.llmModel || DEFAULT_OLLAMA_MODEL}
              onChange={(e) => onChangeLlmModel(e.target.value)}
              title={connection.llmModel || DEFAULT_OLLAMA_MODEL}
              className="bg-studio-900 border border-emerald-700/60 rounded-lg px-2 py-1 text-[11px] text-emerald-100 font-medium max-w-[210px]"
            >
              {(connection.ollamaModels && connection.ollamaModels.length > 0
                ? connection.ollamaModels
                : [connection.llmModel || DEFAULT_OLLAMA_MODEL]
              ).map((m) => (
                <option key={m} value={m} title={m}>
                  {formatOllamaModelLabel(m)}
                </option>
              ))}
            </select>
          )}
          {connection.llmProviderMode === 'openrouter' && (
            <select
              value={
                OPENROUTER_PRESET_MODELS.some((m) => m.id === connection.llmModel)
                  ? connection.llmModel
                  : OPENROUTER_PRESET_MODELS[0].id
              }
              onChange={(e) => onChangeLlmModel(e.target.value)}
              className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-cyan-100 max-w-[210px]"
            >
              {OPENROUTER_PRESET_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* New Novel Upload Drawer/Form */}
      {(showUploadModal || projects.length === 0) && (
        <form
          onSubmit={handleUploadNovel}
          className="bg-studio-950 border border-fuchsia-500/40 rounded-xl p-4 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-fuchsia-300 flex items-center space-x-2">
              <Upload className="w-4 h-4" />
              <span>Phase 0: นำเข้านิยายใหม่ (.pdf / .md / .txt หรือวางข้อความ)</span>
            </h3>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-studio-700 hover:border-fuchsia-500 rounded-xl p-4 cursor-pointer bg-studio-900/50 transition">
                <FileText className="w-6 h-6 text-fuchsia-400 mb-1.5" />
                <span className="text-xs font-semibold text-white">
                  {uploadFile ? `เลือกไฟล์แล้ว: ${uploadFile.name}` : 'คลิกเพื่อเลือกไฟล์ .pdf, .md หรือ .txt'}
                </span>
                <span className="text-[11px] text-gray-400 mt-0.5">รองรับนิยายภาษาไทย/อังกฤษ สูงสุด 50 MB</span>
                <input
                  type="file"
                  accept=".pdf,.md,.markdown,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setUploadFile(f);
                    if (f) {
                      setUploadTitle(f.name.replace(/\.[^.]+$/, ''));
                      setUploadSlug('');
                    }
                  }}
                  className="hidden"
                />
              </label>

              <div>
                <label className="block text-[11px] text-gray-400 mb-1">หรือวางเนื้อหานิยายโดยตรง (Markdown/Text)</label>
                <textarea
                  rows={4}
                  value={novelPasteText}
                  onChange={(e) => setNovelPasteText(e.target.value)}
                  placeholder="# บทที่ 1: คืนฝนพรำ&#10;พิมพ์หรือวางเนื้อหานิยายที่นี่..."
                  className="w-full rounded-lg bg-studio-900 border border-studio-700 p-2.5 text-xs text-gray-100 focus:outline-none focus:border-fuchsia-500"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">ชื่อเรื่องนิยาย</label>
                  <input
                    type="text"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="เช่น เงาจันทร์กลางสายฝน"
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">Project Slug (ภาษาอังกฤษ)</label>
                  <input
                    type="text"
                    value={uploadSlug}
                    onChange={(e) => setUploadSlug(e.target.value)}
                    placeholder="เว้นว่างเพื่อสร้างอัตโนมัติ"
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">สไตล์ภาพหลัก</label>
                  <select
                    value={uploadStyle}
                    onChange={(e) => setUploadStyle(e.target.value as NovelVisualStyle)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="realistic">🎬 สมจริง (Realistic Cinema)</option>
                    <option value="manga">📖 มังงะ / เว็บตูน (Manga)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">Engine เจนภาพ</label>
                  <select
                    value={uploadEngine}
                    onChange={(e) => setUploadEngine(e.target.value as NovelImageEngine)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="auto">⚡ Auto (สมจริง→MiniMax / มังงะ→Qwen2.1)</option>
                    <option value="minimax_h3">💎 MiniMax-H3-Image (Colab)</option>
                    <option value="qwen21">🎨 Qwen-Image 2.1 (Colab)</option>
                    <option value="local_flux">💻 Local PC (เลือกโมเดลได้)</option>
                  </select>
                </div>
              </div>

              {(uploadEngine === 'local_flux' || uploadEngine === 'auto') && (
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">
                    โมเดล Local PC {localHubOnline ? '🟢' : '(Offline Fallback)'}
                  </label>
                  <select
                    value={uploadLocalModel}
                    onChange={(e) => {
                      uploadLocalModelTouchedRef.current = true;
                      setUploadLocalModel(e.target.value);
                    }}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    {(localModels.length > 0 ? localModels : FALLBACK_LOCAL_MODELS).map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.supports_multi_ref ? '✨ ' : ''}
                        {m.display_name}
                        {m.supports_multi_ref ? ' [Multi-Ref]' : ' [Text-Only]'}
                      </option>
                    ))}
                  </select>
                  {isMiniMaxH3LocalModel(uploadLocalModel) && (
                    <p className="mt-1 text-[10px] text-emerald-300/90">
                      ⚡ Tela Engine · 2K · 6 Steps / CFG 1.0 / Euler · Native Ref (&lt;Picture N&gt;)
                    </p>
                  )}
                  {isFluxNativeRefLocalModel(uploadLocalModel) && (
                    <p className="mt-1 text-[10px] text-sky-300/90">
                      ✨ Native Reference (method: none · ไม่ใช้ Plugin)
                    </p>
                  )}
                </div>
              )}

              {uploadStyle === 'manga' && (
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">ลายเส้นมังงะ</label>
                  <select
                    value={uploadMangaSub}
                    onChange={(e) => setUploadMangaSub(e.target.value as MangaSubStyle)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    {MANGA_SUB_STYLES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">สัดส่วนภาพ (เผื่อทำวิดีโอ)</label>
                  <select
                    value={uploadAspect}
                    onChange={(e) => setUploadAspect(e.target.value as NovelAspectRatio)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="16:9">16:9 แนวนอน (YouTube / Cinema)</option>
                    <option value="9:16">9:16 แนวตั้ง (TikTok / Webtoon)</option>
                    <option value="1:1">1:1 จัตุรัส</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">ระดับเนื้อหา</label>
                  <select
                    value={uploadIntensity}
                    onChange={(e) => setUploadIntensity(e.target.value as PromptIntensity)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="sfw">SFW ปกติ</option>
                    <option value="sensual">Sensual โรแมนติก</option>
                    <option value="explicit">Explicit 18+ Uncensored</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={isUploading}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center space-x-2"
              >
                {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>{isUploading ? 'กำลังดึงข้อความและแบ่งบท...' : 'อัปโหลด & แบ่งบทนิยาย (Phase 0)'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Active Project Workspace */}
      {currentProject && (
        <>
          {/* Style & Engine Control Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-studio-950/60 border border-studio-800 rounded-xl p-3 text-xs">
            <div>
              <label className="block text-[10px] text-gray-400 mb-1">สไตล์ภาพ (สลับได้ตลอด)</label>
              <select
                value={currentProject.project.visual_style}
                onChange={(e) => handlePatchProject({ visual_style: e.target.value as NovelVisualStyle })}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="realistic">🎬 สมจริง (Realistic)</option>
                <option value="manga">📖 มังงะ (Manga)</option>
              </select>
            </div>

            {currentProject.project.visual_style === 'manga' && (
              <div>
                <label className="block text-[10px] text-gray-400 mb-1">ลายเส้นมังงะ</label>
                <select
                  value={currentProject.project.manga_sub_style}
                  onChange={(e) => handlePatchProject({ manga_sub_style: e.target.value as MangaSubStyle })}
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  {MANGA_SUB_STYLES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[10px] text-gray-400 mb-1">Engine เจนภาพ</label>
              <select
                value={currentProject.project.image_engine}
                onChange={(e) => handlePatchProject({ image_engine: e.target.value as NovelImageEngine })}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="auto">⚡ Auto</option>
                <option value="minimax_h3">💎 MiniMax-H3</option>
                <option value="qwen21">🎨 Qwen-Image 2.1</option>
                <option value="local_flux">💻 Local PC (เลือกโมเดลได้)</option>
              </select>
            </div>

            {(currentProject.project.image_engine === 'local_flux' ||
              currentProject.project.image_engine === 'auto') && (() => {
              const modelOptions = localModels.length > 0 ? localModels : FALLBACK_LOCAL_MODELS;
              const activeLocalModel = currentProject.project.local_model || defaultLocalModel;
              const hasActiveOption = modelOptions.some((m) => m.name === activeLocalModel);
              return (
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">
                    โมเดล Local PC {localHubOnline ? '🟢' : '(Offline)'}
                  </label>
                  <select
                    value={activeLocalModel}
                    onChange={(e) => handlePatchProject({ local_model: e.target.value })}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  >
                    {!hasActiveOption && activeLocalModel && (
                      <option value={activeLocalModel}>{activeLocalModel}</option>
                    )}
                    {modelOptions.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.supports_multi_ref ? '✨ ' : ''}
                        {m.display_name}
                        {m.supports_multi_ref ? ' [Multi-Ref]' : ' [Text-Only]'}
                      </option>
                    ))}
                  </select>
                  {isMiniMaxH3LocalModel(activeLocalModel) && (
                    <p className="mt-1 text-[10px] text-emerald-300/90">
                      ⚡ Tela Engine · 2K · 6 Steps / CFG 1.0 / Euler · Native Ref (&lt;Picture N&gt;)
                    </p>
                  )}
                  {isFluxNativeRefLocalModel(activeLocalModel) && (
                    <p className="mt-1 text-[10px] text-sky-300/90">
                      ✨ Native Reference (method: none · ไม่ใช้ Plugin)
                    </p>
                  )}
                </div>
              );
            })()}

            <div>
              <label className="block text-[10px] text-gray-400 mb-1">สัดส่วนภาพ</label>
              <select
                value={currentProject.project.aspect_ratio}
                onChange={(e) => handlePatchProject({ aspect_ratio: e.target.value as NovelAspectRatio })}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                {currentProject.project.image_engine === 'local_flux' &&
                isMiniMaxH3LocalModel(currentProject.project.local_model || defaultLocalModel) ? (
                  <>
                    <option value="16:9">16:9 (2560×1440 · 2K)</option>
                    <option value="9:16">9:16 (1440×2560 · 2K)</option>
                    <option value="1:1">1:1 (1920×1920 · 2K)</option>
                  </>
                ) : (
                  <>
                    <option value="16:9">16:9 (1536×864)</option>
                    <option value="9:16">9:16 (864×1536)</option>
                    <option value="1:1">1:1 (1280×1280)</option>
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-gray-400 mb-1">ระดับเนื้อหา</label>
              <select
                value={currentProject.project.intensity}
                onChange={(e) => handlePatchProject({ intensity: e.target.value as PromptIntensity })}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="sfw">SFW ปกติ</option>
                <option value="sensual">Sensual</option>
                <option value="explicit">Explicit 18+</option>
              </select>
            </div>

            <div className="flex flex-col justify-end">
              <div className="text-[10px] text-gray-400">สรุปความคืบหน้า</div>
              <div className="text-[11px] font-semibold text-emerald-300 truncate">
                {currentProject.parsedSummary?.total_chapters || 0} บท • {characters.length} ตัวละคร •{' '}
                {completedPanelCount}/{shots.length} ภาพ
              </div>
            </div>
          </div>

          {/* Qwen4 Director Persona Selector & Editable Preset Manager */}
          <div className="bg-studio-950/80 border border-fuchsia-500/30 rounded-xl p-3 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <span className="text-[11px] font-bold text-fuchsia-300 flex items-center space-x-1.5 shrink-0">
                  <Sliders className="w-3.5 h-3.5" />
                  <span>คาแร็กเตอร์ AI:</span>
                </span>
                <select
                  value={activePersonaId}
                  onChange={(e) => handlePatchProject({ director_persona_id: e.target.value })}
                  className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white max-w-[300px]"
                >
                  {personas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Temp {p.temperature.toFixed(2)})
                    </option>
                  ))}
                </select>
                {activePersona && (
                  <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-500/30 text-[10px] text-fuchsia-200 shrink-0">
                    Temp {activePersona.temperature.toFixed(2)} • {activePersona.genre_tag}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowPersonaEditor((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-fuchsia-200 text-[11px] font-semibold flex items-center space-x-1 transition"
              >
                <span>{showPersonaEditor ? 'ซ่อนตัวแก้ไขคาแร็กเตอร์' : 'แก้ไข / สร้าง Preset ใหม่'}</span>
                {showPersonaEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {activePersona && !showPersonaEditor && activePersona.description_th && (
              <p className="text-[11px] text-gray-400 leading-relaxed">
                {activePersona.description_th}
              </p>
            )}

            {showPersonaEditor && personaDraft && (
              <div className="border-t border-studio-800 pt-3 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] text-gray-400 mb-1">ชื่อ Preset คาแร็กเตอร์</label>
                    <input
                      type="text"
                      value={personaDraft.name}
                      onChange={(e) => setPersonaDraft({ ...personaDraft, name: e.target.value })}
                      className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-gray-400 mb-1">แนวนิยาย / ป้ายกำกับ</label>
                    <input
                      type="text"
                      value={personaDraft.genre_tag}
                      onChange={(e) => setPersonaDraft({ ...personaDraft, genre_tag: e.target.value })}
                      placeholder="เช่น จีนกำลังภายใน / โรแมนติก / สืบสวน"
                      className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-gray-400 mb-1">
                      Temperature: <strong className="text-fuchsia-300">{personaDraft.temperature.toFixed(2)}</strong>{' '}
                      <span className="text-gray-500">
                        ({personaDraft.temperature <= 0.3
                          ? 'ตรงต้นฉบับสูง'
                          : personaDraft.temperature <= 0.55
                          ? 'สมดุล'
                          : 'สร้างสรรค์สูง'})
                      </span>
                    </label>
                    <input
                      type="range"
                      min={0.05}
                      max={0.95}
                      step={0.05}
                      value={personaDraft.temperature}
                      onChange={(e) =>
                        setPersonaDraft({ ...personaDraft, temperature: Number(e.target.value) })
                      }
                      className="w-full accent-fuchsia-500 mt-1"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">คำอธิบายสั้นๆ (ช่วยจำสำหรับคุณ)</label>
                  <input
                    type="text"
                    value={personaDraft.description_th}
                    onChange={(e) => setPersonaDraft({ ...personaDraft, description_th: e.target.value })}
                    placeholder="อธิบายสั้นๆ ว่า Preset นี้ใช้กับนิยายแนวไหน..."
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-gray-200"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">
                    คำสั่งคาแร็กเตอร์และกฎเหล็กของ AI (System Persona Prompt — ส่งให้ AI ทุกครั้งที่วิเคราะห์นิยาย &amp; แตก Storyboard)
                  </label>
                  <textarea
                    rows={6}
                    value={personaDraft.system_persona}
                    onChange={(e) => setPersonaDraft({ ...personaDraft, system_persona: e.target.value })}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg p-2.5 text-xs font-mono text-gray-100 focus:outline-none focus:border-fuchsia-500"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSavePersona(false)}
                      disabled={savingPersona}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5"
                    >
                      {savingPersona ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      <span>บันทึกทับ Preset นี้</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSavePersona(true)}
                      disabled={savingPersona}
                      className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5"
                    >
                      <CopyPlus className="w-3.5 h-3.5" />
                      <span>บันทึกเป็น Preset ใหม่</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {personaDraft.is_builtin ? (
                      <button
                        type="button"
                        onClick={handleResetPersona}
                        disabled={savingPersona}
                        className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-[11px] flex items-center space-x-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>รีเซ็ตค่าเริ่มต้น</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleDeletePersona}
                        disabled={savingPersona}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[11px] flex items-center space-x-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>ลบ Preset นี้</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Single Emotion-Driven Cinematography Style Bar & Prompt Editor */}
          <div className="bg-studio-950/80 border border-amber-500/30 rounded-xl p-3 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <span className="text-[11px] font-bold text-amber-300 flex items-center space-x-1.5 shrink-0">
                  <Film className="w-3.5 h-3.5" />
                  <span>สไตล์การกำกับภาพยนตร์:</span>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-studio-900 border border-amber-500/35 text-xs text-white font-semibold">
                  {activeCinemaStyle?.name || '🎥 กำกับภาพยนตร์ตามอารมณ์เรื่อง'}
                </span>
                <span className="text-[11px] text-amber-200/80">
                  ({activeCinemaStyle?.director_ref || 'Emotion-Driven Cinema Direction'})
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowCinemaStyleEditor((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-amber-200 text-[11px] font-semibold flex items-center space-x-1 transition"
              >
                <span>{showCinemaStyleEditor ? 'ซ่อนตัวแก้ไข' : 'แก้ไขคำสั่งกำกับภาพ'}</span>
                {showCinemaStyleEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {activeCinemaStyle && !showCinemaStyleEditor && activeCinemaStyle.description_th && (
              <p className="text-[11px] text-gray-400 leading-relaxed">
                {activeCinemaStyle.description_th}
              </p>
            )}

            {showCinemaStyleEditor && cinemaStyleDraft && (
              <div className="border-t border-studio-800 pt-3 space-y-3">
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">คำอธิบายสไตล์ภาพ (ภาษาไทย)</label>
                  <input
                    type="text"
                    value={cinemaStyleDraft.description_th}
                    onChange={(e) =>
                      setCinemaStyleDraft({ ...cinemaStyleDraft, description_th: e.target.value })
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-gray-200"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">
                    คำสั่งไวยากรณ์ภาพยนตร์ (Shot Grammar Prompt — ส่งให้ AI ตอนแตก Storyboard &amp; Re-Prompt)
                  </label>
                  <textarea
                    rows={9}
                    value={cinemaStyleDraft.shot_grammar_prompt}
                    onChange={(e) =>
                      setCinemaStyleDraft({
                        ...cinemaStyleDraft,
                        shot_grammar_prompt: e.target.value,
                      })
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg p-2.5 text-xs font-mono text-gray-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleSaveCinemaStyle}
                    disabled={savingCinemaStyle}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5"
                  >
                    {savingCinemaStyle ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึกคำสั่งกำกับภาพ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResetCinemaStyle}
                    disabled={savingCinemaStyle}
                    className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-[11px] flex items-center space-x-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>รีเซ็ตค่าเริ่มต้น</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 4-Phase Stepper Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              {
                id: 0 as const,
                title: 'Phase 0: อัปโหลด & แบ่งบทนิยาย',
                sub: currentProject.parsedSummary
                  ? `${currentProject.parsedSummary.total_chapters} บท • ${currentProject.parsedSummary.total_chunks} Chunks`
                  : 'ยังไม่ได้ Parse',
                done: Boolean(currentProject.parsedSummary),
              },
              {
                id: 1 as const,
                title: 'Phase 1: Character & Location Bible',
                sub: draftBible
                  ? `${characters.length} ตัวละคร • ${Object.keys(currentProject.files.refs).length} รูป Ref`
                  : 'รอ AI วิเคราะห์',
                done: Boolean(draftBible && characters.length > 0),
              },
              {
                id: 2 as const,
                title: 'Phase 2: Storyboard Images (Video-Ready)',
                sub: shots.length > 0 ? `เจนภาพแล้ว ${completedPanelCount}/${shots.length} ช็อต` : 'รอแตก Storyboard',
                done: completedPanelCount > 0,
              },
              {
                id: 3 as const,
                title: 'Phase 3: Manga Page Composer',
                sub: currentProject.comicPages?.pages?.length
                  ? `${currentProject.comicPages.pages.length} หน้า • บอลลูน / Pop-out / PDF`
                  : 'จัดหน้ามังงะ • ใส่บอลลูนไทย • Export',
                done: Boolean(currentProject.comicPages?.pages?.length),
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPhase(tab.id)}
                className={`text-left p-3 rounded-xl border transition flex items-center justify-between ${
                  phase === tab.id
                    ? 'bg-indigo-600/20 border-indigo-400 text-white shadow'
                    : 'bg-studio-950/60 border-studio-800 text-gray-400 hover:text-gray-200'
                }`}
              >
                <div>
                  <div className="text-xs font-bold flex items-center space-x-1.5">
                    {tab.done && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    <span>{tab.title}</span>
                  </div>
                  <div className="text-[11px] text-gray-400 mt-0.5">{tab.sub}</div>
                </div>
                <ChevronRight className="w-4 h-4 opacity-50" />
              </button>
            ))}
          </div>

          {/* PHASE 0: Parsed Chapters & Trigger Qwen4 Analyze */}
          {phase === 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-studio-950 border border-studio-800 rounded-xl p-4">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    📄 ไฟล์ต้นฉบับ: {currentProject.parsedSummary?.source_filename || currentProject.project.source_filename}
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    ความยาวรวม {(currentProject.parsedSummary?.total_chars || 0).toLocaleString()} ตัวอักษร •{' '}
                    {currentProject.parsedSummary?.total_chapters || 0} บท •{' '}
                    {currentProject.parsedSummary?.total_chunks || 0} Chunks (แบ่งพอดี Context AI)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center space-x-1.5 text-xs text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceAnalyze}
                      onChange={(e) => setForceAnalyze(e.target.checked)}
                      className="accent-fuchsia-500"
                    />
                    <span>วิเคราะห์ใหม่ทั้งหมด (Force)</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => startNovelJob('analyze', { force: forceAnalyze })}
                    disabled={activeJob?.status === 'running'}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>🧠 ให้ AI วิเคราะห์นิยาย &amp; สร้าง Character Bible</span>
                  </button>
                </div>
              </div>

              {currentProject.parsedSummary?.chapters && currentProject.parsedSummary.chapters.length > 0 && (
                <div className="bg-studio-950 border border-studio-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-studio-900 text-gray-400 border-b border-studio-800">
                      <tr>
                        <th className="px-4 py-2.5">บทที่</th>
                        <th className="px-4 py-2.5">ชื่อบท</th>
                        <th className="px-4 py-2.5 text-right">ตัวอักษร</th>
                        <th className="px-4 py-2.5 text-right">Chunks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-studio-800/70">
                      {currentProject.parsedSummary.chapters.map((ch) => (
                        <tr key={ch.chapter_index} className="hover:bg-studio-900/40">
                          <td className="px-4 py-2 font-bold text-indigo-300">#{ch.chapter_index}</td>
                          <td className="px-4 py-2 text-gray-100">{ch.title}</td>
                          <td className="px-4 py-2 text-right text-gray-400">
                            {ch.char_count.toLocaleString()}
                          </td>
                          <td className="px-4 py-2 text-right text-emerald-300">{ch.chunk_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* PHASE 1: Character & Location Bible */}
          {phase === 1 && (
            <div className="space-y-4">
              {!draftBible ? (
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-8 text-center space-y-3">
                  <Users className="w-8 h-8 text-fuchsia-400 mx-auto" />
                  <p className="text-sm font-semibold text-white">ยังไม่มี Character Bible</p>
                  <p className="text-xs text-gray-400">กดปุ่มด้านล่างเพื่อให้ AI อ่านนิยายและสร้าง Character &amp; Location Bible</p>
                  <button
                    type="button"
                    onClick={() => startNovelJob('analyze')}
                    disabled={activeJob?.status === 'running'}
                    className="px-4 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold inline-flex items-center space-x-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>เริ่มให้ AI วิเคราะห์นิยาย</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Story Bible Meta */}
                  <div className="bg-studio-950 border border-studio-800 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-amber-300">📚 ข้อมูลเรื่อง &amp; สไตล์ภาพรวม</h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center space-x-1.5 text-[11px] text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeLocationsOnGen}
                            onChange={(e) => setIncludeLocationsOnGen(e.target.checked)}
                            className="accent-indigo-500"
                          />
                          <span>เจนรูปสถานที่ด้วย</span>
                        </label>
                        <label
                          className="flex items-center space-x-1.5 text-[11px] text-gray-300 cursor-pointer"
                          title="เจนไฟล์หัวเดี่ยวแยกมุมข้าง 90° (__head_side.png) และมุมหลัง (__head_back.png) เพื่อล็อกโครงหน้า/ทรงผมทุกมุมกล้อง"
                        >
                          <input
                            type="checkbox"
                            checked={includeAngleHeadsOnGen}
                            onChange={(e) => setIncludeAngleHeadsOnGen(e.target.checked)}
                            className="accent-indigo-500"
                          />
                          <span>เจนหัวมุมข้าง+หลังด้วย</span>
                        </label>
                        <button
                          type="button"
                          onClick={handleSaveBible}
                          disabled={savingBible}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5"
                        >
                          {savingBible ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          <span>บันทึก Bible</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            saveBibleAndGenRefs({
                              includeLocations: includeLocationsOnGen,
                              includeAngleHeads: includeAngleHeadsOnGen,
                            })
                          }
                          disabled={activeJob?.status === 'running'}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center space-x-1.5"
                          title="เจนหน้า Master และรูปตัวแบบครบทุกชุดของทุกตัวละคร (จะข้ามช่องที่อัปโหลดหรือล็อกไว้เสมอ)"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>เจนรูปตัวละคร + ทุกชุด</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => saveBibleAndGenRefs({ outfitsOnly: true })}
                          disabled={activeJob?.status === 'running'}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold flex items-center space-x-1"
                          title="เจนเฉพาะรูป Ref ชุดที่ยังขาดจาก Bible และ Storyboard โดยไม่แตะรูปหน้า Master"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>เจนเฉพาะชุดที่ขาด</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPhase(2)}
                          className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold flex items-center space-x-1"
                        >
                          <span>ไปขั้น Storyboard</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">ชื่อเรื่อง</label>
                        <input
                          type="text"
                          value={draftBible.title}
                          onChange={(e) => setDraftBible({ ...draftBible, title: e.target.value })}
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">แนวเรื่อง (Genre)</label>
                        <input
                          type="text"
                          value={draftBible.genre}
                          onChange={(e) => setDraftBible({ ...draftBible, genre: e.target.value })}
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">โทนสีหลัก (Color Palette)</label>
                        <input
                          type="text"
                          value={draftBible.global_color_palette}
                          onChange={(e) =>
                            setDraftBible({ ...draftBible, global_color_palette: e.target.value })
                          }
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-white"
                        />
                      </div>
                    </div>

                    <div className="text-xs">
                      <label className="block text-[10px] text-sky-300 font-semibold mb-1">
                        👕 แนวทางชุดทั้งเรื่อง (ไทย/EN — ยึดสถานที่/กิจกรรม/อาชีพเป็นหลัก ไม่ให้ LLM เดาชุดจากนิสัย)
                      </label>
                      <input
                        type="text"
                        value={draftBible.outfit_guidance_th || ''}
                        onChange={(e) =>
                          setDraftBible({ ...draftBible, outfit_guidance_th: e.target.value })
                        }
                        placeholder="เช่น เรื่องนี้เดินป่า/แคมป์ปิ้งทั้งหมด ให้ทุกคนใส่ชุดเดินป่า เสื้อระบายอากาศ กางเกงคาร์โก้/ขาสั้นเดินป่า รองเท้าเดินป่า"
                        className="w-full bg-studio-900 border border-sky-700/60 focus:border-sky-400 rounded-lg px-2.5 py-1.5 text-white placeholder:text-gray-500 outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">เรื่องย่อ (Logline TH)</label>
                        <textarea
                          rows={2}
                          value={draftBible.logline_th}
                          onChange={(e) => setDraftBible({ ...draftBible, logline_th: e.target.value })}
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg p-2 text-gray-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">Visual Style Directive (EN)</label>
                        <textarea
                          rows={2}
                          value={draftBible.visual_style_prompt}
                          onChange={(e) =>
                            setDraftBible({ ...draftBible, visual_style_prompt: e.target.value })
                          }
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg p-2 text-gray-100"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Characters Grid */}
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                      <Users className="w-4 h-4 text-fuchsia-400" />
                      <span>Character Bible ({characters.length} ตัวละคร)</span>
                    </h3>
                    <button
                      type="button"
                      onClick={handleAddCharacter}
                      className="px-2.5 py-1 rounded-lg bg-studio-800 hover:bg-studio-700 text-xs text-white flex items-center space-x-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มตัวละคร</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {characters.map((char, idx) => {
                      const refFname = `${char.id}.png`;
                      const refFileMeta = currentProject.files.refs[refFname];
                      const refImgSrc = refFileMeta
                        ? mediaUrl(char.ref_image_rel || `bible/refs/${refFname}`, refFileMeta.mtimeMs)
                        : '';
                      const headRefFname = `${char.id}__head_bust.png`;
                      const headRefMeta = currentProject.files.refs[headRefFname];
                      const headRefImgSrc = headRefMeta
                        ? mediaUrl(`bible/refs/${headRefFname}`, headRefMeta.mtimeMs)
                        : '';
                      const headSideFname = `${char.id}__head_side.png`;
                      const headSideMeta = currentProject.files.refs[headSideFname];
                      const headSideImgSrc = headSideMeta
                        ? mediaUrl(`bible/refs/${headSideFname}`, headSideMeta.mtimeMs)
                        : '';
                      const headBackFname = `${char.id}__head_back.png`;
                      const headBackMeta = currentProject.files.refs[headBackFname];
                      const headBackImgSrc = headBackMeta
                        ? mediaUrl(`bible/refs/${headBackFname}`, headBackMeta.mtimeMs)
                        : '';

                      // Collect character's outfits from both storyboard.scene_outfits and char.wardrobes
                      const charOutfits: Array<{
                        outfit_id: string;
                        label_th: string;
                        outfit_prompt_en: string;
                      }> = [];
                      const seenCharOids = new Set<string>();
                      for (const so of currentProject.storyboard?.scene_outfits || []) {
                        if (so.char_id === char.id && so.outfit_id && !seenCharOids.has(so.outfit_id)) {
                          seenCharOids.add(so.outfit_id);
                          charOutfits.push({
                            outfit_id: so.outfit_id,
                            label_th: so.label_th || so.outfit_id,
                            outfit_prompt_en: so.outfit_prompt_en || '',
                          });
                        }
                      }
                      for (const wv of char.wardrobes || []) {
                        if (wv.id && wv.id.toLowerCase() !== 'default' && !seenCharOids.has(wv.id)) {
                          seenCharOids.add(wv.id);
                          charOutfits.push({
                            outfit_id: wv.id,
                            label_th: wv.label_th || wv.id,
                            outfit_prompt_en: wv.outfit_en || '',
                          });
                        }
                      }

                      const uploadedSlotSet = new Set(
                        (char.uploaded_slots || []).map((s) => String(s).toLowerCase())
                      );
                      const renderSlotBox = (opts: {
                        slot: 'head_bust' | 'head_side' | 'head_back' | 'full_body';
                        label: string;
                        badgeClass: string;
                        src: string;
                        emptyText: string;
                        objectClass: string;
                      }) => {
                        const isUploadedLocked = Boolean(opts.src) && uploadedSlotSet.has(opts.slot);
                        return (
                        <div
                          className={`w-[74px] h-[98px] rounded-lg bg-studio-900 border overflow-hidden shrink-0 flex items-center justify-center relative group ${
                            isUploadedLocked ? 'border-emerald-400/80 ring-1 ring-emerald-400/40' : 'border-studio-700'
                          }`}
                        >
                          {opts.src ? (
                            <img
                              src={opts.src}
                              alt={`${char.name} ${opts.label}`}
                              className={`w-full h-full ${opts.objectClass} cursor-pointer`}
                              onClick={() => setLightboxUrl({ url: opts.src, title: `${char.name} (${opts.label})` })}
                            />
                          ) : (
                            <span className="text-[9px] text-gray-500 text-center px-1 leading-tight whitespace-pre-line">
                              {opts.emptyText}
                            </span>
                          )}
                          {isUploadedLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleSlotLock(
                                  char.id,
                                  opts.slot,
                                  false,
                                  `${char.name} — ${opts.label}`
                                )
                              }
                              title="ล็อกไว้เป็นรูปตั้งต้น — ระบบจะไม่เจนทับ (คลิกเพื่อปลดล็อก)"
                              className="absolute top-1 left-1 px-1 py-0.5 rounded bg-emerald-600/95 hover:bg-emerald-500 text-white text-[8px] font-bold leading-none flex items-center gap-0.5 cursor-pointer border border-emerald-300/40 transition"
                            >
                              <Lock className="w-2 h-2" />
                              <span>ล็อก</span>
                            </button>
                          )}
                          {opts.src && !isUploadedLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleSlotLock(
                                  char.id,
                                  opts.slot,
                                  true,
                                  `${char.name} — ${opts.label}`
                                )
                              }
                              title={`ล็อกรูปช่อง ${opts.label} เป็นรูปตั้งต้นไม่ให้โดนเจนทับ`}
                              className="absolute top-7 left-1 w-5 h-5 rounded bg-black/75 hover:bg-emerald-600 text-gray-300 hover:text-white flex items-center justify-center cursor-pointer border border-white/15 transition"
                            >
                              <Lock className="w-2.5 h-2.5" />
                            </button>
                          )}
                          {opts.src && (
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteEntityRef(
                                  'character',
                                  char.id,
                                  opts.slot,
                                  isUploadedLocked,
                                  `${char.name} — ${opts.label}`
                                )
                              }
                              title={`ลบรูปช่อง ${opts.label} เพื่อเจนทับใหม่เฉพาะมุมนี้`}
                              className={`absolute ${
                                isUploadedLocked ? 'top-7 right-1' : 'top-1 left-1'
                              } w-5 h-5 rounded bg-black/75 hover:bg-rose-600 text-rose-300 hover:text-white flex items-center justify-center cursor-pointer border border-rose-500/40 transition`}
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                          <label
                            title={`อัปโหลดรูปใส่ช่อง ${opts.label} (เมื่ออัปโหลดแล้วระบบจะไม่เจนทับ)`}
                            className="absolute top-1 right-1 w-5 h-5 rounded bg-black/75 hover:bg-indigo-600 text-gray-200 hover:text-white flex items-center justify-center cursor-pointer border border-white/15 transition"
                          >
                            <Upload className="w-2.5 h-2.5" />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) handleUploadEntityRef('character', char.id, f, opts.slot);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <span
                            className={`absolute bottom-0.5 left-0.5 right-0.5 text-[8.5px] font-semibold text-center bg-black/75 rounded px-0.5 py-0.5 pointer-events-none truncate ${opts.badgeClass}`}
                          >
                            {opts.label}
                          </span>
                        </div>
                        );
                      };

                      const updateChar = (patch: Partial<NovelCharacter>) => {
                        isBibleDirtyRef.current = true;
                        setDraftBible((prev) => {
                          if (!prev) return prev;
                          const next = prev.characters.map((item) =>
                            item.id === char.id ? { ...item, ...patch } : item
                          );
                          return { ...prev, characters: next };
                        });
                      };

                      return (
                        <div
                          key={char.id}
                          className="bg-studio-950 border border-studio-800 rounded-xl p-4 space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row gap-3">
                            <div className="grid grid-cols-4 sm:grid-cols-2 gap-1.5 shrink-0 w-fit">
                              {renderSlotBox({
                                slot: 'head_bust',
                                label: 'หัว+ไหล่',
                                badgeClass: 'text-cyan-200',
                                src: headRefImgSrc,
                                emptyText: 'หัว+ไหล่\n(3/4)',
                                objectClass: 'object-cover object-top',
                              })}
                              {renderSlotBox({
                                slot: 'full_body',
                                label: 'เต็มตัว+ชุด',
                                badgeClass: 'text-indigo-200',
                                src: refImgSrc,
                                emptyText: 'เต็มตัว\n+ชุดหลัก',
                                objectClass: 'object-contain',
                              })}
                              {renderSlotBox({
                                slot: 'head_side',
                                label: 'มุมข้าง 90°',
                                badgeClass: 'text-emerald-200',
                                src: headSideImgSrc,
                                emptyText: 'มุมข้าง\n90°',
                                objectClass: 'object-cover object-top',
                              })}
                              {renderSlotBox({
                                slot: 'head_back',
                                label: 'มุมหลัง',
                                badgeClass: 'text-amber-200',
                                src: headBackImgSrc,
                                emptyText: 'มุมหลัง\n(OTS)',
                                objectClass: 'object-cover object-top',
                              })}
                            </div>

                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  value={char.name}
                                  onChange={(e) => updateChar({ name: e.target.value })}
                                  className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-xs font-bold text-white flex-1 min-w-0"
                                />
                                <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                  {char.role}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateChar({ skip_ref: !char.skip_ref })}
                                  title="โหมดตัวประกอบ: ไม่ต้องเจน/ส่งภาพ Ref หน้าในฉาก (ใช้คำบรรยาย Text แทน) ช่วยประหยัดสล็อต Ref ให้ตัวหลัก"
                                  className={`text-[10px] px-2 py-0.5 rounded border transition ${
                                    char.skip_ref
                                      ? 'bg-cyan-600/25 border-cyan-400/70 text-cyan-200 font-semibold'
                                      : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-cyan-200'
                                  }`}
                                >
                                  {char.skip_ref ? '🎭 ตัวประกอบ (Text-only)' : '🎭 ตัวประกอบ'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = characters.filter((_, i) => i !== idx);
                                    setDraftBible({ ...draftBible, characters: next });
                                  }}
                                  className="p-1 text-gray-500 hover:text-rose-400"
                                  title="ลบตัวละคร"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <p className="text-[11px] text-emerald-300/90 line-clamp-2">
                                {char.description_th || 'ไม่มีคำอธิบาย'}
                              </p>

                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {headRefImgSrc && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      saveBibleAndGenRefs({
                                        charId: char.id,
                                        force: true,
                                        keepHeadRef: true,
                                        includeAngleHeads: true,
                                      })
                                    }
                                    disabled={activeJob?.status === 'running'}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center space-x-1"
                                    title="เก็บรูปหัว+ไหล่ที่อัปโหลด/มีอยู่ไว้ แล้วเจนเต็มตัว+ชุด + มุมข้าง + มุมหลังใหม่โดยล็อกหน้าจากรูปนี้"
                                  >
                                    <Sparkles className="w-3 h-3" />
                                    <span>เจนชุด+มุมจากหน้านี้</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    saveBibleAndGenRefs({
                                      charId: char.id,
                                      includeAngleHeads: true,
                                    })
                                  }
                                  disabled={activeJob?.status === 'running'}
                                  className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-[11px] font-semibold flex items-center space-x-1"
                                  title="ไม่ทับรูปเดิม — เจนเฉพาะช่องที่ยังว่างหรือเพิ่งลบทิ้ง โดยล็อกหน้าจากรูปที่มีอยู่ (หัว+ไหล่ หรือ เต็มตัว+ชุด)"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>
                                    {!headRefImgSrc && refImgSrc
                                      ? 'เจนหัว+มุมจากเต็มตัวนี้'
                                      : 'เจนหัวข้าง+หลัง'}
                                  </span>
                                </button>

                                {(() => {
                                  const isHeadLocked = Boolean(headRefImgSrc) && uploadedSlotSet.has('head_bust');
                                  if (isHeadLocked) return null;
                                  const lockedOthersCount = (['head_side', 'head_back', 'full_body'] as const).filter(
                                    (sl) => uploadedSlotSet.has(sl)
                                  ).length;
                                  const regenLabel = lockedOthersCount > 0
                                    ? 'เจนเฉพาะมุมที่ยังไม่ล็อก'
                                    : refImgSrc
                                      ? 'เจนใหม่หมด (4 มุม)'
                                      : 'เจน Ref (4 มุม)';
                                  const regenTitle =
                                    'เจนใหม่ทั้งหมดครบทั้ง 4 ช่อง: หัว+ไหล่, มุมข้าง 90°, มุมหลัง และเต็มตัว+ชุด (จะข้ามช่องที่อัปโหลดหรือล็อกไว้เสมอ)';
                                  return (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        saveBibleAndGenRefs({
                                          charId: char.id,
                                          force: true,
                                          includeAngleHeads: true,
                                        })
                                      }
                                      disabled={activeJob?.status === 'running'}
                                      className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center space-x-1"
                                      title={regenTitle}
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      <span>{regenLabel}</span>
                                    </button>
                                  );
                                })()}

                                <label
                                  className="px-2 py-1 rounded-lg bg-studio-800 hover:bg-studio-700 text-cyan-200 text-[11px] font-semibold cursor-pointer flex items-center space-x-1 border border-cyan-500/30"
                                  title="อัปโหลดรูปหน้า/อ้างอิงเข้าช่อง หัว+ไหล่ (เพื่อใช้ล็อกหน้าตอนเจนชุดและทุกฉาก)"
                                >
                                  <Upload className="w-3 h-3" />
                                  <span>อัปโหลดหน้า</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) handleUploadEntityRef('character', char.id, f, 'head_bust');
                                      e.target.value = '';
                                    }}
                                  />
                                </label>

                                <label
                                  className="px-2 py-1 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-[11px] font-semibold cursor-pointer flex items-center space-x-1"
                                  title="อัปโหลดรูปเต็มตัว+ชุดหลัก"
                                >
                                  <Upload className="w-3 h-3" />
                                  <span>อัปโหลดเต็มตัว</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) handleUploadEntityRef('character', char.id, f, 'full_body');
                                      e.target.value = '';
                                    }}
                                  />
                                </label>

                                {(refImgSrc || headRefImgSrc) && (
                                  <button
                                    type="button"
                                    onClick={() => startNovelJob('vision-sync', { charId: char.id })}
                                    disabled={activeJob?.status === 'running'}
                                    className="px-2.5 py-1 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center space-x-1"
                                    title="ให้ AI Vision สแกนรูปนี้เพื่ออัปเดต Visual Anchor ให้ตรงเป๊ะ"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>Vision ล็อกหน้า</span>
                                  </button>
                                )}

                                {(currentProject.storyboard?.shots?.length || 0) > 0 && (
                                  <button
                                    type="button"
                                    disabled={syncingOutfitCharId === char.id || activeJob?.status === 'running'}
                                    onClick={async () => {
                                      setSyncingOutfitCharId(char.id);
                                      try {
                                        const res = await fetch('/api/novel/sync-outfit', {
                                          method: 'POST',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({
                                            project: currentProject.slug,
                                            charId: char.id,
                                            newOutfitEn: char.default_outfit_en,
                                            llmUrl: connection.llmUrl,
                                            llmModel: connection.llmModel,
                                            llmApiKey: connection.llmApiKey,
                                          }),
                                        });
                                        const data = await res.json().catch(() => ({}));
                                        if (!res.ok || !data.ok) {
                                          throw new Error(data.error || 'ซิงก์ชุดเข้า Storyboard ไม่สำเร็จ');
                                        }
                                        await loadProjects(true);
                                        onNotify(
                                          data.updatedCount > 0
                                            ? `ซิงก์ชุดหลักของ ${char.name} เข้า Storyboard แล้ว ${data.updatedCount} ช็อต — กดรีเจนภาพช็อตที่ต้องการได้เลย`
                                            : data.message || `ไม่พบช็อตที่ต้องอัปเดตชุดของ ${char.name}`,
                                          'success'
                                        );
                                      } catch (err: any) {
                                        onNotify(err?.message || 'ซิงก์ชุดเข้า Storyboard ไม่สำเร็จ', 'warn');
                                      } finally {
                                        setSyncingOutfitCharId(null);
                                      }
                                    }}
                                    title="อัปเดตข้อความชุดหลัก (Default Outfit) ของตัวละครนี้ลงทุกช็อตใน Storyboard ที่ใช้ชุด default / default:partial เพื่อไม่ให้โมเดลผสมชุดเก่ากับชุดใหม่"
                                    className="px-2.5 py-1 rounded-lg bg-sky-700/80 hover:bg-sky-600 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center space-x-1"
                                  >
                                    {syncingOutfitCharId === char.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <RefreshCw className="w-3 h-3" />
                                    )}
                                    <span>
                                      {syncingOutfitCharId === char.id
                                        ? 'กำลังซิงก์...'
                                        : 'ซิงก์ชุดเข้า Storyboard'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {charOutfits.length > 0 && (
                            <div className="pt-1 border-t border-studio-800/80 space-y-1.5">
                              <div className="flex items-center justify-between text-[10px] text-sky-300 font-semibold">
                                <span title="ชุดหลักของตัวละครอยู่ในช่อง เต็มตัว+ชุด ด้านบน — ระบบจะแสดงเฉพาะชุดอื่นที่ต่างจากชุดหลัก และข้ามชุดซ้ำอัตโนมัติ">👗 ชุดฉากเพิ่มเติมของ {char.name} ({charOutfits.length} ชุด)</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveBibleAndGenRefs({ charId: char.id, outfitsOnly: true })
                                  }
                                  disabled={activeJob?.status === 'running'}
                                  className="px-2 py-0.5 rounded bg-sky-700/60 hover:bg-sky-600 text-white text-[10px]"
                                  title="เจนเฉพาะชุดฉากที่ยังไม่มีรูป (ข้ามชุดที่ซ้ำกับ เต็มตัว+ชุด และข้ามชุดสถานะ ร่นขึ้น/หลุดลุ่ย อัตโนมัติ)"
                                >
                                  เจนชุดที่ขาด
                                </button>
                              </div>
                              <div className="flex gap-2 overflow-x-auto pb-1">
                                {charOutfits.map((o) => {
                                  const oSlug = o.outfit_id.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
                                  const oMeta =
                                    currentProject.files.outfits?.[`${o.outfit_id}.png`] ||
                                    currentProject.files.outfits?.[`${oSlug}.png`];
                                  const oFileKey =
                                    currentProject.files.outfits?.[`${o.outfit_id}.png`]
                                      ? `${o.outfit_id}.png`
                                      : `${oSlug}.png`;
                                  const oSrc = oMeta
                                    ? mediaUrl(`bible/outfits/${oFileKey}`, oMeta.mtimeMs)
                                    : '';
                                  const isOutfitLocked =
                                    Boolean(oSrc) &&
                                    ((draftBible.uploaded_outfits || []).includes(o.outfit_id) ||
                                      (draftBible.uploaded_outfits || []).includes(oSlug));
                                  return (
                                    <div
                                      key={o.outfit_id}
                                      className="w-[74px] shrink-0 space-y-0.5"
                                      title={o.outfit_prompt_en || o.label_th}
                                    >
                                      <div
                                        className={`w-[74px] h-[96px] rounded-lg bg-studio-900 border overflow-hidden relative flex items-center justify-center ${
                                          isOutfitLocked ? 'border-emerald-400/80 ring-1 ring-emerald-400/40' : 'border-studio-700'
                                        }`}
                                      >
                                        {oSrc ? (
                                          <img
                                            src={oSrc}
                                            alt={o.label_th}
                                            className="w-full h-full object-contain cursor-pointer"
                                            onClick={() =>
                                              setLightboxUrl({
                                                url: oSrc,
                                                title: `${char.name} — ${o.label_th}`,
                                              })
                                            }
                                          />
                                        ) : (
                                          <span className="text-[9px] text-gray-500 text-center px-1">
                                            ยังไม่มีรูป
                                          </span>
                                        )}
                                        {isOutfitLocked && (
                                          <span
                                            title="รูปชุดที่คุณอัปโหลด — ระบบจะไม่เจนทับ"
                                            className="absolute top-1 left-1 px-1 py-0.5 rounded bg-emerald-600/90 text-white text-[8px] font-bold leading-none pointer-events-none"
                                          >
                                            ล็อก
                                          </span>
                                        )}
                                        {oSrc && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleDeleteEntityRef(
                                                'outfit',
                                                o.outfit_id,
                                                'outfit',
                                                isOutfitLocked,
                                                `${char.name} — ${o.label_th}`
                                              )
                                            }
                                            title={`ลบรูปชุด ${o.label_th} เพื่อเจนทับใหม่`}
                                            className={`absolute ${
                                              isOutfitLocked ? 'top-7 right-1' : 'top-1 left-1'
                                            } w-5 h-5 rounded bg-black/75 hover:bg-rose-600 text-rose-300 hover:text-white flex items-center justify-center cursor-pointer border border-rose-500/40 transition`}
                                          >
                                            <Trash2 className="w-2.5 h-2.5" />
                                          </button>
                                        )}
                                        <label
                                          title={`อัปโหลดรูปชุด ${o.label_th}`}
                                          className="absolute top-1 right-1 w-5 h-5 rounded bg-black/75 hover:bg-sky-600 text-gray-200 hover:text-white flex items-center justify-center cursor-pointer border border-white/15"
                                        >
                                          <Upload className="w-2.5 h-2.5" />
                                          <input
                                            type="file"
                                            accept="image/*"
                                            className="hidden"
                                            onChange={(e) => {
                                              const f = e.target.files?.[0];
                                              if (f) handleUploadEntityRef('outfit', o.outfit_id, f, 'outfit');
                                              e.target.value = '';
                                            }}
                                          />
                                        </label>
                                      </div>
                                      <p className="text-[9px] text-gray-300 truncate text-center">
                                        {o.label_th}
                                      </p>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="space-y-2 text-[11px]">
                            <BilingualPromptField
                              label="🧬 Visual Anchor (EN — ใช้ล็อกหน้า/ทรงผมทุกช็อต)"
                              labelClassName="text-[10px] text-amber-300 flex items-center gap-1.5"
                              rows={2}
                              compact
                              value={char.visual_anchor_en}
                              onChange={(val) => updateChar({ visual_anchor_en: val })}
                              onError={(msg) => onNotify(msg, 'warn')}
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <BilingualPromptField
                                label="Portrait Prompt (EN)"
                                rows={2}
                                compact
                                value={char.portrait_prompt_en}
                                onChange={(val) => updateChar({ portrait_prompt_en: val })}
                                onError={(msg) => onNotify(msg, 'warn')}
                              />
                              <div className="space-y-1.5">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-1">
                                    <label className="text-[10px] text-sky-300 font-semibold">
                                      👕 แนะนำชุด (ไทย/EN — ยึดสถานที่/อาชีพ)
                                    </label>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={
                                          enhancingOutfitCharId === char.id ||
                                          translatingOutfitCharId === char.id
                                        }
                                        onClick={async () => {
                                          setEnhancingOutfitCharId(char.id);
                                          try {
                                            const res = await fetch('/api/novel/enhance-outfit', {
                                              method: 'POST',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({
                                                project: currentProject?.slug,
                                                charId: char.id,
                                                hintTh: String(char.outfit_hint_th || '').trim(),
                                                currentOutfitEn: String(char.default_outfit_en || '').trim(),
                                                outfitGuidanceTh: String(draftBible.outfit_guidance_th || '').trim(),
                                                llmUrl: connection.llmUrl,
                                                llmModel: connection.llmModel,
                                                llmApiKey: connection.llmApiKey,
                                              }),
                                            });
                                            const data = await res.json().catch(() => ({}));
                                            if (!res.ok || !data.outfit_en) {
                                              throw new Error(data.error || 'ให้ LLM ช่วยขยายชุดไม่สำเร็จ');
                                            }
                                            if (data.bible) {
                                              isBibleDirtyRef.current = false;
                                              setDraftBible(data.bible);
                                            } else {
                                              const nextPatch = { default_outfit_en: String(data.outfit_en) };
                                              setDraftBible((prev) =>
                                                prev
                                                  ? {
                                                      ...prev,
                                                      characters: prev.characters.map((item) =>
                                                        item.id === char.id ? { ...item, ...nextPatch } : item
                                                      ),
                                                    }
                                                  : prev
                                              );
                                            }
                                            setOutfitFieldVer((prev) => ({
                                              ...prev,
                                              [char.id]: (prev[char.id] || 0) + 1,
                                            }));
                                            await loadProjects(true);
                                            onNotify(
                                              `LLM ปรับชุด ${char.name} แล้ว${
                                                data.summary_th ? `: ${data.summary_th}` : ''
                                              } — กด "เจนชุด+มุมจากหน้านี้" เพื่อสร้างรูปใหม่ได้เลย`,
                                              'success'
                                            );
                                          } catch (err: any) {
                                            onNotify(err?.message || 'Enhance ชุดไม่สำเร็จ', 'warn');
                                          } finally {
                                            setEnhancingOutfitCharId(null);
                                          }
                                        }}
                                        title="ให้ LLM ช่วยออกแบบและขยายรายละเอียดชุด (เสื้อ/เลเยอร์/กางเกง/รองเท้า/สี/เนื้อผ้า) ให้เหมาะกับสถานที่และอาชีพ แล้วบันทึกทันที"
                                        className="px-1.5 py-0.5 rounded bg-fuchsia-700/80 hover:bg-fuchsia-600 disabled:opacity-50 text-white text-[9.5px] font-semibold flex items-center gap-1 shrink-0"
                                      >
                                        {enhancingOutfitCharId === char.id ? (
                                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                        ) : (
                                          <Sparkles className="w-2.5 h-2.5" />
                                        )}
                                        <span>
                                          {enhancingOutfitCharId === char.id
                                            ? 'กำลังคิด...'
                                            : 'LLM ขยายชุด'}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={
                                          translatingOutfitCharId === char.id ||
                                          enhancingOutfitCharId === char.id
                                        }
                                        onClick={async () => {
                                          const hint = String(char.outfit_hint_th || '').trim();
                                          if (!hint) {
                                            onNotify('กรุณาพิมพ์คำแนะนำชุดก่อนครับ', 'warn');
                                            return;
                                          }
                                          setTranslatingOutfitCharId(char.id);
                                          try {
                                            const outfitEn = containsThai(hint)
                                              ? String(await translateLightweight(hint, 'th2en')).trim()
                                              : hint;
                                            const patch = {
                                              outfit_hint_th: hint,
                                              default_outfit_en: outfitEn,
                                            };
                                            setDraftBible((prev) => {
                                              if (!prev) return prev;
                                              return {
                                                ...prev,
                                                characters: prev.characters.map((item) =>
                                                  item.id === char.id ? { ...item, ...patch } : item
                                                ),
                                              };
                                            });
                                            setOutfitFieldVer((prev) => ({
                                              ...prev,
                                              [char.id]: (prev[char.id] || 0) + 1,
                                            }));
                                            if (currentProject) {
                                              const saveRes = await fetch('/api/novel/bible', {
                                                method: 'POST',
                                                headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify({
                                                  project: currentProject.slug,
                                                  character: { ...char, ...patch },
                                                }),
                                              });
                                              if (!saveRes.ok) {
                                                const sd = await saveRes.json().catch(() => ({}));
                                                throw new Error(sd.error || 'บันทึกชุดหลักไม่สำเร็จ');
                                              }
                                              isBibleDirtyRef.current = false;
                                            }
                                            onNotify(
                                              `บันทึก Default Outfit ของ ${char.name} แล้ว — กด "เจนชุด+มุมจากหน้านี้" เพื่อเจนรูปชุดใหม่ได้เลย`,
                                              'success'
                                            );
                                          } catch (err: any) {
                                            onNotify(err?.message || 'แปลหรือบันทึกชุดไม่สำเร็จ', 'warn');
                                          } finally {
                                            setTranslatingOutfitCharId(null);
                                          }
                                        }}
                                        title="แปลคำแนะนำชุดเป็นภาษาอังกฤษ, ใส่ลง Default Outfit (EN) และบันทึกทันที"
                                        className="px-1.5 py-0.5 rounded bg-sky-700/70 hover:bg-sky-600 disabled:opacity-50 text-white text-[9.5px] font-semibold flex items-center gap-1 shrink-0"
                                      >
                                        {translatingOutfitCharId === char.id ? (
                                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                        ) : (
                                          <Languages className="w-2.5 h-2.5" />
                                        )}
                                        <span>
                                          {translatingOutfitCharId === char.id
                                            ? 'กำลังแปล...'
                                            : 'นำไปใช้'}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                  <input
                                    type="text"
                                    value={char.outfit_hint_th || ''}
                                    onChange={(e) => updateChar({ outfit_hint_th: e.target.value })}
                                    placeholder="เช่น ชุดเดินป่า เสื้อยืดและเสื้อเชิ้ตคลุม กางเกงขาสั้นเดินป่า รองเท้าเดินป่า"
                                    className="w-full bg-studio-900 border border-sky-700/50 focus:border-sky-400 rounded-lg px-2 py-1 text-[11px] text-white placeholder:text-gray-500 outline-none"
                                  />
                                </div>
                                <BilingualPromptField
                                  key={`outfit-${char.id}-${outfitFieldVer[char.id] || 0}`}
                                  label="Default Outfit (EN — แก้ไขตรงนี้ได้โดยตรง)"
                                  rows={2}
                                  compact
                                  value={char.default_outfit_en}
                                  onChange={(val) => updateChar({ default_outfit_en: val })}
                                  onError={(msg) => onNotify(msg, 'warn')}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Locations Collapsible Section */}
                  <div className="bg-studio-950 border border-studio-800 rounded-xl p-4 space-y-3">
                    <button
                      type="button"
                      onClick={() => setShowLocationsSection((v) => !v)}
                      className="w-full flex items-center justify-between text-sm font-bold text-white"
                    >
                      <span className="flex items-center space-x-2">
                        <MapPin className="w-4 h-4 text-cyan-400" />
                        <span>Location Bible ({locations.length} สถานที่)</span>
                      </span>
                      {showLocationsSection ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>

                    {showLocationsSection && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {locations.map((loc, lIdx) => {
                          const locFname = `${loc.id}.png`;
                          const locMeta = currentProject.files.locations[locFname];
                          const locImgSrc = locMeta
                            ? mediaUrl(loc.ref_image_rel || `bible/locations/${locFname}`, locMeta.mtimeMs)
                            : '';
                          const updateLoc = (patch: Partial<NovelLocation>) => {
                            const next = [...locations];
                            next[lIdx] = { ...loc, ...patch };
                            setDraftBible({ ...draftBible, locations: next });
                          };

                          return (
                            <div
                              key={loc.id}
                              className="bg-studio-900/70 border border-studio-800 rounded-xl p-3 space-y-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-cyan-300">{loc.name}</span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      startNovelJob('gen-refs', { locationId: loc.id, force: true })
                                    }
                                    disabled={activeJob?.status === 'running'}
                                    className="px-2 py-1 rounded bg-studio-800 hover:bg-studio-700 text-[11px] text-white"
                                  >
                                    {locImgSrc ? 'เจนฉากใหม่' : 'เจนรูปฉาก'}
                                  </button>
                                  {locImgSrc && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteEntityRef(
                                          'location',
                                          loc.id,
                                          'location',
                                          Boolean(loc.uploaded_custom),
                                          `สถานที่ — ${loc.name}`
                                        )
                                      }
                                      title={`ลบรูปสถานที่ ${loc.name} เพื่อเจนใหม่`}
                                      className="p-1 rounded bg-studio-800 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 transition"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                              {locImgSrc && (
                                <img
                                  src={locImgSrc}
                                  alt={loc.name}
                                  onClick={() => setLightboxUrl({ url: locImgSrc, title: loc.name })}
                                  className="w-full h-32 object-cover rounded-lg border border-studio-700 cursor-pointer"
                                />
                              )}
                              <BilingualPromptField
                                label="Environment Visual Prompt (EN)"
                                rows={2}
                                compact
                                value={loc.visual_prompt_en}
                                onChange={(val) => updateLoc({ visual_prompt_en: val })}
                                placeholder="Environment visual prompt (EN)"
                                onError={(msg) => onNotify(msg, 'warn')}
                              />
                              <input
                                type="text"
                                value={loc.lighting_lock_en}
                                onChange={(e) => updateLoc({ lighting_lock_en: e.target.value })}
                                className="w-full bg-studio-950 border border-studio-800 rounded-lg px-2 py-1 text-[11px] text-amber-200"
                                placeholder="Lighting Lock (EN)"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* PHASE 2: Storyboard Images (Multi-Ref + Video-Ready) */}
          {phase === 2 && (
            <div className="space-y-4">
              {/* Qwen4 Storyboard Generator + Batch Image Render Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* Left: Qwen4 Storyboard Breakdown */}
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-fuchsia-300 flex items-center space-x-1.5">
                      <Sparkles className="w-4 h-4" />
                      <span>1. ให้ AI แตกนิยายเป็น Storyboard</span>
                    </div>
                    {activeCinemaStyle && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] text-amber-200">
                        {activeCinemaStyle.name}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={sbChapterFilter}
                      onChange={(e) =>
                        setSbChapterFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                      }
                      className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-white text-xs"
                    >
                      <option value="all">ทุกบท ({currentProject.parsedSummary?.total_chapters || 0} บท)</option>
                      {(currentProject.parsedSummary?.chapters || []).map((c) => (
                        <option key={c.chapter_index} value={c.chapter_index}>
                          บทที่ {c.chapter_index}: {c.title}
                        </option>
                      ))}
                    </select>

                    <select
                      value={shotsPerChapter}
                      onChange={(e) => setShotsPerChapter(Number(e.target.value))}
                      className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-white text-xs"
                    >
                      {[4, 6, 8, 12].map((n) => (
                        <option key={n} value={n}>
                          {n} ช็อต / บท
                        </option>
                      ))}
                    </select>

                    <label className="flex items-center space-x-1 text-[11px] text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={forceStoryboard}
                        onChange={(e) => setForceStoryboard(e.target.checked)}
                        className="accent-fuchsia-500"
                      />
                      <span>เขียนใหม่ (Force)</span>
                    </label>

                    <button
                      type="button"
                      onClick={() =>
                        startNovelJob('storyboard', {
                          chapter: sbChapterFilter === 'all' ? '' : sbChapterFilter,
                          shotsPerChapter,
                          force: forceStoryboard,
                        })
                      }
                      disabled={activeJob?.status === 'running'}
                      className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5 ml-auto"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>แตก Storyboard</span>
                    </button>
                  </div>
                </div>

                {/* Right: Batch Image Render */}
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-indigo-300 flex items-center space-x-1.5">
                    <ImageIcon className="w-4 h-4" />
                    <span>2. เจนภาพ Storyboard (Multi-Ref ล็อกหน้าตัวละคร)</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="number"
                      min={1}
                      placeholder="Max (ทุกช่อง)"
                      value={maxPanelsInput}
                      onChange={(e) => setMaxPanelsInput(e.target.value)}
                      className="w-24 bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white text-xs"
                    />
                    <label
                      className="flex items-center space-x-1 text-[11px] text-gray-300 cursor-pointer"
                      title="โหมดฉลาด: แนบภาพฉากเฉพาะมุม Eye-level/Wide/Medium และจะตัดออกอัตโนมัติเมื่อสั่งมุมกล้องอื่น (Low/High/Dutch/OTS/Side/Rear/Reverse/Close-up/มุมไทย) เพื่อไม่ให้ฉากหลังล็อกมุมกล้อง"
                    >
                      <input
                        type="checkbox"
                        checked={useLocationRef}
                        onChange={(e) => setUseLocationRef(e.target.checked)}
                        className="accent-indigo-500"
                      />
                      <span>แนบ Location Ref (อัตโนมัติตามมุมกล้อง)</span>
                    </label>
                    {useLocationRef && (
                      <label
                        className="flex items-center space-x-1 text-[11px] text-cyan-300 cursor-pointer"
                        title="2-Pass Re-angle: เมื่อช็อตเป็นมุมกล้องใหม่ (Low/High/Dutch/OTS/Rear/Side/Reverse/POV) จะเจนฉากเปล่ามุมใหม่ก่อน (Pass 1) แล้วแคชไว้ที่ bible/locations/angles/ จากนั้นค่อยเจนตัวละครใส่ฉากมุมใหม่ (Pass 2)"
                      >
                        <input
                          type="checkbox"
                          checked={twoPassLocationReangle}
                          onChange={(e) => setTwoPassLocationReangle(e.target.checked)}
                          className="accent-cyan-500"
                        />
                        <span>2-Pass Re-angle ฉาก</span>
                      </label>
                    )}
                    <label className="flex items-center space-x-1 text-[11px] text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={forcePanels}
                        onChange={(e) => setForcePanels(e.target.checked)}
                        className="accent-indigo-500"
                      />
                      <span>Force</span>
                    </label>
                    <label className="flex items-center space-x-1 text-[11px] text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoDisconnect}
                        onChange={(e) => setAutoDisconnect(e.target.checked)}
                        className="accent-amber-500"
                      />
                      <span>Auto-Disconnect</span>
                    </label>

                    <button
                      type="button"
                      onClick={() =>
                        startNovelJob('vision-qa', {
                          chapter: sbChapterFilter === 'all' ? '' : sbChapterFilter,
                          force: forcePanels,
                        })
                      }
                      disabled={activeJob?.status === 'running' || shots.length === 0}
                      title="ให้ AI Vision สแกนตรวจหาหัว/แขนขาเกิน, โครงสร้างรถ/มือถือผิดฟิสิกส์ หรือไม่ตรงเนื้อเรื่อง"
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-semibold flex items-center space-x-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>ตรวจภาพ QA</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        const pendingShotIds = Array.from(
                          new Set([
                            ...Object.keys(shotThaiDrafts).map(Number),
                            ...Object.keys(dirtyShotIds)
                              .filter((k) => dirtyShotIds[Number(k)])
                              .map(Number),
                          ])
                        );
                        for (const sid of pendingShotIds) {
                          const draftShot = shotDrafts[sid] || shots.find((s) => s.shot_id === sid);
                          if (draftShot) {
                            const ok = await handleSaveShot(draftShot, true);
                            if (!ok) return;
                          }
                        }
                        await startNovelJob('gen-panels', {
                          chapter: sbChapterFilter === 'all' ? '' : sbChapterFilter,
                          maxPanels: maxPanelsInput ? Number(maxPanelsInput) : undefined,
                          useLocationRef,
                          twoPassLocationReangle: useLocationRef && twoPassLocationReangle,
                          force: forcePanels,
                          autoDisconnect,
                        });
                      }}
                      disabled={activeJob?.status === 'running' || shots.length === 0 || translatingShotId !== null}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5 ml-auto"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>เจนภาพ Storyboard</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Storyboard Grid */}
              {filteredShots.length === 0 ? (
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-8 text-center text-xs text-gray-400">
                  ยังไม่มีช็อต Storyboard ในบทนี้ กดปุ่ม <strong className="text-fuchsia-300">&quot;แตก Storyboard&quot;</strong> ด้านบนเพื่อให้ AI สร้างเลยครับ
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredShots.map((origShot) => {
                    const shot = shotDrafts[origShot.shot_id] || origShot;
                    const fname = `shot_${String(shot.shot_id).padStart(3, '0')}.png`;
                    const pMeta = currentProject.files.panels[fname];
                    const imgSrc = pMeta
                      ? mediaUrl(
                          shot.panel_image_rel || `storyboard/panels/${fname}`,
                          pMeta.mtimeMs + mediaBustVersion
                        )
                      : '';
                    const isExpanded = Boolean(expandedShotIds[shot.shot_id]);

                    const updateDraft = (patch: Partial<NovelShot>) => {
                      setShotDrafts((prev) => ({
                        ...prev,
                        [shot.shot_id]: { ...shot, ...patch },
                      }));
                      setDirtyShotIds((prev) => ({ ...prev, [shot.shot_id]: true }));
                    };

                    const activeQuickTab = quickInsertTabByShot[shot.shot_id] ?? null;
                    const keyframeThaiDraft = shotThaiDrafts[shot.shot_id]?.keyframe_prompt_en;
                    const isKeyframeThaiMode = keyframeThaiDraft !== undefined;
                    const activeKeyframeText = isKeyframeThaiMode
                      ? keyframeThaiDraft
                      : shot.keyframe_prompt_en || '';

                    const insertIntoKeyframePrompt = (
                      snippetText: string,
                      opts?: { charId?: string; prepend?: boolean }
                    ) => {
                      const el = keyframeTextareaRefs.current[shot.shot_id];
                      const current = activeKeyframeText;
                      const isFocused = typeof document !== 'undefined' && document.activeElement === el;
                      let nextText = current;
                      let nextCursor = current.length;

                      if (el && (isFocused || (typeof el.selectionStart === 'number' && el.selectionStart > 0))) {
                        const start = el.selectionStart ?? current.length;
                        const end = el.selectionEnd ?? start;
                        const before = current.slice(0, start);
                        const after = current.slice(end);
                        const needSpaceBefore = before.length > 0 && !/\s$/.test(before);
                        const needSpaceAfter = after.length > 0 && !/^[\s,.;:!?]/.test(after);
                        const inserted = `${needSpaceBefore ? ' ' : ''}${snippetText}${needSpaceAfter ? ' ' : ''}`;
                        nextText = `${before}${inserted}${after}`;
                        nextCursor = before.length + inserted.length;
                      } else if (opts?.prepend) {
                        const trimmed = current.trimStart();
                        nextText = trimmed ? `${snippetText} ${trimmed}` : snippetText;
                        nextCursor = snippetText.length + (trimmed ? 1 : 0);
                      } else {
                        const trimmed = current.trimEnd();
                        const sep = !trimmed
                          ? ''
                          : opts?.charId
                          ? ' '
                          : /[,.;:!?]$/.test(trimmed)
                          ? ' '
                          : ', ';
                        nextText = `${trimmed}${sep}${snippetText}`;
                        nextCursor = nextText.length;
                      }

                      if (isKeyframeThaiMode) {
                        setShotFieldThaiDraft(shot.shot_id, 'keyframe_prompt_en', nextText);
                        if (opts?.charId && !(shot.character_ids || []).includes(opts.charId)) {
                          const nextIds = [...(shot.character_ids || []), opts.charId].slice(-8);
                          updateDraft({ character_ids: nextIds });
                        }
                      } else {
                        const patch: Partial<NovelShot> = { keyframe_prompt_en: nextText };
                        if (opts?.charId && !(shot.character_ids || []).includes(opts.charId)) {
                          patch.character_ids = [...(shot.character_ids || []), opts.charId].slice(-8);
                        }
                        updateDraft(patch);
                      }

                      if (el) {
                        requestAnimationFrame(() => {
                          el.focus();
                          try {
                            el.setSelectionRange(nextCursor, nextCursor);
                          } catch {
                            // ignore
                          }
                        });
                      }
                    };

                    const applyCameraPreset = (sn: PromptQuickSnippet) => {
                      if (!sn.cameraKind) {
                        insertIntoKeyframePrompt(isKeyframeThaiMode ? sn.th : sn.en, {
                          prepend: sn.prepend,
                        });
                        return;
                      }

                      const kind = sn.cameraKind;
                      const cleanedEn = stripConflictingCameraPhrases(shot.keyframe_prompt_en || '', kind, false);
                      const nextEn = cleanedEn ? `${sn.en} ${cleanedEn}` : sn.en;

                      const patch: Partial<NovelShot> = { keyframe_prompt_en: nextEn };
                      if (sn.shotTypeValue) patch.shot_type = sn.shotTypeValue;
                      if (sn.cameraAngleValue) patch.camera_angle = sn.cameraAngleValue;
                      if (sn.framingFocusValue) patch.framing_focus = sn.framingFocusValue;
                      updateDraft(patch);

                      if (isKeyframeThaiMode) {
                        const cleanedTh = stripConflictingCameraPhrases(activeKeyframeText || '', kind, true);
                        const nextTh = cleanedTh ? `${sn.th} ${cleanedTh}` : sn.th;
                        setShotFieldThaiDraft(shot.shot_id, 'keyframe_prompt_en', nextTh);
                      }
                    };

                    return (
                      <div
                        key={shot.shot_id}
                        className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-3 flex flex-col"
                      >
                        {/* Top Badges */}
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded bg-indigo-600/30 border border-indigo-500/40 text-[11px] font-bold text-indigo-200">
                                #{shot.shot_id} • บท {shot.chapter_index}
                              </span>
                              <span className="text-xs font-bold text-white">{shot.title}</span>
                            </div>
                            <div className="flex flex-wrap gap-1 mt-1 text-[10px]">
                              <span className="px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-amber-300">
                                📷 {shot.shot_type}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-cyan-300">
                                🎥 {shot.camera_movement}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-fuchsia-300">
                                ⏱️ {shot.estimated_duration_sec}s • {shot.continuity_mode}
                              </span>
                            </div>
                          </div>

                          {shot.panel_engine_used && (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              {shot.panel_engine_used}
                            </span>
                          )}
                        </div>

                        {/* Storyboard Image Preview */}
                        <div className="relative rounded-xl overflow-hidden bg-studio-900 border border-studio-800 aspect-video flex items-center justify-center">
                          {imgSrc ? (
                            <>
                              <img
                                src={imgSrc}
                                alt={shot.title}
                                className="w-full h-full object-contain cursor-pointer"
                                onClick={() => setLightboxUrl({ url: imgSrc, title: `#${shot.shot_id} ${shot.title}` })}
                              />
                              <button
                                type="button"
                                onClick={() => setLightboxUrl({ url: imgSrc, title: `#${shot.shot_id} ${shot.title}` })}
                                className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 hover:bg-black/80 text-white"
                              >
                                <Maximize2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <div className="text-center text-xs text-gray-500 p-4">
                              <ImageIcon className="w-6 h-6 mx-auto mb-1 opacity-40" />
                              <span>ยังไม่ได้เจนภาพช่องนี้</span>
                            </div>
                          )}
                        </div>

                        {/* Thai Story Beat + Dialogue */}
                        <div className="space-y-1.5 text-[11px]">
                          <div className="bg-emerald-950/20 border border-emerald-500/20 rounded-lg px-2.5 py-1.5 text-emerald-200">
                            {shot.thai_story_beat}
                          </div>
                          {shot.dialogue_or_narration_th && (
                            <div className="bg-studio-900 border border-studio-800 rounded-lg px-2.5 py-1 text-amber-200 italic">
                              💬 &ldquo;{shot.dialogue_or_narration_th}&rdquo;
                            </div>
                          )}
                        </div>

                        {/* Direct Keyframe Prompt Editor + Zero-LLM Quick-Insert Tools */}
                        <div className="space-y-2">
                          <BilingualPromptField
                            label="Keyframe Image Prompt (แก้ไขตรงนี้ได้เลย)"
                            rows={4}
                            textareaRef={(el) => {
                              keyframeTextareaRefs.current[shot.shot_id] = el;
                            }}
                            value={shot.keyframe_prompt_en}
                            onChange={(val) => updateDraft({ keyframe_prompt_en: val })}
                            thaiDraft={keyframeThaiDraft}
                            onThaiDraftChange={(d) =>
                              setShotFieldThaiDraft(shot.shot_id, 'keyframe_prompt_en', d)
                            }
                            isTranslatingExternal={translatingShotId === shot.shot_id}
                            onError={(msg) => onNotify(msg, 'warn')}
                          />

                          {/* Quick-Insert Bar (Character [char_id] tags, Camera Framing, Lighting & Style) */}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1 text-[10px]">
                              <span className="text-gray-500 mr-0.5">แทรกลง Prompt:</span>
                              {characters.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQuickInsertTabByShot((prev) => ({
                                      ...prev,
                                      [shot.shot_id]: activeQuickTab === 'chars' ? null : 'chars',
                                    }))
                                  }
                                  className={`px-2 py-0.5 rounded-md border font-semibold transition ${
                                    activeQuickTab === 'chars'
                                      ? 'bg-fuchsia-600/30 border-fuchsia-400 text-fuchsia-100'
                                      : 'bg-studio-900 border-studio-700 text-gray-300 hover:border-fuchsia-500/50 hover:text-white'
                                  }`}
                                >
                                  👤 ตัวละคร ({characters.length})
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickInsertTabByShot((prev) => ({
                                    ...prev,
                                    [shot.shot_id]: activeQuickTab === 'camera' ? null : 'camera',
                                  }))
                                }
                                className={`px-2 py-0.5 rounded-md border font-semibold transition ${
                                  activeQuickTab === 'camera'
                                    ? 'bg-amber-600/30 border-amber-400 text-amber-100'
                                    : 'bg-studio-900 border-studio-700 text-gray-300 hover:border-amber-500/50 hover:text-white'
                                }`}
                              >
                                📷 มุมกล้อง
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickInsertTabByShot((prev) => ({
                                    ...prev,
                                    [shot.shot_id]: activeQuickTab === 'light' ? null : 'light',
                                  }))
                                }
                                className={`px-2 py-0.5 rounded-md border font-semibold transition ${
                                  activeQuickTab === 'light'
                                    ? 'bg-sky-600/30 border-sky-400 text-sky-100'
                                    : 'bg-studio-900 border-studio-700 text-gray-300 hover:border-sky-500/50 hover:text-white'
                                }`}
                              >
                                💡 แสง &amp; โทน
                              </button>
                            </div>

                            {activeQuickTab === 'chars' && characters.length > 0 && (
                              <div className="flex flex-wrap gap-1 p-1.5 rounded-lg bg-studio-900/70 border border-fuchsia-500/25">
                                {characters.map((c) => {
                                  const tagStr = `[${c.id}]`;
                                  const isInPrompt = activeKeyframeText.includes(tagStr);
                                  const refMeta = currentProject.files.refs[`${c.id}.png`];
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => insertIntoKeyframePrompt(tagStr, { charId: c.id })}
                                      title={`คลิกเพื่อแทรก ${tagStr} ลงในช่อง Prompt ตรงตำแหน่งเคอร์เซอร์ (ล็อกภาพ Ref อัตโนมัติ)`}
                                      className={`px-2 py-0.5 rounded-full text-[10px] border flex items-center space-x-1 transition ${
                                        isInPrompt
                                          ? 'bg-fuchsia-600/25 border-fuchsia-400/70 text-fuchsia-100 font-semibold'
                                          : 'bg-studio-950 border-studio-700 text-gray-300 hover:border-fuchsia-400 hover:text-white'
                                      }`}
                                    >
                                      {refMeta && !c.skip_ref && (
                                        <img
                                          src={mediaUrl(c.ref_image_rel || `bible/refs/${c.id}.png`, refMeta.mtimeMs)}
                                          alt=""
                                          className="w-3.5 h-3.5 rounded-full object-cover"
                                        />
                                      )}
                                      <span>+ {c.name}</span>
                                      <code className="text-[9px] opacity-70">{tagStr}</code>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {activeQuickTab === 'camera' && (
                              <div className="flex flex-wrap gap-1 p-1.5 rounded-lg bg-studio-900/70 border border-amber-500/25">
                                {PROMPT_CAMERA_SNIPPETS.map((sn) => {
                                  const isActivePreset =
                                    (sn.shotTypeValue &&
                                      (shot.shot_type || '').toLowerCase() === sn.shotTypeValue.toLowerCase()) ||
                                    (sn.cameraAngleValue &&
                                      (shot.camera_angle || '').toLowerCase() === sn.cameraAngleValue.toLowerCase());
                                  return (
                                    <button
                                      key={sn.label}
                                      type="button"
                                      onClick={() => applyCameraPreset(sn)}
                                      title={
                                        sn.cameraKind
                                          ? `แทนที่${sn.cameraKind === 'shot_type' ? 'ระยะช็อต' : 'มุมกล้อง'}เดิมอัตโนมัติ: ${
                                              isKeyframeThaiMode ? sn.th : sn.en
                                            }`
                                          : isKeyframeThaiMode
                                          ? sn.th
                                          : sn.en
                                      }
                                      className={`px-2 py-0.5 rounded-full text-[10px] border transition ${
                                        isActivePreset
                                          ? 'bg-amber-500/30 border-amber-400 text-amber-100 font-semibold'
                                          : 'bg-studio-950 hover:bg-amber-600/25 border-studio-700 hover:border-amber-400/70 text-amber-200'
                                      }`}
                                    >
                                      {sn.label}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {activeQuickTab === 'light' && (
                              <div className="flex flex-wrap gap-1 p-1.5 rounded-lg bg-studio-900/70 border border-sky-500/25">
                                {PROMPT_LIGHTING_SNIPPETS.map((sn) => (
                                  <button
                                    key={sn.label}
                                    type="button"
                                    onClick={() =>
                                      insertIntoKeyframePrompt(isKeyframeThaiMode ? sn.th : sn.en)
                                    }
                                    title={isKeyframeThaiMode ? sn.th : sn.en}
                                    className="px-2 py-0.5 rounded-full text-[10px] bg-studio-950 hover:bg-sky-600/25 border border-studio-700 hover:border-sky-400/70 text-sky-200 transition"
                                  >
                                    {sn.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Expandable Phase 3 Video / Audio / Dialogue Editor + Whole-Shot Thai Translate */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedShotIds((prev) => ({ ...prev, [shot.shot_id]: !isExpanded }))
                            }
                            className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center space-x-1 w-fit"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            <span>{isExpanded ? 'ซ่อนข้อมูลวิดีโอ Phase 3' : 'ตั้งค่าวิดีโอ Phase 3 (Motion / Audio / บทพูด)'}</span>
                          </button>

                          {Object.keys(shotThaiDrafts[shot.shot_id] || {}).length > 0 ? (
                            <button
                              type="button"
                              onClick={() => handleTranslateShotBackToEn(shot)}
                              disabled={translatingShotId === shot.shot_id}
                              className="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center space-x-1 shadow-sm transition"
                              title="แปล Prompt ภาษาไทยที่แก้ไขแล้วในช็อตนี้ทั้งหมดกลับเป็นอังกฤษ"
                            >
                              {translatingShotId === shot.shot_id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )}
                              <span>
                                {translatingShotId === shot.shot_id ? 'กำลังแปลกลับ EN...' : 'แปลกลับ EN ทั้งช็อต'}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleTranslateShotToThai(shot)}
                              disabled={translatingShotId === shot.shot_id}
                              className="px-2 py-0.5 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-teal-200 text-[10px] font-semibold flex items-center space-x-1 transition disabled:opacity-50"
                              title="แปล Prompt อังกฤษของช็อตนี้เป็นภาษาไทยเพื่ออ่านและแก้ไขได้ง่าย (ใช้ตัวแปลเบา ไม่ใช้โมเดลใหญ่)"
                            >
                              {translatingShotId === shot.shot_id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Languages className="w-3 h-3" />
                              )}
                              <span>
                                {translatingShotId === shot.shot_id ? 'กำลังแปลเป็นไทย...' : 'แปลทั้งช็อตเป็นไทย'}
                              </span>
                            </button>
                          )}
                        </div>

                        {isExpanded && (
                          <div className="space-y-2.5 text-[11px] border-t border-studio-800 pt-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-0.5">Continuity (Phase 3)</label>
                                <select
                                  value={shot.continuity_mode}
                                  onChange={(e) =>
                                    updateDraft({
                                      continuity_mode: e.target.value as 'new_cut' | 'continue_prev',
                                    })
                                  }
                                  className="w-full bg-studio-900 border border-studio-800 rounded-lg px-2 py-1 text-white"
                                >
                                  <option value="new_cut">new_cut (ใช้ภาพนี้เป็น First Frame)</option>
                                  <option value="continue_prev">continue_prev (ต่อเฟรมท้ายช็อตก่อน)</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-0.5">ความยาวคลิป Phase 3</label>
                                <select
                                  value={shot.estimated_duration_sec}
                                  onChange={(e) =>
                                    updateDraft({ estimated_duration_sec: Number(e.target.value) })
                                  }
                                  className="w-full bg-studio-900 border border-studio-800 rounded-lg px-2 py-1 text-white"
                                >
                                  <option value={3}>3 วินาที (73 frames)</option>
                                  <option value={5}>5 วินาที (124 frames)</option>
                                  <option value={10}>10 วินาที (243 frames)</option>
                                </select>
                              </div>
                            </div>
                            <BilingualPromptField
                              label="Motion Prompt (Phase 3 I2V)"
                              rows={2}
                              value={shot.motion_prompt_en}
                              onChange={(val) => updateDraft({ motion_prompt_en: val })}
                              thaiDraft={shotThaiDrafts[shot.shot_id]?.motion_prompt_en}
                              onThaiDraftChange={(d) =>
                                setShotFieldThaiDraft(shot.shot_id, 'motion_prompt_en', d)
                              }
                              isTranslatingExternal={translatingShotId === shot.shot_id}
                              onError={(msg) => onNotify(msg, 'warn')}
                            />
                            <BilingualPromptField
                              label="Audio / Foley Prompt (Phase 3)"
                              as="input"
                              compact
                              value={shot.audio_prompt_en}
                              onChange={(val) => updateDraft({ audio_prompt_en: val })}
                              thaiDraft={shotThaiDrafts[shot.shot_id]?.audio_prompt_en}
                              onThaiDraftChange={(d) =>
                                setShotFieldThaiDraft(shot.shot_id, 'audio_prompt_en', d)
                              }
                              isTranslatingExternal={translatingShotId === shot.shot_id}
                              onError={(msg) => onNotify(msg, 'warn')}
                            />
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-0.5">บทพูด / เสียงพากย์ (TH)</label>
                              <input
                                type="text"
                                value={shot.dialogue_or_narration_th}
                                onChange={(e) => updateDraft({ dialogue_or_narration_th: e.target.value })}
                                className="w-full bg-studio-900 border border-studio-800 rounded-lg px-2 py-1 text-amber-200"
                              />
                            </div>
                          </div>
                        )}

                        {/* Vision QA Result Banner */}
                        {shot.qa_status && (
                          <div
                            className={`rounded-xl px-2.5 py-2 text-[11px] border flex flex-col gap-1 ${
                              shot.qa_status === 'pass'
                                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                                : shot.qa_status === 'warn'
                                ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                                : 'bg-rose-950/40 border-rose-500/45 text-rose-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold">
                                {shot.qa_status === 'pass'
                                  ? `✅ Vision QA ผ่าน (${shot.qa_score ?? 9}/10)`
                                  : shot.qa_status === 'warn'
                                  ? `⚠️ Vision QA พบข้อควรแก้ (${shot.qa_score ?? 6}/10)`
                                  : `❌ Vision QA พบภาพเพี้ยน (${shot.qa_score ?? 3}/10)`}
                              </span>
                              {shot.qa_status !== 'pass' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const hint =
                                      shot.qa_fix_suggestion ||
                                      (shot.qa_issues_th || []).join(' + ') ||
                                      'แก้สัดส่วน จำนวนคน และมุมกล้องให้ถูกหลักฟิสิกส์ 3 มิติ';
                                    setRepromptNotes((prev) => ({ ...prev, [shot.shot_id]: hint }));
                                    setRepromptOpenShotId(shot.shot_id);
                                  }}
                                  className="px-2 py-0.5 rounded bg-fuchsia-600/80 hover:bg-fuchsia-500 text-white text-[10px] font-semibold"
                                >
                                  ส่งเข้า Re-Prompt
                                </button>
                              )}
                            </div>
                            {Array.isArray(shot.qa_issues_th) && shot.qa_issues_th.length > 0 && (
                              <div className="text-[10px] opacity-90 leading-snug">
                                • {shot.qa_issues_th.join(' • ')}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Inline AI Re-Prompt / From-Scratch / Pose-First Panel */}
                        {repromptOpenShotId === shot.shot_id && (() => {
                          const activeMode: 'from_scratch' | 'pose_first' | 'patch' =
                            repromptModeByShot[shot.shot_id] || (shot.pose_id ? 'pose_first' : 'from_scratch');
                          const charCount = shot.character_ids?.length || 0;
                          const syncBeatChecked = syncStoryBeatByShot[shot.shot_id] ?? activeMode !== 'patch';
                          const primaryLabel =
                            repromptingShotId === shot.shot_id
                              ? 'กำลังเขียน Prompt...'
                              : activeMode === 'from_scratch'
                              ? 'สร้าง Prompt จากคำอธิบาย'
                              : activeMode === 'pose_first'
                              ? 'AI ดูโพส + เขียนบท & Prompt'
                              : 'แก้ Prompt จากภาพเดิม';
                          return (
                            <div className="bg-fuchsia-950/30 border border-fuchsia-500/40 rounded-xl p-2.5 space-y-2 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-fuchsia-200 flex items-center space-x-1">
                                  <Wand2 className="w-3.5 h-3.5 text-fuchsia-400" />
                                  <span>เขียน Prompt ใหม่ Shot #{shot.shot_id}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setRepromptOpenShotId(null)}
                                  className="text-gray-400 hover:text-white p-0.5"
                                  title="ปิด"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              {/* 3-Mode Tab Selector */}
                              <div className="grid grid-cols-3 gap-1 rounded-lg bg-studio-950/80 border border-studio-800 p-0.5 text-[10px]">
                                {(
                                  [
                                    { id: 'from_scratch', label: '✍️ อธิบายฉากเอง (ล้างโครงเก่า)' },
                                    { id: 'pose_first', label: '🎭 สร้างจากท่าโพส (Pose-First)' },
                                    { id: 'patch', label: '🔧 แก้จากภาพเดิม' },
                                  ] as const
                                ).map((tab) => (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() =>
                                      setRepromptModeByShot((prev) => ({
                                        ...prev,
                                        [shot.shot_id]: tab.id,
                                      }))
                                    }
                                    className={`px-2 py-1 rounded-md font-medium transition ${
                                      activeMode === tab.id
                                        ? 'bg-fuchsia-600 text-white shadow-sm'
                                        : 'text-gray-400 hover:text-white hover:bg-studio-800/70'
                                    }`}
                                  >
                                    {tab.label}
                                  </button>
                                ))}
                              </div>

                              {/* Pose-First Controls & Workflow Guide */}
                              {activeMode === 'pose_first' && (
                                <div className="rounded-lg border border-sky-500/30 bg-sky-950/25 p-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={autoPickingPoseId === shot.shot_id || repromptingShotId === shot.shot_id}
                                      onClick={() => handleAutoPickPose(shot, true)}
                                      className="flex items-center gap-1 rounded-lg border border-sky-500/50 bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-50 transition"
                                    >
                                      <span>
                                        {autoPickingPoseId === shot.shot_id
                                          ? '⏳ กำลังคัดท่า...'
                                          : `✨ Auto-Pose (${charCount} คน) + เขียนบท/Prompt`}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPosePickerShot(shot)}
                                      className="flex items-center gap-1 rounded-lg border border-fuchsia-500/50 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 transition"
                                    >
                                      <span>
                                        🎭 {shot.pose_id ? 'เปลี่ยน Pose' : 'เลือก Pose'} ({charCount} คน)
                                      </span>
                                    </button>
                                    {shot.pose_id && (
                                      <span className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-200">
                                        {shot.pose_thumb_url && (
                                          <img
                                            src={shot.pose_thumb_url}
                                            alt={shot.pose_title_th || shot.pose_id}
                                            className="h-6 w-4 rounded object-cover"
                                          />
                                        )}
                                        <span className="max-w-[150px] truncate">{shot.pose_title_th || shot.pose_id}</span>
                                        <span
                                          className={`rounded px-1 text-[9px] font-semibold ${
                                            shot.pose_ref_mode === 'depth'
                                              ? 'bg-sky-600/80 text-white'
                                              : 'bg-fuchsia-600/80 text-white'
                                          }`}
                                        >
                                          {shot.pose_ref_mode === 'depth' ? 'DEPTH' : 'POSE'}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-sky-200/80">
                                    ขั้นตอน: AI จะเช็กบริบทช็อตก่อนหน้า–ถัดไป + สถานะชุด/เปลือย/ชุดขาดก่อน → ดูรูปโพส → ปรับบท &amp; มุมกล้อง → ใส่ตัวละครตามสภาพชุดจริง → ใส่ฉากตอนท้าย
                                  </div>
                                  {shot.wardrobe && Object.keys(shot.wardrobe).length > 0 && (() => {
                                    const badges = Object.entries(shot.wardrobe)
                                      .filter(([cid]) => (shot.character_ids || []).includes(cid))
                                      .map(([cid, raw]) => {
                                        const cName = characters.find((c) => c.id === cid)?.name || cid;
                                        const val = String(raw || '').toLowerCase();
                                        const stInfo = shot.unwrap_stage?.[cid];
                                        const isNude = stInfo?.stage === 4 || val === 'nude' || val.endsWith(':nude') || val.includes('naked');
                                        const isPartial = (stInfo?.stage ?? 0) >= 1 || val.endsWith(':partial') || val === 'partial';
                                        let label = 'ชุดเต็ม';
                                        let tone = 'bg-slate-700/40 border border-slate-500/40 text-slate-200';
                                        if (isNude) {
                                          label = '4·โป๊เปลือย';
                                          tone = 'bg-rose-600/30 border border-rose-400/50 text-rose-200';
                                        } else if (stInfo?.stage === 3) {
                                          label =
                                            stInfo.sublabel === 'topless'
                                              ? '3·เปลือยท่อนบน'
                                              : stInfo.sublabel === 'bottomless'
                                              ? '3·เปลือยท่อนล่าง'
                                              : '3·เปลือยครึ่งตัว';
                                          tone = 'bg-orange-600/30 border border-orange-400/50 text-orange-200';
                                        } else if (stInfo?.stage === 2) {
                                          label = '2·เหลือชั้นใน';
                                          tone = 'bg-amber-600/30 border border-amber-400/50 text-amber-200';
                                        } else if (isPartial) {
                                          label = '1·หลุดลุ่ย';
                                          tone = 'bg-amber-600/25 border border-amber-400/50 text-amber-200';
                                        }
                                        return { cid, cName, isNude, isPartial, label, tone };
                                      })
                                      .filter((b) => b.isNude || b.isPartial);
                                    if (badges.length === 0) return null;
                                    return (
                                      <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                        <span className="text-amber-300/90">👗 ลำดับชุดช็อตนี้:</span>
                                        {badges.map((b) => (
                                          <span
                                            key={b.cid}
                                            className={`rounded px-1.5 py-0.5 font-medium ${b.tone}`}
                                          >
                                            {b.cName}: {b.label}
                                          </span>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                </div>
                              )}

                              {/* Scene Description / Fix Instruction Textarea */}
                              <textarea
                                rows={activeMode === 'patch' ? 2 : 4}
                                value={repromptNotes[shot.shot_id] || ''}
                                onChange={(e) =>
                                  setRepromptNotes((prev) => ({
                                    ...prev,
                                    [shot.shot_id]: e.target.value,
                                  }))
                                }
                                placeholder={
                                  activeMode === 'from_scratch'
                                    ? 'เล่าฉากที่อยากเห็นด้วยภาษาไทยตรงๆ เลยครับ เช่น "มุมข้างกลางห้องนอน นิรันดร์นั่งขอบเตียงก้มมองมือ มายด์ยืนหันหลังมองหน้าต่าง สีหน้าเศร้า แสงเย็น..." (ระบบจะล้าง Prompt เก่าและไม่ดูภาพเดิมที่พัง)'
                                    : activeMode === 'pose_first'
                                    ? 'เสริมรายละเอียดเพิ่มเติมได้ (ไม่บังคับ) เช่น สีหน้า อารมณ์ ชุดที่ใส่ หรือจุดที่ต้องการเน้น — AI จะใช้รูปโพสเป็นแกนหลักเสมอ'
                                    : 'ระบุจุดที่อยากให้ AI แก้จากภาพเดิม เช่น ผู้ชายต้องใส่กางเกงว่ายน้ำไม่ใช่บิกินี่, แยกตำแหน่งยืนให้ชัดเจน, ปรับมุมกล้อง...'
                                }
                                className="w-full bg-studio-950 border border-fuchsia-500/30 rounded-lg p-2 text-gray-100 placeholder:text-gray-500 focus:outline-none focus:border-fuchsia-400"
                              />

                              {/* Character Chips (from_scratch & pose_first) */}
                              {(activeMode === 'from_scratch' || activeMode === 'pose_first') && (
                                <div className="space-y-1.5">
                                  {characters.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                      <span className="text-gray-400 mr-0.5">คลิกแทรกตัวละคร:</span>
                                      {characters.map((c) => {
                                        const isInShot = (shot.character_ids || []).includes(c.id);
                                        return (
                                          <button
                                            key={c.id}
                                            type="button"
                                            onClick={() =>
                                              setRepromptNotes((prev) => {
                                                const cur = (prev[shot.shot_id] || '').trim();
                                                const token = `${c.name} [${c.id}]`;
                                                return {
                                                  ...prev,
                                                  [shot.shot_id]: cur ? `${cur} ${token}` : token,
                                                };
                                              })
                                            }
                                            className={`px-2 py-0.5 rounded-full border transition ${
                                              isInShot
                                                ? 'bg-fuchsia-600/30 border-fuchsia-400/70 text-fuchsia-100 hover:bg-fuchsia-600/50'
                                                : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-white hover:border-gray-500'
                                            }`}
                                          >
                                            {isInShot ? '★ ' : ''}
                                            {c.name}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                  <label className="flex items-center gap-1.5 text-[10px] text-fuchsia-200 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={syncBeatChecked}
                                      onChange={(e) =>
                                        setSyncStoryBeatByShot((prev) => ({
                                          ...prev,
                                          [shot.shot_id]: e.target.checked,
                                        }))
                                      }
                                      className="accent-fuchsia-500"
                                    />
                                    <span>อัปเดตบทไทย (thai_story_beat) ให้ตรงตามคำอธิบาย/โพสใหม่ด้วย</span>
                                  </label>
                                </div>
                              )}

                              {/* Collapsed Preset Pills (patch mode only) */}
                              {activeMode === 'patch' && (
                                <details className="rounded-lg border border-fuchsia-500/20 bg-studio-950/50 px-2 py-1">
                                  <summary className="cursor-pointer text-[10px] text-fuchsia-300/90 hover:text-fuchsia-200 select-none">
                                    ตัวช่วยเสริม (Preset ด่วน)
                                  </summary>
                                  <div className="flex flex-wrap gap-1 pt-1.5 pb-0.5">
                                    {[
                                      {
                                        label: '🎥 แคนดิด/หันหากันธรรมชาติ',
                                        text: 'ปรับเป็นมุมกล้องแคนดิด 100% ห้ามตัวละครมองกล้องหรือหันหน้า/หันลำตัวออกหากล้องทั้งคู่ ให้ตัวละครหันหน้าและร่างกายเข้าหากันตามหลักกายวิภาคจริง (ใช้มุมหันข้าง Side Profile, มุมเฉียง 3/4 หรือข้ามไหล่แทน เพื่อให้ท่ายืนและท่าร่วมรักสมจริงไม่ผิดรูป)',
                                      },
                                      {
                                        label: '🔥 แนบชิดเอว-เป้า (ไร้ช่องว่าง)',
                                        text: 'จัดตำแหน่งร่างกายท่าร่วมรักให้สมจริงไร้ช่องว่าง: ถ้าอยู่หว่างขาให้สะโพกและเอวผู้ชายแทรกแนบสนิทติดอวัยวะฝ่ายหญิงโดยตรง (pelvis pressed flush against her groin, zero gap) ถ้าเข้าจากด้านหลังให้เอวและสะโพกผู้ชายแนบสนิทติดบั้นท้ายและอวัยวะด้านหลังของฝ่ายหญิง (waist and pelvis pressed flush against her buttocks and rear groin, zero gap) และใช้มุมแคนดิดด้านข้างหรือเฉียง 3/4',
                                      },
                                      {
                                        label: '👕 แยกชุดชาย/หญิงให้ชัด',
                                        text: 'แยกชุดของตัวละครชายและหญิงใน Prompt ให้ชัดเจน ผู้ชายต้องใส่ชุดผู้ชายเท่านั้น ห้ามเอาชุดผู้หญิงมาปนกับผู้ชาย',
                                      },
                                      {
                                        label: '🧍 แก้ท่ายืน/สัดส่วนหลายคน',
                                        text: 'บรรยายตำแหน่งยืนซ้าย-ขวา-หน้า-หลัง ท่าวางแขนขาทั้งสองข้าง และความสูง/สัดส่วนธรรมชาติให้ชัดเจน ป้องกันสัดส่วนผิดเพี้ยน',
                                      },
                                      {
                                        label: '📐 เปลี่ยนมุมกล้องใหม่',
                                        text: 'เปลี่ยนมุมกล้องและองค์ประกอบภาพใหม่ให้ไดนามิก เป็นธรรมชาติ และเห็นตัวละครชัดเจนขึ้น',
                                      },
                                      {
                                        label: '🚫 แก้หัว/คนโคลนซ้ำ',
                                        text: 'แก้จำนวนคนให้ตรงเป๊ะ ห้ามมีหัวซ้ำหรือมือเกิน ห้ามบรรยายสีหน้าของคนที่หันหลังหรือหน้าซุกอก',
                                      },
                                      {
                                        label: '🚗📱 แก้ฟิสิกส์รถ/จอมือถือ',
                                        text: 'แก้ทิศทางกล้องให้ถูกหลักฟิสิกส์ 3 มิติ: ห้ามโชว์ทั้งหน้าคนดูและภาพบนจอมือถือพร้อมกัน (เห็นแค่หลังเครื่องหรือเปลี่ยนเป็นมุม OTS) และในรถเบาะทุกแถวต้องหันไปข้างหน้าทิศเดียวกัน',
                                      },
                                      {
                                        label: '📱 แบ่งซีน 2 ฝั่งคุยโทรศัพท์',
                                        text: 'เปลี่ยนเป็นฉากแบ่งครึ่ง 2 ด้าน (Split-Screen) มีเส้นแบ่งแนวตั้งตรงกลางคมชัด แยกเป็นฝั่งซ้ายและฝั่งขวาจากคนละสถานที่ เพื่อให้เห็นชัดว่าใครกำลังโทรคุยกับใคร (ทั้งคู่ถือมือถือแนบหู ห้ามเอาคู่สายมายืนอยู่ในห้องเดียวกัน) ตั้ง shot_type="Split-Screen"',
                                      },
                                      {
                                        label: '👁️ ECU ดวงตา/ริมฝีปาก',
                                        text: 'เปลี่ยนเป็น Extreme Close-up (ECU) ซูมใกล้มากที่ดวงตา แววตา ขนตา หรือริมฝีปากที่สื่ออารมณ์ลึกซึ้ง ระยะชัดตื้นจัด ตั้ง framing_focus="face_ecu" และ shot_type="Extreme Close-up (ECU)"',
                                      },
                                      {
                                        label: '✋ ซูมมือ/นิ้ว/แขนขา',
                                        text: 'เปลี่ยนเป็น Macro Body Detail ซูมใกล้มากที่ปลายนิ้ว มือ ข้อมือ แขน ขา เท้า หรือผิวสัมผัสในฉาก โดยครอปใบหน้าและศีรษะออกจากเฟรมอย่างตั้งใจ ตั้ง framing_focus="body_detail" และ shot_type="Macro Body Detail"',
                                      },
                                      {
                                        label: '🪞 มุมมองผ่านกรอบ/เงาสะท้อน',
                                        text: 'จัดองค์ประกอบแบบ Frame-within-Frame (แอบมองผ่านกรอบประตู ม่าน ราวบันได) หรือ Reflection Shot (เงาสะท้อนในกระจก/หน้าต่าง) พร้อมพื้นที่ว่างและแสงเงาแบบภาพยนตร์',
                                      },
                                      {
                                        label: '🌫️ ช็อตสัญลักษณ์/บรรยากาศ',
                                        text: 'เปลี่ยนเป็น Symbolic Insert ซูมวัตถุสำคัญ แสงลอดหน้าต่าง เงา หรือบรรยากาศที่สื่ออารมณ์แทนคน โดยไม่มีตัวละครในเฟรม (character_ids=[], framing_focus="object_atmosphere", shot_type="Symbolic Insert")',
                                      },
                                    ].map((preset) => (
                                      <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() =>
                                          setRepromptNotes((prev) => ({
                                            ...prev,
                                            [shot.shot_id]: prev[shot.shot_id]
                                              ? `${prev[shot.shot_id].trim()} + ${preset.text}`
                                              : preset.text,
                                          }))
                                        }
                                        className="px-2 py-0.5 rounded-full bg-studio-900 hover:bg-fuchsia-900/50 border border-fuchsia-500/30 text-[10px] text-fuchsia-200 transition"
                                      >
                                        {preset.label}
                                      </button>
                                    ))}
                                  </div>
                                </details>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleRePromptShot(shot, false, activeMode)}
                                  disabled={repromptingShotId === shot.shot_id}
                                  className="px-2.5 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center space-x-1"
                                >
                                  {repromptingShotId === shot.shot_id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Sparkles className="w-3 h-3" />
                                  )}
                                  <span>{primaryLabel}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRePromptShot(shot, true, activeMode)}
                                  disabled={
                                    repromptingShotId === shot.shot_id || activeJob?.status === 'running'
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center space-x-1"
                                >
                                  {repromptingShotId === shot.shot_id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Wand2 className="w-3 h-3" />
                                  )}
                                  <span>Re-Prompt + เจนภาพเลย</span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Always-visible Pose / Depth Controls */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-studio-800/50">
                          <button
                            type="button"
                            onClick={() => setPosePickerShot(shot)}
                            className="flex items-center gap-1 rounded-lg border border-fuchsia-500/50 bg-fuchsia-500/15 px-2.5 py-1 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 transition"
                          >
                            <span>
                              🎭 {shot.pose_id ? 'เปลี่ยน Pose' : 'เลือก Pose'} ({shot.character_ids?.length || 0} คน)
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={autoPickingPoseId === shot.shot_id || repromptingShotId === shot.shot_id}
                            onClick={() => handleAutoPickPose(shot, true)}
                            className="flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 transition"
                          >
                            <span>
                              {autoPickingPoseId === shot.shot_id
                                ? '⏳ กำลังคัด...'
                                : `✨ Auto-Pose (${shot.character_ids?.length || 0} คน) + เขียนบท`}
                            </span>
                          </button>
                          {shot.pose_id && (
                            <button
                              type="button"
                              disabled={repromptingShotId === shot.shot_id}
                              onClick={() => handleRePromptShot(shot, false, 'pose_first')}
                              className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition"
                              title="ส่งรูปโพสนี้ให้ AI ดูก่อน → แก้บทให้ตรง → กำหนดมุมกล้อง → ใส่ตัวละคร → ใส่ฉากตอนท้าย"
                            >
                              <span>🔄 AI บรรยายตามโพสนี้</span>
                            </button>
                          )}
                          {shot.pose_id && (
                            <span className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200">
                              {shot.pose_thumb_url && (
                                <img
                                  src={shot.pose_thumb_url}
                                  alt={shot.pose_title_th || shot.pose_id}
                                  className="h-5 w-4 rounded object-cover"
                                />
                              )}
                              <span className="max-w-[140px] truncate">{shot.pose_title_th || shot.pose_id}</span>
                              <span
                                className={`rounded px-1 text-[9px] font-semibold ${
                                  shot.pose_ref_mode === 'depth'
                                    ? 'bg-sky-600/80 text-white'
                                    : 'bg-fuchsia-600/80 text-white'
                                }`}
                              >
                                {shot.pose_ref_mode === 'depth' ? 'DEPTH' : 'POSE'}
                              </span>
                            </span>
                          )}
                        </div>

                        {/* Action Footer */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 mt-auto border-t border-studio-800/70">
                          <button
                            type="button"
                            onClick={() => handleSaveShot(shot)}
                            disabled={savingShotId === shot.shot_id}
                            className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-100 text-[11px] font-semibold flex items-center space-x-1"
                          >
                            {savingShotId === shot.shot_id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Save className="w-3 h-3" />
                            )}
                            <span>บันทึก</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setRepromptOpenShotId((prev) =>
                                prev === shot.shot_id ? null : shot.shot_id
                              )
                            }
                            disabled={repromptingShotId === shot.shot_id}
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center space-x-1 transition ${
                              repromptOpenShotId === shot.shot_id
                                ? 'bg-fuchsia-600 border-fuchsia-400 text-white'
                                : 'bg-fuchsia-600/20 hover:bg-fuchsia-600/35 border-fuchsia-500/40 text-fuchsia-200'
                            }`}
                            title="ให้ AI เขียน Prompt ช็อตนี้ใหม่พร้อมระบุจุดที่อยากแก้ (เช่น แยกชุดชาย/หญิง ท่ายืน สัดส่วน)"
                          >
                            {repromptingShotId === shot.shot_id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Wand2 className="w-3 h-3" />
                            )}
                            <span>Re-Prompt</span>
                          </button>

                          {imgSrc && (
                            <button
                              type="button"
                              onClick={() => setInpaintShot(shot)}
                              className="px-2.5 py-1.5 rounded-lg bg-pink-600/20 hover:bg-pink-600/35 border border-pink-500/40 text-pink-200 text-[11px] font-semibold flex items-center space-x-1 transition"
                              title="เปิดหน้าต่างใหญ่ระบายไฮไลท์แก้เฉพาะจุด (มืองอก/เท้าเกิน/ปรับชุด) โดยคงส่วนอื่นไว้เหมือนเดิม"
                            >
                              <Paintbrush className="w-3 h-3" />
                              <span>แก้เฉพาะจุด</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={async () => {
                              const saved = await handleSaveShot(shot, true);
                              if (!saved) return;
                              await startNovelJob('gen-panels', {
                                shotId: shot.shot_id,
                                useLocationRef,
                                twoPassLocationReangle: useLocationRef && twoPassLocationReangle,
                                force: true,
                              });
                            }}
                            disabled={activeJob?.status === 'running' || savingShotId === shot.shot_id}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center space-x-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>{imgSrc ? 'Re-roll ภาพ' : 'เจนภาพนี้'}</span>
                          </button>

                          {imgSrc && (
                            <div className="flex items-center gap-1.5 ml-auto">
                              <button
                                type="button"
                                onClick={() => handleSendToVideoQueue(shot, 'turbo_fast')}
                                className="px-2.5 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-[11px] font-semibold flex items-center space-x-1"
                                title="ส่งเข้าคิว MiniMax-H3 I2V แบบเร็ว (Turbo 8 Steps · 576p · ~6 นาที)"
                              >
                                <Film className="w-3 h-3" />
                                <span>⚡ I2V 8 Steps</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSendToVideoQueue(shot, 'natural_master')}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center space-x-1"
                                title="ส่งเข้าคิว MiniMax-H3 I2V แบบละเอียดสุด (Natural Master 24 Steps · ปิด Turbo · 720p · ~18 นาที)"
                              >
                                <Film className="w-3 h-3" />
                                <span>🎬 I2V 24 Steps</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PHASE 3: Manga Page Composer */}
          {phase === 3 && (
            <MangaPageComposer
              project={currentProject}
              mediaUrl={mediaUrl}
              mediaBustVersion={mediaBustVersion}
              onNotify={onNotify}
              onRefreshProject={async () => {
                setMediaBustVersion((v) => v + 1);
                await loadProjects(true);
              }}
            />
          )}
        </>
      )}

      {/* Live Job Execution Console */}
      {activeJob && (
        <div
          ref={consoleSectionRef}
          className={`rounded-xl p-3.5 space-y-2 border transition ${
            activeJob.status === 'completed'
              ? 'bg-emerald-950/25 border-emerald-500/60 shadow-lg shadow-emerald-950/30'
              : activeJob.status === 'failed'
              ? 'bg-rose-950/25 border-rose-500/60'
              : 'bg-black/70 border-studio-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs flex-wrap gap-2">
            <div className="flex items-center space-x-2">
              {activeJob.status === 'running' ? (
                <Loader2 className="w-4 h-4 text-fuchsia-400 animate-spin" />
              ) : activeJob.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              )}
              <span className="font-bold text-white">
                Novel Pipeline [{activeJob.stage.toUpperCase()}] —{' '}
                {activeJob.status === 'completed' ? (
                  <span className="text-emerald-400">สำเร็จแล้ว (COMPLETED)</span>
                ) : activeJob.status === 'failed' ? (
                  <span className="text-rose-400">ล้มเหลว (FAILED)</span>
                ) : activeJob.status === 'cancelled' ? (
                  <span className="text-amber-300">ยกเลิกแล้ว (CANCELLED)</span>
                ) : (
                  <span className="text-fuchsia-300">กำลังทำงาน (RUNNING)</span>
                )}
              </span>
            </div>
            <div className="flex items-center space-x-2">
              <label className="flex items-center space-x-1.5 text-[11px] text-gray-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoScrollLog}
                  onChange={(e) => setAutoScrollLog(e.target.checked)}
                  className="rounded accent-fuchsia-500 w-3 h-3"
                />
                <span>เลื่อนเฉพาะในกล่อง Log</span>
              </label>
              {activeJob.status === 'running' && (
                <button
                  type="button"
                  onClick={cancelActiveJob}
                  className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold flex items-center space-x-1"
                >
                  <Square className="w-3 h-3" />
                  <span>ยกเลิก</span>
                </button>
              )}
            </div>
          </div>
          <div
            ref={logBoxRef}
            className="bg-studio-950 border border-studio-800 rounded-lg p-2.5 max-h-48 overflow-y-auto font-mono text-[11px] text-gray-300 space-y-0.5"
          >
            {activeJob.logs.map((line, i) => (
              <div key={i} className="whitespace-pre-wrap break-all">
                {line}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Persistent Floating Completion Banner (visible anywhere on page until dismissed) */}
      {jobDoneBanner && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-xl w-[92vw] rounded-2xl px-4 py-3 shadow-2xl border backdrop-blur-md flex items-center justify-between gap-3 ${
            jobDoneBanner.status === 'completed'
              ? 'bg-emerald-950/95 border-emerald-400/70 text-emerald-100'
              : jobDoneBanner.status === 'failed'
              ? 'bg-rose-950/95 border-rose-400/70 text-rose-100'
              : 'bg-amber-950/95 border-amber-400/70 text-amber-100'
          }`}
        >
          <div className="flex items-center space-x-2.5 min-w-0">
            {jobDoneBanner.status === 'completed' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">{jobDoneBanner.message}</div>
              {jobDoneBanner.status === 'completed' &&
                jobDoneBanner.stage === 'storyboard' &&
                currentProject?.storyboard?.total_shots ? (
                  <div className="text-[11px] text-emerald-300/90 mt-0.5">
                    พร้อมใช้งานแล้วทั้งหมด {currentProject.storyboard.total_shots} ช็อต
                  </div>
                ) : null}
            </div>
          </div>
          <div className="flex items-center space-x-1.5 shrink-0">
            {activeJob && (
              <button
                type="button"
                onClick={() => consoleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold transition"
              >
                ดู Log
              </button>
            )}
            <button
              type="button"
              onClick={() => setJobDoneBanner(null)}
              className="p-1 rounded-lg hover:bg-white/15 transition"
              title="ปิดการแจ้งเตือน"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Quick Refresh & Scroll-Top Bar (always reachable without scrolling up) */}
      <div className="fixed bottom-4 left-4 z-40 flex items-center space-x-2 bg-studio-900/95 border border-studio-700/90 backdrop-blur-md rounded-xl px-2.5 py-1.5 shadow-2xl">
        <button
          type="button"
          onClick={() => loadProjects(false)}
          disabled={loadingProjects}
          className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-60 text-white text-xs font-bold flex items-center space-x-1.5 transition"
          title="รีเฟรชรูปที่เจนเสร็จแล้วทันทีโดยไม่ต้องเลื่อนขึ้นบน"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
          <span>{loadingProjects ? 'กำลังอัปเดต...' : 'อัปเดตรูป'}</span>
        </button>

        {activeJob?.status === 'running' && (
          <span className="px-2 py-1 rounded-lg bg-fuchsia-500/15 border border-fuchsia-500/30 text-[11px] text-fuchsia-300 font-medium flex items-center space-x-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>{getStageLabel(activeJob.stage)}</span>
          </span>
        )}

        {activeJob?.status === 'completed' && (
          <button
            type="button"
            onClick={() => consoleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-[11px] text-emerald-300 font-bold flex items-center space-x-1 transition"
            title="คลิกเพื่อเลื่อนไปดู Log ที่เสร็จแล้ว"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>{getStageLabel(activeJob.stage)} เสร็จแล้ว</span>
          </button>
        )}

        {activeJob?.status === 'failed' && (
          <button
            type="button"
            onClick={() => consoleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-[11px] text-rose-300 font-bold flex items-center space-x-1 transition"
            title="คลิกเพื่อดูข้อผิดพลาดใน Log"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            <span>{getStageLabel(activeJob.stage)} ล้มเหลว</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="p-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 hover:text-white transition"
          title="เลื่อนขึ้นบนสุด"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
      </div>

      {/* Lightbox Modal */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="max-w-5xl max-h-[92vh] flex flex-col items-center space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between w-full text-white text-xs">
              <span className="font-bold">{lightboxUrl.title}</span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="p-1.5 rounded-lg bg-studio-800 hover:bg-studio-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxUrl.url}
              alt={lightboxUrl.title}
              className="max-h-[85vh] w-auto rounded-xl border border-studio-700 shadow-2xl"
            />
          </div>
        </div>
      )}
      {posePickerShot && (
        <PosePickerModal
          open={Boolean(posePickerShot)}
          initialPoseId={posePickerShot.pose_id}
          initialMode={posePickerShot.pose_ref_mode || 'image'}
          defaultPersonCount={posePickerShot.character_ids?.length || 1}
          defaultAutoDescribe={true}
          onClose={() => setPosePickerShot(null)}
          onSelect={async (pose: PoseLibraryItem, mode: 'image' | 'depth', autoDescribe: boolean) => {
            const targetShot = posePickerShot;
            const updated: NovelShot = {
              ...targetShot,
              pose_id: pose.id,
              pose_ref_mode: mode,
              pose_title_th: pose.title_th,
              pose_thumb_url: mode === 'depth' && pose.has_depth ? pose.depth_url : pose.thumb_url,
              pose_image_rel: pose.image_rel,
              pose_depth_rel: pose.depth_rel,
            };
            await handleSaveShot(updated, false);
            setRepromptModeByShot((prev) => ({ ...prev, [targetShot.shot_id]: 'pose_first' }));
            if (autoDescribe) {
              await handleRePromptShot(updated, false, 'pose_first');
            }
          }}
          onClear={() => {
            const updated: NovelShot = {
              ...posePickerShot,
              pose_id: null,
              pose_ref_mode: null,
              pose_title_th: null,
              pose_thumb_url: null,
              pose_image_rel: null,
              pose_depth_rel: null,
            };
            handleSaveShot(updated, false);
          }}
        />
      )}
      {inpaintShot && currentProject && (() => {
        const ipFname = `shot_${String(inpaintShot.shot_id).padStart(3, '0')}.png`;
        const ipMeta = currentProject.files.panels[ipFname];
        const ipUrl = ipMeta
          ? mediaUrl(
              inpaintShot.panel_image_rel || `storyboard/panels/${ipFname}`,
              ipMeta.mtimeMs + mediaBustVersion
            )
          : '';
        if (!ipUrl) return null;
        return (
          <PanelInpaintModal
            open={Boolean(inpaintShot)}
            projectSlug={currentProject.slug}
            shot={inpaintShot}
            imageUrl={ipUrl}
            llmUrl={connection.llmUrl}
            llmModel={connection.llmModel}
            llmApiKey={connection.llmApiKey}
            onClose={() => setInpaintShot(null)}
            onNotify={onNotify}
            onCommitted={async (updatedShot) => {
              setShotDrafts((prev) => ({
                ...prev,
                [updatedShot.shot_id]: updatedShot,
              }));
              setMediaBustVersion((v) => v + 1);
              await loadProjects(true);
            }}
          />
        );
      })()}
    </div>
  );
};
