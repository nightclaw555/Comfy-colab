'use client';

import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Loader2,
  Eye,
  Wand2,
  Save,
  RefreshCw,
  Minimize2,
  PlusCircle,
  Check,
  AlertCircle,
} from 'lucide-react';
import {
  LlmProviderMode,
  MangaSubStyle,
  NormalImageEngine,
  NsfwImageEngine,
  PromptDetailLevel,
  PromptIntensity,
  PromptLighting,
  PromptPlusStyle,
  SavedPromptEntry,
  TaskMode,
  VideoReferenceMode,
} from '../types';
import {
  buildExpandMessages,
  buildRefineMessages,
  callPromptPlusLlm,
  DEFAULT_OLLAMA_MODEL,
  formatColabModelLabel,
  formatOllamaModelLabel,
  isVideoPromptMode,
  modelSupportsVision,
  OPENROUTER_PRESET_MODELS,
  parseExpandResponse,
  resizeImageDataUrl,
} from '../lib/promptPlus';

interface PromptPlusPanelProps {
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey?: string;
  llmModel?: string;
  ollamaModels?: string[];
  isLlmConnected: boolean;
  llmProfile?: string;
  llmVisionEnabled?: boolean;
  taskMode: TaskMode;
  normalImageEngine?: NormalImageEngine;
  nsfwImageEngine: NsfwImageEngine;
  videoRefMode?: VideoReferenceMode;
  positivePrompt: string;
  audioPrompt: string;
  negativePrompt: string;
  imagePreview: string | null;
  inputImageFilename: string;
  hasReferenceVideo?: boolean;
  onSwitchLlmMode: (mode: LlmProviderMode) => void;
  onChangeLlmModel: (model: string) => void;
  onApplyExpanded: (res: {
    expandedPrompt: string;
    audioPrompt?: string;
    negativePrompt?: string;
    originalThai?: string;
  }) => void;
  onSaveToVault: (entry: SavedPromptEntry) => void;
  onOpenSettingsHint?: () => void;
}

export const PromptPlusPanel: React.FC<PromptPlusPanelProps> = ({
  llmUrl,
  llmProviderMode,
  llmApiKey,
  llmModel,
  ollamaModels,
  isLlmConnected,
  llmProfile,
  llmVisionEnabled = true,
  taskMode,
  normalImageEngine,
  nsfwImageEngine,
  videoRefMode,
  positivePrompt,
  audioPrompt,
  negativePrompt,
  imagePreview,
  inputImageFilename,
  hasReferenceVideo = false,
  onSwitchLlmMode,
  onChangeLlmModel,
  onApplyExpanded,
  onSaveToVault,
}) => {
  const defaultStyleForTask = (tm: TaskMode): PromptPlusStyle => {
    if (tm === 'nsfw_image') return 'nsfw_photo';
    if (tm === 'image_gen') return 'image_4k';
    return 'cinematic_video';
  };

  const [style, setStyle] = useState<PromptPlusStyle>(() => defaultStyleForTask(taskMode));
  const [detailLevel, setDetailLevel] = useState<PromptDetailLevel>('detailed');
  const [intensity, setIntensity] = useState<PromptIntensity>(() =>
    taskMode === 'nsfw_image' || taskMode === 'nsfw_motion' ? 'explicit' : 'sfw'
  );
  const [lighting, setLighting] = useState<PromptLighting>('auto');
  const [mangaSubStyle, setMangaSubStyle] = useState<MangaSubStyle>('webtoon_color');
  const [useVision, setUseVision] = useState<boolean>(true);
  const [isExpanding, setIsExpanding] = useState<boolean>(false);
  const [streamPreview, setStreamPreview] = useState<string>('');
  const [lastResult, setLastResult] = useState<{
    thaiInput: string;
    thaiSummary: string;
    expandedPrompt: string;
    audioPrompt: string;
    negativePrompt: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    setStyle((prev) => {
      if (prev === 'manga_comic') return prev;
      if (
        prev === 'candid_natural_video' &&
        (taskMode === 'tiktok' || taskMode === 'nsfw_motion' || taskMode === 'music_video')
      ) {
        return prev;
      }
      if (
        prev === 'candid_natural_photo' &&
        (taskMode === 'image_gen' || taskMode === 'nsfw_image')
      ) {
        return prev;
      }
      return defaultStyleForTask(taskMode);
    });
    if (taskMode === 'nsfw_image' || taskMode === 'nsfw_motion') {
      setIntensity((prev) => (prev === 'sfw' ? 'explicit' : prev));
    }
  }, [taskMode]);

  const canUseVision = modelSupportsVision(llmProviderMode, llmModel, llmVisionEnabled);
  const isVideoMode = isVideoPromptMode(style, taskMode);
  const isVideoMotionRef = isVideoMode && Boolean(hasReferenceVideo);
  const isVideoLockedRef =
    isVideoMode && !isVideoMotionRef && Boolean(imagePreview) && videoRefMode !== 'r2v_character_ref';

  const handleExpand = async () => {
    const rawIdea = positivePrompt.trim();
    if (!rawIdea) {
      setErrorMsg('กรุณาพิมพ์ไอเดียภาษาไทยหรืออังกฤษสั้นๆ ในช่องด้านล่างก่อนครับ');
      return;
    }

    setErrorMsg(null);
    setIsExpanding(true);
    setStreamPreview('');

    try {
      let visionImage: string | undefined = undefined;
      if (useVision && imagePreview && canUseVision) {
        visionImage = await resizeImageDataUrl(imagePreview, 768, 0.82);
      }

      const messages = buildExpandMessages({
        inputText: rawIdea,
        style,
        detailLevel,
        intensity,
        lighting,
        mangaSubStyle: style === 'manga_comic' ? mangaSubStyle : undefined,
        taskMode,
        normalImageEngine,
        nsfwImageEngine,
        videoRefMode,
        hasReferenceImage: Boolean(imagePreview),
        hasReferenceVideo: Boolean(hasReferenceVideo),
        referenceImageBase64: visionImage,
        useVision: Boolean(visionImage),
      });

      const rawOutput = await callPromptPlusLlm(
        llmUrl,
        {
          messages,
          model: llmModel,
          apiKey: llmApiKey,
          temperature: 0.72,
          top_p: 0.85,
          max_tokens: 1850,
          reasoning_effort: 'off',
        },
        (partial) => setStreamPreview(partial)
      );

      const parsed = parseExpandResponse(rawOutput, rawIdea);
      setLastResult({
        thaiInput: rawIdea,
        thaiSummary: parsed.thaiSummary,
        expandedPrompt: parsed.expandedPrompt,
        audioPrompt: parsed.audioPrompt,
        negativePrompt: parsed.negativePrompt,
      });

      onApplyExpanded({
        expandedPrompt: parsed.expandedPrompt,
        audioPrompt: parsed.audioPrompt || undefined,
        negativePrompt: parsed.negativePrompt || undefined,
        originalThai: /[\u0E00-\u0E7F]/.test(rawIdea) ? rawIdea : undefined,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถเชื่อมต่อ Qwen4 Prompt Plus ได้');
    } finally {
      setIsExpanding(false);
    }
  };

  const handleRefine = async (action: 'more_detail' | 'shorter' | 'reroll') => {
    const basePrompt = lastResult?.expandedPrompt || positivePrompt.trim();
    if (!basePrompt) return;
    setErrorMsg(null);
    setIsExpanding(true);
    setStreamPreview('');

    try {
      const messages = buildRefineMessages({
        currentPrompt: basePrompt,
        originalThai: lastResult?.thaiInput || positivePrompt.trim(),
        action,
        style,
        intensity,
        taskMode,
        hasReferenceImage: Boolean(imagePreview),
        hasReferenceVideo: Boolean(hasReferenceVideo),
        videoRefMode,
      });
      const rawOutput = await callPromptPlusLlm(
        llmUrl,
        {
          messages,
          model: llmModel,
          apiKey: llmApiKey,
          temperature: action === 'reroll' ? 0.85 : 0.65,
          max_tokens: 1850,
          reasoning_effort: 'off',
        },
        (partial) => setStreamPreview(partial)
      );
      const parsed = parseExpandResponse(rawOutput, lastResult?.thaiSummary || '');
      setLastResult((prev) => ({
        thaiInput: prev?.thaiInput || positivePrompt.trim(),
        thaiSummary: parsed.thaiSummary,
        expandedPrompt: parsed.expandedPrompt,
        audioPrompt: parsed.audioPrompt || prev?.audioPrompt || '',
        negativePrompt: parsed.negativePrompt || prev?.negativePrompt || '',
      }));
      onApplyExpanded({
        expandedPrompt: parsed.expandedPrompt,
        audioPrompt: parsed.audioPrompt || undefined,
        negativePrompt: parsed.negativePrompt || undefined,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'การปรับปรุง Prompt ล้มเหลว');
    } finally {
      setIsExpanding(false);
    }
  };

  const handleSaveCurrent = () => {
    const now = Date.now();
    const thaiSource = lastResult?.thaiInput || positivePrompt.trim();
    const expanded = lastResult?.expandedPrompt || positivePrompt.trim();
    if (!expanded) return;

    const entry: SavedPromptEntry = {
      id: `prm_${now}_${Math.random().toString(36).slice(2, 7)}`,
      title: thaiSource.slice(0, 60) || 'Prompt Plus Entry',
      createdAt: now,
      updatedAt: now,
      kind: 'single',
      style,
      inputThai: thaiSource,
      expandedPrompt: expanded,
      audioPrompt: lastResult?.audioPrompt || audioPrompt || undefined,
      negativePrompt: lastResult?.negativePrompt || negativePrompt || undefined,
      targetTaskMode: taskMode,
      referenceImageFilename: inputImageFilename || undefined,
    };
    onSaveToVault(entry);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2500);
  };

  return (
    <div className="rounded-xl border border-fuchsia-500/30 bg-gradient-to-br from-fuchsia-950/25 via-studio-900 to-indigo-950/25 p-3 space-y-2.5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <div className="w-6 h-6 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/40 flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
          </div>
          <div>
            <div className="text-xs font-bold text-white flex flex-wrap items-center gap-1.5">
              <span>AI Prompt Plus</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                  isVideoMode
                    ? 'bg-indigo-500/15 text-indigo-200 border-indigo-400/30'
                    : 'bg-amber-500/15 text-amber-200 border-amber-400/30'
                }`}
              >
                {isVideoMotionRef
                  ? '💃 โหมดตามคลิปอ้างอิง (6-Section · ไม่เขียนท่าเต้นทับ)'
                  : isVideoLockedRef
                  ? '🎬 วิดีโอ + ภาพอ้างอิง (เน้นฟิสิกส์/การขยับ)'
                  : isVideoMode
                  ? '🎬 โหมดวิดีโอ'
                  : '🖼️ โหมดภาพนิ่ง'}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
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
                    ? '⚡ OpenRouter Ready'
                    : '⚡ ใส่ Key ใน Settings'
                  : llmProviderMode === 'custom_api'
                  ? isLlmConnected
                    ? '🔌 Custom API Ready'
                    : '🔌 Offline'
                  : isLlmConnected
                  ? `🖥️ Colab Online${llmProfile ? ` • ${llmProfile}` : ''}`
                  : '🖥️ Colab Offline'}
              </span>
            </div>
            <p className="text-[10px] text-gray-400">
              {isVideoMotionRef
                ? 'แนบคลิปอ้างอิงแล้ว: จะจัด Prompt แบบ 6-Section (Subject/Outfit/Setting/Lighting/Camera/Motion) โดยไม่เขียนบรรยายท่าเต้นใหม่ทับคลิป'
                : isVideoLockedRef
                ? 'รับรู้ภาพอ้างอิงแล้ว: จะเน้นเพิ่มฟิสิกส์และการขยับที่เป็นธรรมชาติของคนและวัตถุในฉาก โดยคงฉากและแสงเดิมไว้'
                : isVideoMode
                ? 'โหมดวิดีโอ: พิมพ์ไอเดียสั้นๆ เพื่อให้ AI ขยายการเคลื่อนไหว ฟิสิกส์ มุมกล้อง และเสียงประกอบอัตโนมัติ'
                : 'โหมดภาพนิ่ง: พิมพ์ไทยสั้นๆ แล้วกดขยาย เพื่อให้ AI เติมแสง อารมณ์ เสื้อผ้า ฉากหลัง และระยะเลนส์ให้อัตโนมัติ'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSaveCurrent}
          disabled={!positivePrompt.trim()}
          className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] font-semibold text-gray-200 flex items-center space-x-1 transition disabled:opacity-40"
          title="บันทึก Prompt ปัจจุบันลงคลังถาวร (Browser + Drive)"
        >
          {justSaved ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-300">บันทึกแล้ว</span>
            </>
          ) : (
            <>
              <Save className="w-3 h-3 text-indigo-300" />
              <span>เก็บเข้าคลัง</span>
            </>
          )}
        </button>
      </div>

      {/* Tri-Mode Bar: Colab Qwen4 vs Ollama Local (Gemma 4) vs OpenRouter API + Inline Model Picker */}
      <div className="flex flex-wrap items-center gap-2 bg-studio-950/80 border border-studio-800 rounded-xl p-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => onSwitchLlmMode('colab_local')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
              llmProviderMode === 'colab_local'
                ? 'bg-fuchsia-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            🖥️ {llmProviderMode === 'colab_local' && llmModel ? formatColabModelLabel(llmModel) : 'Colab LLM'}
          </button>
          <button
            type="button"
            onClick={() => onSwitchLlmMode('ollama_local')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
              llmProviderMode === 'ollama_local'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            🦙 Gemma 4 Local (Ollama)
          </button>
          <button
            type="button"
            onClick={() => onSwitchLlmMode('openrouter')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
              llmProviderMode === 'openrouter'
                ? 'bg-cyan-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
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
            className="flex-1 min-w-[180px] bg-studio-900 border border-emerald-700/60 rounded-lg px-2 py-1 text-[11px] text-emerald-100 font-medium focus:outline-none focus:border-emerald-400"
          >
            {(ollamaModels && ollamaModels.length > 0
              ? ollamaModels
              : [llmModel || DEFAULT_OLLAMA_MODEL]
            ).map((m) => (
              <option key={m} value={m} title={m}>
                {formatOllamaModelLabel(m)}
                {m.toLowerCase().includes('gemma4') ? ' • 👁️ Vision' : ''}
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
            className="flex-1 min-w-[180px] bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-cyan-100 focus:outline-none focus:border-cyan-500"
          >
            {OPENROUTER_PRESET_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} • {m.priceNote}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Style Presets */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'candid_natural_video', label: '📱 วิดีโอธรรมชาติ (ขยับทั้งตัว)' },
            { id: 'candid_natural_photo', label: '📷 ภาพธรรมชาติ (Keyframe)' },
            { id: 'cinematic_video', label: '🎬 วิดีโอ Cinematic' },
            { id: 'nsfw_photo', label: '🔞 NSFW สมจริง' },
            { id: 'manga_comic', label: '📖 มังงะ / คอมิกส์' },
            { id: 'image_4k', label: '💎 ภาพนิ่ง 4K' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setStyle(item.id);
              if (
                (item.id === 'candid_natural_video' || item.id === 'candid_natural_photo') &&
                lighting === 'auto'
              ) {
                setLighting('everyday_indoor');
              }
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
              style === item.id
                ? 'bg-fuchsia-600/30 border-fuchsia-400 text-white shadow-sm'
                : 'bg-studio-950/70 border-studio-800 text-gray-400 hover:text-gray-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Compact Control Chips */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
        <div className="flex items-center justify-between bg-studio-950/70 border border-studio-800 rounded-lg px-2 py-1">
          <span className="text-gray-400">ความละเอียด:</span>
          <select
            value={detailLevel}
            onChange={(e) => setDetailLevel(e.target.value as PromptDetailLevel)}
            className="bg-transparent text-gray-100 font-semibold focus:outline-none"
          >
            <option value="concise" className="bg-studio-900">กระชับ</option>
            <option value="detailed" className="bg-studio-900">ละเอียด (แนะนำ)</option>
            <option value="ultra" className="bg-studio-900">ละเอียดสุดขีด</option>
          </select>
        </div>

        <div className="flex items-center justify-between bg-studio-950/70 border border-studio-800 rounded-lg px-2 py-1">
          <span className="text-gray-400">ระดับ 18+:</span>
          <select
            value={intensity}
            onChange={(e) => setIntensity(e.target.value as PromptIntensity)}
            className="bg-transparent text-gray-100 font-semibold focus:outline-none"
          >
            <option value="sfw" className="bg-studio-900">ปกติ (SFW)</option>
            <option value="sensual" className="bg-studio-900">เซ็กซี่ (Sensual)</option>
            <option value="explicit" className="bg-studio-900">Uncensored 18+</option>
          </select>
        </div>

        <div
          className={`flex items-center justify-between bg-studio-950/70 border border-studio-800 rounded-lg px-2 py-1 ${
            isVideoLockedRef ? 'opacity-60' : ''
          }`}
          title={
            isVideoLockedRef
              ? 'โหมดวิดีโอที่มีภาพอ้างอิงจะคงแสงและฉากเดิมตามภาพ ไม่กำหนดแสงใหม่'
              : undefined
          }
        >
          <span className="text-gray-400">โทนแสง:</span>
          {isVideoLockedRef ? (
            <span className="text-emerald-300 font-semibold">คงแสงเดิมตามภาพ</span>
          ) : (
            <select
              value={lighting}
              onChange={(e) => setLighting(e.target.value as PromptLighting)}
              className="bg-transparent text-gray-100 font-semibold focus:outline-none"
            >
              <option value="auto" className="bg-studio-900">ให้ AI เลือก</option>
              <option value="everyday_indoor" className="bg-studio-900">แสงในห้องธรรมดา (สีไม่ติด AI)</option>
              <option value="natural" className="bg-studio-900">แสงธรรมชาติ</option>
              <option value="golden_hour" className="bg-studio-900">Golden Hour</option>
              <option value="neon_night" className="bg-studio-900">กลางคืน / นีออน</option>
              <option value="chiaroscuro" className="bg-studio-900">แสงเงาจัด (Chiaroscuro)</option>
              <option value="studio_softbox" className="bg-studio-900">สตูดิโอ Softbox</option>
            </select>
          )}
        </div>
      </div>

      {/* Manga Sub-Style & Vision Options */}
      {(style === 'manga_comic' || imagePreview) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          {style === 'manga_comic' && (
            <div className="flex flex-wrap items-center gap-1 text-[10px]">
              <span className="text-gray-400 mr-1">ลายเส้น:</span>
              {(
                [
                  { id: 'webtoon_color', label: 'Webtoon สีเต็ม' },
                  { id: 'seinen_bw', label: 'มังงะขาวดำ' },
                  { id: 'anime_25d', label: 'Anime 2.5D' },
                  { id: 'dark_fantasy_comic', label: 'Dark Fantasy' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMangaSubStyle(m.id)}
                  className={`px-2 py-0.5 rounded border transition ${
                    mangaSubStyle === m.id
                      ? 'bg-indigo-500/30 border-indigo-400 text-indigo-100 font-semibold'
                      : 'bg-studio-950 border-studio-800 text-gray-400'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {imagePreview && (
            <label
              className={`flex items-center space-x-1.5 text-[11px] ml-auto ${
                canUseVision ? 'text-amber-300 cursor-pointer' : 'text-gray-500 cursor-not-allowed'
              }`}
              title={
                canUseVision
                  ? 'ส่งรูปอ้างอิงให้ AI วิเคราะห์หน้าตาและชุด'
                  : 'โมเดลนี้ไม่รองรับ Vision ให้สลับไปใช้ Qwen4 35B A3B (Vision) หรือโหมด Colab'
              }
            >
              <input
                type="checkbox"
                checked={canUseVision && useVision}
                disabled={!canUseVision}
                onChange={(e) => setUseVision(e.target.checked)}
                className="rounded accent-amber-400"
              />
              <Eye className="w-3.5 h-3.5" />
              <span>
                {canUseVision
                  ? 'ให้ AI ดูรูปอ้างอิงด้วย'
                  : 'โมเดลนี้ไม่รองรับ Vision (ยังแทรก tag รูปให้)'}
              </span>
            </label>
          )}
        </div>
      )}

      {/* Expand Action Row */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleExpand}
          disabled={isExpanding}
          className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-fuchsia-950/40 flex items-center justify-center space-x-1.5 transition"
        >
          {isExpanding ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>
                {llmProviderMode === 'ollama_local'
                  ? `${formatOllamaModelLabel(llmModel)} กำลังคิดและเขียนรายละเอียด...`
                  : 'AI กำลังคิดและเขียนรายละเอียด...'}
              </span>
            </>
          ) : (
            <>
              <Wand2 className="w-3.5 h-3.5" />
              <span>
                ✨ ขยายพรอมต์ (
                {llmProviderMode === 'ollama_local'
                  ? `Ollama: ${formatOllamaModelLabel(llmModel)}`
                  : llmProviderMode === 'openrouter'
                  ? 'OpenRouter API'
                  : llmProviderMode === 'custom_api'
                  ? 'Custom API'
                  : 'Qwen4 Colab'}
                )
              </span>
            </>
          )}
        </button>

        {(lastResult || positivePrompt.trim().length > 40) && !isExpanding && (
          <div className="flex items-center space-x-1">
            <button
              type="button"
              onClick={() => handleRefine('more_detail')}
              className="p-2 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-300 hover:text-white text-[11px]"
              title="เพิ่มรายละเอียดให้แน่นขึ้นอีก"
            >
              <PlusCircle className="w-3.5 h-3.5 text-fuchsia-300" />
            </button>
            <button
              type="button"
              onClick={() => handleRefine('shorter')}
              className="p-2 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-300 hover:text-white text-[11px]"
              title="ย่อให้กระชับลง"
            >
              <Minimize2 className="w-3.5 h-3.5 text-amber-300" />
            </button>
            <button
              type="button"
              onClick={() => handleRefine('reroll')}
              className="p-2 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-300 hover:text-white text-[11px]"
              title="สุ่มมุมกล้องและแสงแบบใหม่"
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-300" />
            </button>
          </div>
        )}
      </div>

      {/* Live Streaming Preview */}
      {isExpanding && streamPreview && (
        <div className="p-2.5 rounded-lg bg-black/40 border border-fuchsia-500/20 text-[11px] font-mono text-fuchsia-100/90 max-h-28 overflow-y-auto whitespace-pre-wrap">
          {streamPreview}
        </div>
      )}

      {/* Error Box */}
      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-[11px] text-rose-200 flex items-start space-x-2">
          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div>{errorMsg}</div>
            {!isLlmConnected && (
              <div className="text-[10px] text-rose-300/80 mt-0.5">
                {llmProviderMode === 'ollama_local'
                  ? '💡 ตรวจสอบว่าโปรแกรม Ollama เปิดทำงานอยู่บนเครื่อง (พอร์ต 11434) หรือกดปุ่ม Reconnect มุมขวาบนครับ'
                  : llmProviderMode === 'openrouter'
                  ? '💡 กดปุ่ม "Settings" มุมขวาบน เพื่อวาง OpenRouter API Key (sk-or-...) ของคุณได้เลยครับ'
                  : '💡 เปิด Colab Notebook: Colab_Qwen4_Prompt_Plus_Server.ipynb หรือสลับไปใช้โหมด "🦙 Gemma 4 Local (Ollama)" / "⚡ OpenRouter API" ด้านบนครับ'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Thai Summary Badge */}
      {lastResult?.thaiSummary && !isExpanding && (
        <div className="p-2 rounded-lg bg-emerald-950/25 border border-emerald-500/30 text-[11px] text-emerald-200 leading-relaxed">
          <strong className="text-emerald-300">✨ AI เพิ่มรายละเอียดแล้ว:</strong> {lastResult.thaiSummary}
        </div>
      )}
    </div>
  );
};
