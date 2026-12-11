'use client';

import React, { useMemo, useState } from 'react';
import {
  Palette,
  ChevronDown,
  ChevronUp,
  Save,
  Plus,
  RotateCcw,
  Trash2,
  CheckCircle2,
  Ban,
  MessageSquareQuote,
  Feather,
  Loader2,
  Check,
  X,
} from 'lucide-react';
import { NovelWriterProject, NovelWriterStylePreset } from '../types';
import { buildWritingStyleDirectiveBlock, estimateTextTokens } from '../lib/novelWriter';

interface WritingStylePanelProps {
  draft: NovelWriterProject;
  presets: NovelWriterStylePreset[];
  onChangeFields: (
    patch: Partial<
      Pick<
        NovelWriterProject,
        'writing_style_preset_id' | 'writing_style' | 'pronoun_rules' | 'must_do_rules' | 'must_not_do_rules'
      >
    >
  ) => void;
  onSavePreset: (payload: {
    id?: string;
    createNew?: boolean;
    name: string;
    category: string;
    description: string;
    language_tone: string;
    pronoun_rules: string;
    must_do_rules: string;
    must_not_do_rules: string;
  }) => Promise<NovelWriterStylePreset | null>;
  onResetPreset: (id: string) => Promise<NovelWriterStylePreset | null>;
  onDeletePreset: (id: string) => Promise<boolean>;
  compact?: boolean;
}

function countRuleLines(text?: string): number {
  if (!text) return 0;
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean).length;
}

export const WritingStylePanel: React.FC<WritingStylePanelProps> = ({
  draft,
  presets,
  onChangeFields,
  onSavePreset,
  onResetPreset,
  onDeletePreset,
  compact = false,
}) => {
  const [expanded, setExpanded] = useState(!compact);
  const [savingPreset, setSavingPreset] = useState(false);
  const [showSaveAsForm, setShowSaveAsForm] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetCategory, setNewPresetCategory] = useState(draft.genre || 'กำหนดเอง');

  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === draft.writing_style_preset_id) || null,
    [presets, draft.writing_style_preset_id]
  );

  const styleTokens = useMemo(
    () => estimateTextTokens(buildWritingStyleDirectiveBlock(draft)),
    [draft.writing_style, draft.pronoun_rules, draft.must_do_rules, draft.must_not_do_rules]
  );

  const pronounLineCount = countRuleLines(draft.pronoun_rules);
  const mustDoLineCount = countRuleLines(draft.must_do_rules);
  const mustNotDoLineCount = countRuleLines(draft.must_not_do_rules);

  const isModifiedFromPreset = useMemo(() => {
    if (!selectedPreset) return false;
    return (
      (draft.writing_style || '').trim() !== (selectedPreset.language_tone || '').trim() ||
      (draft.pronoun_rules || '').trim() !== (selectedPreset.pronoun_rules || '').trim() ||
      (draft.must_do_rules || '').trim() !== (selectedPreset.must_do_rules || '').trim() ||
      (draft.must_not_do_rules || '').trim() !== (selectedPreset.must_not_do_rules || '').trim()
    );
  }, [
    selectedPreset,
    draft.writing_style,
    draft.pronoun_rules,
    draft.must_do_rules,
    draft.must_not_do_rules,
  ]);

  const handleSelectPreset = (presetId: string) => {
    if (!presetId) {
      onChangeFields({ writing_style_preset_id: undefined });
      return;
    }
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;

    const hasCustomContent =
      Boolean(draft.pronoun_rules?.trim()) ||
      Boolean(draft.must_do_rules?.trim()) ||
      Boolean(draft.must_not_do_rules?.trim());

    if (
      hasCustomContent &&
      isModifiedFromPreset &&
      !window.confirm(
        `ต้องการโหลดสไตล์และกฎเหล็กจาก Preset "${found.name}" มาแทนที่ข้อความปัจจุบันในโปรเจกต์นี้ใช่ไหม?`
      )
    ) {
      return;
    }

    onChangeFields({
      writing_style_preset_id: found.id,
      writing_style: found.language_tone,
      pronoun_rules: found.pronoun_rules,
      must_do_rules: found.must_do_rules,
      must_not_do_rules: found.must_not_do_rules,
    });
  };

  const handleUpdateCurrentPreset = async () => {
    if (!selectedPreset) return;
    setSavingPreset(true);
    try {
      await onSavePreset({
        id: selectedPreset.id,
        createNew: false,
        name: selectedPreset.name,
        category: selectedPreset.category || draft.genre || 'กำหนดเอง',
        description: selectedPreset.description || '',
        language_tone: draft.writing_style || '',
        pronoun_rules: draft.pronoun_rules || '',
        must_do_rules: draft.must_do_rules || '',
        must_not_do_rules: draft.must_not_do_rules || '',
      });
    } finally {
      setSavingPreset(false);
    }
  };

  const handleCreateNewPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    setSavingPreset(true);
    try {
      const created = await onSavePreset({
        createNew: true,
        name: trimmed,
        category: newPresetCategory.trim() || draft.genre || 'กำหนดเอง',
        description: 'Preset สไตล์การเขียนและกฎเหล็กที่สร้างเอง',
        language_tone: draft.writing_style || '',
        pronoun_rules: draft.pronoun_rules || '',
        must_do_rules: draft.must_do_rules || '',
        must_not_do_rules: draft.must_not_do_rules || '',
      });
      if (created) {
        onChangeFields({ writing_style_preset_id: created.id });
        setShowSaveAsForm(false);
        setNewPresetName('');
      }
    } finally {
      setSavingPreset(false);
    }
  };

  const handleResetBuiltin = async () => {
    if (!selectedPreset?.is_builtin) return;
    if (!window.confirm(`ต้องการรีเซ็ต Preset "${selectedPreset.name}" กลับเป็นค่าตั้งต้นของระบบใช่ไหม?`)) {
      return;
    }
    setSavingPreset(true);
    try {
      const reset = await onResetPreset(selectedPreset.id);
      if (reset) {
        onChangeFields({
          writing_style_preset_id: reset.id,
          writing_style: reset.language_tone,
          pronoun_rules: reset.pronoun_rules,
          must_do_rules: reset.must_do_rules,
          must_not_do_rules: reset.must_not_do_rules,
        });
      }
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (!selectedPreset || selectedPreset.is_builtin) return;
    if (!window.confirm(`ต้องการลบ Preset "${selectedPreset.name}" ออกจากรายการใช่ไหม?`)) {
      return;
    }
    setSavingPreset(true);
    try {
      const ok = await onDeletePreset(selectedPreset.id);
      if (ok) {
        onChangeFields({ writing_style_preset_id: undefined });
      }
    } finally {
      setSavingPreset(false);
    }
  };

  return (
    <div
      className={`rounded-xl border ${
        compact
          ? 'bg-studio-950 border-violet-500/35 p-3.5'
          : 'bg-studio-950/90 border-violet-500/35 p-4'
      } space-y-3`}
    >
      {/* Header / Toggle Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center space-x-2 text-left text-xs font-bold text-violet-200 hover:text-white transition"
        >
          <Palette className="w-4 h-4 text-violet-400 shrink-0" />
          <span>
            สไตล์การเขียน ภาษา สรรพนาม &amp; กฎเหล็ก (Writing Style + DO / DON&apos;T)
          </span>
          {selectedPreset && (
            <span className="px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/40 text-violet-200 text-[10px] font-semibold">
              {selectedPreset.name}
              {isModifiedFromPreset ? ' • แก้ไขเพิ่มแล้ว' : ''}
            </span>
          )}
        </button>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          {pronounLineCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
              สรรพนาม {pronounLineCount} ข้อ
            </span>
          )}
          {mustDoLineCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              ต้องทำ {mustDoLineCount} ข้อ
            </span>
          )}
          {mustNotDoLineCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
              ห้ามทำ {mustNotDoLineCount} ข้อ
            </span>
          )}
          {styleTokens > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-studio-900 text-gray-400 border border-studio-700">
              ~{styleTokens} tok
            </span>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-gray-300 flex items-center space-x-1"
          >
            <span>{expanded ? 'ซ่อน' : 'ปรับสไตล์ & กฎเหล็ก'}</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 pt-1">
          {/* Preset Picker & Save Controls */}
          <div className="bg-studio-900/80 border border-studio-800 rounded-lg p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[220px]">
                <label className="text-[11px] text-gray-400 block mb-1">
                  เลือก Preset สไตล์การเขียน (โหลดแล้วแก้ไขต่อได้อิสระทุกช่อง)
                </label>
                <select
                  value={draft.writing_style_preset_id || ''}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="w-full bg-studio-950 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-violet-500 outline-none"
                >
                  <option value="">— กำหนดเอง (ไม่ผูกกับ Preset) —</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.is_builtin ? '' : '(สร้างเอง)'} — {p.category}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-4">
                {selectedPreset && (
                  <button
                    type="button"
                    onClick={handleUpdateCurrentPreset}
                    disabled={savingPreset}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center space-x-1 transition ${
                      isModifiedFromPreset
                        ? 'bg-violet-600 hover:bg-violet-500 border-violet-400/60 text-white'
                        : 'bg-studio-950 hover:bg-studio-800 border-studio-700 text-gray-300'
                    }`}
                    title="บันทึกข้อความที่แก้ไขใน 4 ช่องนี้ทับลง Preset ปัจจุบันเพื่อเก็บไว้ใช้เรื่องอื่น"
                  >
                    {savingPreset ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Save className="w-3 h-3" />
                    )}
                    <span>บันทึกทับ Preset นี้</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setNewPresetName(
                      selectedPreset ? `${selectedPreset.name} (ฉบับปรับเอง)` : ''
                    );
                    setNewPresetCategory(draft.genre || 'กำหนดเอง');
                    setShowSaveAsForm((v) => !v);
                  }}
                  disabled={savingPreset}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center space-x-1 transition"
                  title="บันทึกสไตล์และกฎเหล็กชุดนี้เป็น Preset ใหม่ไว้เรียกใช้ในนิยายเรื่องอื่น"
                >
                  <Plus className="w-3 h-3" />
                  <span>บันทึกเป็น Preset ใหม่</span>
                </button>

                {selectedPreset?.is_builtin && (
                  <button
                    type="button"
                    onClick={handleResetBuiltin}
                    disabled={savingPreset}
                    className="px-2 py-1.5 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-400 hover:text-amber-300 text-[11px] flex items-center space-x-1"
                    title="รีเซ็ต Preset หลักนี้กลับเป็นค่าตั้งต้น"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>รีเซ็ต</span>
                  </button>
                )}

                {selectedPreset && !selectedPreset.is_builtin && (
                  <button
                    type="button"
                    onClick={handleDeleteCustom}
                    disabled={savingPreset}
                    className="px-2 py-1.5 rounded-lg bg-studio-950 hover:bg-rose-900/60 border border-studio-700 text-gray-400 hover:text-rose-200 text-[11px] flex items-center space-x-1"
                    title="ลบ Preset ที่สร้างเองนี้"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>ลบ</span>
                  </button>
                )}
              </div>
            </div>

            {selectedPreset?.description && (
              <p className="text-[11px] text-gray-400">{selectedPreset.description}</p>
            )}

            {/* Inline Save-As-New-Preset Form */}
            {showSaveAsForm && (
              <form
                onSubmit={handleCreateNewPreset}
                className="pt-2 border-t border-studio-800 flex flex-wrap items-end gap-2"
              >
                <div className="flex-1 min-w-[200px]">
                  <label className="text-[10px] text-emerald-300 block mb-1">
                    ชื่อ Preset ใหม่ *
                  </label>
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="เช่น 🔥 สไตล์ดราม่า 18+ สรรพนามพี่-หนู"
                    className="w-full bg-studio-950 border border-emerald-500/50 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    required
                  />
                </div>
                <div className="w-44">
                  <label className="text-[10px] text-gray-400 block mb-1">หมวดหมู่ / แนว</label>
                  <input
                    type="text"
                    value={newPresetCategory}
                    onChange={(e) => setNewPresetCategory(e.target.value)}
                    placeholder="เช่น ดราม่า / 18+"
                    className="w-full bg-studio-950 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPreset || !newPresetName.trim()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center space-x-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>สร้าง Preset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveAsForm(false)}
                  className="p-1.5 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-gray-400"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>

          {/* 4 Detailed Editable Fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* 1. Language & Tone */}
            <div>
              <label className="text-xs font-semibold text-violet-200 flex items-center space-x-1.5 mb-1">
                <Feather className="w-3.5 h-3.5 text-violet-400" />
                <span>การใช้ภาษา สำนวน &amp; จังหวะการบรรยาย</span>
              </label>
              <textarea
                rows={4}
                value={draft.writing_style || ''}
                onChange={(e) => onChangeFields({ writing_style: e.target.value })}
                placeholder="เช่น ภาษาไทยสละสลวย บรรยายอารมณ์และประสาทสัมผัสละเอียด ใช้ประโยคสั้น-ยาวสลับจังหวะ เน้นบรรยากาศสมจริง..."
                className="w-full bg-studio-900 border border-studio-700 focus:border-violet-500 rounded-lg px-3 py-2 text-xs text-white leading-relaxed outline-none"
              />
            </div>

            {/* 2. Pronoun & Dialogue Address Rules */}
            <div>
              <label className="text-xs font-semibold text-sky-200 flex items-center space-x-1.5 mb-1">
                <MessageSquareQuote className="w-3.5 h-3.5 text-sky-400" />
                <span>กฎสรรพนาม &amp; คำเรียกแทนตัว</span>
              </label>
              <textarea
                rows={4}
                value={draft.pronoun_rules || ''}
                onChange={(e) => onChangeFields({ pronoun_rules: e.target.value })}
                placeholder={`เช่น\n- บทบรรยายใช้ "เขา/เธอ" สลับชื่อเล่น\n- พระเอกแทนตัวว่า "ผม" เรียกนางเอกว่า "พี่/คุณ"\n- นางเอกแทนตัวว่า "ฉัน" กับคนทั่วไป และ "แม่" กับลูกชาย`}
                className="w-full bg-studio-900 border border-sky-500/35 focus:border-sky-400 rounded-lg px-3 py-2 text-xs text-white leading-relaxed outline-none"
              />
            </div>

            {/* 3. Must-Do Iron Rules */}
            <div>
              <label className="text-xs font-semibold text-emerald-300 flex items-center space-x-1.5 mb-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>กฎเหล็กที่ต้องทำ (บังคับปฏิบัติทุกตอน)</span>
              </label>
              <textarea
                rows={4}
                value={draft.must_do_rules || ''}
                onChange={(e) => onChangeFields({ must_do_rules: e.target.value })}
                placeholder={`ใส่ทีละข้อ เช่น\n- ขยี้รายละเอียดอารมณ์ ภาษากาย และสีหน้าของตัวละครทุกฉากสำคัญ\n- เขียนบทสนทนาโต้ตอบที่เป็นธรรมชาติแบบคนไทยพูดจริง\n- จบตอนด้วยอารมณ์ค้างคาหรือปมส่งต่อตอนหน้า`}
                className="w-full bg-studio-900 border border-emerald-500/35 focus:border-emerald-400 rounded-lg px-3 py-2 text-xs text-white leading-relaxed outline-none"
              />
            </div>

            {/* 4. Must-Not-Do Iron Rules */}
            <div>
              <label className="text-xs font-semibold text-rose-300 flex items-center space-x-1.5 mb-1">
                <Ban className="w-3.5 h-3.5 text-rose-400" />
                <span>กฎเหล็กที่ห้ามทำเด็ดขาด</span>
              </label>
              <textarea
                rows={4}
                value={draft.must_not_do_rules || ''}
                onChange={(e) => onChangeFields({ must_not_do_rules: e.target.value })}
                placeholder={`ใส่ทีละข้อ เช่น\n- ห้ามตัดฉากเข้าโคมไฟหรือสรุปข้ามฉากสำคัญ\n- ห้ามใช้สำนวนแปลตรงจากภาษาอังกฤษ\n- ห้ามแทรกคำสั่งสอนศีลธรรมจากผู้บรรยาย`}
                className="w-full bg-studio-900 border border-rose-500/35 focus:border-rose-400 rounded-lg px-3 py-2 text-xs text-white leading-relaxed outline-none"
              />
            </div>
          </div>

          <p className="text-[10px] text-gray-500">
            💡 ทุกช่องด้านบนจะถูกส่งเข้าไปใน System Prompt ของ Qwen4 โดยตรงทั้งตอน <strong>สั่งเขียนตอนใหม่</strong> และ <strong>สั่งแก้ไขตอน</strong> พร้อมคำนวณงบ Context ให้โดยอัตโนมัติ
          </p>
        </div>
      )}
    </div>
  );
};
