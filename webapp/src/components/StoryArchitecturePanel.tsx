'use client';

import React, { useMemo, useState } from 'react';
import {
  GitBranch,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Lock,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import {
  NovelWriterBeatType,
  NovelWriterEndingStyle,
  NovelWriterNarrativeStructure,
  NovelWriterProject,
  NovelWriterStoryBeat,
} from '../types';
import {
  BEAT_TYPE_OPTIONS,
  ENDING_STYLE_OPTIONS,
  NARRATIVE_BLUEPRINT_PRESETS,
  NARRATIVE_STRUCTURE_OPTIONS,
  PLOT_TWIST_OPTIONS,
  buildNarrativeArchitectureBlock,
  createEmptyStoryBeat,
  estimateTextTokens,
  hasCustomNarrativeArchitecture,
} from '../lib/novelWriter';

interface StoryArchitecturePanelProps {
  draft: NovelWriterProject;
  onChangeFields: (
    patch: Partial<
      Pick<
        NovelWriterProject,
        | 'narrative_structure'
        | 'ending_style'
        | 'plot_twists'
        | 'twist_blueprint'
        | 'story_beats'
      >
    >
  ) => void;
}

export const StoryArchitecturePanel: React.FC<StoryArchitecturePanelProps> = ({
  draft,
  onChangeFields,
}) => {
  const isConfigured = hasCustomNarrativeArchitecture(draft);
  const [expanded, setExpanded] = useState<boolean>(true);

  const beats = Array.isArray(draft.story_beats) ? draft.story_beats : [];
  const plotTwists = Array.isArray(draft.plot_twists) ? draft.plot_twists : [];

  const activeStructure = NARRATIVE_STRUCTURE_OPTIONS.find(
    (o) => o.id === (draft.narrative_structure || 'linear')
  );
  const activeEnding = draft.ending_style
    ? ENDING_STYLE_OPTIONS.find((o) => o.id === draft.ending_style)
    : undefined;

  const estimatedTokens = useMemo(() => {
    const block = buildNarrativeArchitectureBlock(draft);
    return block ? estimateTextTokens(block) : 0;
  }, [
    draft.narrative_structure,
    draft.ending_style,
    draft.plot_twists,
    draft.twist_blueprint,
    draft.story_beats,
    draft.target_chapters,
  ]);

  const handleApplyPreset = (presetId: string) => {
    const preset = NARRATIVE_BLUEPRINT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const hasExisting =
      beats.some((b) => b.title.trim() || b.detail.trim()) ||
      Boolean(draft.twist_blueprint?.trim());
    if (
      hasExisting &&
      !window.confirm(
        `ต้องการใช้สูตรโครงเรื่อง “${preset.name}” แทนที่ลำดับจังหวะและแผนหักมุมเดิมใช่ไหม?`
      )
    ) {
      return;
    }
    onChangeFields({
      narrative_structure: preset.narrative_structure,
      ending_style: preset.ending_style,
      plot_twists: [...preset.plot_twists],
      twist_blueprint: preset.twist_blueprint,
      story_beats: preset.buildBeats(draft.target_chapters || 8),
    });
    setExpanded(true);
  };

  const handleClearAll = () => {
    if (!isConfigured) return;
    if (
      !window.confirm(
        'ต้องการล้างการตั้งค่าโครงสร้างการเล่าเรื่อง แผนหักมุม และลำดับจังหวะทั้งหมดกลับเป็นแบบปกติใช่ไหม?'
      )
    ) {
      return;
    }
    onChangeFields({
      narrative_structure: undefined,
      ending_style: undefined,
      plot_twists: [],
      twist_blueprint: '',
      story_beats: [],
    });
  };

  const handleToggleTwist = (twistId: string) => {
    const next = plotTwists.includes(twistId)
      ? plotTwists.filter((id) => id !== twistId)
      : [...plotTwists, twistId];
    onChangeFields({ plot_twists: next });
  };

  const handleAddBeat = () => {
    const nextBeat = createEmptyStoryBeat(beats.length + 1);
    onChangeFields({ story_beats: [...beats, nextBeat] });
  };

  const handleUpdateBeat = (index: number, patch: Partial<NovelWriterStoryBeat>) => {
    const next = beats.map((b, i) => (i === index ? { ...b, ...patch } : b));
    onChangeFields({ story_beats: next });
  };

  const handleMoveBeat = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= beats.length) return;
    const next = [...beats];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    onChangeFields({ story_beats: next });
  };

  const handleRemoveBeat = (index: number) => {
    onChangeFields({ story_beats: beats.filter((_, i) => i !== index) });
  };

  return (
    <div className="bg-studio-900 border border-violet-500/35 rounded-xl overflow-hidden">
      {/* Header */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-studio-950/70 hover:bg-studio-950 transition text-left"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <GitBranch className="w-4 h-4 text-violet-400 shrink-0" />
          <span className="text-xs font-bold text-violet-200">
            โครงสร้างการเล่าเรื่อง ลำดับตอน &amp; แผนหักมุม (Story Architecture &amp; Plot Twists)
          </span>

          {draft.narrative_structure && draft.narrative_structure !== 'linear' && activeStructure && (
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-[10px] font-semibold text-cyan-200">
              {activeStructure.label}
            </span>
          )}
          {activeEnding && (
            <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/35 text-[10px] font-semibold text-rose-200">
              {activeEnding.label}
            </span>
          )}
          {plotTwists.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-semibold text-amber-200">
              หักมุม {plotTwists.length} ลูกเล่น
            </span>
          )}
          {beats.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-200">
              ลำดับจังหวะ {beats.length} จุด
            </span>
          )}
          {estimatedTokens > 0 && (
            <span className="text-[10px] text-gray-400">
              (~{estimatedTokens.toLocaleString()} tok)
            </span>
          )}
        </div>

        <div className="flex items-center space-x-2 text-[11px] text-gray-400 shrink-0">
          <span>{expanded ? 'ย่อ' : 'ขยาย'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {expanded && (
        <div className="p-4 space-y-5 border-t border-studio-800">
          {/* Section A: 1-Click Blueprints */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-gray-300 flex items-center space-x-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>สูตรโครงเรื่องสำเร็จรูป (คลิกเพื่อตั้งค่าทั้งชุด ปรับสัดส่วนตามจำนวนตอนให้อัตโนมัติ)</span>
              </div>
              {isConfigured && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="text-[10px] px-2 py-0.5 rounded bg-studio-800 hover:bg-rose-950/60 text-gray-400 hover:text-rose-200 border border-studio-700 flex items-center space-x-1 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>ล้างกลับเป็นปกติ</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {NARRATIVE_BLUEPRINT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.id)}
                  className="text-left p-2.5 rounded-lg bg-studio-950/80 hover:bg-violet-950/35 border border-studio-700 hover:border-violet-500/60 transition flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-white leading-tight">
                      {preset.name}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-500/35 text-[9px] font-semibold text-violet-200 shrink-0">
                      {preset.badge}
                    </span>
                  </div>
                  <p className="text-[10px] text-gray-400 leading-snug">
                    {preset.description}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Section B: Structure & Ending */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-cyan-200 block">
                โครงสร้างการเล่าเรื่อง (Narrative Structure)
              </label>
              <select
                value={draft.narrative_structure || 'linear'}
                onChange={(e) => {
                  const val = e.target.value as NovelWriterNarrativeStructure;
                  onChangeFields({ narrative_structure: val === 'linear' ? undefined : val });
                }}
                className="w-full bg-studio-950 border border-studio-700 focus:border-cyan-500/60 rounded-lg px-3 py-2 text-xs text-white"
              >
                {NARRATIVE_STRUCTURE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {activeStructure && (
                <p className="text-[11px] text-gray-400 leading-snug">
                  {activeStructure.desc}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-rose-200 block">
                ทิศทางตอนจบ (Ending Style)
              </label>
              <select
                value={draft.ending_style || ''}
                onChange={(e) => {
                  const val = e.target.value as NovelWriterEndingStyle | '';
                  onChangeFields({ ending_style: val || undefined });
                }}
                className="w-full bg-studio-950 border border-studio-700 focus:border-rose-500/60 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="">(ปล่อยให้ AI ตัดสินใจตามเรื่องย่อ)</option>
                {ENDING_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {activeEnding ? (
                <p className="text-[11px] text-gray-400 leading-snug">
                  {activeEnding.desc}
                </p>
              ) : (
                <p className="text-[11px] text-gray-500 leading-snug">
                  เลือกได้ทั้งจบสมหวัง หวานอมขม จบเลวร้าย โศกนาฏกรรม หรือจบหักมุมช็อกคนอ่าน
                </p>
              )}
            </div>
          </div>

          {/* Section C: Plot Twist Tricks & Blueprint */}
          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-amber-200 block">
              ลูกเล่นความแยบยล &amp; หักมุม (เลือกได้หลายข้อ)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PLOT_TWIST_OPTIONS.map((twist) => {
                const selected = plotTwists.includes(twist.id);
                return (
                  <button
                    key={twist.id}
                    type="button"
                    onClick={() => handleToggleTwist(twist.id)}
                    title={twist.desc}
                    className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                      selected
                        ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 font-semibold'
                        : 'bg-studio-950 border-studio-700 text-gray-400 hover:text-white hover:border-studio-600'
                    }`}
                  >
                    {selected ? '✓ ' : '+ '}
                    {twist.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-gray-300 block">
                แผนหักมุม / ความลับสำคัญ / เฉลยตอนจบ (Twist &amp; Ending Blueprint)
              </label>
              <textarea
                rows={3}
                value={draft.twist_blueprint || ''}
                onChange={(e) => onChangeFields({ twist_blueprint: e.target.value })}
                placeholder="เช่น: ตัวเอกแท้จริงเป็นคนฆ่าพี่ชายของนางเอกตั้งแต่ตอนเริ่มเรื่อง แต่แกล้งช่วยเธอสืบคดีเพื่อป้ายความผิดให้พระรอง ก่อนเผยธาตุแท้ในตอนจบ..."
                className="w-full bg-studio-950 border border-studio-700 focus:border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white leading-relaxed"
              />
            </div>
          </div>

          {/* Section D: Reorderable Story Beats Timeline */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-emerald-200">
                  ลำดับตอน &amp; จังหวะสำคัญของเรื่อง (Story Beats Timeline)
                </div>
                <p className="text-[10px] text-gray-400">
                  เรียงลำดับเหตุการณ์ตามที่ต้องการให้คนอ่านรับรู้ (ไม่จำเป็นต้องเรียงตามเวลาจริง) • ติ๊ก 🔒 ซ่อนเฉลยเพื่อไม่ให้ AI สปอยล์ก่อนถึงช่วงนั้น
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddBeat}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center space-x-1 transition shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มจังหวะ/เหตุการณ์</span>
              </button>
            </div>

            {beats.length === 0 ? (
              <div className="bg-studio-950/60 border border-dashed border-studio-700 rounded-lg p-4 text-center text-[11px] text-gray-400">
                ยังไม่ได้วางลำดับจังหวะเอง — สามารถคลิก <strong className="text-violet-300">สูตรโครงเรื่องสำเร็จรูป</strong> ด้านบน หรือกด <strong className="text-emerald-300">+ เพิ่มจังหวะ/เหตุการณ์</strong> เพื่อออกแบบลำดับตอนเองได้ครับ
              </div>
            ) : (
              <div className="space-y-2">
                {beats.map((beat, idx) => {
                  const typeMeta = BEAT_TYPE_OPTIONS.find((t) => t.id === beat.beat_type);
                  return (
                    <div
                      key={beat.id}
                      className={`bg-studio-950/90 border rounded-lg p-3 space-y-2 ${
                        beat.secret_until ? 'border-rose-500/45' : 'border-studio-700/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-studio-900 border border-studio-700 text-[10px] font-bold text-gray-300 shrink-0">
                          #{idx + 1}
                        </span>

                        <input
                          type="text"
                          value={beat.chapter_hint}
                          onChange={(e) =>
                            handleUpdateBeat(idx, { chapter_hint: e.target.value })
                          }
                          placeholder="เช่น ตอนที่ 1, ตอนที่ 4–5, ตอนจบ"
                          className="w-36 bg-studio-900 border border-studio-700 rounded px-2 py-1 text-[11px] text-cyan-200 font-semibold"
                        />

                        <select
                          value={beat.beat_type}
                          onChange={(e) =>
                            handleUpdateBeat(idx, {
                              beat_type: e.target.value as NovelWriterBeatType,
                            })
                          }
                          className={`border rounded px-2 py-1 text-[11px] font-semibold bg-studio-900 ${
                            typeMeta?.badgeClass || 'border-studio-700 text-gray-200'
                          }`}
                        >
                          {BEAT_TYPE_OPTIONS.map((t) => (
                            <option key={t.id} value={t.id} className="bg-studio-900 text-white">
                              {t.label}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          value={beat.title}
                          onChange={(e) => handleUpdateBeat(idx, { title: e.target.value })}
                          placeholder="หัวข้อจังหวะ เช่น เปิดด้วยฉากฆาตกรรมปริศนา..."
                          className="flex-1 min-w-[180px] bg-studio-900 border border-studio-700 rounded px-2.5 py-1 text-xs text-white font-semibold"
                        />

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveBeat(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 rounded bg-studio-900 hover:bg-studio-800 disabled:opacity-25 text-gray-400 hover:text-white border border-studio-800"
                            title="เลื่อนขึ้น"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveBeat(idx, 1)}
                            disabled={idx === beats.length - 1}
                            className="p-1 rounded bg-studio-900 hover:bg-studio-800 disabled:opacity-25 text-gray-400 hover:text-white border border-studio-800"
                            title="เลื่อนลง"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveBeat(idx)}
                            className="p-1 rounded bg-studio-900 hover:bg-rose-900/60 text-gray-400 hover:text-rose-200 border border-studio-800"
                            title="ลบจังหวะนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={2}
                        value={beat.detail}
                        onChange={(e) => handleUpdateBeat(idx, { detail: e.target.value })}
                        placeholder="รายละเอียดสิ่งที่ต้องเกิดขึ้น / เบาะแสที่ต้องหยอด หรือสิ่งที่จะเฉลยในช่วงนี้..."
                        className="w-full bg-studio-900 border border-studio-700/80 rounded px-2.5 py-1.5 text-xs text-white leading-relaxed"
                      />

                      <label className="inline-flex items-center space-x-1.5 text-[11px] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(beat.secret_until)}
                          onChange={(e) =>
                            handleUpdateBeat(idx, { secret_until: e.target.checked })
                          }
                          className="accent-rose-500"
                        />
                        <Lock
                          className={`w-3 h-3 ${
                            beat.secret_until ? 'text-rose-400' : 'text-gray-500'
                          }`}
                        />
                        <span
                          className={
                            beat.secret_until ? 'text-rose-300 font-semibold' : 'text-gray-400'
                          }
                        >
                          ซ่อนเฉลย (ตอนก่อนหน้าหยอดเบาะแสเท่านั้น ห้ามสปอยล์)
                        </span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
