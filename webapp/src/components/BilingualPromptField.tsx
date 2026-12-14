'use client';

import React, { useState } from 'react';
import { Languages, Loader2, Check, Undo2, Eye } from 'lucide-react';
import { containsThai, translateLightweight } from '../lib/lightTranslate';

export interface BilingualPromptFieldProps {
  label: string;
  labelClassName?: string;
  value: string;
  onChange: (newEnglishValue: string) => void;
  /** Controlled Thai edit draft: string = editing in Thai, undefined = English mode */
  thaiDraft?: string;
  onThaiDraftChange?: (draft: string | undefined) => void;
  isTranslatingExternal?: boolean;
  onError?: (msg: string) => void;
  as?: 'textarea' | 'input';
  rows?: number;
  placeholder?: string;
  className?: string;
  compact?: boolean;
  textareaRef?: React.Ref<HTMLTextAreaElement>;
}

export const BilingualPromptField: React.FC<BilingualPromptFieldProps> = ({
  label,
  labelClassName,
  value,
  onChange,
  thaiDraft: controlledThaiDraft,
  onThaiDraftChange,
  isTranslatingExternal = false,
  onError,
  as = 'textarea',
  rows = 3,
  placeholder,
  className = '',
  compact = false,
  textareaRef,
}) => {
  const [internalThaiDraft, setInternalThaiDraft] = useState<string | undefined>(undefined);
  const [isTranslatingLocal, setIsTranslatingLocal] = useState(false);
  const [showOriginalEn, setShowOriginalEn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isControlled = onThaiDraftChange !== undefined;
  const thaiDraft = isControlled ? controlledThaiDraft : internalThaiDraft;
  const setThaiDraft = (next: string | undefined) => {
    if (isControlled) {
      onThaiDraftChange?.(next);
    } else {
      setInternalThaiDraft(next);
    }
  };

  const isThaiMode = thaiDraft !== undefined;
  const isBusy = isTranslatingLocal || isTranslatingExternal;
  const hasThaiInEnBox = !isThaiMode && containsThai(value);

  const handleTranslateToThai = async () => {
    if (!value.trim() || isBusy) return;
    setLocalError(null);
    setIsTranslatingLocal(true);
    try {
      const th = await translateLightweight(value, 'en2th');
      setThaiDraft(th);
    } catch (err: any) {
      const msg = err?.message || 'แปลเป็นภาษาไทยไม่สำเร็จ';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setIsTranslatingLocal(false);
    }
  };

  const handleTranslateBackToEn = async () => {
    const sourceText = isThaiMode ? thaiDraft || '' : value;
    if (!sourceText.trim() || isBusy) return;
    setLocalError(null);
    setIsTranslatingLocal(true);
    try {
      const en = await translateLightweight(sourceText, 'th2en');
      onChange(en);
      if (isThaiMode) {
        setThaiDraft(undefined);
        setShowOriginalEn(false);
      }
    } catch (err: any) {
      const msg = err?.message || 'แปลกลับเป็นภาษาอังกฤษไม่สำเร็จ';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setIsTranslatingLocal(false);
    }
  };

  const handleCancelThaiEdit = () => {
    setThaiDraft(undefined);
    setShowOriginalEn(false);
    setLocalError(null);
  };

  const baseInputClasses = isThaiMode
    ? 'w-full rounded-lg bg-emerald-950/20 border border-emerald-500/60 focus:border-emerald-400 text-emerald-50 leading-relaxed focus:outline-none'
    : 'w-full rounded-lg bg-studio-900 border border-studio-800 focus:border-indigo-500 text-gray-100 leading-relaxed focus:outline-none';

  const padClasses = as === 'input' ? 'px-2 py-1 text-[11px]' : 'p-2 text-[11px]';

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <label className={labelClassName || 'text-[10px] text-gray-400 flex items-center gap-1.5'}>
          <span>{label}</span>
          {isThaiMode && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold">
              🇹🇭 โหมดแก้ไขภาษาไทย
            </span>
          )}
        </label>

        <div className="flex items-center gap-1">
          {isThaiMode ? (
            <>
              <button
                type="button"
                onClick={() => setShowOriginalEn((v) => !v)}
                className="px-1.5 py-0.5 rounded bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[10px] text-gray-300 hover:text-white flex items-center gap-1 transition"
                title="ดูต้นฉบับภาษาอังกฤษเดิม"
              >
                <Eye className="w-2.5 h-2.5" />
                <span>{showOriginalEn ? 'ซ่อน EN เดิม' : 'ดู EN เดิม'}</span>
              </button>
              <button
                type="button"
                onClick={handleCancelThaiEdit}
                disabled={isBusy}
                className="px-1.5 py-0.5 rounded bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[10px] text-gray-400 hover:text-rose-300 flex items-center gap-1 transition disabled:opacity-40"
                title="ยกเลิกการแก้ภาษาไทย กลับไปใช้ EN เดิม"
              >
                <Undo2 className="w-2.5 h-2.5" />
                <span>ยกเลิก</span>
              </button>
              <button
                type="button"
                onClick={handleTranslateBackToEn}
                disabled={isBusy || !(thaiDraft || '').trim()}
                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 shadow-sm transition"
                title="แปลข้อความที่แก้ไขแล้วกลับเป็นภาษาอังกฤษเพื่อส่งให้โมเดลเจนภาพ/วิดีโอ"
              >
                {isBusy ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                ) : (
                  <Check className="w-2.5 h-2.5" />
                )}
                <span>{isBusy ? 'กำลังแปล...' : 'แปลกลับเป็น EN'}</span>
              </button>
            </>
          ) : hasThaiInEnBox ? (
            <button
              type="button"
              onClick={handleTranslateBackToEn}
              disabled={isBusy}
              className="px-2 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/40 text-indigo-200 text-[10px] font-semibold flex items-center gap-1 transition disabled:opacity-40"
              title="แปลภาษาไทยในช่องนี้เป็นภาษาอังกฤษทันที"
            >
              {isBusy ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <Languages className="w-2.5 h-2.5" />
              )}
              <span>{isBusy ? 'กำลังแปล...' : 'แปลเป็น EN ตอนนี้'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleTranslateToThai}
              disabled={isBusy || !value.trim()}
              className="px-2 py-0.5 rounded bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-teal-200 text-[10px] font-semibold flex items-center gap-1 transition disabled:opacity-40"
              title="แปลเป็นภาษาไทย (ใช้ตัวแปลเบา ไม่ใช้ LLM ใหญ่) เพื่ออ่านและแก้ไขให้ถูกต้อง แล้วค่อยแปลกลับเป็นอังกฤษ"
            >
              {isBusy ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <Languages className="w-2.5 h-2.5" />
              )}
              <span>
                {isBusy
                  ? 'กำลังแปล...'
                  : compact
                  ? 'แปลเป็นไทย'
                  : 'แปลเป็นไทยเพื่อแก้ไข'}
              </span>
            </button>
          )}
        </div>
      </div>

      {as === 'input' ? (
        <input
          type="text"
          value={isThaiMode ? thaiDraft : value}
          onChange={(e) => {
            if (isThaiMode) {
              setThaiDraft(e.target.value);
            } else {
              onChange(e.target.value);
            }
          }}
          placeholder={placeholder}
          className={`${baseInputClasses} ${padClasses} ${className}`}
        />
      ) : (
        <textarea
          ref={textareaRef}
          rows={rows}
          value={isThaiMode ? thaiDraft : value}
          onChange={(e) => {
            if (isThaiMode) {
              setThaiDraft(e.target.value);
            } else {
              onChange(e.target.value);
            }
          }}
          placeholder={placeholder}
          className={`${baseInputClasses} ${padClasses} ${className}`}
        />
      )}

      {isThaiMode && (
        <div className="text-[10px] text-emerald-300/80 leading-snug">
          💡 แก้ไขข้อความภาษาไทยได้เลย (แท็ก <code className="text-amber-300">[char_id]</code>,{' '}
          <code className="text-amber-300">&lt;image1&gt;</code> จะถูกรักษาไว้อัตโนมัติ) เสร็จแล้วกด{' '}
          <strong className="text-emerald-200">&quot;แปลกลับเป็น EN&quot;</strong> หรือกดบันทึก/เจนภาพ ระบบจะแปลกลับเป็นอังกฤษให้อัตโนมัติ
        </div>
      )}

      {isThaiMode && showOriginalEn && (
        <div className="rounded-lg bg-studio-950/90 border border-studio-800 px-2 py-1.5 text-[10px] text-gray-400 leading-relaxed">
          <span className="font-semibold text-gray-300">ต้นฉบับ EN เดิม: </span>
          {value}
        </div>
      )}

      {localError && (
        <div className="text-[10px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded px-2 py-1">
          ⚠️ {localError}
        </div>
      )}
    </div>
  );
};
