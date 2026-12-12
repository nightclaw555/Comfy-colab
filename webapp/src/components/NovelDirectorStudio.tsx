'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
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
} from 'lucide-react';
import {
  ConnectionConfig,
  LlmProviderMode,
  MangaSubStyle,
  NovelAspectRatio,
  NovelBible,
  NovelCharacter,
  NovelDirectorPersona,
  NovelImageEngine,
  NovelLocation,
  NovelProject,
  NovelShot,
  NovelVisualStyle,
  PromptConfig,
  PromptIntensity,
  QueueItem,
} from '../types';
import { OPENROUTER_PRESET_MODELS } from '../lib/promptPlus';
import { triggerStudioAlert } from '../lib/studioAlerts';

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
  const [phase, setPhase] = useState<0 | 1 | 2>(0);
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
  const [isUploading, setIsUploading] = useState(false);
  const [forceAnalyze, setForceAnalyze] = useState(false);

  // Phase 1 Bible editing state
  const [draftBible, setDraftBible] = useState<NovelBible | null>(null);
  const [savingBible, setSavingBible] = useState(false);
  const [includeLocationsOnGen, setIncludeLocationsOnGen] = useState(false);
  const [showLocationsSection, setShowLocationsSection] = useState(true);

  // Phase 2 Storyboard state
  const [sbChapterFilter, setSbChapterFilter] = useState<number | 'all'>('all');
  const [shotsPerChapter, setShotsPerChapter] = useState<number>(6);
  const [forceStoryboard, setForceStoryboard] = useState(false);
  const [maxPanelsInput, setMaxPanelsInput] = useState('');
  const [useLocationRef, setUseLocationRef] = useState(true);
  const [autoDisconnect, setAutoDisconnect] = useState(false);
  const [forcePanels, setForcePanels] = useState(false);
  const [expandedShotIds, setExpandedShotIds] = useState<Record<number, boolean>>({});
  const [shotDrafts, setShotDrafts] = useState<Record<number, NovelShot>>({});
  const [savingShotId, setSavingShotId] = useState<number | null>(null);
  const [repromptOpenShotId, setRepromptOpenShotId] = useState<number | null>(null);
  const [repromptNotes, setRepromptNotes] = useState<Record<number, string>>({});
  const [repromptingShotId, setRepromptingShotId] = useState<number | null>(null);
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

  useEffect(() => {
    loadProjects();
    loadPersonas();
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

  useEffect(() => {
    if (currentProject?.bible) {
      setDraftBible(JSON.parse(JSON.stringify(currentProject.bible)));
    } else {
      setDraftBible(null);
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
      comfyUrl: connection.comfyUrl,
      sidecarUrl: connection.sidecarUrl,
      visualStyle: currentProject.project.visual_style,
      mangaSubStyle: currentProject.project.manga_sub_style,
      intensity: currentProject.project.intensity,
      aspectRatio: currentProject.project.aspect_ratio,
      imageEngine: currentProject.project.image_engine,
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
      ? window.prompt('ตั้งชื่อ Preset คาแร็กเตอร์ Qwen4 ใหม่ (เช่น นิยายจีนกำลังภายใน / สืบสวนเข้มข้น):', `${personaDraft.name} (Copy)`)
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
          characters: draftBible.characters,
          locations: draftBible.locations,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Save Bible failed');
      }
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
            characters: draftBible.characters,
            locations: draftBible.locations,
          }),
        });
      } catch {
        // non-fatal; proceed with gen-refs
      }
    }
    await startNovelJob('gen-refs', extra);
  };

  const handleUploadEntityRef = async (
    kind: 'character' | 'location',
    entityId: string,
    file: File,
    wardrobeId?: string
  ) => {
    if (!currentProject) return;
    try {
      const fd = new FormData();
      fd.append('project', currentProject.slug);
      fd.append('kind', kind);
      fd.append('entityId', entityId);
      if (wardrobeId) fd.append('wardrobeId', wardrobeId);
      fd.append('file', file);
      const res = await fetch('/api/novel/bible', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload ref failed');
      await loadProjects();
      onNotify(
        wardrobeId
          ? `อัปโหลดรูปชุด ${wardrobeId} สำหรับ ${entityId} แล้ว`
          : `อัปโหลดรูป Ref สำหรับ ${entityId} แล้ว`,
        'success'
      );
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
      portrait_prompt_en: 'portrait facing camera, clean neutral studio background',
      default_outfit_en: 'casual modern attire',
      wardrobe_variants: [
        {
          id: 'outfit_default',
          label_th: 'ชุดหลัก',
          occasion_th: 'ฉากทั่วไป',
          outfit_en: 'casual modern attire',
          ref_image_rel: `bible/refs/${newId}__outfit_default.png`,
        },
      ],
      ref_image_rel: `bible/refs/${newId}.png`,
    };
    setDraftBible({ ...draftBible, characters: [...draftBible.characters, newChar] });
  };

  const handleSaveShot = async (shot: NovelShot, silent = false): Promise<boolean> => {
    if (!currentProject) return false;
    setSavingShotId(shot.shot_id);
    try {
      const res = await fetch('/api/novel/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          shotId: shot.shot_id,
          updates: {
            title: shot.title,
            thai_story_beat: shot.thai_story_beat,
            character_ids: shot.character_ids,
            wardrobe_map: shot.wardrobe_map,
            location_id: shot.location_id,
            shot_type: shot.shot_type,
            camera_angle: shot.camera_angle,
            camera_movement: shot.camera_movement,
            mood: shot.mood,
            scene_reality: shot.scene_reality,
            continuity_mode: shot.continuity_mode,
            estimated_duration_sec: shot.estimated_duration_sec,
            lighting_lock_en: shot.lighting_lock_en,
            keyframe_prompt_en: shot.keyframe_prompt_en,
            negative_prompt_en: shot.negative_prompt_en,
            motion_prompt_en: shot.motion_prompt_en,
            audio_prompt_en: shot.audio_prompt_en,
            dialogue_or_narration_th: shot.dialogue_or_narration_th,
          },
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Save shot failed');
      }
      await loadProjects(true);
      if (!silent) {
        onNotify(`บันทึก Shot #${shot.shot_id} แล้ว`, 'success');
      }
      return true;
    } catch (e: any) {
      onNotify(e.message, 'warn');
      return false;
    } finally {
      setSavingShotId(null);
    }
  };

  const handleRePromptShot = async (shot: NovelShot, alsoRenderImage = false) => {
    if (!currentProject) return;
    if (repromptingShotId !== null) return;
    setRepromptingShotId(shot.shot_id);
    try {
      const instruction = (repromptNotes[shot.shot_id] || '').trim();
      const res = await fetch('/api/novel/reprompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.slug,
          shotId: shot.shot_id,
          instruction,
          shotDraft: shot,
          llmUrl: connection.llmUrl,
          llmModel: connection.llmModel,
          llmApiKey: connection.llmApiKey,
          directorPersonaId: activePersonaId,
          llmTemperature: activePersona?.temperature,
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
      setExpandedShotIds((prev) => ({ ...prev, [shot.shot_id]: true }));
      setRepromptOpenShotId(null);
      await loadProjects(true);
      onNotify(
        `✨ Re-Prompt Shot #${shot.shot_id} สำเร็จ: ${data.summary_th || 'อัปเดต Prompt แล้ว'}`,
        'success'
      );
      if (alsoRenderImage) {
        await startNovelJob('gen-panels', {
          shotId: shot.shot_id,
          useLocationRef,
          force: true,
        });
      }
    } catch (e: any) {
      onNotify(`Re-Prompt ล้มเหลว: ${e?.message || e}`, 'warn');
    } finally {
      setRepromptingShotId(null);
    }
  };

  const handleSendToVideoQueue = async (shot: NovelShot) => {
    if (!currentProject) return;
    const panelFname = `shot_${String(shot.shot_id).padStart(3, '0')}.png`;
    const meta = currentProject.files.panels[panelFname];
    if (!meta) {
      onNotify('กรุณาเจนภาพ Storyboard ช็อตนี้ให้เสร็จก่อนส่งเข้าคิววิดีโอครับ', 'warn');
      return;
    }

    try {
      const url = mediaUrl(shot.panel_image_rel || `storyboard/panels/${panelFname}`, meta.mtimeMs);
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
      const dims =
        aspect === '9:16'
          ? { w: 576, h: 1024 }
          : aspect === '1:1'
          ? { w: 768, h: 768 }
          : { w: 1024, h: 576 };

      const dur = shot.estimated_duration_sec || 5;
      const frames = dur <= 3 ? 73 : dur >= 10 ? 243 : 124;

      const config: PromptConfig = {
        taskMode: currentProject.project.intensity === 'explicit' ? 'nsfw_motion' : 'music_video',
        mode: 'i2v',
        positivePrompt: `${shot.motion_prompt_en || shot.keyframe_prompt_en}. Lighting: ${shot.lighting_lock_en}`,
        audioPrompt: shot.audio_prompt_en || 'subtle cinematic ambient sound',
        negativePrompt: shot.negative_prompt_en || 'blurry, jitter, distorted face',
        aspectRatio: aspect,
        width: dims.w,
        height: dims.h,
        frames,
        steps: 8,
        cfg: 2.0,
        seed: Math.floor(Math.random() * 9007199254740991),
        randomizeSeed: true,
        turboLoraStrength: currentProject.project.intensity === 'explicit' ? 0.9 : 1.0,
        uncensoredLoraStrength: currentProject.project.intensity === 'explicit' ? 0.5 : 0,
        inputImageBase64: base64,
        inputImageFilename: `${currentProject.slug}_${panelFname}`,
        originalThaiPrompt: `[${shot.shot_code}] ${shot.thai_story_beat}`,
      };

      const item: QueueItem = {
        id: `novel_vid_${Date.now()}_${shot.shot_id}`,
        createdAt: Date.now(),
        config,
        status: 'pending',
      };
      onSendShotToVideoQueue(item);
      onNotify(`ส่ง Shot #${shot.shot_id} เข้าคิว MiniMax-H3 I2V ใน Studio หลักแล้ว!`, 'success');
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
            Phase 0 หั่นนิยาย (0 เครดิต) → Phase 1 Qwen4 สร้าง Bible &amp; Storyboard → Phase 2 เจนภาพล็อกหน้าตัวละครหลายมุม (พร้อมส่งต่อวิดีโอยาว)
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
            onClick={() => setShowUploadModal((v) => !v)}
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
            🧠 Qwen4 / LLM: {connection.isLlmConnected ? 'Online' : 'Offline (เช็ก Settings)'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-lg border font-medium ${
              connection.isConnected
                ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                : 'bg-studio-900 border-studio-700 text-gray-400'
            }`}
          >
            🎨 ComfyUI GPU: {connection.isConnected ? connection.gpuStats?.name || 'Online' : 'Offline / ใช้ Local FLUX'}
          </span>
          <button
            type="button"
            onClick={onRefreshConnection}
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
              🖥️ Qwen4 Colab/Local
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
                    if (f && !uploadTitle) {
                      setUploadTitle(f.name.replace(/\.[^.]+$/, ''));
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
                    <option value="local_flux">💻 Local FLUX Hub (PC ฟรี)</option>
                  </select>
                </div>
              </div>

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
                <option value="local_flux">💻 Local FLUX</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-gray-400 mb-1">สัดส่วนภาพ</label>
              <select
                value={currentProject.project.aspect_ratio}
                onChange={(e) => handlePatchProject({ aspect_ratio: e.target.value as NovelAspectRatio })}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="16:9">16:9 (1536×864)</option>
                <option value="9:16">9:16 (864×1536)</option>
                <option value="1:1">1:1 (1280×1280)</option>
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
                  <span>คาแร็กเตอร์ Qwen4:</span>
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
                    คำสั่งคาแร็กเตอร์และกฎเหล็กของ Qwen4 (System Persona Prompt — ส่งให้ Qwen4 ทุกครั้งที่วิเคราะห์นิยาย &amp; แตก Storyboard)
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

          {/* 3-Phase Stepper Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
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
                  : 'รอ Qwen4 วิเคราะห์',
                done: Boolean(draftBible && characters.length > 0),
              },
              {
                id: 2 as const,
                title: 'Phase 2: Storyboard Images (Video-Ready)',
                sub: shots.length > 0 ? `เจนภาพแล้ว ${completedPanelCount}/${shots.length} ช็อต` : 'รอแตก Storyboard',
                done: completedPanelCount > 0,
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
                    {currentProject.parsedSummary?.total_chunks || 0} Chunks (แบ่งพอดี Context Qwen4)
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
                    <span>🧠 ให้ Qwen4 วิเคราะห์นิยาย &amp; สร้าง Character Bible</span>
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
                  <p className="text-xs text-gray-400">กดปุ่มด้านล่างเพื่อให้ Qwen4 อ่านนิยายและสร้าง Character &amp; Location Bible</p>
                  <button
                    type="button"
                    onClick={() => startNovelJob('analyze')}
                    disabled={activeJob?.status === 'running'}
                    className="px-4 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold inline-flex items-center space-x-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>เริ่มให้ Qwen4 วิเคราะห์นิยาย</span>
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
                            saveBibleAndGenRefs({ includeLocations: includeLocationsOnGen })
                          }
                          disabled={activeJob?.status === 'running'}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center space-x-1.5"
                          title="เจนหน้า Master และรูปตัวแบบครบทุกชุดของทุกตัวละคร"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>เจนรูปตัวละคร + ทุกชุด</span>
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

                      const updateChar = (patch: Partial<NovelCharacter>) => {
                        const next = [...characters];
                        next[idx] = { ...char, ...patch };
                        setDraftBible({ ...draftBible, characters: next });
                      };

                      return (
                        <div
                          key={char.id}
                          className="bg-studio-950 border border-studio-800 rounded-xl p-4 space-y-3"
                        >
                          <div className="flex gap-3.5">
                            <div className="w-28 h-36 rounded-xl bg-studio-900 border border-studio-700 overflow-hidden shrink-0 flex items-center justify-center relative group">
                              {refImgSrc ? (
                                <>
                                  <img
                                    src={refImgSrc}
                                    alt={char.name}
                                    className="w-full h-full object-cover cursor-pointer"
                                    onClick={() => setLightboxUrl({ url: refImgSrc, title: char.name })}
                                  />
                                </>
                              ) : (
                                <span className="text-[11px] text-gray-500 text-center px-2">ยังไม่มีรูป Ref</span>
                              )}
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
                                <button
                                  type="button"
                                  onClick={() =>
                                    saveBibleAndGenRefs({ charId: char.id, force: true })
                                  }
                                  disabled={activeJob?.status === 'running'}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center space-x-1"
                                  title="เจนหน้า Master และรูปตัวแบบครบทุกชุดของตัวละครนี้"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>{refImgSrc ? 'เจนหน้า+ทุกชุด' : 'เจนรูปตัวละคร'}</span>
                                </button>

                                {refImgSrc && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      saveBibleAndGenRefs({ charId: char.id, wardrobeId: '__master__', force: true })
                                    }
                                    disabled={activeJob?.status === 'running'}
                                    className="px-2 py-1 rounded-lg bg-studio-800 hover:bg-studio-700 text-indigo-200 text-[11px] font-semibold"
                                    title="เจนเฉพาะรูปหน้า Master (ไม่ทับรูปชุดที่มีอยู่)"
                                  >
                                    เจนเฉพาะหน้า
                                  </button>
                                )}

                                <label className="px-2.5 py-1 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-[11px] font-semibold cursor-pointer flex items-center space-x-1">
                                  <Upload className="w-3 h-3" />
                                  <span>อัปโหลดรูป</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) handleUploadEntityRef('character', char.id, f);
                                    }}
                                  />
                                </label>

                                {refImgSrc && (
                                  <button
                                    type="button"
                                    onClick={() => startNovelJob('vision-sync', { charId: char.id })}
                                    disabled={activeJob?.status === 'running'}
                                    className="px-2.5 py-1 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center space-x-1"
                                    title="ให้ Qwen4 Vision สแกนรูปนี้เพื่ออัปเดต Visual Anchor ให้ตรงเป๊ะ"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>Vision ล็อกหน้า</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2 text-[11px]">
                            <div>
                              <label className="block text-[10px] text-amber-300 mb-0.5">
                                🧬 Visual Anchor (EN — ใช้ล็อกหน้า/ทรงผมทุกช็อต)
                              </label>
                              <textarea
                                rows={2}
                                value={char.visual_anchor_en}
                                onChange={(e) => updateChar({ visual_anchor_en: e.target.value })}
                                className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-gray-100"
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-0.5">Portrait Prompt (EN)</label>
                                <textarea
                                  rows={2}
                                  value={char.portrait_prompt_en}
                                  onChange={(e) => updateChar({ portrait_prompt_en: e.target.value })}
                                  className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-gray-200"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-0.5">Default Outfit (EN)</label>
                                <textarea
                                  rows={2}
                                  value={char.default_outfit_en}
                                  onChange={(e) => updateChar({ default_outfit_en: e.target.value })}
                                  className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-gray-200"
                                />
                              </div>
                            </div>

                            {/* Per-Wardrobe Reference Portraits */}
                            <div className="pt-2 border-t border-studio-800/80 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-semibold text-fuchsia-300">
                                  👗 รูปตัวแบบแยกตามชุดในฉาก ({(char.wardrobe_variants || []).length} ชุด — ล็อกชุดไม่ให้ AI หลุด)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = [...(char.wardrobe_variants || [])];
                                    const n = list.length + 1;
                                    const newWid = `outfit_${n}_${Date.now().toString(36).slice(-3)}`;
                                    list.push({
                                      id: newWid,
                                      label_th: `ชุดที่ ${n}`,
                                      occasion_th: 'ระบุสถานที่/โอกาส',
                                      outfit_en: '',
                                      ref_image_rel: `bible/refs/${char.id}__${newWid}.png`,
                                    });
                                    updateChar({ wardrobe_variants: list });
                                  }}
                                  className="px-2 py-0.5 rounded bg-studio-800 hover:bg-studio-700 text-[10px] text-fuchsia-200 flex items-center space-x-1"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>เพิ่มชุด</span>
                                </button>
                              </div>

                              <div className="space-y-2">
                                {(char.wardrobe_variants || []).map((w, wIdx) => {
                                  const wFname = `${char.id}__${w.id}.png`;
                                  const wMeta = currentProject.files.refs[wFname];
                                  const wImgSrc = wMeta
                                    ? mediaUrl(w.ref_image_rel || `bible/refs/${wFname}`, wMeta.mtimeMs)
                                    : '';

                                  const updateWardrobe = (patch: Partial<typeof w>) => {
                                    const nextW = [...(char.wardrobe_variants || [])];
                                    nextW[wIdx] = { ...w, ...patch };
                                    updateChar({ wardrobe_variants: nextW });
                                  };

                                  return (
                                    <div
                                      key={w.id || wIdx}
                                      className="flex gap-2.5 bg-studio-900/70 border border-studio-800 rounded-lg p-2"
                                    >
                                      <div className="w-16 h-20 rounded-lg bg-studio-950 border border-studio-700 overflow-hidden shrink-0 flex items-center justify-center">
                                        {wImgSrc ? (
                                          <img
                                            src={wImgSrc}
                                            alt={`${char.name} - ${w.label_th}`}
                                            className="w-full h-full object-cover cursor-pointer"
                                            onClick={() =>
                                              setLightboxUrl({
                                                url: wImgSrc,
                                                title: `${char.name} — ${w.label_th}`,
                                              })
                                            }
                                          />
                                        ) : (
                                          <span className="text-[9px] text-gray-500 text-center px-1">ยังไม่เจน</span>
                                        )}
                                      </div>

                                      <div className="flex-1 min-w-0 space-y-1.5">
                                        <div className="flex items-center gap-1.5">
                                          <input
                                            type="text"
                                            value={w.label_th}
                                            onChange={(e) => updateWardrobe({ label_th: e.target.value })}
                                            placeholder="ชื่อชุด (เช่น ชุดดินเนอร์)"
                                            className="bg-studio-950 border border-studio-700 rounded px-1.5 py-0.5 text-[11px] font-semibold text-white w-32"
                                          />
                                          <input
                                            type="text"
                                            value={w.occasion_th || ''}
                                            onChange={(e) => updateWardrobe({ occasion_th: e.target.value })}
                                            placeholder="สถานที่/เหตุการณ์ที่ใส่"
                                            className="bg-studio-950 border border-studio-700 rounded px-1.5 py-0.5 text-[10px] text-amber-200 flex-1 min-w-0"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const nextW = (char.wardrobe_variants || []).filter((_, i) => i !== wIdx);
                                              updateChar({ wardrobe_variants: nextW });
                                            }}
                                            className="p-0.5 text-gray-500 hover:text-rose-400"
                                            title="ลบชุดนี้"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>

                                        <input
                                          type="text"
                                          value={w.outfit_en}
                                          onChange={(e) => updateWardrobe({ outfit_en: e.target.value })}
                                          placeholder="English outfit prompt (top, bottom, colors, fabric)..."
                                          className="w-full bg-studio-950 border border-studio-800 rounded px-1.5 py-1 text-[10px] text-gray-200"
                                        />

                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              saveBibleAndGenRefs({
                                                charId: char.id,
                                                wardrobeId: w.id,
                                                force: true,
                                              })
                                            }
                                            disabled={activeJob?.status === 'running' || !w.outfit_en.trim()}
                                            className="px-2 py-0.5 rounded bg-fuchsia-600/80 hover:bg-fuchsia-500 disabled:opacity-40 text-white text-[10px] font-semibold flex items-center space-x-1"
                                          >
                                            <Sparkles className="w-2.5 h-2.5" />
                                            <span>{wImgSrc ? 'เจนชุดใหม่' : 'เจนชุดนี้'}</span>
                                          </button>

                                          <label className="px-2 py-0.5 rounded bg-studio-800 hover:bg-studio-700 text-gray-200 text-[10px] cursor-pointer flex items-center space-x-1">
                                            <Upload className="w-2.5 h-2.5" />
                                            <span>อัปโหลด</span>
                                            <input
                                              type="file"
                                              accept="image/*"
                                              className="hidden"
                                              onChange={(e) => {
                                                const f = e.target.files?.[0];
                                                if (f) handleUploadEntityRef('character', char.id, f, w.id);
                                              }}
                                            />
                                          </label>

                                          <span className="text-[9px] text-gray-500 ml-auto font-mono">
                                            id: {w.id}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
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
                              <textarea
                                rows={2}
                                value={loc.visual_prompt_en}
                                onChange={(e) => updateLoc({ visual_prompt_en: e.target.value })}
                                className="w-full bg-studio-950 border border-studio-800 rounded-lg p-2 text-[11px] text-gray-200"
                                placeholder="Environment visual prompt (EN)"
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
                  <div className="text-xs font-bold text-fuchsia-300 flex items-center space-x-1.5">
                    <Sparkles className="w-4 h-4" />
                    <span>1. ให้ Qwen4 แตกนิยายเป็น Storyboard</span>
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
                    <label className="flex items-center space-x-1 text-[11px] text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useLocationRef}
                        onChange={(e) => setUseLocationRef(e.target.checked)}
                        className="accent-indigo-500"
                      />
                      <span>แนบ Location Ref #3</span>
                    </label>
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
                      title="ให้ Qwen4 Vision สแกนตรวจหาหัว/แขนขาเกิน, โครงสร้างรถ/มือถือผิดฟิสิกส์ หรือไม่ตรงเนื้อเรื่อง"
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-semibold flex items-center space-x-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>ตรวจภาพ QA</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        startNovelJob('gen-panels', {
                          chapter: sbChapterFilter === 'all' ? '' : sbChapterFilter,
                          maxPanels: maxPanelsInput ? Number(maxPanelsInput) : undefined,
                          useLocationRef,
                          force: forcePanels,
                          autoDisconnect,
                        })
                      }
                      disabled={activeJob?.status === 'running' || shots.length === 0}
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
                  ยังไม่มีช็อต Storyboard ในบทนี้ กดปุ่ม <strong className="text-fuchsia-300">&quot;แตก Storyboard&quot;</strong> ด้านบนเพื่อให้ Qwen4 สร้างเลยครับ
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredShots.map((origShot) => {
                    const shot = shotDrafts[origShot.shot_id] || origShot;
                    const fname = `shot_${String(shot.shot_id).padStart(3, '0')}.png`;
                    const pMeta = currentProject.files.panels[fname];
                    const imgSrc = pMeta
                      ? mediaUrl(shot.panel_image_rel || `storyboard/panels/${fname}`, pMeta.mtimeMs)
                      : '';
                    const isExpanded = Boolean(expandedShotIds[shot.shot_id]);

                    const updateDraft = (patch: Partial<NovelShot>) => {
                      setShotDrafts((prev) => ({
                        ...prev,
                        [shot.shot_id]: { ...shot, ...patch },
                      }));
                    };

                    const MAX_SHOT_CHARACTERS = 8;
                    const MAX_CHARACTER_REFS = 6;

                    const toggleCharacter = (cid: string) => {
                      const currentIds = shot.character_ids || [];
                      if (currentIds.includes(cid)) {
                        updateDraft({ character_ids: currentIds.filter((x) => x !== cid) });
                      } else if (currentIds.length < MAX_SHOT_CHARACTERS) {
                        updateDraft({ character_ids: [...currentIds, cid] });
                      } else {
                        updateDraft({ character_ids: [...currentIds.slice(1), cid] });
                      }
                    };

                    // Precompute which active characters get image Ref slots (Ref1..Ref6) vs Text-only (extra/no-ref/>6)
                    const refSlotByCharId: Record<string, number> = {};
                    let assignedRefCount = 0;
                    for (const cid of (shot.character_ids || []).slice(0, MAX_SHOT_CHARACTERS)) {
                      const cObj = characters.find((x) => x.id === cid);
                      if (!cObj || cObj.skip_ref || assignedRefCount >= MAX_CHARACTER_REFS) continue;
                      const selWid = (shot.wardrobe_map || {})[cid] || '';
                      const isNudeW = /nude|naked|undressed/i.test(selWid);
                      const wFn = !isNudeW && selWid ? `${cid}__${selWid}.png` : '';
                      const hasAnyRef = Boolean(
                        (wFn && currentProject.files.refs[wFn]) || currentProject.files.refs[`${cid}.png`]
                      );
                      if (hasAnyRef) {
                        assignedRefCount += 1;
                        refSlotByCharId[cid] = assignedRefCount;
                      }
                    }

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
                              <select
                                value={shot.scene_reality || 'real'}
                                onChange={(e) =>
                                  updateDraft({
                                    scene_reality: e.target.value as 'real' | 'imagination' | 'flashback' | 'dream',
                                  })
                                }
                                title="แยกภาพเหตุการณ์จริง vs ฉากจินตนาการ/ความฝัน/ย้อนอดีต"
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold focus:outline-none cursor-pointer ${
                                  shot.scene_reality === 'imagination'
                                    ? 'bg-violet-600/30 border-violet-400 text-violet-200'
                                    : shot.scene_reality === 'dream'
                                    ? 'bg-sky-600/30 border-sky-400 text-sky-200'
                                    : shot.scene_reality === 'flashback'
                                    ? 'bg-amber-600/30 border-amber-400 text-amber-200'
                                    : 'bg-studio-900 border-studio-700 text-gray-300'
                                }`}
                              >
                                <option value="real" className="bg-studio-950 text-gray-200">
                                  🎬 เหตุการณ์จริง
                                </option>
                                <option value="imagination" className="bg-studio-950 text-violet-200">
                                  💭 จินตนาการ (ฟุ้ง/เบลอ)
                                </option>
                                <option value="dream" className="bg-studio-950 text-sky-200">
                                  🌙 ความฝัน (หมอกฟุ้ง)
                                </option>
                                <option value="flashback" className="bg-studio-950 text-amber-200">
                                  🎞️ ย้อนอดีต (ฟิล์มเก่า)
                                </option>
                              </select>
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

                        {/* Character Lock Pills */}
                        {characters.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] text-gray-400">
                                ตัวละครในฉาก (สูงสุด 8 • ล็อกภาพ Ref สูงสุด 6):
                              </span>
                              {characters.map((c) => {
                                const idxInShot = (shot.character_ids || []).indexOf(c.id);
                                const active = idxInShot >= 0;
                                const refSlot = refSlotByCharId[c.id];
                                const isTextOnly = active && !refSlot;
                                const selectedWid = (shot.wardrobe_map || {})[c.id] || '';
                                const isNudeW = /nude|naked|undressed/i.test(selectedWid);
                                const wFname = !isNudeW && selectedWid ? `${c.id}__${selectedWid}.png` : '';
                                const wMeta = wFname ? currentProject.files.refs[wFname] : undefined;
                                const refMeta = wMeta || currentProject.files.refs[`${c.id}.png`];
                                const thumbRel = wMeta
                                  ? `bible/refs/${wFname}`
                                  : c.ref_image_rel || `bible/refs/${c.id}.png`;
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => toggleCharacter(c.id)}
                                    title={
                                      isTextOnly
                                        ? c.skip_ref
                                          ? 'ตัวประกอบ (Text-only): บรรยายด้วยข้อความใน Prompt โดยไม่ใช้สล็อตภาพ Ref'
                                          : 'Text-only: ยังไม่มีภาพ Ref หรือเกิน 6 ภาพ Ref แรก (จะบรรยายด้วยข้อความใน Prompt แทน)'
                                        : refSlot
                                        ? `ส่งภาพ Ref เป็น <image${refSlot}> / <Picture ${refSlot}>`
                                        : 'คลิกเพื่อเพิ่มตัวละครเข้าฉากนี้'
                                    }
                                    className={`px-2 py-0.5 rounded-full text-[10px] border flex items-center space-x-1 transition ${
                                      refSlot
                                        ? 'bg-fuchsia-600/30 border-fuchsia-400 text-white font-semibold'
                                        : isTextOnly
                                        ? 'bg-cyan-600/25 border-cyan-400/70 text-cyan-100 font-semibold'
                                        : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-gray-200'
                                    }`}
                                  >
                                    {refMeta && !c.skip_ref && (
                                      <img
                                        src={mediaUrl(thumbRel, refMeta.mtimeMs)}
                                        alt=""
                                        className="w-3.5 h-3.5 rounded-full object-cover"
                                      />
                                    )}
                                    <span>
                                      {refSlot ? `Ref${refSlot}: ` : isTextOnly ? 'Text: ' : ''}
                                      {c.name}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {/* Per-shot Wardrobe Ref Selector for active characters */}
                            {(shot.character_ids || []).length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] text-fuchsia-300/90">👗 ชุดในช็อตนี้:</span>
                                {(shot.character_ids || []).slice(0, MAX_SHOT_CHARACTERS).map((cid) => {
                                  const cObj = characters.find((x) => x.id === cid);
                                  if (!cObj) return null;
                                  const variants = cObj.wardrobe_variants || [];
                                  const currentWid =
                                    (shot.wardrobe_map || {})[cid] || variants[0]?.id || 'outfit_default';
                                  return (
                                    <div
                                      key={cid}
                                      className="flex items-center space-x-1 bg-studio-900 border border-studio-700 rounded-lg px-1.5 py-0.5"
                                    >
                                      <span className="text-[10px] text-gray-300 font-medium">{cObj.name}:</span>
                                      <select
                                        value={currentWid}
                                        onChange={(e) =>
                                          updateDraft({
                                            wardrobe_map: {
                                              ...(shot.wardrobe_map || {}),
                                              [cid]: e.target.value,
                                            },
                                          })
                                        }
                                        className="bg-transparent text-[10px] text-fuchsia-200 focus:outline-none max-w-[160px]"
                                      >
                                        {variants.map((w) => {
                                          const hasRef = Boolean(
                                            currentProject.files.refs[`${cid}__${w.id}.png`]
                                          );
                                          return (
                                            <option
                                              key={w.id}
                                              value={w.id}
                                              className="bg-studio-950 text-white"
                                            >
                                              {hasRef ? '✅ ' : '⏳ '}
                                              {w.label_th || w.id}
                                            </option>
                                          );
                                        })}
                                        {currentProject.project.intensity !== 'sfw' && (
                                          <option value="nude" className="bg-studio-950 text-rose-300">
                                            🔥 เปลือย/ถอดชุด (ใช้หน้า Master)
                                          </option>
                                        )}
                                      </select>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Expandable Prompt & Phase 3 Video Editor */}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedShotIds((prev) => ({ ...prev, [shot.shot_id]: !isExpanded }))
                          }
                          className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center space-x-1 w-fit"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{isExpanded ? 'ซ่อน Prompt & ข้อมูลวิดีโอ' : 'แก้ไข Prompt & ข้อมูลวิดีโอ Phase 3'}</span>
                        </button>

                        {isExpanded && (
                          <div className="space-y-2 text-[11px] border-t border-studio-800 pt-2">
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-0.5">Keyframe Image Prompt (EN)</label>
                              <textarea
                                rows={3}
                                value={shot.keyframe_prompt_en}
                                onChange={(e) => updateDraft({ keyframe_prompt_en: e.target.value })}
                                className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-gray-100"
                              />
                            </div>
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
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-0.5">Motion Prompt (Phase 3 I2V)</label>
                              <textarea
                                rows={2}
                                value={shot.motion_prompt_en}
                                onChange={(e) => updateDraft({ motion_prompt_en: e.target.value })}
                                className="w-full bg-studio-900 border border-studio-800 rounded-lg p-2 text-gray-200"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-0.5">Audio / Foley Prompt (Phase 3)</label>
                              <input
                                type="text"
                                value={shot.audio_prompt_en}
                                onChange={(e) => updateDraft({ audio_prompt_en: e.target.value })}
                                className="w-full bg-studio-900 border border-studio-800 rounded-lg px-2 py-1 text-gray-200"
                              />
                            </div>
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

                        {/* Inline AI Re-Prompt Fix Panel */}
                        {repromptOpenShotId === shot.shot_id && (
                          <div className="bg-fuchsia-950/30 border border-fuchsia-500/40 rounded-xl p-2.5 space-y-2 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-fuchsia-200 flex items-center space-x-1">
                                <Wand2 className="w-3.5 h-3.5 text-fuchsia-400" />
                                <span>AI Re-Prompt Shot #{shot.shot_id} (เขียน Prompt แก้ใหม่)</span>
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
                            <textarea
                              rows={2}
                              value={repromptNotes[shot.shot_id] || ''}
                              onChange={(e) =>
                                setRepromptNotes((prev) => ({
                                  ...prev,
                                  [shot.shot_id]: e.target.value,
                                }))
                              }
                              placeholder="ระบุจุดที่อยากให้ AI แก้ เช่น ผู้ชายต้องใส่กางเกงว่ายน้ำไม่ใช่บิกินี่, แยกตำแหน่งยืนให้ชัดเจน, ปรับมุมกล้อง... (ปล่อยว่างเพื่อให้ AI ตรวจแก้และขยายรายละเอียดอัตโนมัติ)"
                              className="w-full bg-studio-950 border border-fuchsia-500/30 rounded-lg p-2 text-gray-100 placeholder:text-gray-500 focus:outline-none focus:border-fuchsia-400"
                            />
                            <div className="flex flex-wrap gap-1">
                              {[
                                {
                                  label: '👕 แยกชุดชาย/หญิงให้ชัด',
                                  text: 'แยกชุดของตัวละครชายและหญิงให้ชัดเจนตาม wardrobe_map ผู้ชายต้องใส่ชุดผู้ชายเท่านั้น ห้ามเอาชุดผู้หญิงหรือบิกินี่ไปปนกับผู้ชาย',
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
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleRePromptShot(shot, false)}
                                disabled={repromptingShotId === shot.shot_id}
                                className="px-2.5 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center space-x-1"
                              >
                                {repromptingShotId === shot.shot_id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>
                                  {repromptingShotId === shot.shot_id ? 'กำลังเขียน Prompt...' : 'เขียน Prompt ใหม่'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRePromptShot(shot, true)}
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
                        )}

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

                          <button
                            type="button"
                            onClick={async () => {
                              const saved = await handleSaveShot(shot, true);
                              if (!saved) return;
                              await startNovelJob('gen-panels', {
                                shotId: shot.shot_id,
                                useLocationRef,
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
                            <button
                              type="button"
                              onClick={() => handleSendToVideoQueue(shot)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center space-x-1 ml-auto"
                              title="ส่งภาพนี้เข้าคิว MiniMax-H3 I2V ใน Studio หลัก"
                            >
                              <Film className="w-3 h-3" />
                              <span>ส่งทำวิดีโอ I2V</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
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
    </div>
  );
};
