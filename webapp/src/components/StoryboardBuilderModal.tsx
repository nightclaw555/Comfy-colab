'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  BookOpen,
  Sparkles,
  Loader2,
  Upload,
  Eye,
  RefreshCw,
  Trash2,
  Save,
  Send,
  AlertCircle,
  Check,
  Languages,
} from 'lucide-react';
import {
  LlmProviderMode,
  MangaSubStyle,
  NsfwImageEngine,
  PromptConfig,
  PromptIntensity,
  PromptLighting,
  PromptPlusStyle,
  QueueItem,
  SavedPromptEntry,
  StoryboardPanel,
  StoryboardPromptFormat,
  TaskMode,
} from '../types';
import {
  buildSinglePanelRegenMessages,
  buildStoryboardMessages,
  callPromptPlusLlm,
  DEFAULT_OLLAMA_MODEL,
  extractMotionOnlyFromSixSection,
  formatColabModelLabel,
  formatOllamaModelLabel,
  modelSupportsVision,
  OPENROUTER_PRESET_MODELS,
  parseStoryboardResponse,
  resizeImageDataUrl,
  stripThinkingAndExtractJson,
} from '../lib/promptPlus';
import { containsThai, translateBatchLightweight } from '../lib/lightTranslate';
import { BilingualPromptField } from './BilingualPromptField';

type PanelThaiField = 'visualPrompt' | 'motionPrompt' | 'audioPrompt';

interface StoryboardBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey?: string;
  llmModel?: string;
  ollamaModels?: string[];
  isLlmConnected: boolean;
  llmVisionEnabled?: boolean;
  onSwitchLlmMode: (mode: LlmProviderMode) => void;
  onChangeLlmModel: (model: string) => void;
  initialEntry?: SavedPromptEntry | null;
  onSaveToVault: (entry: SavedPromptEntry) => void;
  onEnqueueItems: (items: QueueItem[]) => void;
}

const STORYBOARD_RES_OPTIONS = [
  { label: '📱 แนวตั้ง Webtoon / NSFW (864×1536)', w: 864, h: 1536, ratio: '9:16' as const },
  { label: '🖥️ แนวนอน Manga / Cinema (1536×864)', w: 1536, h: 864, ratio: '16:9' as const },
  { label: '⬜ จัตุรัส Square (1280×1280)', w: 1280, h: 1280, ratio: '1:1' as const },
  { label: '🎬 วิดีโอแนวตั้ง 720p Natural (704×1248)', w: 704, h: 1248, ratio: '9:16' as const },
  { label: '🎬 วิดีโอแนวนอน 16:9 720p (1248×704)', w: 1248, h: 704, ratio: '16:9' as const },
];

export const StoryboardBuilderModal: React.FC<StoryboardBuilderModalProps> = ({
  isOpen,
  onClose,
  llmUrl,
  llmProviderMode,
  llmApiKey,
  llmModel,
  ollamaModels,
  isLlmConnected,
  llmVisionEnabled = true,
  onSwitchLlmMode,
  onChangeLlmModel,
  initialEntry,
  onSaveToVault,
  onEnqueueItems,
}) => {
  const [title, setTitle] = useState('My Manga / Storyboard');
  const [thaiPlot, setThaiPlot] = useState('');
  const [panelCount, setPanelCount] = useState<number>(6);
  const [style, setStyle] = useState<PromptPlusStyle>('manga_comic');
  const [mangaSubStyle, setMangaSubStyle] = useState<MangaSubStyle>('webtoon_color');
  const [intensity, setIntensity] = useState<PromptIntensity>('sensual');
  const [lighting, setLighting] = useState<PromptLighting>('auto');
  const [promptFormat, setPromptFormat] = useState<StoryboardPromptFormat>('six_section');
  const [videoDispatchMode, setVideoDispatchMode] = useState<'i2v_motion_only' | 'r2v_six_section'>(
    'i2v_motion_only'
  );
  const [targetTaskMode, setTargetTaskMode] = useState<TaskMode>('nsfw_image');
  const [nsfwEngine, setNsfwEngine] = useState<NsfwImageEngine>('qwen21_uncensored');
  const [resIdx, setResIdx] = useState(0);

  const [refImagePreview, setRefImagePreview] = useState<string | null>(null);
  const [refImageFilename, setRefImageFilename] = useState<string>('');
  const [useVision, setUseVision] = useState<boolean>(true);

  const [characterBible, setCharacterBible] = useState('');
  const [panels, setPanels] = useState<StoryboardPanel[]>([]);
  const [panelThaiDrafts, setPanelThaiDrafts] = useState<
    Record<number, Partial<Record<PanelThaiField, string>>>
  >({});
  const [isBatchTranslating, setIsBatchTranslating] = useState(false);
  const [batchTranslateProgress, setBatchTranslateProgress] = useState('');
  const [isEnqueuing, setIsEnqueuing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [regenIdx, setRegenIdx] = useState<number | null>(null);
  const [streamPreview, setStreamPreview] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    if (initialEntry && initialEntry.kind === 'storyboard') {
      setTitle(initialEntry.title || 'Loaded Storyboard');
      setThaiPlot(initialEntry.inputThai || '');
      setStyle(initialEntry.style || 'manga_comic');
      setCharacterBible(initialEntry.characterBible || '');
      setPanels(initialEntry.panels || []);
      setPanelThaiDrafts({});
      if (initialEntry.promptFormat) {
        setPromptFormat(initialEntry.promptFormat);
      } else if (initialEntry.panels?.some((p) => p.motionPrompt?.trim())) {
        setPromptFormat('six_section');
      }
      if (initialEntry.targetTaskMode) setTargetTaskMode(initialEntry.targetTaskMode);
    }
  }, [initialEntry]);

  if (!isOpen) return null;

  const isVideoTarget =
    targetTaskMode === 'tiktok' || targetTaskMode === 'nsfw_motion' || targetTaskMode === 'music_video';

  const handleStyleSelect = (newStyle: PromptPlusStyle) => {
    setStyle(newStyle);
    if (newStyle === 'cinematic_video' || newStyle === 'candid_natural_video') {
      setTargetTaskMode(intensity === 'sfw' ? 'tiktok' : 'nsfw_motion');
      setResIdx(3);
      if (newStyle === 'candid_natural_video' && lighting === 'auto') {
        setLighting('everyday_indoor');
      }
    } else if (newStyle === 'image_4k' || newStyle === 'candid_natural_photo') {
      setTargetTaskMode('image_gen');
      setResIdx(0);
      if (newStyle === 'candid_natural_photo' && lighting === 'auto') {
        setLighting('everyday_indoor');
      }
    } else {
      setTargetTaskMode('nsfw_image');
      setResIdx(0);
    }
  };

  const handleRefUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRefImageFilename(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      setRefImagePreview(ev.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  const canUseVision = modelSupportsVision(llmProviderMode, llmModel, llmVisionEnabled);

  const handleGenerateStoryboard = async () => {
    if (!thaiPlot.trim()) {
      setErrorMsg('กรุณาพิมพ์พล็อตเรื่องหรือเหตุการณ์คร่าวๆ ภาษาไทยก่อนครับ');
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);
    setStreamPreview('');

    try {
      let visionImg: string | undefined = undefined;
      if (useVision && refImagePreview && canUseVision) {
        visionImg = await resizeImageDataUrl(refImagePreview, 768, 0.82);
      }

      const messages = buildStoryboardMessages({
        thaiPlot,
        panelCount,
        style,
        intensity,
        lighting,
        mangaSubStyle: style === 'manga_comic' ? mangaSubStyle : undefined,
        taskMode: targetTaskMode,
        nsfwImageEngine: nsfwEngine,
        promptFormat,
        hasReferenceImage: Boolean(refImagePreview),
        referenceImageBase64: visionImg,
        useVision: Boolean(visionImg),
        existingCharacterBible: characterBible.trim() || undefined,
      });

      const rawOutput = await callPromptPlusLlm(
        llmUrl,
        {
          messages,
          model: llmModel,
          apiKey: llmApiKey,
          temperature: 0.72,
          top_p: 0.9,
          max_tokens: Math.min(
            8000,
            950 + panelCount * (promptFormat === 'six_section' ? 580 : 460)
          ),
          reasoning_effort: 'low',
        },
        (partial) => setStreamPreview(partial)
      );

      const result = parseStoryboardResponse(rawOutput, thaiPlot.slice(0, 50));
      setTitle(result.title);
      setCharacterBible(result.characterBible);
      setPanels(result.panels);
      setPanelThaiDrafts({});
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถสร้าง Storyboard ได้');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRegenPanel = async (idx: number) => {
    const targetPanel = panels[idx];
    if (!targetPanel) return;
    const tweakNote = window.prompt(
      `ระบุสิ่งที่อยากปรับในช่องที่ #${targetPanel.panelNumber} (ปล่อยว่างเพื่อสุ่มปรับปรุงให้ดีขึ้น):`,
      ''
    );
    if (tweakNote === null) return;

    setRegenIdx(idx);
    setErrorMsg(null);
    try {
      const messages = buildSinglePanelRegenMessages({
        characterBible,
        panel: targetPanel,
        tweakNoteThai: tweakNote.trim() || undefined,
        style,
        intensity,
        mangaSubStyle: style === 'manga_comic' ? mangaSubStyle : undefined,
        promptFormat,
        hasReferenceImage: Boolean(refImagePreview),
        taskMode: targetTaskMode,
        nsfwImageEngine: nsfwEngine,
      });

      const rawOutput = await callPromptPlusLlm(llmUrl, {
        messages,
        model: llmModel,
        apiKey: llmApiKey,
        temperature: 0.78,
        max_tokens: 1600,
        reasoning_effort: 'off',
      });

      const parsed = stripThinkingAndExtractJson<Partial<StoryboardPanel>>(rawOutput);
      if (!parsed || !parsed.visualPrompt) {
        throw new Error('โมเดลส่งข้อมูลช่องใหม่ไม่สมบูรณ์');
      }

      setPanels((prev) =>
        prev.map((p, i) =>
          i === idx
            ? {
                ...p,
                title: parsed.title || p.title,
                thaiSummary: parsed.thaiSummary || p.thaiSummary,
                shotType: parsed.shotType || p.shotType,
                mood: parsed.mood || p.mood,
                visualPrompt: parsed.visualPrompt || p.visualPrompt,
                motionPrompt: parsed.motionPrompt ?? p.motionPrompt,
                audioPrompt: parsed.audioPrompt ?? p.audioPrompt,
                negativePrompt: parsed.negativePrompt || p.negativePrompt,
              }
            : p
        )
      );
      setPanelThaiDrafts((prev) => {
        if (!prev[idx]) return prev;
        const next = { ...prev };
        delete next[idx];
        return next;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถเขียนช่องนี้ใหม่ได้');
    } finally {
      setRegenIdx(null);
    }
  };

  const updatePanelField = (idx: number, field: keyof StoryboardPanel, value: string) => {
    setPanels((prev) => prev.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));
  };

  const setPanelFieldThaiDraft = (
    idx: number,
    field: PanelThaiField,
    draft: string | undefined
  ) => {
    setPanelThaiDrafts((prev) => {
      const curr = { ...(prev[idx] || {}) };
      if (draft === undefined) {
        delete curr[field];
      } else {
        curr[field] = draft;
      }
      if (Object.keys(curr).length === 0) {
        const next = { ...prev };
        delete next[idx];
        return next;
      }
      return { ...prev, [idx]: curr };
    });
  };

  const handleDeletePanel = (idx: number) => {
    setPanels((prev) => prev.filter((_, i) => i !== idx));
    setPanelThaiDrafts((prev) => {
      const next: Record<number, Partial<Record<PanelThaiField, string>>> = {};
      Object.entries(prev).forEach(([k, v]) => {
        const ki = Number(k);
        if (ki < idx) next[ki] = v;
        else if (ki > idx) next[ki - 1] = v;
      });
      return next;
    });
  };

  const activeThaiDraftCount = Object.keys(panelThaiDrafts).length;
  const anyPanelNeedsEnTranslation =
    activeThaiDraftCount > 0 ||
    panels.some(
      (p) =>
        containsThai(p.visualPrompt) ||
        containsThai(p.motionPrompt) ||
        (isVideoTarget && containsThai(p.audioPrompt))
    );

  const handleTranslateAllPanelsToThai = async () => {
    if (panels.length === 0 || isBatchTranslating) return;
    setErrorMsg(null);
    setIsBatchTranslating(true);
    try {
      const nextDrafts: Record<number, Partial<Record<PanelThaiField, string>>> = {
        ...panelThaiDrafts,
      };
      for (let i = 0; i < panels.length; i++) {
        const p = panels[i];
        setBatchTranslateProgress(`กำลังแปลช่องที่ ${i + 1}/${panels.length} เป็นไทย...`);
        const fields: PanelThaiField[] = [];
        const texts: string[] = [];
        if (p.visualPrompt?.trim() && nextDrafts[i]?.visualPrompt === undefined) {
          fields.push('visualPrompt');
          texts.push(p.visualPrompt);
        }
        if (p.motionPrompt?.trim() && nextDrafts[i]?.motionPrompt === undefined) {
          fields.push('motionPrompt');
          texts.push(p.motionPrompt);
        }
        if (isVideoTarget && p.audioPrompt?.trim() && nextDrafts[i]?.audioPrompt === undefined) {
          fields.push('audioPrompt');
          texts.push(p.audioPrompt);
        }
        if (fields.length === 0) continue;
        const translated = await translateBatchLightweight(texts, 'en2th');
        const entry = { ...(nextDrafts[i] || {}) };
        fields.forEach((f, fi) => {
          entry[f] = translated[fi] ?? texts[fi];
        });
        nextDrafts[i] = entry;
        setPanelThaiDrafts({ ...nextDrafts });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'แปลเป็นภาษาไทยไม่สำเร็จ');
    } finally {
      setIsBatchTranslating(false);
      setBatchTranslateProgress('');
    }
  };

  const resolveAllPanelsToEnglish = async (): Promise<StoryboardPanel[]> => {
    const resolved = panels.map((p) => ({ ...p }));
    let changed = false;

    for (let i = 0; i < resolved.length; i++) {
      const drafts = panelThaiDrafts[i] || {};
      const fields: PanelThaiField[] = [];
      const texts: string[] = [];

      if (drafts.visualPrompt !== undefined) {
        fields.push('visualPrompt');
        texts.push(drafts.visualPrompt);
      } else if (containsThai(resolved[i].visualPrompt)) {
        fields.push('visualPrompt');
        texts.push(resolved[i].visualPrompt);
      }

      if (drafts.motionPrompt !== undefined) {
        fields.push('motionPrompt');
        texts.push(drafts.motionPrompt);
      } else if (containsThai(resolved[i].motionPrompt)) {
        fields.push('motionPrompt');
        texts.push(resolved[i].motionPrompt || '');
      }

      if (isVideoTarget) {
        if (drafts.audioPrompt !== undefined) {
          fields.push('audioPrompt');
          texts.push(drafts.audioPrompt);
        } else if (containsThai(resolved[i].audioPrompt)) {
          fields.push('audioPrompt');
          texts.push(resolved[i].audioPrompt || '');
        }
      }

      if (fields.length === 0) continue;
      changed = true;
      setBatchTranslateProgress(`กำลังแปลช่องที่ ${i + 1}/${resolved.length} กลับเป็น EN...`);
      const translated = await translateBatchLightweight(texts, 'th2en');
      fields.forEach((f, fi) => {
        resolved[i][f] = translated[fi] ?? texts[fi];
      });
    }

    if (changed) {
      setPanels(resolved);
      setPanelThaiDrafts({});
    }
    return resolved;
  };

  const handleTranslateAllPanelsBackToEn = async () => {
    if (panels.length === 0 || isBatchTranslating) return;
    setErrorMsg(null);
    setIsBatchTranslating(true);
    try {
      await resolveAllPanelsToEnglish();
    } catch (err: any) {
      setErrorMsg(err?.message || 'แปลกลับเป็นภาษาอังกฤษไม่สำเร็จ');
    } finally {
      setIsBatchTranslating(false);
      setBatchTranslateProgress('');
    }
  };

  const handleSaveVault = async () => {
    if (panels.length === 0 || isBatchTranslating || isEnqueuing) return;
    setErrorMsg(null);
    let finalPanels = panels;
    if (anyPanelNeedsEnTranslation) {
      setIsBatchTranslating(true);
      try {
        finalPanels = await resolveAllPanelsToEnglish();
      } catch (err: any) {
        setErrorMsg(err?.message || 'แปลกลับเป็นภาษาอังกฤษก่อนบันทึกไม่สำเร็จ');
        return;
      } finally {
        setIsBatchTranslating(false);
        setBatchTranslateProgress('');
      }
    }
    const now = Date.now();
    const entry: SavedPromptEntry = {
      id: `sb_${now}_${Math.random().toString(36).slice(2, 7)}`,
      title: title || thaiPlot.slice(0, 50) || 'Storyboard',
      createdAt: now,
      updatedAt: now,
      kind: 'storyboard',
      style,
      inputThai: thaiPlot,
      expandedPrompt: finalPanels.map((p) => `[Panel ${p.panelNumber}] ${p.visualPrompt}`).join('\n\n'),
      characterBible,
      panels: finalPanels,
      promptFormat,
      targetTaskMode,
      referenceImageFilename: refImageFilename || undefined,
    };
    onSaveToVault(entry);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const handleSendAllToQueue = async () => {
    if (panels.length === 0 || isEnqueuing || isBatchTranslating) return;
    setErrorMsg(null);
    let finalPanels = panels;
    if (anyPanelNeedsEnTranslation) {
      setIsEnqueuing(true);
      try {
        finalPanels = await resolveAllPanelsToEnglish();
      } catch (err: any) {
        setErrorMsg(err?.message || 'แปลกลับเป็นภาษาอังกฤษก่อนส่งเข้าคิวไม่สำเร็จ');
        setIsEnqueuing(false);
        setBatchTranslateProgress('');
        return;
      } finally {
        setBatchTranslateProgress('');
      }
    }
    const resPreset = STORYBOARD_RES_OPTIONS[resIdx] || STORYBOARD_RES_OPTIONS[0];
    const now = Date.now();
    const groupId = `sb_group_${now}`;

    const items: QueueItem[] = finalPanels.map((panel, idx) => {
      const hasRef = Boolean(refImagePreview);
      const isQwenNsfw = targetTaskMode === 'nsfw_image' && nsfwEngine === 'qwen21_uncensored';
      const isImage = targetTaskMode === 'image_gen' || targetTaskMode === 'nsfw_image';
      const useMotionOnlyI2v =
        isVideoTarget && videoDispatchMode === 'i2v_motion_only';
      const extractedMotion =
        panel.motionPrompt?.trim() || extractMotionOnlyFromSixSection(panel.visualPrompt);

      let promptText =
        useMotionOnlyI2v && extractedMotion ? extractedMotion : panel.visualPrompt;

      if (hasRef && isQwenNsfw && !promptText.includes('<image1>')) {
        promptText = `Using <image1> as the character reference, ${promptText}`;
      } else if (hasRef && !isQwenNsfw && isImage && !promptText.includes('<Picture 1>')) {
        promptText = `Edit <Picture 1> ${promptText}`;
      } else if (
        hasRef &&
        isVideoTarget &&
        videoDispatchMode === 'r2v_six_section' &&
        !promptText.includes('<Picture 1>')
      ) {
        promptText = `Use <Picture 1> as the character reference.\n\n${promptText}`;
      }

      const videoDims =
        resPreset.ratio === '9:16'
          ? { w: 704, h: 1248 }
          : resPreset.ratio === '1:1'
          ? { w: 896, h: 896 }
          : { w: 1248, h: 704 };

      const config: PromptConfig = {
        taskMode: targetTaskMode,
        modelEngine: targetTaskMode,
        mode: isImage ? (hasRef ? 'i2i' : 't2i') : hasRef ? 'i2v' : 't2v',
        imagePrecision: 'auto',
        nsfwImageEngine: targetTaskMode === 'nsfw_image' ? nsfwEngine : undefined,
        qwenRefMode: isQwenNsfw && hasRef ? 'vision_ref' : undefined,
        videoQualityProfile: isVideoTarget ? 'natural_master' : undefined,
        videoRefMode: isVideoTarget
          ? videoDispatchMode === 'r2v_six_section' && hasRef
            ? 'r2v_character_ref'
            : 'i2v_first_frame'
          : undefined,
        positivePrompt: promptText,
        audioPrompt: isVideoTarget ? panel.audioPrompt || '' : '',
        negativePrompt:
          panel.negativePrompt ||
          'blur, low quality, bad anatomy, extra limbs, distorted face, watermark, plastic skin',
        aspectRatio: resPreset.ratio,
        width: isVideoTarget
          ? videoDims.w
          : targetTaskMode === 'image_gen'
          ? resPreset.w * 2
          : resPreset.w,
        height: isVideoTarget
          ? videoDims.h
          : targetTaskMode === 'image_gen'
          ? resPreset.h * 2
          : resPreset.h,
        frames: isImage ? 1 : 124,
        steps: isVideoTarget ? 24 : targetTaskMode === 'image_gen' ? 6 : 8,
        cfg: 1.0,
        seed: Math.floor(Math.random() * 9007199254740991),
        randomizeSeed: true,
        turboLoraStrength: isVideoTarget ? 0 : 1.0,
        uncensoredLoraStrength: targetTaskMode === 'nsfw_motion' ? 0.5 : 0.85,
        inputImageBase64: refImagePreview || undefined,
        inputImageFilename: refImageFilename || undefined,
        originalThaiPrompt: `[ช่อง #${panel.panelNumber}] ${panel.thaiSummary || panel.title}`,
        storyGroupId: isVideoTarget ? groupId : undefined,
        segmentCount: isVideoTarget ? finalPanels.length : undefined,
        currentSegmentIndex: isVideoTarget ? idx + 1 : undefined,
      };

      return {
        id: `sbjob_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now + idx,
        config,
        status: 'pending',
      };
    });

    setIsEnqueuing(false);
    onEnqueueItems(items);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="bg-studio-900 border border-studio-700 w-full max-w-6xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-studio-800 bg-studio-950/80">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-fuchsia-600 to-indigo-600 flex items-center justify-center">
              <BookOpen className="w-4 h-4 text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
                <span>AI Storyboard &amp; Manga Director</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] border ${
                    isLlmConnected
                      ? llmProviderMode === 'ollama_local' || llmProviderMode === 'colab_local'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30'
                      : 'bg-studio-850 text-gray-400 border-studio-700'
                  }`}
                >
                  {llmProviderMode === 'ollama_local'
                    ? isLlmConnected
                      ? `🦙 Ollama: ${formatOllamaModelLabel(llmModel)}`
                      : '🦙 Ollama Offline'
                    : llmProviderMode === 'openrouter'
                    ? isLlmConnected
                      ? '⚡ OpenRouter API'
                      : '⚡ ใส่ Key ใน Settings'
                    : isLlmConnected
                    ? '🖥️ Qwen4 Colab Online'
                    : '🖥️ Colab Offline'}
                </span>
              </h3>
              <p className="text-[11px] text-gray-400">
                พิมพ์พล็อตเรื่องสั้นๆ ให้ AI แตกเป็นช่องการ์ตูน/มังงะ/NSFW พร้อมล็อกหน้าตาตัวละคร แล้วส่งเข้าคิว L4 รวดเดียว
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center space-x-1 bg-studio-900 p-1 rounded-lg border border-studio-800 text-[11px]">
              <button
                type="button"
                onClick={() => onSwitchLlmMode('colab_local')}
                className={`px-2 py-1 rounded font-semibold transition ${
                  llmProviderMode === 'colab_local' ? 'bg-fuchsia-600 text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                🖥️ {llmProviderMode === 'colab_local' && llmModel ? formatColabModelLabel(llmModel) : 'Colab LLM'}
              </button>
              <button
                type="button"
                onClick={() => onSwitchLlmMode('ollama_local')}
                className={`px-2 py-1 rounded font-semibold transition ${
                  llmProviderMode === 'ollama_local' ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                🦙 Gemma 4 Local
              </button>
              <button
                type="button"
                onClick={() => onSwitchLlmMode('openrouter')}
                className={`px-2 py-1 rounded font-semibold transition ${
                  llmProviderMode === 'openrouter' ? 'bg-cyan-600 text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                ⚡ OpenRouter API
              </button>
            </div>

            {llmProviderMode === 'ollama_local' && (
              <select
                value={llmModel || DEFAULT_OLLAMA_MODEL}
                onChange={(e) => onChangeLlmModel(e.target.value)}
                title={llmModel || DEFAULT_OLLAMA_MODEL}
                className="bg-studio-900 border border-emerald-700/60 rounded-lg px-2 py-1 text-[11px] text-emerald-100 font-medium max-w-[210px]"
              >
                {(ollamaModels && ollamaModels.length > 0
                  ? ollamaModels
                  : [llmModel || DEFAULT_OLLAMA_MODEL]
                ).map((m) => (
                  <option key={m} value={m} title={m}>
                    {formatOllamaModelLabel(m)}
                  </option>
                ))}
              </select>
            )}

            {llmProviderMode === 'openrouter' && (
              <select
                value={
                  OPENROUTER_PRESET_MODELS.some((m) => m.id === llmModel)
                    ? llmModel
                    : OPENROUTER_PRESET_MODELS[0].id
                }
                onChange={(e) => onChangeLlmModel(e.target.value)}
                className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-cyan-100 max-w-[200px]"
              >
                {OPENROUTER_PRESET_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-studio-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Setup Controls Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-200 mb-1">
                  1. พล็อตเรื่อง / เนื้อหาที่ต้องการสร้าง (ภาษาไทย)
                </label>
                <textarea
                  rows={4}
                  value={thaiPlot}
                  onChange={(e) => setThaiPlot(e.target.value)}
                  placeholder="เช่น: ช่อง 1 หญิงสาวผมยาวสีดำในชุดราตรีสีแดงเดินเข้าห้องพักหรูคืนฝนตก แสงนีออนจากหน้าต่าง... ช่อง 2 เธอหันมามองกล้องด้วยสายตาเย้ายวน... ช่อง 3 ..."
                  className="w-full rounded-xl bg-studio-950 border border-studio-800 focus:border-fuchsia-500 p-3 text-xs text-gray-100 leading-relaxed focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">สไตล์งาน</label>
                  <select
                    value={style}
                    onChange={(e) => handleStyleSelect(e.target.value as PromptPlusStyle)}
                    className="w-full bg-studio-950 border border-studio-800 rounded-lg px-2.5 py-1.5 text-white text-xs"
                  >
                    <option value="candid_natural_video">📱 วิดีโอธรรมชาติ (ขยับทั้งตัว)</option>
                    <option value="candid_natural_photo">📷 ภาพธรรมชาติ (Keyframe)</option>
                    <option value="manga_comic">📖 มังงะ / เว็บตูน</option>
                    <option value="nsfw_photo">🔞 NSFW สมจริง</option>
                    <option value="cinematic_video">🎬 วิดีโอ Cinematic หลายช็อต</option>
                    <option value="image_4k">💎 ภาพนิ่ง 4K</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">จำนวนช่อง</label>
                  <select
                    value={panelCount}
                    onChange={(e) => setPanelCount(Number(e.target.value))}
                    className="w-full bg-studio-950 border border-studio-800 rounded-lg px-2.5 py-1.5 text-white text-xs"
                  >
                    {[4, 6, 8, 12, 16, 24].map((n) => (
                      <option key={n} value={n}>
                        {n} ช่อง / ภาพ
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">ระดับเนื้อหา</label>
                  <select
                    value={intensity}
                    onChange={(e) => setIntensity(e.target.value as PromptIntensity)}
                    className="w-full bg-studio-950 border border-studio-800 rounded-lg px-2.5 py-1.5 text-white text-xs"
                  >
                    <option value="sfw">SFW ปกติ</option>
                    <option value="sensual">Sensual</option>
                    <option value="explicit">Explicit 18+</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">โทนแสงหลัก</label>
                  <select
                    value={lighting}
                    onChange={(e) => setLighting(e.target.value as PromptLighting)}
                    className="w-full bg-studio-950 border border-studio-800 rounded-lg px-2.5 py-1.5 text-white text-xs"
                  >
                    <option value="auto">Auto</option>
                    <option value="everyday_indoor">Everyday Indoor (สีธรรมดา)</option>
                    <option value="natural">Natural</option>
                    <option value="golden_hour">Golden Hour</option>
                    <option value="neon_night">Neon Night</option>
                    <option value="chiaroscuro">Chiaroscuro</option>
                    <option value="studio_softbox">Studio Softbox</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 bg-studio-950/60 border border-studio-800 rounded-xl px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-gray-400 font-semibold">โครงสร้าง Prompt:</span>
                  <button
                    type="button"
                    onClick={() => setPromptFormat('six_section')}
                    className={`px-2.5 py-1 rounded-lg border font-semibold transition ${
                      promptFormat === 'six_section'
                        ? 'bg-fuchsia-600/30 border-fuchsia-400 text-fuchsia-100'
                        : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    🧩 6-Section (Hybrid + I2V Motion)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptFormat('prose')}
                    className={`px-2.5 py-1 rounded-lg border font-semibold transition ${
                      promptFormat === 'prose'
                        ? 'bg-indigo-600/30 border-indigo-400 text-indigo-100'
                        : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    📝 Prose ปกติ
                  </button>
                </div>
                <span className="text-[10px] text-gray-400">
                  {promptFormat === 'six_section'
                    ? 'คุม Subject/Outfit/Setting/Lighting/Camera คงที่ + แยก motionPrompt สำหรับ I2V'
                    : 'บรรยายย่อหน้าต่อเนื่องแบบเดิม'}
                </span>
              </div>

              {style === 'manga_comic' && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-gray-400">ลายเส้นการ์ตูน:</span>
                  {(
                    [
                      { id: 'webtoon_color', label: 'Webtoon สีเต็ม' },
                      { id: 'seinen_bw', label: 'มังงะขาวดำ Seinen' },
                      { id: 'anime_25d', label: 'Anime 2.5D' },
                      { id: 'dark_fantasy_comic', label: 'Dark Fantasy' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMangaSubStyle(m.id)}
                      className={`px-2.5 py-1 rounded-lg border transition ${
                        mangaSubStyle === m.id
                          ? 'bg-indigo-600/30 border-indigo-400 text-white font-semibold'
                          : 'bg-studio-950 border-studio-800 text-gray-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Target Engine, Resolution & Reference Character */}
            <div className="lg:col-span-5 bg-studio-950/70 border border-studio-800 rounded-xl p-3.5 space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">Engine เรนเดอร์ L4 24GB</label>
                  <select
                    value={targetTaskMode}
                    onChange={(e) => setTargetTaskMode(e.target.value as TaskMode)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white text-xs"
                  >
                    <option value="nsfw_image">🔞 Qwen 2.1 / MiniMax NSFW</option>
                    <option value="image_gen">💎 MiniMax 4K Image</option>
                    <option value="nsfw_motion">💃 Video Motion</option>
                    <option value="tiktok">📱 TikTok Video</option>
                    <option value="music_video">🎵 Music Video</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">ขนาดภาพ / สัดส่วน</label>
                  <select
                    value={resIdx}
                    onChange={(e) => setResIdx(Number(e.target.value))}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white text-xs"
                  >
                    {STORYBOARD_RES_OPTIONS.map((r, i) => (
                      <option key={r.label} value={i}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {targetTaskMode === 'nsfw_image' && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-gray-400">NSFW Image Model:</span>
                  <select
                    value={nsfwEngine}
                    onChange={(e) => setNsfwEngine(e.target.value as NsfwImageEngine)}
                    className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-rose-200"
                  >
                    <option value="qwen21_uncensored">Qwen-Image 2.1 Uncensored (แนะนำ)</option>
                    <option value="minimax_4k_nsfw">MiniMax 4K + MysticXXX</option>
                  </select>
                </div>
              )}

              {isVideoTarget && (
                <div className="space-y-1 text-[11px] bg-studio-900/70 border border-studio-800 rounded-lg p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-300 font-semibold">ส่งเข้าคิววิดีโอแบบ:</span>
                    <select
                      value={videoDispatchMode}
                      onChange={(e) =>
                        setVideoDispatchMode(
                          e.target.value as 'i2v_motion_only' | 'r2v_six_section'
                        )
                      }
                      className="bg-studio-950 border border-studio-700 rounded-lg px-2 py-1 text-emerald-200 max-w-[230px]"
                    >
                      <option value="i2v_motion_only">
                        🔒 I2V (เฉพาะ Motion ไม่ซ้ำฉากเดิม)
                      </option>
                      <option value="r2v_six_section">
                        🧩 R2V / T2V (ส่ง 6-Section เต็ม)
                      </option>
                    </select>
                  </div>
                  <p className="text-[10px] text-gray-400">
                    {videoDispatchMode === 'i2v_motion_only'
                      ? 'เหมาะกับภาพ Keyframe ที่ล็อกเฟรมแรกแล้ว: ส่งเฉพาะ Motion & Physics เพื่อไม่ให้ฉาก/แสงดริฟต์'
                      : 'เหมาะกับงาน R2V / Tela Motion Ref หรือ T2V: ส่งครบทั้ง 6 ส่วนเพื่อคุมตัวละคร/ชุด/ฉาก/มุมกล้อง'}
                  </p>
                </div>
              )}

              {/* Optional Character Anchor Image */}
              <div className="border-t border-studio-800 pt-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-gray-200">
                    รูปตัวละครหลัก (ล็อกหน้าทุกช่อง - ไม่บังคับ)
                  </span>
                  {refImagePreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setRefImagePreview(null);
                        setRefImageFilename('');
                      }}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      ลบรูป
                    </button>
                  )}
                </div>

                {refImagePreview ? (
                  <div className="flex items-center space-x-3 bg-studio-900 p-2 rounded-lg border border-emerald-500/40">
                    <img
                      src={refImagePreview}
                      alt="Character Anchor"
                      className="w-12 h-12 rounded-lg object-cover border border-studio-700"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-emerald-300 truncate">
                        {refImageFilename}
                      </div>
                      <label
                        className={`flex items-center space-x-1 text-[10px] mt-1 ${
                          canUseVision ? 'text-amber-300 cursor-pointer' : 'text-gray-500 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={canUseVision && useVision}
                          disabled={!canUseVision}
                          onChange={(e) => setUseVision(e.target.checked)}
                          className="accent-amber-400"
                        />
                        <Eye className="w-3 h-3" />
                        <span>
                          {canUseVision
                            ? 'ให้ AI วิเคราะห์หน้าตา/ชุดจากรูปนี้'
                            : 'โมเดลนี้ไม่รองรับ Vision (เลือก Qwen4 Vision หรือ Colab เพื่ออ่านรูป)'}
                        </span>
                      </label>
                    </div>
                  </div>
                ) : (
                  <label className="flex items-center justify-center space-x-2 border border-dashed border-studio-700 hover:border-fuchsia-500 rounded-lg p-2.5 cursor-pointer text-[11px] text-gray-400 hover:text-gray-200 transition">
                    <Upload className="w-3.5 h-3.5 text-amber-400" />
                    <span>อัปโหลดรูปตัวละครเพื่อล็อกหน้าทุกช่อง</span>
                    <input type="file" accept="image/*" onChange={handleRefUpload} className="hidden" />
                  </label>
                )}
              </div>

              <button
                type="button"
                onClick={handleGenerateStoryboard}
                disabled={isGenerating}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg flex items-center justify-center space-x-2 transition"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>AI กำลังออกแบบ {panelCount} ช่อง...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>✨ ให้ AI ออกแบบ Storyboard ({panelCount} ช่อง)</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isGenerating && streamPreview && (
            <div className="p-3 rounded-xl bg-black/50 border border-fuchsia-500/30 text-[11px] font-mono text-fuchsia-100 max-h-40 overflow-y-auto whitespace-pre-wrap">
              {streamPreview}
            </div>
          )}

          {/* Character Bible + Title */}
          {(panels.length > 0 || characterBible) && (
            <div className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-[10px] text-gray-400 mb-0.5">ชื่อโปรเจค Storyboard</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                  />
                </div>
              </div>
              <BilingualPromptField
                label="🧬 Character Bible (รายละเอียดล็อกตัวละครให้เหมือนกันทุกช่อง)"
                labelClassName="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5"
                rows={2}
                compact
                value={characterBible}
                onChange={setCharacterBible}
                onError={(msg) => setErrorMsg(msg)}
              />
            </div>
          )}

          {/* Batch Translate Bar + Generated Panels List */}
          {panels.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-studio-950/90 border border-studio-800 rounded-xl px-3.5 py-2">
                <div className="text-[11px] text-gray-300 flex flex-wrap items-center gap-2">
                  <span className="font-bold text-white">📋 รายการช่องทั้งหมด ({panels.length} ช่อง)</span>
                  <span className="text-gray-400">
                    กดแปลเป็นไทยเพื่อตรวจแก้ข้อความที่ AI เขียนผิด แล้วค่อยแปลกลับเป็นอังกฤษ (ใช้ตัวแปลเบา ไม่ใช้ LLM ใหญ่)
                  </span>
                  {activeThaiDraftCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold">
                      🇹🇭 กำลังแก้ไขภาษาไทย {activeThaiDraftCount} ช่อง
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleTranslateAllPanelsToThai}
                    disabled={isBatchTranslating || isEnqueuing}
                    className="px-2.5 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/40 text-teal-200 text-[11px] font-semibold flex items-center space-x-1 transition disabled:opacity-50"
                  >
                    {isBatchTranslating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Languages className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {batchTranslateProgress || `แปลทุกช่องเป็นไทย (${panels.length})`}
                    </span>
                  </button>

                  {anyPanelNeedsEnTranslation && (
                    <button
                      type="button"
                      onClick={handleTranslateAllPanelsBackToEn}
                      disabled={isBatchTranslating || isEnqueuing}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center space-x-1 shadow-sm transition"
                    >
                      {isBatchTranslating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>แปลทุกช่องกลับเป็น EN</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {panels.map((panel, idx) => (
                  <div
                    key={`${panel.panelNumber}-${idx}`}
                    className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-2.5 flex flex-col"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center space-x-1.5">
                          <span className="px-2 py-0.5 rounded bg-indigo-600/30 border border-indigo-500/40 text-[11px] font-bold text-indigo-200">
                            ช่อง #{panel.panelNumber}
                          </span>
                          <span className="text-xs font-bold text-white">{panel.title}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded bg-studio-900 text-amber-300 border border-studio-800">
                            📷 {panel.shotType}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-studio-900 text-fuchsia-300 border border-studio-800">
                            🎭 {panel.mood}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleRegenPanel(idx)}
                          disabled={regenIdx === idx}
                          className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-indigo-300 hover:text-white"
                          title="ให้ AI เขียนเฉพาะช่องนี้ใหม่"
                        >
                          {regenIdx === idx ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePanel(idx)}
                          className="p-1.5 rounded-lg bg-studio-900 hover:bg-rose-950/60 border border-studio-700 text-gray-400 hover:text-rose-400"
                          title="ลบช่องนี้"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {panel.thaiSummary && (
                      <div className="text-[11px] text-emerald-300 bg-emerald-950/20 border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
                        {panel.thaiSummary}
                      </div>
                    )}

                    <BilingualPromptField
                      label={
                        promptFormat === 'six_section'
                          ? 'Visual Prompt — 6-Section (EN)'
                          : 'Visual Prompt (EN)'
                      }
                      rows={promptFormat === 'six_section' ? 6 : 4}
                      value={panel.visualPrompt}
                      onChange={(val) => updatePanelField(idx, 'visualPrompt', val)}
                      thaiDraft={panelThaiDrafts[idx]?.visualPrompt}
                      onThaiDraftChange={(d) => setPanelFieldThaiDraft(idx, 'visualPrompt', d)}
                      isTranslatingExternal={isBatchTranslating || isEnqueuing}
                      onError={(msg) => setErrorMsg(msg)}
                    />

                    {(promptFormat === 'six_section' || Boolean(panel.motionPrompt?.trim())) && (
                      <BilingualPromptField
                        label="Motion Prompt สำหรับ I2V (ไม่ซ้ำฉาก/ชุด/แสงเดิม)"
                        labelClassName="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5"
                        rows={3}
                        compact
                        value={panel.motionPrompt || ''}
                        onChange={(val) => updatePanelField(idx, 'motionPrompt', val)}
                        thaiDraft={panelThaiDrafts[idx]?.motionPrompt}
                        onThaiDraftChange={(d) => setPanelFieldThaiDraft(idx, 'motionPrompt', d)}
                        isTranslatingExternal={isBatchTranslating || isEnqueuing}
                        onError={(msg) => setErrorMsg(msg)}
                      />
                    )}

                    {isVideoTarget && (
                      <BilingualPromptField
                        label="Audio Prompt (EN)"
                        as="input"
                        compact
                        value={panel.audioPrompt || ''}
                        onChange={(val) => updatePanelField(idx, 'audioPrompt', val)}
                        thaiDraft={panelThaiDrafts[idx]?.audioPrompt}
                        onThaiDraftChange={(d) => setPanelFieldThaiDraft(idx, 'audioPrompt', d)}
                        isTranslatingExternal={isBatchTranslating || isEnqueuing}
                        onError={(msg) => setErrorMsg(msg)}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-studio-800 bg-studio-950/90">
          <div className="text-xs text-gray-400">
            {panels.length > 0
              ? `พร้อมส่ง ${panels.length} ช่องเข้าคิวเรนเดอร์ (บันทึกอัตโนมัติใน Browser เพื่อรอสลับไป L4)`
              : 'สร้าง Storyboard ด้านบนเพื่อดูตัวอย่างแต่ละช่อง'}
          </div>

          <div className="flex items-center space-x-2.5">
            <button
              type="button"
              onClick={handleSaveVault}
              disabled={panels.length === 0 || isBatchTranslating || isEnqueuing}
              className="px-3.5 py-2 rounded-xl bg-studio-900 hover:bg-studio-800 border border-studio-700 text-xs font-semibold text-gray-200 flex items-center space-x-1.5 disabled:opacity-40"
            >
              {savedToast ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">บันทึกเข้าคลังแล้ว</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5 text-indigo-300" />
                  <span>บันทึกเข้าคลัง (Vault)</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSendAllToQueue}
              disabled={panels.length === 0 || isBatchTranslating || isEnqueuing}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold flex items-center space-x-1.5 shadow-lg"
            >
              {isEnqueuing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{batchTranslateProgress || 'กำลังแปลกลับ EN และส่งคิว...'}</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>📥 ส่งทั้ง {panels.length} ช่อง เข้าคิวรอเรนเดอร์ L4</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
