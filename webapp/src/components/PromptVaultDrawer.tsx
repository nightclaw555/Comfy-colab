'use client';

import React, { useRef, useState } from 'react';
import {
  X,
  BookMarked,
  CloudUpload,
  CloudDownload,
  Download,
  Upload,
  Trash2,
  Play,
  ArrowUpRight,
  Search,
  Loader2,
} from 'lucide-react';
import { SavedPromptEntry } from '../types';

interface PromptVaultDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  prompts: SavedPromptEntry[];
  pendingQueueCount: number;
  lastSyncedAt?: number | null;
  isSyncing: boolean;
  onSyncToDrive: () => Promise<void>;
  onLoadFromDrive: () => Promise<void>;
  onExportJson: () => void;
  onImportJsonFile: (file: File) => void;
  onLoadEntryToStudio: (entry: SavedPromptEntry) => void;
  onEnqueueEntry: (entry: SavedPromptEntry) => void;
  onDeleteEntry: (id: string) => void;
}

export const PromptVaultDrawer: React.FC<PromptVaultDrawerProps> = ({
  isOpen,
  onClose,
  prompts,
  pendingQueueCount,
  lastSyncedAt,
  isSyncing,
  onSyncToDrive,
  onLoadFromDrive,
  onExportJson,
  onImportJsonFile,
  onLoadEntryToStudio,
  onEnqueueEntry,
  onDeleteEntry,
}) => {
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | 'single' | 'storyboard'>('all');
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const filtered = prompts.filter((p) => {
    if (filterKind !== 'all' && p.kind !== filterKind) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.title.toLowerCase().includes(q) ||
      p.inputThai.toLowerCase().includes(q) ||
      p.expandedPrompt.toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="bg-studio-900 border border-studio-700 w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-studio-800 bg-studio-950/80">
          <div className="flex items-center space-x-2.5">
            <BookMarked className="w-5 h-5 text-indigo-400" />
            <div>
              <h3 className="text-sm font-bold text-white">
                คลัง Prompt &amp; Storyboard (3-Way Persistent Vault)
              </h3>
              <p className="text-[11px] text-gray-400">
                เก็บอัตโนมัติบน Browser • ซิงค์ขึ้น Google Drive • Export/Import ไฟล์ JSON (มีคิวรอเรนเดอร์ {pendingQueueCount} งาน)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-studio-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Way Sync Bar */}
        <div className="px-5 py-3 bg-studio-950/50 border-b border-studio-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSyncToDrive}
              disabled={isSyncing}
              className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 font-semibold flex items-center space-x-1.5 transition"
            >
              {isSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
              <span>ซิงค์ขึ้น Google Drive</span>
            </button>

            <button
              type="button"
              onClick={onLoadFromDrive}
              disabled={isSyncing}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 font-semibold flex items-center space-x-1.5 transition"
            >
              <CloudDownload className="w-3.5 h-3.5" />
              <span>ดึงจาก Drive</span>
            </button>

            <button
              type="button"
              onClick={onExportJson}
              className="px-3 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-gray-200 font-semibold flex items-center space-x-1.5 transition"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>Export .JSON</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-gray-200 font-semibold flex items-center space-x-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>Import .JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportJsonFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>

          <div className="text-[11px] text-gray-400">
            {lastSyncedAt
              ? `ซิงค์ล่าสุด: ${new Date(lastSyncedAt).toLocaleTimeString()}`
              : 'Auto-Save: Browser LocalStorage'}
          </div>
        </div>

        {/* Search & Filter */}
        <div className="px-5 py-2.5 border-b border-studio-800 flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[200px] relative">
            <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาคำสั่งภาษาไทยหรืออังกฤษ..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-studio-950 border border-studio-800 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center space-x-1 bg-studio-950 p-1 rounded-lg border border-studio-800 text-[11px]">
            {(
              [
                { id: 'all', label: `ทั้งหมด (${prompts.length})` },
                { id: 'single', label: 'พรอมต์เดี่ยว' },
                { id: 'storyboard', label: 'Storyboard' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 rounded font-semibold transition ${
                  filterKind === tab.id ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Entries List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {filtered.length === 0 ? (
            <div className="text-center py-12 text-xs text-gray-500 border border-dashed border-studio-800 rounded-xl">
              ยังไม่มี Prompt ในคลัง ลองใช้ <strong>AI Prompt Plus</strong> หรือ <strong>Storyboard Builder</strong> แล้วกดบันทึกได้เลยครับ
            </div>
          ) : (
            filtered.map((entry) => (
              <div
                key={entry.id}
                className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-2 hover:border-studio-700 transition"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          entry.kind === 'storyboard'
                            ? 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30'
                            : 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                        }`}
                      >
                        {entry.kind === 'storyboard'
                          ? `📖 Storyboard (${entry.panels?.length || 0} ช่อง)`
                          : '✨ Prompt'}
                      </span>
                      <span className="text-xs font-bold text-white">{entry.title}</span>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-0.5">
                      {new Date(entry.updatedAt || entry.createdAt).toLocaleString()} • สไตล์: {entry.style}
                    </div>
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      onClick={() => onLoadEntryToStudio(entry)}
                      className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] font-semibold text-indigo-300 flex items-center space-x-1"
                    >
                      <ArrowUpRight className="w-3 h-3" />
                      <span>{entry.kind === 'storyboard' ? 'เปิดแก้ไข' : 'โหลดเข้าสตูดิโอ'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onEnqueueEntry(entry)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300 flex items-center space-x-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>ส่งเข้าคิว</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.id)}
                      className="p-1.5 rounded-lg bg-studio-900 hover:bg-rose-950/60 border border-studio-800 text-gray-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {entry.inputThai && (
                  <p className="text-[11px] text-amber-200/90 bg-amber-950/20 border border-amber-500/20 rounded-lg px-2.5 py-1">
                    🇹🇭 {entry.inputThai}
                  </p>
                )}

                <p className="text-[11px] text-gray-300 line-clamp-3 leading-relaxed">
                  {entry.expandedPrompt}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
