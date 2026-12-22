'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { X, Search, Layers, User, Users, Check, Trash2, Loader2 } from 'lucide-react';

export interface PoseLibraryItem {
  id: string;
  pose_code: string;
  system_code: string;
  system_label_th: string;
  title_th: string;
  title_en: string;
  angle_code: string;
  person_count: number;
  is_nsfw: boolean;
  is_duo: boolean;
  is_group: boolean;
  is_custom: boolean;
  thumb_rel: string;
  image_rel: string;
  depth_rel: string;
  thumb_url: string;
  image_url: string;
  depth_url: string;
  has_depth: boolean;
}

interface PosePickerModalProps {
  open: boolean;
  initialPoseId?: string | null;
  initialMode?: 'image' | 'depth' | null;
  defaultPersonCount?: number;
  defaultAutoDescribe?: boolean;
  onClose: () => void;
  onSelect: (pose: PoseLibraryItem, mode: 'image' | 'depth', autoDescribe: boolean) => void;
  onClear?: () => void;
}

export default function PosePickerModal({
  open,
  initialPoseId,
  initialMode = 'image',
  defaultPersonCount,
  defaultAutoDescribe = true,
  onClose,
  onSelect,
  onClear,
}: PosePickerModalProps) {
  const [poses, setPoses] = useState<PoseLibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalLibrary, setTotalLibrary] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [personFilter, setPersonFilter] = useState<string>(
    defaultPersonCount && defaultPersonCount >= 1
      ? defaultPersonCount >= 3
        ? '3'
        : String(defaultPersonCount)
      : ''
  );
  const [angleFilter, setAngleFilter] = useState('');
  const [nsfwFilter, setNsfwFilter] = useState<'all' | 'true' | 'false'>('all');
  const [customOnly, setCustomOnly] = useState(false);
  const [refMode, setRefMode] = useState<'image' | 'depth'>(initialMode || 'image');
  const [autoDescribe, setAutoDescribe] = useState(defaultAutoDescribe);
  const [offset, setOffset] = useState(0);
  const limit = 48;

  useEffect(() => {
    if (open) {
      setQuery('');
      setAngleFilter('');
      setCustomOnly(false);
      setRefMode(initialMode || 'image');
      setAutoDescribe(defaultAutoDescribe);
      if (defaultPersonCount && defaultPersonCount >= 1) {
        setPersonFilter(defaultPersonCount >= 3 ? '3' : String(defaultPersonCount));
      } else {
        setPersonFilter('');
      }
      setOffset(0);
    }
  }, [open, initialMode, defaultPersonCount, defaultAutoDescribe]);

  const fetchPoses = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams();
      if (query.trim()) sp.set('q', query.trim());
      if (personFilter) sp.set('person_count', personFilter);
      if (angleFilter) sp.set('angle_code', angleFilter);
      if (nsfwFilter !== 'all') sp.set('is_nsfw', nsfwFilter);
      if (customOnly) sp.set('custom_only', 'true');
      sp.set('limit', String(limit));
      sp.set('offset', String(offset));

      const res = await fetch(`/api/novel/poses?${sp.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'โหลด Pose Library ไม่สำเร็จ');
      }
      setPoses(data.poses || []);
      setTotal(data.total || 0);
      setTotalLibrary(data.total_library || 0);
    } catch (e: any) {
      setError(e?.message || 'เกิดข้อผิดพลาดในการโหลด Pose');
      setPoses([]);
    } finally {
      setLoading(false);
    }
  }, [open, query, personFilter, angleFilter, nsfwFilter, customOnly, offset]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchPoses();
    }, 150);
    return () => clearTimeout(t);
  }, [fetchPoses]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-white">
              <Layers className="h-4 w-4 text-fuchsia-400" />
              เลือก Pose Preset
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] font-normal text-zinc-300">
                {total} / {totalLibrary} ท่า
              </span>
              {defaultPersonCount && defaultPersonCount >= 1 && (
                <span className="rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-0.5 text-[11px] font-normal text-fuchsia-200">
                  ตัวละครในฉาก: {defaultPersonCount} คน (กรองหลัก)
                </span>
              )}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              เชื่อมต่อตรงจาก Pose Library ของ comfyui-flux2-dashboard
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* Pose vs Depth toggle */}
            <div className="flex items-center rounded-lg border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setRefMode('image')}
                className={`rounded-md px-2.5 py-1 transition ${
                  refMode === 'image'
                    ? 'bg-fuchsia-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Pose Image
              </button>
              <button
                type="button"
                onClick={() => setRefMode('depth')}
                className={`rounded-md px-2.5 py-1 transition ${
                  refMode === 'depth'
                    ? 'bg-sky-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Depth Map
              </button>
            </div>
            {initialPoseId && onClear && (
              <button
                type="button"
                onClick={() => {
                  onClear();
                  onClose();
                }}
                className="flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                ล้างท่า
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-950/60 px-5 py-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              placeholder="ค้นหาชื่อท่า / รหัส (เช่น CGN, CDN, P001, นอน)..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-white placeholder-zinc-500 focus:border-fuchsia-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 p-0.5 text-xs">
            {[
              { val: '', label: 'ทั้งหมด' },
              { val: '1', label: '1 คน' },
              { val: '2', label: '2 คน' },
              { val: '3', label: '3+ คน' },
            ].map((opt) => (
              <button
                key={opt.val || 'all'}
                type="button"
                onClick={() => {
                  setPersonFilter(opt.val);
                  setOffset(0);
                }}
                className={`flex items-center gap-1 rounded-md px-2 py-1 ${
                  personFilter === opt.val
                    ? 'bg-zinc-700 text-white font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.val === '1' && <User className="h-3 w-3" />}
                {(opt.val === '2' || opt.val === '3') && <Users className="h-3 w-3" />}
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={angleFilter}
            onChange={(e) => {
              setAngleFilter(e.target.value);
              setOffset(0);
            }}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-fuchsia-500 focus:outline-none"
          >
            <option value="">ทุกมุม</option>
            <option value="front">front (หน้า)</option>
            <option value="diag">diag (เฉียง)</option>
            <option value="side">side (ข้าง)</option>
            <option value="high">high (มุมสูง)</option>
            <option value="low">low (มุมต่ำ)</option>
          </select>

          <select
            value={nsfwFilter}
            onChange={(e) => {
              setNsfwFilter(e.target.value as 'all' | 'true' | 'false');
              setOffset(0);
            }}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-fuchsia-500 focus:outline-none"
          >
            <option value="all">SFW + 18+</option>
            <option value="false">SFW เท่านั้น</option>
            <option value="true">18+ เท่านั้น</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setCustomOnly((v) => !v);
              setOffset(0);
            }}
            className={`rounded-lg border px-2.5 py-1.5 text-xs transition ${
              customOnly
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Custom เท่านั้น
          </button>
        </div>

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-fuchsia-400" />
              กำลังโหลด Pose Library...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-center text-sm text-red-300">
              {error}
            </div>
          ) : poses.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              ไม่พบท่าที่ตรงกับเงื่อนไข
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {poses.map((pose) => {
                const isSelected = initialPoseId === pose.id;
                const previewSrc =
                  refMode === 'depth' && pose.has_depth ? pose.depth_url : pose.thumb_url;
                return (
                  <button
                    key={pose.id}
                    type="button"
                    onClick={() => {
                      onSelect(pose, refMode, autoDescribe);
                      onClose();
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition ${
                      isSelected
                        ? 'border-fuchsia-500 bg-fuchsia-500/10 ring-2 ring-fuchsia-500/40'
                        : 'border-zinc-800 bg-zinc-950 hover:border-fuchsia-400/70'
                    }`}
                  >
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-zinc-900">
                      <img
                        src={previewSrc}
                        alt={pose.title_th}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      />
                      <div className="absolute left-1.5 top-1.5 flex flex-wrap gap-1">
                        <span className="rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-zinc-200">
                          {pose.person_count}P
                        </span>
                        {pose.is_nsfw && (
                          <span className="rounded bg-rose-600/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            18+
                          </span>
                        )}
                        {pose.is_custom && (
                          <span className="rounded bg-amber-500/85 px-1.5 py-0.5 text-[10px] font-medium text-black">
                            Custom
                          </span>
                        )}
                      </div>
                      {pose.has_depth && (
                        <span className="absolute bottom-1.5 right-1.5 rounded bg-sky-600/85 px-1.5 py-0.5 text-[9px] font-medium text-white">
                          Depth
                        </span>
                      )}
                      {isSelected && (
                        <div className="absolute right-1.5 top-1.5 rounded-full bg-fuchsia-500 p-0.5 text-white">
                          <Check className="h-3 w-3" />
                        </div>
                      )}
                    </div>
                    <div className="p-2">
                      <div className="truncate text-[11px] font-medium text-zinc-100">
                        {pose.title_th}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                        {pose.pose_code || pose.id} • {pose.angle_code}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 px-5 py-2.5 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              โหมดอ้างอิงที่เลือก:{' '}
              <strong className={refMode === 'depth' ? 'text-sky-300' : 'text-fuchsia-300'}>
                {refMode === 'depth' ? 'Depth Map' : 'Pose Image'}
              </strong>
            </span>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-fuchsia-500/30 bg-fuchsia-500/10 px-2 py-1 text-[11px] text-fuchsia-200 select-none">
              <input
                type="checkbox"
                checked={autoDescribe}
                onChange={(e) => setAutoDescribe(e.target.checked)}
                className="accent-fuchsia-500"
              />
              <span>✨ ส่งรูปโพสให้ AI เขียนบท &amp; Prompt ตามท่านี้ทันที</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
              className="rounded-lg border border-zinc-700 px-3 py-1 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
            >
              ก่อนหน้า
            </button>
            <span>
              {total === 0 ? 0 : offset + 1}–{Math.min(offset + limit, total)} จาก {total}
            </span>
            <button
              type="button"
              disabled={offset + limit >= total || loading}
              onClick={() => setOffset((o) => o + limit)}
              className="rounded-lg border border-zinc-700 px-3 py-1 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
            >
              ถัดไป
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
