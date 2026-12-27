"""Core GPU pipeline for cleaning manga pages into Illustrious-XL LoRA datasets.

Scaled for 1,300+ manga pages (~5,000-7,000+ panels):
1. Zero-copy recursive folder scanning with natural page ordering.
2. Incremental manifest checkpointing, Resume support, safe Stop/Pause, and
   corrupt-page isolation with periodic VRAM cleanup.
3. Panel detection (ShadowB/Manga109-panel-balloon-text-yolov26-segmentation with
   fallback to mosesb/best-comic-panel-detection), which also crops out outer
   margin watermarks.
4. Blank/low-detail filtering + 64-bit perceptual dHash deduplication.
5. Full speech-bubble & text segmentation (union of kitsumed/yolov8m_seg-speech-bubble
   and Manga109 balloon/text masks) with elliptical dilation to cover black outlines.
6. Quality-gated Big-LaMa inpainting (TorchScript on PyTorch CUDA) with Fast Gold-First
   mode (optionally skip heavy-bubble LaMa during batch scans and run on demand later).
7. Composite quality scoring + Auto-Curate Top-N diverse selection.
8. WD14 Auto-Tagging (SmilingWolf/wd-swinv2-tagger-v3 ONNX) with checkpoint/resume.
9. Dataset export (.png + .txt pairs + ZIP ready for Google Drive & Colab).
"""

from __future__ import annotations

import csv
import gc
import hashlib
import json
import logging
import re
import shutil
import threading
import time
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

logger = logging.getLogger("manga_cleaner.pipeline")
if not logger.handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

PACKAGE_DIR = Path(__file__).resolve().parent
MODELS_DIR = PACKAGE_DIR / "models"
WORKSPACE_DIR = PACKAGE_DIR / "workspace"

BIG_LAMA_URL = (
    "https://github.com/enesmsahin/simple-lama-inpainting/releases/download/v0.1.0/big-lama.pt"
)
MANGA109_REPO = "ShadowB/Manga109-panel-balloon-text-yolov26-segmentation"
MANGA109_FILE = "best.pt"
PANEL_FALLBACK_REPO = "mosesb/best-comic-panel-detection"
PANEL_FALLBACK_FILE = "best.pt"
BUBBLE_REPO = "kitsumed/yolov8m_seg-speech-bubble"
BUBBLE_FILE = "model.pt"
WD14_REPO = "SmilingWolf/wd-swinv2-tagger-v3"
WD14_MODEL_FILE = "model.onnx"
WD14_TAGS_FILE = "selected_tags.csv"

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}

DEFAULT_SETTINGS: Dict[str, Any] = {
    "min_side": 320,
    "max_bubble_ratio": 0.22,
    "dilation": 8,
    "panel_conf": 0.35,
    "bubble_conf": 0.25,
    "trigger_word": "",
    "tag_threshold": 0.35,
    "keep_monochrome_tags": True,
    "source_folder": "",
    "recursive_scan": True,
    "skip_heavy_inpaint": True,
    "drop_heavy_panels": False,
    "filter_blank_panels": True,
    "dedup_enabled": True,
    "dedup_hamming_thresh": 6,
}

DEFAULT_RUN_STATS: Dict[str, int] = {
    "skipped_blank": 0,
    "skipped_dup": 0,
    "skipped_heavy": 0,
}

# Tags stripped for Style LoRA training so style traits bind to the trigger word
# and bubble/watermark artifacts never leak into captions.
STYLE_ARTIFACT_STRIP_TAGS = {
    "manga",
    "comic",
    "speech bubble",
    "thought bubble",
    "text",
    "english text",
    "japanese text",
    "chinese text",
    "korean text",
    "thai text",
    "watermark",
    "web address",
    "signature",
    "artist name",
    "username",
    "page number",
    "lineart",
    "sketch",
    "ink",
    "hatching",
    "crosshatching",
    "traditional media",
    "4koma",
    "border",
    "white border",
    "black border",
    "letterboxed",
    "sound effects",
    "sfx",
    "sfx text",
    "silent comic",
    "cropped",
    "scan",
    "scan artifacts",
}

MONOCHROME_TAGS = {
    "monochrome",
    "greyscale",
    "grayscale",
    "screentone",
    "screentones",
    "halftone",
    "dot screen",
    "spot color",
}

_MODEL_LOCK = threading.Lock()
_CACHED_INPAINTER: Optional["BigLamaInpainter"] = None
_CACHED_DETECTOR: Optional["MangaPanelAndBubbleDetector"] = None
_CACHED_TAGGER: Optional["WD14Tagger"] = None


# ---------------------------------------------------------------------------
# Safe Windows Unicode I/O & Folder Scanning Helpers
# ---------------------------------------------------------------------------


def read_image_bgr(path: str | Path) -> np.ndarray:
    """Read an image into BGR uint8 array safely with Unicode/Thai file paths."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Image not found: {p}")
    data = np.fromfile(str(p), dtype=np.uint8)
    if data.size == 0:
        raise ValueError(f"Empty image file: {p}")
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"Failed to decode image: {p}")
    return img


def write_image_png(path: str | Path, img_bgr: np.ndarray) -> Path:
    """Write a BGR uint8 array as PNG safely with Unicode/Thai file paths."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    ok, buf = cv2.imencode(".png", img_bgr)
    if not ok:
        raise RuntimeError(f"Failed to encode PNG: {p}")
    buf.tofile(str(p))
    return p


def _natural_sort_key(text: str) -> List[Any]:
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", text)]


def scan_source_folder(folder_path: str | Path, recursive: bool = True) -> List[Tuple[str, Path]]:
    """Scan a folder for images without copying, returning naturally sorted (rel_key, abs_path)."""
    root = Path(str(folder_path).strip().strip('"'))
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Folder not found: {root}")
    iterator = root.rglob("*") if recursive else root.iterdir()
    items: List[Tuple[str, Path]] = []
    for p in iterator:
        if not p.is_file() or p.suffix.lower() not in IMAGE_EXTS:
            continue
        rel = p.relative_to(root).as_posix()
        items.append((rel, p))
    items.sort(key=lambda pair: _natural_sort_key(pair[0]))
    return items


def get_project_source_pages(
    project_name: str,
    source_folder: str = "",
    recursive: bool = True,
) -> List[Tuple[str, Path]]:
    """Return source pages from external source_folder (zero-copy) or project raw/."""
    cleaned = (source_folder or "").strip().strip('"')
    if cleaned:
        return scan_source_folder(cleaned, recursive=recursive)
    dirs = ensure_project_dirs(project_name)
    items = [
        (p.name, p)
        for p in dirs["raw"].iterdir()
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    ]
    items.sort(key=lambda pair: _natural_sort_key(pair[0]))
    return items


def sanitize_project_name(name: str) -> str:
    """Return a filesystem-safe project slug."""
    cleaned = re.sub(r"[^A-Za-z0-9_\-\u0E00-\u0E7F]+", "_", name.strip()).strip("_")
    return cleaned or "default_project"


def get_project_dir(project_name: str) -> Path:
    return WORKSPACE_DIR / sanitize_project_name(project_name)


def ensure_project_dirs(project_name: str) -> Dict[str, Path]:
    root = get_project_dir(project_name)
    dirs = {
        "root": root,
        "raw": root / "raw",
        "before": root / "panels_before",
        "clean": root / "panels_clean",
        "mask": root / "panels_mask",
        "export": root / "export",
        "manifest": root / "manifest.json",
    }
    for key in ("root", "raw", "before", "clean", "mask", "export"):
        dirs[key].mkdir(parents=True, exist_ok=True)
    return dirs


def _backfill_manifest(data: Dict[str, Any], safe_name: str) -> Dict[str, Any]:
    data.setdefault("project", safe_name)
    settings = dict(DEFAULT_SETTINGS)
    settings.update(data.get("settings") or {})
    data["settings"] = settings
    data.setdefault("panels", [])
    data.setdefault("processed_pages", [])
    data.setdefault("failed_pages", [])
    run_stats = dict(DEFAULT_RUN_STATS)
    run_stats.update(data.get("run_stats") or {})
    data["run_stats"] = run_stats
    return data


def list_projects() -> List[Dict[str, Any]]:
    WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    projects: List[Dict[str, Any]] = []
    for item in sorted(WORKSPACE_DIR.iterdir()):
        if not item.is_dir():
            continue
        raw_dir = item / "raw"
        raw_count = (
            sum(1 for f in raw_dir.iterdir() if f.is_file() and f.suffix.lower() in IMAGE_EXTS)
            if raw_dir.exists()
            else 0
        )
        manifest_path = item / "manifest.json"
        panel_count = 0
        approved_count = 0
        processed_count = 0
        source_folder = ""
        if manifest_path.exists():
            try:
                data = json.loads(manifest_path.read_text(encoding="utf-8"))
                panels = data.get("panels", [])
                panel_count = len(panels)
                approved_count = sum(1 for p in panels if p.get("status") == "approved")
                processed_count = len(data.get("processed_pages", []))
                source_folder = (data.get("settings") or {}).get("source_folder", "")
            except Exception:
                pass
        projects.append(
            {
                "name": item.name,
                "raw_count": raw_count,
                "panel_count": panel_count,
                "approved_count": approved_count,
                "processed_count": processed_count,
                "source_folder": source_folder,
            }
        )
    return projects


def create_project(project_name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(project_name)
    dirs = ensure_project_dirs(safe)
    if not dirs["manifest"].exists():
        save_manifest(
            safe,
            {
                "project": safe,
                "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "settings": dict(DEFAULT_SETTINGS),
                "processed_pages": [],
                "failed_pages": [],
                "run_stats": dict(DEFAULT_RUN_STATS),
                "panels": [],
            },
        )
    return {"name": safe, "path": str(dirs["root"])}


def delete_project(project_name: str) -> Dict[str, Any]:
    """Safely delete a project directory inside WORKSPACE_DIR."""
    ws_root = WORKSPACE_DIR.resolve()
    target = get_project_dir(project_name).resolve()
    if target.parent != ws_root or not target.exists() or not target.is_dir():
        raise FileNotFoundError(f"Project not found: {project_name}")
    shutil.rmtree(target)
    return {"deleted": target.name}


def load_manifest(project_name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(project_name)
    dirs = ensure_project_dirs(safe)
    if not dirs["manifest"].exists():
        create_project(safe)
    raw = json.loads(dirs["manifest"].read_text(encoding="utf-8"))
    return _backfill_manifest(raw, safe)


def save_manifest(project_name: str, data: Dict[str, Any]) -> None:
    dirs = ensure_project_dirs(project_name)
    tmp = dirs["manifest"].with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(dirs["manifest"])


def compute_stats(panels: List[Dict[str, Any]]) -> Dict[str, int]:
    return {
        "total": len(panels),
        "gold": sum(1 for p in panels if p.get("tier") == "gold"),
        "cleaned": sum(1 for p in panels if p.get("tier") == "cleaned"),
        "review": sum(1 for p in panels if p.get("tier") == "review"),
        "approved": sum(1 for p in panels if p.get("status") == "approved"),
        "pending": sum(1 for p in panels if p.get("status") == "pending"),
        "rejected": sum(1 for p in panels if p.get("status") == "rejected"),
        "tagged": sum(1 for p in panels if (p.get("caption") or "").strip()),
        "inpaint_skipped": sum(1 for p in panels if p.get("inpaint_backend") == "skipped"),
    }


# ---------------------------------------------------------------------------
# Quality, Blank-Panel & Perceptual dHash Helpers
# ---------------------------------------------------------------------------


def compute_detail_metrics(panel_bgr: np.ndarray) -> Dict[str, Any]:
    """Compute white/black/edge ratios to reject blank or flat low-detail panels."""
    gray = cv2.cvtColor(panel_bgr, cv2.COLOR_BGR2GRAY)
    white_ratio = float(np.mean(gray > 245))
    black_ratio = float(np.mean(gray < 15))
    edges = cv2.Canny(gray, 80, 180)
    edge_density = float(np.mean(edges > 0))
    is_blank = (white_ratio > 0.94) or (black_ratio > 0.92) or (edge_density < 0.015)
    return {
        "white_ratio": round(white_ratio, 4),
        "black_ratio": round(black_ratio, 4),
        "edge_density": round(edge_density, 4),
        "is_blank": bool(is_blank),
    }


def compute_dhash_hex(panel_bgr: np.ndarray) -> str:
    """Compute a 64-bit perceptual difference hash (dHash) as a 16-char hex string."""
    gray = cv2.cvtColor(panel_bgr, cv2.COLOR_BGR2GRAY)
    resized = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    diff = (resized[:, 1:] > resized[:, :-1]).flatten()
    val = 0
    for bit in diff:
        val = (val << 1) | int(bit)
    return f"{val:016x}"


def hamming_distance_hex(h1: str, h2: str) -> int:
    return (int(h1, 16) ^ int(h2, 16)).bit_count()


def compute_quality_score(
    width: int,
    height: int,
    bubble_ratio: float,
    edge_density: float = 0.08,
) -> float:
    """Return a composite Style-LoRA suitability score in [0.0, 100.0]."""
    w = max(1, int(width))
    h = max(1, int(height))
    br = max(0.0, float(bubble_ratio))
    ed = max(0.0, float(edge_density))

    # 1. Cleanliness (up to 40 pts)
    if br == 0.0:
        clean_pts = 40.0
    else:
        clean_pts = max(0.0, 32.0 * (1.0 - br / 0.30))

    # 2. Resolution (up to 25 pts)
    res_pts = min(25.0, 25.0 * (min(w, h) / 768.0))

    # 3. Aspect ratio friendliness (up to 15 pts)
    ratio = max(w, h) / float(min(w, h))
    if ratio <= 2.2:
        ar_pts = 15.0
    elif ratio >= 4.5:
        ar_pts = 0.0
    else:
        ar_pts = 15.0 * (1.0 - (ratio - 2.2) / (4.5 - 2.2))

    # 4. Lineart richness (up to 20 pts)
    if ed <= 0.08:
        edge_pts = 20.0 * (ed / 0.08)
    elif ed <= 0.28:
        edge_pts = 20.0
    elif ed <= 0.35:
        edge_pts = 20.0 - 4.0 * ((ed - 0.28) / 0.07)
    else:
        edge_pts = max(8.0, 16.0 - 20.0 * (ed - 0.35))

    return round(min(100.0, max(0.0, clean_pts + res_pts + ar_pts + edge_pts)), 2)


def _panel_score(panel: Dict[str, Any]) -> float:
    if panel.get("quality_score") is not None:
        return float(panel["quality_score"])
    return compute_quality_score(
        panel.get("width", 0),
        panel.get("height", 0),
        panel.get("bubble_ratio", 0.0),
        panel.get("edge_density", 0.08),
    )


def _make_page_stem(page_key: str) -> str:
    """Create a short, unique, filesystem-safe prefix from a relative page key."""
    stem_raw = Path(page_key).stem
    safe_stem = re.sub(r"[^A-Za-z0-9_\-]+", "_", stem_raw).strip("_") or "page"
    if len(safe_stem) > 36:
        safe_stem = safe_stem[:36].rstrip("_")
    # If page sits in a subfolder or contains non-ASCII characters, include a short hash
    if "/" in page_key or "\\" in page_key or safe_stem != stem_raw:
        digest = hashlib.sha1(page_key.encode("utf-8")).hexdigest()[:6]
        return f"{safe_stem}_{digest}"
    return safe_stem


# ---------------------------------------------------------------------------
# Model Download Helpers
# ---------------------------------------------------------------------------


def _download_file(url: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1024:
        return dest
    tmp = dest.with_suffix(dest.suffix + ".part")
    logger.info("Downloading %s -> %s", url, dest)
    req = urllib.request.Request(url, headers={"User-Agent": "MangaDatasetCleaner/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as out:
        shutil.copyfileobj(resp, out, length=1024 * 1024)
    tmp.replace(dest)
    logger.info("Downloaded %s (%.1f MB)", dest.name, dest.stat().st_size / (1024 * 1024))
    return dest


def _hf_download(repo_id: str, filename: str, subdir: str) -> Path:
    from huggingface_hub import hf_hub_download

    target_dir = MODELS_DIR / subdir
    target_dir.mkdir(parents=True, exist_ok=True)
    local_path = target_dir / Path(filename).name
    if local_path.exists() and local_path.stat().st_size > 1024:
        return local_path
    logger.info("Fetching %s/%s from Hugging Face...", repo_id, filename)
    downloaded = hf_hub_download(
        repo_id=repo_id,
        filename=filename,
        local_dir=str(target_dir),
    )
    return Path(downloaded)


# ---------------------------------------------------------------------------
# Big-LaMa TorchScript Inpainter
# ---------------------------------------------------------------------------


class BigLamaInpainter:
    """TorchScript Big-LaMa inpainter running on PyTorch CUDA (or CPU fallback)."""

    def __init__(self, model_path: Optional[Path] = None) -> None:
        self.model_path = model_path or (MODELS_DIR / "big-lama" / "big-lama.pt")
        self.device = None
        self.model = None
        self._load_failed = False

    def _ensure_loaded(self) -> bool:
        if self.model is not None:
            return True
        if self._load_failed:
            return False
        try:
            import torch

            if not self.model_path.exists() or self.model_path.stat().st_size < 1024 * 1024:
                _download_file(BIG_LAMA_URL, self.model_path)
            self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
            logger.info("Loading Big-LaMa on %s...", self.device)
            self.model = torch.jit.load(str(self.model_path), map_location=self.device)
            self.model.eval()
            return True
        except Exception as exc:
            logger.warning(
                "Big-LaMa unavailable (%s). Falling back to OpenCV TELEA inpainting.", exc
            )
            self._load_failed = True
            return False

    def inpaint(self, img_bgr: np.ndarray, mask_u8: np.ndarray) -> Tuple[np.ndarray, str]:
        """Inpaint masked region (mask_u8 > 0) and composite only inside mask."""
        if img_bgr.ndim != 3 or img_bgr.shape[2] != 3:
            raise ValueError("img_bgr must be HxWx3 BGR uint8")
        h, w = img_bgr.shape[:2]
        if mask_u8.ndim == 3:
            mask_u8 = cv2.cvtColor(mask_u8, cv2.COLOR_BGR2GRAY)
        if mask_u8.shape[:2] != (h, w):
            mask_u8 = cv2.resize(mask_u8, (w, h), interpolation=cv2.INTER_NEAREST)

        binary_mask = (mask_u8 > 127).astype(np.uint8)
        if not np.any(binary_mask):
            return img_bgr.copy(), "none"

        if not self._ensure_loaded():
            telea = cv2.inpaint(img_bgr, binary_mask * 255, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
            out = np.where(binary_mask[..., None] > 0, telea, img_bgr)
            return out.astype(np.uint8), "opencv_telea"

        import torch

        pad_h = (8 - (h % 8)) % 8
        pad_w = (8 - (w % 8)) % 8
        border_mode = (
            cv2.BORDER_REFLECT_101 if (h > pad_h and w > pad_w) else cv2.BORDER_REPLICATE
        )
        img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
        if pad_h or pad_w:
            img_pad = cv2.copyMakeBorder(img_rgb, 0, pad_h, 0, pad_w, border_mode)
            mask_pad = cv2.copyMakeBorder(
                binary_mask, 0, pad_h, 0, pad_w, cv2.BORDER_CONSTANT, value=0
            )
        else:
            img_pad = img_rgb
            mask_pad = binary_mask

        img_t = (
            torch.from_numpy(img_pad)
            .to(device=self.device, dtype=torch.float32)
            .permute(2, 0, 1)
            .unsqueeze(0)
            / 255.0
        )
        mask_t = (
            torch.from_numpy(mask_pad)
            .to(device=self.device, dtype=torch.float32)
            .unsqueeze(0)
            .unsqueeze(0)
        )

        with torch.inference_mode():
            pred_t = self.model(img_t, mask_t)
            pred_rgb = (
                pred_t[0].permute(1, 2, 0).clamp(0.0, 1.0).cpu().numpy() * 255.0
            ).astype(np.uint8)

        pred_rgb = pred_rgb[:h, :w]
        pred_bgr = cv2.cvtColor(pred_rgb, cv2.COLOR_RGB2BGR)
        # Composite strictly inside the mask so original artist pixels are untouched.
        out = np.where(binary_mask[..., None] > 0, pred_bgr, img_bgr)
        return out.astype(np.uint8), "big_lama"


# ---------------------------------------------------------------------------
# Manga Panel & Speech-Bubble Detector
# ---------------------------------------------------------------------------


def _box_iou(a: Tuple[int, int, int, int], b: Tuple[int, int, int, int]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(1, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1, (bx2 - bx1) * (by2 - by1))
    return inter / float(area_a + area_b - inter)


def _dedup_boxes(
    boxes: List[Tuple[int, int, int, int, float]], iou_thresh: float = 0.75
) -> List[Tuple[int, int, int, int, float]]:
    ordered = sorted(boxes, key=lambda item: item[4], reverse=True)
    kept: List[Tuple[int, int, int, int, float]] = []
    for cand in ordered:
        cbox = cand[:4]
        if all(_box_iou(cbox, k[:4]) <= iou_thresh for k in kept):
            kept.append(cand)
    return kept


def _sort_manga_reading_order(
    boxes: List[Tuple[int, int, int, int, float]],
) -> List[Tuple[int, int, int, int, float]]:
    """Sort panels top-to-bottom by row band, then right-to-left within each row."""
    if not boxes:
        return []
    by_y = sorted(boxes, key=lambda b: (b[1], -(b[0] + b[2])))
    rows: List[List[Tuple[int, int, int, int, float]]] = []
    for box in by_y:
        _, y1, _, y2, _ = box
        cy = 0.5 * (y1 + y2)
        h = max(1, y2 - y1)
        placed = False
        for row in rows:
            ry1 = min(r[1] for r in row)
            ry2 = max(r[3] for r in row)
            rcy = 0.5 * (ry1 + ry2)
            overlap = max(0, min(y2, ry2) - max(y1, ry1))
            min_h = max(1, min(h, ry2 - ry1))
            if overlap / float(min_h) > 0.45 or abs(cy - rcy) < 0.35 * min_h:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])
    rows.sort(key=lambda r: min(b[1] for b in r))
    ordered: List[Tuple[int, int, int, int, float]] = []
    for row in rows:
        row.sort(key=lambda b: -b[2])
        ordered.extend(row)
    return ordered


def _match_class_ids(names: Dict[int, str], keywords: Tuple[str, ...]) -> List[int]:
    matched: List[int] = []
    for idx, label in names.items():
        low = str(label).lower()
        if any(kw in low for kw in keywords):
            matched.append(int(idx))
    return matched


class MangaPanelAndBubbleDetector:
    """Detects manga panels and full speech-bubble/text segmentation masks."""

    def __init__(self) -> None:
        self.manga109_model = None
        self.panel_fallback_model = None
        self.bubble_model = None
        self.manga109_panel_ids: List[int] = []
        self.manga109_bubble_ids: List[int] = []
        self.fallback_panel_ids: List[int] = []
        self.bubble_class_ids: List[int] = []
        self._load_attempted = False

    def _ensure_loaded(self) -> None:
        if self._load_attempted:
            return
        self._load_attempted = True
        from ultralytics import YOLO

        try:
            m109_path = _hf_download(MANGA109_REPO, MANGA109_FILE, "manga109_seg")
            self.manga109_model = YOLO(str(m109_path))
            names = self.manga109_model.names or {}
            logger.info("Loaded Manga109 model classes: %s", names)
            self.manga109_panel_ids = _match_class_ids(names, ("frame", "panel"))
            self.manga109_bubble_ids = _match_class_ids(
                names, ("balloon", "bubble", "text", "speech", "dialog")
            )
            logger.info(
                "Manga109 panel_ids=%s, bubble_ids=%s",
                self.manga109_panel_ids,
                self.manga109_bubble_ids,
            )
        except Exception as exc:
            logger.warning("Failed to load Manga109 model: %s", exc)
            self.manga109_model = None

        try:
            fb_path = _hf_download(PANEL_FALLBACK_REPO, PANEL_FALLBACK_FILE, "panel_fallback")
            self.panel_fallback_model = YOLO(str(fb_path))
            names = self.panel_fallback_model.names or {}
            logger.info("Loaded fallback panel model classes: %s", names)
            self.fallback_panel_ids = _match_class_ids(names, ("panel", "frame"))
            if not self.fallback_panel_ids and len(names) == 1:
                self.fallback_panel_ids = list(names.keys())
        except Exception as exc:
            logger.warning("Failed to load fallback panel model: %s", exc)
            self.panel_fallback_model = None

        try:
            bub_path = _hf_download(BUBBLE_REPO, BUBBLE_FILE, "bubble_seg")
            self.bubble_model = YOLO(str(bub_path))
            names = self.bubble_model.names or {}
            logger.info("Loaded speech-bubble model classes: %s", names)
            self.bubble_class_ids = _match_class_ids(
                names, ("bubble", "balloon", "speech", "text")
            )
            if not self.bubble_class_ids:
                self.bubble_class_ids = list(names.keys())
        except Exception as exc:
            logger.warning("Failed to load speech-bubble model: %s", exc)
            self.bubble_model = None

    def _run_panel_model(
        self,
        model: Any,
        img_bgr: np.ndarray,
        class_ids: List[int],
        conf: float,
    ) -> List[Tuple[int, int, int, int, float]]:
        h, w = img_bgr.shape[:2]
        results = model.predict(img_bgr, conf=conf, verbose=False)
        boxes: List[Tuple[int, int, int, int, float]] = []
        for res in results:
            if res.boxes is None:
                continue
            xyxy = res.boxes.xyxy.cpu().numpy()
            confs = res.boxes.conf.cpu().numpy()
            clss = res.boxes.cls.cpu().numpy().astype(int)
            for (x1, y1, x2, y2), score, cid in zip(xyxy, confs, clss):
                if class_ids and cid not in class_ids:
                    continue
                bx1 = max(0, min(w - 1, int(round(x1))))
                by1 = max(0, min(h - 1, int(round(y1))))
                bx2 = max(0, min(w, int(round(x2))))
                by2 = max(0, min(h, int(round(y2))))
                if bx2 > bx1 and by2 > by1:
                    boxes.append((bx1, by1, bx2, by2, float(score)))
        return boxes

    def detect_panels(
        self,
        img_bgr: np.ndarray,
        min_side: int = 320,
        conf: float = 0.35,
    ) -> List[Tuple[int, int, int, int]]:
        """Detect manga panels and return deduplicated boxes in reading order."""
        self._ensure_loaded()
        raw_boxes: List[Tuple[int, int, int, int, float]] = []

        if self.manga109_model is not None and self.manga109_panel_ids:
            try:
                raw_boxes = self._run_panel_model(
                    self.manga109_model, img_bgr, self.manga109_panel_ids, conf
                )
            except Exception as exc:
                logger.warning("Manga109 panel inference failed: %s", exc)

        if not raw_boxes and self.panel_fallback_model is not None:
            try:
                raw_boxes = self._run_panel_model(
                    self.panel_fallback_model, img_bgr, self.fallback_panel_ids, conf
                )
            except Exception as exc:
                logger.warning("Fallback panel inference failed: %s", exc)

        deduped = _dedup_boxes(raw_boxes, iou_thresh=0.75)
        filtered = [
            b for b in deduped if (b[2] - b[0]) >= min_side and (b[3] - b[1]) >= min_side
        ]
        if not filtered and deduped:
            h, w = img_bgr.shape[:2]
            relax = max(120, min(min_side, int(min(h, w) * 0.25)))
            filtered = [
                b for b in deduped if (b[2] - b[0]) >= relax and (b[3] - b[1]) >= relax
            ]

        ordered = _sort_manga_reading_order(filtered)
        return [(x1, y1, x2, y2) for x1, y1, x2, y2, _ in ordered]

    def _collect_masks(
        self,
        model: Any,
        panel_bgr: np.ndarray,
        class_ids: List[int],
        conf: float,
    ) -> np.ndarray:
        h, w = panel_bgr.shape[:2]
        mask = np.zeros((h, w), dtype=np.uint8)
        if model is None:
            return mask
        results = model.predict(panel_bgr, conf=conf, verbose=False)
        for res in results:
            if res.boxes is None:
                continue
            clss = res.boxes.cls.cpu().numpy().astype(int)
            has_masks = res.masks is not None and res.masks.data is not None
            xyxy = res.boxes.xyxy.cpu().numpy()
            if has_masks:
                mask_data = res.masks.data.cpu().numpy()
                for idx, cid in enumerate(clss):
                    if class_ids and cid not in class_ids:
                        continue
                    m = mask_data[idx]
                    if m.shape[0] != h or m.shape[1] != w:
                        m = cv2.resize(m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
                    mask[m > 0.4] = 255
            else:
                for (x1, y1, x2, y2), cid in zip(xyxy, clss):
                    if class_ids and cid not in class_ids:
                        continue
                    bx1, by1 = max(0, int(round(x1))), max(0, int(round(y1)))
                    bx2, by2 = min(w, int(round(x2))), min(h, int(round(y2)))
                    if bx2 > bx1 and by2 > by1:
                        mask[by1:by2, bx1:bx2] = 255
        return mask

    def detect_bubble_mask(
        self,
        panel_bgr: np.ndarray,
        conf: float = 0.25,
        dilation: int = 8,
    ) -> Tuple[np.ndarray, float]:
        """Return dilated union binary mask (0/255) of speech bubbles & text and ratio."""
        self._ensure_loaded()
        h, w = panel_bgr.shape[:2]
        combined = np.zeros((h, w), dtype=np.uint8)

        if self.bubble_model is not None:
            try:
                m_bub = self._collect_masks(
                    self.bubble_model, panel_bgr, self.bubble_class_ids, conf
                )
                combined = cv2.bitwise_or(combined, m_bub)
            except Exception as exc:
                logger.warning("Bubble segmentation failed: %s", exc)

        if self.manga109_model is not None and self.manga109_bubble_ids:
            try:
                m_m109 = self._collect_masks(
                    self.manga109_model, panel_bgr, self.manga109_bubble_ids, conf
                )
                combined = cv2.bitwise_or(combined, m_m109)
            except Exception as exc:
                logger.warning("Manga109 balloon/text segmentation failed: %s", exc)

        if np.any(combined) and dilation > 0:
            ksize = int(dilation) * 2 + 1
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
            combined = cv2.dilate(combined, kernel, iterations=1)

        ratio = float(np.count_nonzero(combined)) / float(max(1, combined.size))
        return combined, ratio


# ---------------------------------------------------------------------------
# WD14 Auto-Tagger (ONNX)
# ---------------------------------------------------------------------------


class WD14Tagger:
    """SmilingWolf/wd-swinv2-tagger-v3 ONNX tagger with Style-LoRA tag cleanup."""

    def __init__(self) -> None:
        self.session = None
        self.input_name: str = ""
        self.tag_names: List[str] = []
        self.tag_categories: List[int] = []
        self.providers: List[str] = []

    def _ensure_loaded(self) -> None:
        if self.session is not None:
            return
        import onnxruntime as ort

        model_path = _hf_download(WD14_REPO, WD14_MODEL_FILE, "wd14_swinv2_v3")
        tags_path = _hf_download(WD14_REPO, WD14_TAGS_FILE, "wd14_swinv2_v3")

        names: List[str] = []
        cats: List[int] = []
        with open(tags_path, "r", encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                names.append(row["name"].strip())
                cats.append(int(row["category"]))
        self.tag_names = names
        self.tag_categories = cats

        available = ort.get_available_providers()
        preferred = [
            p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in available
        ]
        if not preferred:
            preferred = available
        try:
            self.session = ort.InferenceSession(str(model_path), providers=preferred)
        except Exception as exc:
            logger.warning("ONNX GPU init failed (%s), retrying with CPUExecutionProvider", exc)
            self.session = ort.InferenceSession(
                str(model_path), providers=["CPUExecutionProvider"]
            )
        self.providers = self.session.get_providers()
        self.input_name = self.session.get_inputs()[0].name
        logger.info("Loaded WD14 tagger with providers: %s", self.providers)

    @staticmethod
    def _preprocess_bgr(img_bgr: np.ndarray, size: int = 448) -> np.ndarray:
        """Pad to square with white (255,255,255), resize to 448x448, keep BGR float32 [0,255]."""
        h, w = img_bgr.shape[:2]
        side = max(h, w)
        canvas = np.full((side, side, 3), 255, dtype=np.uint8)
        y_off = (side - h) // 2
        x_off = (side - w) // 2
        canvas[y_off : y_off + h, x_off : x_off + w] = img_bgr
        interp = cv2.INTER_AREA if side > size else cv2.INTER_CUBIC
        resized = cv2.resize(canvas, (size, size), interpolation=interp)
        return np.expand_dims(resized.astype(np.float32), axis=0)

    def tag_image(
        self,
        img_bgr: np.ndarray,
        threshold: float = 0.35,
        trigger_word: str = "",
        keep_monochrome_tags: bool = True,
    ) -> str:
        self._ensure_loaded()
        inp = self._preprocess_bgr(img_bgr, size=448)
        probs = self.session.run(None, {self.input_name: inp})[0][0]

        scored: List[Tuple[str, float]] = []
        for name, cat, prob in zip(self.tag_names, self.tag_categories, probs):
            if cat != 0:
                continue
            p = float(prob)
            if p < threshold:
                continue
            clean = name.replace("_", " ").strip().lower()
            if clean in STYLE_ARTIFACT_STRIP_TAGS:
                continue
            if not keep_monochrome_tags and clean in MONOCHROME_TAGS:
                continue
            scored.append((clean, p))

        scored.sort(key=lambda item: item[1], reverse=True)
        tags: List[str] = []
        tw = trigger_word.strip()
        if tw:
            tags.append(tw)
        seen = {t.lower() for t in tags}
        for clean, _ in scored:
            if clean not in seen:
                tags.append(clean)
                seen.add(clean)
        return ", ".join(tags)


# ---------------------------------------------------------------------------
# Singleton getters
# ---------------------------------------------------------------------------


def get_inpainter() -> BigLamaInpainter:
    global _CACHED_INPAINTER
    with _MODEL_LOCK:
        if _CACHED_INPAINTER is None:
            _CACHED_INPAINTER = BigLamaInpainter()
        return _CACHED_INPAINTER


def get_detector() -> MangaPanelAndBubbleDetector:
    global _CACHED_DETECTOR
    with _MODEL_LOCK:
        if _CACHED_DETECTOR is None:
            _CACHED_DETECTOR = MangaPanelAndBubbleDetector()
        return _CACHED_DETECTOR


def get_tagger() -> WD14Tagger:
    global _CACHED_TAGGER
    with _MODEL_LOCK:
        if _CACHED_TAGGER is None:
            _CACHED_TAGGER = WD14Tagger()
        return _CACHED_TAGGER


# ---------------------------------------------------------------------------
# Pipeline Operations
# ---------------------------------------------------------------------------


def process_page(
    project_name: str,
    page_path: str | Path,
    min_side: int = 320,
    max_bubble_ratio: float = 0.22,
    dilation: int = 8,
    panel_conf: float = 0.35,
    bubble_conf: float = 0.25,
    page_key: Optional[str] = None,
    skip_heavy_inpaint: bool = True,
    drop_heavy_panels: bool = False,
    filter_blank_panels: bool = True,
    existing_dhashes: Optional[List[int]] = None,
    dedup_enabled: bool = True,
    dedup_hamming_thresh: int = 6,
    page_counters: Optional[Dict[str, int]] = None,
) -> List[Dict[str, Any]]:
    """Process one raw manga page into panel entries saved inside the project workspace."""
    dirs = ensure_project_dirs(project_name)
    src = Path(page_path)
    key = page_key or src.name
    img_bgr = read_image_bgr(src)

    detector = get_detector()
    inpainter = get_inpainter()

    boxes = detector.detect_panels(img_bgr, min_side=min_side, conf=panel_conf)
    if not boxes:
        logger.warning("No panels found in %s; keeping full page as fallback panel.", key)
        h, w = img_bgr.shape[:2]
        boxes = [(0, 0, w, h)]

    stem = _make_page_stem(key)
    entries: List[Dict[str, Any]] = []
    if page_counters is None:
        page_counters = {"skipped_blank": 0, "skipped_dup": 0, "skipped_heavy": 0}

    for idx, (x1, y1, x2, y2) in enumerate(boxes, start=1):
        panel_bgr = img_bgr[y1:y2, x1:x2].copy()

        # 1. Blank / low-detail panel rejection
        metrics = compute_detail_metrics(panel_bgr)
        if filter_blank_panels and metrics["is_blank"]:
            page_counters["skipped_blank"] = page_counters.get("skipped_blank", 0) + 1
            continue

        # 2. Perceptual dHash deduplication
        dhash_hex = compute_dhash_hex(panel_bgr)
        dhash_int = int(dhash_hex, 16)
        if dedup_enabled and existing_dhashes is not None:
            is_dup = any(
                (dhash_int ^ prev_h).bit_count() <= dedup_hamming_thresh
                for prev_h in existing_dhashes
            )
            if is_dup:
                page_counters["skipped_dup"] = page_counters.get("skipped_dup", 0) + 1
                continue

        # 3. Bubble & text segmentation
        mask_u8, bubble_ratio = detector.detect_bubble_mask(
            panel_bgr, conf=bubble_conf, dilation=dilation
        )

        # 4. Quality Gate (+ Fast Gold-First skip or drop for heavy bubbles)
        mask_file = ""
        if bubble_ratio == 0.0:
            tier = "gold"
            status = "approved"
            clean_bgr = panel_bgr
            inpaint_backend = "none"
        elif bubble_ratio <= max_bubble_ratio:
            tier = "cleaned"
            status = "approved"
            clean_bgr, inpaint_backend = inpainter.inpaint(panel_bgr, mask_u8)
            mask_file = f"{stem}_p{idx:02d}.png"
        else:
            if drop_heavy_panels:
                page_counters["skipped_heavy"] = page_counters.get("skipped_heavy", 0) + 1
                continue
            tier = "review"
            status = "pending"
            mask_file = f"{stem}_p{idx:02d}.png"
            if skip_heavy_inpaint:
                clean_bgr = panel_bgr
                inpaint_backend = "skipped"
            else:
                clean_bgr, inpaint_backend = inpainter.inpaint(panel_bgr, mask_u8)

        panel_id = f"{stem}_p{idx:02d}"
        before_file = f"{panel_id}.png"
        clean_file = f"{panel_id}.png"

        write_image_png(dirs["before"] / before_file, panel_bgr)
        write_image_png(dirs["clean"] / clean_file, clean_bgr)
        if mask_file:
            write_image_png(dirs["mask"] / mask_file, mask_u8)

        if existing_dhashes is not None:
            existing_dhashes.append(dhash_int)

        ph, pw = clean_bgr.shape[:2]
        q_score = compute_quality_score(pw, ph, bubble_ratio, metrics["edge_density"])

        entries.append(
            {
                "id": panel_id,
                "source_page": src.name,
                "page_key": key,
                "panel_index": idx,
                "box": [x1, y1, x2, y2],
                "width": pw,
                "height": ph,
                "bubble_ratio": round(bubble_ratio, 4),
                "edge_density": metrics["edge_density"],
                "quality_score": q_score,
                "dhash": dhash_hex,
                "tier": tier,
                "status": status,
                "inpaint_backend": inpaint_backend,
                "before_file": before_file,
                "clean_file": clean_file,
                "mask_file": mask_file,
                "caption": "",
                "cropped": False,
                "manual_inpainted": False,
            }
        )

    return entries


def _clear_cuda_cache() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def process_project(
    project_name: str,
    min_side: int = 320,
    max_bubble_ratio: float = 0.22,
    dilation: int = 8,
    panel_conf: float = 0.35,
    bubble_conf: float = 0.25,
    source_folder: str = "",
    recursive: bool = True,
    resume: bool = True,
    skip_heavy_inpaint: bool = True,
    drop_heavy_panels: bool = False,
    filter_blank_panels: bool = True,
    dedup_enabled: bool = True,
    dedup_hamming_thresh: int = 6,
    checkpoint_every: int = 10,
    stop_event: Optional[threading.Event] = None,
    progress_cb: Optional[Callable[[Any], None]] = None,
) -> Dict[str, Any]:
    """Process all pages in a project (or zero-copy external folder) with checkpoint/resume."""
    safe = sanitize_project_name(project_name)
    dirs = ensure_project_dirs(safe)
    manifest = load_manifest(safe)

    eff_folder = (
        source_folder.strip().strip('"')
        if source_folder is not None and source_folder.strip() != ""
        else (manifest["settings"].get("source_folder") or "")
    )
    manifest["settings"].update(
        {
            "min_side": int(min_side),
            "max_bubble_ratio": float(max_bubble_ratio),
            "dilation": int(dilation),
            "panel_conf": float(panel_conf),
            "bubble_conf": float(bubble_conf),
            "source_folder": eff_folder,
            "recursive_scan": bool(recursive),
            "skip_heavy_inpaint": bool(skip_heavy_inpaint),
            "drop_heavy_panels": bool(drop_heavy_panels),
            "filter_blank_panels": bool(filter_blank_panels),
            "dedup_enabled": bool(dedup_enabled),
            "dedup_hamming_thresh": int(dedup_hamming_thresh),
        }
    )

    pages = get_project_source_pages(safe, source_folder=eff_folder, recursive=recursive)
    total_pages = len(pages)

    if resume:
        all_panels: List[Dict[str, Any]] = list(manifest.get("panels", []))
        processed_set = set(manifest.get("processed_pages", []))
        failed_pages: List[Dict[str, str]] = list(manifest.get("failed_pages", []))
        run_stats: Dict[str, int] = dict(DEFAULT_RUN_STATS)
        run_stats.update(manifest.get("run_stats") or {})
        used_ids = {p["id"] for p in all_panels if "id" in p}
        existing_dhashes: List[int] = [
            int(p["dhash"], 16) for p in all_panels if p.get("dhash")
        ]
    else:
        all_panels = []
        processed_set = set()
        failed_pages = []
        run_stats = dict(DEFAULT_RUN_STATS)
        used_ids = set()
        existing_dhashes = []
        # Remove old failed/processed lists in manifest immediately
        manifest["panels"] = []
        manifest["processed_pages"] = []
        manifest["failed_pages"] = []
        manifest["run_stats"] = dict(run_stats)
        save_manifest(safe, manifest)

    gold_count = sum(1 for p in all_panels if p.get("tier") == "gold")
    newly_processed = 0
    stopped = False

    def _checkpoint() -> None:
        manifest["panels"] = all_panels
        manifest["processed_pages"] = sorted(processed_set)
        manifest["failed_pages"] = failed_pages
        manifest["run_stats"] = run_stats
        manifest["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        save_manifest(safe, manifest)

    def _emit(current_done: int, filename: str, is_stopped: bool = False) -> None:
        if not progress_cb:
            return
        payload = {
            "current": current_done,
            "total": total_pages,
            "newly_processed": newly_processed,
            "filename": filename,
            "panels_found": len(all_panels),
            "gold_found": gold_count,
            "skipped_blank": run_stats.get("skipped_blank", 0),
            "skipped_dup": run_stats.get("skipped_dup", 0),
            "skipped_heavy": run_stats.get("skipped_heavy", 0),
            "failed_pages": len(failed_pages),
            "stopped": is_stopped,
        }
        try:
            progress_cb(payload)
        except TypeError:
            # Support legacy 4-arg callbacks if called externally
            progress_cb(current_done, total_pages, filename, len(all_panels))  # type: ignore[misc]

    for idx, (page_key, page_path) in enumerate(pages, start=1):
        if stop_event is not None and stop_event.is_set():
            stopped = True
            _emit(len(processed_set), f"หยุดชั่วคราวก่อนหน้า {page_key}", is_stopped=True)
            break

        if page_key in processed_set:
            continue

        _emit(len(processed_set), page_key)
        page_counters = {"skipped_blank": 0, "skipped_dup": 0, "skipped_heavy": 0}
        try:
            page_entries = process_page(
                safe,
                page_path,
                min_side=min_side,
                max_bubble_ratio=max_bubble_ratio,
                dilation=dilation,
                panel_conf=panel_conf,
                bubble_conf=bubble_conf,
                page_key=page_key,
                skip_heavy_inpaint=skip_heavy_inpaint,
                drop_heavy_panels=drop_heavy_panels,
                filter_blank_panels=filter_blank_panels,
                existing_dhashes=existing_dhashes,
                dedup_enabled=dedup_enabled,
                dedup_hamming_thresh=dedup_hamming_thresh,
                page_counters=page_counters,
            )
            for entry in page_entries:
                base_id = entry["id"]
                if base_id in used_ids:
                    suffix = 2
                    while f"{base_id}_{suffix}" in used_ids:
                        suffix += 1
                    new_id = f"{base_id}_{suffix}"
                    for folder_key, file_key in (
                        ("before", "before_file"),
                        ("clean", "clean_file"),
                        ("mask", "mask_file"),
                    ):
                        old_name = entry.get(file_key) or ""
                        if not old_name:
                            continue
                        old_p = dirs[folder_key] / old_name
                        new_name = f"{new_id}.png"
                        new_p = dirs[folder_key] / new_name
                        if old_p.exists():
                            old_p.replace(new_p)
                        entry[file_key] = new_name
                    entry["id"] = new_id
                used_ids.add(entry["id"])
                all_panels.append(entry)
                if entry.get("tier") == "gold":
                    gold_count += 1

            for k, v in page_counters.items():
                run_stats[k] = run_stats.get(k, 0) + v
        except Exception as exc:
            logger.warning("Failed processing page %s: %s", page_key, exc)
            failed_pages.append({"page": page_key, "error": str(exc)[:300]})

        processed_set.add(page_key)
        newly_processed += 1
        _emit(len(processed_set), page_key)

        if checkpoint_every > 0 and newly_processed % checkpoint_every == 0:
            _checkpoint()
        if newly_processed % 50 == 0:
            _clear_cuda_cache()

    _checkpoint()
    if newly_processed > 0:
        _clear_cuda_cache()
    if stopped:
        manifest["stopped"] = True
    return manifest


def _find_panel(manifest: Dict[str, Any], panel_id: str) -> Dict[str, Any]:
    for panel in manifest.get("panels", []):
        if panel.get("id") == panel_id:
            return panel
    raise KeyError(f"Panel not found: {panel_id}")


def query_panels(
    project_name: str,
    filter_name: str = "all",
    sort_by: str = "reading",
    page: int = 1,
    page_size: int = 60,
    search: str = "",
) -> Dict[str, Any]:
    """Return a filtered, sorted, paginated slice of project panels for the Web UI."""
    safe = sanitize_project_name(project_name)
    dirs = ensure_project_dirs(safe)
    manifest = load_manifest(safe)
    all_panels = manifest.get("panels", [])
    stats = compute_stats(all_panels)

    # Filter
    q = (search or "").strip().lower()
    items: List[Dict[str, Any]] = []
    for p in all_panels:
        if filter_name in ("gold", "cleaned", "review"):
            if p.get("tier") != filter_name:
                continue
        elif filter_name in ("approved", "pending", "rejected"):
            if p.get("status") != filter_name:
                continue
        elif filter_name == "inpaint_skipped":
            if p.get("inpaint_backend") != "skipped":
                continue
        if q:
            hay = f"{p.get('id', '')} {p.get('source_page', '')} {p.get('page_key', '')} {p.get('caption', '')}".lower()
            if q not in hay:
                continue
        items.append(p)

    # Sort
    if sort_by == "score_desc":
        items.sort(key=lambda p: _panel_score(p), reverse=True)
    elif sort_by == "bubble_asc":
        items.sort(key=lambda p: (float(p.get("bubble_ratio", 0.0)), -_panel_score(p)))
    elif sort_by == "res_desc":
        items.sort(
            key=lambda p: int(p.get("width", 0)) * int(p.get("height", 0)),
            reverse=True,
        )
    # "reading" preserves insertion order

    page_size = max(1, min(240, int(page_size)))
    total_filtered = len(items)
    total_pages = max(1, (total_filtered + page_size - 1) // page_size)
    page = max(1, min(total_pages, int(page)))
    start = (page - 1) * page_size
    end = start + page_size

    raw_count = sum(
        1 for p in dirs["raw"].iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    )

    # Ensure every returned panel has quality_score for UI display
    sliced: List[Dict[str, Any]] = []
    for p in items[start:end]:
        if p.get("quality_score") is None:
            p = {**p, "quality_score": _panel_score(p)}
        sliced.append(p)

    return {
        "project": safe,
        "panels": sliced,
        "page": page,
        "page_size": page_size,
        "total_filtered": total_filtered,
        "total_pages": total_pages,
        "stats": stats,
        "settings": manifest.get("settings", {}),
        "raw_count": raw_count,
        "processed_pages_count": len(manifest.get("processed_pages", [])),
        "failed_pages_count": len(manifest.get("failed_pages", [])),
        "run_stats": manifest.get("run_stats", dict(DEFAULT_RUN_STATS)),
    }


def update_panel_status(
    project_name: str,
    panel_id: str,
    status: Optional[str] = None,
    caption: Optional[str] = None,
) -> Dict[str, Any]:
    manifest = load_manifest(project_name)
    panel = _find_panel(manifest, panel_id)
    if status is not None:
        if status not in ("approved", "pending", "rejected"):
            raise ValueError(f"Invalid status: {status}")
        panel["status"] = status
    if caption is not None:
        panel["caption"] = caption.strip()
    save_manifest(project_name, manifest)
    return panel


def bulk_update_status(
    project_name: str,
    status: str,
    panel_ids: Optional[List[str]] = None,
    filter_name: Optional[str] = None,
) -> Dict[str, Any]:
    """Bulk-update status for explicit panel_ids or all panels matching a filter."""
    if status not in ("approved", "pending", "rejected"):
        raise ValueError(f"Invalid status: {status}")
    manifest = load_manifest(project_name)
    id_set = set(panel_ids) if panel_ids is not None else None
    updated = 0
    for p in manifest.get("panels", []):
        if id_set is not None:
            if p.get("id") not in id_set:
                continue
        elif filter_name and filter_name != "all":
            if filter_name in ("gold", "cleaned", "review"):
                if p.get("tier") != filter_name:
                    continue
            elif filter_name in ("approved", "pending", "rejected"):
                if p.get("status") != filter_name:
                    continue
            elif filter_name == "inpaint_skipped":
                if p.get("inpaint_backend") != "skipped":
                    continue
        p["status"] = status
        updated += 1
    save_manifest(project_name, manifest)
    return {"updated_count": updated, "stats": compute_stats(manifest.get("panels", []))}


def auto_curate_panels(
    project_name: str,
    target_count: int = 300,
    max_bubble_ratio: float = 0.10,
    gold_first: bool = True,
    max_per_page: int = 2,
    min_side: int = 240,
    dedup_thresh: int = 8,
    unselected_status: str = "rejected",
) -> Dict[str, Any]:
    """Select the top N cleanest, sharpest, most diverse panels for Style LoRA training."""
    if unselected_status not in ("rejected", "pending"):
        raise ValueError("unselected_status must be 'rejected' or 'pending'")

    dirs = ensure_project_dirs(project_name)
    manifest = load_manifest(project_name)
    panels = manifest.get("panels", [])

    # Backfill quality_score and dhash (only if missing and file exists)
    eligible: List[Dict[str, Any]] = []
    for p in panels:
        if p.get("quality_score") is None:
            p["quality_score"] = _panel_score(p)
        if not p.get("dhash"):
            cpath = dirs["clean"] / p["clean_file"]
            if cpath.exists():
                try:
                    p["dhash"] = compute_dhash_hex(read_image_bgr(cpath))
                except Exception:
                    pass
        min_dim = min(int(p.get("width", 0)), int(p.get("height", 0)))
        if float(p.get("bubble_ratio", 1.0)) <= max_bubble_ratio and min_dim >= min_side:
            eligible.append(p)

    eligible.sort(
        key=lambda p: (
            1 if (gold_first and p.get("tier") == "gold") else 0,
            float(p.get("quality_score", 0.0)),
        ),
        reverse=True,
    )

    selected_ids: set[str] = set()
    selected_hashes: List[int] = []
    page_counts: Counter[str] = Counter()

    def _try_pick(enforce_page_cap: bool) -> None:
        for p in eligible:
            if len(selected_ids) >= target_count:
                break
            pid = p["id"]
            if pid in selected_ids:
                continue
            pkey = p.get("page_key") or p.get("source_page") or pid
            if enforce_page_cap and max_per_page > 0 and page_counts[pkey] >= max_per_page:
                continue
            dh = p.get("dhash")
            if dh and dedup_thresh >= 0:
                dh_int = int(dh, 16)
                if any((dh_int ^ prev).bit_count() <= dedup_thresh for prev in selected_hashes):
                    continue
                selected_hashes.append(dh_int)
            selected_ids.add(pid)
            page_counts[pkey] += 1

    # Pass 1: maximize diversity across pages
    _try_pick(enforce_page_cap=True)
    # Pass 2: fill remaining budget if needed while still avoiding near-duplicates
    if len(selected_ids) < target_count:
        _try_pick(enforce_page_cap=False)

    gold_sel = 0
    cleaned_sel = 0
    bubble_sum = 0.0
    for p in panels:
        if p["id"] in selected_ids:
            p["status"] = "approved"
            bubble_sum += float(p.get("bubble_ratio", 0.0))
            if p.get("tier") == "gold":
                gold_sel += 1
            else:
                cleaned_sel += 1
        else:
            p["status"] = unselected_status

    save_manifest(project_name, manifest)
    sel_count = len(selected_ids)
    return {
        "selected_count": sel_count,
        "gold_selected": gold_sel,
        "cleaned_selected": cleaned_sel,
        "avg_bubble_ratio": round(bubble_sum / max(1, sel_count), 4),
        "stats": compute_stats(panels),
    }


def crop_panel(
    project_name: str,
    panel_id: str,
    norm_box: Tuple[float, float, float, float],
) -> Dict[str, Any]:
    """Crop clean, before, and mask panel images using normalized [x1, y1, x2, y2]."""
    dirs = ensure_project_dirs(project_name)
    manifest = load_manifest(project_name)
    panel = _find_panel(manifest, panel_id)

    nx1, ny1, nx2, ny2 = [max(0.0, min(1.0, float(v))) for v in norm_box]
    if nx2 <= nx1 or ny2 <= ny1:
        raise ValueError("Invalid crop rectangle")

    for folder_key, file_key in (
        ("clean", "clean_file"),
        ("before", "before_file"),
        ("mask", "mask_file"),
    ):
        fname = panel.get(file_key) or ""
        if not fname:
            continue
        path = dirs[folder_key] / fname
        if not path.exists():
            continue
        img = read_image_bgr(path)
        h, w = img.shape[:2]
        x1 = max(0, min(w - 1, int(round(nx1 * w))))
        y1 = max(0, min(h - 1, int(round(ny1 * h))))
        x2 = max(x1 + 1, min(w, int(round(nx2 * w))))
        y2 = max(y1 + 1, min(h, int(round(ny2 * h))))
        cropped = img[y1:y2, x1:x2]
        write_image_png(path, cropped)
        if folder_key == "clean":
            panel["width"] = int(cropped.shape[1])
            panel["height"] = int(cropped.shape[0])
            panel["dhash"] = compute_dhash_hex(cropped)
            panel["quality_score"] = compute_quality_score(
                panel["width"],
                panel["height"],
                panel.get("bubble_ratio", 0.0),
                panel.get("edge_density", 0.08),
            )

    panel["cropped"] = True
    save_manifest(project_name, manifest)
    return panel


def auto_inpaint_panel(
    project_name: str,
    panel_id: str,
    dilation: int = 8,
    bubble_conf: float = 0.25,
) -> Dict[str, Any]:
    """Run Big-LaMa auto-inpainting on demand for a single panel (e.g. skipped heavy panel)."""
    dirs = ensure_project_dirs(project_name)
    manifest = load_manifest(project_name)
    panel = _find_panel(manifest, panel_id)

    before_path = dirs["before"] / panel["before_file"]
    img_bgr = read_image_bgr(before_path)

    mask_fname = panel.get("mask_file") or ""
    mask_path = dirs["mask"] / mask_fname if mask_fname else None
    if mask_path is not None and mask_path.exists():
        mask_u8 = read_image_bgr(mask_path)
        mask_u8 = cv2.cvtColor(mask_u8, cv2.COLOR_BGR2GRAY)
    else:
        mask_u8, ratio = get_detector().detect_bubble_mask(
            img_bgr, conf=bubble_conf, dilation=dilation
        )
        mask_fname = f"{panel['id']}.png"
        write_image_png(dirs["mask"] / mask_fname, mask_u8)
        panel["mask_file"] = mask_fname
        panel["bubble_ratio"] = round(ratio, 4)

    cleaned_bgr, backend = get_inpainter().inpaint(img_bgr, mask_u8)
    write_image_png(dirs["clean"] / panel["clean_file"], cleaned_bgr)
    panel["inpaint_backend"] = backend
    save_manifest(project_name, manifest)
    return panel


def re_inpaint_panel(
    project_name: str,
    panel_id: str,
    user_mask_u8: np.ndarray,
    use_current_clean: bool = True,
) -> Dict[str, Any]:
    """Re-inpaint a panel using a user-painted mask (255 where user wants erased)."""
    dirs = ensure_project_dirs(project_name)
    manifest = load_manifest(project_name)
    panel = _find_panel(manifest, panel_id)

    base_path = (
        dirs["clean"] / panel["clean_file"]
        if use_current_clean
        else dirs["before"] / panel["before_file"]
    )
    img_bgr = read_image_bgr(base_path)
    h, w = img_bgr.shape[:2]
    if user_mask_u8.ndim == 3:
        user_mask_u8 = cv2.cvtColor(user_mask_u8, cv2.COLOR_BGR2GRAY)
    if user_mask_u8.shape[:2] != (h, w):
        user_mask_u8 = cv2.resize(user_mask_u8, (w, h), interpolation=cv2.INTER_NEAREST)

    cleaned_bgr, backend = get_inpainter().inpaint(img_bgr, user_mask_u8)
    write_image_png(dirs["clean"] / panel["clean_file"], cleaned_bgr)

    panel["manual_inpainted"] = True
    panel["inpaint_backend"] = backend
    save_manifest(project_name, manifest)
    return panel


def autotag_project(
    project_name: str,
    trigger_word: str = "",
    threshold: float = 0.35,
    keep_monochrome_tags: bool = True,
    only_approved: bool = True,
    overwrite: bool = True,
    checkpoint_every: int = 25,
    stop_event: Optional[threading.Event] = None,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> Dict[str, Any]:
    """Run WD14 Tagger on project panels with periodic checkpoints & stop support."""
    dirs = ensure_project_dirs(project_name)
    manifest = load_manifest(project_name)
    manifest["settings"].update(
        {
            "trigger_word": trigger_word.strip(),
            "tag_threshold": float(threshold),
            "keep_monochrome_tags": bool(keep_monochrome_tags),
        }
    )

    tagger = get_tagger()
    targets = [
        p
        for p in manifest.get("panels", [])
        if (not only_approved or p.get("status") == "approved")
        and (overwrite or not (p.get("caption") or "").strip())
    ]

    tagged_count = 0
    stopped = False
    for idx, panel in enumerate(targets, start=1):
        if stop_event is not None and stop_event.is_set():
            stopped = True
            break
        img_path = dirs["clean"] / panel["clean_file"]
        if not img_path.exists():
            continue
        img_bgr = read_image_bgr(img_path)
        panel["caption"] = tagger.tag_image(
            img_bgr,
            threshold=threshold,
            trigger_word=trigger_word,
            keep_monochrome_tags=keep_monochrome_tags,
        )
        tagged_count += 1
        if progress_cb:
            progress_cb(idx, len(targets), panel["id"])
        if checkpoint_every > 0 and tagged_count % checkpoint_every == 0:
            save_manifest(project_name, manifest)

    save_manifest(project_name, manifest)
    return {
        "tagged_count": tagged_count,
        "stopped": stopped,
        "providers": tagger.providers,
    }


def export_dataset(
    project_name: str,
    trigger_word: str = "",
    auto_tag_missing: bool = False,
    threshold: float = 0.35,
    keep_monochrome_tags: bool = True,
) -> Dict[str, Any]:
    """Export all approved panels as .png + .txt pairs and bundle into a Colab-ready ZIP."""
    safe = sanitize_project_name(project_name)
    dirs = ensure_project_dirs(safe)
    manifest = load_manifest(safe)

    if auto_tag_missing:
        autotag_project(
            safe,
            trigger_word=trigger_word or manifest["settings"].get("trigger_word", ""),
            threshold=threshold,
            keep_monochrome_tags=keep_monochrome_tags,
            only_approved=True,
            overwrite=False,
        )
        manifest = load_manifest(safe)

    dataset_dir = dirs["export"] / "dataset"
    if dataset_dir.exists():
        shutil.rmtree(dataset_dir)
    dataset_dir.mkdir(parents=True, exist_ok=True)

    approved = [p for p in manifest.get("panels", []) if p.get("status") == "approved"]
    exported_count = 0
    zip_path = dirs["export"] / f"{safe}_illustrious_dataset.zip"

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, panel in enumerate(approved, start=1):
            src_png = dirs["clean"] / panel["clean_file"]
            if not src_png.exists():
                continue
            out_stem = f"{idx:04d}_{panel['id']}"
            dst_png = dataset_dir / f"{out_stem}.png"
            dst_txt = dataset_dir / f"{out_stem}.txt"
            shutil.copy2(src_png, dst_png)

            caption = (panel.get("caption") or "").strip()
            tw = (trigger_word or manifest["settings"].get("trigger_word", "")).strip()
            if not caption and tw:
                caption = tw
            dst_txt.write_text(caption, encoding="utf-8")

            zf.write(dst_png, arcname=dst_png.name)
            zf.write(dst_txt, arcname=dst_txt.name)
            exported_count += 1

    return {
        "project": safe,
        "exported_count": exported_count,
        "dataset_dir": str(dataset_dir),
        "zip_path": str(zip_path),
        "zip_filename": zip_path.name,
        "zip_size_mb": round(zip_path.stat().st_size / (1024 * 1024), 2) if zip_path.exists() else 0.0,
    }
