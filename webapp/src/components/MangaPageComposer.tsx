'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Wand2,
  Save,
  Download,
  Printer,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Layers,
  Loader2,
  MessageSquare,
  ArrowLeftRight,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import type {
  MangaBubble,
  MangaBubbleType,
  MangaColorMode,
  MangaComicPages,
  MangaLayoutTemplateId,
  MangaPage,
  MangaPagePanel,
  MangaReadingOrder,
  NovelProject,
  NovelShot,
} from '../types';
import {
  MANGA_LAYOUT_LABELS,
  MANGA_PAGE_LAYOUT_TEMPLATES,
  seedBubblesFromDialogue,
  wrapThaiComicLines,
} from '../lib/mangaComposer';

interface MangaPageComposerProps {
  project: NovelProject;
  mediaUrl: (relPath: string, mtimeMs?: number) => string;
  mediaBustVersion: number;
  onNotify: (message: string, type?: 'info' | 'success' | 'warn') => void;
  onRefreshProject: () => Promise<void>;
}

interface DragState {
  kind: 'bubble' | 'tail';
  shotId: number;
  bubbleId: string;
  panel: MangaPagePanel;
}

const BUBBLE_TYPE_OPTIONS: Array<{ value: MangaBubbleType; label: string }> = [
  { value: 'speech', label: '💬 คำพูด (Speech)' },
  { value: 'thought', label: '💭 ความคิด (Thought)' },
  { value: 'shout', label: '💥 ตะโกน (Shout)' },
  { value: 'narration', label: '📄 บรรยาย (Narration)' },
  { value: 'sfx', label: '⚡ เสียงเอฟเฟกต์ (SFX)' },
];

const LAYOUT_KEYS = Object.keys(MANGA_PAGE_LAYOUT_TEMPLATES) as MangaLayoutTemplateId[];

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawStarburst(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  spikes = 16
) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i * Math.PI) / spikes;
    const sc = i % 2 === 0 ? 1.14 : 0.92;
    const px = cx + Math.cos(a) * rx * sc;
    const py = cy + Math.sin(a) * ry * sc;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cloneBubblesByShot(shots: NovelShot[] | undefined): Record<number, MangaBubble[]> {
  const out: Record<number, MangaBubble[]> = {};
  if (!Array.isArray(shots)) return out;
  for (const s of shots) {
    const sid = Number(s.shot_id);
    out[sid] = Array.isArray(s.bubbles)
      ? s.bubbles.map((b) => ({ ...b }))
      : [];
  }
  return out;
}

export const MangaPageComposer: React.FC<MangaPageComposerProps> = ({
  project,
  mediaUrl,
  mediaBustVersion,
  onNotify,
  onRefreshProject,
}) => {
  const [comicPages, setComicPages] = useState<MangaComicPages | null>(() =>
    project.comicPages ? JSON.parse(JSON.stringify(project.comicPages)) : null
  );
  const [bubblesByShot, setBubblesByShot] = useState<Record<number, MangaBubble[]>>(() =>
    cloneBubblesByShot(project.storyboard?.shots)
  );
  const [dirtyShots, setDirtyShots] = useState<number[]>([]);
  const [dirtyPages, setDirtyPages] = useState(false);

  const [pageIndex, setPageIndex] = useState(0);
  const [selectedShotId, setSelectedShotId] = useState<number | null>(null);
  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);

  const [colorMode, setColorMode] = useState<MangaColorMode>(() => {
    if (project.comicPages?.color_mode) return project.comicPages.color_mode;
    return project.project.manga_sub_style === 'seinen_bw' ? 'bw' : 'color';
  });
  const [bwContrast, setBwContrast] = useState<number>(
    () => project.comicPages?.bw_contrast ?? 118
  );
  const [seedDialogueOnBuild, setSeedDialogueOnBuild] = useState(true);
  const [busyText, setBusyText] = useState('');
  const [exporting, setExporting] = useState(false);

  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const shots = useMemo(
    () => (Array.isArray(project.storyboard?.shots) ? project.storyboard!.shots : []),
    [project.storyboard]
  );

  const shotMap = useMemo(() => {
    const map = new Map<number, NovelShot>();
    for (const s of shots) map.set(Number(s.shot_id), s);
    return map;
  }, [shots]);

  // Sync comicPages when project changes or server updates it
  useEffect(() => {
    if (project.comicPages) {
      setComicPages(JSON.parse(JSON.stringify(project.comicPages)));
      setColorMode(
        project.comicPages.color_mode ||
          (project.project.manga_sub_style === 'seinen_bw' ? 'bw' : 'color')
      );
      if (typeof project.comicPages.bw_contrast === 'number') {
        setBwContrast(project.comicPages.bw_contrast);
      }
      setDirtyPages(false);
    } else {
      setComicPages(null);
      setColorMode(project.project.manga_sub_style === 'seinen_bw' ? 'bw' : 'color');
      setDirtyPages(false);
    }
  }, [project.slug, project.comicPages?.updated_at]);

  // Sync bubblesByShot when project changes or storyboard updates
  useEffect(() => {
    setBubblesByShot(cloneBubblesByShot(project.storyboard?.shots));
    setDirtyShots([]);
  }, [project.slug, project.storyboard?.updated_at]);

  // Reset selection when switching projects
  useEffect(() => {
    setPageIndex(0);
    setSelectedBubbleId(null);
    const firstShotId = project.comicPages?.pages?.[0]?.panels?.[0]?.shot_id ?? null;
    setSelectedShotId(firstShotId != null ? Number(firstShotId) : null);
  }, [project.slug]);

  const pages = comicPages?.pages || [];
  const safePageIndex = pages.length > 0 ? Math.min(pageIndex, pages.length - 1) : 0;
  const currentPage: MangaPage | null = pages[safePageIndex] || null;

  useEffect(() => {
    if (pageIndex !== safePageIndex) setPageIndex(safePageIndex);
  }, [pageIndex, safePageIndex]);

  // Resolve panel image URL using file metadata for reliable cache-busting
  const resolvePanelImageUrl = useCallback(
    (shot: NovelShot | undefined): string => {
      if (!shot) return '';
      const padId = String(shot.shot_id).padStart(3, '0');
      const rel = shot.panel_image_rel || `storyboard/panels/shot_${padId}.png`;
      const fname = rel.split('/').pop() || `shot_${padId}.png`;
      const meta = project.files?.panels?.[fname];
      if (meta) return mediaUrl(rel, meta.mtimeMs + mediaBustVersion);
      if (shot.panel_status === 'completed') return mediaUrl(rel, mediaBustVersion);
      return '';
    },
    [project.files?.panels, mediaUrl, mediaBustVersion]
  );

  const resolvePopoutImageUrl = useCallback(
    (popoutRel: string | undefined): string => {
      if (!popoutRel) return '';
      const fname = popoutRel.split('/').pop() || '';
      const meta = fname ? project.files?.panels?.[fname] : undefined;
      return mediaUrl(popoutRel, (meta?.mtimeMs ?? 0) + mediaBustVersion);
    },
    [project.files?.panels, mediaUrl, mediaBustVersion]
  );

  const markShotDirty = useCallback((shotId: number) => {
    setDirtyShots((prev) => (prev.includes(shotId) ? prev : [...prev, shotId]));
  }, []);

  // Pointer dragging for bubbles & tail handles
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const el = canvasContainerRef.current;
      if (!drag || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const px = ((e.clientX - rect.left) / rect.width) * 100;
      const py = ((e.clientY - rect.top) / rect.height) * 100;
      const pan = drag.panel;
      const lx = Math.round(Math.max(-8, Math.min(108, ((px - pan.x) / pan.w) * 100)) * 10) / 10;
      const ly = Math.round(Math.max(-8, Math.min(108, ((py - pan.y) / pan.h) * 100)) * 10) / 10;

      setBubblesByShot((prev) => {
        const list = prev[drag.shotId];
        if (!list) return prev;
        return {
          ...prev,
          [drag.shotId]: list.map((b) =>
            b.id !== drag.bubbleId
              ? b
              : drag.kind === 'bubble'
              ? { ...b, x: lx, y: ly }
              : { ...b, tail_x: lx, tail_y: ly }
          ),
        };
      });
      markShotDirty(drag.shotId);
    };

    const handlePointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [markShotDirty]);

  const handleBuildPages = async () => {
    if (shots.length === 0) {
      onNotify('ยังไม่มีช็อตใน Storyboard กรุณาแตก Storyboard ใน Phase 2 ก่อนครับ', 'warn');
      return;
    }
    setBusyText('กำลังจัดหน้ามังงะอัตโนมัติ...');
    try {
      const res = await fetch('/api/novel/comic-pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: project.slug,
          action: 'build',
          readingOrder: comicPages?.reading_order || 'right_to_left',
          colorMode,
          seedBubblesFromDialogue: seedDialogueOnBuild,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'จัดหน้ามังงะไม่สำเร็จ');
      setComicPages(data.comicPages);
      if (data.storyboard?.shots) {
        setBubblesByShot(cloneBubblesByShot(data.storyboard.shots));
      }
      setDirtyPages(false);
      setDirtyShots([]);
      setPageIndex(0);
      const firstId = data.comicPages?.pages?.[0]?.panels?.[0]?.shot_id;
      setSelectedShotId(firstId != null ? Number(firstId) : null);
      setSelectedBubbleId(null);
      const seedMsg =
        data.seededShotsCount > 0 ? ` และดึงบทพูดใส่บอลลูน ${data.seededShotsCount} ช่อง` : '';
      onNotify(
        `จัดหน้ามังงะสำเร็จ ${data.comicPages?.pages?.length || 0} หน้า${seedMsg}`,
        'success'
      );
      await onRefreshProject();
    } catch (err: any) {
      onNotify(err?.message || 'จัดหน้ามังงะไม่สำเร็จ', 'warn');
    } finally {
      setBusyText('');
    }
  };

  const handleSavePages = async () => {
    if (!comicPages) return;
    setBusyText('กำลังบันทึกเลย์เอาต์หน้ามังงะ...');
    try {
      const payload: MangaComicPages = {
        ...comicPages,
        color_mode: colorMode,
        bw_contrast: bwContrast,
      };
      const res = await fetch('/api/novel/comic-pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: project.slug,
          action: 'save',
          comicPages: payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'บันทึกเลย์เอาต์ไม่สำเร็จ');
      setComicPages(data.comicPages);
      setDirtyPages(false);
      onNotify('บันทึกเลย์เอาต์หน้ามังงะแล้ว', 'success');
      await onRefreshProject();
    } catch (err: any) {
      onNotify(err?.message || 'บันทึกเลย์เอาต์ไม่สำเร็จ', 'warn');
    } finally {
      setBusyText('');
    }
  };

  const handleFlipReadingOrder = () => {
    if (!comicPages) return;
    const nextOrder: MangaReadingOrder =
      comicPages.reading_order === 'right_to_left' ? 'left_to_right' : 'right_to_left';
    setComicPages({
      ...comicPages,
      reading_order: nextOrder,
      pages: comicPages.pages.map((p) => ({
        ...p,
        reading_order: nextOrder,
        panels: p.panels.map((pan) => ({
          ...pan,
          x: Math.round((100 - pan.x - pan.w) * 10) / 10,
        })),
      })),
    });
    setDirtyPages(true);
  };

  const handleChangeTemplate = (tplId: MangaLayoutTemplateId) => {
    if (!comicPages || !currentPage) return;
    const slots = MANGA_PAGE_LAYOUT_TEMPLATES[tplId];
    if (!slots) return;
    const existingPanels = currentPage.panels;
    const isLtr = currentPage.reading_order === 'left_to_right';
    const popoutByShot = new Map<number, string>();
    for (const p of existingPanels) {
      if (p.popout_image_rel) popoutByShot.set(Number(p.shot_id), p.popout_image_rel);
    }

    const fallbackShotId =
      existingPanels[existingPanels.length - 1]?.shot_id ?? shots[0]?.shot_id ?? 1;
    const nextPanels: MangaPagePanel[] = slots.map((sdef, idx) => {
      const assignedShotId = Number(existingPanels[idx]?.shot_id ?? fallbackShotId);
      const pop = popoutByShot.get(assignedShotId);
      return {
        shot_id: assignedShotId,
        slot: sdef.slot,
        x: isLtr ? Math.round((100 - sdef.x - sdef.w) * 10) / 10 : sdef.x,
        y: sdef.y,
        w: sdef.w,
        h: sdef.h,
        z_index: sdef.z_index,
        is_inset: sdef.is_inset,
        ...(pop ? { popout_image_rel: pop } : {}),
      };
    });

    setComicPages({
      ...comicPages,
      pages: comicPages.pages.map((p, i) =>
        i === safePageIndex ? { ...p, layout_template: tplId, panels: nextPanels } : p
      ),
    });
    setDirtyPages(true);
  };

  const handleSwapPanelShot = (panelIdx: number, nextShotId: number) => {
    if (!comicPages || !currentPage) return;
    let existingPopout = '';
    for (const p of comicPages.pages) {
      for (const pan of p.panels) {
        if (Number(pan.shot_id) === nextShotId && pan.popout_image_rel) {
          existingPopout = pan.popout_image_rel;
          break;
        }
      }
      if (existingPopout) break;
    }

    setComicPages({
      ...comicPages,
      pages: comicPages.pages.map((p, i) =>
        i !== safePageIndex
          ? p
          : {
              ...p,
              panels: p.panels.map((pan, j) =>
                j !== panelIdx
                  ? pan
                  : {
                      ...pan,
                      shot_id: nextShotId,
                      popout_image_rel: existingPopout || undefined,
                    }
              ),
            }
      ),
    });
    setSelectedShotId(nextShotId);
    setSelectedBubbleId(null);
    setDirtyPages(true);
  };

  const handleTogglePopout = async (shotId: number, enabled: boolean) => {
    setBusyText(
      enabled
        ? `กำลังตัดพื้นหลังตัวละคร Shot #${shotId} (OpenCV Pop-out)...`
        : `กำลังปิด Pop-out Shot #${shotId}...`
    );
    try {
      const res = await fetch('/api/novel/popout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: project.slug, shotId, enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ทำ Pop-out ไม่สำเร็จ');
      if (data.comicPages) {
        setComicPages(data.comicPages);
      } else {
        setComicPages((prev) =>
          !prev
            ? prev
            : {
                ...prev,
                pages: prev.pages.map((p) => ({
                  ...p,
                  panels: p.panels.map((pan) =>
                    Number(pan.shot_id) === shotId
                      ? { ...pan, popout_image_rel: data.popout_image_rel || '' }
                      : pan
                  ),
                })),
              }
        );
      }
      await onRefreshProject();
      onNotify(enabled ? `✨ สร้าง Pop-out Shot #${shotId} สำเร็จ` : `ปิด Pop-out Shot #${shotId} แล้ว`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'ทำ Pop-out ไม่สำเร็จ', 'warn');
    } finally {
      setBusyText('');
    }
  };

  const handleSaveShotBubbles = async (shotId: number) => {
    const bubbles = bubblesByShot[shotId] || [];
    setBusyText(`กำลังบันทึกบอลลูน Shot #${shotId}...`);
    try {
      const res = await fetch('/api/novel/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: project.slug,
          shotId,
          action: 'update',
          updates: { bubbles },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'บันทึกบอลลูนไม่สำเร็จ');
      setDirtyShots((prev) => prev.filter((id) => id !== shotId));
      onNotify(`บันทึกบอลลูน Shot #${shotId} แล้ว`, 'success');
      await onRefreshProject();
    } catch (err: any) {
      onNotify(err?.message || 'บันทึกบอลลูนไม่สำเร็จ', 'warn');
    } finally {
      setBusyText('');
    }
  };

  const handleAddBubble = (shotId: number) => {
    const bid = `b_${Date.now().toString(36).slice(-4)}`;
    const nextBubble: MangaBubble = {
      id: bid,
      text_th: 'ข้อความใหม่...',
      type: 'speech',
      x: 50,
      y: 20,
      tail_x: 50,
      tail_y: 48,
      font_scale: 1.0,
    };
    setBubblesByShot((prev) => ({
      ...prev,
      [shotId]: [...(prev[shotId] || []), nextBubble],
    }));
    setSelectedBubbleId(bid);
    markShotDirty(shotId);
  };

  const handleSeedShotBubbles = (shot: NovelShot) => {
    const seeded = seedBubblesFromDialogue(shot);
    if (seeded.length === 0) {
      onNotify('ช็อตนี้ไม่มีข้อความ dialogue_or_narration_th ให้ดึง', 'warn');
      return;
    }
    const sid = Number(shot.shot_id);
    setBubblesByShot((prev) => ({ ...prev, [sid]: seeded }));
    setSelectedBubbleId(seeded[0].id);
    markShotDirty(sid);
    onNotify(`ดึงบทพูดใส่บอลลูน Shot #${sid} แล้ว (${seeded.length} อัน) — อย่าลืมกดบันทึก`, 'info');
  };

  const updateActiveBubble = (shotId: number, bubbleId: string, patch: Partial<MangaBubble>) => {
    setBubblesByShot((prev) => ({
      ...prev,
      [shotId]: (prev[shotId] || []).map((b) =>
        b.id === bubbleId ? { ...b, ...patch } : b
      ),
    }));
    markShotDirty(shotId);
  };

  const deleteBubble = (shotId: number, bubbleId: string) => {
    setBubblesByShot((prev) => ({
      ...prev,
      [shotId]: (prev[shotId] || [])
        .filter((b) => b.id !== bubbleId)
        .map((b) => (b.connected_to === bubbleId ? { ...b, connected_to: undefined } : b)),
    }));
    if (selectedBubbleId === bubbleId) setSelectedBubbleId(null);
    markShotDirty(shotId);
  };

  const renderPageToDataUrl = useCallback(
    async (page: MangaPage): Promise<string> => {
      const W = 1240;
      const H = 1754;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);

      const sorted = [...page.panels].sort((a, b) => (a.z_index || 1) - (b.z_index || 1));

      for (const pan of sorted) {
        const px = (pan.x / 100) * W;
        const py = (pan.y / 100) * H;
        const pw = (pan.w / 100) * W;
        const ph = (pan.h / 100) * H;

        if (pan.is_inset) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(px - 8, py - 8, pw + 16, ph + 16);
        }

        const shot = shotMap.get(Number(pan.shot_id));
        const url = resolvePanelImageUrl(shot);

        ctx.save();
        ctx.beginPath();
        ctx.rect(px, py, pw, ph);
        ctx.clip();
        if (url) {
          try {
            const img = await loadHtmlImage(url);
            const sc = Math.max(pw / img.width, ph / img.height);
            const dw = img.width * sc;
            const dh = img.height * sc;
            if (colorMode === 'bw') {
              ctx.filter = `grayscale(100%) contrast(${bwContrast}%)`;
            }
            ctx.drawImage(img, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
            ctx.filter = 'none';
          } catch {
            // keep blank panel if image fails to load
          }
        }
        ctx.restore();

        ctx.strokeStyle = '#111111';
        ctx.lineWidth = pan.is_inset ? 4 : 5;
        ctx.strokeRect(px, py, pw, ph);

        if (pan.popout_image_rel) {
          try {
            const popUrl = resolvePopoutImageUrl(pan.popout_image_rel);
            const pimg = await loadHtmlImage(popUrl);
            const sc = Math.max(pw / pimg.width, ph / pimg.height);
            const dw = pimg.width * sc;
            const dh = pimg.height * sc;
            ctx.save();
            if (colorMode === 'bw') {
              ctx.filter = `grayscale(100%) contrast(${bwContrast}%)`;
            }
            ctx.drawImage(pimg, px + (pw - dw) / 2, py + (ph - dh) / 2 - ph * 0.04, dw, dh);
            ctx.restore();
          } catch {
            // ignore missing popout file
          }
        }
      }

      // 3-pass bubble rendering (outlines -> white fills -> Thai text)
      for (const pan of sorted) {
        const px = (pan.x / 100) * W;
        const py = (pan.y / 100) * H;
        const pw = (pan.w / 100) * W;
        const ph = (pan.h / 100) * H;
        const list = bubblesByShot[Number(pan.shot_id)] || [];

        const computed = list.map((b) => {
          const cx = px + (b.x / 100) * pw;
          const cy = py + (b.y / 100) * ph;
          const lines = wrapThaiComicLines(b.text_th, b.type === 'narration' ? 16 : 9);
          const scale = typeof b.font_scale === 'number' && b.font_scale > 0 ? b.font_scale : 1.0;
          const baseFs = b.type === 'shout' ? 25 : b.type === 'sfx' ? 32 : 22;
          const fs = Math.round(baseFs * scale);
          const lh = Math.round(fs * 1.38);
          ctx.font = `${b.type === 'shout' || b.type === 'sfx' ? '700' : '600'} ${fs}px "Sarabun", "Leelawadee UI", "Tahoma", sans-serif`;
          const mw = Math.max(...lines.map((l) => ctx.measureText(l).width), 48);
          return {
            b,
            cx,
            cy,
            lines,
            fs,
            lh,
            rx: Math.max(46, mw / 2 + 24),
            ry: Math.max(44, (lines.length * lh) / 2 + 24),
          };
        });
        const byId = new Map(computed.map((x) => [x.b.id, x]));

        // Pass 1: Outlines + double-bubble outer bridge + tail outline
        for (const it of computed) {
          if (it.b.type === 'sfx') continue;
          if (it.b.connected_to && byId.has(it.b.connected_to)) {
            const target = byId.get(it.b.connected_to)!;
            ctx.strokeStyle = '#111111';
            ctx.lineWidth = 28;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(it.cx, it.cy);
            ctx.lineTo(target.cx, target.cy);
            ctx.stroke();
          }
          if (
            (it.b.type === 'speech' || it.b.type === 'thought') &&
            it.b.tail_x != null &&
            it.b.tail_y != null
          ) {
            const tx = px + (it.b.tail_x / 100) * pw;
            const ty = py + (it.b.tail_y / 100) * ph;
            const a = Math.atan2(ty - it.cy, tx - it.cx);
            ctx.fillStyle = '#111111';
            ctx.beginPath();
            ctx.moveTo(it.cx + Math.cos(a + Math.PI / 2) * 13, it.cy + Math.sin(a + Math.PI / 2) * 13);
            ctx.lineTo(tx, ty);
            ctx.lineTo(it.cx + Math.cos(a - Math.PI / 2) * 13, it.cy + Math.sin(a - Math.PI / 2) * 13);
            ctx.closePath();
            ctx.fill();
          }
          ctx.strokeStyle = '#111111';
          ctx.lineWidth = it.b.type === 'shout' ? 7 : 5.5;
          if (it.b.type === 'narration') {
            ctx.strokeRect(it.cx - it.rx, it.cy - it.ry, it.rx * 2, it.ry * 2);
          } else if (it.b.type === 'shout') {
            drawStarburst(ctx, it.cx, it.cy, it.rx, it.ry, 16);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.ellipse(it.cx, it.cy, it.rx, it.ry, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Pass 2: White fills
        for (const it of computed) {
          if (it.b.type === 'sfx') continue;
          if (it.b.connected_to && byId.has(it.b.connected_to)) {
            const target = byId.get(it.b.connected_to)!;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 22;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(it.cx, it.cy);
            ctx.lineTo(target.cx, target.cy);
            ctx.stroke();
          }
          if (
            (it.b.type === 'speech' || it.b.type === 'thought') &&
            it.b.tail_x != null &&
            it.b.tail_y != null
          ) {
            const tx = px + (it.b.tail_x / 100) * pw;
            const ty = py + (it.b.tail_y / 100) * ph;
            const a = Math.atan2(ty - it.cy, tx - it.cx);
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.moveTo(it.cx + Math.cos(a + Math.PI / 2) * 10, it.cy + Math.sin(a + Math.PI / 2) * 10);
            ctx.lineTo(tx, ty);
            ctx.lineTo(it.cx + Math.cos(a - Math.PI / 2) * 10, it.cy + Math.sin(a - Math.PI / 2) * 10);
            ctx.closePath();
            ctx.fill();
          }
          ctx.fillStyle = '#ffffff';
          if (it.b.type === 'narration') {
            ctx.fillRect(it.cx - it.rx, it.cy - it.ry, it.rx * 2, it.ry * 2);
          } else if (it.b.type === 'shout') {
            drawStarburst(ctx, it.cx, it.cy, it.rx, it.ry, 16);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.ellipse(it.cx, it.cy, it.rx, it.ry, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Pass 3: Centered Thai text
        for (const it of computed) {
          ctx.font = `${it.b.type === 'shout' || it.b.type === 'sfx' ? '700' : '600'} ${it.fs}px "Sarabun", "Leelawadee UI", "Tahoma", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          it.lines.forEach((line, i) => {
            const ly = it.cy + (i - (it.lines.length - 1) / 2) * it.lh;
            if (it.b.type === 'sfx') {
              ctx.lineWidth = 6;
              ctx.strokeStyle = '#ffffff';
              ctx.strokeText(line, it.cx, ly);
            }
            ctx.fillStyle = '#111111';
            ctx.fillText(line, it.cx, ly);
          });
        }
      }

      return canvas.toDataURL('image/png');
    },
    [shotMap, resolvePanelImageUrl, resolvePopoutImageUrl, colorMode, bwContrast, bubblesByShot]
  );

  const handleExportPng = async () => {
    if (!currentPage) return;
    setExporting(true);
    try {
      const url = await renderPageToDataUrl(currentPage);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.slug}_${currentPage.page_id}_${colorMode}.png`;
      a.click();
      onNotify(`Export PNG หน้า ${currentPage.page_number} สำเร็จแล้ว`, 'success');
    } catch (err: any) {
      onNotify(err?.message || 'Export PNG ไม่สำเร็จ', 'warn');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (pages.length === 0) return;
    setExporting(true);
    setBusyText(`กำลังเรนเดอร์หน้ามังงะ ${pages.length} หน้าสำหรับพิมพ์ / PDF...`);
    try {
      const urls: string[] = [];
      for (const p of pages) {
        urls.push(await renderPageToDataUrl(p));
      }
      const win = window.open('', '_blank');
      if (!win) {
        onNotify('กรุณาอนุญาต Pop-up เพื่อพิมพ์ / บันทึกเป็น PDF', 'warn');
        return;
      }
      win.document.write(
        `<html><head><title>${escapeHtml(project.project.title)} - Manga PDF</title>` +
          `<style>body{margin:0;background:#111;}img{width:100%;max-width:1240px;margin:0 auto;display:block;page-break-after:always;}` +
          `@media print{body{background:#fff;}img{width:100%;}}</style></head><body>` +
          urls.map((u) => `<img src="${u}" />`).join('') +
          `<script>window.onload=()=>setTimeout(()=>window.print(),300);</script></body></html>`
      );
      win.document.close();
    } catch (err: any) {
      onNotify(err?.message || 'สร้างหน้าพิมพ์ PDF ไม่สำเร็จ', 'warn');
    } finally {
      setExporting(false);
      setBusyText('');
    }
  };

  const selectedPanelIdx =
    currentPage && selectedShotId != null
      ? currentPage.panels.findIndex((p) => Number(p.shot_id) === Number(selectedShotId))
      : -1;
  const selectedPanel = selectedPanelIdx >= 0 && currentPage ? currentPage.panels[selectedPanelIdx] : null;
  const selectedShot = selectedShotId != null ? shotMap.get(Number(selectedShotId)) || null : null;
  const selectedBubbles = selectedShotId != null ? bubblesByShot[Number(selectedShotId)] || [] : [];
  const activeBubble = selectedBubbles.find((b) => b.id === selectedBubbleId) || null;
  const isSelectedShotDirty = selectedShotId != null && dirtyShots.includes(Number(selectedShotId));

  const imgFilterStyle: React.CSSProperties =
    colorMode === 'bw' ? { filter: `grayscale(100%) contrast(${bwContrast}%)` } : {};

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBuildPages}
              disabled={Boolean(busyText) || shots.length === 0}
              className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              {busyText.includes('จัดหน้า') ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>จัดหน้ามังงะอัตโนมัติ</span>
            </button>

            <label className="flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-studio-900 border border-studio-800">
              <input
                type="checkbox"
                checked={seedDialogueOnBuild}
                onChange={(e) => setSeedDialogueOnBuild(e.target.checked)}
                className="accent-fuchsia-500 rounded"
              />
              <span>ดึงบทพูดใส่บอลลูนอัตโนมัติ</span>
            </label>

            <div className="flex items-center rounded-lg border border-studio-800 overflow-hidden bg-studio-900">
              <button
                type="button"
                onClick={() => {
                  setColorMode('bw');
                  setDirtyPages(true);
                }}
                className={`px-2.5 py-1.5 text-[11px] font-medium transition ${
                  colorMode === 'bw'
                    ? 'bg-gray-100 text-gray-950'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                🖤 ขาว-ดำ (B&amp;W)
              </button>
              <button
                type="button"
                onClick={() => {
                  setColorMode('color');
                  setDirtyPages(true);
                }}
                className={`px-2.5 py-1.5 text-[11px] font-medium transition ${
                  colorMode === 'color'
                    ? 'bg-indigo-600 text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                🎨 มังงะสี
              </button>
            </div>

            {colorMode === 'bw' && (
              <label className="flex items-center gap-1.5 text-[11px] text-gray-300 bg-studio-900 border border-studio-800 rounded-lg px-2.5 py-1">
                <span>Contrast</span>
                <input
                  type="range"
                  min={90}
                  max={160}
                  value={bwContrast}
                  onChange={(e) => {
                    setBwContrast(Number(e.target.value));
                    setDirtyPages(true);
                  }}
                  className="w-20 accent-fuchsia-500"
                />
                <span className="font-mono text-gray-200 w-9 text-right">{bwContrast}%</span>
              </label>
            )}

            <button
              type="button"
              onClick={handleFlipReadingOrder}
              disabled={!comicPages}
              className="px-2.5 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-[11px] text-gray-200 flex items-center gap-1.5 transition"
              title="สลับทิศทางการอ่านหน้ามังงะ"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>
                {comicPages?.reading_order === 'left_to_right'
                  ? 'LTR (ซ้าย→ขวา)'
                  : 'RTL (ขวา→ซ้าย)'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSavePages}
              disabled={!comicPages || Boolean(busyText)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-40 ${
                dirtyPages
                  ? 'bg-amber-600/20 border-amber-400/70 text-amber-200 hover:bg-amber-600/30'
                  : 'bg-studio-900 hover:bg-studio-800 border-studio-700 text-gray-200'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{dirtyPages ? 'บันทึกเลย์เอาต์ *' : 'บันทึกเลย์เอาต์'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              disabled={!currentPage || exporting}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Export PNG</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={pages.length === 0 || exporting}
              className="px-3 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-xs text-gray-200 flex items-center gap-1.5 transition"
            >
              <Printer className="w-3.5 h-3.5 text-emerald-400" />
              <span>พิมพ์ / PDF</span>
            </button>
          </div>
        </div>

        {(busyText || dirtyShots.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-studio-800/80 text-[11px]">
            {busyText ? (
              <span className="text-fuchsia-300 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{busyText}</span>
              </span>
            ) : (
              <span className="text-amber-300">
                มีบอลลูนที่ยังไม่บันทึกในช็อต: {dirtyShots.map((id) => `#${id}`).join(', ')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Empty State */}
      {!currentPage ? (
        <div className="bg-studio-950 border border-dashed border-studio-700 rounded-xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-fuchsia-500/10 border border-fuchsia-500/30 flex items-center justify-center mx-auto">
            <Layers className="w-6 h-6 text-fuchsia-400" />
          </div>
          <h3 className="text-sm font-bold text-white">ยังไม่ได้จัดหน้ามังงะสำหรับโปรเจกต์นี้</h3>
          <p className="text-xs text-gray-400 max-w-md mx-auto leading-relaxed">
            โปรเจกต์นี้มี Storyboard ทั้งหมด <strong className="text-gray-200">{shots.length}</strong> ช็อต
            กดปุ่ม <strong className="text-fuchsia-300">&ldquo;จัดหน้ามังงะอัตโนมัติ&rdquo;</strong>{' '}
            ด้านบนเพื่อสร้างเลย์เอาต์หน้า A4 (RTL/LTR), ช่องซ้อน Inset และดึงบทพูดใส่บอลลูนไทยได้ทันที
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 2/3: Interactive A4 Manga Page Canvas */}
          <div className="lg:col-span-8 bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPageIndex((i) => Math.max(0, i - 1));
                    setSelectedBubbleId(null);
                  }}
                  disabled={safePageIndex <= 0}
                  className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-gray-200"
                  title="หน้าก่อนหน้า"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={safePageIndex}
                  onChange={(e) => {
                    setPageIndex(Number(e.target.value));
                    setSelectedBubbleId(null);
                  }}
                  className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1 text-xs font-semibold text-white"
                >
                  {pages.map((p, idx) => (
                    <option key={p.page_id} value={idx}>
                      หน้า {p.page_number} / {pages.length} (บทที่ {p.chapter_index})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setPageIndex((i) => Math.min(pages.length - 1, i + 1));
                    setSelectedBubbleId(null);
                  }}
                  disabled={safePageIndex >= pages.length - 1}
                  className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 disabled:opacity-40 border border-studio-700 text-gray-200"
                  title="หน้าถัดไป"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-gray-400">Template:</span>
                <select
                  value={currentPage.layout_template}
                  onChange={(e) => handleChangeTemplate(e.target.value as MangaLayoutTemplateId)}
                  className="bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1 text-xs text-gray-100"
                >
                  {LAYOUT_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {MANGA_LAYOUT_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-center bg-[#09090b] p-3 sm:p-4 rounded-xl border border-studio-900">
              <div
                ref={canvasContainerRef}
                className="relative w-full max-w-[640px] aspect-[1240/1754] bg-white overflow-hidden select-none shadow-2xl shadow-black/70"
              >
                {/* Panels Layer */}
                {[...currentPage.panels]
                  .sort((a, b) => (a.z_index || 1) - (b.z_index || 1))
                  .map((pan, renderIdx) => {
                    const shot = shotMap.get(Number(pan.shot_id));
                    const imgUrl = resolvePanelImageUrl(shot);
                    const isSel = Number(selectedShotId) === Number(pan.shot_id);
                    const popUrl = pan.popout_image_rel
                      ? resolvePopoutImageUrl(pan.popout_image_rel)
                      : '';
                    return (
                      <div
                        key={`${currentPage.page_id}_${pan.slot}_${renderIdx}`}
                        onClick={() => {
                          setSelectedShotId(Number(pan.shot_id));
                          setSelectedBubbleId(null);
                        }}
                        style={{
                          position: 'absolute',
                          left: `${pan.x}%`,
                          top: `${pan.y}%`,
                          width: `${pan.w}%`,
                          height: `${pan.h}%`,
                          zIndex: pan.z_index || 1,
                          boxShadow: pan.is_inset ? '0 0 0 5px #fff' : undefined,
                          outline: isSel ? '2.5px solid #d946ef' : undefined,
                          outlineOffset: isSel ? '1px' : undefined,
                        }}
                        className="cursor-pointer"
                      >
                        <div className="w-full h-full border-[2.5px] border-[#111] bg-gray-100 overflow-hidden relative">
                          {imgUrl ? (
                            <img
                              src={imgUrl}
                              alt={shot?.title || `Shot ${pan.shot_id}`}
                              draggable={false}
                              style={imgFilterStyle}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-gray-500 text-xs gap-1">
                              <span>Shot #{pan.shot_id}</span>
                              <span className="text-[10px] text-gray-400">ยังไม่ได้เจนภาพ</span>
                            </div>
                          )}
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9px] font-mono pointer-events-none">
                            #{pan.shot_id}
                          </span>
                        </div>

                        {popUrl && (
                          <img
                            src={popUrl}
                            alt={`Popout ${pan.shot_id}`}
                            draggable={false}
                            style={imgFilterStyle}
                            className="absolute inset-0 w-full h-full object-cover -translate-y-[4%] pointer-events-none z-20"
                          />
                        )}
                      </div>
                    );
                  })}

                {/* Bubbles & Connector SVG Layer */}
                {currentPage.panels.map((pan, panIdx) => {
                  const sid = Number(pan.shot_id);
                  const list = bubblesByShot[sid] || [];
                  const byId = new Map(list.map((b) => [b.id, b]));
                  return list.map((b) => {
                    const ax = pan.x + (b.x / 100) * pan.w;
                    const ay = pan.y + (b.y / 100) * pan.h;
                    const hasTail =
                      (b.type === 'speech' || b.type === 'thought') &&
                      b.tail_x != null &&
                      b.tail_y != null;
                    const tx = hasTail ? pan.x + (Number(b.tail_x) / 100) * pan.w : ax;
                    const ty = hasTail ? pan.y + (Number(b.tail_y) / 100) * pan.h : ay;
                    const targetB = b.connected_to ? byId.get(b.connected_to) : undefined;
                    const tax = targetB ? pan.x + (targetB.x / 100) * pan.w : ax;
                    const tay = targetB ? pan.y + (targetB.y / 100) * pan.h : ay;
                    const isBSel =
                      Number(selectedShotId) === sid && selectedBubbleId === b.id;
                    const lines = wrapThaiComicLines(
                      b.text_th,
                      b.type === 'narration' ? 16 : 9
                    );
                    const scale =
                      typeof b.font_scale === 'number' && b.font_scale > 0
                        ? b.font_scale
                        : 1.0;

                    const bubbleStyle: React.CSSProperties =
                      b.type === 'sfx'
                        ? {
                            color: '#111',
                            fontWeight: 900,
                            fontSize: `${Math.round(14 * scale)}px`,
                            textShadow: '0 0 3px #fff, 0 0 3px #fff, 0 0 5px #fff',
                          }
                        : b.type === 'narration'
                        ? {
                            background: 'rgba(255,255,255,0.95)',
                            border: '1.8px solid #111',
                            borderRadius: 0,
                            fontSize: `${Math.round(11 * scale)}px`,
                          }
                        : b.type === 'thought'
                        ? {
                            background: '#fff',
                            border: '1.6px dashed #111',
                            borderRadius: '50%',
                            fontSize: `${Math.round(11 * scale)}px`,
                          }
                        : b.type === 'shout'
                        ? {
                            background: '#fff',
                            border: '2.2px solid #111',
                            borderRadius: '18%',
                            fontWeight: 700,
                            fontSize: `${Math.round(12 * scale)}px`,
                          }
                        : {
                            background: '#fff',
                            border: '1.8px solid #111',
                            borderRadius: '50%',
                            fontSize: `${Math.round(11 * scale)}px`,
                          };

                    return (
                      <React.Fragment key={`${panIdx}_${sid}_${b.id}`}>
                        {(hasTail || targetB) && (
                          <svg
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            className="absolute inset-0 w-full h-full pointer-events-none z-[25]"
                          >
                            {targetB && (
                              <>
                                <line
                                  x1={ax}
                                  y1={ay}
                                  x2={tax}
                                  y2={tay}
                                  stroke="#111"
                                  strokeWidth={2.4}
                                  strokeLinecap="round"
                                />
                                <line
                                  x1={ax}
                                  y1={ay}
                                  x2={tax}
                                  y2={tay}
                                  stroke="#fff"
                                  strokeWidth={1.8}
                                  strokeLinecap="round"
                                />
                              </>
                            )}
                            {hasTail && (
                              <line
                                x1={ax}
                                y1={ay}
                                x2={tx}
                                y2={ty}
                                stroke="#111"
                                strokeWidth={0.45}
                              />
                            )}
                          </svg>
                        )}

                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedShotId(sid);
                            setSelectedBubbleId(b.id);
                            dragRef.current = {
                              kind: 'bubble',
                              shotId: sid,
                              bubbleId: b.id,
                              panel: pan,
                            };
                          }}
                          style={{
                            position: 'absolute',
                            left: `${ax}%`,
                            top: `${ay}%`,
                            transform: 'translate(-50%, -50%)',
                            zIndex: isBSel ? 40 : 30,
                            padding: b.type === 'sfx' ? '2px 4px' : '8px 12px',
                            textAlign: 'center',
                            color: '#111',
                            fontWeight: b.type === 'shout' || b.type === 'sfx' ? 700 : 600,
                            lineHeight: 1.28,
                            cursor: 'move',
                            fontFamily: '"Sarabun", "Leelawadee UI", "Tahoma", sans-serif',
                            ...bubbleStyle,
                            ...(isBSel ? { boxShadow: '0 0 0 2px #d946ef' } : {}),
                          }}
                        >
                          {lines.map((line, li) => (
                            <div key={li} className="whitespace-nowrap">
                              {line}
                            </div>
                          ))}
                        </div>

                        {hasTail && isBSel && (
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              dragRef.current = {
                                kind: 'tail',
                                shotId: sid,
                                bubbleId: b.id,
                                panel: pan,
                              };
                            }}
                            title="ลากเพื่อปรับปลายหางบอลลูน"
                            style={{
                              position: 'absolute',
                              left: `${tx}%`,
                              top: `${ty}%`,
                              transform: 'translate(-50%, -50%)',
                              zIndex: 45,
                            }}
                            className="w-3.5 h-3.5 rounded-full bg-fuchsia-500 border-2 border-white shadow cursor-grab active:cursor-grabbing"
                          />
                        )}
                      </React.Fragment>
                    );
                  });
                })}
              </div>
            </div>
            <p className="text-[11px] text-gray-500 text-center">
              คลิกช่องเพื่อแก้ไขบอลลูน/Pop-out • ลากบอลลูนหรือจุดสีชมพูเพื่อจัดตำแหน่งได้ทันที
            </p>
          </div>

          {/* Right 1/3: Panel & Bubble Inspector */}
          <div className="lg:col-span-4 bg-studio-950 border border-studio-800 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-studio-800">
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                  <span className="truncate">
                    {selectedShot
                      ? `ช่อง Shot #${selectedShot.shot_id}`
                      : 'ตัวจัดการช่อง & บอลลูน'}
                  </span>
                </h3>
                {selectedShot?.title && (
                  <p className="text-[10px] text-gray-400 truncate mt-0.5">{selectedShot.title}</p>
                )}
              </div>
              {selectedShot && (
                <button
                  type="button"
                  onClick={() => handleAddBubble(Number(selectedShot.shot_id))}
                  className="px-2 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>บอลลูน</span>
                </button>
              )}
            </div>

            {!selectedShot || !selectedPanel ? (
              <p className="text-xs text-gray-400 py-4 text-center">
                คลิกที่ช่องบนหน้ามังงะด้านซ้ายเพื่อสลับภาพ ใส่บอลลูนคำพูด หรือทำตัวละครทะลุกรอบ (Pop-out)
              </p>
            ) : (
              <div className="space-y-3">
                {/* Swap Shot in Slot */}
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">
                    เปลี่ยนช็อตในช่องนี้ ({selectedPanel.slot})
                  </label>
                  <select
                    value={selectedPanel.shot_id}
                    onChange={(e) =>
                      handleSwapPanelShot(selectedPanelIdx, Number(e.target.value))
                    }
                    className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-xs text-gray-100"
                  >
                    {shots.map((s) => (
                      <option key={s.shot_id} value={s.shot_id}>
                        #{s.shot_id} — {s.title || `Chapter ${s.chapter_index}`}
                        {s.panel_status === 'completed' ? ' ✓' : ' (ยังไม่เจน)'}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Pop-out Toggle */}
                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(busyText)}
                    onClick={() =>
                      handleTogglePopout(
                        Number(selectedShot.shot_id),
                        !selectedPanel.popout_image_rel
                      )
                    }
                    className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-40 ${
                      selectedPanel.popout_image_rel
                        ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                        : 'bg-studio-900 border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {selectedPanel.popout_image_rel
                        ? 'ปิดตัวละครทะลุกรอบ (Pop-out)'
                        : '✨ ตัวละครทะลุกรอบ (Pop-out)'}
                    </span>
                  </button>

                  {selectedShot.dialogue_or_narration_th?.trim() && (
                    <button
                      type="button"
                      onClick={() => handleSeedShotBubbles(selectedShot)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-indigo-300 flex items-center justify-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>ดึงบทพูดจาก Storyboard ใส่บอลลูน</span>
                    </button>
                  )}
                </div>

                {/* Bubble List */}
                <div className="space-y-1.5">
                  <div className="text-[10px] text-gray-400 flex items-center justify-between">
                    <span>รายการบอลลูน ({selectedBubbles.length})</span>
                    {isSelectedShotDirty && (
                      <span className="text-amber-300">ยังไม่บันทึก</span>
                    )}
                  </div>
                  {selectedBubbles.length === 0 ? (
                    <div className="text-[11px] text-gray-500 bg-studio-900/60 border border-dashed border-studio-800 rounded-lg p-2.5 text-center">
                      ยังไม่มีบอลลูนในช่องนี้ กด &ldquo;+ บอลลูน&rdquo; เพื่อเพิ่ม
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                      {selectedBubbles.map((b) => (
                        <div
                          key={b.id}
                          onClick={() => setSelectedBubbleId(b.id)}
                          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer border text-xs transition ${
                            selectedBubbleId === b.id
                              ? 'bg-fuchsia-500/15 border-fuchsia-400 text-white'
                              : 'bg-studio-900 border-studio-800 text-gray-300 hover:border-studio-700'
                          }`}
                        >
                          <span className="truncate">
                            <span className="text-[10px] font-mono text-fuchsia-300 mr-1">
                              [{b.type}]
                            </span>
                            {b.text_th || '(ว่าง)'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteBubble(Number(selectedShot.shot_id), b.id);
                            }}
                            className="p-0.5 rounded hover:bg-rose-500/20 text-rose-400 shrink-0"
                            title="ลบบอลลูน"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active Bubble Editor */}
                {activeBubble && (
                  <div className="space-y-2.5 pt-2.5 border-t border-studio-800">
                    <div>
                      <label className="block text-[10px] text-gray-400 mb-1">
                        ข้อความบอลลูน (ภาษาไทย)
                      </label>
                      <textarea
                        value={activeBubble.text_th}
                        onChange={(e) =>
                          updateActiveBubble(Number(selectedShot.shot_id), activeBubble.id, {
                            text_th: e.target.value,
                          })
                        }
                        rows={3}
                        className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-fuchsia-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">ประเภท</label>
                        <select
                          value={activeBubble.type}
                          onChange={(e) => {
                            const nextType = e.target.value as MangaBubbleType;
                            const patch: Partial<MangaBubble> = { type: nextType };
                            if (
                              (nextType === 'speech' || nextType === 'thought') &&
                              activeBubble.tail_x == null
                            ) {
                              patch.tail_x = activeBubble.x;
                              patch.tail_y = Math.min(95, activeBubble.y + 28);
                            } else if (nextType !== 'speech' && nextType !== 'thought') {
                              patch.tail_x = null;
                              patch.tail_y = null;
                            }
                            updateActiveBubble(
                              Number(selectedShot.shot_id),
                              activeBubble.id,
                              patch
                            );
                          }}
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-[11px] text-gray-100"
                        >
                          {BUBBLE_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-400 mb-1">
                          เชื่อมบอลลูน (Double)
                        </label>
                        <select
                          value={activeBubble.connected_to || ''}
                          onChange={(e) =>
                            updateActiveBubble(Number(selectedShot.shot_id), activeBubble.id, {
                              connected_to: e.target.value || undefined,
                            })
                          }
                          className="w-full bg-studio-900 border border-studio-700 rounded-lg px-2 py-1.5 text-[11px] text-gray-100"
                        >
                          <option value="">ไม่เชื่อม</option>
                          {selectedBubbles
                            .filter((o) => o.id !== activeBubble.id)
                            .map((o) => (
                              <option key={o.id} value={o.id}>
                                {(o.text_th || o.id).slice(0, 20)}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>

                    {(activeBubble.type === 'speech' || activeBubble.type === 'thought') && (
                      <label className="flex items-center justify-between text-[11px] text-gray-300 bg-studio-900 border border-studio-800 rounded-lg px-2.5 py-1.5 cursor-pointer">
                        <span>แสดงหางบอลลูน (ลากจุดชมพูปรับทิศ)</span>
                        <input
                          type="checkbox"
                          checked={activeBubble.tail_x != null && activeBubble.tail_y != null}
                          onChange={(e) =>
                            updateActiveBubble(Number(selectedShot.shot_id), activeBubble.id, {
                              tail_x: e.target.checked ? activeBubble.x : null,
                              tail_y: e.target.checked
                                ? Math.min(95, activeBubble.y + 28)
                                : null,
                            })
                          }
                          className="accent-fuchsia-500"
                        />
                      </label>
                    )}

                    <div>
                      <div className="flex items-center justify-between text-[10px] text-gray-400 mb-1">
                        <span>ขนาดตัวอักษร</span>
                        <span className="font-mono text-gray-200">
                          {Math.round((activeBubble.font_scale ?? 1.0) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.8}
                        max={1.5}
                        step={0.05}
                        value={activeBubble.font_scale ?? 1.0}
                        onChange={(e) =>
                          updateActiveBubble(Number(selectedShot.shot_id), activeBubble.id, {
                            font_scale: Number(e.target.value),
                          })
                        }
                        className="w-full accent-fuchsia-500"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={Boolean(busyText)}
                  onClick={() => handleSaveShotBubbles(Number(selectedShot.shot_id))}
                  className={`w-full px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-40 ${
                    isSelectedShotDirty
                      ? 'bg-fuchsia-600 hover:bg-fuchsia-500 text-white'
                      : 'bg-indigo-600/80 hover:bg-indigo-600 text-white'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {isSelectedShotDirty
                      ? `บันทึกบอลลูน Shot #${selectedShot.shot_id} *`
                      : `บันทึกบอลลูน Shot #${selectedShot.shot_id}`}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
