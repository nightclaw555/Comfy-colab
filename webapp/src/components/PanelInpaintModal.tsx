'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  X,
  Paintbrush,
  Eraser,
  Hand,
  Undo2,
  Redo2,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Sparkles,
  Loader2,
  Save,
  Wand2,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import { NovelShot } from '../types';

type EditMode = 'replace' | 'remove' | 'add';
type CanvasTool = 'brush' | 'eraser' | 'pan';
type CompareView = 'after' | 'before' | 'split';

interface InpaintModelOption {
  name: string;
  display_name: string;
  category: string;
  type: string;
  default_steps: number;
  default_cfg: number;
}

interface PanelInpaintModalProps {
  open: boolean;
  projectSlug: string;
  shot: NovelShot;
  imageUrl: string;
  llmUrl: string;
  llmModel: string;
  llmApiKey: string;
  onClose: () => void;
  onCommitted: (updatedShot: NovelShot) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void;
}

const QUICK_FIX_CHIPS: Array<{
  label: string;
  note: string;
  editMode: EditMode;
  denoise: number;
}> = [
  {
    label: '🖐️ แก้มือ/นิ้วเกิน',
    note: 'แก้บริเวณมือและนิ้วที่ไฮไลท์ให้เป็นมือธรรมชาติที่มี 5 นิ้วพอดี สัดส่วนสมจริง สีผิวและแสงต่อเนื่องกับแขน',
    editMode: 'replace',
    denoise: 0.72,
  },
  {
    label: '🦶 แก้เท้า/ขาเกิน',
    note: 'แก้บริเวณเท้าหรือขาที่ไฮไลท์ให้เป็นเท้า/ขาที่สมจริงตามหลักกายวิภาค นิ้วเท้าครบ 5 นิ้ว ทิศทางถูกต้อง',
    editMode: 'replace',
    denoise: 0.72,
  },
  {
    label: '👕 ปรับชุด/เสื้อผ้า',
    note: 'ปรับชุดเสื้อผ้าบริเวณที่ไฮไลท์ให้เรียบร้อย เนื้อผ้า รอยยับ และแสงเงาเข้ากับฉากเดิม',
    editMode: 'replace',
    denoise: 0.68,
  },
  {
    label: '🧹 ลบส่วนเกิน',
    note: 'ลบวัตถุหรือชิ้นส่วนร่างกายที่เกินออก แล้วเติมพื้นหลัง/พื้นผิวให้เนียนกลืนกับบริเวณรอบข้าง',
    editMode: 'remove',
    denoise: 0.78,
  },
  {
    label: '😊 แก้หน้า/ดวงตา',
    note: 'แก้ใบหน้า ดวงตา และสีหน้าบริเวณที่ไฮไลท์ให้สมจริง คมชัด แสงเงาและทิศทางสายตาเป็นธรรมชาติ',
    editMode: 'replace',
    denoise: 0.56,
  },
];

export default function PanelInpaintModal({
  open,
  projectSlug,
  shot,
  imageUrl,
  llmUrl,
  llmModel,
  llmApiKey,
  onClose,
  onCommitted,
  onNotify,
}: PanelInpaintModalProps) {
  // Editor tool & viewport state
  const [tool, setTool] = useState<CanvasTool>('brush');
  const [brushSize, setBrushSize] = useState(44);
  const [maskOpacity, setMaskOpacity] = useState(0.55);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);

  // Image & mask refs
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);

  const [workingBaseSrc, setWorkingBaseSrc] = useState<string>(imageUrl);
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imageReady, setImageReady] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  // Undo/Redo history of ImageData
  const historyRef = useRef<ImageData[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [hasMask, setHasMask] = useState(false);

  // Pointer & brush cursor state
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  });

  // Inpaint models & parameters
  const [models, setModels] = useState<InpaintModelOption[]>([]);
  const [modelsOnline, setModelsOnline] = useState(true);
  const [fluxUrl, setFluxUrl] = useState('http://127.0.0.1:8210');
  const [selectedModel, setSelectedModel] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);

  const [userNote, setUserNote] = useState('');
  const [inpaintPrompt, setInpaintPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState(
    'extra fingers, extra hand, extra foot, extra limbs, deformed anatomy, blurry, distorted, artifact, watermark'
  );
  const [editMode, setEditMode] = useState<EditMode>('replace');
  const [denoise, setDenoise] = useState(0.85);
  const [maskExpandPx, setMaskExpandPx] = useState(12);
  const [maskFeatherPx, setMaskFeatherPx] = useState(8);
  const [steps, setSteps] = useState(8);
  const [cfg, setCfg] = useState(1.0);
  const [assistSummary, setAssistSummary] = useState<string | null>(null);

  // Async action states
  const [assisting, setAssisting] = useState(false);
  const [running, setRunning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resultBase64, setResultBase64] = useState<string | null>(null);
  const [resultSeed, setResultSeed] = useState<number | null>(null);
  const [compareView, setCompareView] = useState<CompareView>('after');
  const [splitPercent, setSplitPercent] = useState(50);

  // Reset modal state on open
  useEffect(() => {
    if (!open) return;
    setWorkingBaseSrc(imageUrl);
    setResultBase64(null);
    setResultSeed(null);
    setCompareView('after');
    setSplitPercent(50);
    setAssistSummary(null);
    setUserNote('');
    setInpaintPrompt('');
    setTool('brush');
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHasMask(false);
    historyRef.current = [];
    setHistoryIndex(-1);
    setImageError(null);
    setActionError(null);
  }, [open, imageUrl, shot.shot_id]);

  // Fetch available inpaint models from local dashboard
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const loadModels = async () => {
      setLoadingModels(true);
      try {
        const res = await fetch('/api/novel/inpaint', { cache: 'no-store' });
        const data = await res.json();
        if (cancelled) return;
        setModelsOnline(Boolean(data?.online));
        if (data?.fluxUrl) setFluxUrl(String(data.fluxUrl));
        const list: InpaintModelOption[] = Array.isArray(data?.models) ? data.models : [];
        setModels(list);
        if (data?.default_model) {
          setSelectedModel(String(data.default_model));
          const defObj = list.find((m) => m.name === data.default_model);
          if (defObj) {
            setSteps(Math.max(8, Math.min(24, defObj.default_steps || 8)));
            setCfg(defObj.default_cfg || 1.0);
          }
        }
      } catch {
        if (!cancelled) setModelsOnline(false);
      } finally {
        if (!cancelled) setLoadingModels(false);
      }
    };
    loadModels();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Redraw display canvas = base image + translucent magenta mask
  const renderDisplay = useCallback(() => {
    const disp = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    const img = baseImageRef.current;
    if (!disp || !mask || !img || !img.naturalWidth || !img.naturalHeight) return;

    if (disp.width !== img.naturalWidth || disp.height !== img.naturalHeight) {
      disp.width = img.naturalWidth;
      disp.height = img.naturalHeight;
    }

    const ctx = disp.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, disp.width, disp.height);
    ctx.drawImage(img, 0, 0, disp.width, disp.height);

    // Draw tinted magenta overlay from mask canvas
    ctx.save();
    ctx.globalAlpha = maskOpacity;
    ctx.drawImage(mask, 0, 0);
    ctx.restore();
  }, [maskOpacity]);

  useEffect(() => {
    if (imageReady) renderDisplay();
  }, [imageReady, maskOpacity, renderDisplay]);

  // Load working base image and fit viewport
  const fitToViewport = useCallback((w: number, h: number) => {
    const vp = viewportRef.current;
    if (!vp || !w || !h) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 40;
    const vw = Math.max(200, vp.clientWidth - pad);
    const vh = Math.max(200, vp.clientHeight - pad);
    const fitScale = Math.min(vw / w, vh / h, 1.5);
    setZoom(Number(Math.max(0.2, Math.min(4, fitScale)).toFixed(3)));
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!open || !workingBaseSrc) return;
    setImageReady(false);
    setImageError(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      baseImageRef.current = img;
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      setImgSize({ w, h });

      // Prepare offscreen full-res mask canvas
      const mCanvas = maskCanvasRef.current || document.createElement('canvas');
      mCanvas.width = w;
      mCanvas.height = h;
      const mCtx = mCanvas.getContext('2d');
      if (mCtx) {
        mCtx.clearRect(0, 0, w, h);
        const blank = mCtx.getImageData(0, 0, w, h);
        historyRef.current = [blank];
        setHistoryIndex(0);
      }
      maskCanvasRef.current = mCanvas;
      setHasMask(false);
      setImageReady(true);

      requestAnimationFrame(() => {
        fitToViewport(w, h);
        renderDisplay();
      });
    };
    img.onerror = () => {
      setImageError('ไม่สามารถโหลดภาพช็อตนี้ได้');
      setImageReady(false);
    };
    img.src = workingBaseSrc;
  }, [open, workingBaseSrc, fitToViewport, renderDisplay]);

  const computeHasMask = (imgData: ImageData): boolean => {
    const d = imgData.data;
    // Sample every 16th pixel alpha channel for instant feedback
    for (let i = 3; i < d.length; i += 64) {
      if (d[i] > 10) return true;
    }
    return false;
  };

  const pushHistory = useCallback(() => {
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas) return;
    const mCtx = mCanvas.getContext('2d');
    if (!mCtx) return;
    const snap = mCtx.getImageData(0, 0, mCanvas.width, mCanvas.height);
    const next = historyRef.current.slice(0, historyIndex + 1);
    next.push(snap);
    if (next.length > 26) next.shift();
    historyRef.current = next;
    setHistoryIndex(next.length - 1);
    setHasMask(computeHasMask(snap));
  }, [historyIndex]);

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas) return;
    const mCtx = mCanvas.getContext('2d');
    if (!mCtx) return;
    const idx = historyIndex - 1;
    const snap = historyRef.current[idx];
    if (!snap) return;
    mCtx.putImageData(snap, 0, 0);
    setHistoryIndex(idx);
    setHasMask(computeHasMask(snap));
    renderDisplay();
  }, [historyIndex, renderDisplay]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= historyRef.current.length - 1) return;
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas) return;
    const mCtx = mCanvas.getContext('2d');
    if (!mCtx) return;
    const idx = historyIndex + 1;
    const snap = historyRef.current[idx];
    if (!snap) return;
    mCtx.putImageData(snap, 0, 0);
    setHistoryIndex(idx);
    setHasMask(computeHasMask(snap));
    renderDisplay();
  }, [historyIndex, renderDisplay]);

  const handleClearMask = useCallback(() => {
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas) return;
    const mCtx = mCanvas.getContext('2d');
    if (!mCtx) return;
    mCtx.clearRect(0, 0, mCanvas.width, mCanvas.height);
    renderDisplay();
    pushHistory();
    setHasMask(false);
  }, [pushHistory, renderDisplay]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        handleRedo();
      } else if (e.key.toLowerCase() === 'b') {
        setTool('brush');
      } else if (e.key.toLowerCase() === 'e') {
        setTool('eraser');
      } else if (e.key.toLowerCase() === 'h') {
        setTool('pan');
      } else if (e.key === '[') {
        setBrushSize((s) => Math.max(6, s - 8));
      } else if (e.key === ']') {
        setBrushSize((s) => Math.min(140, s + 8));
      } else if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, onClose, handleUndo, handleRedo]);

  // Map client pointer coordinates -> exact natural image pixel coordinates
  const clientToImageCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const disp = displayCanvasRef.current;
    if (!disp || !imgSize.w || !imgSize.h) return null;
    const rect = disp.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = ((clientX - rect.left) / rect.width) * imgSize.w;
    const y = ((clientY - rect.top) / rect.height) * imgSize.h;
    return { x, y };
  };

  const paintSegment = (
    from: { x: number; y: number },
    to: { x: number; y: number },
    activeTool: CanvasTool
  ) => {
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas) return;
    const mCtx = mCanvas.getContext('2d');
    if (!mCtx) return;

    mCtx.save();
    mCtx.lineCap = 'round';
    mCtx.lineJoin = 'round';
    mCtx.lineWidth = brushSize;

    if (activeTool === 'eraser') {
      mCtx.globalCompositeOperation = 'destination-out';
      mCtx.strokeStyle = 'rgba(0,0,0,1)';
      mCtx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      mCtx.globalCompositeOperation = 'source-over';
      mCtx.strokeStyle = '#ec4899';
      mCtx.fillStyle = '#ec4899';
    }

    mCtx.beginPath();
    if (from.x === to.x && from.y === to.y) {
      mCtx.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
      mCtx.fill();
    } else {
      mCtx.moveTo(from.x, from.y);
      mCtx.lineTo(to.x, to.y);
      mCtx.stroke();
    }
    mCtx.restore();
    renderDisplay();
  };

  const effectiveTool: CanvasTool = spacePressed ? 'pan' : tool;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resultBase64 || !imageReady) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    if (effectiveTool === 'pan' || e.button === 1 || e.button === 2) {
      isPanningRef.current = true;
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }

    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    isDrawingRef.current = true;
    lastPtRef.current = pt;
    paintSegment(pt, pt, effectiveTool);
    if (effectiveTool === 'brush') setHasMask(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    if (vp) {
      const vpRect = vp.getBoundingClientRect();
      setCursorPos({ x: e.clientX - vpRect.left, y: e.clientY - vpRect.top, inside: true });
    }

    if (isPanningRef.current && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }

    if (isDrawingRef.current && lastPtRef.current && !resultBase64) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      if (!pt) return;
      paintSegment(lastPtRef.current, pt, effectiveTool);
      lastPtRef.current = pt;
    }
  };

  const handlePointerUp = () => {
    if (isPanningRef.current) {
      isPanningRef.current = false;
      panStartRef.current = null;
    }
    if (isDrawingRef.current) {
      isDrawingRef.current = false;
      lastPtRef.current = null;
      pushHistory();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Number(Math.max(0.25, Math.min(4, z * factor)).toFixed(3)));
  };

  // Export pure black/white full-res mask PNG
  const exportBlackWhiteMaskBase64 = (): string => {
    const mCanvas = maskCanvasRef.current;
    if (!mCanvas || !imgSize.w || !imgSize.h) return '';
    const out = document.createElement('canvas');
    out.width = imgSize.w;
    out.height = imgSize.h;
    const oCtx = out.getContext('2d');
    if (!oCtx) return '';

    const srcData = mCanvas.getContext('2d')?.getImageData(0, 0, imgSize.w, imgSize.h);
    if (!srcData) return '';
    const bw = oCtx.createImageData(imgSize.w, imgSize.h);
    const s = srcData.data;
    const d = bw.data;
    for (let i = 0; i < s.length; i += 4) {
      const val = s[i + 3] > 16 ? 255 : 0;
      d[i] = val;
      d[i + 1] = val;
      d[i + 2] = val;
      d[i + 3] = 255;
    }
    oCtx.putImageData(bw, 0, 0);
    return out.toDataURL('image/png');
  };

  // Export current working base image as data URL PNG (for chained edits)
  const exportWorkingBaseDataUrl = (): string => {
    const img = baseImageRef.current;
    if (!img || !imgSize.w || !imgSize.h) return '';
    const out = document.createElement('canvas');
    out.width = imgSize.w;
    out.height = imgSize.h;
    const oCtx = out.getContext('2d');
    if (!oCtx) return '';
    oCtx.drawImage(img, 0, 0, imgSize.w, imgSize.h);
    return out.toDataURL('image/png');
  };

  // Export highlighted composite scaled <= 1024px for fast Vision LLM inspection
  const exportHighlightedCompositeBase64 = (): string => {
    const img = baseImageRef.current;
    const mCanvas = maskCanvasRef.current;
    if (!img || !mCanvas || !imgSize.w || !imgSize.h) return '';

    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(imgSize.w, imgSize.h));
    const tw = Math.max(64, Math.round(imgSize.w * scale));
    const th = Math.max(64, Math.round(imgSize.h * scale));

    const out = document.createElement('canvas');
    out.width = tw;
    out.height = th;
    const oCtx = out.getContext('2d');
    if (!oCtx) return '';

    oCtx.drawImage(img, 0, 0, tw, th);
    oCtx.save();
    oCtx.globalAlpha = 0.55;
    oCtx.drawImage(mCanvas, 0, 0, tw, th);
    oCtx.restore();

    // Draw crisp bounding box hint around the highlighted area
    const mData = mCanvas.getContext('2d')?.getImageData(0, 0, imgSize.w, imgSize.h);
    if (mData) {
      let minX = imgSize.w, minY = imgSize.h, maxX = 0, maxY = 0, found = false;
      const d = mData.data;
      for (let y = 0; y < imgSize.h; y += 2) {
        for (let x = 0; x < imgSize.w; x += 2) {
          if (d[(y * imgSize.w + x) * 4 + 3] > 20) {
            found = true;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (found) {
        oCtx.strokeStyle = '#ff00b7';
        oCtx.lineWidth = Math.max(2, Math.round(3 * scale + 1));
        oCtx.strokeRect(
          Math.max(1, minX * scale - 4),
          Math.max(1, minY * scale - 4),
          Math.min(tw - 2, (maxX - minX) * scale + 8),
          Math.min(th - 2, (maxY - minY) * scale + 8)
        );
      }
    }

    return out.toDataURL('image/jpeg', 0.88);
  };

  const handleLlmAssist = async () => {
    if (!hasMask) {
      onNotify('กรุณาระบายไฮไลท์บริเวณที่ต้องการแก้ไขก่อนให้ LLM ดูครับ', 'warn');
      return;
    }
    setAssisting(true);
    setAssistSummary(null);
    setActionError(null);
    try {
      const highlightedImageBase64 = exportHighlightedCompositeBase64();
      const res = await fetch('/api/novel/inpaint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'assist',
          project: projectSlug,
          shotId: shot.shot_id,
          highlightedImageBase64,
          userNote: userNote.trim(),
          editMode,
          llmUrl,
          llmModel,
          llmApiKey,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'LLM วิเคราะห์จุดไฮไลท์ไม่สำเร็จ');
      }
      setInpaintPrompt(data.prompt || '');
      if (data.negative_prompt) setNegativePrompt(data.negative_prompt);
      if (data.edit_mode === 'replace' || data.edit_mode === 'remove' || data.edit_mode === 'add') {
        setEditMode(data.edit_mode);
      }
      if (typeof data.denoise === 'number') setDenoise(data.denoise);
      setAssistSummary(
        `${data.used_vision ? '👁️ Vision วิเคราะห์จุดไฮไลท์แล้ว: ' : ''}${data.summary_th || ''}`
      );
      onNotify('✨ LLM เขียนคำสั่งแก้เฉพาะจุดเรียบร้อยแล้ว', 'success');
    } catch (e: any) {
      const msg = `LLM Assist ล้มเหลว: ${e?.message || e}`;
      setActionError(msg);
      onNotify(msg, 'warn');
    } finally {
      setAssisting(false);
    }
  };

  const handleRunInpaint = async () => {
    if (!hasMask) {
      onNotify('กรุณาระบายไฮไลท์บริเวณที่ต้องการแก้ไขก่อนครับ', 'warn');
      return;
    }
    if (!modelsOnline) {
      onNotify(`ไม่พบเซิร์ฟเวอร์ Local FLUX/Inpaint (${fluxUrl})`, 'warn');
      return;
    }
    const effectivePrompt = inpaintPrompt.trim() || userNote.trim();
    if (!effectivePrompt && editMode !== 'remove') {
      onNotify('กรุณาพิมพ์คำสั่งแก้ไข หรือกดให้ LLM เขียนคำสั่งให้ก่อนครับ', 'warn');
      return;
    }

    setRunning(true);
    setActionError(null);
    try {
      const maskBase64 = exportBlackWhiteMaskBase64();
      const baseImageBase64 = workingBaseSrc.startsWith('data:')
        ? workingBaseSrc
        : exportWorkingBaseDataUrl();

      const res = await fetch('/api/novel/inpaint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'run',
          project: projectSlug,
          shotId: shot.shot_id,
          baseImageBase64,
          maskBase64,
          prompt: effectivePrompt,
          negativePrompt: negativePrompt.trim(),
          modelName: selectedModel || undefined,
          editMode,
          denoise,
          steps,
          cfg,
          maskExpandPx,
          maskFeatherPx,
          seed: -1,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.resultBase64) {
        throw new Error(data?.error || 'รัน Inpaint ไม่สำเร็จ');
      }
      setResultBase64(data.resultBase64);
      setResultSeed(data.seed ?? null);
      setCompareView('after');
      setSplitPercent(50);
      onNotify('🎨 Inpaint เฉพาะจุดเสร็จแล้ว! ลองเทียบ Before/After แล้วกดบันทึกทับได้เลย', 'success');
    } catch (e: any) {
      const msg = `Inpaint ล้มเหลว: ${e?.message || e}`;
      setActionError(msg);
      onNotify(msg, 'warn');
    } finally {
      setRunning(false);
    }
  };

  const handleContinueOnResult = () => {
    if (!resultBase64) return;
    setWorkingBaseSrc(resultBase64);
    setResultBase64(null);
    setResultSeed(null);
    setCompareView('after');
    setHasMask(false);
    setAssistSummary(null);
    setActionError(null);
    onNotify('นำภาพผลลัพธ์ใหม่มาเป็นฐานแล้ว — ระบายแก้ไขจุดอื่นต่อได้เลยครับ', 'info');
  };

  const handleCommit = async () => {
    if (!resultBase64) return;
    setCommitting(true);
    setActionError(null);
    try {
      const res = await fetch('/api/novel/inpaint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'commit',
          project: projectSlug,
          shotId: shot.shot_id,
          resultBase64,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.shot) {
        throw new Error(data?.error || 'บันทึกทับภาพช็อตไม่สำเร็จ');
      }
      onNotify(`💾 บันทึกทับภาพ Shot #${shot.shot_id} เรียบร้อยแล้ว (สำรองไฟล์เดิมเป็น .bak.png)`, 'success');
      onCommitted(data.shot);
      onClose();
    } catch (e: any) {
      const msg = `บันทึกล้มเหลว: ${e?.message || e}`;
      setActionError(msg);
      onNotify(msg, 'warn');
    } finally {
      setCommitting(false);
    }
  };

  if (!open) return null;

  const cursorSizePx = Math.max(8, brushSize * zoom);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm">
      <div className="flex h-[94vh] w-[96vw] max-w-[1650px] flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-950 shadow-2xl">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/90 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Paintbrush className="h-4 w-4 text-fuchsia-400" />
              Inpaint แก้เฉพาะจุด — Shot #{shot.shot_id}
            </span>
            {imgSize.w > 0 && (
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
                {imgSize.w} × {imgSize.h}px
              </span>
            )}
            {!hasMask && !resultBase64 && (
              <span className="rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] text-fuchsia-200">
                ระบายสีชมพูทับจุดที่ต้องการแก้
              </span>
            )}
          </div>

          {/* Drawing Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-zinc-700 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setTool('brush')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                  tool === 'brush'
                    ? 'bg-fuchsia-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="ระบายไฮไลท์ (B)"
              >
                <Paintbrush className="h-3.5 w-3.5" />
                <span>ระบาย (B)</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                  tool === 'eraser'
                    ? 'bg-sky-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="ยางลบ (E)"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>ยางลบ (E)</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('pan')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                  tool === 'pan'
                    ? 'bg-amber-600 text-white font-medium'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="เลื่อนภาพ (H หรือกด Space ค้าง)"
              >
                <Hand className="h-3.5 w-3.5" />
                <span>เลื่อน (H)</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
              <span className="text-[10px] text-zinc-400">พู่กัน</span>
              <input
                type="range"
                min={6}
                max={140}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-20 accent-fuchsia-500"
              />
              <span className="w-7 text-right text-[10px] text-zinc-200">{brushSize}</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={historyIndex <= 0}
                onClick={handleUndo}
                className="rounded-lg border border-zinc-700 bg-zinc-950 p-1.5 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={historyIndex >= historyRef.current.length - 1}
                onClick={handleRedo}
                className="rounded-lg border border-zinc-700 bg-zinc-950 p-1.5 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!hasMask}
                onClick={handleClearMask}
                className="flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/20 disabled:opacity-40"
                title="ล้างไฮไลท์ทั้งหมด"
              >
                <Trash2 className="h-3.5 w-3.5" />
                ล้าง
              </button>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Number(Math.max(0.25, z / 1.2).toFixed(3)))}
                className="rounded p-1 text-zinc-300 hover:bg-zinc-800"
                title="ซูมออก"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitToViewport(imgSize.w, imgSize.h)}
                className="rounded px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
                title="พอดีจอ"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="rounded px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
                title="100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Number(Math.min(4, z * 1.2).toFixed(3)))}
                className="rounded p-1 text-zinc-300 hover:bg-zinc-800"
                title="ซูมเข้า"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
              <Layers className="h-3 w-3 text-fuchsia-400" />
              <input
                type="range"
                min={25}
                max={85}
                value={Math.round(maskOpacity * 100)}
                onChange={(e) => setMaskOpacity(Number(e.target.value) / 100)}
                className="w-16 accent-fuchsia-500"
                title="ความทึบสีไฮไลท์"
              />
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="ปิด (Esc)"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Main Split Area */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Canvas Workspace */}
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              handlePointerUp();
              setCursorPos((p) => ({ ...p, inside: false }));
            }}
            onWheel={handleWheel}
            onContextMenu={(e) => e.preventDefault()}
            className={`relative flex-1 overflow-hidden bg-zinc-900 select-none ${
              resultBase64
                ? 'cursor-default'
                : effectiveTool === 'pan'
                ? isPanningRef.current
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-none'
            }`}
            style={{
              backgroundImage:
                'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          >
            {/* Floating Compare Bar when result is ready */}
            {resultBase64 && (
              <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 flex-wrap items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-950/90 p-1 text-[11px] shadow-xl backdrop-blur">
                <button
                  type="button"
                  onClick={() => setCompareView('after')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    compareView === 'after'
                      ? 'bg-emerald-600 text-white'
                      : 'text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  ✨ ผลลัพธ์ใหม่ (After)
                </button>
                <button
                  type="button"
                  onClick={() => setCompareView('before')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    compareView === 'before'
                      ? 'bg-zinc-700 text-white'
                      : 'text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  🖼️ ภาพเดิม (Before)
                </button>
                <button
                  type="button"
                  onClick={() => setCompareView('split')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    compareView === 'split'
                      ? 'bg-sky-600 text-white'
                      : 'text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  ↔️ เทียบซ้าย-ขวา (Split)
                </button>
                <div className="mx-0.5 h-4 w-px bg-zinc-700" />
                <button
                  type="button"
                  onClick={handleContinueOnResult}
                  className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/20 px-2.5 py-1 font-medium text-fuchsia-200 hover:bg-fuchsia-500/30"
                >
                  🖌️ แก้จุดอื่นต่อบนภาพใหม่
                </button>
                <button
                  type="button"
                  onClick={() => setResultBase64(null)}
                  className="rounded-lg px-2 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  title="กลับไประบาย mask ใหม่บนภาพเดิม"
                >
                  ย้อนกลับ
                </button>
              </div>
            )}

            {/* Split slider control */}
            {resultBase64 && compareView === 'split' && (
              <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950/90 px-3 py-1.5 text-[11px] text-zinc-200 shadow-xl">
                <span>เดิม</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={splitPercent}
                  onChange={(e) => setSplitPercent(Number(e.target.value))}
                  className="w-44 accent-sky-500"
                />
                <span>ใหม่</span>
              </div>
            )}

            {/* Centered zoom/pan stage */}
            <div className="flex h-full w-full items-center justify-center">
              {imageError ? (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">
                  {imageError}
                </div>
              ) : (
                <div
                  className="relative shadow-2xl"
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transformOrigin: 'center center',
                    willChange: 'transform',
                  }}
                >
                  {/* Edit Canvas */}
                  <canvas
                    ref={displayCanvasRef}
                    className={`block rounded-md ${resultBase64 ? 'invisible' : 'visible'}`}
                    draggable={false}
                  />

                  {/* Result Preview Overlay */}
                  {resultBase64 && (
                    <div className="absolute inset-0 overflow-hidden rounded-md">
                      {compareView === 'before' && (
                        <img
                          src={workingBaseSrc}
                          alt="Before"
                          className="h-full w-full object-contain"
                          draggable={false}
                        />
                      )}
                      {compareView === 'after' && (
                        <img
                          src={resultBase64}
                          alt="After"
                          className="h-full w-full object-contain"
                          draggable={false}
                        />
                      )}
                      {compareView === 'split' && (
                        <>
                          <img
                            src={workingBaseSrc}
                            alt="Before"
                            className="h-full w-full object-contain"
                            draggable={false}
                          />
                          <div
                            className="absolute inset-0 overflow-hidden"
                            style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                          >
                            <img
                              src={resultBase64}
                              alt="After"
                              className="h-full w-full object-contain"
                              draggable={false}
                            />
                          </div>
                          <div
                            className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]"
                            style={{ left: `${splitPercent}%` }}
                          />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Floating Brush Cursor */}
            {!resultBase64 && effectiveTool !== 'pan' && cursorPos.inside && (
              <div
                className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                style={{
                  left: cursorPos.x,
                  top: cursorPos.y,
                  width: cursorSizePx,
                  height: cursorSizePx,
                  borderColor: effectiveTool === 'eraser' ? '#38bdf8' : '#f472b6',
                  backgroundColor:
                    effectiveTool === 'eraser'
                      ? 'rgba(56,189,248,0.12)'
                      : 'rgba(236,72,153,0.18)',
                }}
              />
            )}

            {/* Loading overlay while running Inpaint */}
            {running && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/60 backdrop-blur-xs">
                <Loader2 className="h-10 w-10 animate-spin text-fuchsia-400" />
                <div className="text-sm font-medium text-white">กำลังรัน Inpaint เฉพาะจุดผ่าน Qwen-Image 2.1...</div>
                <div className="text-xs text-zinc-400">โปรดรอสักครู่ (คงส่วนที่ไม่ได้ระบายไว้เหมือนเดิม)</div>
              </div>
            )}

            {/* Small bottom-left hint */}
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-black/60 px-2.5 py-1 text-[10px] text-zinc-300">
              Scroll: ซูม • Space/H: เลื่อนภาพ • [ / ]: ขนาดพู่กัน • Ctrl+Z: ย้อนกลับ
            </div>
          </div>

          {/* Right Control Sidebar */}
          <div className="flex w-[370px] shrink-0 flex-col border-l border-zinc-800 bg-zinc-950">
            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {!modelsOnline && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-semibold">Local Inpaint Server ออฟไลน์</div>
                    <div className="text-amber-200/80">
                      ไม่พบ {fluxUrl} (กรุณาเปิด comfyui-flux2-dashboard ก่อนกดรัน Inpaint)
                    </div>
                  </div>
                </div>
              )}

              {/* 1. Quick Fix Chips */}
              <div className="space-y-1.5">
                <div className="font-semibold text-zinc-200">1. เลือกประเภทจุดที่แก้ด่วน</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_FIX_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        setUserNote(chip.note);
                        setEditMode(chip.editMode);
                        setDenoise(chip.denoise);
                      }}
                      className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 transition hover:border-fuchsia-500/60 hover:bg-fuchsia-500/15 hover:text-white"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Thai Instruction + Vision LLM Assist */}
              <div className="space-y-2 rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/20 p-3">
                <div className="font-semibold text-fuchsia-200">
                  2. อธิบายจุดที่ต้องการแก้ (ภาษาไทย)
                </div>
                <textarea
                  rows={3}
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  placeholder="เช่น มือขวาที่ระบายมีนิ้วเกิน 1 นิ้ว แก้ให้เหลือ 5 นิ้วสวยๆ หรือเปลี่ยนเสื้อตรงที่ระบายเป็นเสื้อยืดสีดำ..."
                  className="w-full rounded-lg border border-fuchsia-500/30 bg-zinc-950 p-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-fuchsia-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={assisting || !hasMask}
                  onClick={handleLlmAssist}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {assisting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {assisting
                      ? 'กำลังส่งจุดไฮไลท์ให้ LLM ดู...'
                      : '✨ ให้ LLM ดูจุดไฮไลท์แล้วเขียนคำสั่งแก้ให้'}
                  </span>
                </button>
                {assistSummary && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1.5 text-[11px] text-emerald-200">
                    {assistSummary}
                  </div>
                )}
              </div>

              {/* 3. Edit Mode + English Prompt */}
              <div className="space-y-2">
                <div className="font-semibold text-zinc-200">3. โหมด &amp; คำสั่ง Inpaint (EN)</div>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-[10px]">
                  {(
                    [
                      { id: 'replace', label: '🔄 แก้/เปลี่ยน' },
                      { id: 'remove', label: '🧹 ลบส่วนเกิน' },
                      { id: 'add', label: '➕ เพิ่ม' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setEditMode(m.id)}
                      className={`rounded-md py-1.5 font-medium transition ${
                        editMode === m.id
                          ? 'bg-zinc-700 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={inpaintPrompt}
                  onChange={(e) => setInpaintPrompt(e.target.value)}
                  placeholder="English surgical prompt describing ONLY what fills the highlighted mask..."
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-fuchsia-400 focus:outline-none"
                />
                <details className="rounded-lg border border-zinc-800 bg-zinc-900/50 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-[10px] text-zinc-400 hover:text-zinc-200">
                    Negative Prompt (คลิกเพื่อแก้ไข)
                  </summary>
                  <textarea
                    rows={2}
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-zinc-700 bg-zinc-950 p-1.5 text-[11px] text-zinc-200 focus:outline-none"
                  />
                </details>
              </div>

              {/* 4. Model & Parameters */}
              <div className="space-y-2.5 border-t border-zinc-800 pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-200">4. โมเดล (Qwen-Image 2.1 เท่านั้น) &amp; ค่าพารามิเตอร์</span>
                  {loadingModels && <Loader2 className="h-3 w-3 animate-spin text-zinc-400" />}
                </div>
                <select
                  value={selectedModel}
                  onChange={(e) => {
                    const name = e.target.value;
                    setSelectedModel(name);
                    const found = models.find((m) => m.name === name);
                    if (found) {
                      setSteps(Math.max(8, Math.min(24, found.default_steps || 8)));
                      setCfg(found.default_cfg || 1.0);
                    }
                  }}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-100 focus:border-fuchsia-400 focus:outline-none"
                >
                  {models.length === 0 ? (
                    <option value="">(ไม่พบโมเดล Qwen-Image 2.1 ที่รองรับ Inpaint)</option>
                  ) : (
                    models.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.display_name} ({m.category})
                      </option>
                    ))
                  )}
                </select>

                <div className="space-y-2 text-[11px]">
                  <label className="block">
                    <div className="mb-0.5 flex justify-between text-zinc-300">
                      <span>Denoise (ความแรงการแก้)</span>
                      <span className="text-fuchsia-300">{denoise.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={0.95}
                      step={0.01}
                      value={denoise}
                      onChange={(e) => setDenoise(Number(e.target.value))}
                      className="w-full accent-fuchsia-500"
                    />
                  </label>
                  <label className="block">
                    <div className="mb-0.5 flex justify-between text-zinc-300">
                      <span>Mask Expand (ขยายขอบ)</span>
                      <span>{maskExpandPx} px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={48}
                      step={1}
                      value={maskExpandPx}
                      onChange={(e) => setMaskExpandPx(Number(e.target.value))}
                      className="w-full accent-sky-500"
                    />
                  </label>
                  <label className="block">
                    <div className="mb-0.5 flex justify-between text-zinc-300">
                      <span>Mask Feather (เกลี่ยขอบเนียน)</span>
                      <span>{maskFeatherPx} px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={32}
                      step={1}
                      value={maskFeatherPx}
                      onChange={(e) => setMaskFeatherPx(Number(e.target.value))}
                      className="w-full accent-sky-500"
                    />
                  </label>
                  <label className="block">
                    <div className="mb-0.5 flex justify-between text-zinc-300">
                      <span>Steps</span>
                      <span>{steps}</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={24}
                      step={1}
                      value={steps}
                      onChange={(e) => setSteps(Number(e.target.value))}
                      className="w-full accent-emerald-500"
                    />
                  </label>
                </div>

                {resultSeed !== null && (
                  <div className="text-[10px] text-zinc-500">Seed ที่ใช้: {resultSeed}</div>
                )}
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="space-y-2 border-t border-zinc-800 bg-zinc-900/70 p-3.5">
              {actionError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/60 px-3 py-2 text-[11px] text-red-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                  <div className="min-w-0 flex-1 break-words">{actionError}</div>
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    className="shrink-0 rounded p-0.5 text-red-300 hover:bg-red-500/20 hover:text-white"
                    aria-label="ปิดข้อความแจ้งเตือน"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={running || !hasMask || !modelsOnline || !selectedModel}
                onClick={handleRunInpaint}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50"
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                <span>{running ? 'กำลังแก้ภาพเฉพาะจุด...' : '🎨 รัน Inpaint เฉพาะจุด'}</span>
              </button>

              {resultBase64 && (
                <button
                  type="button"
                  disabled={committing}
                  onClick={handleCommit}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {committing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>{committing ? 'กำลังบันทึกทับ...' : '💾 บันทึกทับภาพช็อตนี้'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
