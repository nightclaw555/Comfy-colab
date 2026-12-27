'use client';

import React, { useEffect, useState } from 'react';
import {
  Zap,
  Clapperboard,
  BookOpen,
  PenTool,
  Archive,
  Layers,
  Sparkles,
  Loader2,
  Cpu,
} from 'lucide-react';

export type StudioTabId = 'main_studio' | 'mv_director' | 'novel_studio' | 'novel_writer';

interface StudioSidebarNavProps {
  activeTab: StudioTabId;
  onSelectTab: (tab: StudioTabId) => void;
  pendingQueueCount: number;
  isProcessing: boolean;
  vaultCount: number;
  onOpenVault: () => void;
  onOpenStoryboard: () => void;
  onJumpToQueue: () => void;
}

interface NavItemDef {
  id: StudioTabId;
  miniLabel: string;
  fullTitle: string;
  subtitle: string;
  badge: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
  indicatorClass: string;
  iconActiveClass: string;
  badgeClass: string;
  mobileActiveClass: string;
  hoverBorderClass: string;
}

const NAV_ITEMS: NavItemDef[] = [
  {
    id: 'main_studio',
    miniLabel: 'Studio หลัก',
    fullTitle: 'Studio หลัก',
    subtitle: 'Video · 4K Image · Qwen 2.1 · Prompt Plus',
    badge: 'Core Studio',
    shortcut: 'Alt+1',
    icon: Zap,
    indicatorClass: 'bg-indigo-400 shadow-[0_0_10px_rgba(129,140,248,0.85)]',
    iconActiveClass: 'text-indigo-300',
    badgeClass: 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/30',
    mobileActiveClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40',
    hoverBorderClass: 'border-indigo-500/40',
  },
  {
    id: 'mv_director',
    miniLabel: 'MV Studio',
    fullTitle: 'AI Music Video Director',
    subtitle: '3-Phase Studio · แยกท่อนเพลง → Keyframes → ประกอบ MV',
    badge: '3-Phase',
    shortcut: 'Alt+2',
    icon: Clapperboard,
    indicatorClass: 'bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.85)]',
    iconActiveClass: 'text-violet-300',
    badgeClass: 'bg-violet-500/20 text-violet-200 border border-violet-500/30',
    mobileActiveClass: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
    hoverBorderClass: 'border-violet-500/40',
  },
  {
    id: 'novel_studio',
    miniLabel: 'Storyboard',
    fullTitle: 'AI Novel Storyboard Studio',
    subtitle: 'PDF/MD → Character Bible → สร้างภาพประกอบทุกฉาก',
    badge: 'Bible → Img',
    shortcut: 'Alt+3',
    icon: BookOpen,
    indicatorClass: 'bg-fuchsia-400 shadow-[0_0_10px_rgba(232,121,249,0.85)]',
    iconActiveClass: 'text-fuchsia-300',
    badgeClass: 'bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-500/30',
    mobileActiveClass: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/40',
    hoverBorderClass: 'border-fuchsia-500/40',
  },
  {
    id: 'novel_writer',
    miniLabel: 'Writer',
    fullTitle: 'AI Novel Writer',
    subtitle: 'แต่งนิยายหลายตอนด้วย AI · ส่งต่อ Storyboard ได้ทันที',
    badge: 'AI',
    shortcut: 'Alt+4',
    icon: PenTool,
    indicatorClass: 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]',
    iconActiveClass: 'text-emerald-300',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/30',
    mobileActiveClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    hoverBorderClass: 'border-emerald-500/40',
  },
];

export const StudioSidebarNav: React.FC<StudioSidebarNavProps> = ({
  activeTab,
  onSelectTab,
  pendingQueueCount,
  isProcessing,
  vaultCount,
  onOpenVault,
  onOpenStoryboard,
  onJumpToQueue,
}) => {
  const [headerHeight, setHeaderHeight] = useState<number>(65);

  // Dynamically match the sticky <header> height so the left rail always hugs it cleanly
  useEffect(() => {
    const headerEl = document.querySelector('header');
    if (!headerEl) return;

    const updateHeight = () => {
      const h = Math.round(headerEl.getBoundingClientRect().height);
      if (h > 0) setHeaderHeight(h);
    };

    updateHeight();

    const observer = new ResizeObserver(() => updateHeight());
    observer.observe(headerEl);
    window.addEventListener('resize', updateHeight);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateHeight);
    };
  }, []);

  // Keyboard shortcuts: Alt+1 .. Alt+4 (ignored while typing in form fields)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const idx = ['1', '2', '3', '4'].indexOf(e.key);
      if (idx !== -1 && NAV_ITEMS[idx]) {
        e.preventDefault();
        onSelectTab(NAV_ITEMS[idx].id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onSelectTab]);

  return (
    <>
      {/* DESKTOP: Slim Icon Rail + Hover Popout Card */}
      <aside
        aria-label="Studio Workspace Navigation"
        style={{
          top: `${headerHeight}px`,
          height: `calc(100vh - ${headerHeight}px)`,
        }}
        className="hidden md:flex flex-col items-center justify-between w-[84px] shrink-0 sticky self-start border-r border-studio-800 bg-studio-900/95 backdrop-blur-md py-3.5 px-1.5 z-40 select-none overflow-visible"
      >
        {/* Top 4 Main Workspaces */}
        <nav className="w-full space-y-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const showLiveDot = item.id === 'main_studio' && (isProcessing || pendingQueueCount > 0);

            return (
              <div key={item.id} className="group relative w-full">
                <button
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex flex-col items-center justify-center py-2.5 px-1 rounded-xl transition-all duration-150 relative border ${
                    isActive
                      ? 'bg-studio-800 text-white border-studio-700 shadow-md shadow-black/30'
                      : 'text-gray-400 hover:text-white hover:bg-studio-850 border-transparent'
                  }`}
                >
                  {/* Active Left Indicator Bar */}
                  {isActive && (
                    <span
                      className={`absolute left-0 top-2.5 bottom-2.5 w-1 rounded-r-full ${item.indicatorClass}`}
                    />
                  )}

                  {/* Icon */}
                  <Icon
                    className={`w-5 h-5 transition-transform duration-150 group-hover:scale-110 ${
                      isActive ? item.iconActiveClass : 'text-gray-400 group-hover:text-gray-200'
                    }`}
                  />

                  {/* Short Label */}
                  <span
                    className={`text-[11px] font-semibold mt-1.5 leading-tight text-center truncate max-w-full px-0.5 ${
                      isActive ? 'text-white' : 'text-gray-400 group-hover:text-gray-200'
                    }`}
                  >
                    {item.miniLabel}
                  </span>

                  {/* Live Queue / Rendering Dot */}
                  {showLiveDot && (
                    <span className="absolute top-1.5 right-2 flex h-2.5 w-2.5">
                      {isProcessing && (
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      )}
                      <span
                        className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                          isProcessing ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                    </span>
                  )}
                </button>

                {/* Hover Popout Card (with invisible left bridge so hover never flickers) */}
                <div className="absolute left-full top-0 pl-2.5 z-50 opacity-0 -translate-x-1.5 pointer-events-none group-hover:opacity-100 group-hover:translate-x-0 group-hover:pointer-events-auto transition-all duration-150">
                  <div
                    onClick={() => onSelectTab(item.id)}
                    role="button"
                    tabIndex={-1}
                    className={`w-64 rounded-xl bg-studio-850/95 backdrop-blur-xl border ${
                      isActive ? item.hoverBorderClass : 'border-studio-600'
                    } p-3 shadow-2xl shadow-black/70 cursor-pointer hover:border-indigo-400/60 transition`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${item.iconActiveClass}`} />
                        <span className="text-xs font-bold text-white truncate">
                          {item.fullTitle}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-950 text-gray-400 border border-studio-700 shrink-0">
                        {item.shortcut}
                      </span>
                    </div>

                    <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                      {item.subtitle}
                    </p>

                    <div className="mt-2.5 pt-2 border-t border-studio-800 flex items-center justify-between text-xs">
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${item.badgeClass}`}>
                        {item.id === 'main_studio' && (isProcessing || pendingQueueCount > 0)
                          ? isProcessing
                            ? `กำลังเรนเดอร์ (${pendingQueueCount + 1})`
                            : `รอคิว ${pendingQueueCount} งาน`
                          : item.badge}
                      </span>
                      <span className={`text-[11px] font-medium ${isActive ? 'text-emerald-400' : 'text-indigo-300'}`}>
                        {isActive ? '● กำลังเปิดอยู่' : 'คลิกเพื่อสลับ →'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </nav>

        {/* Bottom Quick Utilities (Always reachable without scrolling back up) */}
        <div className="w-full pt-3 border-t border-studio-800 flex flex-col items-center gap-2">
          {/* Live Queue Pill */}
          <div className="group relative w-full">
            <button
              type="button"
              onClick={onJumpToQueue}
              className={`w-full py-2 px-1 rounded-xl border transition flex flex-col items-center justify-center ${
                isProcessing
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                  : pendingQueueCount > 0
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  : 'bg-studio-850 hover:bg-studio-800 border-studio-800 text-gray-400 hover:text-gray-200'
              }`}
            >
              <div className="flex items-center gap-1">
                {isProcessing && <Loader2 className="w-3 h-3 animate-spin text-emerald-400" />}
                <span className="text-xs font-bold font-mono leading-none">
                  {pendingQueueCount}
                </span>
              </div>
              <span className="text-[10px] mt-1 leading-none opacity-80">
                {isProcessing ? 'Running' : 'Queue'}
              </span>
            </button>

            {/* Hover Popout */}
            <div className="absolute left-full bottom-0 pl-2.5 z-50 opacity-0 -translate-x-1.5 pointer-events-none group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150">
              <div className="w-52 rounded-xl bg-studio-850/95 backdrop-blur-xl border border-studio-600 p-2.5 shadow-2xl shadow-black/70">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Batch Render Queue</span>
                </div>
                <p className="text-[11px] text-gray-400 mt-1">
                  {isProcessing
                    ? `กำลังเรนเดอร์อยู่ · รอในคิว ${pendingQueueCount} รายการ`
                    : pendingQueueCount > 0
                    ? `มีงานรอเรนเดอร์ ${pendingQueueCount} รายการ`
                    : 'ยังไม่มีงานค้างในคิว'}
                </p>
                <div className="text-[11px] text-indigo-300 mt-1.5 font-medium">
                  คลิกเพื่อไปที่แผงคิว →
                </div>
              </div>
            </div>
          </div>

          {/* Prompt Vault Quick Access */}
          <div className="group relative w-full">
            <button
              type="button"
              onClick={onOpenVault}
              className="w-full py-2 px-1 rounded-xl bg-studio-850 hover:bg-studio-800 border border-studio-800 hover:border-indigo-500/40 text-gray-300 hover:text-white transition flex flex-col items-center justify-center relative"
            >
              <Archive className="w-4 h-4 text-indigo-400" />
              <span className="text-[10px] mt-1 leading-none text-gray-400 group-hover:text-gray-200">
                Vault
              </span>
              {vaultCount > 0 && (
                <span className="absolute -top-1 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-600 text-white text-[10px] font-bold font-mono flex items-center justify-center shadow">
                  {vaultCount > 99 ? '99+' : vaultCount}
                </span>
              )}
            </button>

            <div className="absolute left-full bottom-0 pl-2.5 z-50 opacity-0 -translate-x-1.5 pointer-events-none group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150">
              <div className="w-52 rounded-xl bg-studio-850/95 backdrop-blur-xl border border-studio-600 p-2.5 shadow-2xl shadow-black/70">
                <div className="text-xs font-bold text-white">Prompt Vault ({vaultCount})</div>
                <p className="text-[11px] text-gray-400 mt-1">
                  เปิดคลังพรอมต์ที่บันทึกไว้และซิงก์กับ Google Drive ได้จากทุกหน้า
                </p>
              </div>
            </div>
          </div>

          {/* Quick Storyboard Builder Modal */}
          <div className="group relative w-full">
            <button
              type="button"
              onClick={onOpenStoryboard}
              className="w-full py-2 px-1 rounded-xl bg-studio-850 hover:bg-studio-800 border border-studio-800 hover:border-fuchsia-500/40 text-gray-300 hover:text-white transition flex flex-col items-center justify-center"
            >
              <Layers className="w-4 h-4 text-fuchsia-400" />
              <span className="text-[10px] mt-1 leading-none text-gray-400 group-hover:text-gray-200">
                Panels
              </span>
            </button>

            <div className="absolute left-full bottom-0 pl-2.5 z-50 opacity-0 -translate-x-1.5 pointer-events-none group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150">
              <div className="w-52 rounded-xl bg-studio-850/95 backdrop-blur-xl border border-studio-600 p-2.5 shadow-2xl shadow-black/70">
                <div className="text-xs font-bold text-white">Quick Storyboard Builder</div>
                <p className="text-[11px] text-gray-400 mt-1">
                  เปิดหน้าต่างสร้างชุดฉาก / Manga Panels แบบเร็วได้ทันที
                </p>
              </div>
            </div>
          </div>

          {/* FLUX Hub Local Engine Link */}
          <div className="group relative w-full">
            <a
              href="http://127.0.0.1:8210"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 px-1 rounded-xl bg-studio-850 hover:bg-studio-800 border border-studio-800 hover:border-cyan-500/40 text-gray-300 hover:text-white transition flex flex-col items-center justify-center"
            >
              <Cpu className="w-4 h-4 text-cyan-400" />
              <span className="text-[10px] mt-1 leading-none text-gray-400 group-hover:text-gray-200">
                FLUX
              </span>
            </a>

            <div className="absolute left-full bottom-0 pl-2.5 z-50 opacity-0 -translate-x-1.5 pointer-events-none group-hover:opacity-100 group-hover:translate-x-0 group-hover:pointer-events-auto transition-all duration-150">
              <div className="w-56 rounded-xl bg-studio-850/95 backdrop-blur-xl border border-studio-600 p-2.5 shadow-2xl shadow-black/70">
                <div className="text-xs font-bold text-white">FLUX Hub Engine (:8210)</div>
                <p className="text-[11px] text-gray-400 mt-1 leading-relaxed">
                  เปิดแดชบอร์ดจัดการ Local ComfyUI, โมเดล, LoRA, Pose Studio และ Face Swap
                </p>
                <div className="text-[11px] text-cyan-300 mt-1.5 font-medium">
                  เปิดในแท็บใหม่ ↗
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* MOBILE / NARROW VIEWPORT (Vercel Responsive): Sticky Bottom Bar */}
      <nav
        aria-label="Mobile Studio Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-studio-800 bg-studio-900/95 backdrop-blur-xl px-2 py-1.5 shadow-[0_-8px_30px_rgba(0,0,0,0.6)]"
      >
        <div className="grid grid-cols-4 gap-1 max-w-lg mx-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const showLiveDot = item.id === 'main_studio' && (isProcessing || pendingQueueCount > 0);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-xl border transition relative ${
                  isActive
                    ? item.mobileActiveClass
                    : 'border-transparent text-gray-400 hover:text-gray-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="text-[11px] font-semibold mt-1 truncate max-w-full">
                  {item.miniLabel}
                </span>
                {showLiveDot && (
                  <span
                    className={`w-2 h-2 rounded-full absolute top-1.5 right-3 ${
                      isProcessing ? 'bg-emerald-400 animate-ping' : 'bg-amber-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
