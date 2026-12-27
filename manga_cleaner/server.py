"""FastAPI server for the local Manga Dataset Cleaner Web Review UI (1,300+ page scale)."""

from __future__ import annotations

import base64
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from manga_cleaner.pipeline import (
    IMAGE_EXTS,
    PACKAGE_DIR,
    auto_curate_panels,
    auto_inpaint_panel,
    autotag_project,
    bulk_update_status,
    compute_stats,
    create_project,
    crop_panel,
    delete_project,
    ensure_project_dirs,
    export_dataset,
    get_project_source_pages,
    list_projects,
    load_manifest,
    process_project,
    query_panels,
    re_inpaint_panel,
    sanitize_project_name,
    save_manifest,
    scan_source_folder,
    update_panel_status,
)

STATIC_DIR = PACKAGE_DIR / "static"

app = FastAPI(title="Manga Dataset Cleaner", version="2.0.0")

# In-memory background job progress & stop flags per project
_PROGRESS_LOCK = threading.Lock()
_PROGRESS: Dict[str, Dict[str, Any]] = {}
_STOP_EVENTS: Dict[str, threading.Event] = {}


def _set_progress(project: str, payload: Dict[str, Any]) -> None:
    with _PROGRESS_LOCK:
        _PROGRESS[project] = {**payload, "updated_at": time.time()}


def _get_progress(project: str) -> Dict[str, Any]:
    with _PROGRESS_LOCK:
        return dict(
            _PROGRESS.get(
                project,
                {
                    "running": False,
                    "task": "idle",
                    "current": 0,
                    "total": 0,
                    "message": "พร้อมทำงาน",
                    "panels_found": 0,
                    "gold_found": 0,
                    "skipped_blank": 0,
                    "skipped_dup": 0,
                    "skipped_heavy": 0,
                    "failed_pages": 0,
                    "pages_per_sec": 0.0,
                    "eta_seconds": None,
                    "stopped": False,
                    "error": None,
                },
            )
        )


def _new_stop_event(project: str) -> threading.Event:
    with _PROGRESS_LOCK:
        ev = threading.Event()
        _STOP_EVENTS[project] = ev
        return ev


def _trigger_stop(project: str) -> bool:
    with _PROGRESS_LOCK:
        ev = _STOP_EVENTS.get(project)
        if ev is not None:
            ev.set()
            return True
        return False


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------


class CreateProjectBody(BaseModel):
    name: str


class ImportFolderBody(BaseModel):
    folder_path: str


class ScanFolderBody(BaseModel):
    folder_path: str
    recursive: bool = True


class ProcessBody(BaseModel):
    min_side: int = 240
    max_bubble_ratio: float = 0.22
    dilation: int = 8
    panel_conf: float = 0.35
    bubble_conf: float = 0.25
    source_folder: str = ""
    recursive: bool = True
    resume: bool = True
    skip_heavy_inpaint: bool = True
    drop_heavy_panels: bool = False
    filter_blank_panels: bool = True
    dedup_enabled: bool = True
    dedup_hamming_thresh: int = 6
    checkpoint_every: int = 10


class PanelStatusBody(BaseModel):
    status: Optional[str] = None
    caption: Optional[str] = None


class BulkStatusBody(BaseModel):
    status: str
    panel_ids: Optional[List[str]] = None
    filter_name: Optional[str] = None


class AutoCurateBody(BaseModel):
    target_count: int = 300
    max_bubble_ratio: float = 0.10
    gold_first: bool = True
    max_per_page: int = 2
    min_side: int = 240
    dedup_thresh: int = 8
    unselected_status: str = "rejected"


class PanelCropBody(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class PanelReinpaintBody(BaseModel):
    mask_data_url: str
    use_current_clean: bool = True


class PanelAutoInpaintBody(BaseModel):
    dilation: int = 8
    bubble_conf: float = 0.25


class AutotagBody(BaseModel):
    trigger_word: str = ""
    threshold: float = 0.35
    keep_monochrome_tags: bool = True
    only_approved: bool = True
    overwrite: bool = True


class ExportBody(BaseModel):
    trigger_word: str = ""
    auto_tag_missing: bool = False
    threshold: float = 0.35
    keep_monochrome_tags: bool = True


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.get("/")
def serve_index() -> FileResponse:
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="UI index.html not found")
    return FileResponse(str(index_path), headers={"Cache-Control": "no-store"})


@app.get("/api/projects")
def api_list_projects() -> Dict[str, Any]:
    return {"projects": list_projects()}


@app.post("/api/projects")
def api_create_project(body: CreateProjectBody) -> Dict[str, Any]:
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Project name is required")
    return create_project(body.name)


@app.delete("/api/projects/{name}")
def api_delete_project(name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    if _get_progress(safe).get("running"):
        raise HTTPException(
            status_code=409,
            detail="กรุณาหยุดงานที่กำลังรันอยู่ก่อนลบโปรเจกต์",
        )
    try:
        res = delete_project(safe)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    with _PROGRESS_LOCK:
        _PROGRESS.pop(safe, None)
        _STOP_EVENTS.pop(safe, None)
    return res


@app.post("/api/projects/{name}/upload")
async def api_upload_pages(name: str, files: List[UploadFile] = File(...)) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    dirs = ensure_project_dirs(safe)
    if not dirs["manifest"].exists():
        create_project(safe)

    saved: List[str] = []
    skipped: List[str] = []
    for f in files:
        filename = Path(f.filename or "page.png").name
        ext = Path(filename).suffix.lower()
        if ext not in IMAGE_EXTS:
            skipped.append(filename)
            continue
        dest = dirs["raw"] / filename
        if dest.exists():
            stem = dest.stem
            counter = 2
            while (dirs["raw"] / f"{stem}_{counter}{ext}").exists():
                counter += 1
            dest = dirs["raw"] / f"{stem}_{counter}{ext}"
        content = await f.read()
        dest.write_bytes(content)
        saved.append(dest.name)

    return {"project": safe, "saved_count": len(saved), "saved": saved, "skipped": skipped}


@app.post("/api/projects/{name}/import-folder")
def api_import_folder(name: str, body: ImportFolderBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    dirs = ensure_project_dirs(safe)
    if not dirs["manifest"].exists():
        create_project(safe)

    src_dir = Path(body.folder_path.strip().strip('"'))
    if not src_dir.exists() or not src_dir.is_dir():
        raise HTTPException(status_code=400, detail=f"Folder not found: {src_dir}")

    copied = 0
    for item in sorted(src_dir.iterdir()):
        if not item.is_file() or item.suffix.lower() not in IMAGE_EXTS:
            continue
        dest = dirs["raw"] / item.name
        if dest.exists():
            stem, ext = dest.stem, dest.suffix
            counter = 2
            while (dirs["raw"] / f"{stem}_{counter}{ext}").exists():
                counter += 1
            dest = dirs["raw"] / f"{stem}_{counter}{ext}"
        shutil.copy2(item, dest)
        copied += 1

    return {"project": safe, "imported_count": copied}


@app.post("/api/projects/{name}/scan-folder")
def api_scan_folder(name: str, body: ScanFolderBody) -> Dict[str, Any]:
    """Zero-copy recursive folder scan persisted to project settings."""
    safe = sanitize_project_name(name)
    manifest = load_manifest(safe)
    cleaned_path = body.folder_path.strip().strip('"')
    try:
        items = scan_source_folder(cleaned_path, recursive=body.recursive)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    manifest["settings"]["source_folder"] = cleaned_path
    manifest["settings"]["recursive_scan"] = bool(body.recursive)
    save_manifest(safe, manifest)

    return {
        "project": safe,
        "folder_path": cleaned_path,
        "recursive": bool(body.recursive),
        "total_files": len(items),
        "sample_files": [rel for rel, _ in items[:8]],
        "processed_pages_count": len(manifest.get("processed_pages", [])),
    }


@app.post("/api/projects/{name}/stop")
def api_stop_job(name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    signaled = _trigger_stop(safe)
    if signaled:
        pr = _get_progress(safe)
        pr["message"] = "กำลังหยุดชั่วคราวและเซฟจุดค้างไว้..."
        _set_progress(safe, pr)
    return {"stopping": signaled, "project": safe}


@app.post("/api/projects/{name}/process")
def api_start_process(name: str, body: ProcessBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    manifest = load_manifest(safe)

    current = _get_progress(safe)
    if current.get("running"):
        raise HTTPException(status_code=409, detail="A job is already running for this project")

    eff_folder = body.source_folder.strip().strip('"') or (
        manifest.get("settings", {}).get("source_folder") or ""
    )
    try:
        source_pages = get_project_source_pages(
            safe, source_folder=eff_folder, recursive=body.recursive
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not source_pages:
        raise HTTPException(
            status_code=400,
            detail="ยังไม่มีภาพต้นฉบับ (กรุณาสแกนโฟลเดอร์ หรืออัปโหลดภาพเข้า raw/ ก่อน)",
        )

    stop_ev = _new_stop_event(safe)
    t_start = time.time()

    _set_progress(
        safe,
        {
            "running": True,
            "task": "clean",
            "current": len(manifest.get("processed_pages", [])) if body.resume else 0,
            "total": len(source_pages),
            "message": "กำลังโหลดโมเดล AI...",
            "panels_found": len(manifest.get("panels", [])) if body.resume else 0,
            "gold_found": 0,
            "skipped_blank": 0,
            "skipped_dup": 0,
            "skipped_heavy": 0,
            "failed_pages": 0,
            "pages_per_sec": 0.0,
            "eta_seconds": None,
            "stopped": False,
            "error": None,
        },
    )

    def _worker() -> None:
        try:
            def _cb(info: Dict[str, Any]) -> None:
                done = int(info["current"])
                total = max(1, int(info["total"]))
                newly = int(info.get("newly_processed", 0))
                elapsed = max(0.001, time.time() - t_start)
                pps = round(newly / elapsed, 2) if newly > 0 else 0.0
                rem = max(0, total - done)
                eta = int(round(rem / pps)) if pps > 0 else None
                _set_progress(
                    safe,
                    {
                        "running": True,
                        "task": "clean",
                        "current": done,
                        "total": total,
                        "message": f"กำลังประมวลผล ({done}/{total}): {info['filename']}",
                        "panels_found": info["panels_found"],
                        "gold_found": info["gold_found"],
                        "skipped_blank": info["skipped_blank"],
                        "skipped_dup": info["skipped_dup"],
                        "skipped_heavy": info["skipped_heavy"],
                        "failed_pages": info["failed_pages"],
                        "pages_per_sec": pps,
                        "eta_seconds": eta,
                        "stopped": bool(info.get("stopped")),
                        "error": None,
                    },
                )

            out_manifest = process_project(
                safe,
                min_side=body.min_side,
                max_bubble_ratio=body.max_bubble_ratio,
                dilation=body.dilation,
                panel_conf=body.panel_conf,
                bubble_conf=body.bubble_conf,
                source_folder=eff_folder,
                recursive=body.recursive,
                resume=body.resume,
                skip_heavy_inpaint=body.skip_heavy_inpaint,
                drop_heavy_panels=body.drop_heavy_panels,
                filter_blank_panels=body.filter_blank_panels,
                dedup_enabled=body.dedup_enabled,
                dedup_hamming_thresh=body.dedup_hamming_thresh,
                checkpoint_every=body.checkpoint_every,
                stop_event=stop_ev,
                progress_cb=_cb,
            )
            stats = compute_stats(out_manifest.get("panels", []))
            rstats = out_manifest.get("run_stats", {})
            was_stopped = bool(stop_ev.is_set())
            prefix = "หยุดชั่วคราว (เซฟจุดค้างแล้ว)" if was_stopped else "เสร็จสิ้น!"
            done_pages = len(out_manifest.get("processed_pages", []))
            _set_progress(
                safe,
                {
                    "running": False,
                    "task": "clean",
                    "current": done_pages,
                    "total": len(source_pages),
                    "message": (
                        f"{prefix} ทำแล้ว {done_pages}/{len(source_pages)} หน้า • "
                        f"ได้ {stats['total']} ช่อง (Gold: {stats['gold']}, Cleaned: {stats['cleaned']}, Review: {stats['review']})"
                    ),
                    "panels_found": stats["total"],
                    "gold_found": stats["gold"],
                    "skipped_blank": rstats.get("skipped_blank", 0),
                    "skipped_dup": rstats.get("skipped_dup", 0),
                    "skipped_heavy": rstats.get("skipped_heavy", 0),
                    "failed_pages": len(out_manifest.get("failed_pages", [])),
                    "pages_per_sec": 0.0,
                    "eta_seconds": None,
                    "stopped": was_stopped,
                    "error": None,
                },
            )
        except Exception as exc:
            _set_progress(
                safe,
                {
                    "running": False,
                    "task": "clean",
                    "current": 0,
                    "total": len(source_pages),
                    "message": f"เกิดข้อผิดพลาด: {exc}",
                    "panels_found": 0,
                    "gold_found": 0,
                    "skipped_blank": 0,
                    "skipped_dup": 0,
                    "skipped_heavy": 0,
                    "failed_pages": 0,
                    "pages_per_sec": 0.0,
                    "eta_seconds": None,
                    "stopped": False,
                    "error": str(exc),
                },
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"started": True, "project": safe, "total_pages": len(source_pages)}


@app.get("/api/projects/{name}/progress")
def api_get_progress(name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    return _get_progress(safe)


@app.get("/api/projects/{name}/manifest")
def api_get_manifest(name: str) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    dirs = ensure_project_dirs(safe)
    manifest = load_manifest(safe)
    raw_count = sum(
        1 for p in dirs["raw"].iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    )
    stats = compute_stats(manifest.get("panels", []))
    return {
        **manifest,
        "raw_count": raw_count,
        "processed_pages_count": len(manifest.get("processed_pages", [])),
        "failed_pages_count": len(manifest.get("failed_pages", [])),
        "stats": stats,
    }


@app.get("/api/projects/{name}/panels")
def api_query_panels(
    name: str,
    filter: str = Query("all"),
    sort: str = Query("score_desc"),
    page: int = Query(1, ge=1),
    page_size: int = Query(60, ge=1, le=240),
    search: str = Query(""),
) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    return query_panels(
        safe,
        filter_name=filter,
        sort_by=sort,
        page=page,
        page_size=page_size,
        search=search,
    )


@app.get("/api/projects/{name}/image/{kind}/{filename}")
def api_get_image(name: str, kind: str, filename: str) -> FileResponse:
    if kind not in ("before", "clean", "mask", "raw"):
        raise HTTPException(status_code=400, detail="Invalid image kind")
    safe = sanitize_project_name(name)
    dirs = ensure_project_dirs(safe)
    safe_file = Path(filename).name
    target = dirs[kind] / safe_file
    if not target.exists():
        raise HTTPException(status_code=404, detail="Image not found")
    return FileResponse(
        str(target),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


@app.post("/api/projects/{name}/panel/{panel_id}/status")
def api_update_panel_status(name: str, panel_id: str, body: PanelStatusBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        panel = update_panel_status(safe, panel_id, status=body.status, caption=body.caption)
        manifest = load_manifest(safe)
        return {"panel": panel, "stats": compute_stats(manifest.get("panels", []))}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/projects/{name}/bulk-status")
def api_bulk_status(name: str, body: BulkStatusBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        return bulk_update_status(
            safe,
            status=body.status,
            panel_ids=body.panel_ids,
            filter_name=body.filter_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/projects/{name}/auto-curate")
def api_auto_curate(name: str, body: AutoCurateBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        return auto_curate_panels(
            safe,
            target_count=body.target_count,
            max_bubble_ratio=body.max_bubble_ratio,
            gold_first=body.gold_first,
            max_per_page=body.max_per_page,
            min_side=body.min_side,
            dedup_thresh=body.dedup_thresh,
            unselected_status=body.unselected_status,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/projects/{name}/panel/{panel_id}/crop")
def api_crop_panel(name: str, panel_id: str, body: PanelCropBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        panel = crop_panel(safe, panel_id, (body.x1, body.y1, body.x2, body.y2))
        return {"panel": panel, "version": int(time.time() * 1000)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/projects/{name}/panel/{panel_id}/auto-inpaint")
def api_auto_inpaint_panel(
    name: str, panel_id: str, body: PanelAutoInpaintBody
) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        panel = auto_inpaint_panel(
            safe, panel_id, dilation=body.dilation, bubble_conf=body.bubble_conf
        )
        return {"panel": panel, "version": int(time.time() * 1000)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/projects/{name}/panel/{panel_id}/reinpaint")
def api_reinpaint_panel(name: str, panel_id: str, body: PanelReinpaintBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    raw = body.mask_data_url
    if "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        mask_bytes = base64.b64decode(raw)
        arr = np.frombuffer(mask_bytes, dtype=np.uint8)
        decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
        if decoded is None:
            raise ValueError("Failed to decode mask image")
        if decoded.ndim == 3 and decoded.shape[2] == 4:
            mask_u8 = np.where(decoded[:, :, 3] > 20, 255, 0).astype(np.uint8)
        elif decoded.ndim == 3:
            gray = cv2.cvtColor(decoded, cv2.COLOR_BGR2GRAY)
            mask_u8 = np.where(gray > 20, 255, 0).astype(np.uint8)
        else:
            mask_u8 = np.where(decoded > 20, 255, 0).astype(np.uint8)

        panel = re_inpaint_panel(
            safe, panel_id, mask_u8, use_current_clean=body.use_current_clean
        )
        return {"panel": panel, "version": int(time.time() * 1000)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/projects/{name}/autotag")
def api_start_autotag(name: str, body: AutotagBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    current = _get_progress(safe)
    if current.get("running"):
        raise HTTPException(status_code=409, detail="A job is already running for this project")

    manifest = load_manifest(safe)
    targets = [
        p
        for p in manifest.get("panels", [])
        if (not body.only_approved or p.get("status") == "approved")
        and (body.overwrite or not (p.get("caption") or "").strip())
    ]
    if not targets:
        return {"started": False, "message": "ไม่พบภาพที่ต้องติดแท็ก"}

    stop_ev = _new_stop_event(safe)
    _set_progress(
        safe,
        {
            "running": True,
            "task": "autotag",
            "current": 0,
            "total": len(targets),
            "message": "กำลังโหลด WD14 Tagger...",
            "panels_found": len(targets),
            "gold_found": 0,
            "skipped_blank": 0,
            "skipped_dup": 0,
            "skipped_heavy": 0,
            "failed_pages": 0,
            "pages_per_sec": 0.0,
            "eta_seconds": None,
            "stopped": False,
            "error": None,
        },
    )

    def _worker() -> None:
        try:
            def _cb(done: int, total: int, pid: str) -> None:
                _set_progress(
                    safe,
                    {
                        "running": True,
                        "task": "autotag",
                        "current": done,
                        "total": total,
                        "message": f"กำลังติดแท็ก WD14 ({done}/{total}): {pid}",
                        "panels_found": total,
                        "gold_found": 0,
                        "skipped_blank": 0,
                        "skipped_dup": 0,
                        "skipped_heavy": 0,
                        "failed_pages": 0,
                        "pages_per_sec": 0.0,
                        "eta_seconds": None,
                        "stopped": False,
                        "error": None,
                    },
                )

            res = autotag_project(
                safe,
                trigger_word=body.trigger_word,
                threshold=body.threshold,
                keep_monochrome_tags=body.keep_monochrome_tags,
                only_approved=body.only_approved,
                overwrite=body.overwrite,
                stop_event=stop_ev,
                progress_cb=_cb,
            )
            was_stopped = bool(res.get("stopped"))
            prefix = "หยุดชั่วคราว (เซฟ Caption แล้ว)" if was_stopped else "ติดแท็กเสร็จสิ้น"
            _set_progress(
                safe,
                {
                    "running": False,
                    "task": "autotag",
                    "current": res["tagged_count"],
                    "total": len(targets),
                    "message": f"{prefix} {res['tagged_count']} ภาพ",
                    "panels_found": res["tagged_count"],
                    "gold_found": 0,
                    "skipped_blank": 0,
                    "skipped_dup": 0,
                    "skipped_heavy": 0,
                    "failed_pages": 0,
                    "pages_per_sec": 0.0,
                    "eta_seconds": None,
                    "stopped": was_stopped,
                    "error": None,
                },
            )
        except Exception as exc:
            _set_progress(
                safe,
                {
                    "running": False,
                    "task": "autotag",
                    "current": 0,
                    "total": len(targets),
                    "message": f"เกิดข้อผิดพลาดระหว่างติดแท็ก: {exc}",
                    "panels_found": 0,
                    "gold_found": 0,
                    "skipped_blank": 0,
                    "skipped_dup": 0,
                    "skipped_heavy": 0,
                    "failed_pages": 0,
                    "pages_per_sec": 0.0,
                    "eta_seconds": None,
                    "stopped": False,
                    "error": str(exc),
                },
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"started": True, "project": safe, "total": len(targets)}


@app.post("/api/projects/{name}/export")
def api_export_dataset(name: str, body: ExportBody) -> Dict[str, Any]:
    safe = sanitize_project_name(name)
    try:
        info = export_dataset(
            safe,
            trigger_word=body.trigger_word,
            auto_tag_missing=body.auto_tag_missing,
            threshold=body.threshold,
            keep_monochrome_tags=body.keep_monochrome_tags,
        )
        info["download_url"] = f"/api/projects/{safe}/download-zip"
        return info
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/projects/{name}/download-zip")
def api_download_zip(name: str) -> FileResponse:
    safe = sanitize_project_name(name)
    dirs = ensure_project_dirs(safe)
    zip_path = dirs["export"] / f"{safe}_illustrious_dataset.zip"
    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="ZIP not exported yet")
    return FileResponse(
        str(zip_path),
        media_type="application/zip",
        filename=zip_path.name,
    )
