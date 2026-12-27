'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ConnectionUpdatePayload, Header } from '../components/Header';
import { CreditMonitor } from '../components/CreditMonitor';
import { PromptStudio } from '../components/PromptStudio';
import { BatchQueuePanel } from '../components/BatchQueuePanel';
import { VideoGallery } from '../components/VideoGallery';
import { ConsoleDrawer } from '../components/ConsoleDrawer';
import { StoryboardBuilderModal } from '../components/StoryboardBuilderModal';
import { PromptVaultDrawer } from '../components/PromptVaultDrawer';
import { MvDirectorStudio } from '../components/MvDirectorStudio';
import { NovelDirectorStudio } from '../components/NovelDirectorStudio';
import { NovelWriterStudio } from '../components/NovelWriterStudio';
import { StudioSidebarNav, StudioTabId } from '../components/StudioSidebarNav';
import { ComfyApiClient } from '../lib/comfyApi';
import {
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OLLAMA_URL,
  pickPreferredOllamaModel,
} from '../lib/promptPlus';
import { buildComfyPrompt } from '../lib/workflowBuilder';
import {
  exportVaultJsonFile,
  loadQueueFromLocal,
  loadVaultFromDrive,
  loadVaultFromLocal,
  mergePromptEntries,
  mergeQueueItems,
  parseImportedVaultJson,
  saveQueueToLocal,
  saveVaultToLocal,
  syncVaultToDrive,
} from '../lib/promptVault';
import {
  armAudioUnlock,
  playStudioChime,
  requestDesktopNotificationPermission,
  triggerStudioAlert,
} from '../lib/studioAlerts';
import {
  ConnectionConfig,
  LlmProviderMode,
  LocalLiveStatus,
  NovelWriterProject,
  PromptConfig,
  QueueItem,
  SavedPromptEntry,
} from '../types';

const QWEN_CLIP_CANDIDATES = [
  'qwen3vl_8b_abliterated_int8_convrot.safetensors',
  'qwen3-vl-8b-heretic-1.3.0-int8convrot.safetensors',
  'qwen3vl_8b_int8_convrot.safetensors',
];

function resolveQwenClipName(encoders?: string[]): string {
  if (encoders && encoders.length > 0) {
    for (const candidate of QWEN_CLIP_CANDIDATES) {
      if (encoders.includes(candidate)) return candidate;
    }
  }
  return 'qwen3vl_8b_int8_convrot.safetensors';
}

const DISMISSED_QUEUE_KEY = 'studio_dismissed_queue_ids_v1';

function getDismissedQueueIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(DISMISSED_QUEUE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function markQueueIdsDismissed(ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  try {
    const current = Array.from(getDismissedQueueIds());
    const merged = Array.from(new Set([...current, ...ids]));
    const capped = merged.slice(-200);
    localStorage.setItem(DISMISSED_QUEUE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota errors
  }
}

export default function StudioDashboard() {
  const [connection, setConnection] = useState<ConnectionConfig>({
    comfyUrl: '',
    sidecarUrl: '',
    llmUrl: '',
    llmProviderMode: 'colab_local',
    llmApiKey: '',
    llmModel: 'qwen4-35b-a3b-uncensored',
    isConnected: false,
    isSidecarConnected: false,
    isLlmConnected: false,
  });

  const [isConnecting, setIsConnecting] = useState(false);
  const [localLiveStatus, setLocalLiveStatus] = useState<LocalLiveStatus | null>(null);
  const [isDrawerPollingLocal, setIsDrawerPollingLocal] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTabId>('main_studio');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [savedPrompts, setSavedPrompts] = useState<SavedPromptEntry[]>([]);
  const [isStoryboardOpen, setIsStoryboardOpen] = useState(false);
  const [preferredNovelSlug, setPreferredNovelSlug] = useState<string>('');
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [editingStoryboard, setEditingStoryboard] = useState<SavedPromptEntry | null>(null);
  const [incomingVaultPrompt, setIncomingVaultPrompt] = useState<{
    entry: SavedPromptEntry;
    timestamp: number;
  } | null>(null);
  const [isSyncingVault, setIsSyncingVault] = useState(false);
  const [lastVaultSyncAt, setLastVaultSyncAt] = useState<number | null>(null);
  const hasHydratedRef = useRef(false);
  const hasAutoPulledDriveRef = useRef(false);
  const [isProcessing, setIsProcessing] = useState(false);
  // DEFAULT TO FALSE TO PREVENT PREMATURE TERMINATION
  const [autoShutdownOnFinish, setAutoShutdownOnFinish] = useState(false);
  const [autoWatchEnabled, setAutoWatchEnabled] = useState(true);
  const [soundAlertEnabled, setSoundAlertEnabled] = useState(true);
  const [notification, setNotification] = useState<{ message: string; type: 'info' | 'success' | 'warn' } | null>(null);
  const [incomingImageForVideo, setIncomingImageForVideo] = useState<{
    url: string;
    filename: string;
    promptText?: string;
    timestamp: number;
  } | null>(null);

  const isProcessingRef = useRef(isProcessing);
  isProcessingRef.current = isProcessing;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const soundAlertRef = useRef(soundAlertEnabled);
  soundAlertRef.current = soundAlertEnabled;
  const prevOnlineRef = useRef<{ initialized: boolean; comfy: boolean; colabLlm: boolean }>({
    initialized: false,
    comfy: false,
    colabLlm: false,
  });

  useEffect(() => {
    armAudioUnlock();
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (
      tabParam === 'main_studio' ||
      tabParam === 'mv_director' ||
      tabParam === 'novel_studio' ||
      tabParam === 'novel_writer'
    ) {
      setStudioTab(tabParam);
    }
    const projectParam = params.get('project');
    if (projectParam && projectParam.trim()) {
      setPreferredNovelSlug(projectParam.trim());
    }

    const savedWatch = localStorage.getItem('studio_auto_watch_v1');
    const savedSound = localStorage.getItem('studio_sound_alert_v1');
    if (savedWatch === 'false') setAutoWatchEnabled(false);
    if (savedSound === 'false') setSoundAlertEnabled(false);

    const localQueue = loadQueueFromLocal();
    const localPrompts = loadVaultFromLocal();
    if (localQueue.length > 0) setQueue(localQueue);
    if (localPrompts.length > 0) setSavedPrompts(localPrompts);
    hasHydratedRef.current = true;

    const savedComfy = localStorage.getItem('comfy_url') || 'https://comfy-api.ayaigaldie.site';
    const savedSidecar = localStorage.getItem('sidecar_url') || 'https://sidecar.ayaigaldie.site';
    const savedApiKey = localStorage.getItem('llm_api_key') || '';
    const savedModeRaw = localStorage.getItem('llm_provider_mode') as LlmProviderMode | null;
    const savedMode: LlmProviderMode =
      savedModeRaw || (savedApiKey ? 'openrouter' : 'colab_local');
    const savedLlm =
      localStorage.getItem('llm_url') ||
      (savedMode === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : savedMode === 'ollama_local'
        ? localStorage.getItem('ollama_url') || DEFAULT_OLLAMA_URL
        : `${savedSidecar.replace(/\/+$/, '')}/llm`);
    const savedModel =
      localStorage.getItem('llm_model') ||
      (savedMode === 'openrouter'
        ? 'thedrummer/cydonia-24b-v4.1'
        : savedMode === 'ollama_local'
        ? localStorage.getItem('ollama_model') || DEFAULT_OLLAMA_MODEL
        : 'qwen4-35b-a3b-uncensored');

    setConnection((prev) => ({
      ...prev,
      comfyUrl: savedComfy,
      sidecarUrl: savedSidecar,
      llmUrl: savedLlm,
      llmProviderMode: savedMode,
      llmApiKey: savedApiKey,
      llmModel: savedModel,
    }));
    checkConnections(savedComfy, savedSidecar, savedLlm, savedMode, savedApiKey, savedModel);
  }, []);

  useEffect(() => {
    if (!hasHydratedRef.current) return;
    saveQueueToLocal(queue);
  }, [queue]);

  useEffect(() => {
    if (!hasHydratedRef.current) return;
    saveVaultToLocal(savedPrompts);
  }, [savedPrompts]);

  const refreshLocalLiveStatus = useCallback(async () => {
    if (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) {
      return;
    }
    try {
      const params = new URLSearchParams({ includeLogs: '0' });
      if (
        connection.comfyUrl &&
        (connection.comfyUrl.includes('127.0.0.1') || connection.comfyUrl.includes('localhost'))
      ) {
        params.set('comfyUrl', connection.comfyUrl);
      }
      if (
        connection.llmProviderMode === 'ollama_local' &&
        connection.llmUrl &&
        (connection.llmUrl.includes('127.0.0.1') || connection.llmUrl.includes('localhost'))
      ) {
        params.set('ollamaUrl', connection.llmUrl);
      }
      const res = await fetch(`/api/local-live-status?${params.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data: LocalLiveStatus = await res.json();
      setLocalLiveStatus(data);
    } catch {
      // Ignore transient local polling errors
    }
  }, [connection.comfyUrl, connection.llmProviderMode, connection.llmUrl]);

  // Lightweight local PC telemetry poll (pauses while ConsoleDrawer is actively polling full logs)
  useEffect(() => {
    if (isDrawerPollingLocal) return;
    refreshLocalLiveStatus();
    const intervalMs = localLiveStatus?.isBusy ? 2500 : 5000;
    const timer = setInterval(refreshLocalLiveStatus, intervalMs);
    return () => clearInterval(timer);
  }, [isDrawerPollingLocal, localLiveStatus?.isBusy, refreshLocalLiveStatus]);

  const showNotification = (message: string, type: 'info' | 'success' | 'warn' = 'info') => {
    setNotification({ message, type });
    // Only auto-dismiss info and success; keep error (warn) visible so user can read/copy
    if (type !== 'warn') {
      setTimeout(() => {
        setNotification((curr) => (curr?.message === message ? null : curr));
      }, 8000);
    }
  };

  const detectAndAlertTransitions = (
    nextComfy: boolean,
    nextColabLlm: boolean,
    gpuName?: string,
    llmProfile?: string
  ) => {
    if (!prevOnlineRef.current.initialized) {
      prevOnlineRef.current = { initialized: true, comfy: nextComfy, colabLlm: nextColabLlm };
      return;
    }

    if (nextComfy && !prevOnlineRef.current.comfy) {
      triggerStudioAlert({
        title: '🔥 ComfyUI Colab พร้อมเรนเดอร์แล้ว!',
        body: `${gpuName || 'Colab GPU'} ออนไลน์แล้ว กดเพื่อกลับไปสั่งรันคิวได้เลย`,
        soundKind: 'colab_ready',
        playSound: soundAlertRef.current,
      });
      showNotification('🎉 ComfyUI Colab พร้อมใช้งานแล้ว! กดเริ่มรันคิวได้เลยครับ', 'success');
    } else if (nextColabLlm && !prevOnlineRef.current.colabLlm) {
      triggerStudioAlert({
        title: '🧠 AI Prompt Plus (Colab) พร้อมใช้งานแล้ว!',
        body: `${llmProfile || 'Colab LLM'} ออนไลน์แล้ว กดเพื่อเริ่มขยายพรอมต์ได้เลย`,
        soundKind: 'colab_ready',
        playSound: soundAlertRef.current,
      });
      showNotification('🎉 AI Prompt Plus บน Colab พร้อมใช้งานแล้วครับ!', 'success');
    }

    prevOnlineRef.current = { initialized: true, comfy: nextComfy, colabLlm: nextColabLlm };
  };

  const checkConnections = async (
    comfyUrl: string,
    sidecarUrl: string,
    llmUrl: string = connection.llmUrl,
    llmProviderMode: LlmProviderMode = connection.llmProviderMode,
    llmApiKey: string = connection.llmApiKey || '',
    llmModelOverride: string = connection.llmModel || ''
  ) => {
    if (!comfyUrl && !sidecarUrl && !llmUrl) return;
    setIsConnecting(true);
    let isComfyOk = false;
    let isSidecarOk = false;
    let isLlmOk = false;
    let isTelaOk = false;
    let colabTelaJob = undefined;
    let colabComfyQueueRunning = 0;
    let colabComfyQueuePending = 0;
    let gpuStats = undefined;
    let availableTextEncoders: string[] = [];
    let llmModel: string | undefined = llmModelOverride || undefined;
    let ollamaModels: string[] | undefined = connection.ollamaModels;
    let llmProfile: string | undefined = undefined;
    let llmVisionEnabled: boolean | undefined = undefined;
    let serverMode: string | undefined = undefined;

    const effectiveLlmUrl =
      llmUrl ||
      (llmProviderMode === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : llmProviderMode === 'ollama_local'
        ? (typeof window !== 'undefined' ? localStorage.getItem('ollama_url') : null) || DEFAULT_OLLAMA_URL
        : sidecarUrl
        ? `${sidecarUrl.replace(/\/+$/, '')}/llm`
        : '');

    if (comfyUrl) {
      isComfyOk = await ComfyApiClient.testComfy(comfyUrl);
      if (isComfyOk) {
        availableTextEncoders = await ComfyApiClient.getAvailableTextEncoders(comfyUrl);
      }
    }

    if (sidecarUrl) {
      const sidecarData = await ComfyApiClient.testSidecar(sidecarUrl);
      if (sidecarData) {
        isSidecarOk = true;
        isTelaOk = Boolean(sidecarData.tela_running);
        colabTelaJob = sidecarData.tela_active_job ?? null;
        colabComfyQueueRunning = Number(sidecarData.comfy_queue_running || 0);
        colabComfyQueuePending = Number(sidecarData.comfy_queue_pending || 0);
        gpuStats = sidecarData.gpu;
        serverMode = sidecarData.server_mode;
        if (llmProviderMode === 'colab_local' && sidecarData.llm_running) {
          isLlmOk = true;
          llmModel = sidecarData.llm_model || llmModel;
          llmProfile = sidecarData.llm_profile || undefined;
          llmVisionEnabled = sidecarData.llm_vision_enabled;
        }
      }
    }

    if (!isLlmOk && effectiveLlmUrl) {
      const llmCheck = await ComfyApiClient.testLlm(effectiveLlmUrl, llmApiKey);
      if (llmCheck.online) {
        isLlmOk = true;
        if (llmProviderMode === 'ollama_local') {
          if (Array.isArray(llmCheck.models) && llmCheck.models.length > 0) {
            ollamaModels = llmCheck.models;
            llmModel = pickPreferredOllamaModel(llmCheck.models, llmModel);
          } else {
            llmModel = llmModel || llmCheck.model || DEFAULT_OLLAMA_MODEL;
          }
        } else {
          llmModel = llmModel || llmCheck.model;
        }
      }
    }

    setConnection({
      comfyUrl,
      sidecarUrl,
      llmUrl: effectiveLlmUrl,
      llmProviderMode,
      llmApiKey,
      isConnected: isComfyOk,
      isSidecarConnected: isSidecarOk,
      isLlmConnected: isLlmOk,
      isTelaConnected: isTelaOk,
      colabTelaJob,
      colabComfyQueueRunning,
      colabComfyQueuePending,
      gpuStats,
      availableTextEncoders,
      llmModel,
      ollamaModels,
      llmProfile,
      llmVisionEnabled,
      serverMode,
      lastChecked: Date.now(),
    });

    setIsConnecting(false);

    detectAndAlertTransitions(
      isComfyOk,
      llmProviderMode === 'colab_local' && isLlmOk,
      gpuStats?.name,
      llmProfile
    );

    if (comfyUrl) localStorage.setItem('comfy_url', comfyUrl);
    if (sidecarUrl) localStorage.setItem('sidecar_url', sidecarUrl);
    if (effectiveLlmUrl) localStorage.setItem('llm_url', effectiveLlmUrl);
    localStorage.setItem('llm_provider_mode', llmProviderMode);
    localStorage.setItem('llm_api_key', llmApiKey);
    if (llmModel) localStorage.setItem('llm_model', llmModel);
    if (llmProviderMode === 'ollama_local') {
      if (effectiveLlmUrl) localStorage.setItem('ollama_url', effectiveLlmUrl);
      if (llmModel) localStorage.setItem('ollama_model', llmModel);
    }

    if (isSidecarOk && !hasAutoPulledDriveRef.current) {
      hasAutoPulledDriveRef.current = true;
      loadVaultFromDrive(sidecarUrl).then((remote) => {
        if (remote.success && remote.exists) {
          if (remote.prompts.length > 0) {
            setSavedPrompts((prev) => mergePromptEntries(prev, remote.prompts));
          }
          if (remote.pendingQueue.length > 0) {
            const dismissed = getDismissedQueueIds();
            const freshRemote = remote.pendingQueue.filter((item) => !dismissed.has(item.id));
            if (freshRemote.length > 0) {
              setQueue((prev) => mergeQueueItems(prev, freshRemote));
            }
          }
        }
      });
    }
  };

  const handleUpdateConnection = (payload: ConnectionUpdatePayload) => {
    checkConnections(
      payload.comfyUrl,
      payload.sidecarUrl,
      payload.llmUrl,
      payload.llmProviderMode,
      payload.llmApiKey,
      payload.llmModel
    );
  };

  // Silent background Auto-Watch polling every 6 seconds while Colab is offline
  useEffect(() => {
    const isLocalHost =
      connection.comfyUrl.includes('127.0.0.1') || connection.comfyUrl.includes('localhost');
    const waitingForComfy = !connection.isConnected;
    const waitingForColabLlm =
      connection.llmProviderMode === 'colab_local' && !connection.isLlmConnected;

    if (!autoWatchEnabled || isLocalHost || isConnecting || isProcessing || (!waitingForComfy && !waitingForColabLlm)) {
      return;
    }

    let cancelled = false;
    const pollOnce = async () => {
      if (cancelled || isProcessingRef.current) return;
      try {
        let nextComfy = connection.isConnected;
        let nextSidecar = connection.isSidecarConnected;
        let nextLlm = connection.isLlmConnected;
        let nextGpu = connection.gpuStats;
        let nextEncoders = connection.availableTextEncoders;
        let nextLlmModel = connection.llmModel;
        let nextLlmProfile = connection.llmProfile;
        let nextLlmVision = connection.llmVisionEnabled;
        let nextServerMode = connection.serverMode;

        if (connection.sidecarUrl) {
          const sd = await ComfyApiClient.testSidecar(connection.sidecarUrl);
          if (cancelled) return;
          if (sd) {
            nextSidecar = true;
            nextGpu = sd.gpu;
            nextServerMode = sd.server_mode;
            if (connection.llmProviderMode === 'colab_local') {
              nextLlm = Boolean(sd.llm_running);
              nextLlmModel = sd.llm_model || nextLlmModel;
              nextLlmProfile = sd.llm_profile || nextLlmProfile;
              nextLlmVision = sd.llm_vision_enabled;
            }
            if (sd.comfy_running && connection.comfyUrl) {
              const ok = await ComfyApiClient.testComfy(connection.comfyUrl);
              if (cancelled) return;
              nextComfy = ok;
              if (ok && (!nextEncoders || nextEncoders.length === 0)) {
                nextEncoders = await ComfyApiClient.getAvailableTextEncoders(connection.comfyUrl);
              }
            }
          } else {
            nextSidecar = false;
          }
        } else if (connection.comfyUrl) {
          nextComfy = await ComfyApiClient.testComfy(connection.comfyUrl);
        }

        if (cancelled) return;

        const changed =
          nextComfy !== connection.isConnected ||
          nextSidecar !== connection.isSidecarConnected ||
          nextLlm !== connection.isLlmConnected;

        if (changed) {
          setConnection((prev) => ({
            ...prev,
            isConnected: nextComfy,
            isSidecarConnected: nextSidecar,
            isLlmConnected: nextLlm,
            gpuStats: nextGpu,
            availableTextEncoders: nextEncoders,
            llmModel: nextLlmModel,
            llmProfile: nextLlmProfile,
            llmVisionEnabled: nextLlmVision,
            serverMode: nextServerMode,
            lastChecked: Date.now(),
          }));

          detectAndAlertTransitions(
            nextComfy,
            connection.llmProviderMode === 'colab_local' && nextLlm,
            nextGpu?.name,
            nextLlmProfile
          );
        }
      } catch {
        // Ignore transient network errors during background polling
      }
    };

    const timer = setInterval(pollOnce, 6000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    autoWatchEnabled,
    isConnecting,
    isProcessing,
    connection.comfyUrl,
    connection.sidecarUrl,
    connection.isConnected,
    connection.isSidecarConnected,
    connection.isLlmConnected,
    connection.llmProviderMode,
  ]);

  // Live Colab telemetry poll (GPU, ComfyUI queue, and Tela /v1/videos progress)
  const isColabBusy =
    isProcessing ||
    Boolean(connection.colabTelaJob) ||
    (connection.colabComfyQueueRunning || 0) > 0;

  useEffect(() => {
    const cleanSidecar = (connection.sidecarUrl || '').trim();
    const isLocalSidecar =
      cleanSidecar.includes('127.0.0.1') || cleanSidecar.includes('localhost');
    if (!connection.isSidecarConnected || !cleanSidecar || isLocalSidecar) {
      return;
    }

    let cancelled = false;
    const pollColabTelemetry = async () => {
      if (cancelled) return;
      try {
        const sd = await ComfyApiClient.testSidecar(cleanSidecar);
        if (cancelled || !sd) return;
        setConnection((prev) => ({
          ...prev,
          gpuStats: sd.gpu || prev.gpuStats,
          isTelaConnected: Boolean(sd.tela_running),
          colabTelaJob: sd.tela_active_job ?? null,
          colabComfyQueueRunning: Number(sd.comfy_queue_running || 0),
          colabComfyQueuePending: Number(sd.comfy_queue_pending || 0),
          lastChecked: Date.now(),
        }));
      } catch {
        // Ignore transient tunnel errors
      }
    };

    const intervalMs = isColabBusy ? 3000 : 8000;
    const timer = setInterval(pollColabTelemetry, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [connection.isSidecarConnected, connection.sidecarUrl, isColabBusy]);

  const handleToggleAutoWatch = async () => {
    const next = !autoWatchEnabled;
    setAutoWatchEnabled(next);
    localStorage.setItem('studio_auto_watch_v1', String(next));
    if (next) {
      const perm = await requestDesktopNotificationPermission();
      if (soundAlertEnabled) playStudioChime('test');
      showNotification(
        perm === 'granted'
          ? '🔔 เปิดเฝ้ารอ Colab แล้ว! เมื่อรันเซลล์เสร็จจะมีเสียงและป๊อปอัปแจ้งเตือนทันที'
          : '🔔 เปิดเฝ้ารอ Colab แล้ว! เมื่อรันเซลล์เสร็จจะมีเสียงแจ้งเตือนบนหน้าเว็บ',
        'success'
      );
    } else {
      showNotification('ปิดการเฝ้ารอ Colab อัตโนมัติแล้ว', 'info');
    }
  };

  const handleToggleSoundAlert = () => {
    const next = !soundAlertEnabled;
    setSoundAlertEnabled(next);
    localStorage.setItem('studio_sound_alert_v1', String(next));
    if (next) {
      playStudioChime('test');
      showNotification('🔊 เปิดเสียงแจ้งเตือนเรียบร้อยแล้ว', 'success');
    } else {
      showNotification('🔇 ปิดเสียงแจ้งเตือนแล้ว', 'info');
    }
  };

  const handleSwitchLlmMode = (mode: LlmProviderMode) => {
    const savedOllamaUrl =
      (typeof window !== 'undefined' ? localStorage.getItem('ollama_url') : null) || DEFAULT_OLLAMA_URL;
    const savedOllamaModel =
      (typeof window !== 'undefined' ? localStorage.getItem('ollama_model') : null) || DEFAULT_OLLAMA_MODEL;

    const nextUrl =
      mode === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : mode === 'ollama_local'
        ? savedOllamaUrl
        : `${(connection.sidecarUrl || 'https://sidecar.ayaigaldie.site').replace(/\/+$/, '')}/llm`;
    const nextModel =
      mode === 'openrouter'
        ? connection.llmModel && connection.llmModel.includes('/') && !connection.ollamaModels?.includes(connection.llmModel)
          ? connection.llmModel
          : 'thedrummer/cydonia-24b-v4.1'
        : mode === 'ollama_local'
        ? pickPreferredOllamaModel(connection.ollamaModels, savedOllamaModel)
        : 'qwen4-35b-a3b-uncensored';

    checkConnections(
      connection.comfyUrl,
      connection.sidecarUrl,
      nextUrl,
      mode,
      connection.llmApiKey || '',
      nextModel
    );
  };

  const handleChangeLlmModel = (model: string) => {
    localStorage.setItem('llm_model', model);
    if (connection.llmProviderMode === 'ollama_local') {
      localStorage.setItem('ollama_model', model);
    }
    setConnection((prev) => ({ ...prev, llmModel: model }));
  };

  const handleFreeAllVram = async () => {
    if (!connection.comfyUrl) return;
    const ok = await ComfyApiClient.prepareEngine(connection.sidecarUrl, 'comfy');
    if (!ok) {
      await ComfyApiClient.freeTelaVram(connection.comfyUrl);
      await ComfyApiClient.freeComfyVram(connection.comfyUrl);
    }
  };

  const handleTriggerKillSwitch = async () => {
    if (!connection.sidecarUrl) {
      alert('Sidecar URL is not configured.');
      return;
    }

    const activeGpuName = connection.gpuStats?.name || 'Colab GPU';
    const confirm = window.confirm(
      `Are you sure you want to unassign Google Colab (${activeGpuName}) runtime now? This will terminate the instance to stop charging compute units.`
    );
    if (!confirm) return;

    try {
      await ComfyApiClient.triggerShutdown(connection.sidecarUrl);
      showNotification(`Google Colab (${activeGpuName}) runtime disconnect signal sent. Instance unassigned!`, 'success');
      setConnection((prev) => ({
        ...prev,
        isConnected: false,
        isSidecarConnected: false,
      }));
    } catch (err: any) {
      alert(`Failed to trigger shutdown: ${err.message}`);
    }
  };

  const handleAddToQueue = (
    configOrList: PromptConfig | PromptConfig[],
    autoStart: boolean = false
  ) => {
    const configs = Array.isArray(configOrList) ? configOrList : [configOrList];
    if (configs.length === 0) return;

    const now = Date.now();
    const newItems: QueueItem[] = configs.map((cfg, idx) => ({
      id: `job_${now}_${idx}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: now + idx,
      config: cfg,
      status: 'pending',
    }));

    const nextQueue = [...queueRef.current, ...newItems];
    setQueue(nextQueue);

    if (newItems.length > 1) {
      const isBatchImg =
        configs[0].taskMode === 'image_gen' ||
        configs[0].taskMode === 'nsfw_image' ||
        configs[0].mode === 't2i' ||
        configs[0].mode === 'i2i';
      showNotification(
        isBatchImg
          ? `เพิ่มชุดสร้างภาพ ${newItems.length} รูปจาก 1 คำสั่งเข้าคิวแล้ว! (${
              autoStart ? 'กำลังเริ่มสร้างทันที' : 'พร้อมรันในคิว Batch'
            })`
          : `เพิ่มงานจำนวน ${newItems.length} ช็อตเข้าคิวแล้ว!`,
        'info'
      );
    } else {
      showNotification(`Job added to queue! Mode: ${configs[0].mode.toUpperCase()}`, 'info');
    }

    if (autoStart) {
      setTimeout(() => {
        executeBatchQueue(nextQueue);
      }, 100);
    }
  };

  const handleAddManyToQueue = (items: QueueItem[]) => {
    if (items.length === 0) return;
    setQueue((prev) => [...prev, ...items]);
    showNotification(
      `ส่ง Storyboard จำนวน ${items.length} ช่องเข้าคิวรอเรนเดอร์ L4 แล้ว (บันทึกถาวรใน Browser)`,
      'success'
    );
    if (connection.sidecarUrl) {
      syncVaultToDrive(connection.sidecarUrl, savedPrompts, [...queue, ...items]).then((res) => {
        if (res.success && res.updatedAt) setLastVaultSyncAt(res.updatedAt);
      });
    }
  };

  const handleSavePromptToVault = (entry: SavedPromptEntry) => {
    setSavedPrompts((prev) => {
      const next = mergePromptEntries(prev, [entry]);
      if (connection.sidecarUrl) {
        syncVaultToDrive(connection.sidecarUrl, next, queue).then((res) => {
          if (res.success && res.updatedAt) setLastVaultSyncAt(res.updatedAt);
        });
      }
      return next;
    });
    showNotification(`บันทึก "${entry.title}" ลงคลังเรียบร้อยแล้ว!`, 'success');
  };

  const handleSyncVaultToDrive = async () => {
    setIsSyncingVault(true);
    try {
      const res = await syncVaultToDrive(connection.sidecarUrl, savedPrompts, queue);
      if (res.success) {
        if (res.updatedAt) setLastVaultSyncAt(res.updatedAt);
        showNotification(`ซิงค์คลัง Prompt & คิวงานขึ้น ${res.source} สำเร็จ!`, 'success');
      } else {
        showNotification('ไม่พบ Sidecar/Drive สำหรับซิงค์ (ข้อมูลยังถูกเซฟปลอดภัยใน Browser และ Export .JSON ได้)', 'warn');
      }
    } finally {
      setIsSyncingVault(false);
    }
  };

  const handleLoadVaultFromDrive = async () => {
    setIsSyncingVault(true);
    try {
      const res = await loadVaultFromDrive(connection.sidecarUrl);
      if (res.success && res.exists) {
        setSavedPrompts((prev) => mergePromptEntries(prev, res.prompts));
        setQueue((prev) => mergeQueueItems(prev, res.pendingQueue));
        showNotification(
          `ดึงข้อมูลจาก ${res.source} สำเร็จ (${res.prompts.length} prompts, ${res.pendingQueue.length} คิว)`,
          'success'
        );
      } else {
        showNotification('ยังไม่พบไฟล์ prompt_vault.json บน Google Drive', 'info');
      }
    } finally {
      setIsSyncingVault(false);
    }
  };

  const handleImportVaultFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseImportedVaultJson(text);
      setSavedPrompts((prev) => mergePromptEntries(prev, parsed.prompts));
      setQueue((prev) => mergeQueueItems(prev, parsed.pendingQueue));
      showNotification(
        `นำเข้าไฟล์สำเร็จ (${parsed.prompts.length} prompts, ${parsed.pendingQueue.length} คิว)`,
        'success'
      );
    } catch (err: any) {
      showNotification(err?.message || 'ไฟล์ JSON ไม่ถูกต้อง', 'warn');
    }
  };

  const handleLoadEntryToStudio = (entry: SavedPromptEntry) => {
    setIsVaultOpen(false);
    if (entry.kind === 'storyboard') {
      setEditingStoryboard(entry);
      setIsStoryboardOpen(true);
    } else {
      setStudioTab('main_studio');
      setIncomingVaultPrompt({ entry, timestamp: Date.now() });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleEnqueueVaultEntry = (entry: SavedPromptEntry) => {
    const now = Date.now();
    if (entry.kind === 'storyboard' && entry.panels && entry.panels.length > 0) {
      const targetMode = entry.targetTaskMode || 'nsfw_image';
      const isImage = targetMode === 'image_gen' || targetMode === 'nsfw_image';
      const items: QueueItem[] = entry.panels.map((p, idx) => ({
        id: `vault_sb_${now}_${idx}`,
        createdAt: now + idx,
        status: 'pending',
        config: {
          taskMode: targetMode,
          modelEngine: targetMode,
          mode: isImage ? 't2i' : 't2v',
          imagePrecision: 'auto',
          nsfwImageEngine: targetMode === 'nsfw_image' ? 'qwen21_uncensored' : undefined,
          videoQualityProfile: !isImage ? 'natural_master' : undefined,
          videoRefMode: !isImage ? 'i2v_first_frame' : undefined,
          positivePrompt: p.visualPrompt,
          audioPrompt: p.audioPrompt || '',
          negativePrompt: p.negativePrompt || 'blur, low quality, bad anatomy, watermark',
          aspectRatio: '9:16',
          width: isImage ? 864 : 704,
          height: isImage ? 1536 : 1248,
          frames: isImage ? 1 : 124,
          steps: isImage ? (targetMode === 'image_gen' ? 6 : 8) : 24,
          cfg: 1.0,
          seed: Math.floor(Math.random() * 9007199254740991),
          randomizeSeed: true,
          turboLoraStrength: isImage ? 1.0 : 0,
          uncensoredLoraStrength: targetMode === 'nsfw_motion' ? 0.5 : 0.8,
          originalThaiPrompt: p.thaiSummary || entry.inputThai,
        },
      }));
      handleAddManyToQueue(items);
    } else {
      const targetMode = entry.targetTaskMode || 'nsfw_image';
      const isImage = targetMode === 'image_gen' || targetMode === 'nsfw_image';
      handleAddToQueue(
        {
          taskMode: targetMode,
          modelEngine: targetMode,
          mode: isImage ? 't2i' : 't2v',
          imagePrecision: 'auto',
          nsfwImageEngine: targetMode === 'nsfw_image' ? 'qwen21_uncensored' : undefined,
          videoQualityProfile: !isImage ? 'natural_master' : undefined,
          videoRefMode: !isImage ? 'i2v_first_frame' : undefined,
          videoRenderEngine: !isImage ? 'tela_engine' : undefined,
          enableSparkAttention: !isImage ? true : undefined,
          positivePrompt: entry.expandedPrompt,
          audioPrompt: entry.audioPrompt || '',
          negativePrompt: entry.negativePrompt || 'blur, low quality, bad anatomy, watermark',
          aspectRatio: '9:16',
          width: isImage ? 864 : 704,
          height: isImage ? 1536 : 1248,
          frames: isImage ? 1 : 124,
          steps: isImage ? (targetMode === 'image_gen' ? 6 : 8) : 24,
          cfg: 1.0,
          seed: Math.floor(Math.random() * 9007199254740991),
          randomizeSeed: true,
          turboLoraStrength: isImage ? 1.0 : 0,
          uncensoredLoraStrength: targetMode === 'nsfw_motion' ? 0.5 : 0.8,
          originalThaiPrompt: entry.inputThai,
        },
        false
      );
    }
    setIsVaultOpen(false);
  };

  const executeBatchQueue = async (currentQueue: QueueItem[]) => {
    if (isProcessingRef.current) return;
    if (!connection.isConnected) {
      alert('Please connect to ComfyUI (Cloudflare URL) first before running.');
      return;
    }

    setIsProcessing(true);
    let workingQueue = [...currentQueue];
    let anySuccess = false;
    let anyFailed = false;
    const uploadedImageCache = new Map<string, string>();
    const uploadedVideoCache = new Map<string, string>();

    for (let i = 0; i < workingQueue.length; i++) {
      const item = workingQueue[i];
      if (item.status !== 'pending') continue;

      const startTime = Date.now();
      const isImageJob =
        item.config.taskMode === 'image_gen' ||
        item.config.taskMode === 'nsfw_image' ||
        item.config.mode === 't2i' ||
        item.config.mode === 'i2i';

      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'rendering', error: undefined } : q))
      );

      try {
        let uploadedImageFilename = item.config.inputImageFilename;
        let uploadedLastFrameFilename = item.config.lastFrameImageFilename;
        let uploadedVideoFilename = item.config.referenceVideoFilename;

        // Check if Image-to-Video or Image-to-Image mode has an image
        if ((item.config.mode === 'i2v' || item.config.mode === 'i2i') && !uploadedImageFilename && !item.config.inputImageBase64) {
          throw new Error('ไม่พบรูปภาพต้นแบบ กรุณาอัปโหลดรูปภาพอ้างอิง หรือสลับไปใช้โหมดสร้างใหม่จากข้อความ (Text-to-Image / Text-to-Video) ครับ');
        }

        // Auto-upload reference image if present (reuses uploaded filename within same batch so ComfyUI keeps LoadImage + conditioning cached)
        if (item.config.inputImageBase64) {
          const imgKey = `${item.config.batchGroupId || 'single'}:${item.config.inputImageBase64.length}:${item.config.inputImageBase64.slice(0, 64)}:${item.config.inputImageBase64.slice(-64)}`;
          const cachedName = uploadedImageCache.get(imgKey);
          if (cachedName) {
            uploadedImageFilename = cachedName;
          } else {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
            );

            const res = await fetch(item.config.inputImageBase64);
            if (!res.ok) {
              throw new Error(
                'ไม่สามารถอ่านไฟล์รูปอ้างอิงได้ (อาจเกิดจาก Colab รีสตาร์ท) กรุณาอัปโหลดไฟล์ใหม่อีกครั้งครับ'
              );
            }
            const blob = await res.blob();
            const origName = item.config.inputImageFilename || 'input.png';
            const ext = origName.split('.').pop()?.toLowerCase() || 'png';
            const file = new File([blob], `input_${item.id}.${ext}`, { type: blob.type || 'image/png' });
            uploadedImageFilename = await ComfyApiClient.uploadMedia(connection.comfyUrl, file);
            uploadedImageCache.set(imgKey, uploadedImageFilename);
          }
        }

        // Auto-upload optional Last Frame image for FL2VA First-Last-Frame interpolation
        if (item.config.lastFrameImageBase64) {
          const lastKey = `last:${item.config.batchGroupId || 'single'}:${item.config.lastFrameImageBase64.length}:${item.config.lastFrameImageBase64.slice(0, 64)}:${item.config.lastFrameImageBase64.slice(-64)}`;
          const cachedLastName = uploadedImageCache.get(lastKey);
          if (cachedLastName) {
            uploadedLastFrameFilename = cachedLastName;
          } else {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
            );

            const res = await fetch(item.config.lastFrameImageBase64);
            if (!res.ok) {
              throw new Error(
                'ไม่สามารถอ่านไฟล์รูป Last Frame ได้ (อาจเกิดจาก Colab รีสตาร์ท) กรุณาอัปโหลดไฟล์ใหม่อีกครั้งครับ'
              );
            }
            const blob = await res.blob();
            const origName = item.config.lastFrameImageFilename || 'last_frame.png';
            const ext = origName.split('.').pop()?.toLowerCase() || 'png';
            const file = new File([blob], `last_${item.id}.${ext}`, { type: blob.type || 'image/png' });
            uploadedLastFrameFilename = await ComfyApiClient.uploadMedia(connection.comfyUrl, file);
            uploadedImageCache.set(lastKey, uploadedLastFrameFilename);
          }
        }

        // Auto-upload reference video if present (works on both Local PC & Google Colab)
        if (item.config.referenceVideoBase64) {
          const vidKey = `${item.config.batchGroupId || 'single'}:${item.config.referenceVideoBase64.length}:${item.config.referenceVideoBase64.slice(0, 64)}`;
          const cachedVid = uploadedVideoCache.get(vidKey);
          if (cachedVid) {
            uploadedVideoFilename = cachedVid;
          } else {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
            );

            const res = await fetch(item.config.referenceVideoBase64);
            if (!res.ok) {
              throw new Error(
                'ไม่สามารถอ่านไฟล์วิดีโออ้างอิงได้ (อาจเกิดจาก Colab รีสตาร์ท) กรุณาอัปโหลดไฟล์ใหม่อีกครั้งครับ'
              );
            }
            const blob = await res.blob();
            const origName = item.config.referenceVideoFilename || 'ref_motion.mp4';
            const ext = origName.split('.').pop()?.toLowerCase() || 'mp4';
            const file = new File([blob], `ref_motion_${item.id}.${ext}`, { type: blob.type || 'video/mp4' });
            uploadedVideoFilename = await ComfyApiClient.uploadMedia(connection.comfyUrl, file);
            uploadedVideoCache.set(vidKey, uploadedVideoFilename);
          }
        }

        // Guard against stale filenames left over after Colab restart (prevents Node 140 LoadImage validation error)
        const needsInputCheck =
          Boolean(uploadedImageFilename && uploadedImageFilename !== 'input.png' && !item.config.inputImageBase64);
        const needsLastFrameCheck =
          Boolean(
            uploadedLastFrameFilename &&
              uploadedLastFrameFilename !== 'input.png' &&
              !item.config.lastFrameImageBase64
          );
        if (needsInputCheck || needsLastFrameCheck) {
          const availableInputs = await ComfyApiClient.getAvailableInputImages(connection.comfyUrl);
          if (availableInputs.length > 0) {
            if (needsInputCheck && uploadedImageFilename && !availableInputs.includes(uploadedImageFilename)) {
              throw new Error(
                `ไม่พบไฟล์รูปอ้างอิง "${uploadedImageFilename}" บน ComfyUI (อาจเพิ่งเปิด/รีสตาร์ท Colab ใหม่) กรุณาอัปโหลดหรือเลือกรูปอ้างอิงใหม่ก่อนกด Generate ครับ`
              );
            }
            if (
              needsLastFrameCheck &&
              uploadedLastFrameFilename &&
              !availableInputs.includes(uploadedLastFrameFilename)
            ) {
              throw new Error(
                `ไม่พบไฟล์รูป Last Frame "${uploadedLastFrameFilename}" บน ComfyUI (อาจเพิ่งเปิด/รีสตาร์ท Colab ใหม่) กรุณาอัปโหลดหรือเลือกรูปอ้างอิงใหม่ก่อนกด Generate ครับ`
              );
            }
          }
        }

        let qwenClipName = item.config.qwenClipName;
        const usesQwenImage =
          (item.config.taskMode === 'nsfw_image' &&
            item.config.nsfwImageEngine !== 'minimax_4k_nsfw') ||
          (item.config.taskMode === 'image_gen' &&
            item.config.normalImageEngine === 'qwen21');
        if (!qwenClipName && usesQwenImage) {
          let encoders = connection.availableTextEncoders;
          if (!encoders || encoders.length === 0) {
            encoders = await ComfyApiClient.getAvailableTextEncoders(connection.comfyUrl);
          }
          qwenClipName = resolveQwenClipName(encoders);
        }

        const resolvedSeed = item.config.randomizeSeed
          ? Math.floor(Math.random() * 9007199254740991)
          : (item.config.seed || 42);

        let stagedUpscaleFilename = item.config.upscaleSourceFilename;
        if (
          item.config.taskMode === 'video_upscale_4k' &&
          !stagedUpscaleFilename &&
          item.config.upscaleSourceOutputFilename
        ) {
          if (!connection.sidecarUrl) {
            throw new Error(
              'กรุณาเชื่อมต่อ Sidecar URL เพื่อส่งไฟล์คลิปจาก Gallery/Drive เข้าคิวอัปสเกล 4K ครับ'
            );
          }
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
          );
          const stageRes = await ComfyApiClient.stageVideoToInput(
            connection.sidecarUrl,
            item.config.upscaleSourceOutputFilename
          );
          stagedUpscaleFilename = stageRes.input_filename;
        }

        const finalConfig: PromptConfig = {
          ...item.config,
          seed: resolvedSeed,
          randomizeSeed: false,
          qwenClipName,
          inputImageFilename: uploadedImageFilename,
          lastFrameImageFilename: uploadedLastFrameFilename,
          referenceVideoFilename: uploadedVideoFilename,
          upscaleSourceFilename: stagedUpscaleFilename,
        };

        const promptGraph = buildComfyPrompt(finalConfig);

        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'rendering' } : q))
        );

        // Prevent VRAM collision on L4 24GB between Tela Engine (127.0.0.1:8765) and ComfyUI Native (RelayVSR / Image / Native Video)
        const usesTelaEngine = Object.values(promptGraph).some(
          (node: any) => node?.class_type === 'TelaVideoRender'
        );
        if (usesTelaEngine) {
          const switched = await ComfyApiClient.prepareEngine(connection.sidecarUrl, 'tela');
          if (!switched) {
            await ComfyApiClient.freeComfyVram(connection.comfyUrl);
          }
        } else {
          const switched = await ComfyApiClient.prepareEngine(connection.sidecarUrl, 'comfy');
          if (!switched) {
            await ComfyApiClient.freeTelaVram(connection.comfyUrl);
            await ComfyApiClient.freeComfyVram(connection.comfyUrl);
          }
        }

        // Submit to ComfyUI
        const promptRes = await ComfyApiClient.submitPrompt(connection.comfyUrl, promptGraph);
        
        if (promptRes.error) {
          throw new Error(promptRes.error.message || JSON.stringify(promptRes.error));
        }

        const promptId = promptRes.prompt_id;
        if (!promptId) {
          throw new Error('ComfyUI did not return a valid prompt_id: ' + JSON.stringify(promptRes));
        }

        // Poll history until done:
        // - Image jobs: ~10 min (150 polls x 4s)
        // - Fast 8-step 5s video: ~20 min (300 polls x 4s)
        // - Natural Master (24-step 720p) or 10s/15s Single-Pass video: ~45 min (675 polls x 4s)
        let isDone = false;
        let pollCount = 0;
        const isHeavyVideoJob =
          !isImageJob &&
          (item.config.taskMode === 'video_upscale_4k' ||
            (item.config.frames || 124) > 200 ||
            (item.config.steps || 8) >= 16 ||
            item.config.videoQualityProfile === 'natural_master');
        const maxPolls = isImageJob ? 150 : isHeavyVideoJob ? 675 : 300;
        let outputVideoUrl = '';
        let outputFilename = '';
        let outputSubfolder = '';
        let outputType = 'output';

        while (!isDone && pollCount < maxPolls) {
          await new Promise((r) => setTimeout(r, 4000));
          pollCount++;

          let history: any = null;
          try {
            history = await ComfyApiClient.getHistory(connection.comfyUrl, promptId);
          } catch (pollErr) {
            // Ignore transient Cloudflare/timeout errors while GPU is under heavy load
            console.warn('Transient poll error (retrying...):', pollErr);
            continue;
          }

          if (history && history[promptId]) {
            const historyItem = history[promptId];
            if (historyItem.status && historyItem.status.status_str === 'error') {
              const errEntry = historyItem.status.messages?.find((m: any) => m[0] === 'execution_error');
              let detail = errEntry?.[1]
                ? `[Node ${errEntry[1].node_id} (${errEntry[1].node_type})]: ${errEntry[1].exception_message}`
                : JSON.stringify(historyItem.status.messages);

              if (connection.sidecarUrl) {
                try {
                  const logData = await ComfyApiClient.getComfyLogs(connection.sidecarUrl, 60);
                  if (logData?.recent_errors && logData.recent_errors.length > 0) {
                    detail += `\n\n[Colab Console Traceback]:\n` + logData.recent_errors[logData.recent_errors.length - 1];
                  }
                } catch (_) {}
              }
              throw new Error(`ComfyUI Execution Error: ${detail}`);
            }

            const outputs = historyItem.outputs;
            if (outputs) {
              for (const nodeId of Object.keys(outputs)) {
                const nodeOutput = outputs[nodeId];
                if (nodeOutput.videos && nodeOutput.videos.length > 0) {
                  const vid = nodeOutput.videos[0];
                  outputFilename = vid.filename;
                  outputSubfolder = vid.subfolder || '';
                  outputType = vid.type || 'output';
                  outputVideoUrl = ComfyApiClient.getMediaUrl(
                    connection.comfyUrl,
                    vid.filename,
                    vid.subfolder,
                    vid.type
                  );
                  isDone = true;
                  break;
                }
                if (nodeOutput.gifs && nodeOutput.gifs.length > 0) {
                  const gif = nodeOutput.gifs[0];
                  outputFilename = gif.filename;
                  outputSubfolder = gif.subfolder || '';
                  outputType = gif.type || 'output';
                  outputVideoUrl = ComfyApiClient.getMediaUrl(
                    connection.comfyUrl,
                    gif.filename,
                    gif.subfolder,
                    gif.type
                  );
                  isDone = true;
                  break;
                }
                if (nodeOutput.images && nodeOutput.images.length > 0) {
                  const img = nodeOutput.images[0];
                  outputFilename = img.filename;
                  outputSubfolder = img.subfolder || '';
                  outputType = img.type || 'output';
                  outputVideoUrl = ComfyApiClient.getMediaUrl(
                    connection.comfyUrl,
                    img.filename,
                    img.subfolder,
                    img.type
                  );
                  isDone = true;
                  break;
                }
              }
            }
          }
        }

        const durationSeconds = Math.round((Date.now() - startTime) / 1000);

        if (isDone && outputVideoUrl) {
          const isMultiShotStory = Boolean(
            !isImageJob &&
              item.config.storyGroupId &&
              (item.config.segmentCount || 1) > 1 &&
              connection.sidecarUrl
          );

          let completedUrl = outputVideoUrl;
          let finalOutputFilename = outputFilename;

          if (isMultiShotStory) {
            showNotification(
              `✅ ช็อต ${item.config.currentSegmentIndex}/${item.config.segmentCount} เสร็จแล้ว — กำลังเตรียมต่อช็อตถัดไป (จะส่งออกเป็นคลิปเดียวเมื่อรวมครบ)...`,
              'info'
            );
          } else {
            const batchSuffix =
              item.config.variationIndex && item.config.variationTotal && item.config.variationTotal > 1
                ? ` (ภาพ ${item.config.variationIndex}/${item.config.variationTotal})`
                : '';
            showNotification(
              isImageJob
                ? `กำลังบันทึกรูปภาพ ${outputFilename}${batchSuffix}...`
                : `กำลังดาวน์โหลดวิดีโอ ${outputFilename} เก็บลงเครื่องอัตโนมัติ...`,
              'info'
            );
            const savedResult = await ComfyApiClient.saveVideoToLocalAndBrowser(
              connection.comfyUrl,
              outputFilename,
              outputSubfolder,
              outputType,
              {
                prompt: item.config.positivePrompt,
                originalThaiPrompt: item.config.originalThaiPrompt,
                width: item.config.width,
                height: item.config.height,
                steps: item.config.steps,
                mode: item.config.mode,
                taskMode: item.config.taskMode,
                seed: resolvedSeed,
                batchGroupId: item.config.batchGroupId,
                variationIndex: item.config.variationIndex,
                variationTotal: item.config.variationTotal,
              }
            );
            completedUrl = savedResult.finalVideoUrl || outputVideoUrl;
            finalOutputFilename = savedResult.savedFilename || outputFilename;
          }

          anySuccess = true;
          workingQueue[i] = {
            ...workingQueue[i],
            status: 'completed',
            outputVideoUrl: completedUrl,
            outputFilename: finalOutputFilename,
            durationSeconds,
            usedSeed: resolvedSeed,
            isIntermediateStoryShot: isMultiShotStory,
          };

          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'completed',
                    outputVideoUrl: completedUrl,
                    outputFilename: finalOutputFilename,
                    durationSeconds,
                    usedSeed: resolvedSeed,
                    isIntermediateStoryShot: isMultiShotStory,
                  }
                : q
            )
          );

          // จัดการกรณี Multi-Shot Sequential Extension (5s + 5s + 5s...)
          if (item.config.storyGroupId) {
            const nextIndex = i + 1;
            const hasNextShotInStory =
              nextIndex < workingQueue.length &&
              workingQueue[nextIndex].config.storyGroupId === item.config.storyGroupId;

            // 1. ถ้าเป็นกลยุทธ์ Last Frame Chaining และยังมีช็อตถัดไป: สกัดเฟรมสุดท้ายเพื่อส่งให้ช็อตถัดไป
            if (hasNextShotInStory && item.config.extensionStrategy === 'last_frame' && outputFilename) {
              if (!connection.sidecarUrl) {
                showNotification(
                  `⚠️ Sidecar ไม่ได้เชื่อมต่อ จึงไม่สามารถดึงเฟรมสุดท้ายของช็อต ${item.config.currentSegmentIndex} ได้`,
                  'warn'
                );
              } else {
                try {
                  showNotification(
                    `📸 ดึงเฟรมสุดท้ายของช็อต ${item.config.currentSegmentIndex}/${item.config.segmentCount} เพื่อใช้เป็นเฟรมแรกของช็อตถัดไป...`,
                    'info'
                  );
                  const frameRes = await ComfyApiClient.extractLastFrame(
                    connection.sidecarUrl,
                    outputFilename
                  );
                  if (frameRes && frameRes.input_filename) {
                    // CRITICAL: Clear inputImageBase64 so the next shot uses the extracted last frame
                    // instead of re-uploading the original Shot 1 reference image!
                    workingQueue[nextIndex] = {
                      ...workingQueue[nextIndex],
                      config: {
                        ...workingQueue[nextIndex].config,
                        inputImageBase64: undefined,
                        inputImageFilename: frameRes.input_filename,
                        mode: 'i2v',
                      },
                    };
                    setQueue((prev) =>
                      prev.map((q) =>
                        q.id === workingQueue[nextIndex].id
                          ? {
                              ...q,
                              config: {
                                ...q.config,
                                inputImageBase64: undefined,
                                inputImageFilename: frameRes.input_filename,
                                mode: 'i2v',
                              },
                            }
                          : q
                      )
                    );
                  }
                } catch (frameErr: any) {
                  console.warn('Could not extract last frame:', frameErr);
                  showNotification(
                    `⚠️ ดึงเฟรมสุดท้ายของช็อต ${item.config.currentSegmentIndex} ไม่สำเร็จ: ${frameErr?.message || 'Unknown error'}`,
                    'warn'
                  );
                }
              }
            }

            // 2. ถ้าเป็นช็อตสุดท้ายของเรื่อง: รวมคลิปทุกช็อตเข้าด้วยกันอัตโนมัติ
            const isLastInStory = item.config.currentSegmentIndex === item.config.segmentCount;
            if (isLastInStory && connection.sidecarUrl) {
              try {
                const storyFilenames = workingQueue
                  .filter(
                    (q) =>
                      q.config.storyGroupId === item.config.storyGroupId &&
                      q.status === 'completed' &&
                      Boolean(q.outputFilename)
                  )
                  .sort(
                    (a, b) =>
                      (a.config.currentSegmentIndex || 0) - (b.config.currentSegmentIndex || 0)
                  )
                  .map((q) => q.outputFilename as string);

                if (storyFilenames.length >= 2) {
                  showNotification(
                    `🎬 ครบทั้ง ${storyFilenames.length} ช็อตแล้ว! กำลังรวมเป็นคลิปเดียว ${item.config.totalDurationSeconds}s อัตโนมัติ...`,
                    'info'
                  );
                  const mergeRes = await ComfyApiClient.mergeVideos(
                    connection.sidecarUrl,
                    storyFilenames,
                    undefined,
                    `story_${item.config.totalDurationSeconds}s_${Date.now()}.mp4`
                  );
                  if (mergeRes && mergeRes.success) {
                    const mergedSaved = await ComfyApiClient.saveVideoToLocalAndBrowser(
                      connection.comfyUrl,
                      mergeRes.filename,
                      '',
                      'output',
                      {
                        prompt: item.config.positivePrompt,
                        originalThaiPrompt: item.config.originalThaiPrompt,
                        width: item.config.width,
                        height: item.config.height,
                        steps: item.config.steps,
                        mode: item.config.mode,
                        taskMode: item.config.taskMode,
                        seed: resolvedSeed,
                      }
                    );
                    const finalMergedName = mergedSaved.savedFilename || mergeRes.filename;
                    const mergedMasterItem: QueueItem = {
                      id: `merged_${item.config.storyGroupId}_${Date.now()}`,
                      createdAt: Date.now(),
                      status: 'completed',
                      outputFilename: finalMergedName,
                      outputVideoUrl:
                        mergedSaved.finalVideoUrl ||
                        ComfyApiClient.getMediaUrl(connection.comfyUrl, mergeRes.filename, '', 'output'),
                      isIntermediateStoryShot: false,
                      config: {
                        ...item.config,
                        storyGroupId: undefined,
                        currentSegmentIndex: undefined,
                        segmentCount: undefined,
                        generationStyle: 'single_pass_take',
                        originalThaiPrompt: `[คลิปรวมต่อเนื่อง ${item.config.totalDurationSeconds}s] ${
                          item.config.originalThaiPrompt || item.config.positivePrompt
                        }`,
                      },
                    };
                    setQueue((prev) => [...prev, mergedMasterItem]);
                    showNotification(
                      `🎉 รวมคลิปต่อเนื่อง ${item.config.totalDurationSeconds} วินาทีเรียบร้อย! พร้อมดูในแกลเลอรีแล้วครับ`,
                      'success'
                    );
                  } else {
                    setQueue((prev) =>
                      prev.map((q) =>
                        q.config.storyGroupId === item.config.storyGroupId && q.status === 'completed'
                          ? { ...q, isIntermediateStoryShot: false }
                          : q
                      )
                    );
                  }
                }
              } catch (mergeErr: any) {
                console.warn('Auto merge story failed:', mergeErr);
                setQueue((prev) =>
                  prev.map((q) =>
                    q.config.storyGroupId === item.config.storyGroupId && q.status === 'completed'
                      ? { ...q, isIntermediateStoryShot: false }
                      : q
                  )
                );
                showNotification(
                  `⚠️ รวมคลิปอัตโนมัติไม่สำเร็จ (คุณสามารถกดปุ่ม "รวมคลิปวิดีโอ" ในแกลเลอรีแทนได้): ${mergeErr?.message || ''}`,
                  'warn'
                );
              }
            }
          }

          // พักสั้นๆ ระหว่างงานเพื่อให้ PyTorch เคลียร์ Activation Cache คืนแรมการ์ดจอ
          await new Promise((r) => setTimeout(r, isImageJob ? 800 : 3000));
        } else {
          throw new Error('Timed out waiting for render from ComfyUI');
        }
      } catch (err: any) {
        console.error('Queue execution failed for item:', item.id, err);
        anyFailed = true;
        const errMsg = err?.message || 'Unknown error occurred during generation';
        showNotification(errMsg, 'warn');

        // บันทึก Log Error ลงไฟล์ outputs/generation_errors.log และ webapp/generation_errors.log ทุกครั้ง
        try {
          fetch('/api/log-error', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              timestamp: new Date().toISOString(),
              itemId: item.id,
              modelEngine: item.config.modelEngine,
              mode: item.config.mode,
              error: errMsg,
              details: {
                prompt: item.config.positivePrompt,
                negativePrompt: item.config.negativePrompt,
                steps: item.config.steps,
                width: item.config.width,
                height: item.config.height,
                cfg: item.config.cfg,
                inputImage: item.config.inputImageFilename || null,
                stack: err?.stack || null
              }
            })
          }).catch((logErr) => console.error('Failed to post error log:', logErr));
        } catch (_) {}

        const shouldAbortRemainingStory = Boolean(
          item.config.storyGroupId && item.config.extensionStrategy === 'last_frame'
        );
        const abortedIds = new Set<string>();
        if (shouldAbortRemainingStory) {
          for (let j = i + 1; j < workingQueue.length; j++) {
            if (
              workingQueue[j].config.storyGroupId === item.config.storyGroupId &&
              workingQueue[j].status === 'pending'
            ) {
              workingQueue[j] = {
                ...workingQueue[j],
                status: 'failed',
                error: 'หยุดอัตโนมัติเนื่องจากช็อตก่อนหน้าผิดพลาด',
              };
              abortedIds.add(workingQueue[j].id);
            }
          }
        }

        setQueue((prev) =>
          prev.map((q) => {
            if (q.id === item.id) {
              return { ...q, status: 'failed', error: errMsg };
            }
            if (abortedIds.has(q.id)) {
              return { ...q, status: 'failed', error: 'หยุดอัตโนมัติเนื่องจากช็อตก่อนหน้าผิดพลาด' };
            }
            if (
              shouldAbortRemainingStory &&
              q.config.storyGroupId === item.config.storyGroupId &&
              q.status === 'completed'
            ) {
              return { ...q, isIntermediateStoryShot: false };
            }
            return q;
          })
        );
      }
    }

    setIsProcessing(false);

    // AUTO-SHUTDOWN GUARD:
    // Only shutdown IF user explicitly enabled it AND at least one job finished successfully AND no errors occurred!
    if (anySuccess && !anyFailed) {
      triggerStudioAlert({
        title: '🎬 เรนเดอร์งานเสร็จครบแล้ว!',
        body: 'ภาพ/วิดีโอทั้งหมดในคิวพร้อมดูในแกลเลอรีแล้วครับ',
        soundKind: 'render_done',
        playSound: soundAlertRef.current,
      });
    }

    if (autoShutdownOnFinish && anySuccess && !anyFailed && connection.isSidecarConnected && connection.sidecarUrl) {
      showNotification(
        `Queue finished successfully! Auto-Disconnecting ${connection.gpuStats?.name || 'Colab GPU'} to save compute units...`,
        'warn'
      );
      try {
        await ComfyApiClient.triggerShutdown(connection.sidecarUrl);
        setConnection((prev) => ({
          ...prev,
          isConnected: false,
          isSidecarConnected: false,
        }));
      } catch (e) {
        console.error('Auto shutdown failed:', e);
      }
    } else if (anySuccess) {
      showNotification('สร้างผลงานเสร็จสมบูรณ์แล้ว! พร้อมคัดเลือกในแกลเลอรีครับ', 'success');
    }
  };

  const completedVideos = queue.filter(
    (i) => i.status === 'completed' && !i.isIntermediateStoryShot
  );
  const pendingQueueCount = queue.filter((i) => i.status === 'pending').length;

  const handleSelectStudioTab = (nextTab: StudioTabId) => {
    if (nextTab === studioTab) return;
    setStudioTab(nextTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleJumpToQueue = () => {
    setStudioTab('main_studio');
    setTimeout(() => {
      const el = document.getElementById('batch-queue-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  return (
    <div className="min-h-screen bg-studio-950 text-gray-100 flex flex-col">
      <Header
        connection={connection}
        localStatus={localLiveStatus}
        onUpdateConnection={handleUpdateConnection}
        onRefreshStats={() => {
          refreshLocalLiveStatus();
          checkConnections(
            connection.comfyUrl,
            connection.sidecarUrl,
            connection.llmUrl,
            connection.llmProviderMode,
            connection.llmApiKey || '',
            connection.llmModel || ''
          );
        }}
        onTriggerKillSwitch={handleTriggerKillSwitch}
        isConnecting={isConnecting}
        autoWatchEnabled={autoWatchEnabled}
        soundAlertEnabled={soundAlertEnabled}
        onToggleAutoWatch={handleToggleAutoWatch}
        onToggleSoundAlert={handleToggleSoundAlert}
        onNotify={showNotification}
      />

      {notification && (
        <div className={`fixed bottom-6 right-6 z-50 max-w-xl bg-studio-900 border p-4 rounded-xl text-xs flex items-start space-x-3 shadow-2xl animate-in slide-in-from-bottom duration-300 ${
          notification.type === 'warn' ? 'border-rose-500/80 bg-rose-950/60 shadow-rose-950/50' : 'border-indigo-500/50'
        }`}>
          <div
            className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 ${
              notification.type === 'success'
                ? 'bg-emerald-400 shadow-emerald-400/50 shadow'
                : notification.type === 'warn'
                ? 'bg-rose-400 shadow-rose-400/50 shadow'
                : 'bg-indigo-400 shadow-indigo-400/50 shadow'
            }`}
          />
          <div className="flex-1 text-gray-200 break-words leading-relaxed">
            <div className="flex items-center justify-between mb-1">
              <span className={`font-semibold ${notification.type === 'warn' ? 'text-rose-300' : 'text-indigo-300'}`}>
                {notification.type === 'warn' ? '⚠️ Generation Error' : notification.type === 'success' ? '✅ Notification' : 'ℹ️ Status'}
              </span>
              {notification.type === 'warn' && (
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(notification.message);
                    alert('Copied error to clipboard!');
                  }}
                  className="text-[10px] underline text-gray-400 hover:text-white ml-2"
                >
                  Copy Error
                </button>
              )}
            </div>
            <div className={notification.type === 'warn' ? 'font-mono text-[11px] bg-black/50 p-2 rounded border border-rose-500/30 max-h-48 overflow-y-auto select-all text-rose-100' : ''}>
              {notification.message}
            </div>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-gray-400 hover:text-white p-1 rounded hover:bg-white/10 shrink-0 ml-1"
            title="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      <div className="flex flex-1 w-full">
        <StudioSidebarNav
          activeTab={studioTab}
          onSelectTab={handleSelectStudioTab}
          pendingQueueCount={pendingQueueCount}
          isProcessing={isProcessing}
          vaultCount={savedPrompts.length}
          onOpenVault={() => setIsVaultOpen(true)}
          onOpenStoryboard={() => {
            setEditingStoryboard(null);
            setIsStoryboardOpen(true);
          }}
          onJumpToQueue={handleJumpToQueue}
        />

        <main className="flex-1 min-w-0 px-4 sm:px-6 py-5 pb-24 md:pb-6">
          <div className="max-w-7xl mx-auto w-full space-y-5">
            <CreditMonitor
              isConnected={connection.isConnected}
              isSidecarConnected={connection.isSidecarConnected}
              isLlmConnected={connection.isLlmConnected}
              isTelaConnected={connection.isTelaConnected}
              llmProviderMode={connection.llmProviderMode}
              llmProfile={connection.llmProfile}
              llmModel={connection.llmModel}
              onEmergencyShutdown={handleTriggerKillSwitch}
              onFreeVram={handleFreeAllVram}
              activeJobCount={isProcessing ? 1 : 0}
              isLocal={connection.comfyUrl.includes('127.0.0.1') || connection.comfyUrl.includes('localhost')}
              gpuName={connection.gpuStats?.name || ''}
              vramTotalMb={connection.gpuStats?.memory_total_mb || 0}
              localStatus={localLiveStatus}
            />

        {studioTab === 'mv_director' ? (
          <MvDirectorStudio
            connection={connection}
            onRefreshConnection={() =>
              checkConnections(
                connection.comfyUrl,
                connection.sidecarUrl,
                connection.llmUrl,
                connection.llmProviderMode,
                connection.llmApiKey || '',
                connection.llmModel || ''
              )
            }
            onNotify={showNotification}
          />
        ) : studioTab === 'novel_writer' ? (
          <NovelWriterStudio
            connection={connection}
            onRefreshConnection={() =>
              checkConnections(
                connection.comfyUrl,
                connection.sidecarUrl,
                connection.llmUrl,
                connection.llmProviderMode,
                connection.llmApiKey || '',
                connection.llmModel || ''
              )
            }
            onNotify={showNotification}
            onSwitchLlmMode={handleSwitchLlmMode}
            onChangeLlmModel={handleChangeLlmModel}
            onSendNovelToStoryboard={async (writerProj: NovelWriterProject, compiledMarkdown: string) => {
              try {
                const fd = new FormData();
                fd.append('novelText', compiledMarkdown);
                fd.append('title', writerProj.title);
                fd.append('projectSlug', writerProj.slug);
                fd.append('visualStyle', 'realistic');
                fd.append('mangaSubStyle', 'webtoon_color');
                fd.append('intensity', writerProj.intensity);
                fd.append('aspectRatio', '16:9');
                fd.append('imageEngine', 'auto');
                fd.append('writerCharacters', JSON.stringify(writerProj.characters || []));
                if (writerProj.genre) fd.append('genre', writerProj.genre);
                if (writerProj.synopsis) fd.append('synopsis', writerProj.synopsis);

                const res = await fetch('/api/novel/upload', { method: 'POST', body: fd });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'ส่งเข้า Storyboard Studio ไม่สำเร็จ');

                const charCount = Array.isArray(writerProj.characters) ? writerProj.characters.length : 0;
                const charNote = charCount > 0 ? ` + ตัวละคร ${charCount} ตัว` : '';
                showNotification(
                  `📚 ส่งนิยาย "${writerProj.title}" เข้า AI Novel Storyboard Studio แล้ว! (${data.parsedSummary?.total_chapters || 0} ตอน${charNote}) พร้อมสร้าง Character Bible & ภาพประกอบต่อได้เลย`,
                  'success'
                );
                setPreferredNovelSlug(data.slug || writerProj.slug);
                setStudioTab('novel_studio');
              } catch (err: any) {
                showNotification(err?.message || 'ส่งเข้า Storyboard ไม่สำเร็จ', 'warn');
              }
            }}
          />
        ) : studioTab === 'novel_studio' ? (
          <NovelDirectorStudio
            connection={connection}
            preferredSlug={preferredNovelSlug}
            onRefreshConnection={() =>
              checkConnections(
                connection.comfyUrl,
                connection.sidecarUrl,
                connection.llmUrl,
                connection.llmProviderMode,
                connection.llmApiKey || '',
                connection.llmModel || ''
              )
            }
            onNotify={showNotification}
            onSwitchLlmMode={handleSwitchLlmMode}
            onChangeLlmModel={handleChangeLlmModel}
            onSendShotToVideoQueue={(item) => handleAddToQueue(item.config, false)}
          />
        ) : (
          <>
            {/* Full-Width Guided 1-2-3 Step Wizard */}
            <PromptStudio
              onAddToQueue={handleAddToQueue}
              isConnected={connection.isConnected}
              isTelaConnected={connection.isTelaConnected}
              sidecarUrl={connection.sidecarUrl}
              isSidecarConnected={connection.isSidecarConnected}
              gpuName={connection.gpuStats?.name || ''}
              vramTotalMb={connection.gpuStats?.memory_total_mb || 0}
              availableTextEncoders={connection.availableTextEncoders}
              llmUrl={connection.llmUrl}
              llmProviderMode={connection.llmProviderMode}
              llmApiKey={connection.llmApiKey}
              llmModel={connection.llmModel}
              ollamaModels={connection.ollamaModels}
              isLlmConnected={connection.isLlmConnected}
              llmProfile={connection.llmProfile}
              llmVisionEnabled={connection.llmVisionEnabled}
              onSwitchLlmMode={handleSwitchLlmMode}
              onChangeLlmModel={handleChangeLlmModel}
              vaultCount={savedPrompts.length}
              onOpenStoryboard={() => {
                setEditingStoryboard(null);
                setIsStoryboardOpen(true);
              }}
              onOpenVault={() => setIsVaultOpen(true)}
              onSaveToVault={handleSavePromptToVault}
              incomingVaultPrompt={incomingVaultPrompt}
              incomingImageForVideo={incomingImageForVideo}
            />

            {/* Bottom Section: Studio Gallery (8 cols) + Batch Queue Manager (4 cols) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8">
                <VideoGallery
                  completedItems={completedVideos}
                  queueItems={queue}
                  sidecarUrl={connection.sidecarUrl}
                  comfyUrl={connection.comfyUrl}
                  isConnected={connection.isConnected}
                  onEnqueueUpscale4K={(cfg, autoRun) => handleAddToQueue(cfg, Boolean(autoRun))}
                  onClearQueueHistory={() => setQueue((prev) => prev.filter((item) => item.status !== 'completed'))}
                  onDeleteQueueItem={(id, filename) =>
                    setQueue((prev) =>
                      prev.filter(
                        (item) => item.id !== id && (!filename || item.outputFilename !== filename)
                      )
                    )
                  }
                  onDeleteQueueItems={(targets) => {
                    const idSet = new Set(targets.map((t) => t.id).filter(Boolean));
                    const fileSet = new Set(targets.map((t) => t.filename).filter(Boolean));
                    setQueue((prev) =>
                      prev.filter(
                        (item) =>
                          !idSet.has(item.id) &&
                          (!item.outputFilename || !fileSet.has(item.outputFilename))
                      )
                    );
                  }}
                  onSendImageToVideo={(imageUrl, filename, promptText) => {
                    setIncomingImageForVideo({
                      url: imageUrl,
                      filename,
                      promptText,
                      timestamp: Date.now(),
                    });
                    showNotification(
                      `ส่งภาพ 4K (${filename}) ขึ้นไปที่ขั้นที่ 2 (โหมดวิดีโอ Image-to-Video) เรียบร้อยแล้ว! กดสร้างวิดีโอต่อได้เลยครับ`,
                      'success'
                    );
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                />
              </div>

              <div id="batch-queue-section" className="lg:col-span-4 space-y-4">
                <BatchQueuePanel
                  queue={queue}
                  isProcessing={isProcessing}
                  autoShutdownOnFinish={autoShutdownOnFinish}
                  setAutoShutdownOnFinish={setAutoShutdownOnFinish}
                  onStartQueue={() => executeBatchQueue(queue)}
                  onClearQueue={() => {
                    const ids = queue.map((i) => i.id);
                    markQueueIdsDismissed(ids);
                    setQueue([]);
                    if (connection.isSidecarConnected) {
                      syncVaultToDrive(connection.sidecarUrl, savedPrompts, []).then((res) => {
                        if (res.success && res.updatedAt) setLastVaultSyncAt(res.updatedAt);
                      });
                    }
                  }}
                  onRemoveItem={(id) => {
                    markQueueIdsDismissed([id]);
                    setQueue((prev) => {
                      const next = prev.filter((i) => i.id !== id);
                      if (connection.isSidecarConnected) {
                        syncVaultToDrive(connection.sidecarUrl, savedPrompts, next).then((res) => {
                          if (res.success && res.updatedAt) setLastVaultSyncAt(res.updatedAt);
                        });
                      }
                      return next;
                    });
                  }}
                  onRetryItem={(id) =>
                    setQueue((prev) =>
                      prev.map((i) => (i.id === id ? { ...i, status: 'pending', error: undefined } : i))
                    )
                  }
                  onSyncVaultToDrive={handleSyncVaultToDrive}
                  onLoadVaultFromDrive={handleLoadVaultFromDrive}
                  onExportVault={() => exportVaultJsonFile(savedPrompts, queue)}
                  onImportVaultFile={handleImportVaultFile}
                  isSyncingVault={isSyncingVault}
                  isConnected={connection.isConnected}
                />
              </div>
            </div>
          </>
        )}
          </div>
        </main>
      </div>

      <footer className="border-t border-studio-850 py-4 pb-20 md:pb-4 text-center text-xs text-gray-500">
        MiniMax-H3 Turbo Studio • High-Performance Colab GPU SSD Pipeline • Zero-Drive Direct Local Save
      </footer>

      {/* Real-time Local & Colab Live View Console Drawer */}
      <ConsoleDrawer
        sidecarUrl={connection.sidecarUrl}
        isSidecarConnected={connection.isSidecarConnected}
        isRendering={isProcessing}
        gpuName={connection.gpuStats?.name}
        colabGpuStats={connection.gpuStats}
        colabTelaJob={connection.colabTelaJob}
        colabComfyQueueRunning={connection.colabComfyQueueRunning}
        comfyUrl={connection.comfyUrl}
        ollamaUrl={connection.llmProviderMode === 'ollama_local' ? connection.llmUrl : ''}
        localStatus={localLiveStatus}
        onLocalStatusUpdate={setLocalLiveStatus}
        onLocalPollingActiveChange={setIsDrawerPollingLocal}
      />

      {/* AI Storyboard & Manga Director Modal */}
      <StoryboardBuilderModal
        isOpen={isStoryboardOpen}
        onClose={() => setIsStoryboardOpen(false)}
        llmUrl={connection.llmUrl}
        llmProviderMode={connection.llmProviderMode}
        llmApiKey={connection.llmApiKey}
        llmModel={connection.llmModel}
        ollamaModels={connection.ollamaModels}
        isLlmConnected={connection.isLlmConnected}
        llmVisionEnabled={connection.llmVisionEnabled}
        onSwitchLlmMode={handleSwitchLlmMode}
        onChangeLlmModel={handleChangeLlmModel}
        initialEntry={editingStoryboard}
        onSaveToVault={handleSavePromptToVault}
        onEnqueueItems={handleAddManyToQueue}
      />

      {/* 3-Way Persistent Prompt Vault Drawer */}
      <PromptVaultDrawer
        isOpen={isVaultOpen}
        onClose={() => setIsVaultOpen(false)}
        prompts={savedPrompts}
        pendingQueueCount={queue.filter((q) => q.status === 'pending').length}
        lastSyncedAt={lastVaultSyncAt}
        isSyncing={isSyncingVault}
        onSyncToDrive={handleSyncVaultToDrive}
        onLoadFromDrive={handleLoadVaultFromDrive}
        onExportJson={() => exportVaultJsonFile(savedPrompts, queue)}
        onImportJsonFile={handleImportVaultFile}
        onLoadEntryToStudio={handleLoadEntryToStudio}
        onEnqueueEntry={handleEnqueueVaultEntry}
        onDeleteEntry={(id) => setSavedPrompts((prev) => prev.filter((p) => p.id !== id))}
      />
    </div>
  );
}
