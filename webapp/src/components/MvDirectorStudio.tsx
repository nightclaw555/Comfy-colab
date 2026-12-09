'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Film,
  Music,
  Sparkles,
  Image as ImageIcon,
  Video,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Play,
  Square,
  Save,
  Plus,
  Cpu,
  ShieldAlert,
  Download,
  Loader2,
  Wand2,
} from 'lucide-react';
import { ConnectionConfig } from '../types';

interface MvDirectorStudioProps {
  connection: ConnectionConfig;
  onRefreshConnection: () => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'warn') => void;
}

interface MvProject {
  slug: string;
  title: string;
  songMeta?: any;
  audioAnalysis?: any;
  plots?: { plots?: any[] };
  storyboard?: {
    title?: string;
    visual_style?: string;
    chosen_plot_title_th?: string;
    characters?: any[];
    shots?: any[];
  };
  files: {
    refs: Record<string, { size: number; mtimeMs: number }>;
    keyframes: Record<string, { size: number; mtimeMs: number }>;
    shots: Record<string, { size: number; mtimeMs: number }>;
    hasCleanMv: boolean;
    hasSubtitledMv: boolean;
  };
}

interface ActiveJob {
  id: string;
  stage: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  exitCode: number | null;
  logs: string[];
}

export const MvDirectorStudio: React.FC<MvDirectorStudioProps> = ({
  connection,
  onRefreshConnection,
  onNotify,
}) => {
  const [projects, setProjects] = useState<MvProject[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [phase, setPhase] = useState<1 | 2 | 3>(2);
  const [loadingProjects, setLoadingProjects] = useState(false);

  // Phase 1 inputs
  const [showNewForm, setShowNewForm] = useState(false);
  const [flowUrl, setFlowUrl] = useState('https://www.flowmusic.app/song/061f6b1d-453a-4779-85e9-85aa59b3f2a6');
  const [projectSlugInput, setProjectSlugInput] = useState('');
  const [lyricsInput, setLyricsInput] = useState('');

  // Phase 2 & 3 options
  const [kfEngine, setKfEngine] = useState<'colab_minimax' | 'local_flux'>('colab_minimax');
  const [autoDisconnect, setAutoDisconnect] = useState(true);
  const [maxShotsInput, setMaxShotsInput] = useState('');
  const [allowPartial, setAllowPartial] = useState(false);

  // Editing prompts locally per shot
  const [promptEdits, setPromptEdits] = useState<Record<number, string>>({});
  const [savingShotId, setSavingShotId] = useState<number | null>(null);

  // Running job tracking
  const [activeJob, setActiveJob] = useState<ActiveJob | null>(null);

  const loadProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const res = await fetch('/api/mv/projects', { cache: 'no-store' });
      const data = await res.json();
      const list: MvProject[] = data.projects || [];
      setProjects(list);
      if (list.length > 0) {
        setSelectedSlug((prev) => {
          if (prev && list.some((p) => p.slug === prev)) return prev;
          const preferred = list.find((p) => p.slug === 'patihan_song_khao');
          return preferred ? preferred.slug : list[0].slug;
        });
      }
    } catch (e: any) {
      onNotify(`โหลดโปรเจกต์ MV ไม่สำเร็จ: ${e.message}`, 'warn');
    } finally {
      setLoadingProjects(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  // Poll active job logs & refresh project state on completion
  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/mv/run?jobId=${encodeURIComponent(activeJob.id)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const jobData: ActiveJob = await res.json();
        setActiveJob(jobData);
        if (jobData.status !== 'running') {
          await loadProjects();
          if (jobData.status === 'completed') {
            onNotify(`งาน ${jobData.stage.toUpperCase()} เสร็จสมบูรณ์!`, 'success');
          } else if (jobData.status === 'failed') {
            onNotify(`งาน ${jobData.stage.toUpperCase()} ล้มเหลว (ดูรายละเอียดใน Log ด้านล่าง)`, 'warn');
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeJob, loadProjects, onNotify]);

  const currentProject = projects.find((p) => p.slug === selectedSlug) || null;
  const shots = currentProject?.storyboard?.shots || [];
  const characters = currentProject?.storyboard?.characters || [];
  const plots = currentProject?.plots?.plots || [];

  const kfCount = shots.filter((s) => {
    const fname = `shot_${String(s.shot_id).padStart(3, '0')}.png`;
    return Boolean(currentProject?.files.keyframes[fname]);
  }).length;

  const renderedCount = shots.filter((s) => {
    const fname = `shot_${String(s.shot_id).padStart(3, '0')}_raw.mp4`;
    return s.status === 'completed' && Boolean(currentProject?.files.shots[fname]);
  }).length;

  const gpuName = connection.gpuStats?.name || '';
  const vramMb = connection.gpuStats?.memory_total_mb || 0;
  const isA100Connected = connection.isConnected && gpuName.toUpperCase().includes('A100') && vramMb >= 35000;
  const isL4OrA100Connected = connection.isConnected && vramMb >= 20000;

  const startMvJob = async (payload: Record<string, any>) => {
    if (activeJob?.status === 'running') {
      onNotify('มีงานกำลังทำงานอยู่ กรุณารอสักครู่หรือกดยกเลิกก่อนครับ', 'warn');
      return;
    }
    try {
      const res = await fetch('/api/mv/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'เริ่มงานไม่สำเร็จ', 'warn');
        return;
      }
      setActiveJob({
        id: data.jobId,
        stage: payload.stage,
        status: 'running',
        exitCode: null,
        logs: ['Starting job...'],
      });
    } catch (e: any) {
      onNotify(`Error: ${e.message}`, 'warn');
    }
  };

  const cancelActiveJob = async () => {
    if (!activeJob) return;
    await fetch(`/api/mv/run?jobId=${encodeURIComponent(activeJob.id)}`, { method: 'DELETE' });
    loadProjects();
  };

  const handleSaveShot = async (shotId: number, updates: Record<string, any>) => {
    if (!currentProject) return;
    setSavingShotId(shotId);
    try {
      const res = await fetch('/api/mv/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: currentProject.slug, shotId, updates }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Save failed');
      }
      await loadProjects();
      onNotify(`บันทึก Shot #${shotId} แล้ว`, 'success');
    } catch (e: any) {
      onNotify(e.message, 'warn');
    } finally {
      setSavingShotId(null);
    }
  };

  const mediaUrl = (relPath: string, mtimeMs?: number) => {
    if (!currentProject) return '';
    const v = mtimeMs ? `&t=${mtimeMs}` : '';
    return `/api/mv/media?project=${encodeURIComponent(currentProject.slug)}&path=${encodeURIComponent(relPath)}${v}`;
  };

  return (
    <div className="bg-studio-900 border border-studio-800 rounded-2xl p-5 shadow-lg space-y-5">
      {/* Top Bar: Project Selector & Stats */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-studio-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center space-x-2">
            <Film className="w-5 h-5 text-indigo-400" />
            <span>AI Music Video Director (3-Phase Studio)</span>
          </h2>
          <p className="text-xs text-gray-400 mt-0.5">
            แยก 3 เฟสคุมคุณภาพและประหยัดเครดิต: Phase 1 สคริปต์ (0 เครดิต) → Phase 2 เจนภาพล็อกหน้าตัวละคร (L4/A100) → Phase 3 เรนเดอร์วิดีโอ (A100 เท่านั้น)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="bg-studio-950 border border-studio-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
          >
            {projects.length === 0 && <option value="">ยังไม่มีโปรเจกต์ MV</option>}
            {projects.map((p) => (
              <option key={p.slug} value={p.slug}>
                🎬 {p.title} ({p.slug})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={loadProjects}
            className="p-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-xs flex items-center space-x-1"
            title="รีเฟรชข้อมูลโปรเจกต์"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => {
              setShowNewForm((v) => !v);
              setPhase(1);
            }}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center space-x-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>โปรเจกต์เพลงใหม่</span>
          </button>
        </div>
      </div>

      {/* Project Summary Bar */}
      {currentProject && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-3">
            <div className="text-gray-400">เพลง / พล็อต</div>
            <div className="text-white font-semibold truncate mt-0.5">{currentProject.title}</div>
            <div className="text-[11px] text-indigo-400 truncate">
              {currentProject.audioAnalysis?.beat_info?.bpm
                ? `${Math.round(currentProject.audioAnalysis.beat_info.bpm)} BPM • ${Math.round(currentProject.audioAnalysis.duration_sec || 0)}s`
                : 'พร้อมวิเคราะห์'}
            </div>
          </div>
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-3">
            <div className="text-gray-400">Storyboard</div>
            <div className="text-white font-semibold mt-0.5">{shots.length} ช๊อต</div>
            <div className="text-[11px] text-gray-400">{characters.length} ตัวละครหลัก</div>
          </div>
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-3">
            <div className="text-gray-400">Phase 2 Keyframes</div>
            <div className={`font-semibold mt-0.5 ${kfCount === shots.length && shots.length > 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
              {kfCount} / {shots.length} ภาพ
            </div>
            <div className="text-[11px] text-gray-400">ตรวจก่อนเรนเดอร์จริง</div>
          </div>
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-3">
            <div className="text-gray-400">Phase 3 Videos (A100)</div>
            <div className={`font-semibold mt-0.5 ${renderedCount === shots.length && shots.length > 0 ? 'text-emerald-400' : 'text-indigo-300'}`}>
              {renderedCount} / {shots.length} คลิป
            </div>
            <div className="text-[11px] text-gray-400">
              {currentProject.files.hasSubtitledMv ? '✅ รวมไฟล์ MV เสร็จแล้ว' : 'รอเรนเดอร์ครบ'}
            </div>
          </div>
        </div>
      )}

      {/* 3-Phase Navigation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => setPhase(1)}
          className={`p-3 rounded-xl border text-left transition ${
            phase === 1
              ? 'bg-indigo-600/20 border-indigo-500 text-white'
              : 'bg-studio-950 border-studio-800 text-gray-400 hover:border-studio-700'
          }`}
        >
          <div className="text-xs font-bold flex items-center space-x-1.5">
            <Music className="w-4 h-4 text-indigo-400" />
            <span>Phase 1: สคริปต์ & Storyboard</span>
          </div>
          <div className="text-[11px] opacity-80 mt-0.5">ลิงก์เพลง • 3 พล็อต • แก้ Prompt (0 เครดิต)</div>
        </button>

        <button
          type="button"
          onClick={() => setPhase(2)}
          className={`p-3 rounded-xl border text-left transition ${
            phase === 2
              ? 'bg-indigo-600/20 border-indigo-500 text-white'
              : 'bg-studio-950 border-studio-800 text-gray-400 hover:border-studio-700'
          }`}
        >
          <div className="text-xs font-bold flex items-center space-x-1.5">
            <ImageIcon className="w-4 h-4 text-emerald-400" />
            <span>Phase 2: Keyframes ล็อกหน้าตัวละคร</span>
          </div>
          <div className="text-[11px] opacity-80 mt-0.5">MiniMax-H3-Image (L4/A100) • แก้ทีละช๊อต</div>
        </button>

        <button
          type="button"
          onClick={() => setPhase(3)}
          className={`p-3 rounded-xl border text-left transition ${
            phase === 3
              ? 'bg-indigo-600/20 border-indigo-500 text-white'
              : 'bg-studio-950 border-studio-800 text-gray-400 hover:border-studio-700'
          }`}
        >
          <div className="text-xs font-bold flex items-center space-x-1.5">
            <Video className="w-4 h-4 text-rose-400" />
            <span>Phase 3: Render A100 & รวม MV</span>
          </div>
          <div className="text-[11px] opacity-80 mt-0.5">บังคับเฉพาะ A100 • ฝังซับไทย/อังกฤษ</div>
        </button>
      </div>

      {/* ================================================================= */}
      {/* PHASE 1: SCRIPT, PLOTS & STORYBOARD                               */}
      {/* ================================================================= */}
      {phase === 1 && (
        <div className="space-y-5">
          {(showNewForm || !currentProject) && (
            <div className="bg-studio-950 border border-indigo-500/40 rounded-xl p-4 space-y-3">
              <div className="text-sm font-semibold text-white">🎵 สร้าง/วิเคราะห์เพลงใหม่จาก Flow Music หรือไฟล์เสียง</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="text-xs text-gray-400 block mb-1">ลิงก์เพลง Flow Music หรือ Path ไฟล์เสียง</label>
                  <input
                    type="text"
                    value={flowUrl}
                    onChange={(e) => setFlowUrl(e.target.value)}
                    placeholder="https://www.flowmusic.app/song/..."
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 block mb-1">ชื่อโฟลเดอร์โปรเจกต์ (ภาษาอังกฤษ)</label>
                  <input
                    type="text"
                    value={projectSlugInput}
                    onChange={(e) => setProjectSlugInput(e.target.value)}
                    placeholder="เว้นว่างเพื่อตั้งอัตโนมัติ"
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-400 block mb-1">เนื้อเพลง (ถ้ามี — วางได้เลยไม่ต้องเสียเวลาให้ AI ถอด)</label>
                <textarea
                  rows={3}
                  value={lyricsInput}
                  onChange={(e) => setLyricsInput(e.target.value)}
                  placeholder="[Intro] ..."
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
              <button
                type="button"
                disabled={activeJob?.status === 'running'}
                onClick={() =>
                  startMvJob({
                    stage: 'pitch',
                    audio: flowUrl,
                    project: projectSlugInput.trim() || undefined,
                    lyrics: lyricsInput.trim() || undefined,
                    forcePlots: true,
                  })
                }
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center space-x-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>วิเคราะห์เพลง &amp; สร้าง 3 พล็อต MV (0 เครดิต Colab)</span>
              </button>
            </div>
          )}

          {/* 3-Plot Pitch Selection */}
          {plots.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">🎭 พล็อต MV ที่ AI เสนอ (เลือกสร้าง Storyboard)</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {plots.map((pl: any) => (
                  <div key={pl.plot_id} className="bg-studio-950 border border-studio-800 rounded-xl p-4 flex flex-col justify-between space-y-3">
                    <div>
                      <div className="text-xs font-bold text-indigo-300">แบบที่ {pl.plot_id}: {pl.title_th}</div>
                      <div className="text-[11px] text-amber-300 mt-1">{pl.visual_style_label}</div>
                      <p className="text-xs text-gray-300 mt-2 leading-relaxed">{pl.summary_th}</p>
                    </div>
                    <button
                      type="button"
                      disabled={activeJob?.status === 'running'}
                      onClick={() =>
                        startMvJob({
                          stage: 'prepare',
                          project: currentProject?.slug,
                          plotChoice: pl.plot_id,
                          skipKeyframes: true,
                          refEngine: 'none',
                          forceStoryboard: true,
                        })
                      }
                      className="w-full py-2 rounded-lg bg-studio-800 hover:bg-indigo-600 text-white text-xs font-semibold transition"
                    >
                      ใช้พล็อตนี้สร้าง Storyboard
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Characters Preview */}
          {characters.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">👤 คาแรกเตอร์หลัก (ใช้เป็น Reference &lt;Picture 1&gt; ล็อกหน้าทุกช๊อต)</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {characters.map((ch: any) => {
                  const refFname = `${ch.id}.png`;
                  const refFile = currentProject?.files.refs[refFname];
                  return (
                    <div key={ch.id} className="bg-studio-950 border border-studio-800 rounded-xl p-3 flex gap-3 items-start">
                      <div className="w-28 h-20 rounded-lg bg-studio-900 border border-studio-800 overflow-hidden shrink-0 flex items-center justify-center">
                        {refFile ? (
                          <img src={mediaUrl(`refs/${refFname}`, refFile.mtimeMs)} alt={ch.name} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[10px] text-gray-500">ยังไม่มีภาพ</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white">{ch.name} ({ch.id})</div>
                        <p className="text-[11px] text-gray-400 mt-1 line-clamp-3">{ch.appearance_prompt}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* PHASE 2: KEYFRAMES & CHARACTER LOCKING (MINIMAX-H3-IMAGE)         */}
      {/* ================================================================= */}
      {phase === 2 && (
        <div className="space-y-4">
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center space-x-2 text-xs font-semibold">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span className="text-white">สถานะ GPU สำหรับ Phase 2:</span>
                {connection.isConnected ? (
                  <span className={`px-2 py-0.5 rounded-full text-[11px] ${isL4OrA100Connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                    {gpuName || 'Connected'} ({(vramMb / 1024).toFixed(1)} GB)
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-rose-500/20 text-rose-300">
                    Colab ยังไม่เชื่อมต่อ (กด Connect ที่ Header หรือใช้ Local FLUX)
                  </span>
                )}
                <button
                  type="button"
                  onClick={onRefreshConnection}
                  className="text-[11px] text-indigo-400 hover:underline"
                >
                  เช็คใหม่
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-gray-300">
                <label className="flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={kfEngine === 'colab_minimax'}
                    onChange={() => setKfEngine('colab_minimax')}
                  />
                  <span>MiniMax-H3-Image Multi-Ref (&lt;Picture 1&gt; ล็อกหน้าตัวละครบน L4/A100 — แนะนำ)</span>
                </label>
                <label className="flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={kfEngine === 'local_flux'}
                    onChange={() => setKfEngine('local_flux')}
                  />
                  <span>Local FLUX ในเครื่อง (RTX 3080 ฟรี)</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!currentProject || activeJob?.status === 'running' || (kfEngine === 'colab_minimax' && !connection.isConnected)}
                onClick={() =>
                  startMvJob({
                    stage: 'keyframes',
                    project: currentProject?.slug,
                    kfEngine,
                    refEngine: kfEngine === 'colab_minimax' ? 'colab_minimax' : 'local_flux',
                    comfyUrl: connection.comfyUrl,
                    sidecarUrl: connection.sidecarUrl,
                  })
                }
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center space-x-1.5"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>เจน Keyframe ที่ยังขาด ({shots.length - kfCount} ช๊อต)</span>
              </button>

              <button
                type="button"
                disabled={!currentProject || activeJob?.status === 'running' || (kfEngine === 'colab_minimax' && !connection.isConnected)}
                onClick={() =>
                  startMvJob({
                    stage: 'keyframes',
                    project: currentProject?.slug,
                    kfEngine,
                    refEngine: 'none',
                    forceKeyframes: true,
                    comfyUrl: connection.comfyUrl,
                    sidecarUrl: connection.sidecarUrl,
                  })
                }
                className="px-3 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 disabled:opacity-40 text-gray-200 text-xs font-semibold"
              >
                เจนใหม่ทับทั้งหมด
              </button>
            </div>
          </div>

          {/* 41-Shot Keyframe Review Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-h-[680px] overflow-y-auto pr-1">
            {shots.map((shot: any) => {
              const sid = Number(shot.shot_id);
              const kfName = `shot_${String(sid).padStart(3, '0')}.png`;
              const kfFile = currentProject?.files.keyframes[kfName];
              const editedPrompt = promptEdits[sid] ?? shot.visual_prompt ?? '';
              const isDirty = promptEdits[sid] !== undefined && promptEdits[sid] !== shot.visual_prompt;

              return (
                <div key={sid} className="bg-studio-950 border border-studio-800 rounded-xl p-3 space-y-2.5 flex flex-col">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-white">
                      Shot #{sid} <span className="text-gray-400 font-normal">({shot.start_sec}s–{shot.end_sec}s)</span>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-studio-800 text-indigo-300">
                      {shot.character_id || 'scene'}
                    </span>
                  </div>

                  <div className="aspect-video rounded-lg bg-studio-900 border border-studio-800 overflow-hidden flex items-center justify-center relative">
                    {kfFile ? (
                      <img
                        src={mediaUrl(`keyframes/${kfName}`, kfFile.mtimeMs)}
                        alt={`Shot ${sid}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center text-gray-500 text-xs px-3">
                        ยังไม่มีภาพ Keyframe<br />
                        <span className="text-[10px]">กดเจนเพื่อล็อกภาพเฟรมแรกก่อนเรนเดอร์วิดีโอ</span>
                      </div>
                    )}
                  </div>

                  {shot.lyric_line && (
                    <div className="text-[11px] text-amber-300 truncate" title={shot.lyric_line}>
                      🎤 {shot.lyric_line}
                    </div>
                  )}

                  <textarea
                    rows={3}
                    value={editedPrompt}
                    onChange={(e) => setPromptEdits((prev) => ({ ...prev, [sid]: e.target.value }))}
                    className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-[11px] text-gray-200 focus:outline-none focus:border-indigo-500"
                  />

                  <div className="flex items-center gap-2 mt-auto">
                    {isDirty && (
                      <button
                        type="button"
                        disabled={savingShotId === sid}
                        onClick={() => handleSaveShot(sid, { visual_prompt: editedPrompt })}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center space-x-1"
                      >
                        <Save className="w-3 h-3" />
                        <span>บันทึก Prompt</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={activeJob?.status === 'running' || (kfEngine === 'colab_minimax' && !connection.isConnected)}
                      onClick={async () => {
                        if (isDirty) {
                          await handleSaveShot(sid, { visual_prompt: editedPrompt });
                        }
                        startMvJob({
                          stage: 'keyframes',
                          project: currentProject?.slug,
                          kfEngine,
                          refEngine: 'none',
                          shotId: sid,
                          forceKeyframes: true,
                          comfyUrl: connection.comfyUrl,
                          sidecarUrl: connection.sidecarUrl,
                        });
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-studio-800 hover:bg-emerald-600 disabled:opacity-40 text-white text-[11px] font-semibold flex items-center justify-center space-x-1 transition"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>เจนรูปช๊อตนี้ใหม่</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PHASE 3: STRICT A100 RENDERING & FINAL MV ASSEMBLY                */}
      {/* ================================================================= */}
      {phase === 3 && (
        <div className="space-y-4">
          {/* Strict A100 Guard Banner */}
          <div
            className={`rounded-xl p-4 border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
              isA100Connected
                ? 'bg-emerald-950/30 border-emerald-500/40'
                : 'bg-rose-950/30 border-rose-500/50'
            }`}
          >
            <div className="flex items-start space-x-3">
              {isA100Connected ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className={`text-xs font-bold ${isA100Connected ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {isA100Connected
                    ? `✅ NVIDIA A100 Ready (${gpuName} • ${(vramMb / 1024).toFixed(1)} GB VRAM)`
                    : `🛑 Strict A100 Guard: ต้องใช้ GPU NVIDIA A100 เท่านั้น (ขณะนี้: ${connection.isConnected ? `${gpuName} ${(vramMb / 1024).toFixed(1)}GB` : 'ยังไม่เชื่อมต่อ'})`}
                </div>
                <div className="text-[11px] text-gray-300 mt-0.5">
                  เพื่อป้องกันภาพเละและเสียเครดิตฟรี ระบบจะปฏิเสธการเรนเดอร์วิดีโอทันทีหากไม่ใช่ A100 (&gt;= 35 GB VRAM)
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onRefreshConnection}
              className="px-3 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-xs text-white shrink-0"
            >
              รีเฟรชสถานะ GPU
            </button>
          </div>

          {/* Render & Assemble Controls */}
          <div className="bg-studio-950 border border-studio-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-gray-300">
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDisconnect}
                  onChange={(e) => setAutoDisconnect(e.target.checked)}
                />
                <span>Auto-Disconnect Colab ทันทีเมื่อเรนเดอร์ครบ</span>
              </label>

              <label className="flex items-center space-x-2">
                <span>จำกัดช๊อต (เว้นว่าง=ทั้งหมด):</span>
                <input
                  type="number"
                  min={1}
                  value={maxShotsInput}
                  onChange={(e) => setMaxShotsInput(e.target.value)}
                  placeholder="ทั้งหมด"
                  className="w-20 bg-studio-900 border border-studio-700 rounded px-2 py-1 text-xs text-white"
                />
              </label>

              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPartial}
                  onChange={(e) => setAllowPartial(e.target.checked)}
                />
                <span>รวมไฟล์แม้ยังไม่ครบทุกช๊อต</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!currentProject || !isA100Connected || activeJob?.status === 'running'}
                onClick={() =>
                  startMvJob({
                    stage: 'render',
                    project: currentProject?.slug,
                    comfyUrl: connection.comfyUrl,
                    sidecarUrl: connection.sidecarUrl,
                    autoDisconnect,
                    maxShots: maxShotsInput ? Number(maxShotsInput) : undefined,
                  })
                }
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center space-x-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>เริ่ม Render วิดีโอบน A100 ({shots.length - renderedCount} ช๊อต)</span>
              </button>

              <button
                type="button"
                disabled={!currentProject || activeJob?.status === 'running'}
                onClick={() =>
                  startMvJob({
                    stage: 'assemble',
                    project: currentProject?.slug,
                    allowPartial,
                  })
                }
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center space-x-1.5"
              >
                <Film className="w-3.5 h-3.5" />
                <span>รวมคลิป MV + ฝังซับไตเติล</span>
              </button>
            </div>
          </div>

          {/* Final Master MV Outputs */}
          {(currentProject?.files.hasCleanMv || currentProject?.files.hasSubtitledMv) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {currentProject.files.hasCleanMv && (
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-white">
                    <span>🎬 Master MV (Clean — ไม่มีซับ)</span>
                    <a
                      href={mediaUrl('final_mv_clean.mp4')}
                      download="final_mv_clean.mp4"
                      className="text-indigo-400 hover:underline flex items-center space-x-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ดาวน์โหลด</span>
                    </a>
                  </div>
                  <video controls src={mediaUrl('final_mv_clean.mp4')} className="w-full rounded-lg bg-black" />
                </div>
              )}

              {currentProject.files.hasSubtitledMv && (
                <div className="bg-studio-950 border border-studio-800 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-white">
                    <span>🎤 Master MV (ฝังซับเนื้อเพลงไทย/อังกฤษ)</span>
                    <a
                      href={mediaUrl('final_mv_subtitled.mp4')}
                      download="final_mv_subtitled.mp4"
                      className="text-indigo-400 hover:underline flex items-center space-x-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ดาวน์โหลด</span>
                    </a>
                  </div>
                  <video controls src={mediaUrl('final_mv_subtitled.mp4')} className="w-full rounded-lg bg-black" />
                </div>
              )}
            </div>
          )}

          {/* Rendered Shots List */}
          {renderedCount > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">🎞️ คลิปที่เรนเดอร์เสร็จแล้ว ({renderedCount}/{shots.length})</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {shots
                  .filter((s: any) => {
                    const fname = `shot_${String(s.shot_id).padStart(3, '0')}_raw.mp4`;
                    return Boolean(currentProject?.files.shots[fname]);
                  })
                  .map((s: any) => {
                    const sid = Number(s.shot_id);
                    const fname = `shot_${String(sid).padStart(3, '0')}_raw.mp4`;
                    const fmeta = currentProject?.files.shots[fname];
                    return (
                      <div key={sid} className="bg-studio-950 border border-studio-800 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-white">Shot #{sid}</span>
                          <button
                            type="button"
                            onClick={() => handleSaveShot(sid, { status: 'pending' })}
                            className="text-[11px] text-amber-300 hover:underline"
                          >
                            Reset เพื่อเรนเดอร์ใหม่
                          </button>
                        </div>
                        <video controls src={mediaUrl(`shots/${fname}`, fmeta?.mtimeMs)} className="w-full rounded-lg bg-black" />
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live Job Console */}
      {activeJob && (
        <div className="bg-black/70 border border-studio-800 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center space-x-2">
              {activeJob.status === 'running' ? (
                <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
              ) : activeJob.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400" />
              )}
              <span className="font-semibold text-white">
                Job [{activeJob.stage.toUpperCase()}] — {activeJob.status.toUpperCase()}
              </span>
            </div>
            {activeJob.status === 'running' && (
              <button
                type="button"
                onClick={cancelActiveJob}
                className="px-2.5 py-1 rounded bg-rose-600/80 hover:bg-rose-600 text-white text-[11px] flex items-center space-x-1"
              >
                <Square className="w-3 h-3" />
                <span>ยกเลิกงาน</span>
              </button>
            )}
          </div>
          <pre className="text-[11px] font-mono text-gray-300 max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed">
            {activeJob.logs.join('\n')}
          </pre>
        </div>
      )}
    </div>
  );
};
