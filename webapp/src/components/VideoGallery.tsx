'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Film,
  Image as ImageIcon,
  Download,
  Copy,
  Check,
  Volume2,
  HardDrive,
  Sparkles,
  Play,
  Wand2,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  X,
  LayoutGrid,
  Columns,
  CheckSquare,
  Square,
  Star,
  Loader2,
  AlertCircle,
  Layers,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { PromptConfig, QueueItem } from '../types';
import { ComfyApiClient } from '../lib/comfyApi';
import { MergeModal, VideoOption } from './MergeModal';
import { Upscale4KModal } from './Upscale4KModal';

interface VideoGalleryProps {
  completedItems: QueueItem[];
  queueItems?: QueueItem[];
  sidecarUrl?: string;
  comfyUrl?: string;
  isConnected?: boolean;
  onSendImageToVideo?: (imageUrl: string, filename: string, promptText?: string) => void;
  onEnqueueUpscale4K?: (config: PromptConfig, autoRun?: boolean) => void;
  onClearQueueHistory?: () => void;
  onDeleteQueueItem?: (itemId: string, filename?: string) => void;
  onDeleteQueueItems?: (targets: Array<{ id?: string; filename?: string }>) => void;
}

interface LocalMediaFile {
  filename: string;
  isImage?: boolean;
  sizeMb: string;
  createdAt: number;
  url: string;
  prompt?: string;
  originalThaiPrompt?: string;
  seed?: number;
  batchGroupId?: string;
  variationIndex?: number;
  variationTotal?: number;
}

interface GalleryMediaItem {
  id: string;
  source: 'session' | 'local';
  isImage: boolean;
  isNsfwImage: boolean;
  url: string;
  filename?: string;
  prompt: string;
  rawPrompt: string;
  audioPrompt?: string;
  badgeText: string;
  metaText: string;
  downloadName: string;
  seed?: number;
  batchGroupId?: string;
  variationIndex?: number;
  variationTotal?: number;
  createdAt?: number;
  queueItem?: QueueItem;
  localFile?: LocalMediaFile;
}

interface BatchSlot {
  key: string;
  variationIndex: number;
  variationTotal: number;
  status: 'pending' | 'uploading' | 'queued' | 'rendering' | 'completed' | 'failed';
  error?: string;
  seed?: number;
  media?: GalleryMediaItem;
}

interface ImageBatchGroup {
  batchGroupId: string;
  prompt: string;
  createdAt: number;
  variationTotal: number;
  slots: BatchSlot[];
  completedCount: number;
  isRendering: boolean;
}

function isImageFile(filenameOrUrl?: string): boolean {
  if (!filenameOrUrl) return false;
  const lower = filenameOrUrl.toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.includes('filename=minimax_h3_4k') ||
    lower.includes('filename=nsfw_') ||
    lower.includes('image%2f')
  );
}

function isNsfwFilename(filename?: string): boolean {
  if (!filename) return false;
  return filename.toLowerCase().includes('nsfw');
}

export const VideoGallery: React.FC<VideoGalleryProps> = ({
  completedItems,
  queueItems = [],
  sidecarUrl = '',
  comfyUrl = '',
  isConnected = false,
  onSendImageToVideo,
  onEnqueueUpscale4K,
  onClearQueueHistory,
  onDeleteQueueItem,
  onDeleteQueueItems,
}) => {
  const [localFiles, setLocalFiles] = useState<LocalMediaFile[]>([]);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>('all');
  const [viewMode, setViewMode] = useState<'slide' | 'grid'>('slide');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Multi-image Batch Picker & Culling Selection states
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [isBatchPickerExpanded, setIsBatchPickerExpanded] = useState(true);
  const [batchColumns, setBatchColumns] = useState<2 | 4>(2);
  const prevLatestBatchIdRef = useRef<string | null>(null);

  // Inline Stage Zoom & Pan
  const [stageZoom, setStageZoom] = useState<number>(1);
  const [stagePan, setStagePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const stageDragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  // Fullscreen Lightbox Modal + Zoom/Pan
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isLightboxDragging, setIsLightboxDragging] = useState(false);
  const lightboxDragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  // Touch swipe tracking (for mobile/trackpad)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Merge modal state
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [mergePreselect1, setMergePreselect1] = useState<string | undefined>();
  const [mergePreselect2, setMergePreselect2] = useState<string | undefined>();

  // 4K Studio Upscale modal state
  const [upscaleModalState, setUpscaleModalState] = useState<{
    open: boolean;
    filename?: string;
  }>({ open: false });

  const prevCompletedCountRef = useRef<number>(completedItems.length);

  const fetchLocalFiles = useCallback(() => {
    fetch('/api/gdrive-videos')
      .then((res) => res.json())
      .then((data) => {
        if (data.videos) {
          setLocalFiles(data.videos);
        }
      })
      .catch(() => {});
  }, []);

  // Fetch local saved videos & images on mount and whenever completedItems updates
  useEffect(() => {
    fetchLocalFiles();
  }, [completedItems, fetchLocalFiles]);

  // Build unified deduplicated media list (newest session items first, then saved local files)
  const allMedia: GalleryMediaItem[] = useMemo(() => {
    const completedFilenames = new Set(
      completedItems.map((item) => item.outputFilename).filter(Boolean)
    );

    const sessionMedia: GalleryMediaItem[] = [...completedItems]
      .reverse()
      .filter((item) => Boolean(item.outputVideoUrl))
      .map((item) => {
        const isImg =
          item.config.taskMode === 'image_gen' ||
          item.config.taskMode === 'nsfw_image' ||
          item.config.mode === 't2i' ||
          item.config.mode === 'i2i' ||
          isImageFile(item.outputFilename || item.outputVideoUrl);
        const isNsfwImg =
          item.config.taskMode === 'nsfw_image' || isNsfwFilename(item.outputFilename);

        const isUpscaled4K =
          item.config.taskMode === 'video_upscale_4k' ||
          /Studio_4K_|RelayVSR4x|SeedVR2/i.test(item.outputFilename || '');
        const isUpscaled2K = /Studio_2K_|RelayVSR2x/i.test(item.outputFilename || '');
        const badgeText = isNsfwImg
          ? '🔞 NSFW Image'
          : isImg
          ? '🖼️ 4K Image'
          : isUpscaled4K
          ? '✨ 4K MASTER'
          : isUpscaled2K
          ? '✨ 2.5K MASTER'
          : `🎬 ${item.config.mode.toUpperCase()}`;

        return {
          id: `session:${item.id}`,
          source: 'session',
          isImage: isImg,
          isNsfwImage: isNsfwImg,
          url: item.outputVideoUrl!,
          filename: item.outputFilename,
          prompt: item.config.originalThaiPrompt || item.config.positivePrompt,
          rawPrompt: item.config.positivePrompt,
          audioPrompt: item.config.audioPrompt,
          badgeText,
          metaText: `${item.config.width}×${item.config.height} • ${item.config.steps} Steps${
            item.durationSeconds ? ` • ${item.durationSeconds}s` : ''
          }`,
          downloadName:
            item.outputFilename || (isImg ? 'studio_image.png' : 'studio_video.mp4'),
          seed: item.usedSeed ?? item.config.seed,
          batchGroupId: item.config.batchGroupId,
          variationIndex: item.config.variationIndex,
          variationTotal: item.config.variationTotal,
          createdAt: item.createdAt,
          queueItem: item,
        };
      });

    const savedMedia: GalleryMediaItem[] = localFiles
      .filter((lf) => !completedFilenames.has(lf.filename))
      .map((lf) => {
        const isImg = !!lf.isImage || isImageFile(lf.filename);
        const isNsfwImg = isImg && isNsfwFilename(lf.filename);
        const isUpscaled4K = /Studio_4K_|RelayVSR4x|SeedVR2/i.test(lf.filename);
        const isUpscaled2K = /Studio_2K_|RelayVSR2x/i.test(lf.filename);
        const badgeText = isNsfwImg
          ? '🔞 NSFW Image'
          : isImg
          ? '🖼️ รูปภาพในเครื่อง'
          : isUpscaled4K
          ? '✨ 4K MASTER'
          : isUpscaled2K
          ? '✨ 2.5K MASTER'
          : '🎬 วิดีโอในเครื่อง';

        return {
          id: `local:${lf.filename}`,
          source: 'local',
          isImage: isImg,
          isNsfwImage: isNsfwImg,
          url: lf.url,
          filename: lf.filename,
          prompt: lf.originalThaiPrompt || lf.prompt || lf.filename,
          rawPrompt: lf.prompt || '',
          badgeText,
          metaText: `${lf.sizeMb} MB`,
          downloadName: lf.filename,
          seed: lf.seed,
          batchGroupId: lf.batchGroupId,
          variationIndex: lf.variationIndex,
          variationTotal: lf.variationTotal,
          createdAt: lf.createdAt,
          localFile: lf,
        };
      });

    return [...sessionMedia, ...savedMedia];
  }, [completedItems, localFiles]);

  // Build grouped multi-image batches (live rendering + completed session + persisted local batches)
  const imageBatches: ImageBatchGroup[] = useMemo(() => {
    const mediaById = new Map<string, GalleryMediaItem>();
    for (const m of allMedia) {
      mediaById.set(m.id, m);
    }

    const groupMap = new Map<
      string,
      {
        prompt: string;
        createdAt: number;
        variationTotal: number;
        slots: BatchSlot[];
        seenMediaIds: Set<string>;
      }
    >();

    // 1. Live & completed session queue items with batchGroupId
    for (const q of queueItems) {
      const gid = q.config.batchGroupId;
      const total = q.config.variationTotal || 0;
      if (!gid || total <= 1) continue;

      let group = groupMap.get(gid);
      if (!group) {
        group = {
          prompt: q.config.originalThaiPrompt || q.config.positivePrompt,
          createdAt: q.createdAt,
          variationTotal: total,
          slots: [],
          seenMediaIds: new Set(),
        };
        groupMap.set(gid, group);
      }
      group.createdAt = Math.max(group.createdAt, q.createdAt);

      const mediaId = `session:${q.id}`;
      const media = q.status === 'completed' ? mediaById.get(mediaId) : undefined;
      if (media) group.seenMediaIds.add(media.id);

      group.slots.push({
        key: q.id,
        variationIndex: q.config.variationIndex || group.slots.length + 1,
        variationTotal: total,
        status: q.status,
        error: q.error,
        seed: q.usedSeed ?? q.config.seed,
        media,
      });
    }

    // 2. Persisted local images that belong to a multi-image batch (survives page refresh)
    for (const m of allMedia) {
      if (!m.isImage || !m.batchGroupId || (m.variationTotal || 0) <= 1) continue;
      let group = groupMap.get(m.batchGroupId);
      if (!group) {
        group = {
          prompt: m.prompt,
          createdAt: m.createdAt || 0,
          variationTotal: m.variationTotal || 2,
          slots: [],
          seenMediaIds: new Set(),
        };
        groupMap.set(m.batchGroupId, group);
      }
      if (group.seenMediaIds.has(m.id)) continue;
      group.seenMediaIds.add(m.id);
      group.createdAt = Math.max(group.createdAt, m.createdAt || 0);
      group.slots.push({
        key: m.id,
        variationIndex: m.variationIndex || group.slots.length + 1,
        variationTotal: m.variationTotal || group.variationTotal,
        status: 'completed',
        seed: m.seed,
        media: m,
      });
    }

    const result: ImageBatchGroup[] = [];
    for (const [batchGroupId, group] of Array.from(groupMap.entries())) {
      const hasInFlight = group.slots.some(
        (s) => s.status === 'pending' || s.status === 'uploading' || s.status === 'queued' || s.status === 'rendering'
      );
      if (group.slots.length < 2 && !hasInFlight) continue;

      const sortedSlots = [...group.slots].sort((a, b) => a.variationIndex - b.variationIndex);
      const completedCount = sortedSlots.filter((s) => s.status === 'completed' && s.media).length;

      result.push({
        batchGroupId,
        prompt: group.prompt,
        createdAt: group.createdAt,
        variationTotal: Math.max(group.variationTotal, sortedSlots.length),
        slots: sortedSlots,
        completedCount,
        isRendering: hasInFlight,
      });
    }

    return result.sort((a, b) => b.createdAt - a.createdAt);
  }, [queueItems, allMedia]);

  // Auto-open & focus newest batch whenever a new multi-image batch starts
  useEffect(() => {
    const latestId = imageBatches[0]?.batchGroupId || null;
    if (latestId && latestId !== prevLatestBatchIdRef.current) {
      setActiveBatchId(latestId);
      setIsBatchPickerExpanded(true);
    } else if (!latestId) {
      setActiveBatchId(null);
    }
    prevLatestBatchIdRef.current = latestId;
  }, [imageBatches]);

  const activeBatch = useMemo(() => {
    if (imageBatches.length === 0) return null;
    if (!activeBatchId) return imageBatches[0];
    return imageBatches.find((b) => b.batchGroupId === activeBatchId) || imageBatches[0];
  }, [imageBatches, activeBatchId]);

  const toggleSelectId = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const imageCount = useMemo(() => allMedia.filter((m) => m.isImage).length, [allMedia]);
  const videoCount = useMemo(() => allMedia.filter((m) => !m.isImage).length, [allMedia]);

  const filteredMedia = useMemo(() => {
    if (mediaFilter === 'image') return allMedia.filter((m) => m.isImage);
    if (mediaFilter === 'video') return allMedia.filter((m) => !m.isImage);
    return allMedia;
  }, [allMedia, mediaFilter]);

  // Auto-select newest item when a new generation completes
  useEffect(() => {
    if (completedItems.length > prevCompletedCountRef.current && completedItems.length > 0) {
      const newest = completedItems[completedItems.length - 1];
      setActiveId(`session:${newest.id}`);
    }
    prevCompletedCountRef.current = completedItems.length;
  }, [completedItems]);

  // Resolve activeIndex & activeMedia cleanly
  const activeIndex = useMemo(() => {
    if (filteredMedia.length === 0) return -1;
    if (!activeId) return 0;
    const idx = filteredMedia.findIndex((m) => m.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [filteredMedia, activeId]);

  const activeMedia = activeIndex >= 0 ? filteredMedia[activeIndex] : null;

  // Reset inline & lightbox zoom/pan whenever active item changes
  useEffect(() => {
    setStageZoom(1);
    setStagePan({ x: 0, y: 0 });
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  }, [activeMedia?.id]);

  const goToIndex = useCallback(
    (nextIndex: number) => {
      if (filteredMedia.length === 0) return;
      const wrapped = (nextIndex + filteredMedia.length) % filteredMedia.length;
      setActiveId(filteredMedia[wrapped].id);
    },
    [filteredMedia]
  );

  const handlePrev = useCallback(() => {
    if (filteredMedia.length <= 1) return;
    goToIndex(activeIndex - 1);
  }, [filteredMedia.length, activeIndex, goToIndex]);

  const handleNext = useCallback(() => {
    if (filteredMedia.length <= 1) return;
    goToIndex(activeIndex + 1);
  }, [filteredMedia.length, activeIndex, goToIndex]);

  // Body scroll lock & keyboard shortcuts
  useEffect(() => {
    if (isLightboxOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setIsLightboxOpen(false);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handlePrev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleNext();
        } else if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          setLightboxZoom((z) => Math.min(5, Number((z + 0.5).toFixed(2))));
        } else if (e.key === '-') {
          e.preventDefault();
          setLightboxZoom((z) => {
            const next = Math.max(1, Number((z - 0.5).toFixed(2)));
            if (next === 1) setLightboxPan({ x: 0, y: 0 });
            return next;
          });
        } else if (e.key === '0') {
          e.preventDefault();
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
        } else if ((e.key === 'p' || e.key === 'P' || e.key === ' ') && activeMedia?.isImage) {
          e.preventDefault();
          toggleSelectId(activeMedia.id);
        }
      };

      window.addEventListener('keydown', onKeyDown);
      return () => {
        document.body.style.overflow = prevOverflow;
        window.removeEventListener('keydown', onKeyDown);
      };
    }

    // Outside Lightbox: allow ArrowLeft/ArrowRight slide when not typing in an input
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (filteredMedia.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLightboxOpen, filteredMedia.length, handlePrev, handleNext, activeMedia, toggleSelectId]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearAllHistory = async () => {
    const confirmed = window.confirm(
      '⚠️ ยืนยันการลบประวัติและไฟล์รูป/คลิปทั้งหมดใน Gallery หรือไม่?\n(เหมาะสำหรับเคลียร์งานแนว NSFW หรือล้างพื้นที่จัดเก็บ ผลงานในเครื่องจะถูกลบทันที)'
    );
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      const [localRes] = await Promise.all([
        fetch('/api/gdrive-videos?all=true', { method: 'DELETE' }),
        sidecarUrl ? ComfyApiClient.deleteRemoteOutput(sidecarUrl, undefined, true) : Promise.resolve(null),
      ]);
      const localData = await localRes.json().catch(() => ({}));
      if (!localRes.ok || localData.success === false) {
        alert(`แจ้งเตือนการลบไฟล์ในเครื่อง: ${localData.message || localData.error || 'ไม่สามารถลบไฟล์ทั้งหมดได้'}`);
      }
      if (onClearQueueHistory) {
        onClearQueueHistory();
      }
      setLocalFiles([]);
      setActiveId(null);
      setIsLightboxOpen(false);
      fetchLocalFiles();
    } catch (e: any) {
      alert(`เกิดข้อผิดพลาดในการลบ: ${e.message}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteSingle = async (item: GalleryMediaItem) => {
    const label = item.filename || item.prompt || 'รายการนี้';
    const confirmed = window.confirm(`ลบ ${label} ออกจากประวัติและเครื่องอย่างถาวรหรือไม่?`);
    if (!confirmed) return;

    try {
      let localOk = true;
      let localErrMsg = '';
      if (item.filename) {
        const [localRes] = await Promise.all([
          fetch(`/api/gdrive-videos?file=${encodeURIComponent(item.filename)}`, { method: 'DELETE' }),
          sidecarUrl ? ComfyApiClient.deleteRemoteOutput(sidecarUrl, item.filename, false) : Promise.resolve(null),
        ]);
        const localData = await localRes.json().catch(() => ({}));
        if (!localRes.ok || localData.success === false) {
          localOk = false;
          localErrMsg = localData.message || localData.error || 'ไม่พบไฟล์ในโฟลเดอร์ outputs';
        }
      }

      if (item.source === 'local' && !localOk) {
        alert(`ไม่สามารถลบไฟล์ ${item.filename} ได้: ${localErrMsg}`);
        fetchLocalFiles();
        return;
      }

      if (onDeleteQueueItem) {
        onDeleteQueueItem(item.queueItem?.id || item.id, item.filename);
      }
      if (item.filename) {
        setLocalFiles((prev) => prev.filter((lf) => lf.filename !== item.filename));
      }
      setSelectedIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      if (activeMedia?.id === item.id) {
        setActiveId(null);
        setIsLightboxOpen(false);
      }
      fetchLocalFiles();
    } catch (e: any) {
      alert(`เกิดข้อผิดพลาด: ${e.message}`);
    }
  };

  const handleBulkDelete = async (itemsToDelete: GalleryMediaItem[], confirmMessage: string) => {
    if (itemsToDelete.length === 0 || isDeleting) return;
    const confirmed = window.confirm(confirmMessage);
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      const filenamesToDelete = itemsToDelete.map((it) => it.filename).filter(Boolean) as string[];

      await Promise.all(
        filenamesToDelete.map((fname) =>
          Promise.all([
            fetch(`/api/gdrive-videos?file=${encodeURIComponent(fname)}`, { method: 'DELETE' }).catch(() => null),
            sidecarUrl ? ComfyApiClient.deleteRemoteOutput(sidecarUrl, fname, false).catch(() => null) : Promise.resolve(null),
          ])
        )
      );

      const deleteTargets = itemsToDelete.map((it) => ({
        id: it.queueItem?.id || it.id,
        filename: it.filename,
      }));

      if (onDeleteQueueItems) {
        onDeleteQueueItems(deleteTargets);
      } else if (onDeleteQueueItem) {
        for (const t of deleteTargets) {
          onDeleteQueueItem(t.id, t.filename);
        }
      }

      const deletedFilenameSet = new Set(filenamesToDelete);
      const deletedIdSet = new Set(itemsToDelete.map((it) => it.id));

      if (deletedFilenameSet.size > 0) {
        setLocalFiles((prev) => prev.filter((lf) => !deletedFilenameSet.has(lf.filename)));
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        deletedIdSet.forEach((id) => next.delete(id));
        return next;
      });
      if (activeMedia && deletedIdSet.has(activeMedia.id)) {
        setActiveId(null);
        setIsLightboxOpen(false);
      }
      fetchLocalFiles();
    } catch (e: any) {
      alert(`เกิดข้อผิดพลาดในการลบหลายรายการ: ${e.message}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownloadSelected = (itemsToDownload: GalleryMediaItem[]) => {
    if (itemsToDownload.length === 0) return;
    itemsToDownload.forEach((item, index) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = item.url;
        a.download = item.downloadName;
        a.rel = 'noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }, index * 260);
    });
  };

  // Collect all available video candidates for merging (exclude still images)
  const availableVideos: VideoOption[] = useMemo(() => {
    return allMedia
      .filter((m) => !m.isImage && Boolean(m.url))
      .map((m) => ({
        id: m.id,
        filename: m.filename || `video_${m.id}.mp4`,
        title: m.prompt,
        url: m.url,
      }));
  }, [allMedia]);

  // Inline stage zoom & drag handlers
  const handleStageZoomIn = (e: React.MouseEvent) => {
    e.stopPropagation();
    setStageZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))));
  };

  const handleStageZoomOut = (e: React.MouseEvent) => {
    e.stopPropagation();
    setStageZoom((z) => {
      const next = Math.max(1, Number((z - 0.5).toFixed(2)));
      if (next === 1) setStagePan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleStageReset = (e: React.MouseEvent) => {
    e.stopPropagation();
    setStageZoom(1);
    setStagePan({ x: 0, y: 0 });
  };

  const handleStagePointerDown = (e: React.PointerEvent) => {
    if (!activeMedia?.isImage || stageZoom <= 1) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    stageDragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: stagePan.x,
      origY: stagePan.y,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    if (!stageDragRef.current.dragging) return;
    const dx = e.clientX - stageDragRef.current.startX;
    const dy = e.clientY - stageDragRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      stageDragRef.current.moved = true;
    }
    setStagePan({
      x: stageDragRef.current.origX + dx,
      y: stageDragRef.current.origY + dy,
    });
  };

  const handleStagePointerUp = (e: React.PointerEvent) => {
    if (stageDragRef.current.dragging) {
      stageDragRef.current.dragging = false;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  // Lightbox zoom, wheel & pan handlers
  const handleLightboxWheel = (e: React.WheelEvent) => {
    if (!activeMedia?.isImage) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.35 : -0.35;
    setLightboxZoom((z) => {
      const next = Math.min(5, Math.max(1, Number((z + delta).toFixed(2))));
      if (next === 1) setLightboxPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleLightboxPointerDown = (e: React.PointerEvent) => {
    if (!activeMedia?.isImage || lightboxZoom <= 1) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setIsLightboxDragging(true);
    lightboxDragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: lightboxPan.x,
      origY: lightboxPan.y,
    };
  };

  const handleLightboxPointerMove = (e: React.PointerEvent) => {
    if (!lightboxDragRef.current.dragging) return;
    const dx = e.clientX - lightboxDragRef.current.startX;
    const dy = e.clientY - lightboxDragRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      lightboxDragRef.current.moved = true;
    }
    setLightboxPan({
      x: lightboxDragRef.current.origX + dx,
      y: lightboxDragRef.current.origY + dy,
    });
  };

  const handleLightboxPointerUp = (e: React.PointerEvent) => {
    if (lightboxDragRef.current.dragging) {
      lightboxDragRef.current.dragging = false;
      setIsLightboxDragging(false);
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  if (allMedia.length === 0 && imageBatches.length === 0) {
    return (
      <div className="bg-studio-900 border border-studio-800 rounded-2xl p-8 text-center">
        <div className="flex items-center justify-center space-x-2 mb-2">
          <ImageIcon className="w-8 h-8 text-amber-400/70" />
          <Film className="w-8 h-8 text-indigo-400/70" />
        </div>
        <h4 className="text-sm font-bold text-gray-200">
          คลังผลงานสตูดิโอ (แสดงทั้งรูปภาพ 4K, NSFW และวิดีโอพร้อมเสียง)
        </h4>
        <p className="text-xs text-gray-400 max-w-md mx-auto mt-1">
          เมื่อสร้างรูปหรือเรนเดอร์วิดีโอเสร็จ ผลงานจะแสดงที่นี่ทันที พร้อมโหมดคัดรูปหลายภาพ, Slide, Grid และซูมดูรายละเอียดเต็มจอ
        </p>
      </div>
    );
  }

  const selectedInFiltered = filteredMedia.filter((m) => selectedIds.has(m.id));
  const unselectedInFiltered = filteredMedia.filter((m) => !selectedIds.has(m.id));

  const activeBatchCompletedMedia = activeBatch
    ? (activeBatch.slots.map((s) => s.media).filter(Boolean) as GalleryMediaItem[])
    : [];
  const activeBatchPicked = activeBatchCompletedMedia.filter((m) => selectedIds.has(m.id));
  const activeBatchUnpicked = activeBatchCompletedMedia.filter((m) => !selectedIds.has(m.id));

  return (
    <div className="bg-studio-900 border border-studio-800 rounded-2xl p-5 shadow-sm space-y-4">
      {/* ================================================================= */}
      {/* BATCH IMAGE PICKER / CULLING PANEL (2, 3, 4 IMAGES FROM 1 PROMPT) */}
      {/* ================================================================= */}
      {activeBatch && (
        <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-950/20 via-studio-950 to-indigo-950/25 p-4 space-y-3.5 shadow-md">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center space-x-1.5 text-xs font-bold text-amber-300">
                  <Layers className="w-4 h-4 text-amber-400" />
                  <span>🎯 คัดรูปจากชุดเดียวกัน ({activeBatch.slots.length} รูป)</span>
                </span>
                {activeBatch.isRendering ? (
                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-[11px] font-semibold text-indigo-200 animate-pulse">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>
                      กำลังสร้าง {activeBatch.completedCount}/{activeBatch.slots.length} รูป...
                    </span>
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300">
                    ✓ ครบทั้ง {activeBatchCompletedMedia.length} รูปแล้ว • คลิกรูปที่ชอบเพื่อคัดเก็บ
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-400 truncate max-w-2xl" title={activeBatch.prompt}>
                Prompt: {activeBatch.prompt}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {imageBatches.length > 1 && (
                <select
                  value={activeBatch.batchGroupId}
                  onChange={(e) => setActiveBatchId(e.target.value)}
                  className="bg-studio-900 border border-studio-700 rounded-lg px-2 py-1 text-[11px] text-gray-200"
                  title="สลับชุดภาพที่สร้างไว้"
                >
                  {imageBatches.map((b, idx) => (
                    <option key={b.batchGroupId} value={b.batchGroupId}>
                      {idx === 0 ? 'ชุดล่าสุด' : `ชุดก่อนหน้า #${idx + 1}`} ({b.completedCount}/{b.slots.length} รูป)
                    </option>
                  ))}
                </select>
              )}

              {activeBatch.slots.length >= 3 && isBatchPickerExpanded && (
                <div className="flex bg-studio-900 p-0.5 rounded-lg border border-studio-800 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setBatchColumns(2)}
                    className={`px-2 py-0.5 rounded font-semibold transition ${
                      batchColumns === 2 ? 'bg-amber-500/25 text-amber-200' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    2×2 ใหญ่
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchColumns(4)}
                    className={`px-2 py-0.5 rounded font-semibold transition ${
                      batchColumns === 4 ? 'bg-amber-500/25 text-amber-200' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    แถวเดียว
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setIsBatchPickerExpanded((v) => !v)}
                className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-800 text-gray-300 transition"
                title={isBatchPickerExpanded ? 'พับหน้าต่างคัดรูป' : 'เปิดหน้าต่างคัดรูป'}
              >
                {isBatchPickerExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {isBatchPickerExpanded && (
            <>
              {/* Batch Culling Action Toolbar */}
              {activeBatchCompletedMedia.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-studio-900/80 border border-studio-800 rounded-xl px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-gray-200">
                      เลือกไว้แล้ว{' '}
                      <strong className="text-emerald-400">{activeBatchPicked.length}</strong> /{' '}
                      {activeBatchCompletedMedia.length} รูป
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (activeBatchPicked.length === activeBatchCompletedMedia.length) {
                            activeBatchCompletedMedia.forEach((m) => next.delete(m.id));
                          } else {
                            activeBatchCompletedMedia.forEach((m) => next.add(m.id));
                          }
                          return next;
                        });
                      }}
                      className="px-2 py-1 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-700 text-[11px] text-gray-300 transition"
                    >
                      {activeBatchPicked.length === activeBatchCompletedMedia.length
                        ? 'ล้างการเลือก'
                        : 'เลือกทั้งหมด'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeBatchPicked.length > 0 && activeBatchUnpicked.length > 0 && (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() =>
                          handleBulkDelete(
                            activeBatchUnpicked,
                            `✅ ยืนยันเก็บภาพที่เลือกไว้ ${activeBatchPicked.length} รูป และลบภาพที่ไม่ได้เลือกทิ้งถาวร ${activeBatchUnpicked.length} รูป หรือไม่?`
                          )
                        }
                        className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shadow transition disabled:opacity-40"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          เก็บเฉพาะที่เลือก (ลบที่ไม่เลือก {activeBatchUnpicked.length} รูป)
                        </span>
                      </button>
                    )}

                    {activeBatchPicked.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadSelected(activeBatchPicked)}
                          className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>ดาวน์โหลดที่เลือก ({activeBatchPicked.length})</span>
                        </button>

                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() =>
                            handleBulkDelete(
                              activeBatchPicked,
                              `ลบภาพที่เลือกไว้จำนวน ${activeBatchPicked.length} รูป ออกจากเครื่องอย่างถาวรหรือไม่?`
                            )
                          }
                          className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 border border-rose-500/40 text-[11px] font-semibold transition disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>ลบที่เลือก ({activeBatchPicked.length})</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Side-by-Side Comparison Grid */}
              <div
                className={`grid gap-3 ${
                  batchColumns === 4 && activeBatch.slots.length >= 3
                    ? activeBatch.slots.length === 3
                      ? 'grid-cols-1 sm:grid-cols-3'
                      : 'grid-cols-2 lg:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {activeBatch.slots.map((slot) => {
                  const media = slot.media;
                  const isPicked = media ? selectedIds.has(media.id) : false;

                  if (!media) {
                    const isFailed = slot.status === 'failed';
                    const isRunning = slot.status === 'rendering' || slot.status === 'uploading';
                    return (
                      <div
                        key={slot.key}
                        className={`rounded-2xl border p-4 min-h-[240px] flex flex-col items-center justify-center text-center space-y-2 ${
                          isFailed
                            ? 'bg-rose-950/20 border-rose-500/40 text-rose-300'
                            : isRunning
                            ? 'bg-indigo-950/25 border-indigo-500/40 text-indigo-200'
                            : 'bg-studio-900/70 border-studio-800 border-dashed text-gray-400'
                        }`}
                      >
                        <span className="px-2 py-0.5 rounded-full bg-black/50 text-[11px] font-mono text-gray-200">
                          ภาพ #{slot.variationIndex} / {slot.variationTotal}
                        </span>
                        {isFailed ? (
                          <>
                            <AlertCircle className="w-6 h-6 text-rose-400" />
                            <div className="text-xs font-semibold">สร้างไม่สำเร็จ</div>
                            {slot.error && (
                              <p className="text-[10px] text-rose-200/80 line-clamp-2 max-w-[220px]">
                                {slot.error}
                              </p>
                            )}
                          </>
                        ) : isRunning ? (
                          <>
                            <Loader2 className="w-7 h-7 animate-spin text-indigo-400" />
                            <div className="text-xs font-bold">
                              {slot.status === 'uploading'
                                ? 'กำลังอัปโหลดรูปต้นแบบ...'
                                : `กำลังสร้างภาพที่ ${slot.variationIndex}...`}
                            </div>
                          </>
                        ) : (
                          <>
                            <ImageIcon className="w-6 h-6 text-gray-500" />
                            <div className="text-xs">รอคิวภาพที่ {slot.variationIndex}...</div>
                          </>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={slot.key}
                      className={`group rounded-2xl overflow-hidden border bg-studio-900 transition flex flex-col ${
                        isPicked
                          ? 'border-emerald-400 ring-2 ring-emerald-400/50 shadow-lg shadow-emerald-950/40'
                          : 'border-studio-800 hover:border-amber-400/60'
                      }`}
                    >
                      {/* Image Stage */}
                      <div
                        className="relative bg-black/80 h-64 sm:h-72 flex items-center justify-center overflow-hidden cursor-zoom-in"
                        onClick={() => {
                          setActiveId(media.id);
                          setIsLightboxOpen(true);
                        }}
                      >
                        <img
                          src={media.url}
                          alt={media.prompt}
                          className="max-h-full max-w-full object-contain transition duration-300 group-hover:scale-[1.02]"
                        />

                        {/* Top-left Variation Index & Seed */}
                        <div
                          className="absolute top-2 left-2 flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="px-2 py-0.5 rounded-full bg-black/80 border border-white/15 text-[11px] font-mono font-bold text-white">
                            #{slot.variationIndex}
                          </span>
                          {slot.seed !== undefined && (
                            <button
                              type="button"
                              onClick={() => handleCopy(String(slot.seed), `seed:${media.id}`)}
                              title="คลิกเพื่อคัดลอก Seed ของภาพนี้"
                              className="px-2 py-0.5 rounded-full bg-black/75 hover:bg-indigo-600/80 border border-white/10 text-[10px] font-mono text-gray-300 hover:text-white transition"
                            >
                              {copiedId === `seed:${media.id}` ? '✓ คัดลอก Seed แล้ว' : `Seed ${String(slot.seed).slice(-6)}`}
                            </button>
                          )}
                        </div>

                        {/* Top-right Big Pick Toggle */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectId(media.id);
                          }}
                          className={`absolute top-2 right-2 flex items-center space-x-1 px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-lg transition ${
                            isPicked
                              ? 'bg-emerald-500 text-black border-emerald-300'
                              : 'bg-black/75 hover:bg-emerald-500/80 text-white border-white/25'
                          }`}
                        >
                          {isPicked ? (
                            <>
                              <CheckSquare className="w-3.5 h-3.5" />
                              <span>เลือกไว้แล้ว</span>
                            </>
                          ) : (
                            <>
                              <Square className="w-3.5 h-3.5" />
                              <span>เลือกรูปนี้</span>
                            </>
                          )}
                        </button>
                      </div>

                      {/* Card Bottom Quick Controls */}
                      <div className="p-2.5 bg-studio-950/90 border-t border-studio-800 flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSelectId(media.id)}
                          className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1 transition border ${
                            isPicked
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                              : 'bg-studio-900 hover:bg-studio-800 border-studio-700 text-gray-200'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${isPicked ? 'fill-emerald-400 text-emerald-400' : ''}`} />
                          <span>{isPicked ? 'เลือกเก็บแล้ว' : 'เลือกรูปนี้'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveId(media.id);
                            setIsLightboxOpen(true);
                          }}
                          title="ซูมดูเต็มจอ"
                          className="p-1.5 rounded-lg bg-studio-900 hover:bg-indigo-600 text-gray-300 hover:text-white border border-studio-800 transition"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>

                        {onSendImageToVideo && (
                          <button
                            type="button"
                            onClick={() =>
                              onSendImageToVideo(
                                media.url,
                                media.filename || 'studio_image.png',
                                media.rawPrompt || media.prompt
                              )
                            }
                            title="นำรูปนี้ไปทำวิดีโอต่อ (I2V)"
                            className="p-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white transition"
                          >
                            <Wand2 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <a
                          href={media.url}
                          download={media.downloadName}
                          target="_blank"
                          rel="noreferrer"
                          title="ดาวน์โหลดภาพนี้"
                          className="p-1.5 rounded-lg bg-studio-900 hover:bg-indigo-600 text-gray-300 hover:text-white border border-studio-800 transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>

                        <button
                          type="button"
                          onClick={() => handleDeleteSingle(media)}
                          title="ลบภาพนี้ทิ้ง"
                          className="p-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-800 pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-bold text-white">คลังผลงานสตูดิโอ (Studio Gallery)</h3>
          </div>

          {/* Filter Pills */}
          <div className="flex bg-studio-950 p-1 rounded-xl border border-studio-800 text-xs">
            <button
              type="button"
              onClick={() => setMediaFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                mediaFilter === 'all' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              ทั้งหมด ({allMedia.length})
            </button>
            <button
              type="button"
              onClick={() => setMediaFilter('image')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                mediaFilter === 'image' ? 'bg-amber-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              🖼️ รูปภาพ ({imageCount})
            </button>
            <button
              type="button"
              onClick={() => setMediaFilter('video')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                mediaFilter === 'video' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              🎬 วิดีโอ ({videoCount})
            </button>
          </div>

          {/* View Mode Switcher: Slide vs Grid */}
          <div className="flex bg-studio-950 p-1 rounded-xl border border-studio-800 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('slide')}
              className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg font-medium transition ${
                viewMode === 'slide' ? 'bg-studio-800 text-white shadow' : 'text-gray-400 hover:text-white'
              }`}
              title="โหมดสไลด์พร้อมดูรายละเอียด"
            >
              <Columns className="w-3.5 h-3.5" />
              <span>สไลด์</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg font-medium transition ${
                viewMode === 'grid' ? 'bg-studio-800 text-white shadow' : 'text-gray-400 hover:text-white'
              }`}
              title="โหมดตารางดูรวมหลายภาพ"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>ตาราง</span>
            </button>
          </div>

          {/* Multi-Select Culling Mode Toggle */}
          {filteredMedia.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const next = !isSelectMode;
                setIsSelectMode(next);
                if (next && viewMode !== 'grid') {
                  setViewMode('grid');
                }
              }}
              className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                isSelectMode
                  ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                  : 'bg-studio-950 border-studio-800 text-gray-300 hover:text-white hover:border-studio-600'
              }`}
              title="เปิดโหมดติ๊กเลือกหลายรูปเพื่อคัดเก็บหรือลบทิ้งทีเดียว"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{isSelectMode ? `กำลังคัดรูป (${selectedInFiltered.length})` : 'คัดรูปหลายใบ'}</span>
            </button>
          )}
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {onEnqueueUpscale4K && (
            <button
              type="button"
              onClick={() =>
                setUpscaleModalState({
                  open: true,
                  filename: !activeMedia?.isImage ? activeMedia?.filename : availableVideos[0]?.filename,
                })
              }
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white text-xs font-semibold shadow-md transition"
              title="อัปสเกลคลิปที่คัดผ่านแล้วหรืออัปโหลดคลิปขึ้น 4K Studio บน Colab A100/L4"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>✨ อัปสเกล 4K Studio</span>
            </button>
          )}

          {availableVideos.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setMergePreselect1(
                  (!activeMedia?.isImage ? activeMedia?.filename : undefined) ||
                    availableVideos[0]?.filename
                );
                setMergePreselect2(availableVideos[1]?.filename);
                setIsMergeModalOpen(true);
              }}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-500 hover:to-pink-500 text-white text-xs font-semibold shadow-md transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>🎬 รวมคลิปวิดีโอ (10s – 2 นาที)</span>
            </button>
          )}

          {/* Clear All History Button */}
          <button
            type="button"
            onClick={handleClearAllHistory}
            disabled={isDeleting || allMedia.length === 0}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/30 text-rose-300 hover:text-rose-100 border border-rose-500/30 text-xs font-semibold transition disabled:opacity-40"
            title="ลบประวัติและไฟล์ทั้งหมด เหมาะสำหรับเคลียร์ผลงานแนว NSFW หรือล้างพื้นที่"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            <span>{isDeleting ? 'กำลังล้าง...' : 'ล้างประวัติ/ไฟล์ทั้งหมด'}</span>
          </button>

          <span className="text-xs text-emerald-400 hidden sm:flex items-center space-x-1">
            <HardDrive className="w-3.5 h-3.5" />
            <span>บันทึกอัตโนมัติลงเครื่องแล้ว</span>
          </span>
        </div>
      </div>

      {/* Multi-Select Bulk Action Bar for Main Gallery */}
      {isSelectMode && filteredMedia.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-950/25 border border-emerald-500/35 rounded-xl px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-emerald-200">
              ☑️ โหมดคัดรูป: เลือกแล้ว <strong>{selectedInFiltered.length}</strong> / {filteredMedia.length} รายการ
            </span>
            <button
              type="button"
              onClick={() => {
                if (selectedInFiltered.length === filteredMedia.length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filteredMedia.map((m) => m.id)));
                }
              }}
              className="px-2 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-[11px] text-gray-200 transition"
            >
              {selectedInFiltered.length === filteredMedia.length ? 'ล้างที่เลือกทั้งหมด' : 'เลือกทั้งหมด'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedInFiltered.length > 0 && unselectedInFiltered.length > 0 && (
              <button
                type="button"
                disabled={isDeleting}
                onClick={() =>
                  handleBulkDelete(
                    unselectedInFiltered,
                    `✅ ยืนยันเก็บรายการที่เลือกไว้ ${selectedInFiltered.length} รายการ และลบรายการที่ไม่ได้เลือกทิ้งถาวร ${unselectedInFiltered.length} รายการ หรือไม่?`
                  )
                }
                className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition disabled:opacity-40"
              >
                <Check className="w-3.5 h-3.5" />
                <span>เก็บเฉพาะที่เลือก (ลบอีก {unselectedInFiltered.length})</span>
              </button>
            )}
            {selectedInFiltered.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => handleDownloadSelected(selectedInFiltered)}
                  className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ดาวน์โหลด ({selectedInFiltered.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() =>
                    handleBulkDelete(
                      selectedInFiltered,
                      `ลบรายการที่เลือกไว้จำนวน ${selectedInFiltered.length} รายการอย่างถาวรหรือไม่?`
                    )
                  }
                  className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 border border-rose-500/40 text-[11px] font-semibold transition disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>ลบที่เลือก ({selectedInFiltered.length})</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setIsSelectMode(false)}
              className="px-2.5 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 text-gray-300 border border-studio-700 text-[11px] transition"
            >
              เสร็จสิ้น
            </button>
          </div>
        </div>
      )}

      {/* Empty Filter State */}
      {filteredMedia.length === 0 ? (
        <div className="py-10 text-center text-xs text-gray-400 border border-dashed border-studio-800 rounded-2xl">
          ไม่มีผลงานในหมวดหมู่นี้ ลองเลือกตัวกรอง &quot;ทั้งหมด&quot; ด้านบนครับ
        </div>
      ) : viewMode === 'slide' && activeMedia ? (
        <>
          {/* SLIDE / THEATER VIEW */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Main Interactive Viewer Stage */}
            <div
              className="lg:col-span-2 bg-black/80 rounded-2xl overflow-hidden border border-studio-800 flex items-center justify-center relative min-h-[420px] max-h-[600px] group select-none"
              onTouchStart={(e) => {
                if (stageZoom > 1) return;
                touchStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                };
              }}
              onTouchEnd={(e) => {
                if (stageZoom > 1 || !touchStartRef.current) return;
                const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
                touchStartRef.current = null;
                if (Math.abs(dx) > 50) {
                  if (dx > 0) handlePrev();
                  else handleNext();
                }
              }}
            >
              {/* Top-left Counter Badge */}
              <div className="absolute top-3 left-3 z-20 flex items-center space-x-2 pointer-events-none">
                <span className="px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-mono text-white shadow">
                  {activeIndex + 1} / {filteredMedia.length}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold backdrop-blur-md border shadow ${
                    activeMedia.isNsfwImage
                      ? 'bg-rose-950/80 text-rose-200 border-rose-500/40'
                      : activeMedia.isImage
                      ? 'bg-amber-950/80 text-amber-200 border-amber-500/40'
                      : 'bg-indigo-950/80 text-indigo-200 border-indigo-500/40'
                  }`}
                >
                  {activeMedia.badgeText}
                </span>
              </div>

              {/* Top-right Zoom & Fullscreen Floating Toolbar */}
              <div
                className="absolute top-3 right-3 z-20 flex items-center space-x-1 bg-black/75 backdrop-blur-md border border-white/15 rounded-xl p-1 shadow-lg"
                onClick={(e) => e.stopPropagation()}
              >
                {activeMedia.isImage && (
                  <>
                    <button
                      type="button"
                      onClick={handleStageZoomOut}
                      disabled={stageZoom <= 1}
                      title="ซูมออก"
                      className="p-1.5 rounded-lg text-gray-200 hover:bg-white/10 disabled:opacity-35 transition"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 text-[11px] font-mono text-gray-200 min-w-[42px] text-center">
                      {Math.round(stageZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={handleStageZoomIn}
                      disabled={stageZoom >= 4}
                      title="ซูมเข้า"
                      className="p-1.5 rounded-lg text-gray-200 hover:bg-white/10 disabled:opacity-35 transition"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    {stageZoom > 1 && (
                      <button
                        type="button"
                        onClick={handleStageReset}
                        title="รีเซ็ตขนาดเดิม"
                        className="p-1.5 rounded-lg text-amber-300 hover:bg-white/10 transition"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <div className="w-px h-4 bg-white/15 mx-0.5" />
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsLightboxOpen(true);
                  }}
                  title="เปิดเต็มจอ (Fullscreen Lightbox)"
                  className="flex items-center space-x-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-white bg-indigo-600/80 hover:bg-indigo-500 transition"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">เต็มจอ</span>
                </button>
              </div>

              {/* Left / Right Slide Arrows */}
              {filteredMedia.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrev();
                    }}
                    title="รายการก่อนหน้า (←)"
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/65 hover:bg-indigo-600 text-white border border-white/15 shadow-xl transition opacity-85 group-hover:opacity-100"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNext();
                    }}
                    title="รายการถัดไป (→)"
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/65 hover:bg-indigo-600 text-white border border-white/15 shadow-xl transition opacity-85 group-hover:opacity-100"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}

              {/* Active Media Canvas */}
              {activeMedia.isImage ? (
                <div
                  className={`w-full h-[460px] sm:h-[520px] flex items-center justify-center overflow-hidden ${
                    stageZoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                  }`}
                  onPointerDown={handleStagePointerDown}
                  onPointerMove={handleStagePointerMove}
                  onPointerUp={handleStagePointerUp}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (stageZoom > 1) {
                      setStageZoom(1);
                      setStagePan({ x: 0, y: 0 });
                    } else {
                      setStageZoom(2.5);
                    }
                  }}
                  onClick={() => {
                    if (stageDragRef.current.moved) {
                      stageDragRef.current.moved = false;
                      return;
                    }
                    if (stageZoom === 1) {
                      setIsLightboxOpen(true);
                    }
                  }}
                >
                  <img
                    key={activeMedia.url}
                    src={activeMedia.url}
                    alt={activeMedia.prompt || activeMedia.filename || 'Generated Image'}
                    draggable={false}
                    style={{
                      transform: `translate3d(${stagePan.x}px, ${stagePan.y}px, 0) scale(${stageZoom})`,
                      transition: stageDragRef.current.dragging ? 'none' : 'transform 160ms ease-out',
                    }}
                    className="max-h-full max-w-full object-contain select-none"
                  />
                </div>
              ) : (
                <video
                  key={activeMedia.url}
                  src={activeMedia.url}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="max-h-[520px] w-full object-contain"
                />
              )}

              {/* Bottom Hint for Images */}
              {activeMedia.isImage && (
                <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 pointer-events-none opacity-0 group-hover:opacity-100 transition">
                  <span className="px-3 py-1 rounded-full bg-black/70 border border-white/10 text-[10px] text-gray-300 backdrop-blur-sm whitespace-nowrap">
                    คลิกเพื่อดูเต็มจอ • ดับเบิลคลิกเพื่อซูม 2.5x {stageZoom > 1 ? '• ลากเพื่อเลื่อนภาพ' : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Right Info & Actions Panel */}
            <div className="flex flex-col justify-between space-y-4 bg-studio-950/60 p-4 rounded-2xl border border-studio-800">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-lg text-xs font-bold ${
                      activeMedia.isNsfwImage
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        : activeMedia.isImage
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                    }`}
                  >
                    {activeMedia.badgeText}
                  </span>
                  <span className="text-xs text-gray-400">{activeMedia.metaText}</span>
                </div>

                {activeMedia.filename && (
                  <div>
                    <span className="text-[11px] font-semibold text-gray-400 block mb-1">ชื่อไฟล์</span>
                    <p className="text-[11px] text-gray-300 bg-studio-900 px-2.5 py-1.5 rounded-lg border border-studio-800 font-mono break-all">
                      {activeMedia.filename}
                    </p>
                  </div>
                )}

                {activeMedia.seed !== undefined && (
                  <div className="flex items-center justify-between bg-studio-900 px-2.5 py-1.5 rounded-lg border border-studio-800 text-[11px]">
                    <span className="text-gray-400">
                      Seed:{' '}
                      <strong className="font-mono text-indigo-300">{activeMedia.seed}</strong>
                      {activeMedia.variationIndex &&
                        activeMedia.variationTotal &&
                        activeMedia.variationTotal > 1 && (
                          <span className="ml-1.5 text-amber-300">
                            (ภาพ {activeMedia.variationIndex}/{activeMedia.variationTotal})
                          </span>
                        )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(String(activeMedia.seed), `slide-seed:${activeMedia.id}`)
                      }
                      className="text-indigo-400 hover:text-indigo-300 font-semibold"
                    >
                      {copiedId === `slide-seed:${activeMedia.id}` ? '✓ คัดลอกแล้ว' : 'คัดลอก'}
                    </button>
                  </div>
                )}

                <div>
                  <span className="text-xs font-semibold text-gray-400 block mb-1">คำสั่ง Prompt</span>
                  <p className="text-xs text-gray-200 bg-studio-900 p-3 rounded-xl border border-studio-800 leading-relaxed max-h-40 overflow-y-auto">
                    {activeMedia.prompt}
                  </p>
                </div>

                {!activeMedia.isImage && activeMedia.audioPrompt && (
                  <div>
                    <span className="text-xs font-semibold text-indigo-400 mb-1 flex items-center space-x-1">
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>เสียงสเตอริโอ (Audio Prompt)</span>
                    </span>
                    <p className="text-xs text-indigo-200 bg-indigo-950/40 p-2.5 rounded-xl border border-indigo-900/50">
                      {activeMedia.audioPrompt}
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-3 border-t border-studio-800">
                {/* Fullscreen Zoom Button */}
                <button
                  type="button"
                  onClick={() => setIsLightboxOpen(true)}
                  className="w-full flex items-center justify-center space-x-1.5 py-2 px-3 rounded-xl bg-studio-800 hover:bg-studio-700 text-white text-xs font-semibold border border-studio-700 transition"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    {activeMedia.isImage
                      ? '🔍 ดูเต็มจอ & ซูมรายละเอียด (สูงสุด 500%)'
                      : '🎬 ดูคลิปเต็มจอ (Fullscreen Player)'}
                  </span>
                </button>

                {/* 1-Click Send Image to Video I2V */}
                {activeMedia.isImage && onSendImageToVideo && (
                  <button
                    type="button"
                    onClick={() =>
                      onSendImageToVideo(
                        activeMedia.url,
                        activeMedia.filename || 'studio_image.png',
                        activeMedia.rawPrompt || activeMedia.prompt
                      )
                    }
                    className={`w-full flex items-center justify-center space-x-1.5 py-2.5 px-3 rounded-xl text-white text-xs font-bold transition shadow-md ${
                      activeMedia.isNsfwImage
                        ? 'bg-gradient-to-r from-rose-600 to-purple-600 hover:from-rose-500 hover:to-purple-500'
                        : 'bg-gradient-to-r from-amber-500 to-indigo-600 hover:from-amber-400 hover:to-indigo-500'
                    }`}
                  >
                    <Wand2 className="w-4 h-4" />
                    <span>
                      {activeMedia.isNsfwImage
                        ? '💃 นำภาพไปสร้างวิดีโอ NSFW Motion Mimic'
                        : '🎬 นำภาพ 4K นี้ไปสร้างวิดีโอต่อ (I2V)'}
                    </span>
                  </button>
                )}

                {/* 1-Click Send Video to 4K Studio Upscale */}
                {!activeMedia.isImage && activeMedia.filename && onEnqueueUpscale4K && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsLightboxOpen(false);
                      setUpscaleModalState({
                        open: true,
                        filename: activeMedia.filename,
                      });
                    }}
                    className="w-full flex items-center justify-center space-x-1.5 py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-white text-xs font-bold transition shadow-md"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>✨ อัปสเกลคลิปนี้เป็น 4K Studio</span>
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <a
                    href={activeMedia.url}
                    download={activeMedia.downloadName}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center space-x-1.5 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition shadow"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{activeMedia.isImage ? 'ดาวน์โหลดรูป' : 'ดาวน์โหลดวิดีโอ'}</span>
                  </a>

                  {activeMedia.rawPrompt && (
                    <button
                      type="button"
                      onClick={() => handleCopy(activeMedia.rawPrompt, activeMedia.id)}
                      className="py-2 px-3 rounded-xl bg-studio-900 hover:bg-studio-800 text-gray-300 border border-studio-800 text-xs flex items-center space-x-1 transition"
                    >
                      {copiedId === activeMedia.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">คัดลอกแล้ว</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>คัดลอก</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDeleteSingle(activeMedia)}
                    className="p-2 rounded-xl bg-rose-600/15 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs transition"
                    title="ลบไฟล์นี้ทิ้งถาวร"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Visual Thumbnail Filmstrip */}
          <div className="pt-3 border-t border-studio-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-gray-400 font-semibold">
                🎞️ แถบภาพสไลด์ทั้งหมด ({filteredMedia.length} รายการ) — คลิกเพื่อสลับ หรือกดปุ่มลูกศร ← / →
              </span>
              {filteredMedia.length > 1 && (
                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    onClick={handlePrev}
                    className="px-2 py-1 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-800 text-xs text-gray-300 flex items-center space-x-1 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>ก่อนหน้า</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleNext}
                    className="px-2 py-1 rounded-lg bg-studio-950 hover:bg-studio-800 border border-studio-800 text-xs text-gray-300 flex items-center space-x-1 transition"
                  >
                    <span>ถัดไป</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 overflow-x-auto pb-2">
              {filteredMedia.map((item, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveId(item.id)}
                    className={`relative w-24 h-28 rounded-xl overflow-hidden shrink-0 border transition group bg-studio-950 ${
                      isSelected
                        ? item.isNsfwImage
                          ? 'border-rose-400 ring-2 ring-rose-500/60 shadow-lg'
                          : 'border-indigo-400 ring-2 ring-indigo-500/60 shadow-lg'
                        : 'border-studio-800 opacity-75 hover:opacity-100 hover:border-studio-600'
                    }`}
                  >
                    {item.isImage ? (
                      <img
                        src={item.url}
                        alt={item.prompt}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <>
                        <video
                          src={item.url}
                          muted
                          preload="metadata"
                          playsInline
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                          <div className="p-1.5 rounded-full bg-black/70 border border-white/25 text-white">
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </div>
                        </div>
                      </>
                    )}

                    {/* Index & type badge */}
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                      #{idx + 1}
                    </span>
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px]">
                      {item.isNsfwImage ? '🔞' : item.isImage ? '🖼️' : '🎬'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        /* GRID VIEW */
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {filteredMedia.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const isPicked = selectedIds.has(item.id);
            return (
              <div
                key={item.id}
                onClick={() => {
                  if (isSelectMode) {
                    toggleSelectId(item.id);
                  } else {
                    setActiveId(item.id);
                    setIsLightboxOpen(true);
                  }
                }}
                className={`group relative rounded-2xl overflow-hidden border bg-studio-950 cursor-pointer transition shadow-sm hover:shadow-xl ${
                  isPicked
                    ? 'border-emerald-400 ring-2 ring-emerald-400/60'
                    : isSelected
                    ? 'border-indigo-500 ring-2 ring-indigo-500/40'
                    : 'border-studio-800 hover:border-indigo-500/60'
                }`}
              >
                <div className="aspect-[4/5] w-full bg-black relative overflow-hidden">
                  {item.isImage ? (
                    <img
                      src={item.url}
                      alt={item.prompt}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  ) : (
                    <>
                      <video
                        src={item.url}
                        muted
                        preload="metadata"
                        playsInline
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                        <div className="p-3 rounded-full bg-black/70 border border-white/25 text-white group-hover:scale-110 transition">
                          <Play className="w-5 h-5 fill-current" />
                        </div>
                      </div>
                    </>
                  )}

                  {/* Top Badges + Selection Checkbox */}
                  <div className="absolute top-2 left-2 right-2 flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectId(item.id);
                        }}
                        title={isPicked ? 'ยกเลิกการเลือก' : 'เลือกรูปนี้'}
                        className={`p-1 rounded-lg border backdrop-blur-sm transition ${
                          isPicked
                            ? 'bg-emerald-500 text-black border-emerald-300'
                            : isSelectMode
                            ? 'bg-black/80 text-white border-white/40 hover:border-emerald-400'
                            : 'bg-black/60 text-gray-200 border-white/20 opacity-0 group-hover:opacity-100 hover:bg-emerald-500/80 hover:text-black'
                        }`}
                      >
                        {isPicked ? (
                          <CheckSquare className="w-3.5 h-3.5" />
                        ) : (
                          <Square className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <span className="px-2 py-0.5 rounded-full bg-black/75 text-[10px] font-mono text-white border border-white/10 pointer-events-none">
                        #{idx + 1}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border pointer-events-none ${
                        item.isNsfwImage
                          ? 'bg-rose-950/85 text-rose-200 border-rose-500/40'
                          : item.isImage
                          ? 'bg-amber-950/85 text-amber-200 border-amber-500/40'
                          : 'bg-indigo-950/85 text-indigo-200 border-indigo-500/40'
                      }`}
                    >
                      {item.badgeText}
                    </span>
                  </div>

                  {/* Hover Action Overlay */}
                  <div
                    className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/95 via-black/70 to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition flex items-center justify-between gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(item.id);
                        setIsLightboxOpen(true);
                      }}
                      className="flex-1 py-1.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center justify-center space-x-1 transition"
                    >
                      <ZoomIn className="w-3 h-3" />
                      <span>ซูมดู</span>
                    </button>

                    {item.isImage && onSendImageToVideo && (
                      <button
                        type="button"
                        onClick={() =>
                          onSendImageToVideo(
                            item.url,
                            item.filename || 'studio_image.png',
                            item.rawPrompt || item.prompt
                          )
                        }
                        title="ส่งไปสร้างวิดีโอต่อ"
                        className="p-1.5 rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white transition"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {!item.isImage && item.filename && onEnqueueUpscale4K && (
                      <button
                        type="button"
                        onClick={() =>
                          setUpscaleModalState({
                            open: true,
                            filename: item.filename,
                          })
                        }
                        title="อัปสเกลคลิปนี้เป็น 4K Studio"
                        className="p-1.5 rounded-lg bg-amber-500/85 hover:bg-amber-400 text-white transition"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <a
                      href={item.url}
                      download={item.downloadName}
                      target="_blank"
                      rel="noreferrer"
                      title="ดาวน์โหลด"
                      className="p-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-gray-200 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>

                    <button
                      type="button"
                      onClick={() => handleDeleteSingle(item)}
                      title="ลบไฟล์"
                      className="p-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-600 text-rose-300 hover:text-white transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Card Footer Caption */}
                <div className="p-2.5 space-y-0.5">
                  <p className="text-[11px] font-medium text-gray-200 truncate">
                    {item.prompt}
                  </p>
                  <p className="text-[10px] text-gray-500 font-mono truncate">{item.metaText}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* FULLSCREEN INTERACTIVE LIGHTBOX MODAL */}
      {isLightboxOpen && activeMedia && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-md flex flex-col select-none"
          onClick={() => setIsLightboxOpen(false)}
        >
          {/* Top Lightbox Toolbar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-studio-950/90 border-b border-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center space-x-2.5 min-w-0">
              <span className="px-2.5 py-1 rounded-full bg-white/10 text-xs font-mono text-white shrink-0">
                {activeIndex + 1} / {filteredMedia.length}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-lg text-xs font-semibold shrink-0 ${
                  activeMedia.isNsfwImage
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    : activeMedia.isImage
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                }`}
              >
                {activeMedia.badgeText}
              </span>
              <span className="text-xs text-gray-400 font-mono truncate hidden sm:inline">
                {activeMedia.filename || activeMedia.metaText}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeMedia.isImage && (
                <button
                  type="button"
                  onClick={() => toggleSelectId(activeMedia.id)}
                  title="เลือกรูปนี้เก็บไว้ (กด Space หรือ P)"
                  className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    selectedIds.has(activeMedia.id)
                      ? 'bg-emerald-500 text-black border-emerald-300 shadow'
                      : 'bg-studio-900 hover:bg-emerald-600/30 text-gray-200 border-white/20'
                  }`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      selectedIds.has(activeMedia.id) ? 'fill-black text-black' : ''
                    }`}
                  />
                  <span>{selectedIds.has(activeMedia.id) ? 'เลือกไว้แล้ว' : 'เลือกรูปนี้'}</span>
                </button>
              )}

              {activeMedia.isImage && (
                <div className="flex items-center space-x-1 bg-studio-900 border border-white/15 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxZoom((z) => {
                        const next = Math.max(1, Number((z - 0.5).toFixed(2)));
                        if (next === 1) setLightboxPan({ x: 0, y: 0 });
                        return next;
                      })
                    }
                    disabled={lightboxZoom <= 1}
                    title="ซูมออก (-)"
                    className="p-1.5 rounded-lg text-gray-200 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="px-2 text-xs font-mono text-white min-w-[48px] text-center">
                    {Math.round(lightboxZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxZoom((z) => Math.min(5, Number((z + 0.5).toFixed(2))))
                    }
                    disabled={lightboxZoom >= 5}
                    title="ซูมเข้า (+)"
                    className="p-1.5 rounded-lg text-gray-200 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (lightboxZoom === 2) {
                        setLightboxZoom(1);
                        setLightboxPan({ x: 0, y: 0 });
                      } else {
                        setLightboxZoom(2);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold text-gray-200 hover:bg-white/10"
                  >
                    2x
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxZoom(1);
                      setLightboxPan({ x: 0, y: 0 });
                    }}
                    title="พอดีจอ (0)"
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold text-amber-300 hover:bg-white/10"
                  >
                    Fit
                  </button>
                </div>
              )}

              {activeMedia.isImage && onSendImageToVideo && (
                <button
                  type="button"
                  onClick={() => {
                    setIsLightboxOpen(false);
                    onSendImageToVideo(
                      activeMedia.url,
                      activeMedia.filename || 'studio_image.png',
                      activeMedia.rawPrompt || activeMedia.prompt
                    );
                  }}
                  className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-indigo-600 hover:from-rose-500 hover:to-indigo-500 text-white text-xs font-bold transition"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">ทำวิดีโอต่อ (I2V)</span>
                </button>
              )}

              <a
                href={activeMedia.url}
                download={activeMedia.downloadName}
                target="_blank"
                rel="noreferrer"
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ดาวน์โหลด</span>
              </a>

              <button
                type="button"
                onClick={() => setIsLightboxOpen(false)}
                title="ปิด (Esc)"
                className="p-2 rounded-xl bg-studio-900 hover:bg-rose-600 text-gray-300 hover:text-white border border-white/15 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Main Lightbox Stage */}
          <div
            className="flex-1 relative flex items-center justify-center overflow-hidden p-4"
            onWheel={handleLightboxWheel}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              if (lightboxZoom > 1) return;
              touchStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
              };
            }}
            onTouchEnd={(e) => {
              if (lightboxZoom > 1 || !touchStartRef.current) return;
              const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
              touchStartRef.current = null;
              if (Math.abs(dx) > 50) {
                if (dx > 0) handlePrev();
                else handleNext();
              }
            }}
          >
            {filteredMedia.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={handlePrev}
                  title="ก่อนหน้า (←)"
                  className="absolute left-4 top-1/2 -translate-y-1/2 z-30 p-3 rounded-full bg-black/70 hover:bg-indigo-600 text-white border border-white/20 shadow-2xl transition"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  title="ถัดไป (→)"
                  className="absolute right-4 top-1/2 -translate-y-1/2 z-30 p-3 rounded-full bg-black/70 hover:bg-indigo-600 text-white border border-white/20 shadow-2xl transition"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}

            {activeMedia.isImage ? (
              <div
                className={`w-full h-full flex items-center justify-center overflow-hidden ${
                  lightboxZoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                }`}
                onPointerDown={handleLightboxPointerDown}
                onPointerMove={handleLightboxPointerMove}
                onPointerUp={handleLightboxPointerUp}
                onDoubleClick={() => {
                  if (lightboxZoom > 1) {
                    setLightboxZoom(1);
                    setLightboxPan({ x: 0, y: 0 });
                  } else {
                    setLightboxZoom(2.5);
                  }
                }}
              >
                <img
                  key={activeMedia.url}
                  src={activeMedia.url}
                  alt={activeMedia.prompt}
                  draggable={false}
                  style={{
                    transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
                    transition: isLightboxDragging ? 'none' : 'transform 140ms ease-out',
                  }}
                  className="max-h-[75vh] max-w-[92vw] object-contain select-none rounded-lg shadow-2xl"
                />
              </div>
            ) : (
              <video
                key={activeMedia.url}
                src={activeMedia.url}
                controls
                autoPlay
                loop
                playsInline
                className="max-h-[75vh] max-w-[90vw] rounded-xl shadow-2xl"
              />
            )}
          </div>

          {/* Bottom Caption + Lightbox Thumbnail Strip */}
          <div
            className="px-4 py-2.5 bg-studio-950/90 border-t border-white/10 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p className="text-gray-300 truncate max-w-3xl">{activeMedia.prompt}</p>
              <span className="text-[11px] text-gray-500 font-mono">
                ← → เลื่อน • Space/P เลือกรูป • Scroll / ดับเบิลคลิก ซูม • Esc ปิด
              </span>
            </div>

            {filteredMedia.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {filteredMedia.map((item, idx) => {
                  const isSelected = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveId(item.id)}
                      className={`relative w-14 h-14 rounded-lg overflow-hidden shrink-0 border transition ${
                        isSelected
                          ? 'border-indigo-400 ring-2 ring-indigo-500/70'
                          : 'border-white/15 opacity-55 hover:opacity-100'
                      }`}
                    >
                      {item.isImage ? (
                        <img
                          src={item.url}
                          alt={item.prompt}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <>
                          <video
                            src={item.url}
                            muted
                            preload="metadata"
                            playsInline
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                            <Play className="w-3 h-3 text-white fill-current" />
                          </div>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <MergeModal
        isOpen={isMergeModalOpen}
        onClose={() => setIsMergeModalOpen(false)}
        availableVideos={availableVideos}
        sidecarUrl={sidecarUrl}
        initialVideo1={mergePreselect1}
        initialVideo2={mergePreselect2}
        onMergedSuccess={() => {
          fetch('/api/gdrive-videos')
            .then((res) => res.json())
            .then((data) => {
              if (data.videos) {
                setLocalFiles(data.videos);
                if (data.videos.length > 0) {
                  setActiveId(`local:${data.videos[0].filename}`);
                }
              }
            })
            .catch(() => {});
        }}
      />

      {onEnqueueUpscale4K && (
        <Upscale4KModal
          isOpen={upscaleModalState.open}
          onClose={() => setUpscaleModalState({ open: false })}
          availableVideos={availableVideos}
          comfyUrl={comfyUrl}
          isConnected={isConnected}
          initialVideoFilename={upscaleModalState.filename}
          onEnqueueUpscale={onEnqueueUpscale4K}
        />
      )}
    </div>
  );
};
