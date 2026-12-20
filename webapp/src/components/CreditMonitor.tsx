'use client';

import React, { useState, useEffect } from 'react';
import { Clock, Zap, AlertTriangle, ShieldCheck, Sparkles, Cpu, Power } from 'lucide-react';

import { LlmProviderMode } from '../types';

interface CreditMonitorProps {
  isConnected: boolean;
  isSidecarConnected: boolean;
  isLlmConnected?: boolean;
  isTelaConnected?: boolean;
  llmProviderMode?: LlmProviderMode;
  llmProfile?: string;
  onEmergencyShutdown: () => void;
  onFreeVram?: () => Promise<void> | void;
  activeJobCount: number;
  isLocal?: boolean;
  gpuName?: string;
  vramTotalMb?: number;
}

export const CreditMonitor: React.FC<CreditMonitorProps> = ({
  isConnected,
  isSidecarConnected,
  isLlmConnected = false,
  isTelaConnected = false,
  llmProviderMode = 'colab_local',
  llmProfile = '',
  onEmergencyShutdown,
  onFreeVram,
  activeJobCount,
  isLocal = false,
  gpuName = '',
  vramTotalMb = 0,
}) => {
  const TOTAL_MONTHLY_CREDITS = 200;
  const lowerGpu = (gpuName + ' ' + llmProfile).toLowerCase();
  const isL4 = lowerGpu.includes('l4');
  const isT4 = lowerGpu.includes('t4');
  const isTpu = lowerGpu.includes('tpu');
  const isG4 = lowerGpu.includes('g4') || lowerGpu.includes('rtx pro 6000');
  const isA100 = lowerGpu.includes('a100');
  const is80GB = vramTotalMb >= 70000 || lowerGpu.includes('80gb');
  const RATE_PER_HOUR = isT4 ? 1.2 : isTpu ? 1.5 : isG4 ? 18.0 : isA100 ? 12.5 : 1.8;
  const isColabLlmActive = isLlmConnected && llmProviderMode === 'colab_local';
  const anyRemoteActive = isConnected || isColabLlmActive;

  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [totalConsumedCredits, setTotalConsumedCredits] = useState(0);
  const [isFreeingVram, setIsFreeingVram] = useState(false);
  const [vramFreedRecently, setVramFreedRecently] = useState(false);

  const handleFreeVramClick = async () => {
    if (!onFreeVram || isFreeingVram) return;
    setIsFreeingVram(true);
    try {
      await onFreeVram();
      setVramFreedRecently(true);
      setTimeout(() => setVramFreedRecently(false), 2500);
    } finally {
      setIsFreeingVram(false);
    }
  };

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (anyRemoteActive) {
      timer = setInterval(() => {
        setSessionSeconds((prev) => {
          const next = prev + 1;
          const consumed = (next / 3600) * RATE_PER_HOUR;
          setTotalConsumedCredits(consumed);
          return next;
        });
      }, 1000);
    } else {
      setSessionSeconds(0);
      setTotalConsumedCredits(0);
    }
    return () => clearInterval(timer);
  }, [anyRemoteActive, RATE_PER_HOUR]);

  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${h > 0 ? `${h}h ` : ''}${m}m ${s < 10 ? '0' : ''}${s}s`;
  };

  const remainingCredits = Math.max(0, TOTAL_MONTHLY_CREDITS - totalConsumedCredits);
  const isIdle = !isLocal && isConnected && activeJobCount === 0 && sessionSeconds > 300;

  return (
    <div className="bg-studio-900/90 border border-studio-800 rounded-2xl px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
      {/* Left: GPU & Auto-Model Detection Badge */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className={`flex items-center space-x-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
          isConnected
            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
            : 'bg-studio-950 text-gray-400 border-studio-800'
        }`}>
          <Cpu className={`w-4 h-4 ${isConnected ? 'text-emerald-400' : 'text-gray-500'}`} />
          <span>
            {isConnected
              ? isLocal
                ? 'Local PC GPU Connected'
                : `${gpuName || 'Colab GPU'} (${vramTotalMb ? `${Math.round(vramTotalMb / 1024)}GB` : 'Online'})`
              : 'GPU Offline (สามารถจัดคิวงานล่วงหน้าได้ฟรี)'}
          </span>
        </div>

        {/* Auto-Selected Image Precision / Prompt Mode Badge */}
        <div className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-xs">
          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          {!isConnected && isLlmConnected && llmProviderMode === 'ollama_local' ? (
            <span className="font-bold text-emerald-300">
              🦙 AI Prompt Plus กำลังใช้ Ollama Local บนเครื่อง (ฟรี 100% ไม่เสียเครดิต Colab)
            </span>
          ) : !isConnected && isLlmConnected && llmProviderMode !== 'colab_local' ? (
            <span className="font-bold text-cyan-300">
              ⚡ AI Prompt Plus กำลังใช้ API (ไม่เสียเครดิต Colab — เตรียมคิวเสร็จค่อยเปิด L4)
            </span>
          ) : isColabLlmActive && !isConnected ? (
            <span className="font-bold text-fuchsia-300">
              🧠 โหมดเขียนพรอมต์ Qwen4 ({llmProfile || 'Prompt Server'}) — ขยายพรอมต์เสร็จแล้วกดตัด Colab เพื่อสลับไป L4
            </span>
          ) : (
            <>
              <span className="text-gray-300">โปรไฟล์ระบบ:</span>
              <span className="font-bold text-indigo-300">
                {is80GB
                  ? '💎 Master BF16 (40.2GB)'
                  : isConnected
                  ? '⚡ L4 24GB INT8 + ComfyUI v0.49'
                  : '🤖 L4 24GB Optimized (INT8 + CUDA Graphs)'}
              </span>
            </>
          )}
        </div>

        {isTelaConnected && (
          <div className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-xs font-semibold text-cyan-300">
            <span>🚀 Tela Engine Ready</span>
          </div>
        )}

        {isIdle && (
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs animate-pulse">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>ไม่มีคิวรันเกิน 5 นาที แนะนำกดตัด Colab เพื่อประหยัดเครดิต</span>
          </div>
        )}
      </div>

      {/* Right: Compact Metrics & Quick Disconnect */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center space-x-1.5 bg-studio-950 px-3 py-1.5 rounded-xl border border-studio-800">
          <Clock className="w-3.5 h-3.5 text-indigo-400" />
          <span className="text-gray-400">เวลาออนไลน์:</span>
          <span className="font-mono font-bold text-white">
            {anyRemoteActive ? formatTime(sessionSeconds) : '0m 00s'}
          </span>
        </div>

        {!isLocal && (
          <div className="flex items-center space-x-1.5 bg-studio-950 px-3 py-1.5 rounded-xl border border-studio-800">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-gray-400">เครดิตที่ใช้:</span>
            <span className="font-mono font-bold text-amber-300">
              {totalConsumedCredits.toFixed(2)} Units
            </span>
            <span className="text-gray-500 hidden sm:inline">
              (เหลือ ~{remainingCredits.toFixed(0)} U)
            </span>
          </div>
        )}

        <div className="flex items-center space-x-1.5 bg-studio-950 px-3 py-1.5 rounded-xl border border-studio-800">
          <ShieldCheck className={`w-3.5 h-3.5 ${isSidecarConnected ? 'text-emerald-400' : 'text-gray-500'}`} />
          <span className="text-gray-300">
            {isSidecarConnected ? 'Auto-Kill พร้อมทำงาน' : 'Kill-Switch Standby'}
          </span>
        </div>

        {isConnected && onFreeVram && (
          <button
            onClick={handleFreeVramClick}
            disabled={isFreeingVram}
            title="สั่งคืน VRAM ทั้งฝั่ง Tela Engine และ ComfyUI ทันที"
            className="flex items-center space-x-1.5 py-1.5 px-3 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 font-semibold transition shadow-sm disabled:opacity-50"
          >
            <span>{isFreeingVram ? '⏳ กำลังคืน VRAM...' : vramFreedRecently ? '✅ คืน VRAM แล้ว' : '🧹 คืน VRAM'}</span>
          </button>
        )}

        {anyRemoteActive && isSidecarConnected && !isLocal && (
          <button
            onClick={onEmergencyShutdown}
            className="flex items-center space-x-1.5 py-1.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold transition shadow-sm"
          >
            <Power className="w-3.5 h-3.5" />
            <span>ตัด Colab ทันที</span>
          </button>
        )}
      </div>
    </div>
  );
};
