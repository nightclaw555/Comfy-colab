'use client';

import React, { useState, useEffect } from 'react';
import { Sparkles, Activity, ShieldCheck, Power, RefreshCw, Cpu, CheckCircle2, AlertCircle, ExternalLink, Lock, Eye, EyeOff, Bell, BellOff, Volume2, VolumeX, Eraser, Loader2 } from 'lucide-react';
import { ConnectionConfig, GpuStats, LlmProviderMode, LocalLiveStatus } from '../types';
import {
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OLLAMA_URL,
  formatColabModelLabel,
  formatOllamaModelLabel,
  OPENROUTER_PRESET_MODELS,
  pickPreferredOllamaModel,
} from '../lib/promptPlus';
import { ComfyApiClient } from '../lib/comfyApi';

export interface ConnectionUpdatePayload {
  comfyUrl: string;
  sidecarUrl: string;
  llmUrl: string;
  llmProviderMode: LlmProviderMode;
  llmApiKey: string;
  llmModel: string;
}

interface HeaderProps {
  connection: ConnectionConfig;
  localStatus?: LocalLiveStatus | null;
  onUpdateConnection: (payload: ConnectionUpdatePayload) => void;
  onRefreshStats: () => void;
  onTriggerKillSwitch: () => void;
  isConnecting: boolean;
  autoWatchEnabled: boolean;
  soundAlertEnabled: boolean;
  onToggleAutoWatch: () => void;
  onToggleSoundAlert: () => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'warn') => void;
}

export const Header: React.FC<HeaderProps> = ({
  connection,
  localStatus = null,
  onUpdateConnection,
  onRefreshStats,
  onTriggerKillSwitch,
  isConnecting,
  autoWatchEnabled,
  soundAlertEnabled,
  onToggleAutoWatch,
  onToggleSoundAlert,
  onNotify,
}) => {
  const isLocal = connection.comfyUrl?.includes('127.0.0.1') || connection.comfyUrl?.includes('localhost');
  const [showSettings, setShowSettings] = useState(false);
  const [comfyInput, setComfyInput] = useState(connection.comfyUrl || 'https://comfy-api.ayaigaldie.site');
  const [sidecarInput, setSidecarInput] = useState(connection.sidecarUrl || 'https://sidecar.ayaigaldie.site');
  const [llmInput, setLlmInput] = useState(connection.llmUrl || 'https://sidecar.ayaigaldie.site/llm');
  const [providerModeInput, setProviderModeInput] = useState<LlmProviderMode>(
    connection.llmProviderMode || 'colab_local'
  );
  const [apiKeyInput, setApiKeyInput] = useState(connection.llmApiKey || '');
  const [modelInput, setModelInput] = useState(
    connection.llmModel || 'thedrummer/cydonia-24b-v4.1'
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [detectedOllamaModels, setDetectedOllamaModels] = useState<string[]>(connection.ollamaModels || []);
  const [isLoadingOllamaModels, setIsLoadingOllamaModels] = useState(false);
  const [isClearingVram, setIsClearingVram] = useState(false);
  const [canShutdownLocal, setCanShutdownLocal] = useState(false);
  const [showShutdownModal, setShowShutdownModal] = useState(false);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [serverStoppedMsg, setServerStoppedMsg] = useState<string | null>(null);

  useEffect(() => {
    setCanShutdownLocal(
      typeof window !== 'undefined' && !window.location.hostname.endsWith('.vercel.app')
    );
  }, []);

  const handleShutdownLocalServer = async (stopFluxDashboard: boolean) => {
    setIsShuttingDown(true);
    const fallbackMsg = stopFluxDashboard
      ? 'ปิดทุก Server (Studio :3005, Sidecar :8189, FLUX Hub :8210 และ ComfyUI/Tela) เรียบร้อยแล้ว'
      : 'ปิด Studio Server (:3005 และ Sidecar :8189) เรียบร้อยแล้ว';
    try {
      const res = await fetch('/api/local-server/shutdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stopSidecar: true, stopFluxDashboard }),
      });
      if (res.status >= 400) {
        const data = await res.json().catch(() => ({}));
        onNotify?.(data.error || 'ไม่สามารถปิด Server ได้', 'warn');
        setIsShuttingDown(false);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setShowShutdownModal(false);
      setServerStoppedMsg(data.message || fallbackMsg);
    } catch {
      // Connection often closes as Next.js exits — treat as stopped cleanly
      setShowShutdownModal(false);
      setServerStoppedMsg(fallbackMsg);
    } finally {
      setIsShuttingDown(false);
    }
  };

  const handleClearLocalVram = async () => {
    setIsClearingVram(true);
    try {
      const res = await fetch('/api/local-comfy-free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          comfyUrl: isLocal ? connection.comfyUrl : 'http://127.0.0.1:8188',
          ollamaUrl:
            connection.llmProviderMode === 'ollama_local' && connection.llmUrl
              ? connection.llmUrl
              : 'http://127.0.0.1:11434',
        }),
      });
      const data = await res.json().catch(() => ({}));
      onNotify?.(
        data.message || (data.ok ? 'ล้าง VRAM/RAM สำเร็จ' : 'ล้าง VRAM ไม่สำเร็จ'),
        data.ok ? 'success' : 'warn'
      );
      if (data.ok) {
        onRefreshStats();
      }
    } catch {
      onNotify?.('เกิดข้อผิดพลาดขณะส่งคำสั่งล้าง VRAM ไปยัง Local ComfyUI', 'warn');
    } finally {
      setIsClearingVram(false);
    }
  };

  const refreshOllamaModels = async (targetUrl?: string) => {
    const urlToCheck = (targetUrl || llmInput || DEFAULT_OLLAMA_URL).trim();
    setIsLoadingOllamaModels(true);
    try {
      const res = await ComfyApiClient.testLlm(urlToCheck);
      if (res.online && Array.isArray(res.models) && res.models.length > 0) {
        setDetectedOllamaModels(res.models);
        setModelInput((prev) => pickPreferredOllamaModel(res.models, prev));
      }
    } finally {
      setIsLoadingOllamaModels(false);
    }
  };

  useEffect(() => {
    if (Array.isArray(connection.ollamaModels) && connection.ollamaModels.length > 0) {
      setDetectedOllamaModels(connection.ollamaModels);
    }
  }, [connection.ollamaModels]);

  useEffect(() => {
    if (connection.comfyUrl) setComfyInput(connection.comfyUrl);
    if (connection.sidecarUrl) setSidecarInput(connection.sidecarUrl);
    if (connection.llmUrl) setLlmInput(connection.llmUrl);
    if (connection.llmProviderMode) setProviderModeInput(connection.llmProviderMode);
    if (connection.llmApiKey !== undefined) setApiKeyInput(connection.llmApiKey);
    if (connection.llmModel) setModelInput(connection.llmModel);
  }, [
    connection.comfyUrl,
    connection.sidecarUrl,
    connection.llmUrl,
    connection.llmProviderMode,
    connection.llmApiKey,
    connection.llmModel,
  ]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateConnection({
      comfyUrl: comfyInput.trim(),
      sidecarUrl: sidecarInput.trim(),
      llmUrl: llmInput.trim(),
      llmProviderMode: providerModeInput,
      llmApiKey: apiKeyInput.trim(),
      llmModel: modelInput.trim(),
    });
    setShowSettings(false);
  };

  const shortModelName = (connection.llmModel || '').split('/').pop() || 'Colab LLM';
  const colabModelLabel = formatColabModelLabel(connection.llmModel);
  const showKillSwitch =
    (connection.isConnected || (connection.isLlmConnected && connection.llmProviderMode === 'colab_local')) &&
    !isLocal;
  const isWaitingForColab =
    autoWatchEnabled &&
    !isLocal &&
    (!connection.isConnected || (connection.llmProviderMode === 'colab_local' && !connection.isLlmConnected));

  return (
    <>
    <header className="border-b border-studio-800 bg-studio-900/90 backdrop-blur sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        {/* Brand */}
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-purple-500 flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-lg font-bold tracking-tight text-white">
                MiniMax-H3 <span className="text-indigo-400">Turbo Studio</span>
              </h1>
              <span className={`px-2 py-0.5 text-xs font-semibold rounded-full border ${isLocal ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20'}`}>
                {isLocal ? 'Local PC Mode' : (connection.gpuStats?.name ? (connection.gpuStats.name.toLowerCase().includes('l4') ? 'Colab L4 Pro' : connection.gpuStats.name) : 'Colab GPU')}
              </span>
            </div>
            <p className="text-xs text-gray-400">Uncensored Audio-Video Studio Pipeline</p>
          </div>
        </div>

        {/* Live GPU & Connection Status */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {/* AI Prompt Plus LLM Badge */}
          <button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition ${
              connection.isLlmConnected
                ? connection.llmProviderMode === 'ollama_local'
                  ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40'
                  : connection.llmProviderMode === 'openrouter' || connection.llmProviderMode === 'custom_api'
                  ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40'
                  : 'bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-500/40'
                : 'bg-studio-850 text-gray-400 border-studio-700 hover:text-gray-200'
            }`}
            title="คลิกเพื่อตั้งค่าโหมด AI Prompt Plus (Colab LLM / Ollama Gemma 4 / OpenRouter)"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connection.isLlmConnected
                  ? connection.llmProviderMode === 'ollama_local'
                    ? 'bg-emerald-400 animate-pulse'
                    : connection.llmProviderMode === 'colab_local'
                    ? 'bg-fuchsia-400 animate-pulse'
                    : 'bg-cyan-400 animate-pulse'
                  : 'bg-gray-500'
              }`}
            />
            <span className="font-medium">
              {connection.llmProviderMode === 'ollama_local'
                ? connection.isLlmConnected
                  ? `🦙 Ollama: ${formatOllamaModelLabel(connection.llmModel)}`
                  : '🦙 Ollama Offline'
                : connection.llmProviderMode === 'openrouter'
                ? connection.isLlmConnected
                  ? `⚡ API: ${shortModelName}`
                  : '⚡ API: ยังไม่ใส่ Key'
                : connection.llmProviderMode === 'custom_api'
                ? connection.isLlmConnected
                  ? `🔌 API: ${shortModelName}`
                  : '🔌 Custom API Offline'
                : connection.isLlmConnected
                ? `🧠 ${colabModelLabel}${connection.llmProfile ? ` (${connection.llmProfile.split('(')[0].trim()})` : ''}`
                : '🧠 Prompt AI Offline'}
            </span>
          </button>

          {(() => {
            const hasLocalLive = Boolean(
              localStatus?.available &&
                (localStatus.gpu ||
                  localStatus.services.fluxHub.online ||
                  localStatus.services.comfyui.online ||
                  localStatus.services.tela.online)
            );
            const shortLocalGpu = localStatus?.gpu?.name
              ? localStatus.gpu.name
                  .replace(/^NVIDIA\s+GeForce\s+/i, '')
                  .replace(/^NVIDIA\s+/i, '')
                  .trim()
              : 'Local PC';

            if (connection.isConnected) {
              return (
                <>
                  <div className="flex items-center space-x-3 bg-studio-850 px-3 py-1.5 rounded-lg border border-studio-700">
                    <div className="flex items-center space-x-1.5 text-emerald-400">
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                      </span>
                      <span className="text-xs font-medium">
                        {isLocal
                          ? 'Local ComfyUI Connected'
                          : connection.gpuStats?.name
                          ? `${connection.gpuStats.name} Connected`
                          : 'GPU Connected'}
                      </span>
                    </div>

                    {connection.gpuStats && connection.gpuStats.memory_total_mb > 0 && (
                      <div className="hidden md:flex items-center space-x-2 text-xs text-gray-300 border-l border-studio-700 pl-3">
                        <Cpu className="w-3.5 h-3.5 text-indigo-400" />
                        <span>
                          VRAM: {(connection.gpuStats.memory_used_mb / 1024).toFixed(1)} /{' '}
                          {(connection.gpuStats.memory_total_mb / 1024).toFixed(0)} GB
                        </span>
                        {connection.gpuStats.utilization_gpu_pct > 0 && (
                          <span className="text-cyan-300 font-mono">
                            GPU {Math.round(connection.gpuStats.utilization_gpu_pct)}%
                          </span>
                        )}
                        <span className="text-gray-500">({connection.gpuStats.temperature_c}°C)</span>
                      </div>
                    )}
                  </div>

                  {!isLocal && connection.colabTelaJob ? (
                    <div
                      className="flex items-center space-x-1.5 bg-fuchsia-500/20 text-fuchsia-100 border border-fuchsia-500/50 px-2.5 py-1.5 rounded-lg text-xs"
                      title={`Colab Tela (${connection.colabTelaJob.status}) • ${connection.colabTelaJob.model || ''} • ${connection.colabTelaJob.size || ''} • ${connection.colabTelaJob.frames || '?'} frames`}
                    >
                      <span className="h-2 w-2 rounded-full bg-fuchsia-400 animate-ping" />
                      <span className="max-w-[200px] truncate font-semibold">
                        ☁️ Colab Tela {Math.round(connection.colabTelaJob.progress || 0)}% ({Math.round(connection.colabTelaJob.elapsed_s || 0)}s)
                      </span>
                    </div>
                  ) : !isLocal && (connection.colabComfyQueueRunning || 0) > 0 ? (
                    <div
                      className="flex items-center space-x-1.5 bg-indigo-500/20 text-indigo-100 border border-indigo-500/50 px-2.5 py-1.5 rounded-lg text-xs"
                      title="Colab ComfyUI กำลังประมวลผลอยู่"
                    >
                      <span className="h-2 w-2 rounded-full bg-indigo-400 animate-ping" />
                      <span className="font-semibold">
                        ☁️ Colab ComfyUI กำลังรัน ({connection.colabComfyQueueRunning})
                      </span>
                    </div>
                  ) : null}

                  {!isLocal && localStatus?.isBusy && (
                    <div
                      className="flex items-center space-x-1.5 bg-emerald-500/15 text-emerald-200 border border-emerald-500/35 px-2.5 py-1.5 rounded-lg text-xs"
                      title={`Local PC: ${localStatus.activeSummary}`}
                    >
                      <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
                      <span className="max-w-[180px] truncate font-medium">
                        💻 Local: {localStatus.activeSummary}
                      </span>
                    </div>
                  )}
                </>
              );
            }

            if (hasLocalLive && localStatus) {
              return (
                <>
                  <div
                    className={`flex items-center space-x-2.5 px-3 py-1.5 rounded-lg border ${
                      localStatus.isBusy
                        ? 'bg-emerald-950/60 border-emerald-500/50'
                        : 'bg-studio-850 border-emerald-500/30'
                    }`}
                    title={`Local PC Status: ${localStatus.activeSummary}`}
                  >
                    <div className="flex items-center space-x-1.5 text-emerald-300">
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                      </span>
                      <span className="text-xs font-medium max-w-[180px] truncate">
                        {localStatus.isBusy
                          ? `💻 ${localStatus.activeSummary}`
                          : `💻 ${shortLocalGpu} Ready`}
                      </span>
                    </div>

                    {localStatus.gpu && localStatus.gpu.memory_total_mb > 0 && (
                      <div className="hidden md:flex items-center space-x-1.5 text-xs text-gray-300 border-l border-studio-700 pl-2.5 font-mono">
                        <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                        <span>
                          {(localStatus.gpu.memory_used_mb / 1024).toFixed(1)}/
                          {(localStatus.gpu.memory_total_mb / 1024).toFixed(0)} GB
                        </span>
                        {localStatus.gpu.temperature_c > 0 && (
                          <span className="text-gray-400">
                            ({Math.round(localStatus.gpu.temperature_c)}°C)
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {!isLocal && (
                    <div
                      className="hidden xl:flex items-center space-x-1.5 bg-studio-850 text-gray-400 border border-studio-700 px-2.5 py-1.5 rounded-lg text-[11px]"
                      title="Colab GPU ออฟไลน์อยู่ (ไม่เสียเครดิต Colab)"
                    >
                      <span>☁️ Colab Offline</span>
                    </div>
                  )}
                </>
              );
            }

            return (
              <div className="flex items-center space-x-2 bg-rose-500/10 text-rose-400 border border-rose-500/20 px-3 py-1.5 rounded-lg text-xs">
                <AlertCircle className="w-3.5 h-3.5" />
                <span>{isLocal ? 'Local ComfyUI Offline' : 'Colab GPU Offline (Credits Safe)'}</span>
              </div>
            );
          })()}

          {/* Reconnect / Refresh Button */}
          <button
            onClick={onRefreshStats}
            disabled={isConnecting}
            className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 hover:text-white transition border border-indigo-500/30 text-xs font-medium"
            title="Reconnect & Refresh Status"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isConnecting ? 'animate-spin text-indigo-400' : ''}`} />
            <span>{isConnecting ? 'Checking...' : 'Reconnect'}</span>
          </button>

          {/* Clear Local ComfyUI VRAM / Cache Button */}
          <button
            type="button"
            onClick={handleClearLocalVram}
            disabled={isClearingVram}
            className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 hover:text-amber-200 transition border border-amber-500/30 text-xs font-medium disabled:opacity-60"
            title="สั่งล้าง VRAM/RAM ทั้ง Local ComfyUI (FLUX / Qwen-Image 2.1 พอร์ต 8188) และโมเดล Ollama (พอร์ต 11434) ในคลิกเดียว"
          >
            {isClearingVram ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
            ) : (
              <Eraser className="w-3.5 h-3.5 text-amber-300" />
            )}
            <span>{isClearingVram ? 'กำลังล้าง...' : 'ล้าง VRAM'}</span>
          </button>

          {/* Auto-Watch & Sound Alert Controls */}
          <div className="flex items-center rounded-lg border border-studio-700 bg-studio-850 overflow-hidden">
            <button
              type="button"
              onClick={onToggleAutoWatch}
              className={`flex items-center space-x-1 px-2.5 py-1.5 text-xs font-medium transition ${
                autoWatchEnabled
                  ? isWaitingForColab
                    ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
              title={
                autoWatchEnabled
                  ? 'เฝ้ารอ Colab อัตโนมัติทุก 6 วิ และแจ้งเตือนทันทีที่รันเสร็จ (คลิกเพื่อปิด)'
                  : 'คลิกเพื่อเปิดเฝ้ารอและแจ้งเตือนเมื่อ Colab รันเสร็จ'
              }
            >
              {autoWatchEnabled ? (
                <Bell className={`w-3.5 h-3.5 ${isWaitingForColab ? 'animate-bounce' : ''}`} />
              ) : (
                <BellOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden md:inline">
                {autoWatchEnabled ? (isWaitingForColab ? 'เฝ้ารอ Colab...' : 'แจ้งเตือนเปิด') : 'ปิดแจ้งเตือน'}
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleSoundAlert}
              className={`px-2 py-1.5 border-l border-studio-700 transition ${
                soundAlertEnabled
                  ? 'text-indigo-300 hover:text-white hover:bg-studio-800'
                  : 'text-gray-500 hover:text-gray-300'
              }`}
              title={
                soundAlertEnabled
                  ? 'เปิดเสียงเตือนอยู่ (คลิกเพื่อปิดเสียง)'
                  : 'ปิดเสียงเตือนอยู่ (คลิกเพื่อเปิดและทดสอบเสียง)'
              }
            >
              {soundAlertEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Quick Open Colab Link (only if in Colab mode) */}
          {!isLocal && (
            <a
              href="https://colab.research.google.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center space-x-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 border border-studio-700 transition"
              title="Open Google Colab to run L4 cells"
            >
              <span>Open Colab</span>
              <ExternalLink className="w-3 h-3 text-gray-400" />
            </a>
          )}

          {/* Setup / Tunnel Settings Button */}
          <button
            onClick={() => setShowSettings(!showSettings)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-studio-850 hover:bg-studio-800 text-gray-300 border border-studio-700 transition"
          >
            Settings
          </button>

          {/* Lock Studio Button */}
          <button
            onClick={async () => {
              if (window.confirm('คุณต้องการล็อกหน้าต่าง Studio หรือไม่?')) {
                await fetch('/api/auth', { method: 'DELETE' });
                window.location.href = '/login';
              }
            }}
            className="p-1.5 text-xs font-medium rounded-lg bg-studio-850 hover:bg-studio-800 text-gray-400 hover:text-rose-400 border border-studio-700 transition"
            title="Lock Studio (Logout)"
          >
            <Lock className="w-3.5 h-3.5" />
          </button>

          {/* Local Server Shutdown Button */}
          {canShutdownLocal && (
            <button
              type="button"
              onClick={() => setShowShutdownModal(true)}
              className="flex items-center space-x-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 hover:text-rose-200 border border-rose-500/35 transition"
              title="ปิด Local Server (:3005 และเลือกปิด FLUX Hub :8210 ได้)"
            >
              <Power className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ปิด Server</span>
            </button>
          )}

          {/* Emergency Kill Switch Button (Colab mode only) */}
          {showKillSwitch && (
            <button
              onClick={() => {
                if (!connection.isSidecarConnected) {
                  alert(
                    "⚠️ เซสชันนี้รันจากโค้ดเดิมใน Google Drive ทำให้ Sidecar Agent ออฟไลน์อยู่ จึงไม่สามารถตัดการเชื่อมต่ออัตโนมัติจากตรงนี้ได้ครับ\n\n💡 วิธีปิด Colab ทันทีเพื่อหยุดคิดเครดิต:\n1. สลับไปที่แท็บ Google Colab\n2. คลิกเมนูด้านบน: 'รันไทม์' (Runtime) -> เลือก 'ยกเลิกการเชื่อมต่อและลบรันไทม์' (Disconnect and delete runtime)\nโควต้าเครดิตจะหยุดคิดทันทีครับ!"
                  );
                  return;
                }
                onTriggerKillSwitch();
              }}

              className={`flex items-center space-x-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shadow-sm transition ${
                connection.isSidecarConnected
                  ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-900/30'
                  : 'bg-rose-700/70 hover:bg-rose-600 text-rose-100 border border-rose-500/40'
              }`}
              title="Unassign Colab Runtime immediately to save credit units"
            >
              <Power className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                Kill Switch (
                {connection.gpuStats?.name?.toLowerCase().includes('l4')
                  ? 'L4'
                  : connection.gpuStats?.name?.toLowerCase().includes('t4')
                  ? 'T4'
                  : 'Colab'}
                )
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Slide-down Settings modal */}
      {showSettings && (
        <div className="border-t border-studio-800 bg-studio-900 px-4 sm:px-6 py-4 animate-in fade-in duration-200">
          <form onSubmit={handleSave} className="max-w-4xl mx-auto space-y-4">
            {/* Quick Switch Buttons */}
            <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-studio-800">
              <span className="text-xs text-gray-400 mr-1">โหมดการเชื่อมต่อด่วน:</span>
              <button
                type="button"
                onClick={() => {
                  setComfyInput('http://127.0.0.1:8188');
                  setSidecarInput('http://127.0.0.1:8189');
                  if (providerModeInput === 'colab_local') {
                    setLlmInput('http://127.0.0.1:8189/llm');
                  }
                }}
                className="px-2.5 py-1 text-xs font-medium rounded bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 transition flex items-center space-x-1"
              >
                <span>🏠 โหมดเครื่องตัวเอง (Local PC - 127.0.0.1)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setComfyInput('https://comfy-api.ayaigaldie.site');
                  setSidecarInput('https://sidecar.ayaigaldie.site');
                  if (providerModeInput === 'colab_local') {
                    setLlmInput('https://sidecar.ayaigaldie.site/llm');
                  }
                }}
                className="px-2.5 py-1 text-xs font-medium rounded bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 transition flex items-center space-x-1"
              >
                <span>☁️ โหมด Google Colab (Cloudflare)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  1. ComfyUI Endpoint URL (Port 8188)
                </label>
                <input
                  type="text"
                  required
                  placeholder="http://127.0.0.1:8188"
                  value={comfyInput}
                  onChange={(e) => setComfyInput(e.target.value)}
                  className="w-full px-3 py-2 bg-studio-950 border border-studio-700 rounded-lg text-sm text-white focus:outline-none focus:border-indigo-500 font-mono text-xs"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">
                  Local: <code className="text-emerald-400">http://127.0.0.1:8188</code> | Colab: <code className="text-indigo-400">https://comfy-api.ayaigaldie.site</code>
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  2. Sidecar Agent URL (Port 8189)
                </label>
                <input
                  type="text"
                  placeholder="http://127.0.0.1:8189"
                  value={sidecarInput}
                  onChange={(e) => setSidecarInput(e.target.value)}
                  className="w-full px-3 py-2 bg-studio-950 border border-studio-700 rounded-lg text-sm text-white focus:outline-none focus:border-indigo-500 font-mono text-xs"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">
                  Local: <code className="text-emerald-400">http://127.0.0.1:8189</code> | Colab: <code className="text-emerald-400">https://sidecar.ayaigaldie.site</code>
                </span>
              </div>
            </div>

            {/* AI Prompt Plus Mode Section (API vs Non-API) */}
            <div className="rounded-xl border border-studio-800 bg-studio-950/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  3. โหมด AI Prompt Plus (เลือกใช้ API หรือ รันเองไม่ใช้ API)
                </span>
                <span className="text-[11px] text-gray-400">
                  🔒 API Key เก็บไว้เฉพาะใน Browser ของคุณ (localStorage)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProviderModeInput('colab_local');
                    const cleanSc = (sidecarInput || 'https://sidecar.ayaigaldie.site').replace(/\/+$/, '');
                    setLlmInput(`${cleanSc}/llm`);
                    setModelInput('qwen4-35b-a3b-uncensored');
                  }}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    providerModeInput === 'colab_local'
                      ? 'bg-fuchsia-600/20 border-fuchsia-400 text-white'
                      : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  <div className="text-xs font-bold">🖥️ Qwen4 (Colab)</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    รัน Qwen4-35B GGUF ฟรีบน Colab L4/T4
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProviderModeInput('ollama_local');
                    const savedOllamaUrl =
                      (typeof window !== 'undefined' ? localStorage.getItem('ollama_url') : null) || DEFAULT_OLLAMA_URL;
                    const savedOllamaModel =
                      (typeof window !== 'undefined' ? localStorage.getItem('ollama_model') : null) || DEFAULT_OLLAMA_MODEL;
                    setLlmInput(savedOllamaUrl);
                    setModelInput(pickPreferredOllamaModel(detectedOllamaModels, savedOllamaModel));
                    refreshOllamaModels(savedOllamaUrl);
                  }}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    providerModeInput === 'ollama_local'
                      ? 'bg-emerald-600/20 border-emerald-400 text-white'
                      : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  <div className="text-xs font-bold">🦙 Ollama Local (Gemma 4)</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    รันฟรีบนเครื่องตัวเอง รองรับ Gemma 4 &amp; Qwen Local
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProviderModeInput('openrouter');
                    setLlmInput('https://openrouter.ai/api/v1');
                    if (
                      !modelInput ||
                      modelInput === 'qwen4-35b-a3b-uncensored' ||
                      detectedOllamaModels.includes(modelInput)
                    ) {
                      setModelInput('thedrummer/cydonia-24b-v4.1');
                    }
                  }}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    providerModeInput === 'openrouter'
                      ? 'bg-cyan-600/20 border-cyan-400 text-white'
                      : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  <div className="text-xs font-bold">⚡ ใช้ API: OpenRouter</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    พร้อมใช้ทันที 24 ชม. ไม่ต้องเปิด Colab ไม่ต้องโหลดโมเดล
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProviderModeInput('custom_api');
                    if (llmInput.includes('/llm') || llmInput.includes('openrouter.ai') || llmInput.includes(':11434')) {
                      setLlmInput('https://api.openuncensored.com/v1');
                      setModelInput('qwen4-35b-a3b-uncensored');
                    }
                  }}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    providerModeInput === 'custom_api'
                      ? 'bg-indigo-600/20 border-indigo-400 text-white'
                      : 'bg-studio-900 border-studio-800 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  <div className="text-xs font-bold">🔌 Custom OpenAI API</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    เชื่อมต่อ OpenUncensored / Endpoint อื่นๆ ได้เอง
                  </div>
                </button>
              </div>

              {providerModeInput === 'colab_local' ? (
                <div>
                  <label className="block text-[11px] text-gray-400 mb-1">
                    Sidecar LLM Endpoint URL
                  </label>
                  <input
                    type="text"
                    value={llmInput}
                    onChange={(e) => setLlmInput(e.target.value)}
                    className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs"
                  />
                </div>
              ) : providerModeInput === 'ollama_local' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-emerald-300 mb-1">
                      Ollama Base URL (ค่าเริ่มต้น: http://127.0.0.1:11434)
                    </label>
                    <input
                      type="text"
                      value={llmInput}
                      onChange={(e) => setLlmInput(e.target.value)}
                      placeholder={DEFAULT_OLLAMA_URL}
                      className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] text-emerald-300">
                        เลือกโมเดลในเครื่อง (Ollama Models)
                      </label>
                      <button
                        type="button"
                        onClick={() => refreshOllamaModels()}
                        disabled={isLoadingOllamaModels}
                        className="text-[10px] text-emerald-300 hover:text-emerald-200 underline disabled:opacity-50"
                      >
                        {isLoadingOllamaModels ? 'กำลังดึงรายชื่อ...' : '🔄 รีเฟรชรายชื่อโมเดล'}
                      </button>
                    </div>
                    {detectedOllamaModels.length > 0 ? (
                      <select
                        value={detectedOllamaModels.includes(modelInput) ? modelInput : detectedOllamaModels[0]}
                        onChange={(e) => setModelInput(e.target.value)}
                        className="w-full px-2.5 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                      >
                        {detectedOllamaModels.map((m) => (
                          <option key={m} value={m} title={m}>
                            {formatOllamaModelLabel(m)}
                            {m.toLowerCase().includes('gemma4') ? ' (👁️ Vision)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={modelInput}
                        onChange={(e) => setModelInput(e.target.value)}
                        placeholder={DEFAULT_OLLAMA_MODEL}
                        className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                      />
                    )}
                    <span className="text-[10px] text-gray-400 mt-1 block">
                      💡 ไม่ต้องใช้ API Key และฟรี 100% บนเครื่องของคุณ (แนะนำ <code className="text-emerald-300">gemma4:12b</code> หรือโมเดล uncensored สำหรับงาน NSFW)
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-gray-300 mb-1">
                      {providerModeInput === 'openrouter' ? 'OpenRouter API Key (sk-or-...)' : 'API Key (Bearer Token)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        placeholder={providerModeInput === 'openrouter' ? 'sk-or-v1-...' : 'Bearer key...'}
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        className="w-full pl-3 pr-9 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-cyan-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                      >
                        {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-gray-300 mb-1">
                      เลือกโมเดล (Model ID)
                    </label>
                    {providerModeInput === 'openrouter' ? (
                      <select
                        value={
                          OPENROUTER_PRESET_MODELS.some((m) => m.id === modelInput) ? modelInput : '__custom__'
                        }
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') setModelInput(e.target.value);
                        }}
                        className="w-full px-2.5 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white text-xs focus:outline-none focus:border-cyan-500"
                      >
                        {OPENROUTER_PRESET_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.priceNote})
                          </option>
                        ))}
                        <option value="__custom__">กำหนด Model ID เอง...</option>
                      </select>
                    ) : (
                      <input
                        type="text"
                        placeholder="qwen4-35b-a3b-uncensored"
                        value={modelInput}
                        onChange={(e) => setModelInput(e.target.value)}
                        className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] text-gray-300 mb-1">
                      {providerModeInput === 'openrouter' ? 'Model ID ที่ใช้งานอยู่ (แก้เองได้)' : 'API Base URL'}
                    </label>
                    {providerModeInput === 'openrouter' ? (
                      <input
                        type="text"
                        value={modelInput}
                        onChange={(e) => setModelInput(e.target.value)}
                        className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs"
                      />
                    ) : (
                      <input
                        type="text"
                        value={llmInput}
                        onChange={(e) => setLlmInput(e.target.value)}
                        placeholder="https://api.openuncensored.com/v1"
                        className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-lg text-white font-mono text-xs"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="px-4 py-1.5 text-xs text-gray-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition"
              >
                Save & Connect
              </button>
            </div>
          </form>
        </div>
      )}
    </header>

    {/* Local Server Shutdown Confirmation Modal */}
    {showShutdownModal && (
      <div
        className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={() => !isShuttingDown && setShowShutdownModal(false)}
      >
        <div
          className="w-full max-w-md bg-studio-900 border border-studio-700 rounded-2xl p-5 shadow-2xl space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Power className="w-4.5 h-4.5 text-rose-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">ปิด Local Server</h3>
              <p className="text-[11px] text-gray-400">กรุณาตรวจสอบว่าไม่มีงานเจนที่กำลังทำงานค้างอยู่</p>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={isShuttingDown}
              onClick={() => handleShutdownLocalServer(false)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              {isShuttingDown ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
              <span>ปิดเฉพาะ Studio (:3005 + Sidecar :8189)</span>
            </button>

            <button
              type="button"
              disabled={isShuttingDown}
              onClick={() => handleShutdownLocalServer(true)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 shadow-lg shadow-rose-950/40"
            >
              {isShuttingDown ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
              <span>ปิดทั้งหมดทุก Server (:3005 + :8189 + FLUX Hub :8210 + ComfyUI/Tela)</span>
            </button>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={isShuttingDown}
              onClick={() => setShowShutdownModal(false)}
              className="px-3.5 py-1.5 rounded-lg text-xs text-gray-400 hover:text-white hover:bg-studio-800 transition disabled:opacity-40"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Full-Screen Server Stopped Confirmation Overlay */}
    {serverStoppedMsg && (
      <div className="fixed inset-0 z-[100] bg-studio-950/95 backdrop-blur-md flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-studio-900 border border-studio-700 rounded-2xl p-6 text-center space-y-3 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
            <Power className="w-6 h-6 text-emerald-400" />
          </div>
          <h2 className="text-base font-bold text-white">{serverStoppedMsg}</h2>
          <p className="text-xs text-gray-400 leading-relaxed">
            คุณสามารถปิดหน้าต่างเบราว์เซอร์นี้ได้เลยครับ
            <br />
            หากต้องการเปิดใช้งานใหม่ ให้ดับเบิลคลิก{' '}
            <span className="font-mono text-gray-200">open_studio.bat</span> หรือ{' '}
            <span className="font-mono text-gray-200">start_all_studios.bat</span>
          </p>
        </div>
      </div>
    )}
    </>
  );
};
