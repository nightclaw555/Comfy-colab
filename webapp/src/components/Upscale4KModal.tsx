'use client';

import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Upload,
  X,
  Loader2,
  AlertCircle,
  Film,
  Zap,
  Crown,
  Gem,
  Rocket,
  Plus,
  Play,
} from 'lucide-react';
import { ComfyApiClient } from '../lib/comfyApi';
import { PromptConfig, SeedVR2ColorFix, VideoUpscalerEngine } from '../types';
import { VideoOption } from './MergeModal';

interface Upscale4KModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableVideos: VideoOption[];
  comfyUrl: string;
  isConnected: boolean;
  initialVideoFilename?: string;
  onEnqueueUpscale: (config: PromptConfig, autoRun?: boolean) => void;
}

interface EngineChoice {
  id: VideoUpscalerEngine;
  title: string;
  subtitle: string;
  resolutionHint: string;
  speedHint: string;
  badge: string;
  icon: React.ReactNode;
}

const ENGINE_CHOICES: EngineChoice[] = [
  {
    id: 'relayvsr_x2',
    title: 'RelayVSR 2× (MiniMax-H3 Tuned)',
    subtitle: 'จูนมาสำหรับ MiniMax-H3 โดยเฉพาะ คมชัด นิ่งข้ามเฟรม',
    resolutionHint: '1280×704 → 2560×1408 (2.5K)',
    speedHint: '~20–35 วิ (A100)',
    badge: 'เร็วสุด · แนะนำสำหรับ H3',
    icon: <Zap className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'relayvsr_x4',
    title: 'RelayVSR 4× (True 4K UHD)',
    subtitle: 'ขยาย 4 เท่าในขั้นตอนเดียว 1-Step รักษาเสียงและ FPS เดิม',
    resolutionHint: '960×544 → 3840×2176 / 576×1024 → 2304×4096',
    speedHint: '~35–60 วิ (A100)',
    badge: '4K เร็วมาก',
    icon: <Rocket className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'seedvr2_7b_2x',
    title: 'SeedVR2 7B Sharp 2×',
    subtitle: 'Diffusion Restoration สร้างรูขุมขน เส้นผม เนื้อผิวสมจริง',
    resolutionHint: '1280×704 → 2560×1408 (2.5K)',
    speedHint: '~1–2 นาที (A100)',
    badge: 'ผิวสมจริงระดับ Studio',
    icon: <Gem className="w-4 h-4 text-purple-400" />,
  },
  {
    id: 'seedvr2_7b_3x',
    title: 'SeedVR2 7B Sharp 3× (4K Master)',
    subtitle: 'คุณภาพสูงสุดระดับภาพยนตร์ (Auto Temporal Chunk + LAB Color)',
    resolutionHint: '1280×704 → 3840×2112 (4K UHD)',
    speedHint: '~2–4 นาที (A100)',
    badge: 'คุณภาพสูงสุด',
    icon: <Crown className="w-4 h-4 text-amber-300" />,
  },
];

const ENGINE_LABELS: Record<VideoUpscalerEngine, string> = {
  relayvsr_x2: 'RelayVSR 2×',
  relayvsr_x4: 'RelayVSR 4×',
  seedvr2_7b_2x: 'SeedVR2 7B 2×',
  seedvr2_7b_3x: 'SeedVR2 7B 3×',
};

export const Upscale4KModal: React.FC<Upscale4KModalProps> = ({
  isOpen,
  onClose,
  availableVideos,
  comfyUrl,
  isConnected,
  initialVideoFilename,
  onEnqueueUpscale,
}) => {
  const [sourceMode, setSourceMode] = useState<'gallery' | 'upload'>('gallery');
  const [selectedFilename, setSelectedFilename] = useState<string>('');
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);

  const [engine, setEngine] = useState<VideoUpscalerEngine>('relayvsr_x4');
  const [detail, setDetail] = useState<number>(1.0);
  const [colorFix, setColorFix] = useState<SeedVR2ColorFix>('lab');
  const [crf, setCrf] = useState<number>(14);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialVideoFilename) {
      setSourceMode('gallery');
      setSelectedFilename(initialVideoFilename);
    } else if (availableVideos.length > 0) {
      setSourceMode('gallery');
      setSelectedFilename((prev) =>
        prev && availableVideos.some((v) => v.filename === prev)
          ? prev
          : availableVideos[0].filename
      );
    } else {
      setSourceMode('upload');
    }
  }, [isOpen, initialVideoFilename, availableVideos]);

  if (!isOpen) return null;

  const isRelay = engine === 'relayvsr_x2' || engine === 'relayvsr_x4';
  const selectedGalleryVideo = availableVideos.find((v) => v.filename === selectedFilename);

  const handleSubmit = async (autoRun: boolean) => {
    setError(null);

    if (sourceMode === 'gallery' && !selectedFilename) {
      setError('กรุณาเลือกคลิปวิดีโอต้นฉบับจากแกลเลอรี หรือสลับไปอัปโหลดไฟล์จากเครื่อง');
      return;
    }

    if (sourceMode === 'upload') {
      if (!uploadedFile) {
        setError('กรุณาเลือกไฟล์วิดีโอ (.mp4 / .webm / .mov) จากเครื่องก่อนครับ');
        return;
      }
      if (!isConnected || !comfyUrl) {
        setError('กรุณาเชื่อมต่อ ComfyUI Colab ก่อนอัปโหลดไฟล์จากเครื่อง');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      let inputFilename: string | undefined = undefined;
      let sourceOutputFilename: string | undefined = undefined;
      let displayLabel = selectedFilename;

      if (sourceMode === 'upload' && uploadedFile) {
        inputFilename = await ComfyApiClient.uploadMedia(comfyUrl, uploadedFile);
        displayLabel = uploadedFile.name;
      } else {
        sourceOutputFilename = selectedFilename;
      }

      const config: PromptConfig = {
        taskMode: 'video_upscale_4k',
        modelEngine: 'video_upscale_4k',
        mode: 't2v',
        positivePrompt: `[4K Studio Upscale · ${ENGINE_LABELS[engine]}] ${displayLabel}`,
        originalThaiPrompt: `✨ อัปสเกล ${ENGINE_LABELS[engine]}: ${displayLabel}`,
        audioPrompt: '',
        negativePrompt: '',
        aspectRatio: '16:9',
        width: engine === 'relayvsr_x4' || engine === 'seedvr2_7b_3x' ? 3840 : 2560,
        height: engine === 'relayvsr_x4' || engine === 'seedvr2_7b_3x' ? 2160 : 1440,
        frames: 124,
        steps: 1,
        cfg: 1.0,
        seed: Math.floor(Math.random() * 2147483646) + 1,
        randomizeSeed: true,
        turboLoraStrength: 0,
        uncensoredLoraStrength: 0,
        upscalerEngine: engine,
        upscaleSourceFilename: inputFilename,
        upscaleSourceOutputFilename: sourceOutputFilename,
        upscaleDetail: detail,
        upscaleColorFix: colorFix,
        upscaleCrf: crf,
      };

      onEnqueueUpscale(config, autoRun);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'ไม่สามารถส่งงานอัปสเกล 4K ได้');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-studio-950 border border-amber-500/30 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-950/60 via-studio-900 to-purple-950/50 border-b border-studio-800 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                ✨ Studio 4K Video Upscaler (Colab A100 / L4)
              </h3>
              <p className="text-xs text-gray-400">
                ขยายคลิปที่คัดผ่านแล้วขึ้น 2.5K / 4K คมกริบระดับ Studio พร้อมคงเสียงและ FPS เดิมครบ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-studio-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Source Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-gray-300 uppercase tracking-wider">
                1. เลือกวิดีโอต้นฉบับ
              </label>
              <div className="flex items-center bg-studio-900 border border-studio-800 rounded-lg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSourceMode('gallery')}
                  className={`px-2.5 py-1 rounded-md font-medium transition ${
                    sourceMode === 'gallery'
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  🎬 จาก Gallery ({availableVideos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('upload')}
                  className={`px-2.5 py-1 rounded-md font-medium transition ${
                    sourceMode === 'upload'
                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-500/40'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  📤 อัปโหลดจากเครื่อง (เช่น คลิป Tela)
                </button>
              </div>
            </div>

            {sourceMode === 'gallery' ? (
              availableVideos.length > 0 ? (
                <div className="space-y-2">
                  <select
                    value={selectedFilename}
                    onChange={(e) => setSelectedFilename(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-studio-900 border border-studio-700 text-sm text-gray-100 focus:outline-none focus:border-amber-500"
                  >
                    {availableVideos.map((v) => (
                      <option key={v.id} value={v.filename}>
                        {v.filename} — {v.title.slice(0, 60)}
                      </option>
                    ))}
                  </select>
                  {selectedGalleryVideo && (
                    <div className="flex items-center space-x-3 p-2.5 rounded-xl bg-studio-900/70 border border-studio-800">
                      <video
                        src={selectedGalleryVideo.url}
                        muted
                        controls
                        className="w-28 h-16 rounded-lg object-cover bg-black shrink-0"
                      />
                      <div className="min-w-0 text-xs">
                        <p className="font-semibold text-gray-200 truncate">
                          {selectedGalleryVideo.filename}
                        </p>
                        <p className="text-gray-400 line-clamp-2 mt-0.5">
                          {selectedGalleryVideo.title}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-studio-900/60 border border-dashed border-studio-700 text-xs text-gray-400 flex items-center space-x-2">
                  <Film className="w-4 h-4 text-gray-500" />
                  <span>ยังไม่มีคลิปในแกลเลอรี กดปุ่ม &quot;อัปโหลดจากเครื่อง&quot; เพื่อส่งคลิปขึ้นไปอัปสเกลได้เลย</span>
                </div>
              )
            ) : (
              <label className="flex flex-col items-center justify-center p-5 rounded-xl border-2 border-dashed border-cyan-500/35 bg-cyan-950/15 hover:bg-cyan-950/25 cursor-pointer transition">
                <Upload className="w-6 h-6 text-cyan-400 mb-1.5" />
                <span className="text-xs font-semibold text-cyan-200">
                  {uploadedFile
                    ? `เลือกแล้ว: ${uploadedFile.name} (${(uploadedFile.size / (1024 * 1024)).toFixed(2)} MB)`
                    : 'คลิกเพื่อเลือกไฟล์คลิป (.mp4, .webm, .mov) ที่เจนจาก Local Tela หรือเครื่องอื่น'}
                </span>
                <span className="text-[11px] text-gray-400 mt-1">
                  อัปโหลดตรงเข้า ComfyUI Colab (ไม่ติดลิมิต 4.5MB ของ Vercel เมื่อ CORS เปิด)
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  className="hidden"
                  onChange={(e) => setUploadedFile(e.target.files?.[0] || null)}
                />
              </label>
            )}
          </div>

          {/* Engine Selector */}
          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-gray-300 uppercase tracking-wider block">
              2. เลือกเครื่องมืออัปสเกล 4K Studio
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ENGINE_CHOICES.map((opt) => {
                const active = engine === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEngine(opt.id)}
                    className={`p-3 rounded-xl border text-left transition flex flex-col justify-between gap-1.5 ${
                      active
                        ? 'bg-amber-500/15 border-amber-400 ring-1 ring-amber-400/50 shadow-lg'
                        : 'bg-studio-900/70 border-studio-800 hover:border-studio-600'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center space-x-2">
                        {opt.icon}
                        <span className="text-xs font-bold text-white">{opt.title}</span>
                      </div>
                    </div>
                    <p className="text-[11px] text-gray-400 leading-relaxed">{opt.subtitle}</p>
                    <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-white/5 text-[10px]">
                      <span className="text-amber-300 font-mono">{opt.resolutionHint}</span>
                      <span className="px-1.5 py-0.5 rounded bg-black/40 text-gray-300 font-medium">
                        {opt.speedHint}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fine Tuning */}
          <div className="p-3.5 rounded-xl bg-studio-900/80 border border-studio-800 space-y-3">
            <div className="text-xs font-semibold text-gray-300">
              3. ปรับแต่งคุณภาพขาออก (Studio Master Encoding)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {isRelay ? (
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">ความคมรายละเอียด (VSR Detail)</span>
                    <span className="text-amber-300 font-mono font-bold">{detail.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.0}
                    step={0.05}
                    value={detail}
                    onChange={(e) => setDetail(parseFloat(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>
              ) : (
                <div>
                  <label className="text-xs text-gray-400 block mb-1">
                    การคุมโทนสีให้ตรงต้นฉบับ (Color Match)
                  </label>
                  <select
                    value={colorFix}
                    onChange={(e) => setColorFix(e.target.value as SeedVR2ColorFix)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-studio-950 border border-studio-700 text-xs text-gray-200"
                  >
                    <option value="lab">LAB Color Match (แนะนำ — สีผิวตรงสุด)</option>
                    <option value="wavelet">Wavelet (คงรายละเอียดคม + โทนสีใกล้เดิม)</option>
                    <option value="adain">AdaIN (เร็วสุด)</option>
                    <option value="none">None (ไม่ปรับสี)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs text-gray-400 block mb-1">
                  คุณภาพบีบอัด MP4 (H.264 CRF)
                </label>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setCrf(14)}
                    className={`py-1.5 px-2 rounded-lg border font-semibold transition ${
                      crf === 14
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-studio-950 border-studio-700 text-gray-400 hover:text-white'
                    }`}
                  >
                    CRF 14 (Master)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCrf(18)}
                    className={`py-1.5 px-2 rounded-lg border font-semibold transition ${
                      crf === 18
                        ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                        : 'bg-studio-950 border-studio-700 text-gray-400 hover:text-white'
                    }`}
                  >
                    CRF 18 (Balanced)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-studio-900/90 border-t border-studio-800 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl bg-studio-800 hover:bg-studio-700 text-gray-300 text-xs font-semibold transition"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={() => handleSubmit(false)}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-xs font-semibold flex items-center space-x-1.5 transition disabled:opacity-50"
          >
            {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>เพิ่มเข้าคิวรอ</span>
          </button>
          <button
            type="button"
            onClick={() => handleSubmit(true)}
            disabled={isSubmitting}
            className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-white text-xs font-bold shadow-lg flex items-center space-x-1.5 transition disabled:opacity-50"
          >
            {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>🚀 อัปสเกล 4K ทันที</span>
          </button>
        </div>
      </div>
    </div>
  );
};
