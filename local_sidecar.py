"""
Local Sidecar Agent for ComfyUI MiniMax-H3 Studio (Windows & Linux Local PC)
- Monitors Local GPU VRAM, Utilization, and Temperature via nvidia-smi / PyTorch
- Monitors ComfyUI process status on port 8188
- Extracts last frames for sequential video generation via local FFmpeg
- Merges sequential multi-shot clips into a seamless master video via local FFmpeg
- Serves generated outputs directly to the Studio Web App
- Safe for local use (No Colab kill switch / No cloud unassign)
"""

import os
import sys
import time
import json
import shutil
import argparse
import subprocess
from typing import Optional, List
from pydantic import BaseModel
from fastapi import FastAPI, HTTPException, BackgroundTasks, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse, Response
import uvicorn
import requests

app = FastAPI(title="Local ComfyUI Sidecar Agent", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

START_TIME = time.time()
LLM_PORT = int(os.environ.get("LLM_PORT", "8190"))
LLM_BASE_URL = f"http://127.0.0.1:{LLM_PORT}"
LOCAL_VAULT_CANDIDATES = [
    r"D:\My Drive\ComfyUI_Studio\prompt_vault.json",
    r"G:\My Drive\ComfyUI_Studio\prompt_vault.json",
]

# ---------------------------------------------------------------------------
# Directory Resolution
# ---------------------------------------------------------------------------
def detect_comfy_dir(override: Optional[str] = None) -> str:
    """Find the ComfyUI installation directory."""
    if override and os.path.isdir(override):
        return os.path.abspath(override)

    env_dir = os.environ.get("COMFY_DIR")
    if env_dir and os.path.isdir(env_dir):
        return os.path.abspath(env_dir)

    # Search common relative and default Windows locations
    candidates = [
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "ComfyUI")),
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "ComfyUI")),
        os.path.abspath(os.path.join(os.getcwd(), "ComfyUI")),
        r"C:\ComfyUI_windows_portable\ComfyUI",
        r"D:\ComfyUI_windows_portable\ComfyUI",
        r"E:\ComfyUI_windows_portable\ComfyUI",
    ]
    for c in candidates:
        if os.path.isdir(c) and (os.path.exists(os.path.join(c, "main.py")) or os.path.isdir(os.path.join(c, "custom_nodes"))):
            return c

    # Fallback: current directory or repo outputs
    return os.path.abspath(os.getcwd())

COMFY_DIR = ""
OUTPUT_DIR = ""
INPUT_DIR = ""

def init_directories(custom_comfy_dir: Optional[str] = None):
    global COMFY_DIR, OUTPUT_DIR, INPUT_DIR
    COMFY_DIR = detect_comfy_dir(custom_comfy_dir)
    OUTPUT_DIR = os.environ.get("COMFY_OUTPUT_DIR") or os.path.join(COMFY_DIR, "output")
    INPUT_DIR = os.environ.get("COMFY_INPUT_DIR") or os.path.join(COMFY_DIR, "input")
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    os.makedirs(INPUT_DIR, exist_ok=True)
    print(f"[Sidecar] ComfyUI Directory : {COMFY_DIR}")
    print(f"[Sidecar] Output Directory  : {OUTPUT_DIR}")
    print(f"[Sidecar] Input Directory   : {INPUT_DIR}")

# ---------------------------------------------------------------------------
# GPU & System Info
# ---------------------------------------------------------------------------
def find_nvidia_smi() -> Optional[str]:
    """Find nvidia-smi binary on Windows or Linux."""
    which_path = shutil.which("nvidia-smi")
    if which_path:
        return which_path

    # Common Windows paths
    win_paths = [
        r"C:\Windows\System32\nvidia-smi.exe",
        r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe",
    ]
    for p in win_paths:
        if os.path.isfile(p):
            return p
    return None

def get_gpu_info():
    """Extract GPU information using nvidia-smi, fallback to PyTorch if available."""
    smi_bin = find_nvidia_smi()
    if smi_bin:
        try:
            cmd = [
                smi_bin,
                "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu",
                "--format=csv,noheader,nounits"
            ]
            res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True, timeout=3)
            line = res.stdout.strip().split("\n")[0]
            parts = [p.strip() for p in line.split(",")]
            return {
                "name": parts[0],
                "memory_total_mb": float(parts[1]),
                "memory_used_mb": float(parts[2]),
                "memory_free_mb": float(parts[3]),
                "utilization_gpu_pct": float(parts[4]),
                "temperature_c": float(parts[5]),
                "mode": "local_nvidia_smi"
            }
        except Exception:
            pass

    # Fallback to PyTorch CUDA
    try:
        import torch
        if torch.cuda.is_available():
            dev_name = torch.cuda.get_device_name(0)
            total_mb = torch.cuda.get_device_properties(0).total_memory / (1024 * 1024)
            allocated_mb = torch.cuda.memory_allocated(0) / (1024 * 1024)
            return {
                "name": dev_name,
                "memory_total_mb": round(total_mb, 1),
                "memory_used_mb": round(allocated_mb, 1),
                "memory_free_mb": round(total_mb - allocated_mb, 1),
                "utilization_gpu_pct": 0.0,
                "temperature_c": 0.0,
                "mode": "local_torch_cuda"
            }
    except Exception:
        pass

    return {
        "name": "Local Device (No NVIDIA GPU detected or drivers missing)",
        "memory_total_mb": 0.0,
        "memory_used_mb": 0.0,
        "memory_free_mb": 0.0,
        "utilization_gpu_pct": 0.0,
        "temperature_c": 0.0,
        "mode": "local_cpu_or_unknown"
    }

def check_comfy_running(port: int = 8188) -> bool:
    """Check if ComfyUI is listening on port 8188."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_llm_running(port: int = LLM_PORT) -> bool:
    """Check if local llama-server (AI Prompt Plus) is listening."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.8)
        return s.connect_ex(("127.0.0.1", port)) == 0


def get_llm_status() -> dict:
    """Check local LLM server status and loaded model name."""
    running = check_llm_running(LLM_PORT)
    model_id = None
    if running:
        try:
            resp = requests.get(f"{LLM_BASE_URL}/v1/models", timeout=1.5)
            if resp.ok:
                items = resp.json().get("data") or []
                if items and isinstance(items, list):
                    model_id = items[0].get("id")
        except Exception:
            pass
    return {
        "llm_running": running,
        "llm_port": LLM_PORT,
        "llm_model": model_id,
        "llm_profile": "Local LLM Server" if running else None,
        "llm_vision_enabled": running,
    }


def resolve_local_vault_path() -> str:
    """Resolve Google Drive mounted vault path or fallback to local outputs directory."""
    for p in LOCAL_VAULT_CANDIDATES:
        parent = os.path.dirname(p)
        drive_root = os.path.splitdrive(p)[0] + "\\"
        if os.path.isdir(parent) or os.path.isdir(drive_root):
            return p
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "outputs", "prompt_vault.json"))

# ---------------------------------------------------------------------------
# API Endpoints
# ---------------------------------------------------------------------------
@app.get("/")
@app.get("/health")
def health_check():
    """System health and quick overview."""
    gpu = get_gpu_info()
    uptime_sec = time.time() - START_TIME
    comfy_alive = check_comfy_running(8188)
    llm_status = get_llm_status()
    llm_alive = llm_status["llm_running"]
    if comfy_alive and llm_alive:
        server_mode = "comfy_and_llm"
    elif llm_alive:
        server_mode = "llm_only"
    elif comfy_alive:
        server_mode = "comfy_only"
    else:
        server_mode = "standby"

    return {
        "status": "online",
        "environment": "local_machine",
        "uptime_seconds": round(uptime_sec, 1),
        "uptime_formatted": f"{int(uptime_sec // 3600)}h {int((uptime_sec % 3600) // 60)}m {int(uptime_sec % 60)}s",
        "gpu": gpu,
        "comfy_running": comfy_alive,
        "comfy_port": 8188,
        "comfy_dir": COMFY_DIR,
        "output_dir": OUTPUT_DIR,
        **llm_status,
        "server_mode": server_mode,
    }


@app.api_route("/llm/{subpath:path}", methods=["GET", "POST", "OPTIONS"])
async def proxy_llm_request(subpath: str, request: Request):
    """Reverse proxy to local llama-server (port 8190) with SSE streaming."""
    if request.method == "OPTIONS":
        return Response(status_code=204)

    if not check_llm_running(LLM_PORT):
        raise HTTPException(
            status_code=503,
            detail=f"Local LLM server is not listening on port {LLM_PORT}.",
        )

    target_url = f"{LLM_BASE_URL}/{subpath.lstrip('/')}"
    if request.url.query:
        target_url = f"{target_url}?{request.url.query}"

    body = await request.body()
    forward_headers = {}
    for h_name in ("content-type", "accept", "authorization"):
        val = request.headers.get(h_name)
        if val:
            forward_headers[h_name] = val

    wants_stream = False
    if body:
        try:
            wants_stream = bool(json.loads(body).get("stream"))
        except Exception:
            pass

    try:
        upstream = requests.request(
            method=request.method,
            url=target_url,
            headers=forward_headers,
            data=body if body else None,
            stream=wants_stream,
            timeout=(10, 300),
        )
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"LLM proxy connection failed: {exc}")

    upstream_ct = upstream.headers.get("content-type", "application/json")
    if wants_stream or "text/event-stream" in upstream_ct:
        def iter_stream():
            try:
                for chunk in upstream.iter_content(chunk_size=None):
                    if chunk:
                        yield chunk
            finally:
                upstream.close()

        return StreamingResponse(
            iter_stream(),
            status_code=upstream.status_code,
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    content = upstream.content
    upstream.close()
    return Response(
        content=content,
        status_code=upstream.status_code,
        media_type=upstream_ct,
    )


@app.get("/prompt-vault")
def get_local_prompt_vault():
    """Load Prompt Vault from mounted Google Drive or local outputs directory."""
    candidates = LOCAL_VAULT_CANDIDATES + [
        os.path.abspath(os.path.join(os.path.dirname(__file__), "outputs", "prompt_vault.json"))
    ]
    for path_item in candidates:
        if os.path.isfile(path_item):
            try:
                with open(path_item, "r", encoding="utf-8") as f:
                    return {
                        "success": True,
                        "exists": True,
                        "source": path_item,
                        "vault": json.load(f),
                    }
            except Exception as e:
                print(f"[Prompt Vault] Failed reading {path_item}: {e}")
    return {"success": True, "exists": False, "source": "none", "vault": None}


@app.post("/prompt-vault")
async def save_local_prompt_vault(request: Request):
    """Save Prompt Vault to mounted Google Drive or local outputs directory."""
    try:
        payload = await request.json()
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid JSON payload: {e}")

    updated_at = payload.get("updatedAt") or int(time.time() * 1000)
    payload["updatedAt"] = updated_at
    target_path = resolve_local_vault_path()
    os.makedirs(os.path.dirname(target_path), exist_ok=True)
    tmp_path = f"{target_path}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, target_path)
    return {
        "success": True,
        "synced_gdrive": not target_path.endswith(os.path.join("outputs", "prompt_vault.json")),
        "path": target_path,
        "updatedAt": updated_at,
    }

@app.get("/stats")
def stats():
    """Comprehensive GPU and memory stats."""
    return get_gpu_info()

@app.post("/shutdown")
@app.post("/auto-disconnect")
def shutdown_local():
    """
    Local shutdown endpoint.
    In local mode, does NOT kill the machine or container.
    """
    return {
        "success": True,
        "message": "Local mode active: Colab unassign skipped. Services remain active on your local PC.",
        "timestamp": time.time()
    }

@app.get("/outputs")
def list_outputs():
    """List generated video and image files in the outputs directory."""
    if not os.path.exists(OUTPUT_DIR):
        return {"outputs": [], "directory": OUTPUT_DIR}

    files = []
    try:
        entries = sorted(os.listdir(OUTPUT_DIR), reverse=True)
    except Exception:
        entries = []

    for f in entries:
        full_path = os.path.join(OUTPUT_DIR, f)
        if os.path.isfile(full_path):
            stat = os.stat(full_path)
            files.append({
                "filename": f,
                "size_mb": round(stat.st_size / (1024 * 1024), 2),
                "modified": stat.st_mtime,
                "is_video": f.lower().endswith((".mp4", ".webm", ".mkv")),
                "is_image": f.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))
            })
    return {"outputs": files, "count": len(files), "directory": OUTPUT_DIR}

@app.get("/outputs/{filename}")
def get_output_file(filename: str):
    """Serve output video or image file."""
    file_path = os.path.join(OUTPUT_DIR, filename)
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(file_path)


class DeleteOutputsRequest(BaseModel):
    filename: Optional[str] = None
    all: bool = False


def _delete_local_outputs(filename: Optional[str] = None, clear_all: bool = False):
    media_exts = (".mp4", ".webm", ".mkv", ".png", ".jpg", ".jpeg", ".webp")
    deleted_count = 0
    if not os.path.exists(OUTPUT_DIR):
        return {"success": True, "deleted_count": 0}

    if clear_all:
        for root, _, files in os.walk(OUTPUT_DIR):
            for f in files:
                fl = f.lower()
                if fl.endswith(media_exts) or any(fl.endswith(f"{ext}.json") for ext in media_exts):
                    try:
                        os.remove(os.path.join(root, f))
                        if fl.endswith(media_exts):
                            deleted_count += 1
                    except Exception:
                        pass
        return {"success": True, "deleted_count": deleted_count}

    if filename:
        safe_name = os.path.basename(filename)
        for root, _, files in os.walk(OUTPUT_DIR):
            for target_name in (safe_name, f"{safe_name}.json"):
                if target_name in files:
                    try:
                        os.remove(os.path.join(root, target_name))
                        if target_name == safe_name:
                            deleted_count += 1
                    except Exception:
                        pass
        return {"success": True, "deleted_count": deleted_count}

    return {"success": False, "error": "Provide filename or all=true"}


@app.post("/outputs/delete")
def post_delete_outputs(req: DeleteOutputsRequest):
    return _delete_local_outputs(filename=req.filename, clear_all=req.all)


@app.delete("/outputs")
def delete_outputs(file: Optional[str] = None, all: bool = False):
    return _delete_local_outputs(filename=file, clear_all=all)

# ---------------------------------------------------------------------------
# FFmpeg Video Operations
# ---------------------------------------------------------------------------
class MergeVideosRequest(BaseModel):
    video1: Optional[str] = None
    video2: Optional[str] = None
    videos: Optional[List[str]] = None
    output_filename: Optional[str] = None

@app.post("/videos/merge")
def merge_videos(req: MergeVideosRequest):
    """Merge multiple videos sequentially using local FFmpeg."""
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=500, detail="FFmpeg is not installed or not in PATH. Please install FFmpeg.")

    def resolve_path(v: str) -> str:
        if os.path.isabs(v) and os.path.isfile(v):
            return v
        base_v = os.path.basename(v)
        p1 = os.path.join(OUTPUT_DIR, base_v)
        if os.path.isfile(p1):
            return p1
        p2 = os.path.join(OUTPUT_DIR, "video", base_v)
        if os.path.isfile(p2):
            return p2
        raise HTTPException(status_code=404, detail=f"Video file not found: {v}")

    video_list = req.videos if req.videos and len(req.videos) > 0 else ([req.video1, req.video2] if req.video1 and req.video2 else [])
    if len(video_list) < 2:
        raise HTTPException(status_code=400, detail="At least 2 videos are required for merging")

    paths = [resolve_path(v) for v in video_list]
    ts = int(time.time())
    out_name = req.output_filename or f"merged_{len(paths)*5}s_{ts}.mp4"
    if not out_name.endswith(".mp4"):
        out_name += ".mp4"
    out_path = os.path.join(OUTPUT_DIR, out_name)

    list_path = os.path.join(OUTPUT_DIR, f"temp_merge_{ts}.txt")
    try:
        with open(list_path, "w", encoding="utf-8") as f:
            for p in paths:
                # Use forward slashes for FFmpeg concat file compatibility
                escaped = p.replace("\\", "/")
                f.write(f"file '{escaped}'\n")

        # Fast concat copy
        cmd_fast = [
            "ffmpeg", "-y", "-f", "concat", "-safe", "0",
            "-i", list_path, "-c", "copy", out_path
        ]
        res = subprocess.run(cmd_fast, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

        # Fallback to filter_complex re-encode if fast concat fails or creates invalid file
        if res.returncode != 0 or not os.path.exists(out_path) or os.path.getsize(out_path) < 10000:
            inputs = []
            filter_parts = []
            for i, p in enumerate(paths):
                inputs.extend(["-i", p])
                filter_parts.append(f"[{i}:v][{i}:a]")
            concat_filter = "".join(filter_parts) + f"concat=n={len(paths)}:v=1:a=1[v][a]"
            cmd_filter = ["ffmpeg", "-y"] + inputs + [
                "-filter_complex", concat_filter,
                "-map", "[v]", "-map", "[a]",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                out_path
            ]
            res_filter = subprocess.run(cmd_filter, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if res_filter.returncode != 0:
                raise HTTPException(status_code=500, detail=f"FFmpeg merge error: {res_filter.stderr[-300:]}")
    finally:
        if os.path.exists(list_path):
            try:
                os.remove(list_path)
            except Exception:
                pass

    stat = os.stat(out_path)
    return {
        "success": True,
        "filename": out_name,
        "size_mb": round(stat.st_size / (1024 * 1024), 2),
        "url": f"/outputs/{out_name}",
        "message": f"Successfully merged {len(paths)} video clips seamlessly on local machine!"
    }

class ExtractFrameRequest(BaseModel):
    video: str
    output_filename: Optional[str] = None

@app.post("/videos/extract_last_frame")
def extract_last_frame(req: ExtractFrameRequest):
    """
    Extract the last frame of a video using FFmpeg and save it as PNG
    to ComfyUI input/ directory for seamless Image-to-Video continuation.
    """
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=500, detail="FFmpeg is not installed or not in PATH.")

    def resolve_path(v: str) -> str:
        if os.path.isabs(v) and os.path.isfile(v):
            return v
        base_v = os.path.basename(v)
        p1 = os.path.join(OUTPUT_DIR, base_v)
        if os.path.isfile(p1):
            return p1
        p2 = os.path.join(OUTPUT_DIR, "video", base_v)
        if os.path.isfile(p2):
            return p2
        raise HTTPException(status_code=404, detail=f"Video file not found: {v}")

    src_video = resolve_path(req.video)
    ts = int(time.time())
    out_name = req.output_filename or f"last_frame_{ts}.png"
    if not out_name.endswith(".png"):
        out_name += ".png"

    out_path_input = os.path.join(INPUT_DIR, out_name)
    out_path_output = os.path.join(OUTPUT_DIR, out_name)

    cmd = [
        "ffmpeg", "-y", "-sseof", "-0.1", "-i", src_video,
        "-update", "1", "-q:v", "2", out_path_input
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0 or not os.path.exists(out_path_input):
        cmd_fallback = [
            "ffmpeg", "-y", "-i", src_video,
            "-vf", "select='eq(n\\,last)'", "-vframes", "1", out_path_input
        ]
        subprocess.run(cmd_fallback, check=False)

    if os.path.exists(out_path_input):
        try:
            if os.path.abspath(out_path_input) != os.path.abspath(out_path_output):
                shutil.copyfile(out_path_input, out_path_output)
        except Exception:
            pass

    return {
        "success": True,
        "filename": out_name,
        "input_filename": out_name,
        "url": f"/outputs/{out_name}",
        "message": "Last frame extracted successfully into ComfyUI input folder!"
    }


class StageVideoRequest(BaseModel):
    video: str
    target_filename: Optional[str] = None


def _resolve_ffmpeg_path() -> Optional[str]:
    """Find system ffmpeg binary or fall back to imageio-ffmpeg bundled binary."""
    which_ffmpeg = shutil.which("ffmpeg")
    if which_ffmpeg:
        return which_ffmpeg
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.isfile(exe):
            return exe
    except Exception:
        pass
    return None


@app.get("/inputs/{filename}")
def get_input_file(filename: str):
    """Serve staged reference files from ComfyUI input/ directory for UI preview."""
    safe_name = os.path.basename(filename)
    if not safe_name:
        raise HTTPException(status_code=400, detail="Filename is required")
    file_path = os.path.join(INPUT_DIR, safe_name)
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Input file not found")
    return FileResponse(file_path)


class DownloadVideoUrlRequest(BaseModel):
    url: str
    start_seconds: Optional[float] = 0.0
    duration_seconds: Optional[float] = None
    cookies_from_browser: Optional[str] = None


@app.post("/videos/download_url")
def download_video_url(req: DownloadVideoUrlRequest):
    """
    Download a public video URL (Facebook Reels, TikTok, Instagram, YouTube, etc.)
    via yt-dlp directly into ComfyUI's input/ directory as a clean ASCII-named .mp4.
    Optional start_seconds / duration_seconds trim via FFmpeg.
    Optional cookies_from_browser (chrome/edge/firefox/brave/cookies_file) when user explicitly selects one.
    """
    url = (req.url or "").strip()
    if not url or not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="กรุณาวางลิงก์ http:// หรือ https:// ที่ถูกต้อง")

    try:
        import yt_dlp
    except ImportError:
        raise HTTPException(
            status_code=500,
            detail="ยังไม่ได้ติดตั้ง yt-dlp ใน Python environment ของ Sidecar (รัน: pip install -U yt-dlp)",
        )

    cookie_source = (req.cookies_from_browser or "").strip().lower()
    allowed_cookie_sources = {"chrome", "edge", "firefox", "brave", "cookies_file"}
    if cookie_source and cookie_source not in allowed_cookie_sources:
        raise HTTPException(
            status_code=400,
            detail=f"แหล่ง Cookie ไม่ถูกต้อง: {cookie_source}",
        )

    os.makedirs(INPUT_DIR, exist_ok=True)
    ffmpeg_exe = _resolve_ffmpeg_path()
    ts = int(time.time() * 1000)
    temp_prefix = f"ref_tmp_{ts}_"
    temp_outtmpl = os.path.join(INPUT_DIR, f"{temp_prefix}%(id).24s.%(ext)s")
    final_name = f"ref_url_{ts}.mp4"
    final_path = os.path.join(INPUT_DIR, final_name)

    ydl_opts = {
        "format": "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
        "merge_output_format": "mp4",
        "outtmpl": temp_outtmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 2,
    }
    if ffmpeg_exe:
        ydl_opts["ffmpeg_location"] = ffmpeg_exe

    if cookie_source == "cookies_file":
        cookies_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cookies.txt")
        if not os.path.isfile(cookies_path):
            raise HTTPException(
                status_code=400,
                detail="ไม่พบไฟล์ cookies.txt กรุณาวางไฟล์ cookies.txt ไว้ที่โฟลเดอร์ Comfy-colab\\cookies.txt ครับ",
            )
        ydl_opts["cookiefile"] = cookies_path
    elif cookie_source in {"chrome", "edge", "firefox", "brave"}:
        ydl_opts["cookiesfrombrowser"] = (cookie_source,)

    def _cookie_tip(raw_msg: str) -> str:
        lower = raw_msg.lower()
        triggers = (
            "cookies",
            "logged-in",
            "no video found",
            "login",
            "dpapi",
            "could not copy chrome cookie",
        )
        if any(t in lower for t in triggers):
            return (
                "\nคำแนะนำ: ลิงก์นี้ต้องใช้ Cookie เข้าสู่ระบบ — ลองเลือก Cookie: Firefox / Edge "
                "หรือส่งออกไฟล์ cookies.txt มาวางไว้ที่ Comfy-colab\\cookies.txt "
                "(หมายเหตุ: บน Windows บางครั้ง Chrome จะล็อกฐานข้อมูล Cookie ขณะเปิดอยู่)"
            )
        return ""

    downloaded_path = None
    info = {}
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True) or {}
            if info.get("requested_downloads"):
                cand = info["requested_downloads"][0].get("filepath")
                if cand and os.path.isfile(cand):
                    downloaded_path = cand
            if not downloaded_path:
                prepared = ydl.prepare_filename(info)
                base_no_ext = os.path.splitext(prepared)[0]
                for ext in (".mp4", ".mkv", ".webm", ".mov"):
                    if os.path.isfile(base_no_ext + ext):
                        downloaded_path = base_no_ext + ext
                        break
                if not downloaded_path and os.path.isfile(prepared):
                    downloaded_path = prepared
    except yt_dlp.utils.DownloadError as exc:
        msg = str(exc).strip()
        tip = _cookie_tip(msg)
        if len(msg) > 400:
            msg = msg[:400] + "..."
        raise HTTPException(status_code=400, detail=f"ดาวน์โหลดคลิปไม่สำเร็จ: {msg}{tip}")
    except Exception as exc:
        msg = str(exc).strip()
        tip = _cookie_tip(msg)
        raise HTTPException(status_code=500, detail=f"เกิดข้อผิดพลาดระหว่างดึงคลิป: {msg}{tip}")

    # Fallback scan for temp file created in INPUT_DIR
    if not downloaded_path or not os.path.isfile(downloaded_path):
        for fname in os.listdir(INPUT_DIR):
            if fname.startswith(temp_prefix):
                cand = os.path.join(INPUT_DIR, fname)
                if os.path.isfile(cand):
                    downloaded_path = cand
                    break

    if not downloaded_path or not os.path.isfile(downloaded_path):
        raise HTTPException(status_code=500, detail="ไม่พบไฟล์วิดีโอหลังจากดาวน์โหลดเสร็จ")

    start_sec = float(req.start_seconds or 0.0)
    if start_sec < 0:
        start_sec = 0.0
    duration_sec = float(req.duration_seconds) if req.duration_seconds and req.duration_seconds > 0 else None
    is_mp4 = downloaded_path.lower().endswith(".mp4")
    needs_ffmpeg = (start_sec > 0.0) or (duration_sec is not None) or (not is_mp4)

    try:
        if needs_ffmpeg:
            if not ffmpeg_exe:
                raise HTTPException(
                    status_code=500,
                    detail="ไม่พบ FFmpeg สำหรับตัดต่อหรือแปลงไฟล์เป็น .mp4",
                )
            cmd = [ffmpeg_exe, "-y"]
            if start_sec > 0.0:
                cmd.extend(["-ss", f"{start_sec:.3f}"])
            cmd.extend(["-i", downloaded_path])
            if duration_sec is not None:
                cmd.extend(["-t", f"{duration_sec:.3f}"])
            cmd.extend([
                "-c:v", "libx264",
                "-preset", "fast",
                "-crf", "20",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-movflags", "+faststart",
                final_path,
            ])
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if proc.returncode != 0 or not os.path.isfile(final_path) or os.path.getsize(final_path) == 0:
                err_tail = (proc.stderr or "").strip()[-300:]
                raise HTTPException(status_code=500, detail=f"FFmpeg แปลง/ตัดคลิปไม่สำเร็จ: {err_tail}")
            try:
                if os.path.abspath(downloaded_path) != os.path.abspath(final_path):
                    os.remove(downloaded_path)
            except Exception:
                pass
        else:
            shutil.move(downloaded_path, final_path)
    except HTTPException:
        # Clean up temp files on error
        if downloaded_path and os.path.isfile(downloaded_path) and os.path.abspath(downloaded_path) != os.path.abspath(final_path):
            try:
                os.remove(downloaded_path)
            except Exception:
                pass
        raise

    # Clean up any leftover temp files matching our prefix
    for fname in os.listdir(INPUT_DIR):
        if fname.startswith(temp_prefix):
            try:
                os.remove(os.path.join(INPUT_DIR, fname))
            except Exception:
                pass

    raw_dur = info.get("duration")
    out_dur = None
    if isinstance(raw_dur, (int, float)) and raw_dur > 0:
        remaining = max(0.0, float(raw_dur) - start_sec)
        out_dur = round(min(remaining, duration_sec) if duration_sec else remaining, 2)
    elif duration_sec:
        out_dur = round(duration_sec, 2)

    size_mb = round(os.path.getsize(final_path) / (1024 * 1024), 2)
    return {
        "success": True,
        "input_filename": final_name,
        "preview_path": f"/inputs/{final_name}",
        "title": str(info.get("title") or "").strip()[:120],
        "duration_seconds": out_dur,
        "width": info.get("width"),
        "height": info.get("height"),
        "size_mb": size_mb,
    }


@app.post("/videos/stage_to_input")
def stage_video_to_input(req: StageVideoRequest):
    """
    Copy an existing rendered video from ComfyUI output/ directly into
    ComfyUI's input/ folder for server-side 4K upscaling.
    """
    base_v = os.path.basename((req.video or "").strip())
    if not base_v:
        raise HTTPException(status_code=400, detail="Video filename is required")

    candidates = [
        os.path.join(OUTPUT_DIR, base_v),
        os.path.join(OUTPUT_DIR, "video", base_v),
    ]
    src_video = next((p for p in candidates if os.path.isfile(p)), None)

    if not src_video and os.path.exists(OUTPUT_DIR):
        for root, _, files in os.walk(OUTPUT_DIR):
            if base_v in files:
                cand = os.path.join(root, base_v)
                if os.path.isfile(cand):
                    src_video = cand
                    break

    if not src_video:
        raise HTTPException(status_code=404, detail=f"Video file not found: {req.video}")

    os.makedirs(INPUT_DIR, exist_ok=True)
    out_name = os.path.basename(req.target_filename) if req.target_filename else f"upscale_src_{base_v}"
    dst_path = os.path.join(INPUT_DIR, out_name)

    src_stat = os.stat(src_video)
    if (
        not os.path.isfile(dst_path)
        or os.stat(dst_path).st_size != src_stat.st_size
        or int(os.stat(dst_path).st_mtime) != int(src_stat.st_mtime)
    ):
        shutil.copy2(src_video, dst_path)

    return {
        "success": True,
        "input_filename": out_name,
        "size_mb": round(os.path.getsize(dst_path) / (1024 * 1024), 2),
        "message": f"Staged {out_name} into ComfyUI input directory."
    }

# ---------------------------------------------------------------------------
# ComfyUI Console Logs
# ---------------------------------------------------------------------------
@app.get("/logs/comfyui")
def get_comfyui_logs(lines: int = 150):
    """Return the last N lines of ComfyUI console logs with error detection."""
    candidate_logs = [
        r"C:\Users\Administrator\comfyui-flux2-dashboard\outputs\comfyui.log",
        os.path.join(COMFY_DIR, "comfyui.log"),
        os.path.join(os.getcwd(), "comfyui.log"),
        os.path.join(COMFY_DIR, "comfy.log"),
        os.path.join(os.path.dirname(COMFY_DIR), "comfyui.log"),
    ]
    target_path = None
    for p in candidate_logs:
        if os.path.isfile(p):
            target_path = p
            break

    if not target_path:
        return {
            "exists": False,
            "logs": f"Log file not found. To enable log streaming, launch ComfyUI with: python main.py > comfyui.log 2>&1",
            "total_lines": 0,
            "tail_count": 0,
            "has_error": False,
            "recent_errors": []
        }

    try:
        with open(target_path, "r", encoding="utf-8", errors="replace") as f:
            all_lines = f.readlines()

        tail_lines = all_lines[-lines:] if len(all_lines) > lines else all_lines
        log_text = "".join(tail_lines)

        recent_errors = []
        error_keywords = [
            "Traceback (most recent call last):",
            "OutOfMemoryError",
            "CUDA out of memory",
            "FileNotFoundError",
            "KeyError:",
            "RuntimeError:",
            "AttributeError:",
            "Error occurred when executing",
            "Exception:"
        ]
        for i, line in enumerate(tail_lines):
            for kw in error_keywords:
                if kw in line:
                    context = "".join(tail_lines[max(0, i - 1) : min(len(tail_lines), i + 8)]).strip()
                    if context not in recent_errors:
                        recent_errors.append(context)
                    break

        return {
            "exists": True,
            "logs": log_text,
            "total_lines": len(all_lines),
            "tail_count": len(tail_lines),
            "has_error": len(recent_errors) > 0,
            "recent_errors": recent_errors[-3:]
        }
    except Exception as e:
        return {
            "exists": False,
            "logs": f"Error reading log file: {str(e)}",
            "total_lines": 0,
            "tail_count": 0,
            "has_error": True,
            "recent_errors": [str(e)]
        }

# ---------------------------------------------------------------------------
# Main Runner
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Local Sidecar Agent for ComfyUI Studio")
    parser.add_argument("--port", type=int, default=8189, help="Sidecar listening port (default: 8189)")
    parser.add_argument("--comfy-dir", type=str, default=None, help="Path to ComfyUI directory")
    args = parser.parse_args()

    init_directories(args.comfy_dir)
    print(f"=======================================================")
    print(f" 🚀 Local Sidecar Agent running on http://127.0.0.1:{args.port}")
    print(f" 🔍 Monitoring ComfyUI at http://127.0.0.1:8188")
    print(f"=======================================================")
    uvicorn.run(app, host="0.0.0.0", port=args.port)
