'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Terminal,
  ChevronUp,
  ChevronDown,
  RefreshCw,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  AlertTriangle,
  Search,
  Radio,
  Cpu,
  Monitor,
  Cloud,
  Activity,
  Loader2,
  Layers,
  Sparkles,
} from 'lucide-react';
import { ComfyApiClient } from '../lib/comfyApi';
import { ColabTelaActiveJob, GpuStats, LocalLiveStatus } from '../types';

type ConsoleSourceMode = 'auto' | 'local' | 'colab';
type LocalLogTab = 'auto' | 'comfyui' | 'tela' | 'pipeline';

interface ConsoleDrawerProps {
  sidecarUrl: string;
  isSidecarConnected: boolean;
  isRendering?: boolean;
  gpuName?: string;
  colabGpuStats?: GpuStats;
  colabTelaJob?: ColabTelaActiveJob | null;
  colabComfyQueueRunning?: number;
  comfyUrl?: string;
  ollamaUrl?: string;
  localStatus?: LocalLiveStatus | null;
  onLocalStatusUpdate?: (status: LocalLiveStatus) => void;
  onLocalPollingActiveChange?: (active: boolean) => void;
}

const SOURCE_MODE_STORAGE_KEY = 'studio_live_console_source_v1';

function shortGpuLabel(name?: string): string {
  if (!name || name.toLowerCase().includes('unavailable')) return 'GPU';
  return name
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^NVIDIA\s+/i, '')
    .trim();
}

function formatSeconds(sec?: number | null): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) return '';
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s < 10 ? '0' : ''}${s}s`;
}

export const ConsoleDrawer: React.FC<ConsoleDrawerProps> = ({
  sidecarUrl,
  isSidecarConnected,
  isRendering = false,
  gpuName,
  colabGpuStats,
  colabTelaJob = null,
  colabComfyQueueRunning = 0,
  comfyUrl = '',
  ollamaUrl = '',
  localStatus: externalLocalStatus = null,
  onLocalStatusUpdate,
  onLocalPollingActiveChange,
}) => {
  const isLocalSidecarUrl =
    sidecarUrl.includes('127.0.0.1') || sidecarUrl.includes('localhost');
  const isColabOnline = isSidecarConnected && !isLocalSidecarUrl;

  const [isOpen, setIsOpen] = useState(false);
  const [sourceMode, setSourceMode] = useState<ConsoleSourceMode>('auto');
  const [localLogTab, setLocalLogTab] = useState<LocalLogTab>('auto');
  const [isCloudHost, setIsCloudHost] = useState(false);

  // Colab log state
  const [colabLogs, setColabLogs] = useState<string>(
    isSidecarConnected
      ? 'กำลังเชื่อมต่อเพื่ออ่าน Log จาก Google Colab...'
      : '💡 Colab Sidecar Agent (พอร์ต 8189) ออฟไลน์อยู่ — สลับไปแท็บ "Local" เพื่อดูสถานะและ Log จากเครื่องตัวเองได้ทันทีครับ'
  );
  const [colabTotalLines, setColabTotalLines] = useState(0);
  const [colabHasError, setColabHasError] = useState(false);
  const [colabRecentErrors, setColabRecentErrors] = useState<string[]>([]);

  // Local status & log state
  const [internalLocalStatus, setInternalLocalStatus] = useState<LocalLiveStatus | null>(
    externalLocalStatus
  );
  const localStatus = internalLocalStatus ?? externalLocalStatus;

  const [isLoading, setIsLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [heightMode, setHeightMode] = useState<'compact' | 'standard' | 'expanded'>('standard');
  const [copied, setCopied] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  const terminalEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsCloudHost(window.location.hostname.endsWith('.vercel.app'));
    const saved = localStorage.getItem(SOURCE_MODE_STORAGE_KEY) as ConsoleSourceMode | null;
    if (saved === 'auto' || saved === 'local' || saved === 'colab') {
      setSourceMode(saved);
    }
  }, []);

  // Sync external lightweight status when drawer is closed (preserve fetched logs if present)
  useEffect(() => {
    if (!externalLocalStatus) return;
    setInternalLocalStatus((prev) => {
      if (externalLocalStatus.logs) return externalLocalStatus;
      if (prev?.logs) {
        return { ...externalLocalStatus, logs: prev.logs };
      }
      return externalLocalStatus;
    });
  }, [externalLocalStatus]);

  const handleChangeSourceMode = (next: ConsoleSourceMode) => {
    setSourceMode(next);
    try {
      localStorage.setItem(SOURCE_MODE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const localAvailable = !isCloudHost && localStatus?.available !== false;

  // Decide active source view (Local PC vs Colab)
  const effectiveSource: 'local' | 'colab' = (() => {
    if (sourceMode === 'local') return localAvailable ? 'local' : 'colab';
    if (sourceMode === 'colab') return 'colab';
    // Auto mode: prioritize whichever side is actively working or online
    if (!localAvailable) return 'colab';
    if (isRendering && !isLocalSidecarUrl) return 'colab';
    if (localStatus?.isBusy) return 'local';
    if (isColabOnline) return 'colab';
    return 'local';
  })();

  // Fetch Colab logs from Sidecar
  const fetchColabLogs = useCallback(async () => {
    if (!isSidecarConnected || !sidecarUrl) {
      setColabLogs(
        '💡 Colab Sidecar Agent (พอร์ต 8189) ออฟไลน์อยู่ — หากกำลังใช้งานโมเดลบนเครื่องตัวเอง สามารถดูสถานะสดได้ที่แท็บ "💻 Local" ครับ'
      );
      setColabTotalLines(0);
      setColabHasError(false);
      setColabRecentErrors([]);
      return;
    }

    setIsLoading(true);
    try {
      const data = await ComfyApiClient.getComfyLogs(sidecarUrl, 180);
      if (data) {
        setColabLogs(data.logs || 'ไม่มีข้อมูล Log');
        setColabTotalLines(data.total_lines || 0);
        setColabHasError(Boolean(data.has_error));
        setColabRecentErrors(Array.isArray(data.recent_errors) ? data.recent_errors : []);
      }
    } catch (e) {
      console.warn('Error fetching Colab logs:', e);
    } finally {
      setIsLoading(false);
    }
  }, [isSidecarConnected, sidecarUrl]);

  // Fetch Local live status + logs from Next.js server API
  const fetchLocalStatus = useCallback(
    async (includeLogs: boolean) => {
      if (isCloudHost) return;
      setIsLoading(true);
      try {
        const params = new URLSearchParams({
          includeLogs: includeLogs ? '1' : '0',
          lines: '180',
        });
        if (comfyUrl && (comfyUrl.includes('127.0.0.1') || comfyUrl.includes('localhost'))) {
          params.set('comfyUrl', comfyUrl);
        }
        if (ollamaUrl && (ollamaUrl.includes('127.0.0.1') || ollamaUrl.includes('localhost'))) {
          params.set('ollamaUrl', ollamaUrl);
        }
        const res = await fetch(`/api/local-live-status?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data: LocalLiveStatus = await res.json();
        setInternalLocalStatus((prev) => {
          if (data.logs || !prev?.logs) return data;
          return { ...data, logs: prev.logs };
        });
        onLocalStatusUpdate?.(data);
      } catch (e) {
        console.warn('Error fetching local live status:', e);
      } finally {
        setIsLoading(false);
      }
    },
    [isCloudHost, comfyUrl, ollamaUrl, onLocalStatusUpdate]
  );

  const handleManualRefresh = () => {
    if (effectiveSource === 'local') {
      fetchLocalStatus(true);
    } else {
      fetchColabLogs();
    }
  };

  // Poll Colab logs when Colab view is active (or Colab is connected/rendering)
  useEffect(() => {
    if (effectiveSource !== 'colab') return;
    fetchColabLogs();
    if (!autoRefresh || !isSidecarConnected) return;

    const intervalMs = isRendering ? 2500 : isOpen ? 4500 : 9000;
    const timer = setInterval(fetchColabLogs, intervalMs);
    return () => clearInterval(timer);
  }, [effectiveSource, autoRefresh, isSidecarConnected, isRendering, isOpen, fetchColabLogs]);

  // Poll Local live status + logs when drawer is OPEN and viewing Local
  const isActivelyPollingLocal = !isCloudHost && isOpen && effectiveSource === 'local' && autoRefresh;

  useEffect(() => {
    onLocalPollingActiveChange?.(isActivelyPollingLocal);
  }, [isActivelyPollingLocal, onLocalPollingActiveChange]);

  useEffect(() => {
    if (isCloudHost || !isOpen || effectiveSource !== 'local') return;
    fetchLocalStatus(true);
    if (!autoRefresh) return;

    const intervalMs = localStatus?.isBusy ? 2000 : 3500;
    const timer = setInterval(() => {
      fetchLocalStatus(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isCloudHost, isOpen, effectiveSource, autoRefresh, localStatus?.isBusy, fetchLocalStatus]);

  // Resolve which local log channel to show
  const activeGen = localStatus?.generation;
  const isLocalGenActive =
    Boolean(activeGen) &&
    ['queueing', 'executing', 'cancelling'].includes(activeGen?.status || '');
  const activePipelineJob =
    localStatus?.pipelineJobs?.find((j) => j.status === 'running') ||
    localStatus?.pipelineJobs?.[0] ||
    null;

  const resolvedLocalLogChannel: 'comfyui' | 'tela' | 'pipeline' = (() => {
    if (localLogTab !== 'auto') return localLogTab;
    if (isLocalGenActive && activeGen?.engine === 'tela') return 'tela';
    if (isLocalGenActive) return 'comfyui';
    if (activePipelineJob?.status === 'running') return 'pipeline';
    if (
      (localStatus?.services.comfyui.queueRunning || 0) > 0 ||
      (localStatus?.services.comfyui.queuePending || 0) > 0
    ) {
      return 'comfyui';
    }
    const logs = localStatus?.logs;
    if (
      logs?.tela?.lines.length &&
      localStatus?.services.tela.online &&
      !localStatus?.services.comfyui.online
    ) {
      return 'tela';
    }
    if (logs?.comfyui?.lines.length) return 'comfyui';
    if (logs?.pipeline?.lines.length) return 'pipeline';
    if (logs?.tela?.lines.length) return 'tela';
    return 'comfyui';
  })();

  const activeLocalBucket = localStatus?.logs?.[resolvedLocalLogChannel];

  // Build fallback placeholder lines for Local view when a selected log channel is empty
  const buildLocalEmptyMessage = (): string[] => {
    if (!localStatus) {
      return ['กำลังเชื่อมต่อเพื่ออ่านสถานะและ Log จากเครื่อง Local PC...'];
    }
    if (!localStatus.available) {
      return ['โหมด Cloud (Vercel) ไม่สามารถอ่านสถานะเครื่อง Local PC ได้โดยตรง'];
    }
    if (resolvedLocalLogChannel === 'pipeline') {
      return [
        '💡 ยังไม่มีงาน Novel Storyboard หรือ MV Pipeline ที่รันในเซสชันนี้',
        'เมื่อกดสั่งงานในแท็บ Storyboard หรือ MV Studio สถานะและ Log สดจะแสดงที่นี่อัตโนมัติครับ',
      ];
    }
    if (resolvedLocalLogChannel === 'tela') {
      return localStatus.services.tela.online
        ? ['🚀 Tela Engine (:8765) ออนไลน์อยู่ — ยังไม่มี Log ใหม่ในไฟล์ tela_serve.log']
        : [
            '💡 Local Tela Engine (:8765) ยังไม่ได้เปิดใช้งานอยู่ (Standby)',
            'เมื่อสั่งเจนภาพด้วย MiniMax-H3-Image หรือเปิด Tela ผ่าน FLUX Hub (:8210) Log สดจะสตรีมขึ้นมาอัตโนมัติครับ',
          ];
    }
    return localStatus.services.comfyui.online
      ? ['🎨 Local ComfyUI (:8188) ออนไลน์อยู่ — กำลังรอข้อความ Log ล่าสุด...']
      : [
          '💡 Local ComfyUI (:8188) ยังไม่ได้เปิดทำงานอยู่ (Standby)',
          '• สามารถเช็ก GPU/VRAM และโมเดล Ollama ด้านบนได้แบบ Real-time ทันที',
          '• เมื่อสั่งเจนภาพผ่าน Local PC (FLUX Hub :8210) หรือเปิด ComfyUI Log จะสตรีมขึ้นมาอัตโนมัติครับ',
        ];
  };

  const activeLinesRaw: string[] =
    effectiveSource === 'local'
      ? activeLocalBucket && activeLocalBucket.lines.length > 0
        ? activeLocalBucket.lines
        : buildLocalEmptyMessage()
      : colabLogs.split('\n');

  const activeTotalLines =
    effectiveSource === 'local'
      ? activeLocalBucket?.totalLines || 0
      : colabTotalLines;

  const localAnyError = Boolean(
    activeGen?.status === 'error' ||
      activePipelineJob?.status === 'failed' ||
      localStatus?.logs?.comfyui?.hasError ||
      localStatus?.logs?.tela?.hasError ||
      localStatus?.logs?.pipeline?.hasError
  );

  const activeHasError =
    effectiveSource === 'local'
      ? Boolean(
          activeLocalBucket?.hasError ||
            (resolvedLocalLogChannel === 'comfyui' && activeGen?.status === 'error' && activeGen.engine !== 'tela') ||
            (resolvedLocalLogChannel === 'tela' && activeGen?.status === 'error' && activeGen.engine === 'tela') ||
            (resolvedLocalLogChannel === 'pipeline' && activePipelineJob?.status === 'failed')
        )
      : colabHasError;

  const activeErrorSnippet = (() => {
    if (effectiveSource === 'colab') {
      return colabRecentErrors[colabRecentErrors.length - 1] || '';
    }
    if (activeGen?.status === 'error' && activeGen.error_msg) {
      return activeGen.error_msg;
    }
    if (activeLocalBucket?.recentErrors?.length) {
      return activeLocalBucket.recentErrors[activeLocalBucket.recentErrors.length - 1];
    }
    return '';
  })();

  // Strip ANSI escape codes and apply search filter
  const displayLines = activeLinesRaw
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, ''))
    .filter((line) => {
      if (!filterText.trim()) return true;
      return line.toLowerCase().includes(filterText.toLowerCase());
    });

  const lastDisplayLine = displayLines[displayLines.length - 1] || '';

  // Scroll ONLY inside the terminal container (never pull outer page)
  useEffect(() => {
    if (autoScroll && isOpen && terminalEndRef.current?.parentElement) {
      const container = terminalEndRef.current.parentElement;
      container.scrollTop = container.scrollHeight;
    }
  }, [displayLines.length, activeTotalLines, lastDisplayLine, resolvedLocalLogChannel, effectiveSource, isOpen, autoScroll]);

  const handleCopyLogs = () => {
    navigator.clipboard.writeText(activeLinesRaw.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const heightClass =
    heightMode === 'compact'
      ? 'h-72'
      : heightMode === 'standard'
      ? 'h-[28rem]'
      : 'h-[40rem] max-h-[86vh]';

  // Local hardware numbers
  const localGpu = localStatus?.gpu;
  const localVramUsedGb = localGpu ? localGpu.memory_used_mb / 1024 : 0;
  const localVramTotalGb = localGpu ? localGpu.memory_total_mb / 1024 : 0;
  const localVramPct =
    localVramTotalGb > 0 ? Math.min(100, Math.round((localVramUsedGb / localVramTotalGb) * 100)) : 0;
  const localOllamaModels = localStatus?.services.ollama.runningModels || [];

  const isActiveRendering =
    effectiveSource === 'local' ? Boolean(localStatus?.isBusy) : isRendering;
  const pillHasError = effectiveSource === 'local' ? localAnyError : colabHasError;
  const activeGpuLabel =
    effectiveSource === 'local'
      ? shortGpuLabel(localGpu?.name)
      : shortGpuLabel(gpuName || colabGpuStats?.name);

  return (
    <div className="fixed bottom-[64px] md:bottom-0 right-4 z-50 transition-all duration-300">
      {/* 1. Collapsed Dock Button (Pill) */}
      {!isOpen && (
        <button
          onClick={() => {
            setIsOpen(true);
            if (effectiveSource === 'local') {
              fetchLocalStatus(true);
            } else {
              fetchColabLogs();
            }
          }}
          className={`flex items-center space-x-2 px-3.5 py-2.5 rounded-t-xl shadow-2xl border transition text-xs font-mono font-medium max-w-[92vw] ${
            pillHasError
              ? 'bg-rose-950/95 text-rose-200 border-rose-600 hover:bg-rose-900'
              : isActiveRendering
              ? effectiveSource === 'local'
                ? 'bg-emerald-950/95 text-emerald-100 border-emerald-500/80 hover:bg-emerald-900/90'
                : 'bg-indigo-950/95 text-indigo-200 border-indigo-500 hover:bg-indigo-900 animate-pulse'
              : 'bg-studio-900/95 text-gray-200 border-studio-700 hover:bg-studio-800'
          }`}
        >
          {effectiveSource === 'local' ? (
            <Monitor className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Terminal className="w-4 h-4 text-indigo-400 shrink-0" />
          )}

          <span className="shrink-0 font-semibold">
            {effectiveSource === 'local' ? 'Local Live' : 'Colab Console'}
          </span>

          {effectiveSource === 'local' ? (
            <>
              {localStatus?.isBusy ? (
                <span className="flex items-center space-x-1 text-emerald-300 font-sans text-[10px] bg-emerald-500/20 px-2 py-0.5 rounded border border-emerald-500/40 max-w-[200px]">
                  <Radio className="w-3 h-3 animate-spin text-emerald-400 shrink-0" />
                  <span className="truncate">{localStatus.activeSummary}</span>
                </span>
              ) : localGpu && localVramTotalGb > 0 ? (
                <span className="hidden sm:inline-flex items-center space-x-1.5 text-[10px] text-gray-300 bg-studio-950/90 px-2 py-0.5 rounded border border-studio-700">
                  <span>
                    VRAM {localVramUsedGb.toFixed(1)}/{localVramTotalGb.toFixed(0)}G
                  </span>
                  {localGpu.temperature_c > 0 && (
                    <span
                      className={
                        localGpu.temperature_c >= 80
                          ? 'text-rose-400'
                          : localGpu.temperature_c >= 72
                          ? 'text-amber-300'
                          : 'text-cyan-300'
                      }
                    >
                      {Math.round(localGpu.temperature_c)}°C
                    </span>
                  )}
                </span>
              ) : null}

              {!localStatus?.isBusy && localOllamaModels.length > 0 && (
                <span className="hidden md:inline-flex items-center space-x-1 text-[10px] text-emerald-300 bg-emerald-500/15 px-1.5 py-0.5 rounded border border-emerald-500/30 font-sans">
                  <span>🦙 {localOllamaModels[0].name.split(':')[0]}</span>
                </span>
              )}

              {localAnyError && (
                <span className="flex items-center space-x-1 text-rose-300 font-sans text-[10px] bg-rose-500/20 px-2 py-0.5 rounded border border-rose-500/30 shrink-0">
                  <AlertTriangle className="w-3 h-3 text-rose-400" />
                  <span>Error</span>
                </span>
              )}

              {isColabOnline && (
                <span
                  title="Colab ก็ออนไลน์อยู่ด้วย (คลิกเพื่อสลับดูได้)"
                  className="w-2 h-2 rounded-full bg-indigo-400 shrink-0"
                />
              )}
            </>
          ) : (
            <>
              {colabTelaJob ? (
                <span className="flex items-center space-x-1 text-fuchsia-200 font-sans text-[10px] bg-fuchsia-950/70 px-2 py-0.5 rounded border border-fuchsia-500/40">
                  <Radio className="w-3 h-3 animate-spin text-fuchsia-400" />
                  <span>
                    ☁️ Colab Tela {Math.round(colabTelaJob.progress || 0)}% ({formatSeconds(colabTelaJob.elapsed_s)})
                  </span>
                </span>
              ) : isRendering || colabComfyQueueRunning > 0 ? (
                <span className="flex items-center space-x-1 text-emerald-400 font-sans text-[10px] bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                  <Radio className="w-3 h-3 animate-spin text-emerald-400" />
                  <span>
                    ☁️ Colab Rendering
                    {colabGpuStats && colabGpuStats.utilization_gpu_pct > 0
                      ? ` • GPU ${Math.round(colabGpuStats.utilization_gpu_pct)}%`
                      : '...'}
                  </span>
                </span>
              ) : null}

              {colabHasError ? (
                <span className="flex items-center space-x-1 text-rose-300 font-sans text-[10px] bg-rose-500/20 px-2 py-0.5 rounded border border-rose-500/30">
                  <AlertTriangle className="w-3 h-3 text-rose-400" />
                  <span>Error Detected</span>
                </span>
              ) : (
                <span className="text-[10px] text-gray-500 font-mono">
                  ({colabTotalLines} lines)
                </span>
              )}
            </>
          )}

          <ChevronUp className="w-3.5 h-3.5 text-gray-400 ml-0.5 shrink-0" />
        </button>
      )}

      {/* 2. Expanded Live View & Terminal Window */}
      {isOpen && (
        <div
          className={`w-[96vw] sm:w-[700px] lg:w-[880px] ${heightClass} flex flex-col bg-studio-950 border border-studio-700 rounded-t-2xl shadow-2xl overflow-hidden backdrop-blur-xl`}
        >
          {/* Top Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-studio-900/95 border-b border-studio-800 text-xs">
            <div className="flex items-center space-x-2 min-w-0">
              <div
                className="w-3 h-3 rounded-full bg-rose-500/80 cursor-pointer shrink-0"
                title="Close"
                onClick={() => setIsOpen(false)}
              />
              <div
                className="w-3 h-3 rounded-full bg-amber-500/80 cursor-pointer shrink-0"
                title="Compact / Standard"
                onClick={() =>
                  setHeightMode(heightMode === 'standard' ? 'compact' : 'standard')
                }
              />
              <div
                className="w-3 h-3 rounded-full bg-emerald-500/80 cursor-pointer shrink-0"
                title="Expand / Standard"
                onClick={() =>
                  setHeightMode(heightMode === 'expanded' ? 'standard' : 'expanded')
                }
              />

              <div className="flex items-center space-x-1.5 ml-1 font-mono text-gray-100">
                <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="font-semibold hidden sm:inline">Live View</span>
              </div>

              {/* Source Switcher: Auto / Local PC / Colab */}
              <div className="flex items-center bg-studio-950 border border-studio-700 rounded-lg p-0.5 text-[11px] font-sans">
                <button
                  type="button"
                  onClick={() => handleChangeSourceMode('auto')}
                  className={`px-2 py-0.5 rounded-md transition font-medium ${
                    sourceMode === 'auto'
                      ? 'bg-studio-700 text-white shadow-sm'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                  title="เลือกฝั่งที่กำลังทำงานหรือออนไลน์อยู่ให้อัตโนมัติ"
                >
                  ⚡ Auto
                </button>
                {localAvailable && (
                  <button
                    type="button"
                    onClick={() => {
                      handleChangeSourceMode('local');
                      fetchLocalStatus(true);
                    }}
                    className={`px-2 py-0.5 rounded-md transition font-medium flex items-center space-x-1 ${
                      sourceMode === 'local'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : effectiveSource === 'local' && sourceMode === 'auto'
                        ? 'text-emerald-300 hover:text-white'
                        : 'text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    <Monitor className="w-3 h-3" />
                    <span>Local</span>
                    {localStatus?.isBusy && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-ping" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    handleChangeSourceMode('colab');
                    fetchColabLogs();
                  }}
                  className={`px-2 py-0.5 rounded-md transition font-medium flex items-center space-x-1 ${
                    sourceMode === 'colab'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : effectiveSource === 'colab' && sourceMode === 'auto'
                      ? 'text-indigo-300 hover:text-white'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  <Cloud className="w-3 h-3" />
                  <span>Colab</span>
                  {isColabOnline && (
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-300" />
                  )}
                </button>
              </div>
            </div>

            {/* Right Controls */}
            <div className="flex items-center space-x-1.5">
              <div className="relative hidden sm:block">
                <Search className="w-3 h-3 text-gray-500 absolute left-2 top-1.5" />
                <input
                  type="text"
                  placeholder="Filter logs..."
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  className="bg-studio-950 border border-studio-700 rounded-md pl-6 pr-2 py-0.5 text-[11px] text-gray-200 focus:outline-none focus:border-emerald-500 w-32"
                />
              </div>

              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isLoading}
                title="Refresh now"
                className="p-1 rounded hover:bg-studio-800 text-gray-400 hover:text-white transition"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-emerald-400' : ''}`}
                />
              </button>

              <button
                type="button"
                onClick={handleCopyLogs}
                title="Copy logs"
                className="p-1 rounded hover:bg-studio-800 text-gray-400 hover:text-white transition"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  setHeightMode(heightMode === 'expanded' ? 'standard' : 'expanded')
                }
                title="Toggle height"
                className="p-1 rounded hover:bg-studio-800 text-gray-400 hover:text-white transition hidden sm:inline-block"
              >
                {heightMode === 'expanded' ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Minimize"
                className="p-1 rounded hover:bg-studio-800 text-gray-400 hover:text-rose-400 transition"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* LIVE STATUS DASHBOARD STRIP */}
          {effectiveSource === 'local' ? (
            <div className="bg-studio-900/70 border-b border-studio-800 px-3.5 py-2 space-y-2 text-[11px]">
              {/* Row 1: GPU / VRAM / Temp + System RAM */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <div className="flex items-center space-x-1.5 text-emerald-300 font-semibold">
                    <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate max-w-[180px]">
                      {localGpu ? shortGpuLabel(localGpu.name) : 'Local GPU'}
                    </span>
                  </div>

                  {localGpu && localVramTotalGb > 0 && (
                    <div className="flex items-center space-x-2">
                      <div className="w-20 h-1.5 rounded-full bg-studio-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            localVramPct >= 90
                              ? 'bg-rose-500'
                              : localVramPct >= 75
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                          }`}
                          style={{ width: `${localVramPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-gray-200">
                        {localVramUsedGb.toFixed(1)}/{localVramTotalGb.toFixed(0)} GB
                      </span>
                      <span className="font-mono text-cyan-300">
                        GPU {Math.round(localGpu.utilization_gpu_pct)}%
                      </span>
                      {localGpu.temperature_c > 0 && (
                        <span
                          className={`font-mono ${
                            localGpu.temperature_c >= 82
                              ? 'text-rose-400 font-semibold'
                              : localGpu.temperature_c >= 74
                              ? 'text-amber-300'
                              : 'text-gray-300'
                          }`}
                        >
                          {Math.round(localGpu.temperature_c)}°C
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {localStatus?.ram && localStatus.ram.total_gb > 0 && (
                  <div className="font-mono text-[10px] text-gray-400">
                    RAM {localStatus.ram.used_gb.toFixed(1)}/{localStatus.ram.total_gb.toFixed(0)} GB ({localStatus.ram.percent}%)
                  </div>
                )}
              </div>

              {/* Row 2: Local Services Status Pills */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span
                  className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md border ${
                    localStatus?.services.fluxHub.online
                      ? 'bg-cyan-500/10 text-cyan-200 border-cyan-500/30'
                      : 'bg-studio-950 text-gray-500 border-studio-800'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localStatus?.services.fluxHub.online ? 'bg-cyan-400' : 'bg-gray-600'
                    }`}
                  />
                  <span>FLUX Hub :8210</span>
                </span>

                <span
                  className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md border ${
                    localStatus?.services.comfyui.online
                      ? 'bg-indigo-500/15 text-indigo-200 border-indigo-500/35'
                      : 'bg-studio-950 text-gray-500 border-studio-800'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localStatus?.services.comfyui.online ? 'bg-indigo-400' : 'bg-gray-600'
                    }`}
                  />
                  <span>ComfyUI :8188</span>
                  {((localStatus?.services.comfyui.queueRunning || 0) > 0 ||
                    (localStatus?.services.comfyui.queuePending || 0) > 0) && (
                    <span className="font-mono text-indigo-300 font-bold">
                      (Q:{localStatus?.services.comfyui.queueRunning}/
                      {localStatus?.services.comfyui.queuePending})
                    </span>
                  )}
                </span>

                <span
                  className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md border ${
                    localStatus?.services.tela.online
                      ? 'bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-500/35'
                      : 'bg-studio-950 text-gray-500 border-studio-800'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localStatus?.services.tela.online ? 'bg-fuchsia-400' : 'bg-gray-600'
                    }`}
                  />
                  <span>
                    Tela :8765
                    {localStatus?.services.tela.activeProfile
                      ? ` (${localStatus.services.tela.activeProfile})`
                      : ''}
                  </span>
                </span>

                <span
                  className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md border ${
                    localStatus?.services.ollama.online
                      ? localOllamaModels.length > 0
                        ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35'
                        : 'bg-emerald-500/5 text-emerald-300/80 border-emerald-500/20'
                      : 'bg-studio-950 text-gray-500 border-studio-800'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localStatus?.services.ollama.online ? 'bg-emerald-400' : 'bg-gray-600'
                    }`}
                  />
                  <span>
                    🦙 Ollama:{' '}
                    {!localStatus?.services.ollama.online
                      ? 'Offline'
                      : localOllamaModels.length > 0
                      ? localOllamaModels
                          .map((m) => `${m.name} (${m.vram_gb.toFixed(1)}G)`)
                          .join(', ')
                      : 'Idle (0 โมเดลใน VRAM)'}
                  </span>
                </span>
              </div>

              {/* Row 3: Live Progress Bar when Local Generation or Pipeline Job is Active */}
              {(isLocalGenActive || activePipelineJob?.status === 'running') && (
                <div className="rounded-lg bg-studio-950/90 border border-emerald-500/35 px-2.5 py-1.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center space-x-1.5 text-emerald-200 min-w-0">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                      <span className="font-semibold truncate">
                        {isLocalGenActive && activeGen
                          ? `${activeGen.engine === 'tela' ? '🚀 Tela' : '🎨 ComfyUI'}: ${
                              activeGen.current_node || activeGen.status
                            }`
                          : activePipelineJob
                          ? `🎬 ${activePipelineJob.kind.toUpperCase()} [${activePipelineJob.stage}] • ${activePipelineJob.project}`
                          : 'กำลังทำงาน...'}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2 font-mono text-[10px] text-gray-300 shrink-0">
                      {isLocalGenActive && activeGen ? (
                        <>
                          {activeGen.max_steps > 0 && (
                            <span className="text-cyan-300">
                              Step {activeGen.step}/{activeGen.max_steps}
                            </span>
                          )}
                          <span className="text-emerald-300 font-bold">
                            {Math.round(activeGen.progress || 0)}%
                          </span>
                          {activeGen.elapsed_seconds > 0 && (
                            <span className="text-gray-400">
                              {formatSeconds(activeGen.elapsed_seconds)}
                              {activeGen.estimated_remaining_seconds
                                ? ` / เหลือ ~${formatSeconds(activeGen.estimated_remaining_seconds)}`
                                : ''}
                            </span>
                          )}
                        </>
                      ) : activePipelineJob?.latestLine ? (
                        <span className="text-gray-400 max-w-[240px] truncate">
                          {activePipelineJob.latestLine}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {isLocalGenActive && activeGen && (
                    <div className="w-full h-1.5 rounded-full bg-studio-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-indigo-400 transition-all duration-300"
                        style={{
                          width: `${Math.max(4, Math.min(100, Math.round(activeGen.progress || 0)))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Row 4: Local Log Channel Sub-Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLocalLogTab('auto')}
                    className={`px-2 py-0.5 rounded-md border transition flex items-center space-x-1 ${
                      localLogTab === 'auto'
                        ? 'bg-emerald-600/25 border-emerald-500/60 text-emerald-200 font-semibold'
                        : 'bg-studio-950 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>
                      Auto →{' '}
                      {resolvedLocalLogChannel === 'comfyui'
                        ? 'ComfyUI'
                        : resolvedLocalLogChannel === 'tela'
                        ? 'Tela'
                        : 'Pipeline'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLocalLogTab('comfyui')}
                    className={`px-2 py-0.5 rounded-md border transition flex items-center space-x-1 ${
                      localLogTab === 'comfyui'
                        ? 'bg-indigo-600/25 border-indigo-500/60 text-indigo-200 font-semibold'
                        : 'bg-studio-950 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    <span>🎨 ComfyUI</span>
                    <span className="font-mono text-[10px] opacity-75">
                      ({localStatus?.logs?.comfyui?.totalLines || 0})
                    </span>
                    {localStatus?.logs?.comfyui?.hasError && (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setLocalLogTab('tela')}
                    className={`px-2 py-0.5 rounded-md border transition flex items-center space-x-1 ${
                      localLogTab === 'tela'
                        ? 'bg-fuchsia-600/25 border-fuchsia-500/60 text-fuchsia-200 font-semibold'
                        : 'bg-studio-950 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    <span>🚀 Tela</span>
                    <span className="font-mono text-[10px] opacity-75">
                      ({localStatus?.logs?.tela?.totalLines || 0})
                    </span>
                    {localStatus?.logs?.tela?.hasError && (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setLocalLogTab('pipeline')}
                    className={`px-2 py-0.5 rounded-md border transition flex items-center space-x-1 ${
                      localLogTab === 'pipeline'
                        ? 'bg-amber-600/25 border-amber-500/60 text-amber-200 font-semibold'
                        : 'bg-studio-950 border-studio-800 text-gray-400 hover:text-gray-200'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Novel/MV</span>
                    <span className="font-mono text-[10px] opacity-75">
                      ({localStatus?.logs?.pipeline?.totalLines || 0})
                    </span>
                    {activePipelineJob?.status === 'running' && (
                      <Loader2 className="w-2.5 h-2.5 animate-spin text-amber-300" />
                    )}
                    {localStatus?.logs?.pipeline?.hasError && (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                    )}
                  </button>
                </div>

                <span className="text-[10px] font-mono text-gray-500 hidden md:inline truncate max-w-[220px]">
                  {resolvedLocalLogChannel === 'pipeline'
                    ? localStatus?.logs?.pipeline?.label || ''
                    : activeLocalBucket?.source
                    ? `Source: ${activeLocalBucket.source}`
                    : ''}
                </span>
              </div>
            </div>
          ) : (
            <div className="bg-studio-900/60 border-b border-studio-800 px-3.5 py-1.5 space-y-1.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2 text-indigo-200 font-mono">
                  <Cloud className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Colab ComfyUI Console</span>
                  <span className="text-[10px] text-gray-500">
                    (Port 8188 • {colabTotalLines} lines)
                  </span>
                </div>
                {colabGpuStats && colabGpuStats.memory_total_mb > 0 && (
                  <div className="flex items-center space-x-2 font-mono text-[10px] text-gray-300">
                    <span className="text-indigo-300">{shortGpuLabel(colabGpuStats.name)}</span>
                    <span>
                      VRAM {(colabGpuStats.memory_used_mb / 1024).toFixed(1)}/
                      {(colabGpuStats.memory_total_mb / 1024).toFixed(0)} GB
                    </span>
                    {colabGpuStats.utilization_gpu_pct > 0 && (
                      <span className="text-cyan-300">
                        GPU {Math.round(colabGpuStats.utilization_gpu_pct)}%
                      </span>
                    )}
                    {colabGpuStats.temperature_c > 0 && (
                      <span className="text-gray-400">{Math.round(colabGpuStats.temperature_c)}°C</span>
                    )}
                  </div>
                )}
              </div>

              {(colabTelaJob || isRendering || colabComfyQueueRunning > 0) && (
                <div
                  className={`rounded-lg px-2.5 py-1.5 space-y-1 border ${
                    colabTelaJob
                      ? 'bg-fuchsia-950/40 border-fuchsia-500/40'
                      : 'bg-indigo-950/40 border-indigo-500/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center space-x-1.5 min-w-0">
                      <Loader2
                        className={`w-3.5 h-3.5 animate-spin shrink-0 ${
                          colabTelaJob ? 'text-fuchsia-400' : 'text-indigo-400'
                        }`}
                      />
                      <span
                        className={`font-semibold truncate ${
                          colabTelaJob ? 'text-fuchsia-200' : 'text-indigo-200'
                        }`}
                      >
                        {colabTelaJob
                          ? `☁️ Colab Tela: ${colabTelaJob.status} (${Math.round(colabTelaJob.progress || 0)}%)`
                          : `☁️ Colab กำลังเรนเดอร์ (ComfyUI Queue: ${colabComfyQueueRunning || 1}) • GPU ${Math.round(colabGpuStats?.utilization_gpu_pct || 0)}%`}
                      </span>
                    </div>
                    {colabTelaJob && (
                      <div className="flex items-center space-x-2 font-mono text-[10px] text-gray-300 shrink-0">
                        {(colabTelaJob.size || colabTelaJob.frames) && (
                          <span className="text-gray-400">
                            {[colabTelaJob.size, colabTelaJob.frames ? `${colabTelaJob.frames}f` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                        <span className="text-fuchsia-300 font-bold">
                          {formatSeconds(colabTelaJob.elapsed_s)}
                        </span>
                      </div>
                    )}
                  </div>
                  {colabTelaJob && (
                    <div className="w-full h-1.5 rounded-full bg-studio-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 via-purple-400 to-indigo-400 transition-all duration-300"
                        style={{
                          width: `${Math.max(4, Math.min(100, Math.round(colabTelaJob.progress || 0)))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Alert Banner if recent errors detected */}
          {activeHasError && activeErrorSnippet && (
            <div className="bg-rose-950/80 border-b border-rose-800/80 px-4 py-2 flex items-start space-x-2 text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <span className="font-bold text-rose-300">
                  {effectiveSource === 'local'
                    ? 'ตรวจพบข้อผิดพลาดฝั่ง Local:'
                    : 'ตรวจพบข้อผิดพลาดล่าสุดใน Colab (Execution Error):'}
                </span>
                <p className="font-mono text-[11px] text-rose-200/90 truncate mt-0.5">
                  {activeErrorSnippet}
                </p>
              </div>
            </div>
          )}

          {/* Terminal Console View */}
          <div className="flex-1 p-3 overflow-y-auto font-mono text-[11px] leading-relaxed bg-black/95 text-gray-300 select-text">
            {displayLines.length === 0 ? (
              <p className="text-gray-500 italic">
                ไม่มีข้อมูลที่ตรงกับคำค้นหา: &quot;{filterText}&quot;
              </p>
            ) : (
              displayLines.map((line, idx) => {
                const lower = line.toLowerCase();
                let colorClass = 'text-gray-300';

                if (
                  lower.includes('error') ||
                  lower.includes('traceback') ||
                  lower.includes('exception') ||
                  lower.includes('outofmemoryerror') ||
                  lower.includes('failed') ||
                  lower.includes('fatal')
                ) {
                  colorClass = 'text-rose-400 font-semibold bg-rose-950/40 px-1 rounded';
                } else if (lower.includes('warning') || lower.includes('deprecated')) {
                  colorClass = 'text-amber-300';
                } else if (
                  lower.includes('download') ||
                  lower.includes('loading') ||
                  lower.includes('fetch') ||
                  lower.includes('step') ||
                  lower.includes('it/s') ||
                  lower.includes('s/it') ||
                  lower.includes('%|')
                ) {
                  colorClass = 'text-cyan-300';
                } else if (
                  lower.includes('success') ||
                  lower.includes('complete') ||
                  lower.includes('connected') ||
                  lower.includes('ready') ||
                  lower.includes('saved') ||
                  lower.includes('start')
                ) {
                  colorClass = 'text-emerald-300';
                }

                return (
                  <div key={idx} className={`whitespace-pre-wrap break-all ${colorClass}`}>
                    {line}
                  </div>
                );
              })
            )}
            <div ref={terminalEndRef} />
          </div>

          {/* Bottom Bar within Drawer */}
          <div className="px-4 py-1.5 bg-studio-900 border-t border-studio-800 flex items-center justify-between text-[11px] text-gray-400 font-mono">
            <div className="flex items-center space-x-3">
              <label className="flex items-center space-x-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                  className="rounded accent-emerald-500 w-3 h-3"
                />
                <span>Auto-Scroll</span>
              </label>

              <label className="flex items-center space-x-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="rounded accent-emerald-500 w-3 h-3"
                />
                <span>Auto-Refresh (Live)</span>
              </label>
            </div>

            <span className="text-gray-400 text-[10px] truncate max-w-[50%]">
              {effectiveSource === 'local'
                ? localStatus?.isBusy
                  ? `⚡ Local (${activeGpuLabel}): ${localStatus.activeSummary}`
                  : `💻 Local • ${activeGpuLabel} (${activeTotalLines} lines)`
                : isRendering
                ? `⚡ Generating on ${activeGpuLabel}...`
                : `☁️ Colab • Idle`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
