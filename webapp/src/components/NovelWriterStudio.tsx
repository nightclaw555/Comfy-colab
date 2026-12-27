'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Feather,
  BookOpen,
  Users,
  Map as MapIcon,
  Sparkles,
  Plus,
  Save,
  Trash2,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Square,
  Edit3,
  Eye,
  Wand2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  History,
  Copy,
  Gauge,
  Unlock,
  ArrowRight,
  Send,
  Brain,
  Sliders,
  ShieldCheck,
} from 'lucide-react';
import {
  ConnectionConfig,
  LlmProviderMode,
  NovelWriterChapter,
  NovelWriterCharacter,
  NovelWriterCharacterRole,
  NovelWriterPov,
  NovelWriterProject,
  NovelWriterReasoningEffort,
  NovelWriterStylePreset,
  PromptIntensity,
} from '../types';
import { WritingStylePanel } from './WritingStylePanel';
import { StoryArchitecturePanel } from './StoryArchitecturePanel';
import { DEFAULT_OLLAMA_MODEL, OPENROUTER_PRESET_MODELS, formatColabModelLabel, formatOllamaModelLabel } from '../lib/promptPlus';
import {
  WRITER_GENRE_PRESETS,
  ROLE_LABELS_TH,
  POV_LABELS_TH,
  STRICT_THAI_GBNF_GRAMMAR,
  STRICT_THAI_CHARACTERS_JSON_GRAMMAR,
  STRICT_THAI_SINGLE_CHARACTER_JSON_GRAMMAR,
  buildStrictThaiChapterGuideGrammar,
  buildCharacterDesignMessages,
  buildChapterGuideMessages,
  buildCleanForeignLanguagePlan,
  buildContinuitySummaryMessages,
  buildSingleCharacterExpandMessages,
  compileNovelForExport,
  compileNovelForStoryboard,
  countThaiWordsApprox,
  createEmptyChapter,
  createEmptyCharacter,
  detectForeignLanguageArtifacts,
  estimateMessagesTokens,
  estimateTextTokens,
  extractJsonRobust,
  normalizeRole,
  parseChapterGuide,
  parseDesignedCharacters,
  planChapterContext,
  planReviseChapterContext,
  streamNovelLlm,
  stripLeadingChapterHeading,
  tokensToApproxThaiChars,
} from '../lib/novelWriter';

interface NovelWriterStudioProps {
  connection: ConnectionConfig;
  onRefreshConnection: () => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'warn') => void;
  onSwitchLlmMode: (mode: LlmProviderMode) => void;
  onChangeLlmModel: (model: string) => void;
  onSendNovelToStoryboard: (project: NovelWriterProject, compiledMarkdown: string) => Promise<void>;
}

type WriterTab = 'premise' | 'characters' | 'guide' | 'write';

const QUICK_REVISION_CHIPS = [
  {
    label: '✨ ขยายบรรยาย & อารมณ์',
    prompt: 'ขยายรายละเอียดบรรยากาศ ภาษากาย และอารมณ์ความรู้สึกภายในของตัวละครให้ลึกซึ้งและอินมากขึ้น โดยยังคงเหตุการณ์เดิมครบถ้วน',
  },
  {
    label: '💬 เพิ่มบทสนทนาเข้มข้น',
    prompt: 'เพิ่มบทสนทนาโต้ตอบระหว่างตัวละครให้มีชีวิตชีวา คมคาย และตรงตามนิสัยใจคอของแต่ละตัวละครมากขึ้น ลดการเล่าแบบสรุป',
  },
  {
    label: '🖋️ ขัดเกลาภาษาไทย',
    prompt: 'ขัดเกลาสำนวนภาษาไทยให้สละสลวย อ่านลื่นไหล ตัดคำซ้ำ ปรับจังหวะย่อหน้าให้อ่านสนุกเหมือนนิยายตีพิมพ์',
  },
  {
    label: '🔥 ท้ายตอนลุ้นกว่าเดิม',
    prompt: 'ปรับช่วงท้ายตอนให้ตึงเครียด มีอารมณ์ค้างคา และทิ้งปมส่งต่อไปยังตอนหน้าให้น่าติดตามยิ่งขึ้น',
  },
  {
    label: '✂️ กระชับพอดี Context',
    prompt: 'กระชับเนื้อหาให้เดินเรื่องฉับไวขึ้น ตัดส่วนเยิ่นเย้อออกแต่ยังเก็บฉากสำคัญและอารมณ์ครบถ้วน เพื่อให้ความยาวพอดี Context Limit',
  },
];

const CONTEXT_PRESETS = [4096, 8192, 12288, 16384, 24576, 32768];

interface KeyScenesEditorProps {
  scenes: string[];
  onChange: (nextScenes: string[]) => void;
  compact?: boolean;
}

const KeyScenesEditor: React.FC<KeyScenesEditorProps> = ({ scenes, onChange, compact = false }) => {
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkDraft, setBulkDraft] = useState('');
  const [newSceneText, setNewSceneText] = useState('');

  const items = Array.isArray(scenes) ? scenes : [];

  const handleEnterBulk = () => {
    setBulkDraft(items.join('\n'));
    setBulkMode(true);
  };

  const handleExitBulk = () => {
    const parsed = bulkDraft
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    onChange(parsed);
    setBulkMode(false);
  };

  const handleUpdateItem = (index: number, value: string) => {
    const next = [...items];
    next[index] = value;
    onChange(next);
  };

  const handleMoveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    onChange(next);
  };

  const handleRemoveItem = (index: number) => {
    onChange(items.filter((_, idx) => idx !== index));
  };

  const handleAddScene = () => {
    const trimmed = newSceneText.trim();
    if (!trimmed) {
      onChange([...items, '']);
      return;
    }
    const splitLines = trimmed
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    onChange([...items, ...splitLines]);
    setNewSceneText('');
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] text-gray-400">
          ฉากสำคัญในตอนนี้ ({items.filter((s) => s.trim()).length} ฉาก — เรียงตามลำดับเหตุการณ์)
        </label>
        <button
          type="button"
          onClick={() => (bulkMode ? handleExitBulk() : handleEnterBulk())}
          className="text-[10px] px-2 py-0.5 rounded bg-studio-800 hover:bg-studio-700 text-gray-300 border border-studio-700 transition"
        >
          {bulkMode ? '✓ กลับไปโหมดข้อๆ' : '📝 แก้แบบหลายบรรทัด'}
        </button>
      </div>

      {bulkMode ? (
        <div className="space-y-1.5">
          <textarea
            rows={compact ? 4 : 5}
            value={bulkDraft}
            onChange={(e) => {
              const raw = e.target.value;
              setBulkDraft(raw);
              onChange(
                raw
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean)
              );
            }}
            placeholder={'พิมพ์ 1 ฉากต่อ 1 บรรทัด กด Enter ขึ้นบรรทัดใหม่ได้เลย...\nฉากที่ 1 ...\nฉากที่ 2 ...'}
            className="w-full bg-studio-900 border border-emerald-500/40 rounded-lg px-2.5 py-1.5 text-xs text-white leading-relaxed"
          />
          <p className="text-[10px] text-gray-500">
            กด Enter ขึ้นบรรทัดใหม่เพื่อแยกเป็นฉากถัดไปได้ทันที (1 บรรทัด = 1 ฉาก)
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.length > 0 && (
            <div className={`space-y-1.5 ${compact ? 'max-h-52 overflow-y-auto pr-1' : ''}`}>
              {items.map((scene, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-1.5 bg-studio-900/90 border border-studio-700/80 rounded-lg p-1.5"
                >
                  <span className="px-1.5 py-0.5 mt-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300 shrink-0 min-w-[22px] text-center">
                    {idx + 1}
                  </span>
                  <textarea
                    rows={compact ? 2 : 2}
                    value={scene}
                    onChange={(e) => handleUpdateItem(idx, e.target.value)}
                    placeholder={`รายละเอียดฉากที่ ${idx + 1}...`}
                    className="flex-1 bg-transparent text-xs text-white leading-relaxed outline-none resize-y min-h-[36px]"
                  />
                  <div className="flex flex-col gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveItem(idx, -1)}
                      disabled={idx === 0}
                      className="p-0.5 rounded hover:bg-studio-800 disabled:opacity-25 text-gray-400 hover:text-white"
                      title="เลื่อนฉากขึ้น"
                    >
                      <ChevronUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveItem(idx, 1)}
                      disabled={idx === items.length - 1}
                      className="p-0.5 rounded hover:bg-studio-800 disabled:opacity-25 text-gray-400 hover:text-white"
                      title="เลื่อนฉากลง"
                    >
                      <ChevronDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(idx)}
                      className="p-0.5 rounded hover:bg-rose-900/60 text-gray-400 hover:text-rose-200"
                      title="ลบฉากนี้"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Quick-add new scene item */}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newSceneText}
              onChange={(e) => setNewSceneText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddScene();
                }
              }}
              placeholder="พิมพ์ฉากที่ต้องการเพิ่ม แล้วกด Enter หรือปุ่ม + เพิ่มฉาก..."
              className="flex-1 bg-studio-900 border border-studio-700 focus:border-emerald-500/60 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
            />
            <button
              type="button"
              onClick={handleAddScene}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center space-x-1 shrink-0 transition"
            >
              <Plus className="w-3 h-3" />
              <span>เพิ่มฉาก</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const NovelWriterStudio: React.FC<NovelWriterStudioProps> = ({
  connection,
  onRefreshConnection,
  onNotify,
  onSwitchLlmMode,
  onChangeLlmModel,
  onSendNovelToStoryboard,
}) => {
  const [projects, setProjects] = useState<NovelWriterProject[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [draft, setDraft] = useState<NovelWriterProject | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<WriterTab>('premise');

  // New project creation form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newGenre, setNewGenre] = useState(WRITER_GENRE_PRESETS[0]);
  const [newSynopsis, setNewSynopsis] = useState('');
  const [newIntensity, setNewIntensity] = useState<PromptIntensity>('sfw');
  const [newTargetChapters, setNewTargetChapters] = useState<number>(8);
  const [creating, setCreating] = useState(false);

  // Context Limit detection state
  const [detectingCtx, setDetectingCtx] = useState(false);
  const [ctxDetectedInfo, setCtxDetectedInfo] = useState<string>('');
  const [showAdvancedLlm, setShowAdvancedLlm] = useState(false);

  // Writing Style Presets state
  const [stylePresets, setStylePresets] = useState<NovelWriterStylePreset[]>([]);

  // Character Designer state
  const [charIdeaInput, setCharIdeaInput] = useState('');
  const [charDesignCount, setCharDesignCount] = useState<number>(4);
  const [charAppendMode, setCharAppendMode] = useState<boolean>(true);
  const [expandingCharId, setExpandingCharId] = useState<string | null>(null);

  // Chapter Guide state
  const [guideExtraNote, setGuideExtraNote] = useState('');
  const [appendGuideCount, setAppendGuideCount] = useState<number>(3);

  // Chapter Writing & Review state
  const [selectedChapterNum, setSelectedChapterNum] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'edit' | 'read'>('edit');
  const [showGuideInWrite, setShowGuideInWrite] = useState<boolean>(true);
  const [showPromptPreview, setShowPromptPreview] = useState<boolean>(false);
  const [extraChapterPrompt, setExtraChapterPrompt] = useState('');
  const [revisionInstruction, setRevisionInstruction] = useState('');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [sendingToStoryboard, setSendingToStoryboard] = useState(false);
  const [batchSelectedChapters, setBatchSelectedChapters] = useState<number[]>([]);
  const [batchAutoApprove, setBatchAutoApprove] = useState<boolean>(true);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    chapterNum: number;
  } | null>(null);

  // Active AI Generation state (shared with AbortController)
  const [aiBusyTask, setAiBusyTask] = useState<string | null>(null);
  const [aiIsThinking, setAiIsThinking] = useState(false);
  const [aiStreamStatus, setAiStreamStatus] = useState<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const draftVersionRef = useRef<number>(0);
  const loadedSlugRef = useRef<string>('');
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  // -------------------------------------------------------------------------
  // Load & Persist Projects
  // -------------------------------------------------------------------------
  const loadProjects = useCallback(async (preferredSlug?: string) => {
    setLoadingProjects(true);
    try {
      const res = await fetch(`/api/novel-writer/projects?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      const list: NovelWriterProject[] = Array.isArray(data.projects) ? data.projects : [];
      setProjects(list);
      if (list.length > 0) {
        setSelectedSlug((prev) => {
          const target = preferredSlug || prev;
          if (target && list.some((p) => p.slug === target)) return target;
          return list[0].slug;
        });
      } else {
        setSelectedSlug('');
        setDraft(null);
      }
    } catch (err: any) {
      onNotifyRef.current(`โหลดโปรเจกต์แต่งนิยายไม่สำเร็จ: ${err?.message || 'Error'}`, 'warn');
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const loadStylePresets = useCallback(async () => {
    try {
      const res = await fetch(`/api/novel-writer/style-presets?_t=${Date.now()}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (Array.isArray(data.presets)) {
        setStylePresets(data.presets);
      }
    } catch {
      // non-fatal
    }
  }, []);

  const handleSaveStylePreset = useCallback(
    async (payload: {
      id?: string;
      createNew?: boolean;
      name: string;
      category: string;
      description: string;
      language_tone: string;
      pronoun_rules: string;
      must_do_rules: string;
      must_not_do_rules: string;
    }): Promise<NovelWriterStylePreset | null> => {
      try {
        const res = await fetch('/api/novel-writer/style-presets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึก Preset ไม่สำเร็จ');
        if (Array.isArray(data.presets)) {
          setStylePresets(data.presets);
        }
        onNotifyRef.current(
          payload.createNew
            ? `✨ สร้าง Writing Style Preset ใหม่ "${data.preset?.name || payload.name}" แล้ว!`
            : `💾 อัปเดต Preset "${data.preset?.name || payload.name}" เรียบร้อยแล้ว!`,
          'success'
        );
        return data.preset || null;
      } catch (err: any) {
        onNotifyRef.current(`บันทึก Preset ไม่สำเร็จ: ${err?.message}`, 'warn');
        return null;
      }
    },
    []
  );

  const handleResetStylePreset = useCallback(
    async (id: string): Promise<NovelWriterStylePreset | null> => {
      try {
        const res = await fetch('/api/novel-writer/style-presets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reset', id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'รีเซ็ต Preset ไม่สำเร็จ');
        if (Array.isArray(data.presets)) {
          setStylePresets(data.presets);
        }
        onNotifyRef.current('↺ รีเซ็ต Preset กลับเป็นค่าตั้งต้นของระบบแล้ว', 'info');
        return data.preset || null;
      } catch (err: any) {
        onNotifyRef.current(`รีเซ็ต Preset ไม่สำเร็จ: ${err?.message}`, 'warn');
        return null;
      }
    },
    []
  );

  const handleDeleteStylePreset = useCallback(async (id: string): Promise<boolean> => {
    try {
      const res = await fetch(
        `/api/novel-writer/style-presets?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ลบ Preset ไม่สำเร็จ');
      if (Array.isArray(data.presets)) {
        setStylePresets(data.presets);
      }
      onNotifyRef.current('🗑️ ลบ Preset สไตล์การเขียนแล้ว', 'info');
      return true;
    } catch (err: any) {
      onNotifyRef.current(`ลบ Preset ไม่สำเร็จ: ${err?.message}`, 'warn');
      return false;
    }
  }, []);

  useEffect(() => {
    loadProjects();
    loadStylePresets();
  }, [loadProjects, loadStylePresets]);

  useEffect(() => {
    if (!selectedSlug) {
      loadedSlugRef.current = '';
      setDraft(null);
      setDirty(false);
      return;
    }
    const found = projects.find((p) => p.slug === selectedSlug);
    if (!found) return;
    // Only replace draft when switching to a different project (or initial load),
    // so background auto-save never clobbers in-progress typing.
    if (loadedSlugRef.current !== selectedSlug) {
      loadedSlugRef.current = selectedSlug;
      const cloned: NovelWriterProject = JSON.parse(JSON.stringify(found));
      setDraft(cloned);
      setDirty(false);
      setCharIdeaInput('');
      setGuideExtraNote('');
      setExtraChapterPrompt('');
      setRevisionInstruction('');
      setBatchSelectedChapters([]);
      if (cloned.chapters.length > 0) {
        setSelectedChapterNum((prev) =>
          cloned.chapters.some((c) => c.chapter_number === prev)
            ? prev
            : cloned.chapters[0].chapter_number
        );
      } else {
        setSelectedChapterNum(1);
      }
    }
  }, [selectedSlug, projects]);

  const persistProject = useCallback(
    async (projectToSave: NovelWriterProject, silent = false): Promise<NovelWriterProject | null> => {
      const versionAtStart = draftVersionRef.current;
      setSaving(true);
      try {
        const res = await fetch('/api/novel-writer/projects', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: projectToSave }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'บันทึกไม่สำเร็จ');
        const saved: NovelWriterProject = data.project;
        setProjects((prev) => {
          const exists = prev.some((p) => p.slug === saved.slug);
          const next = exists
            ? prev.map((p) => (p.slug === saved.slug ? saved : p))
            : [saved, ...prev];
          return next;
        });
        if (draftVersionRef.current === versionAtStart && loadedSlugRef.current === saved.slug) {
          setDraft(saved);
          setDirty(false);
        }
        if (!silent) onNotifyRef.current('บันทึกนิยายเรียบร้อยแล้ว', 'success');
        return saved;
      } catch (err: any) {
        onNotifyRef.current(`บันทึกนิยายไม่สำเร็จ: ${err?.message}`, 'warn');
        return null;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const updateDraft = useCallback((updater: (prev: NovelWriterProject) => NovelWriterProject) => {
    draftVersionRef.current += 1;
    setDraft((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      return next;
    });
    setDirty(true);
  }, []);

  // Debounced auto-save: saves automatically 1.8s after user pauses typing
  useEffect(() => {
    if (!dirty || !draft || saving || aiBusyTask) return;
    const snapshot = draft;
    const timer = window.setTimeout(() => {
      persistProject(snapshot, true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [dirty, draft, saving, aiBusyTask, persistProject]);

  const handleSwitchProject = async (nextSlug: string) => {
    if (!nextSlug || nextSlug === selectedSlug) return;
    if (aiBusyTask) {
      onNotify('AI กำลังทำงานอยู่ กรุณารอให้เสร็จหรือกดหยุดก่อนเปลี่ยนเรื่องครับ', 'warn');
      return;
    }
    if (dirty && draft) {
      await persistProject(draft, true);
    }
    setSelectedSlug(nextSlug);
  };

  // -------------------------------------------------------------------------
  // Auto-Detect AI Context Limit from active Qwen4 / LLM server
  // -------------------------------------------------------------------------
  const detectContextLimit = useCallback(
    async (applyToDraft = true, silent = false) => {
      setDetectingCtx(true);
      try {
        const res = await fetch('/api/novel-writer/context-info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            llmEndpoint: connection.llmUrl,
            llmModel: connection.llmModel,
            llmProfile: connection.llmProfile,
            apiKey: connection.llmApiKey,
          }),
        });
        const data = await res.json();
        const limit = Number(data?.contextLimit) || 8192;
        const source =
          data?.source === 'auto_detected' ? 'auto_detected' : 'profile_estimate';
        const infoText = data?.detectedFrom
          ? `${limit.toLocaleString()} tokens (${data.detectedFrom})`
          : `${limit.toLocaleString()} tokens`;
        setCtxDetectedInfo(infoText);

        if (applyToDraft) {
          setDraft((prev) => {
            if (!prev) return prev;
            // Don't clobber manual override on silent auto-check
            if (silent && prev.context_limit_source === 'manual') return prev;
            if (prev.context_limit_tokens === limit && prev.context_limit_source === source) {
              return prev;
            }
            setDirty(true);
            return {
              ...prev,
              context_limit_tokens: limit,
              context_limit_source: source,
            };
          });
        }
        if (!silent) {
          onNotifyRef.current(
            `ตรวจพบ Context Limit ของ AI: ${infoText}`,
            source === 'auto_detected' ? 'success' : 'info'
          );
        }
      } catch {
        if (!silent) {
          onNotifyRef.current('ไม่สามารถตรวจจับ Context อัตโนมัติได้ ใช้ค่าเริ่มต้น 8,192 tokens', 'info');
        }
      } finally {
        setDetectingCtx(false);
      }
    },
    [connection.llmUrl, connection.llmModel, connection.llmProfile, connection.llmApiKey]
  );

  useEffect(() => {
    if (connection.isLlmConnected && draft) {
      detectContextLimit(true, true);
    }
  }, [connection.isLlmConnected, connection.llmUrl, connection.llmModel]);

  // -------------------------------------------------------------------------
  // Project CRUD
  // -------------------------------------------------------------------------
  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      onNotify('กรุณาตั้งชื่อเรื่องนิยายก่อนครับ', 'warn');
      return;
    }
    setCreating(true);
    try {
      // Auto-save current work-in-progress novel before switching to the new one
      if (dirty && draft) {
        await persistProject(draft, true);
      }

      const initialCtx = draft?.context_limit_tokens || 8192;
      const initialSource = draft?.context_limit_source || 'profile_estimate';

      const res = await fetch('/api/novel-writer/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          genre: newGenre,
          synopsis: newSynopsis.trim(),
          intensity: newIntensity,
          target_chapters: Math.max(1, Math.min(100, newTargetChapters || 8)),
          context_limit_tokens: initialCtx,
          context_limit_source: initialSource,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'สร้างโปรเจกต์ไม่สำเร็จ');

      const createdProject: NovelWriterProject = data.project;
      loadedSlugRef.current = createdProject.slug;
      setProjects((prev) => [
        createdProject,
        ...prev.filter((p) => p.slug !== createdProject.slug),
      ]);
      setSelectedSlug(createdProject.slug);
      setDraft(JSON.parse(JSON.stringify(createdProject)));
      setDirty(false);
      setSelectedChapterNum(1);
      setCharIdeaInput('');
      setGuideExtraNote('');
      setExtraChapterPrompt('');
      setRevisionInstruction('');
      setBatchSelectedChapters([]);
      setShowNewForm(false);
      setNewTitle('');
      setNewSynopsis('');
      setActiveTab('premise');
      onNotify(`✨ สร้างนิยายเรื่องใหม่ "${createdProject.title}" เรียบร้อยแล้ว! (เริ่มหน้าว่าง 0 ตอน)`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'สร้างนิยายไม่สำเร็จ', 'warn');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!draft) return;
    if (!window.confirm(`ต้องการลบนิยายเรื่อง "${draft.title}" และตอนทั้งหมดใช่ไหม?`)) return;
    try {
      const res = await fetch(
        `/api/novel-writer/projects?slug=${encodeURIComponent(draft.slug)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('ลบไม่สำเร็จ');
      onNotify(`ลบโปรเจกต์ "${draft.title}" แล้ว`, 'info');
      loadedSlugRef.current = '';
      await loadProjects();
    } catch (err: any) {
      onNotify(err?.message || 'ลบไม่สำเร็จ', 'warn');
    }
  };

  // -------------------------------------------------------------------------
  // Abort Running AI Generation
  // -------------------------------------------------------------------------
  const cancelAiTask = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setAiBusyTask(null);
    setAiIsThinking(false);
    setAiStreamStatus('');
    onNotify('หยุดการเขียนของ AI แล้ว (เก็บข้อความที่เขียนค้างไว้ให้แล้ว)', 'info');
  };

  const ensureLlmReady = (): boolean => {
    if (!connection.llmUrl) {
      onNotify('กรุณาตั้งค่า AI / LLM URL ในปุ่ม Settings ด้านบนก่อนครับ', 'warn');
      return false;
    }
    if (connection.llmProviderMode === 'openrouter' && !connection.llmApiKey?.trim()) {
      onNotify('กรุณาใส่ OpenRouter API Key ในหน้า Settings ก่อนครับ', 'warn');
      return false;
    }
    if (aiBusyTask) {
      onNotify('AI กำลังทำงานอยู่ กรุณารอสักครู่หรือกดหยุดก่อนครับ', 'warn');
      return false;
    }
    return true;
  };

  // Build Thai-safe Qwen4 sampling options (disables frequency_penalty on Thai and applies
  // strict Thai GBNF token grammar — for both prose AND structured JSON — on Colab/Local llama-server)
  const getThaiSafeSampling = (
    projectObj: NovelWriterProject,
    opts: {
      grammarMode: 'none' | 'prose' | 'characters_json' | 'single_character_json' | 'chapter_guide_json';
      knownCharacterIds?: string[];
      overrideTemp?: number;
      overrideReasoning?: NovelWriterReasoningEffort;
    }
  ) => {
    const isThai = projectObj.language !== 'en';
    const strictThai = isThai && projectObj.strict_thai_lock !== false;
    const effReasoning = opts.overrideReasoning ?? projectObj.reasoning_effort;
    const temperature = opts.overrideTemp ?? projectObj.temperature;
    const canApplyGrammar =
      opts.grammarMode !== 'none' &&
      strictThai &&
      effReasoning === 'off' &&
      connection.llmProviderMode !== 'openrouter' && connection.llmProviderMode !== 'ollama_local';

    let grammar: string | undefined;
    if (canApplyGrammar) {
      if (opts.grammarMode === 'prose') {
        grammar = STRICT_THAI_GBNF_GRAMMAR;
      } else if (opts.grammarMode === 'characters_json') {
        grammar = STRICT_THAI_CHARACTERS_JSON_GRAMMAR;
      } else if (opts.grammarMode === 'single_character_json') {
        grammar = STRICT_THAI_SINGLE_CHARACTER_JSON_GRAMMAR;
      } else if (opts.grammarMode === 'chapter_guide_json') {
        grammar = buildStrictThaiChapterGuideGrammar(opts.knownCharacterIds || []);
      }
    }

    return {
      temperature,
      top_p: isThai ? 0.8 : 0.9,
      top_k: isThai ? 20 : 40,
      min_p: isThai ? 0.06 : 0.04,
      frequency_penalty: isThai ? undefined : 0.15,
      presence_penalty: isThai ? undefined : 0.1,
      repeat_penalty: isThai ? 1.05 : 1.03,
      repeat_last_n: 64,
      grammar,
      reasoning_effort: effReasoning,
    };
  };

  // -------------------------------------------------------------------------
  // AI Action 1: Design Characters
  // -------------------------------------------------------------------------
  const handleAiDesignCharacters = async () => {
    if (!draft || !ensureLlmReady()) return;
    if (!draft.synopsis.trim() && !charIdeaInput.trim()) {
      onNotify('กรุณาเขียนเรื่องย่อ (Step 1) หรือพิมพ์ไอเดียตัวละครก่อนให้ AI ออกแบบครับ', 'warn');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask('design_chars');
    setAiIsThinking(false);
    setAiStreamStatus('กำลังให้ AI ออกแบบตัวละครและนิสัยใจคอ...');

    try {
      const messages = buildCharacterDesignMessages({
        project: draft,
        userIdea: charIdeaInput,
        count: charDesignCount,
        appendMode: charAppendMode && draft.characters.length > 0,
      });

      const inputTok = estimateMessagesTokens(messages);
      const safeMaxOut = Math.max(
        800,
        Math.min(3400, draft.context_limit_tokens - inputTok - 384)
      );

      const raw = await streamNovelLlm(
        connection.llmUrl,
        {
          messages,
          model: connection.llmModel,
          apiKey: connection.llmApiKey,
          ...getThaiSafeSampling(draft, {
            grammarMode: 'characters_json',
            overrideTemp: Math.min(0.72, Math.max(0.5, draft.temperature)),
          }),
          max_tokens: safeMaxOut,
          signal: controller.signal,
        },
        ({ visibleText, isThinking }) => {
          setAiIsThinking(isThinking);
          setAiStreamStatus(
            isThinking
              ? '🧠 AI กำลังวางโครงนิสัยตัวละคร...'
              : `กำลังออกแบบตัวละคร... (${visibleText.length.toLocaleString()} ตัวอักษร)`
          );
        }
      );

      const designed = parseDesignedCharacters(raw);
      const isReplacingChars = !charAppendMode || draft.characters.length === 0;
      const nextCharacters =
        !isReplacingChars ? [...draft.characters, ...designed] : designed;

      let nextChapters = draft.chapters;
      if (
        isReplacingChars &&
        draft.chapters.length > 0 &&
        window.confirm(
          `ออกแบบตัวละครชุดใหม่แล้ว (${designed.length} ตัว)\nพบไกด์/ตอนเก่าค้างอยู่ ${draft.chapters.length} ตอน ต้องการล้างตอนเก่าทั้งหมดเพื่อเริ่มเขียนไกด์ใหม่เลยไหม?`
        )
      ) {
        nextChapters = [];
        setSelectedChapterNum(1);
      }

      const updated: NovelWriterProject = {
        ...draft,
        characters: nextCharacters,
        chapters: nextChapters,
      };
      await persistProject(updated, true);
      onNotify(
        nextChapters.length === 0 && draft.chapters.length > 0
          ? `✨ AI ออกแบบตัวละครใหม่ ${designed.length} ตัว และล้างตอนเก่าทั้งหมดเรียบร้อยแล้ว!`
          : `✨ AI ออกแบบตัวละครให้ ${designed.length} ตัวเรียบร้อยแล้ว!`,
        'success'
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(`ออกแบบตัวละครไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  const handleAiExpandSingleCharacter = async (
    char: NovelWriterCharacter,
    autoTweakInstruction?: string
  ) => {
    if (!draft || !ensureLlmReady()) return;
    const isAutoClean = typeof autoTweakInstruction === 'string';
    const tweak = isAutoClean
      ? autoTweakInstruction
      : window.prompt(
          `อยากให้ AI ปรับหรือขยายอะไรสำหรับ "${char.name}" เพิ่มเติมไหม? (เว้นว่างได้เพื่อขยายให้อัตโนมัติ):`,
          ''
        );
    if (tweak === null) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setExpandingCharId(char.id);
    setAiBusyTask(`expand_char_${char.id}`);
    setAiStreamStatus(
      isAutoClean
        ? `🧹 กำลังล้างคำต่างภาษาตัวละคร "${char.name}" เป็นไทยล้วน 100%...`
        : `กำลังขยายรายละเอียดตัวละคร "${char.name}"...`
    );

    try {
      const effectiveProject: NovelWriterProject = isAutoClean
        ? { ...draft, strict_thai_lock: true, reasoning_effort: 'off' }
        : draft;
      const messages = buildSingleCharacterExpandMessages(effectiveProject, char, tweak);
      const inputTok = estimateMessagesTokens(messages);
      const safeMaxOut = Math.max(
        600,
        Math.min(1800, draft.context_limit_tokens - inputTok - 320)
      );
      const raw = await streamNovelLlm(connection.llmUrl, {
        messages,
        model: connection.llmModel,
        apiKey: connection.llmApiKey,
        ...getThaiSafeSampling(effectiveProject, {
          grammarMode: 'single_character_json',
          overrideTemp: isAutoClean ? 0.3 : 0.62,
          overrideReasoning: isAutoClean ? 'off' : undefined,
        }),
        max_tokens: safeMaxOut,
        signal: controller.signal,
      });

      const parsed = extractJsonRobust<any>(raw);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('AI ส่งข้อมูลตัวละครกลับไม่สมบูรณ์ ลองกดอีกครั้งครับ');
      }

      const enriched: NovelWriterCharacter = {
        ...char,
        name: String(parsed.name || char.name).trim(),
        role: parsed.role ? normalizeRole(parsed.role) : char.role,
        age_gender: String(parsed.age_gender || char.age_gender).trim(),
        appearance: String(parsed.appearance || char.appearance).trim(),
        personality: String(parsed.personality || char.personality).trim(),
        speech_style: String(parsed.speech_style || char.speech_style).trim(),
        background_motivation: String(
          parsed.background_motivation || char.background_motivation
        ).trim(),
        relationships: String(parsed.relationships || char.relationships).trim(),
        ai_designed: true,
      };

      const updated: NovelWriterProject = {
        ...draft,
        characters: draft.characters.map((c) => (c.id === char.id ? enriched : c)),
      };
      await persistProject(updated, true);
      onNotify(`✨ ขยายรายละเอียดตัวละคร "${enriched.name}" เสร็จแล้ว!`, 'success');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(`ขยายตัวละครไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setExpandingCharId(null);
      setAiBusyTask(null);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // AI Action 2: Generate Chapter-by-Chapter Guide (batched safely for context)
  // -------------------------------------------------------------------------
  const handleAiGenerateGuide = async (appendOnly: boolean) => {
    if (!draft || !ensureLlmReady()) return;
    if (!draft.synopsis.trim()) {
      onNotify('กรุณาเขียนเรื่องย่อ (Step 1) ก่อนให้ AI เขียนไกด์รายตอนครับ', 'warn');
      return;
    }

    if (
      !appendOnly &&
      draft.chapters.some((c) => c.content.trim().length > 0) &&
      !window.confirm(
        'มีตอนที่เขียนเนื้อหาไว้แล้ว! การสร้างไกด์ใหม่ทั้งเรื่องจะเก็บเนื้อหาที่เขียนแล้วของตอนหมายเลขเดิมไว้ แต่จะอัปเดตโครงไกด์ใหม่ ต้องการดำเนินการต่อไหม?'
      )
    ) {
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask('generate_guide');
    setAiIsThinking(false);

    try {
      const existingSorted = [...draft.chapters].sort(
        (a, b) => a.chapter_number - b.chapter_number
      );
      const startFrom = appendOnly
        ? (existingSorted[existingSorted.length - 1]?.chapter_number || 0) + 1
        : 1;
      const totalToGen = appendOnly
        ? Math.max(1, Math.min(20, appendGuideCount || 3))
        : Math.max(1, Math.min(40, draft.target_chapters || 8));
      const totalPlanned = appendOnly
        ? Math.max(draft.target_chapters, startFrom + totalToGen - 1)
        : totalToGen;

      // Batch size adapts to context limit so JSON output NEVER truncates
      const batchSize = draft.context_limit_tokens >= 16384 ? 6 : 4;
      let workingProject: NovelWriterProject = {
        ...draft,
        target_chapters: totalPlanned,
        chapters: appendOnly ? [...existingSorted] : [],
      };
      const existingByNum = new Map<number, NovelWriterChapter>();
      for (const ch of existingSorted) {
        existingByNum.set(ch.chapter_number, ch);
      }

      let remaining = totalToGen;
      let cursor = startFrom;
      let generatedTotal = 0;

      while (remaining > 0) {
        const count = Math.min(batchSize, remaining);
        const batchEnd = cursor + count - 1;
        setAiStreamStatus(
          `กำลังให้ AI เขียนไกด์ตอนที่ ${cursor}–${batchEnd} (จากทั้งหมด ${startFrom + totalToGen - 1} ตอน)...`
        );

        const messages = buildChapterGuideMessages({
          project: workingProject,
          startChapter: cursor,
          chapterCount: count,
          totalPlannedChapters: totalPlanned,
          extraGuidance: guideExtraNote,
        });

        const inputTok = estimateMessagesTokens(messages);
        const safeMaxOut = Math.max(
          900,
          Math.min(3600, draft.context_limit_tokens - inputTok - 384)
        );

        const raw = await streamNovelLlm(
          connection.llmUrl,
          {
            messages,
            model: connection.llmModel,
            apiKey: connection.llmApiKey,
            ...getThaiSafeSampling(workingProject, {
              grammarMode: 'chapter_guide_json',
              knownCharacterIds: workingProject.characters.map((c) => c.id),
              overrideTemp: 0.65,
            }),
            max_tokens: safeMaxOut,
            signal: controller.signal,
          },
          ({ visibleText, isThinking }) => {
            setAiIsThinking(isThinking);
            setAiStreamStatus(
              isThinking
                ? `🧠 AI กำลังวางโครงเรื่องตอนที่ ${cursor}–${batchEnd}...`
                : `กำลังเขียนไกด์ตอนที่ ${cursor}–${batchEnd}... (${visibleText.length.toLocaleString()} ตัวอักษร)`
            );
          }
        );

        const parsedBatch = parseChapterGuide(raw, cursor, workingProject.characters);
        for (const newCh of parsedBatch) {
          const prev = existingByNum.get(newCh.chapter_number);
          const merged: NovelWriterChapter =
            !appendOnly && prev && prev.content.trim()
              ? {
                  ...newCh,
                  content: prev.content,
                  status: prev.status,
                  continuity_summary: prev.continuity_summary,
                  revision_history: prev.revision_history || [],
                  author_notes: prev.author_notes || newCh.author_notes,
                }
              : newCh;
          workingProject = {
            ...workingProject,
            chapters: [
              ...workingProject.chapters.filter((c) => c.chapter_number !== merged.chapter_number),
              merged,
            ].sort((a, b) => a.chapter_number - b.chapter_number),
          };
          generatedTotal++;
        }

        cursor += count;
        remaining -= count;
      }

      const saved = await persistProject(workingProject, true);
      if (saved && saved.chapters.length > 0 && !appendOnly) {
        setSelectedChapterNum(saved.chapters[0].chapter_number);
      }
      onNotify(
        `🗺️ AI เขียนไกด์นิยายสำเร็จ ${generatedTotal} ตอนแล้ว! ตรวจสอบ/แก้ไขไกด์แล้วเริ่มเขียนทีละตอนได้เลย`,
        'success'
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(`เขียนไกด์รายตอนไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // Chapter Selection & Budget Calculation
  // -------------------------------------------------------------------------
  const sortedChapters = useMemo(() => {
    return [...(draft?.chapters || [])].sort((a, b) => a.chapter_number - b.chapter_number);
  }, [draft?.chapters]);

  const activeChapter: NovelWriterChapter | null = useMemo(() => {
    if (!sortedChapters.length) return null;
    return (
      sortedChapters.find((c) => c.chapter_number === selectedChapterNum) || sortedChapters[0]
    );
  }, [sortedChapters, selectedChapterNum]);

  const previousChapter: NovelWriterChapter | null = useMemo(() => {
    if (!activeChapter) return null;
    const prevs = sortedChapters.filter((c) => c.chapter_number < activeChapter.chapter_number);
    return prevs.length > 0 ? prevs[prevs.length - 1] : null;
  }, [sortedChapters, activeChapter]);

  const nextChapter: NovelWriterChapter | null = useMemo(() => {
    if (!activeChapter) return null;
    return sortedChapters.find((c) => c.chapter_number > activeChapter.chapter_number) || null;
  }, [sortedChapters, activeChapter]);

  const chapterBudget = useMemo(() => {
    if (!draft || !activeChapter) return null;
    return planChapterContext(draft, activeChapter.chapter_number, extraChapterPrompt);
  }, [draft, activeChapter, extraChapterPrompt]);

  const revisePlan = useMemo(() => {
    if (!draft || !activeChapter || !activeChapter.content.trim()) return null;
    return planReviseChapterContext(
      draft,
      activeChapter,
      revisionInstruction || 'ขัดเกลาภาษาและอารมณ์ให้ดีขึ้น'
    );
  }, [draft, activeChapter, revisionInstruction]);

  const currentChapterTokens = useMemo(
    () => estimateTextTokens(activeChapter?.content || ''),
    [activeChapter?.content]
  );

  const activeForeignReport = useMemo(
    () =>
      draft?.language === 'en'
        ? {
            totalMatches: 0,
            cjkCount: 0,
            vietnameseCount: 0,
            englishCount: 0,
            otherScriptCount: 0,
            samples: [] as string[],
          }
        : detectForeignLanguageArtifacts(activeChapter?.content || ''),
    [draft?.language, activeChapter?.content]
  );

  const continuityForeignReport = useMemo(
    () =>
      draft?.language === 'en'
        ? {
            totalMatches: 0,
            cjkCount: 0,
            vietnameseCount: 0,
            englishCount: 0,
            otherScriptCount: 0,
            samples: [] as string[],
          }
        : detectForeignLanguageArtifacts(activeChapter?.continuity_summary || ''),
    [draft?.language, activeChapter?.continuity_summary]
  );

  // -------------------------------------------------------------------------
  // AI Action 3: Write Single Chapter (strictly within Context Limit!)
  // -------------------------------------------------------------------------
  const handleAiWriteChapter = async () => {
    if (!draft || !activeChapter || !chapterBudget || !ensureLlmReady()) return;

    if (
      activeChapter.content.trim().length > 0 &&
      !window.confirm(
        `ตอนที่ ${activeChapter.chapter_number} มีเนื้อหาอยู่แล้ว ระบบจะสำรองเวอร์ชันเดิมไว้ใน "ประวัติเวอร์ชัน" แล้วเขียนใหม่ทั้งตอน ต้องการเริ่มเขียนใหม่ใช่ไหม?`
      )
    ) {
      return;
    }

    const chNum = activeChapter.chapter_number;
    const prevContent = activeChapter.content.trim();
    const baseHistory = prevContent
      ? [
          {
            timestamp: new Date().toISOString(),
            note: 'สำรองก่อนให้ AI เขียนใหม่ทั้งตอน',
            char_count: prevContent.length,
            content: prevContent,
          },
          ...(activeChapter.revision_history || []),
        ].slice(0, 12)
      : activeChapter.revision_history || [];

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask(`write_ch_${chNum}`);
    setAiIsThinking(false);
    setAiStreamStatus(
      `กำลังเขียนตอนที่ ${chNum} (ลิมิต Output สูงสุด ${chapterBudget.maxOutputTokens.toLocaleString()} tok / Context ${chapterBudget.contextLimit.toLocaleString()} tok)...`
    );

    let latestText = '';
    try {
      const written = await streamNovelLlm(
        connection.llmUrl,
        {
          messages: chapterBudget.messages,
          model: connection.llmModel,
          apiKey: connection.llmApiKey,
          ...getThaiSafeSampling(draft, { grammarMode: 'prose' }),
          max_tokens: chapterBudget.maxOutputTokens,
          signal: controller.signal,
        },
        ({ visibleText, isThinking }) => {
          latestText = visibleText;
          setAiIsThinking(isThinking);
          const tokNow = estimateTextTokens(visibleText);
          setAiStreamStatus(
            isThinking
              ? `🧠 AI กำลังวางจังหวะตอนที่ ${chNum}...`
              : `✍️ กำลังเขียนตอนที่ ${chNum}... ${visibleText.length.toLocaleString()} ตัวอักษร (~${tokNow.toLocaleString()} / ${chapterBudget.maxOutputTokens.toLocaleString()} tok)`
          );
          setDraft((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              chapters: prev.chapters.map((c) =>
                c.chapter_number === chNum
                  ? {
                      ...c,
                      content: visibleText,
                      status: 'draft',
                      revision_history: baseHistory,
                      estimated_tokens: tokNow,
                      last_prompt_tokens: chapterBudget.inputTokens,
                      last_output_tokens: tokNow,
                      updated_at: new Date().toISOString(),
                    }
                  : c
              ),
            };
          });
        }
      );

      const cleanedWritten = stripLeadingChapterHeading(written) || written;
      const finalTokens = estimateTextTokens(cleanedWritten);
      const updated: NovelWriterProject = {
        ...draft,
        chapters: draft.chapters.map((c) =>
          c.chapter_number === chNum
            ? {
                ...c,
                content: cleanedWritten,
                status: 'draft',
                revision_history: baseHistory,
                estimated_tokens: finalTokens,
                last_prompt_tokens: chapterBudget.inputTokens,
                last_output_tokens: finalTokens,
                updated_at: new Date().toISOString(),
              }
            : c
        ),
      };
      await persistProject(updated, true);
      onNotify(
        `✍️ เขียนตอนที่ ${chNum} เสร็จแล้ว! (${cleanedWritten.length.toLocaleString()} ตัวอักษร, ~${finalTokens.toLocaleString()} tok) กรุณาตรวจสอบและแก้ไขจนกว่าจะพอใจครับ`,
        'success'
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (latestText.trim()) {
          const updated: NovelWriterProject = {
            ...draft,
            chapters: draft.chapters.map((c) =>
              c.chapter_number === chNum
                ? {
                    ...c,
                    content: latestText,
                    status: 'draft',
                    revision_history: baseHistory,
                    estimated_tokens: estimateTextTokens(latestText),
                    updated_at: new Date().toISOString(),
                  }
                : c
            ),
          };
          await persistProject(updated, true);
        }
      } else {
        onNotify(`เขียนตอนที่ ${chNum} ไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // AI Action 4: Revise / Polish Current Chapter per User Feedback
  // -------------------------------------------------------------------------
  const handleAiReviseChapter = async (overrideFeedback?: string) => {
    if (!draft || !activeChapter || !ensureLlmReady()) return;
    const feedback = (overrideFeedback ?? revisionInstruction).trim();
    if (!feedback) {
      onNotify('กรุณาพิมพ์คำสั่งสิ่งที่อยากให้ AI แก้ไขก่อนครับ', 'warn');
      return;
    }
    if (!activeChapter.content.trim()) {
      onNotify('ยังไม่มีเนื้อหาในตอนนี้ให้แก้ไข กรุณาสั่งเขียนตอนก่อนครับ', 'warn');
      return;
    }

    const plan = planReviseChapterContext(draft, activeChapter, feedback);
    const chNum = activeChapter.chapter_number;
    const prevContent = activeChapter.content.trim();
    const nextHistory = [
      {
        timestamp: new Date().toISOString(),
        note: `ก่อน AI แก้ไข: ${feedback.slice(0, 60)}`,
        char_count: prevContent.length,
        content: prevContent,
      },
      ...(activeChapter.revision_history || []),
    ].slice(0, 12);

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask(`revise_ch_${chNum}`);
    setAiIsThinking(false);
    setAiStreamStatus(`🪄 กำลังให้ AI แก้ไขตอนที่ ${chNum} ตามคำสั่ง...`);

    try {
      const revised = await streamNovelLlm(
        connection.llmUrl,
        {
          messages: plan.messages,
          model: connection.llmModel,
          apiKey: connection.llmApiKey,
          ...getThaiSafeSampling(draft, {
            grammarMode: 'prose',
            overrideTemp: Math.max(0.4, draft.temperature - 0.08),
          }),
          max_tokens: plan.maxOutputTokens,
          signal: controller.signal,
        },
        ({ visibleText, isThinking }) => {
          setAiIsThinking(isThinking);
          const tokNow = estimateTextTokens(visibleText);
          setAiStreamStatus(
            isThinking
              ? `🧠 AI กำลังวางแผนแก้ไขตอนที่ ${chNum}...`
              : `🪄 กำลังปรับปรุงตอนที่ ${chNum}... ${visibleText.length.toLocaleString()} ตัวอักษร (~${tokNow.toLocaleString()} / ${plan.maxOutputTokens.toLocaleString()} tok)`
          );
          setDraft((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              chapters: prev.chapters.map((c) =>
                c.chapter_number === chNum
                  ? {
                      ...c,
                      content: visibleText,
                      status: 'draft',
                      revision_history: nextHistory,
                      estimated_tokens: tokNow,
                      updated_at: new Date().toISOString(),
                    }
                  : c
              ),
            };
          });
        }
      );

      const cleanedRevised = stripLeadingChapterHeading(revised) || revised;
      const finalTok = estimateTextTokens(cleanedRevised);
      const updated: NovelWriterProject = {
        ...draft,
        chapters: draft.chapters.map((c) =>
          c.chapter_number === chNum
            ? {
                ...c,
                content: cleanedRevised,
                status: 'draft',
                revision_history: nextHistory,
                estimated_tokens: finalTok,
                last_prompt_tokens: plan.inputTokens,
                last_output_tokens: finalTok,
                updated_at: new Date().toISOString(),
              }
            : c
        ),
      };
      await persistProject(updated, true);
      setRevisionInstruction('');
      onNotify(
        `🪄 แก้ไขตอนที่ ${chNum} เรียบร้อยแล้ว! (เวอร์ชันเดิมถูกเก็บไว้ใน "ประวัติเวอร์ชัน" ย้อนกลับได้ตลอด)`,
        'success'
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(`แก้ไขตอนที่ ${chNum} ไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // AI Action 4B: One-Click Clean Foreign Language Artifacts -> 100% Thai
  // -------------------------------------------------------------------------
  const handleAiCleanForeignLanguage = async () => {
    if (!draft || !activeChapter || !ensureLlmReady()) return;
    if (!activeChapter.content.trim()) return;

    const wasApproved = activeChapter.status === 'approved';
    if (
      wasApproved &&
      !window.confirm(
        `ตอนที่ ${activeChapter.chapter_number} ถูกอนุมัติล็อกไว้แล้ว ต้องการปลดล็อกและให้ AI ล้างคำต่างภาษาเป็นไทยล้วน 100% ใช่ไหม?`
      )
    ) {
      return;
    }

    const report = detectForeignLanguageArtifacts(activeChapter.content);
    if (report.totalMatches === 0) {
      onNotify('ไม่พบคำภาษาอื่นปนในตอนนี้แล้วครับ', 'success');
      return;
    }

    const forcedStrictProject: NovelWriterProject = {
      ...draft,
      strict_thai_lock: true,
      reasoning_effort: 'off',
    };
    const plan = buildCleanForeignLanguagePlan(forcedStrictProject, activeChapter, report);
    const chNum = activeChapter.chapter_number;
    const prevContent = activeChapter.content.trim();
    const nextHistory = [
      {
        timestamp: new Date().toISOString(),
        note: `ก่อนล้างคำต่างภาษา (${report.totalMatches} จุด)`,
        char_count: prevContent.length,
        content: prevContent,
      },
      ...(activeChapter.revision_history || []),
    ].slice(0, 12);

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask(`clean_lang_${chNum}`);
    setAiIsThinking(false);
    setAiStreamStatus(
      `🧹 กำลังล้างคำต่างภาษา ${report.totalMatches} จุดในตอนที่ ${chNum} เป็นภาษาไทยล้วน 100%...`
    );

    try {
      const cleaned = await streamNovelLlm(
        connection.llmUrl,
        {
          messages: plan.messages,
          model: connection.llmModel,
          apiKey: connection.llmApiKey,
          ...getThaiSafeSampling(forcedStrictProject, {
            grammarMode: 'prose',
            overrideTemp: 0.3,
            overrideReasoning: 'off',
          }),
          max_tokens: plan.maxOutputTokens,
          signal: controller.signal,
        },
        ({ visibleText }) => {
          const tokNow = estimateTextTokens(visibleText);
          setAiStreamStatus(
            `🧹 กำลังล้างคำต่างภาษาตอนที่ ${chNum}... ${visibleText.length.toLocaleString()} ตัวอักษร (~${tokNow.toLocaleString()} tok)`
          );
          setDraft((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              chapters: prev.chapters.map((c) =>
                c.chapter_number === chNum
                  ? {
                      ...c,
                      content: visibleText,
                      status: 'draft',
                      revision_history: nextHistory,
                      estimated_tokens: tokNow,
                      updated_at: new Date().toISOString(),
                    }
                  : c
              ),
            };
          });
        }
      );

      const finalClean = stripLeadingChapterHeading(cleaned) || cleaned;
      const finalTok = estimateTextTokens(finalClean);
      const afterReport = detectForeignLanguageArtifacts(finalClean);
      const updated: NovelWriterProject = {
        ...draft,
        chapters: draft.chapters.map((c) =>
          c.chapter_number === chNum
            ? {
                ...c,
                content: finalClean,
                status: 'draft',
                revision_history: nextHistory,
                estimated_tokens: finalTok,
                last_prompt_tokens: plan.inputTokens,
                last_output_tokens: finalTok,
                updated_at: new Date().toISOString(),
              }
            : c
        ),
      };
      await persistProject(updated, true);
      onNotify(
        afterReport.totalMatches === 0
          ? `✨ ล้างคำต่างภาษาในตอนที่ ${chNum} สำเร็จ! ตอนนี้เป็นภาษาไทยล้วน 100% แล้ว (กดอนุมัติอีกครั้งเพื่ออัปเดตความจำต่อเนื่อง)`
          : `🧹 ล้างคำต่างภาษาแล้ว (ลดจาก ${report.totalMatches} เหลือ ${afterReport.totalMatches} จุด)`,
        afterReport.totalMatches === 0 ? 'success' : 'info'
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(`ล้างคำต่างภาษาไม่สำเร็จ: ${err?.message}`, 'warn');
      }
    } finally {
      abortRef.current = null;
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // AI Action 5: Summarize Continuity Memory & Approve Chapter
  // -------------------------------------------------------------------------
  const generateContinuitySummary = async (
    projectObj: NovelWriterProject,
    chapterObj: NovelWriterChapter
  ): Promise<string> => {
    const messages = buildContinuitySummaryMessages(projectObj, chapterObj);
    const inputTok = estimateMessagesTokens(messages);
    const maxOut = Math.max(256, Math.min(520, projectObj.context_limit_tokens - inputTok - 256));
    const summary = await streamNovelLlm(connection.llmUrl, {
      messages,
      model: connection.llmModel,
      apiKey: connection.llmApiKey,
      ...getThaiSafeSampling(projectObj, {
        grammarMode: 'prose',
        overrideTemp: 0.25,
        overrideReasoning: 'off',
      }),
      max_tokens: maxOut,
    });
    return summary.trim();
  };

  const handleRefreshContinuityOnly = async () => {
    if (!draft || !activeChapter || !ensureLlmReady()) return;
    if (!activeChapter.content.trim()) {
      onNotify('ยังไม่มีเนื้อหาในตอนนี้สำหรับสรุปความจำครับ', 'warn');
      return;
    }
    setAiBusyTask('summarize');
    setAiStreamStatus(`กำลังสรุปความจำต่อเนื่องของตอนที่ ${activeChapter.chapter_number}...`);
    try {
      const summary = await generateContinuitySummary(draft, activeChapter);
      const updated: NovelWriterProject = {
        ...draft,
        chapters: draft.chapters.map((c) =>
          c.chapter_number === activeChapter.chapter_number
            ? { ...c, continuity_summary: summary, updated_at: new Date().toISOString() }
            : c
        ),
      };
      await persistProject(updated, true);
      onNotify(`🧠 สรุปความจำต่อเนื่องของตอนที่ ${activeChapter.chapter_number} แล้ว!`, 'success');
    } catch (err: any) {
      onNotify(`สรุปความจำไม่สำเร็จ: ${err?.message}`, 'warn');
    } finally {
      setAiBusyTask(null);
      setAiStreamStatus('');
    }
  };

  const handleApproveChapter = async () => {
    if (!draft || !activeChapter) return;
    if (!activeChapter.content.trim()) {
      onNotify('กรุณาเขียนเนื้อหาของตอนนี้ก่อนกดอนุมัติครับ', 'warn');
      return;
    }

    const chNum = activeChapter.chapter_number;
    let summary = activeChapter.continuity_summary?.trim() || '';

    // Auto-generate continuity memory from the final edited text if LLM is available
    if (connection.llmUrl && !aiBusyTask) {
      setAiBusyTask('approve_summarize');
      setAiStreamStatus(
        `กำลังสรุปความจำต่อเนื่องจากตอนที่ ${chNum} ฉบับที่ตรวจแก้แล้ว เพื่อส่งต่อให้ตอนที่ ${chNum + 1}...`
      );
      try {
        summary = await generateContinuitySummary(draft, activeChapter);
      } catch {
        // Non-fatal fallback: keep existing or guide summary
        summary = summary || activeChapter.guide_summary || activeChapter.content.slice(0, 300);
      } finally {
        setAiBusyTask(null);
        setAiStreamStatus('');
      }
    } else if (!summary) {
      summary = activeChapter.guide_summary || activeChapter.content.slice(0, 300);
    }

    const updated: NovelWriterProject = {
      ...draft,
      chapters: draft.chapters.map((c) =>
        c.chapter_number === chNum
          ? {
              ...c,
              status: 'approved',
              continuity_summary: summary,
              estimated_tokens: estimateTextTokens(c.content),
              updated_at: new Date().toISOString(),
            }
          : c
      ),
    };
    await persistProject(updated, true);
    onNotify(
      `✅ อนุมัติตอนที่ ${chNum} และอัปเดตความจำต่อเนื่องเรียบร้อย! พร้อมเขียนตอนที่ ${chNum + 1} ต่อได้เลยครับ`,
      'success'
    );
  };

  const handleUnlockChapter = async () => {
    if (!draft || !activeChapter) return;
    const chNum = activeChapter.chapter_number;
    const updated: NovelWriterProject = {
      ...draft,
      chapters: draft.chapters.map((c) =>
        c.chapter_number === chNum
          ? { ...c, status: 'draft', updated_at: new Date().toISOString() }
          : c
      ),
    };
    await persistProject(updated, true);
    onNotify(`ปลดล็อกตอนที่ ${chNum} เพื่อกลับมาแก้ไขแล้ว`, 'info');
  };

  // -------------------------------------------------------------------------
  // AI Action 6: Batch Auto-Write Selected Chapters (+ Optional Auto-Approve)
  // -------------------------------------------------------------------------
  const toggleBatchChapter = (chapterNumber: number) => {
    setBatchSelectedChapters((prev) =>
      prev.includes(chapterNumber)
        ? prev.filter((n) => n !== chapterNumber)
        : [...prev, chapterNumber].sort((a, b) => a - b)
    );
  };

  const handleSelectUnwrittenChapters = () => {
    if (!draft) return;
    const unwritten = sortedChapters
      .filter((c) => !c.content.trim())
      .map((c) => c.chapter_number);
    if (unwritten.length === 0) {
      onNotify('ทุกตอนมีเนื้อหาเขียนไว้หมดแล้วครับ', 'info');
      return;
    }
    setBatchSelectedChapters(unwritten);
  };

  const handleAiBatchWriteChapters = async () => {
    if (!draft || !ensureLlmReady()) return;
    const queue = Array.from(new Set(batchSelectedChapters))
      .filter((n) => draft.chapters.some((c) => c.chapter_number === n))
      .sort((a, b) => a - b);

    if (queue.length === 0) {
      onNotify('กรุณาติ๊กเลือกอย่างน้อย 1 ตอนในสารบัญตอนก่อนครับ', 'warn');
      return;
    }

    const existingWritten = queue.filter((n) => {
      const ch = draft.chapters.find((c) => c.chapter_number === n);
      return Boolean(ch && ch.content.trim().length > 0);
    });
    if (
      existingWritten.length > 0 &&
      !window.confirm(
        `มี ${existingWritten.length} ตอนที่เขียนไว้แล้วอยู่ในรายการที่ติ๊ก (ตอนที่ ${existingWritten.join(', ')})\nระบบจะสำรองฉบับเดิมไว้ในประวัติเวอร์ชันแล้วให้ AI เขียนใหม่ทับ ต้องการดำเนินการต่อไหม?`
      )
    ) {
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyTask('batch_write');
    setAiIsThinking(false);

    let workingProject: NovelWriterProject = dirty
      ? (await persistProject(draft, true)) || draft
      : draft;
    let completedCount = 0;

    try {
      for (let idx = 0; idx < queue.length; idx++) {
        if (controller.signal.aborted) break;
        const chNum = queue[idx];
        const targetCh = workingProject.chapters.find((c) => c.chapter_number === chNum);
        if (!targetCh) continue;

        setSelectedChapterNum(chNum);
        setBatchProgress({ current: idx + 1, total: queue.length, chapterNum: chNum });

        const plan = planChapterContext(workingProject, chNum, extraChapterPrompt);
        const prevContent = targetCh.content.trim();
        const baseHistory = prevContent
          ? [
              {
                timestamp: new Date().toISOString(),
                note: 'สำรองก่อน AI เขียนอัตโนมัติต่อเนื่อง',
                char_count: prevContent.length,
                content: prevContent,
              },
              ...(targetCh.revision_history || []),
            ].slice(0, 12)
          : targetCh.revision_history || [];

        setAiStreamStatus(
          `⚡ เขียนต่อเนื่อง (${idx + 1}/${queue.length}) — กำลังเขียนตอนที่ ${chNum}: ${targetCh.title}...`
        );

        let latestText = '';
        try {
          const written = await streamNovelLlm(
            connection.llmUrl,
            {
              messages: plan.messages,
              model: connection.llmModel,
              apiKey: connection.llmApiKey,
              ...getThaiSafeSampling(workingProject, { grammarMode: 'prose' }),
              max_tokens: plan.maxOutputTokens,
              signal: controller.signal,
            },
            ({ visibleText, isThinking }) => {
              latestText = visibleText;
              setAiIsThinking(isThinking);
              const tokNow = estimateTextTokens(visibleText);
              setAiStreamStatus(
                isThinking
                  ? `🧠 (${idx + 1}/${queue.length}) AI กำลังวางจังหวะตอนที่ ${chNum}...`
                  : `⚡ (${idx + 1}/${queue.length}) กำลังเขียนตอนที่ ${chNum}... ${visibleText.length.toLocaleString()} ตัวอักษร (~${tokNow.toLocaleString()} / ${plan.maxOutputTokens.toLocaleString()} tok)`
              );
              setDraft((prev) => {
                if (!prev || prev.slug !== workingProject.slug) return prev;
                return {
                  ...prev,
                  chapters: prev.chapters.map((c) =>
                    c.chapter_number === chNum
                      ? {
                          ...c,
                          content: visibleText,
                          status: 'draft',
                          revision_history: baseHistory,
                          estimated_tokens: tokNow,
                          last_prompt_tokens: plan.inputTokens,
                          last_output_tokens: tokNow,
                          updated_at: new Date().toISOString(),
                        }
                      : c
                  ),
                };
              });
            }
          );

          const cleanedWritten = stripLeadingChapterHeading(written) || written;
          const finalTokens = estimateTextTokens(cleanedWritten);
          let updatedChapter: NovelWriterChapter = {
            ...targetCh,
            content: cleanedWritten,
            status: 'draft',
            revision_history: baseHistory,
            estimated_tokens: finalTokens,
            last_prompt_tokens: plan.inputTokens,
            last_output_tokens: finalTokens,
            updated_at: new Date().toISOString(),
          };

          workingProject = {
            ...workingProject,
            chapters: workingProject.chapters.map((c) =>
              c.chapter_number === chNum ? updatedChapter : c
            ),
          };

          if (batchAutoApprove && !controller.signal.aborted) {
            setAiIsThinking(false);
            setAiStreamStatus(
              `🧠 (${idx + 1}/${queue.length}) สรุปความจำต่อเนื่องตอนที่ ${chNum} + Auto-Approve...`
            );
            let summary = updatedChapter.continuity_summary?.trim() || '';
            try {
              summary = await generateContinuitySummary(workingProject, updatedChapter);
            } catch {
              summary =
                summary || updatedChapter.guide_summary || cleanedWritten.slice(0, 300);
            }
            updatedChapter = {
              ...updatedChapter,
              status: 'approved',
              continuity_summary: summary,
              updated_at: new Date().toISOString(),
            };
            workingProject = {
              ...workingProject,
              chapters: workingProject.chapters.map((c) =>
                c.chapter_number === chNum ? updatedChapter : c
              ),
            };
          }

          const saved = await persistProject(workingProject, true);
          if (saved) workingProject = saved;
          completedCount += 1;
          setBatchSelectedChapters((prev) => prev.filter((n) => n !== chNum));
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            if (latestText.trim()) {
              workingProject = {
                ...workingProject,
                chapters: workingProject.chapters.map((c) =>
                  c.chapter_number === chNum
                    ? {
                        ...c,
                        content: latestText,
                        status: 'draft',
                        revision_history: baseHistory,
                        estimated_tokens: estimateTextTokens(latestText),
                        updated_at: new Date().toISOString(),
                      }
                    : c
                ),
              };
              await persistProject(workingProject, true);
            }
            break;
          }
          throw err;
        }
      }

      if (completedCount > 0) {
        onNotify(
          batchAutoApprove
            ? `⚡ เขียนต่อเนื่อง + Auto-Approve เสร็จแล้ว ${completedCount}/${queue.length} ตอน! สามารถเปิดอ่านและกดปลดล็อกแก้ไขตอนไหนก็ได้ครับ`
            : `⚡ เขียนต่อเนื่องเสร็จแล้ว ${completedCount}/${queue.length} ตอน! สามารถเปิดอ่านและตรวจแก้ได้เลยครับ`,
          'success'
        );
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onNotify(
          `เขียนต่อเนื่องหยุดกลางทาง (เสร็จแล้ว ${completedCount}/${queue.length} ตอน): ${err?.message}`,
          'warn'
        );
      }
    } finally {
      abortRef.current = null;
      setBatchProgress(null);
      setAiBusyTask(null);
      setAiIsThinking(false);
      setAiStreamStatus('');
    }
  };

  // -------------------------------------------------------------------------
  // Export & Send to Storyboard Studio
  // -------------------------------------------------------------------------
  const handleExportNovel = (ext: 'md' | 'txt', onlyApproved = false) => {
    if (!draft) return;
    const text = compileNovelForExport(draft, onlyApproved);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.slug}${onlyApproved ? '_approved' : ''}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`ดาวน์โหลดนิยาย "${a.download}" แล้ว!`, 'success');
  };

  const handleSendToStoryboard = async () => {
    if (!draft) return;
    const approvedChapters = draft.chapters.filter(
      (c) => c.status === 'approved' && c.content.trim().length > 0
    );
    const unapprovedDrafts = draft.chapters.filter(
      (c) => c.status !== 'approved' && c.content.trim().length > 0
    );
    const writtenCount = approvedChapters.length + unapprovedDrafts.length;

    if (writtenCount === 0) {
      onNotify('กรุณาเขียนนิยายอย่างน้อย 1 ตอนก่อนส่งเข้า AI Novel Storyboard Studio ครับ', 'warn');
      return;
    }

    let onlyApproved = true;
    if (approvedChapters.length === 0) {
      if (
        !window.confirm(
          `ยังไม่มีตอนที่กดอนุมัติ (มีร่างที่เขียนไว้ ${unapprovedDrafts.length} ตอน) ต้องการส่งร่างทั้ง ${unapprovedDrafts.length} ตอนเข้า Storyboard เลยไหม?`
        )
      ) {
        return;
      }
      onlyApproved = false;
    } else if (unapprovedDrafts.length > 0) {
      onNotify(
        `ส่งเฉพาะ ${approvedChapters.length} ตอนที่อนุมัติแล้วเข้า Storyboard (ข้ามร่างที่ยังไม่อนุมัติ ${unapprovedDrafts.length} ตอนอัตโนมัติ)`,
        'info'
      );
    }

    setSendingToStoryboard(true);
    try {
      const saved = dirty ? (await persistProject(draft, true)) || draft : draft;
      const md = compileNovelForStoryboard(saved, onlyApproved);
      if (!md.trim()) {
        onNotify('ไม่พบเนื้อหาตอนที่พร้อมส่งเข้า Storyboard ครับ', 'warn');
        return;
      }
      await onSendNovelToStoryboard(saved, md);
    } finally {
      setSendingToStoryboard(false);
    }
  };

  // -------------------------------------------------------------------------
  // Chapter Helper Mutations
  // -------------------------------------------------------------------------
  const updateChapterField = (
    chapterNumber: number,
    patch: Partial<NovelWriterChapter>
  ) => {
    updateDraft((prev) => ({
      ...prev,
      chapters: prev.chapters.map((c) =>
        c.chapter_number === chapterNumber
          ? { ...c, ...patch, updated_at: new Date().toISOString() }
          : c
      ),
    }));
  };

  const handleAddManualChapter = () => {
    if (!draft) return;
    const maxNum = draft.chapters.reduce((m, c) => Math.max(m, c.chapter_number), 0);
    const nextNum = maxNum + 1;
    const customTitle = window.prompt(
      `เพิ่มตอนใหม่ท้ายเรื่อง (ตอนที่ ${nextNum})\nตั้งชื่อตอนใหม่ (เว้นว่างเพื่อใช้ "ตอนที่ ${nextNum}"):`,
      ''
    );
    if (customTitle === null) return;
    const nextCh = createEmptyChapter(nextNum);
    if (customTitle.trim()) {
      nextCh.title = customTitle.trim();
    }
    updateDraft((prev) => ({
      ...prev,
      target_chapters: Math.max(prev.target_chapters, nextCh.chapter_number),
      chapters: [...prev.chapters, nextCh],
    }));
    setSelectedChapterNum(nextCh.chapter_number);
  };

  const handleInsertChapterAfter = async (afterChapterNumber: number) => {
    if (!draft) return;
    if (aiBusyTask) {
      onNotify('กรุณารอให้ AI ทำงานเสร็จหรือกดหยุดก่อนแทรกตอนใหม่ครับ', 'warn');
      return;
    }
    const insertNum = afterChapterNumber + 1;
    const customTitle = window.prompt(
      `แทรกตอนใหม่หลังตอนที่ ${afterChapterNumber} (จะกลายเป็นตอนที่ ${insertNum} และเลื่อนตอนถัดไปขึ้น +1 อัตโนมัติ)\nตั้งชื่อตอนใหม่ (เว้นว่างได้):`,
      ''
    );
    if (customTitle === null) return;

    const shifted = [...draft.chapters]
      .sort((a, b) => a.chapter_number - b.chapter_number)
      .map((c) => {
        if (c.chapter_number > afterChapterNumber) {
          const nextNum = c.chapter_number + 1;
          const isGenericTitle = new RegExp(`^ตอนที่\\s*${c.chapter_number}$`).test(
            (c.title || '').trim()
          );
          return {
            ...c,
            chapter_number: nextNum,
            title: isGenericTitle ? `ตอนที่ ${nextNum}` : c.title,
          };
        }
        return c;
      });

    const inserted = createEmptyChapter(insertNum);
    inserted.title = customTitle.trim() || `ตอนเสริม (หลังตอนที่ ${afterChapterNumber})`;

    const nextChapters = [...shifted, inserted].sort(
      (a, b) => a.chapter_number - b.chapter_number
    );
    const updated: NovelWriterProject = {
      ...draft,
      target_chapters: Math.max(draft.target_chapters, nextChapters.length),
      chapters: nextChapters,
    };

    setBatchSelectedChapters((prev) =>
      prev.map((n) => (n > afterChapterNumber ? n + 1 : n))
    );
    setSelectedChapterNum(insertNum);
    await persistProject(updated, true);
    onNotify(
      `➕ แทรกตอนที่ ${insertNum} "${inserted.title}" และเลื่อนเลขตอนถัดไปให้อัตโนมัติแล้ว!`,
      'success'
    );
  };

  const handleDeleteChapter = (chapterNumber: number) => {
    if (!draft) return;
    if (!window.confirm(`ต้องการลบตอนที่ ${chapterNumber} ออกจากไกด์ใช่ไหม?`)) return;
    updateDraft((prev) => {
      const filtered = prev.chapters
        .filter((c) => c.chapter_number !== chapterNumber)
        .sort((a, b) => a.chapter_number - b.chapter_number)
        .map((c, idx) => ({ ...c, chapter_number: idx + 1 }));
      return { ...prev, chapters: filtered };
    });
  };

  const handleClearAllChapters = async () => {
    if (!draft || draft.chapters.length === 0) return;
    const writtenCount = draft.chapters.filter((c) => c.content.trim().length > 0).length;
    const extraWarn =
      writtenCount > 0 ? `\n(รวมถึงเนื้อหาที่เขียนแล้ว ${writtenCount} ตอน จะถูกลบออกทั้งหมด)` : '';
    if (
      !window.confirm(
        `ต้องการล้างไกด์และตอนทั้งหมด (${draft.chapters.length} ตอน) ของเรื่อง "${draft.title}" เพื่อเริ่มใหม่ใช่ไหม?${extraWarn}`
      )
    ) {
      return;
    }
    const updated: NovelWriterProject = { ...draft, chapters: [] };
    setSelectedChapterNum(1);
    await persistProject(updated, true);
    onNotify('🗑️ ล้างไกด์และตอนเก่าทั้งหมดเรียบร้อยแล้ว พร้อมเริ่มเขียนไกด์ใหม่', 'info');
  };

  const handleClearAllCharacters = async () => {
    if (!draft || draft.characters.length === 0) return;
    if (
      !window.confirm(
        `ต้องการล้างตัวละครทั้งหมด (${draft.characters.length} ตัว) ของเรื่อง "${draft.title}" ใช่ไหม?`
      )
    ) {
      return;
    }
    const updated: NovelWriterProject = { ...draft, characters: [] };
    await persistProject(updated, true);
    onNotify('🗑️ ล้างตัวละครทั้งหมดเรียบร้อยแล้ว', 'info');
  };

  const hasMismatchedOldChapters = useMemo(() => {
    if (!draft || draft.chapters.length === 0 || draft.characters.length === 0) return false;
    const currentIds = new Set(draft.characters.map((c) => c.id));
    const chaptersWithRefs = draft.chapters.filter(
      (ch) => Array.isArray(ch.featured_character_ids) && ch.featured_character_ids.length > 0
    );
    if (chaptersWithRefs.length === 0) return false;
    return chaptersWithRefs.every((ch) =>
      ch.featured_character_ids.every((id) => !currentIds.has(id))
    );
  }, [draft]);

  // Stats
  const approvedCount = sortedChapters.filter((c) => c.status === 'approved').length;
  const draftedCount = sortedChapters.filter((c) => c.content.trim().length > 0).length;
  const totalWrittenChars = sortedChapters.reduce((sum, c) => sum + c.content.trim().length, 0);

  return (
    <div className="bg-studio-900 border border-studio-800 rounded-2xl p-5 shadow-lg space-y-5">
      {/* Top Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-studio-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center space-x-2">
            <Feather className="w-5 h-5 text-emerald-400" />
            <span>AI Novel Writer Studio — แต่งนิยายหลายตอนด้วย AI (คุมลิมิต Context ต่อตอน)</span>
          </h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Step 1 เรื่องย่อ → Step 2 ออกแบบตัวละคร &amp; นิสัยใจคอ → Step 3 เขียนไกด์รายตอน → Step 4 เขียนทีละตอน + ตรวจแก้จนพอใจแล้วค่อยไปตอนต่อไป
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSlug}
            onChange={(e) => handleSwitchProject(e.target.value)}
            className="bg-studio-950 border border-studio-700 rounded-lg px-3 py-1.5 text-xs text-white max-w-[280px]"
            title="สลับนิยายที่เขียนค้างไว้ได้ตลอดเวลา (ระบบบันทึกอัตโนมัติให้ก่อนสลับ)"
          >
            {projects.length === 0 && <option value="">ยังไม่มีเรื่องนิยาย</option>}
            {projects.map((p) => {
              const written = p.chapters.filter((c) => c.content.trim().length > 0).length;
              const total = p.chapters.length || p.target_chapters;
              return (
                <option key={p.slug} value={p.slug}>
                  ✍️ {p.title} (เขียนแล้ว {written}/{total} ตอน)
                </option>
              );
            })}
          </select>

          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>สร้างเรื่องใหม่</span>
          </button>

          {draft && (
            <>
              <button
                type="button"
                onClick={() => persistProject(draft, false)}
                disabled={saving}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition border ${
                  dirty
                    ? 'bg-amber-600 hover:bg-amber-500 text-white border-amber-400/50 animate-pulse'
                    : 'bg-studio-800 hover:bg-studio-700 text-gray-200 border-studio-700'
                }`}
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{dirty ? 'บันทึก (ยังไม่เซฟ)' : 'บันทึกแล้ว'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleExportNovel('md', false)}
                disabled={draftedCount === 0}
                className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 disabled:opacity-40 text-gray-200 text-xs flex items-center space-x-1 border border-studio-700"
                title="ส่งออกนิยายทุกตอนที่เขียนแล้วเป็นไฟล์ .md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.MD</span>
              </button>

              <button
                type="button"
                onClick={handleSendToStoryboard}
                disabled={sendingToStoryboard || draftedCount === 0}
                className="px-3 py-1.5 rounded-lg bg-fuchsia-600/20 hover:bg-fuchsia-600/35 disabled:opacity-40 text-fuchsia-200 border border-fuchsia-500/40 text-xs font-semibold flex items-center space-x-1.5 transition"
                title={
                  approvedCount > 0
                    ? `ส่งเฉพาะ ${approvedCount} ตอนที่อนุมัติแล้วเข้า Storyboard Studio (ไม่ดึงเรื่องย่อและร่างที่ยังไม่อนุมัติไปปน)`
                    : 'ส่งตอนที่เขียนแล้วเข้าแท็บ AI Novel Storyboard Studio เพื่อสร้างภาพตัวละครและสตอรี่บอร์ดต่อ'
                }
              >
                {sendingToStoryboard ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  ส่งเข้า Storyboard{approvedCount > 0 ? ` (${approvedCount} ตอนอนุมัติ)` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDeleteProject}
                className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-rose-900/70 text-gray-400 hover:text-rose-200 text-xs"
                title="ลบเรื่องนี้"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => loadProjects()}
            disabled={loadingProjects}
            className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-xs"
            title="รีเฟรชรายการนิยาย"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Qwen4 Connection + Context Limit Bar */}
      <div className="bg-studio-950/80 border border-studio-800 rounded-xl px-4 py-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                connection.isLlmConnected
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}
              title={connection.llmModel || undefined}
            >
              🧠 AI / LLM:{' '}
              {connection.isLlmConnected
                ? connection.llmProviderMode === 'ollama_local'
                  ? formatOllamaModelLabel(connection.llmModel)
                  : `${connection.llmModel || 'Online'}`
                : 'Offline (เช็ก Settings หรือเปิด Colab)'}
            </span>

            {draft && (
              <span className="px-2.5 py-1 rounded-lg border bg-cyan-500/10 border-cyan-500/30 text-cyan-200 font-medium flex items-center space-x-1.5">
                <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  Context Limit: <strong>{draft.context_limit_tokens.toLocaleString()}</strong> tok
                </span>
                <span className="text-[10px] text-cyan-300/80">
                  (
                  {draft.context_limit_source === 'auto_detected'
                    ? 'ตรวจจับอัตโนมัติ'
                    : draft.context_limit_source === 'manual'
                    ? 'ตั้งค่าเอง'
                    : 'ค่ามาตรฐานโมเดล'}
                  )
                </span>
              </span>
            )}

            {draft && draft.language !== 'en' && draft.strict_thai_lock !== false && (
              <span
                className="px-2.5 py-1 rounded-lg border bg-emerald-500/10 border-emerald-500/35 text-emerald-300 font-medium flex items-center space-x-1"
                title="เปิดล็อกภาษาไทย 100% (GBNF Grammar + Thai-safe Sampler) ป้องกันจีน/อังกฤษ/เวียดนาม/รัสเซียหลุดปน"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>ไทยล้วน 100%</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => detectContextLimit(true, false)}
              disabled={detectingCtx}
              className="px-2 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-cyan-300 flex items-center space-x-1"
              title="อ่านค่า n_ctx จริงจาก LLM server /props หรือโมเดลที่เชื่อมต่ออยู่"
            >
              <RefreshCw className={`w-3 h-3 ${detectingCtx ? 'animate-spin' : ''}`} />
              <span>ตรวจจับ Context</span>
            </button>

            <button
              type="button"
              onClick={onRefreshConnection}
              className="text-[11px] text-gray-400 hover:text-white underline"
            >
              เช็กการเชื่อมต่อ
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
                className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-cyan-100 max-w-[200px]"
              >
                {OPENROUTER_PRESET_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}

            {draft && (
              <button
                type="button"
                onClick={() => setShowAdvancedLlm((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-gray-300 flex items-center space-x-1"
              >
                <Sliders className="w-3 h-3 text-emerald-400" />
                <span>ตั้งค่า Context &amp; AI</span>
                {showAdvancedLlm ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Context & AI Parameters */}
        {draft && showAdvancedLlm && (
          <div className="pt-2.5 border-t border-studio-800 grid grid-cols-1 md:grid-cols-4 gap-3 text-[11px]">
            <div className="space-y-1">
              <label className="text-gray-400 block font-medium">
                ลิมิต Context ต่อครั้ง (Tokens)
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={
                    CONTEXT_PRESETS.includes(draft.context_limit_tokens)
                      ? draft.context_limit_tokens
                      : 'custom'
                  }
                  onChange={(e) => {
                    if (e.target.value === 'custom') return;
                    updateDraft((p) => ({
                      ...p,
                      context_limit_tokens: Number(e.target.value),
                      context_limit_source: 'manual',
                    }));
                  }}
                  className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white flex-1"
                >
                  {CONTEXT_PRESETS.map((v) => (
                    <option key={v} value={v}>
                      {v.toLocaleString()} tokens
                    </option>
                  ))}
                  {!CONTEXT_PRESETS.includes(draft.context_limit_tokens) && (
                    <option value="custom">
                      {draft.context_limit_tokens.toLocaleString()} (Custom)
                    </option>
                  )}
                </select>
                <input
                  type="number"
                  min={2048}
                  max={131072}
                  step={512}
                  value={draft.context_limit_tokens}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      context_limit_tokens: Math.max(2048, Number(e.target.value) || 8192),
                      context_limit_source: 'manual',
                    }))
                  }
                  className="w-20 bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white"
                />
              </div>
              {ctxDetectedInfo && (
                <p className="text-[10px] text-cyan-400/80">ตรวจพบล่าสุด: {ctxDetectedInfo}</p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-gray-400 block font-medium">
                ใช้พื้นที่เขียนต่อตอน: {Math.round(draft.target_output_ratio * 100)}% ของพื้นที่ว่าง
              </label>
              <input
                type="range"
                min={0.5}
                max={0.95}
                step={0.05}
                value={draft.target_output_ratio}
                onChange={(e) =>
                  updateDraft((p) => ({
                    ...p,
                    target_output_ratio: Number(e.target.value),
                  }))
                }
                className="w-full accent-emerald-500"
              />
              <p className="text-[10px] text-gray-500">
                ยิ่งสูงยิ่งเขียนยาว แต่ระบบล็อกไม่ให้เกิน Context Limit เสมอ
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-gray-400 block font-medium">
                ความคิดสร้างสรรค์ (Temperature): {draft.temperature.toFixed(2)}
              </label>
              <input
                type="range"
                min={0.3}
                max={1.15}
                step={0.05}
                value={draft.temperature}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, temperature: Number(e.target.value) }))
                }
                className="w-full accent-emerald-500"
              />
              <p className="text-[10px] text-gray-500">
                แนะนำ 0.60–0.70 สำหรับภาษาไทยล้วนที่นิ่ง ไม่หลุดภาษาอื่น
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-gray-400 block font-medium">โหมดคิด AI (Reasoning)</label>
              <select
                value={draft.reasoning_effort}
                onChange={(e) =>
                  updateDraft((p) => ({
                    ...p,
                    reasoning_effort: e.target.value as NovelWriterReasoningEffort,
                  }))
                }
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-white"
              >
                <option value="off">ปิด Think (แนะนำ — เก็บ Context 100% ไว้เขียนนิยาย)</option>
                <option value="low">Low Think (กันงบคิด 700 tok)</option>
                <option value="medium">Medium Think (กันงบคิด 1,400 tok)</option>
              </select>
              <p className="text-[10px] text-gray-500">
                ปิด Think ทำให้ตอนยาวขึ้นและเปิดใช้งาน GBNF ล็อกไทย 100% ได้เต็มที่
              </p>
            </div>

            {draft.language !== 'en' && (
              <div className="md:col-span-4 pt-2 border-t border-studio-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-emerald-300 flex items-center space-x-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>ล็อกภาษาไทยล้วน 100% (Strict Thai Lock)</span>
                  </div>
                  <p className="text-[10px] text-gray-400">
                    {draft.strict_thai_lock !== false
                      ? connection.llmProviderMode === 'openrouter' || connection.llmProviderMode === 'ollama_local'
                        ? 'เปิดอยู่ — บังคับ Prompt ไทยล้วน + ปิด frequency_penalty (GBNF Token Lock ทำงานเต็ม 100% บน Qwen4 Colab)'
                        : draft.reasoning_effort !== 'off'
                        ? 'เปิดอยู่ — แนะนำตั้ง "โหมดคิด AI" เป็น ปิด Think เพื่อให้ GBNF Grammar ล็อกระดับ Token ทำงานเต็ม 100%'
                        : 'เปิดอยู่ — บังคับระดับ Token (GBNF Grammar) บน Qwen4 ห้ามจีน อังกฤษ เวียดนาม รัสเซีย หลุดออกมาแม้แต่ตัวเดียว + ปิด frequency_penalty'
                      : 'ปิดอยู่ — อนุญาตให้โมเดลใช้คำภาษาอังกฤษหรือชื่อเฉพาะทับศัพท์ได้ (ยังคงใช้ min_p/top_k และปิด frequency_penalty เพื่อลดการหลุดภาษาจีน/เวียดนาม)'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.strict_thai_lock !== false}
                  onClick={() =>
                    updateDraft((p) => ({
                      ...p,
                      strict_thai_lock: p.strict_thai_lock === false ? true : false,
                    }))
                  }
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center space-x-2 transition shrink-0 ${
                    draft.strict_thai_lock !== false
                      ? 'bg-emerald-600/25 border-emerald-400/60 text-emerald-200 hover:bg-emerald-600/35'
                      : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-white'
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      draft.strict_thai_lock !== false ? 'bg-emerald-400' : 'bg-gray-600'
                    }`}
                  />
                  <span>{draft.strict_thai_lock !== false ? 'เปิดล็อกไทย 100%' : 'ปิดอยู่'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live AI Generation Banner */}
      {aiBusyTask && (
        <div className="bg-emerald-950/60 border border-emerald-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5 text-xs text-emerald-200">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
            <div>
              <div className="font-semibold flex items-center space-x-2">
                <span>{aiStreamStatus || 'AI กำลังทำงาน...'}</span>
                {aiIsThinking && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 text-[10px]">
                    Thinking
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={cancelAiTask}
            className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center space-x-1"
          >
            <Square className="w-3 h-3" />
            <span>หยุดเขียน</span>
          </button>
        </div>
      )}

      {/* Create New Novel Modal / Initial Form */}
      {(showNewForm || projects.length === 0) && (
        <div
          className={
            projects.length > 0
              ? 'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4'
              : ''
          }
          onClick={(e) => {
            if (projects.length > 0 && e.target === e.currentTarget && !creating) {
              setShowNewForm(false);
            }
          }}
        >
        <form
          onSubmit={handleCreateProject}
          className={`bg-studio-950 border border-emerald-500/50 rounded-2xl p-5 space-y-4 shadow-2xl ${
            projects.length > 0 ? 'w-full max-w-2xl' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-emerald-300 flex items-center space-x-2">
              <Feather className="w-4 h-4" />
              <span>เริ่มแต่งนิยายเรื่องใหม่ด้วย AI (แยกโปรเจกต์ใหม่ 0 ตอน)</span>
            </h3>
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                className="px-2 py-1 rounded bg-studio-800 hover:bg-studio-700 text-xs text-gray-300 hover:text-white"
              >
                ปิด ✕
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="md:col-span-2">
              <label className="text-xs text-gray-300 block mb-1">ชื่อเรื่องนิยาย *</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="เช่น เงาจันทร์ในคืนต้องห้าม / รักต้องห้ามแห่งนครเมฆา"
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white focus:border-emerald-500 outline-none"
                required
              />
            </div>

            <div>
              <label className="text-xs text-gray-300 block mb-1">แนวเรื่อง</label>
              <select
                value={newGenre}
                onChange={(e) => setNewGenre(e.target.value)}
                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                {WRITER_GENRE_PRESETS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-gray-300 block mb-1">จำนวนตอน</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={newTargetChapters}
                  onChange={(e) => setNewTargetChapters(Number(e.target.value) || 8)}
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-gray-300 block mb-1">เรทเนื้อหา</label>
                <select
                  value={newIntensity}
                  onChange={(e) => setNewIntensity(e.target.value as PromptIntensity)}
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-2 text-xs text-white"
                >
                  <option value="sfw">ทั่วไป (SFW)</option>
                  <option value="sensual">วาบหวิว 15+</option>
                  <option value="explicit">ผู้ใหญ่ 18+</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="text-xs text-gray-300 block mb-1">
              เรื่องย่อตั้งต้น (เขียนคร่าวๆ ได้ เดี๋ยวไปปรับละเอียดต่อได้ใน Step 1)
            </label>
            <textarea
              rows={3}
              value={newSynopsis}
              onChange={(e) => setNewSynopsis(e.target.value)}
              placeholder="เล่าพล็อตหลัก ธีมเรื่อง ความขัดแย้งหลัก และจุดจบที่อยากให้เป็น..."
              className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white focus:border-emerald-500 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2">
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                disabled={creating}
                className="px-4 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-xs font-semibold"
              >
                ยกเลิก
              </button>
            )}
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5"
            >
              {creating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>สร้างโปรเจกต์นิยาย</span>
            </button>
          </div>
        </form>
        </div>
      )}

      {/* Main 4-Step Studio Workspace */}
      {draft && (
        <>
          {/* Workflow Stepper Tabs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {(
              [
                {
                  id: 'premise' as WriterTab,
                  step: 'Step 1',
                  title: 'เรื่องย่อ & ตั้งค่า',
                  sub: draft.synopsis.trim()
                    ? `${draft.synopsis.trim().length.toLocaleString()} ตัวอักษร`
                    : 'ยังไม่ได้เขียนเรื่องย่อ',
                  icon: BookOpen,
                },
                {
                  id: 'characters' as WriterTab,
                  step: 'Step 2',
                  title: 'ตัวละคร & นิสัยใจคอ',
                  sub: `${draft.characters.length} ตัวละคร`,
                  icon: Users,
                },
                {
                  id: 'guide' as WriterTab,
                  step: 'Step 3',
                  title: 'ไกด์นิยายรายตอน',
                  sub: `${sortedChapters.length} / ${draft.target_chapters} ตอน`,
                  icon: MapIcon,
                },
                {
                  id: 'write' as WriterTab,
                  step: 'Step 4',
                  title: 'เขียนทีละตอน & ตรวจแก้',
                  sub: `อนุมัติแล้ว ${approvedCount}/${sortedChapters.length} ตอน`,
                  icon: Feather,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const isActive = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`p-3 rounded-xl border text-left transition flex items-start space-x-3 ${
                    isActive
                      ? 'bg-emerald-600/15 border-emerald-500/60 text-white shadow'
                      : 'bg-studio-950/60 border-studio-800 text-gray-400 hover:text-gray-200 hover:border-studio-700'
                  }`}
                >
                  <div
                    className={`p-2 rounded-lg shrink-0 ${
                      isActive
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-studio-900 text-gray-500'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider font-bold text-emerald-400">
                      {t.step}
                    </div>
                    <div className="text-xs font-bold truncate">{t.title}</div>
                    <div className="text-[11px] text-gray-400 truncate mt-0.5">{t.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* =============================================================== */}
          {/* STEP 1: PREMISE & SETTINGS                                      */}
          {/* =============================================================== */}
          {activeTab === 'premise' && (
            <div className="bg-studio-950/70 border border-studio-800 rounded-xl p-5 space-y-5">
              {sortedChapters.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3.5 py-2.5 text-xs">
                  <div className="text-amber-200/90">
                    กำลังแก้ไขโปรเจกต์เดิม:{' '}
                    <strong className="text-white">“{draft.title}”</strong> (มีไกด์/ตอนค้างอยู่{' '}
                    <strong>{sortedChapters.length} ตอน</strong>) — หากต้องการแต่งนิยายเรื่องใหม่โดยไม่ให้ตอนเก่าค้างอยู่ แนะนำกดสร้างเรื่องใหม่ครับ
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewForm(true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1 shrink-0 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>สร้างเรื่องใหม่</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    ชื่อเรื่องนิยาย
                  </label>
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-sm text-white font-semibold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    จำนวนตอนที่วางแผนไว้ทั้งเรื่อง
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={draft.target_chapters}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        target_chapters: Math.max(1, Math.min(100, Number(e.target.value) || 8)),
                      }))
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>

              {/* Genre presets */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-gray-300 block">
                  แนวเรื่อง (เลือกหรือพิมพ์เพิ่มเองได้)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {WRITER_GENRE_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => updateDraft((p) => ({ ...p, genre: g }))}
                      className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                        draft.genre === g
                          ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200 font-semibold'
                          : 'bg-studio-900 border-studio-700 text-gray-400 hover:text-white'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={draft.genre}
                  onChange={(e) => updateDraft((p) => ({ ...p, genre: e.target.value }))}
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-1.5 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    มุมมองการเล่าเรื่อง (POV)
                  </label>
                  <select
                    value={draft.pov}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, pov: e.target.value as NovelWriterPov }))
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    {(Object.keys(POV_LABELS_TH) as NovelWriterPov[]).map((k) => (
                      <option key={k} value={k}>
                        {POV_LABELS_TH[k]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    ระดับความเข้มข้น / เรทเนื้อหา
                  </label>
                  <select
                    value={draft.intensity}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        intensity: e.target.value as PromptIntensity,
                      }))
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value="sfw">ทั่วไป (SFW)</option>
                    <option value="sensual">โรแมนติกวาบหวิว (Sensual 15+)</option>
                    <option value="explicit">ผู้ใหญ่เต็มรูปแบบ (Explicit 18+ Uncensored)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    ภาษาที่ใช้เขียนนิยาย
                  </label>
                  <select
                    value={draft.language}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        language: e.target.value === 'en' ? 'en' : 'th',
                      }))
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    <option value="th">ภาษาไทย (Thai)</option>
                    <option value="en">ภาษาอังกฤษ (English)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                  เรื่องย่อหลัก (Synopsis) — ยิ่งชัด AI ยิ่งออกแบบตัวละครและไกด์ได้ตรงใจ
                </label>
                <textarea
                  rows={6}
                  value={draft.synopsis}
                  onChange={(e) => updateDraft((p) => ({ ...p, synopsis: e.target.value }))}
                  placeholder="เขียนเรื่องย่อตั้งแต่จุดเริ่มต้น ความขัดแย้งหลัก จุดพลิกผัน และทิศทางตอนจบที่ต้องการ..."
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2.5 text-xs text-white leading-relaxed"
                />
              </div>

              {/* Story Architecture, Non-Linear Pacing & Plot Twist Blueprint */}
              <StoryArchitecturePanel
                draft={draft}
                onChangeFields={(patch) => updateDraft((p) => ({ ...p, ...patch }))}
              />

              {/* Structured Writing Style, Pronouns & Iron Rules (DO / DON'T) with Presets */}
              <WritingStylePanel
                draft={draft}
                presets={stylePresets}
                onChangeFields={(patch) => updateDraft((p) => ({ ...p, ...patch }))}
                onSavePreset={handleSaveStylePreset}
                onResetPreset={handleResetStylePreset}
                onDeletePreset={handleDeleteStylePreset}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    โลก / ฉากหลัง / ยุคสมัย (World Setting)
                  </label>
                  <textarea
                    rows={3}
                    value={draft.world_setting}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, world_setting: e.target.value }))
                    }
                    placeholder="เช่น กรุงเทพฯ ยุคปัจจุบัน, อาณาจักรแฟนตาซีที่มีระบบเวทมนตร์, สำนักยุทธภพโบราณ..."
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white leading-relaxed"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-300 block mb-1.5">
                    กฎของโลก / ปมลับ / คำศัพท์เฉพาะที่ AI ต้องจำตลอดเรื่อง (ไม่บังคับ)
                  </label>
                  <textarea
                    rows={3}
                    value={draft.story_bible_notes}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, story_bible_notes: e.target.value }))
                    }
                    placeholder="เช่น กฎเหล็กของพลังพิเศษ, ความลับของตัวร้ายที่ยังห้ามเฉลยก่อนตอนที่ 7, คำเรียกเฉพาะ..."
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white leading-relaxed"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-studio-800">
                <span className="text-[11px] text-gray-400">
                  บันทึกเรื่องย่อแล้วไปออกแบบตัวละครและนิสัยใจคอต่อได้เลย
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (dirty) await persistProject(draft, true);
                    setActiveTab('characters');
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5"
                >
                  <span>ถัดไป: ออกแบบตัวละคร (Step 2)</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 2: CHARACTERS & PERSONALITIES (MANUAL + AI DESIGNER)       */}
          {/* =============================================================== */}
          {activeTab === 'characters' && (
            <div className="space-y-4">
              {/* AI Character Designer Box */}
              <div className="bg-studio-950 border border-indigo-500/40 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-indigo-300 flex items-center space-x-2">
                      <Sparkles className="w-4 h-4" />
                      <span>ให้ AI ออกแบบตัวละคร &amp; นิสัยใจคอจากเรื่องย่อ</span>
                    </h3>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      พิมพ์ไอเดียตัวละครหรือนิสัยคร่าวๆ ที่อยากให้มี (หรือปล่อยว่างให้ AI คิดให้ทั้งหมดจากเรื่องย่อก็ได้)
                    </p>
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={charIdeaInput}
                  onChange={(e) => setCharIdeaInput(e.target.value)}
                  placeholder="ตัวอย่าง: พระเอกชื่อภาคิน เป็นนักสืบปากแข็ง เย็นชา แต่แพ้น้ำตานางเอก / นางเอกชื่อริน ฉลาดทันคน เก็บความลับเรื่องครอบครัว / อยากได้ตัวร้ายเป็นคนใกล้ตัวที่ดูแสนดีแต่เจ้าเล่ห์..."
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white leading-relaxed"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center space-x-1.5 text-gray-300">
                      <span>จำนวนตัวละคร:</span>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={charDesignCount}
                        onChange={(e) =>
                          setCharDesignCount(Math.max(1, Math.min(8, Number(e.target.value) || 4)))
                        }
                        className="w-16 bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-white text-center"
                      />
                    </label>

                    {draft.characters.length > 0 && (
                      <label className="flex items-center space-x-1.5 text-gray-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={charAppendMode}
                          onChange={(e) => setCharAppendMode(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        <span>เพิ่มต่อจากตัวละครเดิม (ไม่ลบของเดิม)</span>
                      </label>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {draft.characters.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllCharacters}
                        disabled={Boolean(aiBusyTask)}
                        className="px-3 py-2 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 disabled:opacity-50 text-rose-200 text-xs font-semibold flex items-center space-x-1.5 border border-rose-500/30"
                        title="ล้างตัวละครทั้งหมดในเรื่องนี้"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ล้างตัวละครทั้งหมด</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const newChar = createEmptyCharacter(draft.characters.length + 1);
                        updateDraft((p) => ({
                          ...p,
                          characters: [...p.characters, newChar],
                        }));
                      }}
                      className="px-3 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-xs font-semibold flex items-center space-x-1.5 border border-studio-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มตัวละครเอง</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleAiDesignCharacters}
                      disabled={Boolean(aiBusyTask)}
                      className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5 shadow"
                    >
                      {aiBusyTask === 'design_chars' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>ให้ AI ออกแบบตัวละครให้</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Character Cards */}
              {draft.characters.length === 0 ? (
                <div className="bg-studio-950/60 border border-dashed border-studio-700 rounded-xl p-8 text-center text-xs text-gray-400">
                  ยังไม่มีตัวละคร — กดปุ่ม{' '}
                  <strong className="text-indigo-300">“ให้ AI ออกแบบตัวละครให้”</strong>{' '}
                  ด้านบน หรือกด <strong>“เพิ่มตัวละครเอง”</strong> ได้เลยครับ
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {draft.characters.map((ch, idx) => {
                    const charForeignReport =
                      draft.language !== 'en'
                        ? detectForeignLanguageArtifacts(
                            [
                              ch.name,
                              ch.age_gender,
                              ch.appearance,
                              ch.personality,
                              ch.speech_style,
                              ch.background_motivation,
                              ch.relationships,
                            ].join(' ')
                          )
                        : null;
                    return (
                    <div
                      key={ch.id}
                      className="bg-studio-950/80 border border-studio-800 rounded-xl p-4 space-y-3"
                    >
                      {charForeignReport && charForeignReport.totalMatches > 0 && (
                        <div className="bg-rose-950/45 border border-rose-500/45 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-rose-200">
                          <span className="truncate">
                            ⚠️ พบคำต่างภาษา {charForeignReport.totalMatches} จุด:{' '}
                            <span className="font-mono text-rose-300">
                              {charForeignReport.samples.slice(0, 6).join(', ')}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleAiExpandSingleCharacter(
                                ch,
                                'ล้างและแปลคำภาษาต่างประเทศทั้งหมด (จีน อังกฤษ เวียดนาม รัสเซีย ฯลฯ) ให้เป็นภาษาไทยล้วนร้อยเปอร์เซ็นต์ โดยคงข้อมูล บุคลิก และความสัมพันธ์เดิมของตัวละครไว้ครบถ้วน'
                              )
                            }
                            disabled={Boolean(aiBusyTask)}
                            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold shrink-0"
                          >
                            🧹 ล้างเป็นไทยล้วน
                          </button>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-800 pb-2.5">
                        <div className="flex items-center space-x-2 flex-1 min-w-[200px]">
                          <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">
                            #{idx + 1}
                          </span>
                          <input
                            type="text"
                            value={ch.name}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id ? { ...x, name: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="ชื่อตัวละคร"
                            className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1 text-xs font-bold text-white flex-1"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleAiExpandSingleCharacter(ch)}
                            disabled={Boolean(aiBusyTask)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-[11px] font-semibold flex items-center space-x-1"
                            title="ให้ AI ช่วยขยายนิสัย รูปลักษณ์ สไตล์คำพูด และปมของตัวละครนี้ให้ละเอียดขึ้น"
                          >
                            {expandingCharId === ch.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Wand2 className="w-3 h-3" />
                            )}
                            <span>ให้ AI ขยายตัวนี้</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.filter((x) => x.id !== ch.id),
                              }))
                            }
                            className="p-1.5 rounded-lg bg-studio-900 hover:bg-rose-900/60 text-gray-400 hover:text-rose-200"
                            title="ลบตัวละครนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">บทบาท</label>
                          <select
                            value={ch.role}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id
                                    ? { ...x, role: e.target.value as NovelWriterCharacterRole }
                                    : x
                                ),
                              }))
                            }
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          >
                            {(Object.keys(ROLE_LABELS_TH) as NovelWriterCharacterRole[]).map(
                              (r) => (
                                <option key={r} value={r}>
                                  {ROLE_LABELS_TH[r]}
                                </option>
                              )
                            )}
                          </select>
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            เพศ / อายุ
                          </label>
                          <input
                            type="text"
                            value={ch.age_gender}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id ? { ...x, age_gender: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="เช่น ชาย อายุ 28 ปี"
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] text-emerald-300 font-semibold block mb-1">
                          นิสัยใจคอ / จุดเด่น / จุดอ่อน
                        </label>
                        <textarea
                          rows={2}
                          value={ch.personality}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              characters: p.characters.map((x) =>
                                x.id === ch.id ? { ...x, personality: e.target.value } : x
                              ),
                            }))
                          }
                          placeholder="นิสัยภายนอก นิสัยลึกๆ สิ่งที่ชอบ/กลัว ข้อเสีย..."
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            สไตล์คำพูด / สรรพนามแทนตัว
                          </label>
                          <textarea
                            rows={2}
                            value={ch.speech_style}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id ? { ...x, speech_style: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="เช่น แทนตัวว่า 'ผม' พูดสั้น สุภาพแต่เย็นชา..."
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            รูปลักษณ์ภายนอก
                          </label>
                          <textarea
                            rows={2}
                            value={ch.appearance}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id ? { ...x, appearance: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="ส่วนสูง สีผม แววตา การแต่งกายเด่นๆ..."
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            ปูมหลัง &amp; ปมในใจ / เป้าหมาย
                          </label>
                          <textarea
                            rows={2}
                            value={ch.background_motivation}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id
                                    ? { ...x, background_motivation: e.target.value }
                                    : x
                                ),
                              }))
                            }
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            ความสัมพันธ์กับตัวละครอื่น
                          </label>
                          <textarea
                            rows={2}
                            value={ch.relationships}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                characters: p.characters.map((x) =>
                                  x.id === ch.id ? { ...x, relationships: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('premise')}
                  className="px-3 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-xs"
                >
                  ← กลับไปเรื่องย่อ
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    let current = draft;
                    if (
                      hasMismatchedOldChapters &&
                      window.confirm(
                        `พบไกด์/ตอนเก่าค้างอยู่ ${draft.chapters.length} ตอนที่ไม่ตรงกับตัวละครชุดปัจจุบัน\nต้องการล้างตอนเก่าทั้งหมดเพื่อเริ่มเขียนไกด์ใหม่เลยไหม?`
                      )
                    ) {
                      current = { ...draft, chapters: [] };
                      setSelectedChapterNum(1);
                      await persistProject(current, true);
                      onNotify('🗑️ ล้างไกด์/ตอนเก่าทั้งหมดเรียบร้อยแล้ว พร้อมเริ่มเรื่องใหม่', 'info');
                    } else if (dirty) {
                      await persistProject(current, true);
                    }
                    setActiveTab('guide');
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5"
                >
                  <span>ถัดไป: เขียนไกด์รายตอน (Step 3)</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 3: CHAPTER-BY-CHAPTER GUIDE / OUTLINE                      */}
          {/* =============================================================== */}
          {activeTab === 'guide' && (
            <div className="space-y-4">
              {/* Guide Generator Panel */}
              <div className="bg-studio-950 border border-amber-500/40 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-amber-300 flex items-center space-x-2">
                      <MapIcon className="w-4 h-4" />
                      <span>ให้ AI เขียนไกด์นิยายรายตอน (แบ่งขนาดตอนพอดี Context Limit)</span>
                    </h3>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      AI จะวางโครงเรื่องย่อย ฉากสำคัญ ตัวละครที่ออกฉาก และปมทิ้งท้ายของแต่ละตอนให้พอดีกับการเขียน 1 ตอนภายในลิมิต{' '}
                      <strong className="text-cyan-300">
                        {draft.context_limit_tokens.toLocaleString()} tokens
                      </strong>
                    </p>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={guideExtraNote}
                  onChange={(e) => setGuideExtraNote(e.target.value)}
                  placeholder="คำแนะนำเพิ่มเติมในการวางโครงเรื่อง (ไม่บังคับ) เช่น: ให้ตอนที่ 1-2 ปูความสัมพันธ์ ตอนที่ 5 มีหักมุมครั้งใหญ่ จบแบบซึ้งกินใจ..."
                  className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center space-x-1.5 text-gray-300">
                      <span>จำนวนตอนทั้งเรื่อง:</span>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        value={draft.target_chapters}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            target_chapters: Math.max(1, Math.min(40, Number(e.target.value) || 8)),
                          }))
                        }
                        className="w-16 bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-white text-center"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => handleAiGenerateGuide(false)}
                      disabled={Boolean(aiBusyTask)}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold flex items-center space-x-1.5 shadow"
                    >
                      {aiBusyTask === 'generate_guide' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>ให้ AI เขียนไกด์ทั้งเรื่อง ({draft.target_chapters} ตอน)</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {sortedChapters.length > 0 && (
                      <div className="flex items-center space-x-1.5 bg-studio-900 border border-studio-700 rounded-lg px-2 py-1">
                        <span className="text-[11px] text-gray-400">คิดเพิ่มอีก</span>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={appendGuideCount}
                          onChange={(e) =>
                            setAppendGuideCount(
                              Math.max(1, Math.min(15, Number(e.target.value) || 3))
                            )
                          }
                          className="w-12 bg-studio-950 border border-studio-700 rounded px-1.5 py-0.5 text-xs text-white text-center"
                        />
                        <button
                          type="button"
                          onClick={() => handleAiGenerateGuide(true)}
                          disabled={Boolean(aiBusyTask)}
                          className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold"
                        >
                          ➕ คิดตอนต่อ
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleAddManualChapter}
                      className="px-3 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 text-xs font-semibold flex items-center space-x-1 border border-studio-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มตอนเอง</span>
                    </button>

                    {sortedChapters.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllChapters}
                        disabled={Boolean(aiBusyTask)}
                        className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 disabled:opacity-50 text-rose-200 text-xs font-semibold flex items-center space-x-1 border border-rose-500/30"
                        title="ลบไกด์และตอนทั้งหมดออกในครั้งเดียว"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>ล้างทุกตอน ({sortedChapters.length})</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Chapter Guide List */}
              {sortedChapters.length === 0 ? (
                <div className="bg-studio-950/60 border border-dashed border-studio-700 rounded-xl p-8 text-center text-xs text-gray-400">
                  ยังไม่มีไกด์รายตอน — กดปุ่ม{' '}
                  <strong className="text-amber-300">“ให้ AI เขียนไกด์ทั้งเรื่อง”</strong>{' '}
                  ด้านบนเพื่อวางโครงเรื่องทุกตอนก่อนเริ่มเขียนจริงครับ
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedChapters.map((ch) => (
                    <div
                      key={ch.chapter_number}
                      className={`bg-studio-950/80 border rounded-xl p-4 space-y-3 ${
                        ch.status === 'approved'
                          ? 'border-emerald-500/40'
                          : ch.status === 'draft'
                          ? 'border-amber-500/40'
                          : 'border-studio-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-800 pb-2.5">
                        <div className="flex items-center space-x-2 flex-1 min-w-[240px]">
                          <span className="px-2 py-1 rounded-lg bg-studio-900 border border-studio-700 text-xs font-bold text-amber-300 shrink-0">
                            ตอนที่ {ch.chapter_number}
                          </span>
                          <input
                            type="text"
                            value={ch.title}
                            onChange={(e) =>
                              updateChapterField(ch.chapter_number, { title: e.target.value })
                            }
                            placeholder="ชื่อตอน..."
                            className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1 text-xs font-bold text-white flex-1"
                          />
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                              ch.status === 'approved'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : ch.status === 'draft'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-studio-800 text-gray-400 border border-studio-700'
                            }`}
                          >
                            {ch.status === 'approved'
                              ? '✅ อนุมัติแล้ว'
                              : ch.status === 'draft'
                              ? '📝 ร่างแล้ว รอตรวจ'
                              : '📋 ไกด์'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleInsertChapterAfter(ch.chapter_number)}
                            disabled={Boolean(aiBusyTask)}
                            className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-indigo-900/50 disabled:opacity-40 border border-studio-700 hover:border-indigo-500/40 text-gray-300 hover:text-indigo-200 text-[11px] font-semibold flex items-center space-x-1"
                            title={`แทรกตอนใหม่หลังตอนที่ ${ch.chapter_number} (เลื่อนเลขตอนถัดไปให้อัตโนมัติ)`}
                          >
                            <Plus className="w-3 h-3" />
                            <span>แทรกตอนถัดไป</span>
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              if (dirty) await persistProject(draft, true);
                              setSelectedChapterNum(ch.chapter_number);
                              setActiveTab('write');
                            }}
                            className="px-3 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold flex items-center space-x-1"
                          >
                            <Feather className="w-3 h-3" />
                            <span>
                              {ch.content.trim() ? 'เปิดตรวจ/แก้ตอนนี้' : 'ไปเขียนตอนนี้'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteChapter(ch.chapter_number)}
                            className="p-1.5 rounded-lg bg-studio-900 hover:bg-rose-900/60 text-gray-400 hover:text-rose-200"
                            title="ลบตอนนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            โครงเรื่องย่อยของตอน (Guide Summary)
                          </label>
                          <textarea
                            rows={3}
                            value={ch.guide_summary}
                            onChange={(e) =>
                              updateChapterField(ch.chapter_number, {
                                guide_summary: e.target.value,
                              })
                            }
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white leading-relaxed"
                          />
                        </div>

                        <div>
                          <KeyScenesEditor
                            scenes={ch.key_scenes || []}
                            onChange={(nextScenes) =>
                              updateChapterField(ch.chapter_number, { key_scenes: nextScenes })
                            }
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            โทนอารมณ์
                          </label>
                          <input
                            type="text"
                            value={ch.mood_tone}
                            onChange={(e) =>
                              updateChapterField(ch.chapter_number, { mood_tone: e.target.value })
                            }
                            placeholder="เช่น ลึกลับ ตึงเครียด โรแมนติก"
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            จุดปิดตอน / ปมทิ้งท้าย (Cliffhanger)
                          </label>
                          <input
                            type="text"
                            value={ch.cliffhanger_hook}
                            onChange={(e) =>
                              updateChapterField(ch.chapter_number, {
                                cliffhanger_hook: e.target.value,
                              })
                            }
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            โน้ตสั่ง AI เฉพาะตอนนี้
                          </label>
                          <input
                            type="text"
                            value={ch.author_notes}
                            onChange={(e) =>
                              updateChapterField(ch.chapter_number, {
                                author_notes: e.target.value,
                              })
                            }
                            placeholder="เช่น เน้นบทสนทนาที่โต๊ะอาหาร"
                            className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      {/* Featured Character Selector Chips */}
                      {draft.characters.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-gray-400 mr-1">
                            ตัวละครที่ออกฉากตอนนี้:
                          </span>
                          {draft.characters.map((c) => {
                            const active = (ch.featured_character_ids || []).includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  const curr = ch.featured_character_ids || [];
                                  const next = active
                                    ? curr.filter((id) => id !== c.id)
                                    : [...curr, c.id];
                                  updateChapterField(ch.chapter_number, {
                                    featured_character_ids: next,
                                  });
                                }}
                                className={`px-2 py-0.5 rounded-full text-[11px] border transition ${
                                  active
                                    ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-200 font-semibold'
                                    : 'bg-studio-900 border-studio-700 text-gray-500 hover:text-gray-200'
                                }`}
                              >
                                {active ? '✓ ' : '+ '}
                                {c.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('characters')}
                  className="px-3 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-300 text-xs"
                >
                  ← กลับไปตัวละคร
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (dirty) await persistProject(draft, true);
                    setActiveTab('write');
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1.5"
                >
                  <span>ถัดไป: เริ่มเขียนทีละตอน (Step 4)</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 4: CHAPTER-BY-CHAPTER WRITING, REVIEW & APPROVAL STUDIO    */}
          {/* =============================================================== */}
          {activeTab === 'write' && (
            <>
              {sortedChapters.length === 0 ? (
                <div className="bg-studio-950/70 border border-dashed border-studio-700 rounded-xl p-8 text-center space-y-3">
                  <p className="text-xs text-gray-300">
                    ยังไม่มีตอนในไกด์นิยาย — กรุณาไปที่ <strong>Step 3: ไกด์นิยายรายตอน</strong>{' '}
                    เพื่อให้ AI วางไกด์หรือเพิ่มตอนแรกก่อนครับ
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('guide')}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
                  >
                    ไปที่ Step 3: เขียนไกด์รายตอน
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left Sidebar: Chapter List & Approval Progress */}
                  <div className="lg:col-span-3 space-y-3">
                    <div className="bg-studio-950 border border-studio-800 rounded-xl p-3 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white">สารบัญตอน</span>
                        <span className="text-[11px] text-emerald-400 font-semibold">
                          อนุมัติ {approvedCount}/{sortedChapters.length}
                        </span>
                      </div>

                      <div className="w-full h-1.5 bg-studio-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all"
                          style={{
                            width: `${
                              sortedChapters.length > 0
                                ? Math.round((approvedCount / sortedChapters.length) * 100)
                                : 0
                            }%`,
                          }}
                        />
                      </div>

                      <div className="text-[10px] text-gray-400 flex items-center justify-between">
                        <span>เขียนแล้ว {draftedCount} ตอน</span>
                        <span>รวม {totalWrittenChars.toLocaleString()} ตัวอักษร</span>
                      </div>

                      {/* Batch Selection Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-studio-800/80">
                        <button
                          type="button"
                          onClick={handleSelectUnwrittenChapters}
                          disabled={Boolean(aiBusyTask)}
                          className="text-[10px] px-2 py-1 rounded bg-studio-900 hover:bg-emerald-900/40 disabled:opacity-40 text-emerald-300 border border-studio-700 hover:border-emerald-500/40 transition"
                        >
                          ☑ เลือกตอนที่ยังไม่เขียน
                        </button>
                        {batchSelectedChapters.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setBatchSelectedChapters([])}
                            disabled={Boolean(aiBusyTask)}
                            className="text-[10px] px-2 py-1 rounded bg-studio-900 hover:bg-studio-800 disabled:opacity-40 text-gray-400 hover:text-white border border-studio-700 transition"
                          >
                            ล้างที่เลือก ({batchSelectedChapters.length})
                          </button>
                        ) : (
                          <span className="text-[10px] text-gray-500">ติ๊กเลือกเพื่อเขียนต่อเนื่อง</span>
                        )}
                      </div>

                      <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-1">
                        {sortedChapters.map((ch) => {
                          const isSelected = activeChapter?.chapter_number === ch.chapter_number;
                          const isChecked = batchSelectedChapters.includes(ch.chapter_number);
                          const isRunningThis =
                            batchProgress?.chapterNum === ch.chapter_number;
                          const chTok = estimateTextTokens(ch.content);
                          const chForeign =
                            draft.language !== 'en' && ch.content.trim()
                              ? detectForeignLanguageArtifacts(ch.content).totalMatches
                              : 0;
                          return (
                            <div
                              key={ch.chapter_number}
                              onClick={() => setSelectedChapterNum(ch.chapter_number)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedChapterNum(ch.chapter_number);
                                }
                              }}
                              className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer ${
                                isRunningThis
                                  ? 'bg-amber-600/20 border-amber-400/70 text-white'
                                  : isSelected
                                  ? 'bg-emerald-600/20 border-emerald-500/70 text-white'
                                  : isChecked
                                  ? 'bg-indigo-600/15 border-indigo-500/50 text-gray-100'
                                  : 'bg-studio-900/70 border-studio-800 text-gray-300 hover:border-studio-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={Boolean(aiBusyTask)}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={() => toggleBatchChapter(ch.chapter_number)}
                                    className="accent-emerald-500 w-3.5 h-3.5 shrink-0 cursor-pointer"
                                    title={`ติ๊กเพื่อรวมตอนที่ ${ch.chapter_number} ในคิวเขียนต่อเนื่อง`}
                                  />
                                  <span className="text-[11px] font-bold truncate">
                                    ตอนที่ {ch.chapter_number}: {ch.title}
                                  </span>
                                </div>
                                <span className="text-[11px] shrink-0 flex items-center space-x-1">
                                  {chForeign > 0 && (
                                    <span
                                      title={`พบคำภาษาอื่นปน ${chForeign} จุด`}
                                      className="text-[10px] px-1 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40"
                                    >
                                      ⚠️{chForeign}
                                    </span>
                                  )}
                                  <span>
                                    {isRunningThis
                                      ? '⚡'
                                      : ch.status === 'approved'
                                      ? '✅'
                                      : ch.status === 'draft'
                                      ? '📝'
                                      : '⬜'}
                                  </span>
                                </span>
                              </div>
                              <div className="text-[10px] text-gray-400 mt-1 pl-5 flex items-center justify-between">
                                <span>
                                  {ch.content.trim()
                                    ? `${ch.content.trim().length.toLocaleString()} ตัวอักษร`
                                    : 'ยังไม่เขียน'}
                                </span>
                                {chTok > 0 && <span>~{chTok.toLocaleString()} tok</span>}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Batch Auto-Write Action Panel */}
                      {(batchSelectedChapters.length > 0 || batchProgress) && (
                        <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-lg p-2.5 space-y-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-emerald-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={batchAutoApprove}
                              disabled={Boolean(aiBusyTask)}
                              onChange={(e) => setBatchAutoApprove(e.target.checked)}
                              className="accent-emerald-500"
                            />
                            <span>Auto-Approve + สรุปความจำต่อเนื่องทีละตอน</span>
                          </label>

                          {aiBusyTask === 'batch_write' ? (
                            <button
                              type="button"
                              onClick={cancelAiTask}
                              className="w-full py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center space-x-1.5"
                            >
                              <Square className="w-3 h-3" />
                              <span>
                                หยุดเขียนต่อเนื่อง (
                                {batchProgress
                                  ? `${batchProgress.current}/${batchProgress.total}`
                                  : '...'}
                                )
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={handleAiBatchWriteChapters}
                              disabled={Boolean(aiBusyTask)}
                              className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-[11px] font-bold flex items-center justify-center space-x-1.5 shadow"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>
                                ให้ AI เขียนต่อเนื่อง ({batchSelectedChapters.length} ตอน)
                              </span>
                            </button>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-1.5">
                        {activeChapter && (
                          <button
                            type="button"
                            onClick={() => handleInsertChapterAfter(activeChapter.chapter_number)}
                            disabled={Boolean(aiBusyTask)}
                            className="w-full py-1.5 rounded-lg bg-indigo-950/50 hover:bg-indigo-900/60 disabled:opacity-40 border border-indigo-500/40 text-[11px] text-indigo-200 font-semibold flex items-center justify-center space-x-1"
                            title={`แทรกตอนพิเศษ/ตอนใหม่ระหว่างตอนที่ ${activeChapter.chapter_number} กับ ${activeChapter.chapter_number + 1}`}
                          >
                            <Plus className="w-3 h-3" />
                            <span>แทรกตอนหลังตอนที่ {activeChapter.chapter_number}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleAddManualChapter}
                          disabled={Boolean(aiBusyTask)}
                          className="w-full py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-[11px] text-gray-300 flex items-center justify-center space-x-1"
                        >
                          <Plus className="w-3 h-3" />
                          <span>เพิ่มตอนท้ายเรื่อง</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Right Main Workspace: Selected Chapter */}
                  {activeChapter && chapterBudget && (
                    <div className="lg:col-span-9 space-y-4">
                      {/* Warning if previous chapter is not yet approved */}
                      {previousChapter && previousChapter.status !== 'approved' && (
                        <div className="bg-amber-950/50 border border-amber-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-start space-x-2 text-amber-200">
                            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                            <div>
                              <strong>แนะนำให้ตรวจแก้และกดอนุมัติ “ตอนที่ {previousChapter.chapter_number}” ก่อน:</strong>{' '}
                              เพื่อให้ AI สรุปความจำต่อเนื่องที่ตรงกับฉบับที่คุณพอใจแล้วส่งต่อมายังตอนที่{' '}
                              {activeChapter.chapter_number} อย่างแม่นยำครับ
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedChapterNum(previousChapter.chapter_number)}
                            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold shrink-0"
                          >
                            กลับไปตรวจตอนที่ {previousChapter.chapter_number}
                          </button>
                        </div>
                      )}

                      {/* Live Context Limit Budget Meter */}
                      <div className="bg-studio-950 border border-cyan-500/35 rounded-xl p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center space-x-2 text-xs font-bold text-cyan-200">
                            <Gauge className="w-4 h-4 text-cyan-400" />
                            <span>
                              งบ Context ของตอนที่ {activeChapter.chapter_number} (ล็อกไม่เกินลิมิตต่อครั้งของ AI:{' '}
                              {chapterBudget.contextLimit.toLocaleString()} tokens)
                            </span>
                          </div>
                          <span className="text-[11px] text-emerald-300 font-semibold">
                            ความยาวเป้าหมายตอนนี้: ~{chapterBudget.targetMinThaiChars.toLocaleString()}–
                            {chapterBudget.targetMaxThaiChars.toLocaleString()} ตัวอักษรไทย
                          </span>
                        </div>

                        {/* Stacked Visual Bar */}
                        <div className="w-full h-3 bg-studio-900 rounded-full overflow-hidden flex border border-studio-800">
                          <div
                            className="bg-indigo-500 h-full transition-all"
                            style={{ width: `${chapterBudget.inputPercent}%` }}
                            title={`Input Context: ${chapterBudget.inputTokens} tokens`}
                          />
                          <div
                            className="bg-emerald-500 h-full transition-all"
                            style={{ width: `${chapterBudget.outputPercent}%` }}
                            title={`Output Budget สำหรับเขียนตอนนี้: ${chapterBudget.maxOutputTokens} tokens`}
                          />
                          <div
                            className="bg-violet-500/70 h-full transition-all"
                            style={{ width: `${chapterBudget.bufferPercent}%` }}
                            title={`Safety Buffer + Think: ${chapterBudget.safetyBuffer + chapterBudget.thinkingReserve} tokens`}
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-300">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="flex items-center space-x-1">
                              <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500 inline-block" />
                              <span>
                                Input (เรื่องย่อ+ตัวละคร+ความจำตอนก่อน+ไกด์):{' '}
                                <strong>{chapterBudget.inputTokens.toLocaleString()}</strong> tok
                              </span>
                            </span>
                            <span className="flex items-center space-x-1">
                              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                              <span>
                                งบเขียนตอนนี้ (max_tokens):{' '}
                                <strong className="text-emerald-300">
                                  {chapterBudget.maxOutputTokens.toLocaleString()}
                                </strong>{' '}
                                tok
                              </span>
                            </span>
                            <span className="flex items-center space-x-1">
                              <span className="w-2.5 h-2.5 rounded-sm bg-violet-500/70 inline-block" />
                              <span>
                                Buffer{chapterBudget.thinkingReserve > 0 ? '+Think' : ''}:{' '}
                                {(
                                  chapterBudget.safetyBuffer + chapterBudget.thinkingReserve
                                ).toLocaleString()}{' '}
                                tok
                              </span>
                            </span>
                          </div>

                          {currentChapterTokens > 0 && (
                            <span
                              className={`px-2 py-0.5 rounded font-semibold ${
                                currentChapterTokens > chapterBudget.availableOutputTokens
                                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                  : currentChapterTokens > chapterBudget.maxOutputTokens * 0.92
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                              }`}
                            >
                              ขนาดจริงตอนนี้: ~{currentChapterTokens.toLocaleString()} /{' '}
                              {chapterBudget.maxOutputTokens.toLocaleString()} tok
                            </span>
                          )}
                        </div>

                        {chapterBudget.wasCompressed && (
                          <div className="text-[11px] text-cyan-300/90 bg-cyan-500/10 border border-cyan-500/20 rounded-lg px-2.5 py-1.5">
                            ℹ️ ระบบบีบอัดบริบทอัตโนมัติ: {chapterBudget.compressionNote}
                          </div>
                        )}

                        {/* Character Delivery Status & Prompt Inspector Toggle */}
                        {(() => {
                          const cs = chapterBudget.characterSummary;
                          const hasWarning =
                            cs.total === 0 ||
                            cs.hadStaleIds ||
                            cs.ultraCompactCount > 0 ||
                            cs.droppedCount > 0;
                          const detailParts: string[] = [];
                          if (cs.fullCount > 0) detailParts.push(`เต็ม ${cs.fullCount} ตัว`);
                          if (cs.compactCount > 0) detailParts.push(`ย่อ ${cs.compactCount} ตัว`);
                          if (cs.ultraCompactCount > 0) detailParts.push(`ย่อมาก ${cs.ultraCompactCount} ตัว`);
                          if (cs.droppedCount > 0) detailParts.push(`ถูกตัด ${cs.droppedCount} ตัว`);
                          const fullPromptText = chapterBudget.messages
                            .map((m) => {
                              const content =
                                typeof m.content === 'string'
                                  ? m.content
                                  : JSON.stringify(m.content, null, 2);
                              return `===== [${m.role.toUpperCase()}] =====\n${content}`;
                            })
                            .join('\n\n');

                          return (
                            <div className="space-y-2 pt-1 border-t border-studio-800/70">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <div
                                  className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border ${
                                    hasWarning
                                      ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                                      : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                                  }`}
                                >
                                  <Users className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {cs.total === 0 ? (
                                      'ยังไม่มีตัวละครในโปรเจกต์ — แนะนำเพิ่มใน Step 2 ก่อนเขียน'
                                    ) : (
                                      <>
                                        ข้อมูลตัวละครที่ส่งเข้า AI:{' '}
                                        <strong>{detailParts.join(' / ')}</strong> (จากทั้งหมด {cs.total} ตัว)
                                        {cs.hadStaleIds && (
                                          <span className="ml-1 text-amber-300">
                                            • พบ ID ตัวละครเก่าค้าง → ใช้ตัวละครทั้งหมดแทนอัตโนมัติ
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setShowPromptPreview((v) => !v)}
                                  className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-cyan-200 flex items-center space-x-1 transition"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>
                                    {showPromptPreview ? 'ซ่อน Prompt' : 'ดู Prompt จริงที่ส่งให้ AI'}
                                  </span>
                                </button>
                              </div>

                              {showPromptPreview && (
                                <div className="bg-studio-900/95 border border-cyan-500/30 rounded-lg p-3 space-y-2">
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-cyan-200">
                                    <span className="font-semibold">
                                      ตัวอย่าง Prompt จริง ({chapterBudget.messages.length} ข้อความ •{' '}
                                      ~{chapterBudget.inputTokens.toLocaleString()} tok)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await navigator.clipboard.writeText(fullPromptText);
                                          onNotify('คัดลอก Prompt จริงทั้งหมดแล้ว', 'success');
                                        } catch {
                                          onNotify('คัดลอกไม่สำเร็จ กรุณาลองเลือกข้อความด้วยตนเอง', 'warn');
                                        }
                                      }}
                                      className="px-2 py-0.5 rounded bg-studio-800 hover:bg-studio-700 border border-studio-600 text-gray-200 flex items-center space-x-1"
                                    >
                                      <Copy className="w-3 h-3" />
                                      <span>คัดลอกทั้งหมด</span>
                                    </button>
                                  </div>

                                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                                    {chapterBudget.messages.map((m, idx) => {
                                      const text =
                                        typeof m.content === 'string'
                                          ? m.content
                                          : JSON.stringify(m.content, null, 2);
                                      return (
                                        <div
                                          key={idx}
                                          className="bg-studio-950 border border-studio-800 rounded p-2.5"
                                        >
                                          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 mb-1">
                                            {m.role} (~{estimateTextTokens(text).toLocaleString()} tok)
                                          </div>
                                          <pre className="text-[11px] text-gray-200 font-mono whitespace-pre-wrap break-words leading-relaxed">
                                            {text}
                                          </pre>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Quick Collapsible Writing Style & DO/DON'T Rules right before writing */}
                      <WritingStylePanel
                        draft={draft}
                        presets={stylePresets}
                        compact
                        onChangeFields={(patch) => updateDraft((p) => ({ ...p, ...patch }))}
                        onSavePreset={handleSaveStylePreset}
                        onResetPreset={handleResetStylePreset}
                        onDeletePreset={handleDeleteStylePreset}
                      />

                      {/* Collapsible Chapter Guide + Extra Prompt */}
                      <div className="bg-studio-950 border border-studio-800 rounded-xl p-4 space-y-3">
                        <button
                          type="button"
                          onClick={() => setShowGuideInWrite((v) => !v)}
                          className="w-full flex items-center justify-between text-xs font-bold text-amber-300"
                        >
                          <span className="flex items-center space-x-2">
                            <MapIcon className="w-4 h-4" />
                            <span>
                              ไกด์ตอนที่ {activeChapter.chapter_number}: {activeChapter.title}
                            </span>
                          </span>
                          {showGuideInWrite ? (
                            <ChevronUp className="w-4 h-4 text-gray-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-gray-400" />
                          )}
                        </button>

                        {showGuideInWrite && (
                          <div className="space-y-2.5 pt-1 text-xs">
                            <div>
                              <label className="text-[11px] text-gray-400 block mb-1">
                                ชื่อตอน
                              </label>
                              <input
                                type="text"
                                value={activeChapter.title}
                                onChange={(e) =>
                                  updateChapterField(activeChapter.chapter_number, {
                                    title: e.target.value,
                                  })
                                }
                                placeholder={`ตั้งชื่อตอนที่ ${activeChapter.chapter_number}...`}
                                className="w-full bg-studio-900 border border-studio-700 focus:border-emerald-500/60 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white outline-none"
                              />
                            </div>
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                              <div className="space-y-2.5">
                                <div>
                                  <label className="text-[11px] text-gray-400 block mb-1">
                                    โครงเรื่องย่อยของตอน
                                  </label>
                                  <textarea
                                    rows={3}
                                    value={activeChapter.guide_summary}
                                    onChange={(e) =>
                                      updateChapterField(activeChapter.chapter_number, {
                                        guide_summary: e.target.value,
                                      })
                                    }
                                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-gray-100 leading-relaxed"
                                  />
                                </div>

                                <div>
                                  <label className="text-[11px] text-gray-400 block mb-1">
                                    🎯 จุดปิดตอน / ปมทิ้งท้าย (Cliffhanger)
                                  </label>
                                  <input
                                    type="text"
                                    value={activeChapter.cliffhanger_hook || ''}
                                    onChange={(e) =>
                                      updateChapterField(activeChapter.chapter_number, {
                                        cliffhanger_hook: e.target.value,
                                      })
                                    }
                                    placeholder="จุดหักมุมหรืออารมณ์ค้างคาปิดท้ายตอน..."
                                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-amber-200"
                                  />
                                </div>
                              </div>

                              <div>
                                <KeyScenesEditor
                                  key={`scenes-write-${activeChapter.chapter_number}`}
                                  scenes={activeChapter.key_scenes || []}
                                  onChange={(nextScenes) =>
                                    updateChapterField(activeChapter.chapter_number, {
                                      key_scenes: nextScenes,
                                    })
                                  }
                                  compact
                                />
                              </div>
                            </div>

                            <div>
                              <label className="text-[11px] text-gray-400 block mb-1">
                                คำสั่งเสริมให้ AI ก่อนกดเขียนตอนนี้ (ไม่บังคับ)
                              </label>
                              <input
                                type="text"
                                value={extraChapterPrompt}
                                onChange={(e) => setExtraChapterPrompt(e.target.value)}
                                placeholder="เช่น เปิดฉากด้วยสายฝนตกหนัก เน้นบรรยากาศอึดอัดและบทสนทนาเชือดเฉือน..."
                                className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-1.5 text-xs text-white"
                              />
                            </div>
                          </div>
                        )}

                        {/* Write Action Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-studio-800">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleAiWriteChapter}
                              disabled={Boolean(aiBusyTask) || activeChapter.status === 'approved'}
                              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center space-x-1.5 shadow"
                            >
                              {aiBusyTask?.startsWith('write_ch_') ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Sparkles className="w-4 h-4" />
                              )}
                              <span>
                                {activeChapter.content.trim()
                                  ? `🔄 ให้ AI เขียนตอนที่ ${activeChapter.chapter_number} ใหม่`
                                  : `✨ สั่ง AI เขียนตอนที่ ${activeChapter.chapter_number}`}
                              </span>
                            </button>

                            {activeChapter.status === 'approved' && (
                              <button
                                type="button"
                                onClick={handleUnlockChapter}
                                className="px-3 py-2 rounded-lg bg-studio-800 hover:bg-studio-700 text-amber-300 border border-amber-500/40 text-xs font-semibold flex items-center space-x-1"
                              >
                                <Unlock className="w-3.5 h-3.5" />
                                <span>ปลดล็อกเพื่อแก้ไข</span>
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <div className="flex items-center bg-studio-900 border border-studio-700 rounded-lg p-0.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setViewMode('edit')}
                                className={`px-2.5 py-1 rounded flex items-center space-x-1 ${
                                  viewMode === 'edit'
                                    ? 'bg-indigo-600 text-white font-semibold'
                                    : 'text-gray-400 hover:text-white'
                                }`}
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>แก้ไข</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setViewMode('read')}
                                className={`px-2.5 py-1 rounded flex items-center space-x-1 ${
                                  viewMode === 'read'
                                    ? 'bg-indigo-600 text-white font-semibold'
                                    : 'text-gray-400 hover:text-white'
                                }`}
                              >
                                <Eye className="w-3 h-3" />
                                <span>โหมดอ่าน</span>
                              </button>
                            </div>

                            {activeChapter.revision_history?.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowHistoryModal((v) => !v)}
                                className="px-2.5 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-gray-300 flex items-center space-x-1"
                                title="ดูประวัติเวอร์ชันก่อนหน้าเพื่อย้อนกลับได้"
                              >
                                <History className="w-3.5 h-3.5" />
                                <span>ประวัติ ({activeChapter.revision_history.length})</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                if (!activeChapter.content.trim()) return;
                                navigator.clipboard.writeText(activeChapter.content);
                                onNotify(`คัดลอกเนื้อหาตอนที่ ${activeChapter.chapter_number} แล้ว`, 'success');
                              }}
                              disabled={!activeChapter.content.trim()}
                              className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-gray-300"
                              title="คัดลอกเนื้อหาตอนนี้"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Revision History Drawer */}
                      {showHistoryModal && activeChapter.revision_history?.length > 0 && (
                        <div className="bg-studio-950 border border-indigo-500/40 rounded-xl p-4 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-indigo-300 flex items-center space-x-1.5">
                              <History className="w-3.5 h-3.5" />
                              <span>ประวัติเวอร์ชันของตอนที่ {activeChapter.chapter_number}</span>
                            </h4>
                            <button
                              type="button"
                              onClick={() => setShowHistoryModal(false)}
                              className="text-xs text-gray-400 hover:text-white"
                            >
                              ปิด
                            </button>
                          </div>
                          <div className="space-y-2 max-h-56 overflow-y-auto">
                            {activeChapter.revision_history.map((rev, rIdx) => (
                              <div
                                key={rIdx}
                                className="bg-studio-900 border border-studio-800 rounded-lg p-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-gray-200 truncate">
                                    {rev.note}
                                  </div>
                                  <div className="text-[10px] text-gray-500">
                                    {new Date(rev.timestamp).toLocaleString('th-TH')} •{' '}
                                    {rev.char_count.toLocaleString()} ตัวอักษร
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateChapterField(activeChapter.chapter_number, {
                                      content: rev.content,
                                      status: 'draft',
                                      estimated_tokens: estimateTextTokens(rev.content),
                                    });
                                    setShowHistoryModal(false);
                                    onNotify('กู้คืนเนื้อหาเวอร์ชันที่เลือกแล้ว (อย่าลืมกดบันทึก)', 'info');
                                  }}
                                  className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold shrink-0"
                                >
                                  กู้คืนเวอร์ชันนี้
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Foreign Language Artifact Warning + One-Click 100% Thai Cleaner */}
                      {draft.language !== 'en' && activeForeignReport.totalMatches > 0 && (
                        <div className="bg-rose-950/45 border border-rose-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="font-bold text-rose-200 flex flex-wrap items-center gap-2">
                              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                              <span>
                                ตรวจพบคำภาษาอื่นปนในตอนที่ {activeChapter.chapter_number} จำนวน{' '}
                                {activeForeignReport.totalMatches} จุด
                              </span>
                              <span className="text-[10px] font-normal text-rose-300/90">
                                ({[
                                  activeForeignReport.cjkCount > 0
                                    ? `จีน/CJK ${activeForeignReport.cjkCount}`
                                    : '',
                                  activeForeignReport.englishCount > 0
                                    ? `อังกฤษ ${activeForeignReport.englishCount}`
                                    : '',
                                  activeForeignReport.vietnameseCount > 0
                                    ? `เวียดนาม ${activeForeignReport.vietnameseCount}`
                                    : '',
                                  activeForeignReport.otherScriptCount > 0
                                    ? `ภาษาอื่น ${activeForeignReport.otherScriptCount}`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' • ')})
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {activeForeignReport.samples.slice(0, 10).map((word, idx) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded bg-rose-900/60 border border-rose-500/30 text-[10px] text-rose-200 font-mono"
                                >
                                  {word}
                                </span>
                              ))}
                              {activeForeignReport.totalMatches > 10 && (
                                <span className="text-[10px] text-rose-300/80 self-center">
                                  ...และอีก {activeForeignReport.totalMatches - 10} จุด
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleAiCleanForeignLanguage}
                            disabled={Boolean(aiBusyTask)}
                            className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-xs font-bold flex items-center space-x-1.5 shrink-0 shadow"
                          >
                            {aiBusyTask?.startsWith('clean_lang_') ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5" />
                            )}
                            <span>🧹 ล้างคำต่างภาษาเป็นไทยล้วน 100%</span>
                          </button>
                        </div>
                      )}

                      {/* Novel Editor / Reader Canvas */}
                      <div className="bg-studio-950 border border-studio-800 rounded-xl overflow-hidden">
                        <div className="px-4 py-2.5 bg-studio-900/70 border-b border-studio-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="font-bold text-white flex items-center space-x-2 flex-1 min-w-[220px]">
                            <span className="shrink-0 text-amber-300">
                              ตอนที่ {activeChapter.chapter_number}:
                            </span>
                            <input
                              type="text"
                              value={activeChapter.title}
                              onChange={(e) =>
                                updateChapterField(activeChapter.chapter_number, {
                                  title: e.target.value,
                                })
                              }
                              placeholder={`ชื่อตอนที่ ${activeChapter.chapter_number}...`}
                              title="คลิกเพื่อแก้ไขชื่อตอน"
                              className="bg-studio-950/70 hover:bg-studio-950 focus:bg-studio-950 border border-transparent hover:border-studio-700 focus:border-emerald-500/60 rounded-lg px-2 py-0.5 text-xs font-bold text-white outline-none flex-1 min-w-[140px] transition"
                            />
                            {activeChapter.status === 'approved' && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold shrink-0">
                                ✅ อนุมัติแล้ว
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400 flex items-center space-x-3">
                            <span>
                              {activeChapter.content.trim().length.toLocaleString()} ตัวอักษร
                            </span>
                            <span>
                              ~{countThaiWordsApprox(activeChapter.content).toLocaleString()} คำ
                            </span>
                            <span
                              className={
                                currentChapterTokens > chapterBudget.availableOutputTokens
                                  ? 'text-rose-400 font-bold'
                                  : 'text-cyan-300'
                              }
                            >
                              ~{currentChapterTokens.toLocaleString()} tokens
                            </span>
                          </div>
                        </div>

                        {viewMode === 'edit' ? (
                          <textarea
                            rows={20}
                            value={activeChapter.content}
                            readOnly={activeChapter.status === 'approved'}
                            onChange={(e) =>
                              updateChapterField(activeChapter.chapter_number, {
                                content: e.target.value,
                                status: e.target.value.trim() ? 'draft' : 'outline',
                                estimated_tokens: estimateTextTokens(e.target.value),
                              })
                            }
                            placeholder={`กดปุ่ม "✨ สั่ง AI เขียนตอนที่ ${activeChapter.chapter_number}" ด้านบน หรือพิมพ์เนื้อหานิยายเองตรงนี้ได้เลย...\n\nคุณสามารถแก้ไขเนื้อหาได้ทุกบรรทัด หรือสั่งให้ AI ช่วยแก้ไขด้านล่างจนกว่าจะพอใจ แล้วค่อยกดอนุมัติเพื่อไปเขียนตอนต่อไป`}
                            className="w-full bg-studio-950 px-5 py-4 text-sm text-gray-100 leading-8 outline-none resize-y font-sans"
                          />
                        ) : (
                          <div className="px-7 py-6 max-h-[640px] overflow-y-auto space-y-4 bg-[#0d1017]">
                            <h3 className="text-lg font-bold text-emerald-200 border-b border-studio-800 pb-2">
                              ตอนที่ {activeChapter.chapter_number}: {activeChapter.title}
                            </h3>
                            {activeChapter.content.trim() ? (
                              activeChapter.content
                                .split(/\n+/)
                                .filter((p) => p.trim().length > 0)
                                .map((para, pIdx) => (
                                  <p
                                    key={pIdx}
                                    className="text-[15px] text-gray-200 leading-8 indent-8 whitespace-pre-wrap"
                                  >
                                    {para.trim()}
                                  </p>
                                ))
                            ) : (
                              <p className="text-xs text-gray-500 italic">
                                ยังไม่มีเนื้อหาในตอนนี้
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* AI Revision / Polish Box (only when chapter has content & not locked) */}
                      {activeChapter.content.trim() && activeChapter.status !== 'approved' && (
                        <div className="bg-studio-950 border border-indigo-500/35 rounded-xl p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-xs font-bold text-indigo-300 flex items-center space-x-1.5">
                              <Wand2 className="w-4 h-4" />
                              <span>สั่งให้ AI ช่วยแก้ไข / ปรับปรุงตอนนี้ตามใจคุณ</span>
                            </h4>
                            {revisePlan && (
                              <span className="text-[11px] text-gray-400">
                                รอบรีไรท์: Input ~{revisePlan.inputTokens.toLocaleString()} + Output สูงสุด{' '}
                                {revisePlan.maxOutputTokens.toLocaleString()} /{' '}
                                {revisePlan.contextLimit.toLocaleString()} tok
                              </span>
                            )}
                          </div>

                          {revisePlan?.warning && (
                            <div className="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-500/40 rounded-lg px-3 py-2 flex items-start space-x-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span>{revisePlan.warning}</span>
                            </div>
                          )}

                          <div className="flex flex-wrap gap-1.5">
                            {QUICK_REVISION_CHIPS.map((chip) => (
                              <button
                                key={chip.label}
                                type="button"
                                onClick={() => setRevisionInstruction(chip.prompt)}
                                className="px-2.5 py-1 rounded-full bg-studio-900 hover:bg-indigo-600/25 border border-studio-700 hover:border-indigo-400/50 text-[11px] text-gray-300 hover:text-indigo-200 transition"
                              >
                                {chip.label}
                              </button>
                            ))}
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={revisionInstruction}
                              onChange={(e) => setRevisionInstruction(e.target.value)}
                              placeholder="พิมพ์สิ่งที่อยากให้แก้ เช่น 'เปลี่ยนให้พระเอกดูใจอ่อนตอนเห็นนางเอกร้องไห้ และเพิ่มบทสนทนาให้ยาวขึ้น'..."
                              className="flex-1 bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() => handleAiReviseChapter()}
                              disabled={Boolean(aiBusyTask) || !revisionInstruction.trim()}
                              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-bold flex items-center justify-center space-x-1.5 shrink-0"
                            >
                              {aiBusyTask?.startsWith('revise_ch_') ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Wand2 className="w-3.5 h-3.5" />
                              )}
                              <span>ให้ AI แก้ไขตอนนี้</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Approval & Continuity Memory Box */}
                      <div
                        className={`rounded-xl p-4 border space-y-3 ${
                          activeChapter.status === 'approved'
                            ? 'bg-emerald-950/35 border-emerald-500/50'
                            : 'bg-studio-950 border-studio-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-emerald-300 flex items-center space-x-1.5">
                            <Brain className="w-4 h-4" />
                            <span>
                              ความจำต่อเนื่องของตอนที่ {activeChapter.chapter_number} (จะส่งต่อให้ตอนที่{' '}
                              {activeChapter.chapter_number + 1} จำได้แม่นยำโดยไม่เปลือง Context)
                            </span>
                          </h4>
                          {activeChapter.content.trim() && (
                            <button
                              type="button"
                              onClick={handleRefreshContinuityOnly}
                              disabled={Boolean(aiBusyTask)}
                              className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-cyan-300 flex items-center space-x-1"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${
                                  aiBusyTask === 'summarize' ? 'animate-spin' : ''
                                }`}
                              />
                              <span>ให้ AI สรุปความจำตอนนี้</span>
                            </button>
                          )}
                        </div>

                        <textarea
                          rows={3}
                          value={activeChapter.continuity_summary}
                          onChange={(e) =>
                            updateChapterField(activeChapter.chapter_number, {
                              continuity_summary: e.target.value,
                            })
                          }
                          placeholder="เมื่อคุณกดปุ่ม 'อนุมัติตอนนี้' ด้านล่าง ระบบจะให้ AI สรุปเหตุการณ์สำคัญ ความสัมพันธ์ และปมค้างของตอนนี้ให้อัตโนมัติ (หรือพิมพ์แก้เองก็ได้)"
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-3 py-2 text-xs text-gray-200 leading-relaxed"
                        />

                        {draft.language !== 'en' && continuityForeignReport.totalMatches > 0 && (
                          <div className="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-500/40 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
                            <span>
                              ⚠️ ความจำต่อเนื่องยังมีคำต่างภาษาปน ({continuityForeignReport.samples.slice(0, 5).join(', ')}) แนะนำกด &ldquo;ให้ AI สรุปความจำตอนนี้&rdquo; ใหม่เพื่อกันภาษาปนลามไปตอนถัดไป
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          {activeChapter.status !== 'approved' ? (
                            <>
                              <span className="text-[11px] text-gray-400">
                                ตรวจอ่านและแก้ไขจนพอใจแล้ว กดปุ่มนี้เพื่อล็อกตอนและสรุปความจำสำหรับตอนต่อไป
                              </span>
                              <button
                                type="button"
                                onClick={handleApproveChapter}
                                disabled={Boolean(aiBusyTask) || !activeChapter.content.trim()}
                                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center space-x-2 shadow-lg shadow-emerald-900/40"
                              >
                                {aiBusyTask === 'approve_summarize' ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-4 h-4" />
                                )}
                                <span>
                                  พอใจแล้ว! อนุมัติตอนที่ {activeChapter.chapter_number} &amp; สรุปความจำ
                                </span>
                              </button>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center space-x-2 text-xs text-emerald-300 font-semibold">
                                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                                <span>
                                  ตอนที่ {activeChapter.chapter_number} ผ่านการตรวจอนุมัติและบันทึกความจำเรียบร้อยแล้ว!
                                </span>
                              </div>
                              {nextChapter ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedChapterNum(nextChapter.chapter_number)}
                                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-2 shadow"
                                >
                                  <span>
                                    ไปเขียนตอนต่อไป (ตอนที่ {nextChapter.chapter_number}:{' '}
                                    {nextChapter.title})
                                  </span>
                                  <ArrowRight className="w-4 h-4" />
                                </button>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab('guide')}
                                    className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                                  >
                                    ➕ เพิ่มไกด์ตอนต่อไป
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleExportNovel('md', true)}
                                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center space-x-1"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>ส่งออกนิยายฉบับสมบูรณ์ (.MD)</span>
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};
