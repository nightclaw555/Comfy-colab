"""
Colab Sidecar Agent for ComfyUI A100 Studio
- Monitors GPU VRAM, Utilization, and Temperature
- Monitors ComfyUI process status on port 8188
- Provides Auto-Disconnect / Kill Switch endpoint for Google Colab (Direct TBE Unassign + Fallback)
- Serves generated output metadata
"""

import os
import sys
import time
import json
import shutil
import threading
import subprocess
from typing import Optional
from pydantic import BaseModel
from fastapi import FastAPI, HTTPException, BackgroundTasks, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse, Response
import uvicorn
import requests

app = FastAPI(title="Colab Sidecar Agent", version="1.2.0")

# Enable CORS for Web App communication
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

START_TIME = time.time()
OUTPUT_DIR = os.environ.get("COMFY_OUTPUT_DIR", "/content/ComfyUI/output")
GDRIVE_DEST_DIR = os.environ.get("GDRIVE_OUTPUT_DIR", "/content/drive/MyDrive/ComfyUI_Studio/outputs")
LLM_PORT = int(os.environ.get("LLM_PORT", "8190"))
LLM_BASE_URL = f"http://127.0.0.1:{LLM_PORT}"
TELA_PORT = int(os.environ.get("TELA_PORT", "8765"))
LLM_INFO_PATH = os.environ.get("LLM_INFO_PATH", "/content/llm_runtime_info.json")
VAULT_LOCAL_PATH = os.environ.get("VAULT_LOCAL_PATH", "/content/prompt_vault.json")
VAULT_GDRIVE_PATH = os.environ.get("GDRIVE_VAULT_PATH", "/content/drive/MyDrive/ComfyUI_Studio/prompt_vault.json")
_NATIVE_SYNCED_FILES: dict[str, tuple[int, float]] = {}
_DELETED_FILES: set[str] = set()
_SYNC_LOCK = threading.Lock()
_VAULT_LOCK = threading.Lock()


def sync_outputs_to_gdrive(force_all: bool = False):
    """Sync newly rendered videos/images from Colab SSD directly to mounted Google Drive."""
    if not os.path.exists(OUTPUT_DIR) or not os.path.exists("/content/drive/MyDrive"):
        return

    with _SYNC_LOCK:
        try:
            os.makedirs(GDRIVE_DEST_DIR, exist_ok=True)
            for root, dirs, files in os.walk(OUTPUT_DIR):
                for fname in files:
                    if fname in _DELETED_FILES:
                        continue
                    if not fname.lower().endswith((".mp4", ".webm", ".mkv", ".png", ".jpg", ".jpeg", ".webp")):
                        continue
                    src_f = os.path.join(root, fname)
                    if not os.path.isfile(src_f):
                        continue
                    src_stat = os.stat(src_f)
                    if src_stat.st_size <= 1024 or (time.time() - src_stat.st_mtime) < 1.0:
                        continue

                    sig = (src_stat.st_size, src_stat.st_mtime)
                    if not force_all and _NATIVE_SYNCED_FILES.get(src_f) == sig:
                        continue

                    # Categorize: picture for images, video for videos
                    is_img = fname.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))
                    sub_dir = "picture" if is_img else "video"
                    target_folder = os.path.join(GDRIVE_DEST_DIR, sub_dir)
                    os.makedirs(target_folder, exist_ok=True)
                    dst_f = os.path.join(target_folder, fname)

                    if not os.path.exists(dst_f) or os.stat(dst_f).st_size != src_stat.st_size:
                        shutil.copy2(src_f, dst_f)
                        print(f"[Google Drive Auto-Sync] Saved {fname} ({src_stat.st_size / (1024*1024):.2f} MB) -> {dst_f}")
                    _NATIVE_SYNCED_FILES[src_f] = sig
        except Exception as e:
            print(f"[Google Drive Auto-Sync] Warning: {e}")


def _gdrive_watcher_daemon():
    while True:
        time.sleep(3.0)
        sync_outputs_to_gdrive(force_all=False)


threading.Thread(target=_gdrive_watcher_daemon, daemon=True).start()


def get_gpu_info():
    """Extract GPU information using nvidia-smi."""
    try:
        cmd = [
            "nvidia-smi",
            "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu",
            "--format=csv,noheader,nounits"
        ]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True)
        line = res.stdout.strip().splitlines()[0]
        parts = [p.strip() for p in line.split(",")]
        return {
            "name": parts[0],
            "memory_total_mb": float(parts[1]),
            "memory_used_mb": float(parts[2]),
            "memory_free_mb": float(parts[3]),
            "utilization_gpu_pct": float(parts[4]),
            "temperature_c": float(parts[5]),
        }
    except Exception as e:
        return {
            "name": "GPU Unavailable or Not Found",
            "memory_total_mb": 0.0,
            "memory_used_mb": 0.0,
            "memory_free_mb": 0.0,
            "utilization_gpu_pct": 0.0,
            "temperature_c": 0.0,
            "error": str(e)
        }


def check_comfy_running(port: int = 8188) -> bool:
    """Check if ComfyUI is listening on port 8188."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_llm_running(port: int = LLM_PORT) -> bool:
    """Check if llama-server (AI Prompt Plus) is listening."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.8)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_tela_running(port: int = TELA_PORT) -> bool:
    """Check if Tela inference server (tela serve) is listening."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.8)
        return s.connect_ex(("127.0.0.1", port)) == 0


def get_tela_active_job(port: int = TELA_PORT) -> dict:
    """Query Tela /v1/videos for active/queued jobs so Studio UI shows real-time Colab progress."""
    try:
        resp = requests.get(f"http://127.0.0.1:{port}/v1/videos", timeout=2.0)
        if not resp.ok:
            return {"tela_jobs_in_progress": 0, "tela_active_job": None}
        payload = resp.json()
        items = payload.get("data") if isinstance(payload, dict) else []
        if not isinstance(items, list):
            return {"tela_jobs_in_progress": 0, "tela_active_job": None}
        active = [
            it for it in items
            if isinstance(it, dict) and str(it.get("status") or "").lower() in ("in_progress", "queued", "running")
        ]
        if not active:
            return {"tela_jobs_in_progress": 0, "tela_active_job": None}
        # Prefer in_progress/running over queued
        active.sort(key=lambda x: 0 if str(x.get("status") or "").lower() in ("in_progress", "running") else 1)
        job = active[0]
        return {
            "tela_jobs_in_progress": len(active),
            "tela_active_job": {
                "id": str(job.get("id") or ""),
                "status": str(job.get("status") or "in_progress"),
                "progress": float(job.get("progress") or 0),
                "elapsed_s": float(job.get("elapsed_s") or 0),
                "frames": int(job["frames"]) if job.get("frames") is not None else None,
                "size": str(job["size"]) if job.get("size") else None,
                "model": str(job["model"]) if job.get("model") else None,
            },
        }
    except Exception:
        return {"tela_jobs_in_progress": 0, "tela_active_job": None}


def get_comfy_queue_counts(port: int = 8188) -> dict:
    """Query local ComfyUI /queue for running and pending job counts."""
    try:
        resp = requests.get(f"http://127.0.0.1:{port}/queue", timeout=1.5)
        if not resp.ok:
            return {"comfy_queue_running": 0, "comfy_queue_pending": 0}
        data = resp.json()
        running = data.get("queue_running") if isinstance(data, dict) else []
        pending = data.get("queue_pending") if isinstance(data, dict) else []
        return {
            "comfy_queue_running": len(running) if isinstance(running, list) else 0,
            "comfy_queue_pending": len(pending) if isinstance(pending, list) else 0,
        }
    except Exception:
        return {"comfy_queue_running": 0, "comfy_queue_pending": 0}


def get_llm_status() -> dict:
    """Read local llama-server health, model id, and hardware runtime metadata."""
    running = check_llm_running(LLM_PORT)
    info: dict = {}
    if os.path.exists(LLM_INFO_PATH):
        try:
            with open(LLM_INFO_PATH, "r", encoding="utf-8") as f:
                info = json.load(f)
        except Exception:
            info = {}

    model_id = info.get("model")
    if running:
        try:
            resp = requests.get(f"{LLM_BASE_URL}/v1/models", timeout=1.5)
            if resp.ok:
                data = resp.json()
                items = data.get("data") or []
                if items and isinstance(items, list):
                    model_id = items[0].get("id") or model_id
        except Exception:
            pass

    return {
        "llm_running": running,
        "llm_port": LLM_PORT,
        "llm_model": model_id,
        "llm_profile": info.get("profile"),
        "llm_vision_enabled": bool(info.get("vision_enabled", False)),
    }


def find_tbe_addr() -> Optional[str]:
    """Find Colab internal runtime manager address."""
    # 1. From environment variable
    addr = os.environ.get("TBE_RUNTIME_ADDR")
    if addr:
        return addr

    # 2. From config file saved during notebook launch
    cfg_path = "/content/sidecar_config.json"
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r") as f:
                cfg = json.load(f)
                if cfg.get("TBE_RUNTIME_ADDR"):
                    return cfg["TBE_RUNTIME_ADDR"]
        except Exception:
            pass

    # 3. From /proc environment dumps of other processes (e.g. PID 1 or kernel)
    try:
        if os.path.exists("/proc"):
            pids = [1] + [int(p) for p in os.listdir("/proc") if p.isdigit() and p != "1"]
            for pid in pids:
                env_file = f"/proc/{pid}/environ"
                if os.path.exists(env_file):
                    try:
                        with open(env_file, "rb") as ef:
                            env_data = ef.read().decode("utf-8", errors="ignore")
                            for item in env_data.split(chr(0)):
                                if item.startswith("TBE_RUNTIME_ADDR="):
                                    val = item.split("=", 1)[1].strip()
                                    if val:
                                        return val
                    except Exception:
                        continue
    except Exception:
        pass

    return None


def perform_unassign():
    """
    Safely and completely unassign Google Colab runtime:
    1. Wait 1.5s so HTTP response reaches caller via Cloudflare.
    2. Direct HTTP POST to internal Colab unassign API (http://${TBE_RUNTIME_ADDR}/unassign),
       bypassing _output.eval_js which fails in standalone background processes.
    3. Terminate Cloudflare Tunnel & ComfyUI to immediately halt GPU usage and network traffic.
    4. Force container termination (kill PID 1) to ensure Colab releases the VM instance.
    """
    time.sleep(1.5)
    print("Flushing all rendered outputs to Google Drive before unassign...")
    try:
        sync_outputs_to_gdrive(force_all=True)
    except Exception as e:
        print(f"Pre-unassign Google Drive flush warning: {e}")

    print("Executing Google Colab runtime unassign...")

    # Step 1: Direct POST to Colab unassign API
    tbe_addr = find_tbe_addr()
    if tbe_addr:
        print(f"Calling Colab backend unassign at http://{tbe_addr}/unassign ...")
        try:
            import urllib.request
            req = urllib.request.Request(f"http://{tbe_addr}/unassign", data=b"", method="POST")
            with urllib.request.urlopen(req, timeout=5) as resp:
                print(f"Colab internal unassign endpoint returned status: {resp.status}")
        except Exception as e:
            print(f"Error calling internal unassign endpoint: {e}")
    else:
        print("TBE_RUNTIME_ADDR not found, proceeding to process and container termination...")

    # Step 2: Stop GPU compute & close network tunnels immediately
    print("Terminating cloudflared tunnel, llama-server, tela serve, and ComfyUI...")
    try:
        subprocess.run(["pkill", "-9", "-f", "cloudflared"], check=False)
        subprocess.run(["pkill", "-9", "-f", "llama-server"], check=False)
        subprocess.run(["pkill", "-9", "-f", "tela serve"], check=False)
        subprocess.run(["fuser", "-k", "-9", "8188/tcp"], check=False)
        subprocess.run(["fuser", "-k", "-9", f"{TELA_PORT}/tcp"], check=False)
        subprocess.run(["fuser", "-k", "-9", f"{LLM_PORT}/tcp"], check=False)
        subprocess.run(["fuser", "-k", "-9", "8189/tcp"], check=False)
    except Exception as e:
        print(f"Error stopping services: {e}")

    # Step 3: Container termination fallback (kill PID 1)
    time.sleep(1.0)
    print("Terminating container PID 1 to ensure Colab releases VM...")
    try:
        os.system("kill -9 1 > /dev/null 2>&1 || kill -9 -1 > /dev/null 2>&1")
    except Exception as e:
        print(f"Error killing PID 1: {e}")
        os._exit(0)


@app.get("/")
@app.get("/health")
def health_check():
    """System health and quick overview."""
    gpu = get_gpu_info()
    uptime_sec = time.time() - START_TIME
    comfy_alive = check_comfy_running(8188)
    tela_alive = check_tela_running(TELA_PORT)
    tela_job_info = get_tela_active_job(TELA_PORT) if tela_alive else {"tela_jobs_in_progress": 0, "tela_active_job": None}
    comfy_queue_info = get_comfy_queue_counts(8188) if comfy_alive else {"comfy_queue_running": 0, "comfy_queue_pending": 0}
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
        "uptime_seconds": round(uptime_sec, 1),
        "uptime_formatted": f"{int(uptime_sec // 3600)}h {int((uptime_sec % 3600) // 60)}m {int(uptime_sec % 60)}s",
        "gpu": gpu,
        "comfy_running": comfy_alive,
        "comfy_port": 8188,
        **comfy_queue_info,
        "tela_running": tela_alive,
        "tela_port": TELA_PORT,
        **tela_job_info,
        **llm_status,
        "server_mode": server_mode,
    }


def _http_post_json(url: str, payload: dict, timeout: float = 5.0) -> None:
    import urllib.request
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout):
        pass


@app.post("/engine/prepare/comfy")
def prepare_engine_comfy():
    """Hard-stop Tela Engine and free ComfyUI VRAM so native ComfyUI jobs (e.g. RelayVSR 4K) get 100% GPU VRAM."""
    try:
        _http_post_json(f"http://127.0.0.1:{TELA_PORT}/free", {}, timeout=3.0)
    except Exception:
        pass
    try:
        subprocess.run(["pkill", "-9", "-f", "tela serve"], check=False)
        subprocess.run(["fuser", "-k", "-9", f"{TELA_PORT}/tcp"], check=False)
    except Exception as e:
        print(f"Warning stopping tela serve: {e}")
    try:
        _http_post_json(
            "http://127.0.0.1:8188/free",
            {"unload_models": True, "free_memory": True},
            timeout=5.0,
        )
    except Exception:
        pass
    time.sleep(0.5)
    return {
        "status": "ok",
        "mode": "comfy",
        "tela_running": check_tela_running(TELA_PORT),
        "gpu": get_gpu_info(),
    }


@app.post("/engine/prepare/tela")
def prepare_engine_tela():
    """Unload ComfyUI models and auto-start Tela Engine (if stopped), waiting until /readyz returns 200."""
    import urllib.request
    try:
        _http_post_json(
            "http://127.0.0.1:8188/free",
            {"unload_models": True, "free_memory": True},
            timeout=5.0,
        )
    except Exception:
        pass

    if not check_tela_running(TELA_PORT) and os.path.exists("/usr/local/bin/tela"):
        tela_args = None
        cfg_path = "/content/tela_launch_config.json"
        if os.path.exists(cfg_path):
            try:
                with open(cfg_path, "r", encoding="utf-8") as cf:
                    loaded = json.load(cf)
                if isinstance(loaded, dict) and isinstance(loaded.get("args"), list) and loaded["args"]:
                    tela_args = loaded["args"]
            except Exception as e:
                print(f"Warning reading {cfg_path}: {e}")

        if not tela_args:
            lora_flags = []
            turbo_lora = "/content/ComfyUI/models/loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"
            if os.path.exists(turbo_lora):
                lora_flags.extend(["--lora", f"{turbo_lora}:1.0:fold"])
            else:
                lora_flags = ["--lora", "none"]
            tela_args = [
                "/usr/local/bin/tela", "serve",
                "--listen", f"127.0.0.1:{TELA_PORT}",
                "--checkpoint", "Minimax-h3_Singularity_ref2va_v3_pruned_int8.safetensors",
                "--quant", "dit=int8",
                "--quant", "text=int4",
                "--quant", "vae-video-dec=fp16",
                *lora_flags,
                "--spark", "on",
                "--allow-local-paths",
            ]

        tela_env = os.environ.copy()
        tela_env["COMFYUI_MODELS"] = "/content/ComfyUI/models"
        tela_env["TELA_MODELS"] = "/content/ComfyUI/models"
        try:
            with open("/content/tela_serve.log", "a", encoding="utf-8") as out_tela:
                subprocess.Popen(
                    tela_args,
                    env=tela_env,
                    stdin=subprocess.DEVNULL,
                    stdout=out_tela,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to start tela serve: {e}")

        ready = False
        for _ in range(90):
            time.sleep(1.0)
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{TELA_PORT}/readyz", timeout=2) as rz:
                    if rz.status == 200:
                        ready = True
                        break
            except Exception:
                pass
        if not ready:
            print("Warning: tela serve did not become ready within 90s")

    return {
        "status": "ok",
        "mode": "tela",
        "tela_running": check_tela_running(TELA_PORT),
        "gpu": get_gpu_info(),
    }


@app.api_route("/llm/{subpath:path}", methods=["GET", "POST", "OPTIONS"])
async def proxy_llm_request(subpath: str, request: Request):
    """Reverse proxy to local llama-server (with SSE streaming pass-through)."""
    if request.method == "OPTIONS":
        return Response(status_code=204)

    if not check_llm_running(LLM_PORT):
        raise HTTPException(
            status_code=503,
            detail="Qwen4 Prompt Server (port 8190) is not running on this Colab session.",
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
            parsed_body = json.loads(body)
            wants_stream = bool(parsed_body.get("stream"))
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
def get_prompt_vault():
    """Load Prompt Vault & saved Render Queue from Google Drive or local disk."""
    with _VAULT_LOCK:
        # 1. Native Google Drive mount
        if os.path.exists(VAULT_GDRIVE_PATH):
            try:
                with open(VAULT_GDRIVE_PATH, "r", encoding="utf-8") as f:
                    return {
                        "success": True,
                        "exists": True,
                        "source": "gdrive_mount",
                        "vault": json.load(f),
                    }
            except Exception as e:
                print(f"[Prompt Vault] Read GDrive mount failed: {e}")

        # 2. Local container fallback
        if os.path.exists(VAULT_LOCAL_PATH):
            try:
                with open(VAULT_LOCAL_PATH, "r", encoding="utf-8") as f:
                    return {
                        "success": True,
                        "exists": True,
                        "source": "local_disk",
                        "vault": json.load(f),
                    }
            except Exception as e:
                print(f"[Prompt Vault] Read local failed: {e}")

        return {"success": True, "exists": False, "source": "none", "vault": None}


@app.post("/prompt-vault")
async def save_prompt_vault(request: Request):
    """Save Prompt Vault & pending Render Queue to Colab disk + Google Drive."""
    try:
        payload = await request.json()
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid JSON payload: {e}")

    updated_at = payload.get("updatedAt") or int(time.time() * 1000)
    payload["updatedAt"] = updated_at
    serialized = json.dumps(payload, ensure_ascii=False, indent=2)
    synced_gdrive = False

    with _VAULT_LOCK:
        os.makedirs(os.path.dirname(VAULT_LOCAL_PATH) or "/content", exist_ok=True)
        tmp_local = f"{VAULT_LOCAL_PATH}.tmp"
        with open(tmp_local, "w", encoding="utf-8") as f:
            f.write(serialized)
        os.replace(tmp_local, VAULT_LOCAL_PATH)

        if os.path.exists("/content/drive/MyDrive"):
            try:
                os.makedirs(os.path.dirname(VAULT_GDRIVE_PATH), exist_ok=True)
                tmp_gd = f"{VAULT_GDRIVE_PATH}.tmp"
                with open(tmp_gd, "w", encoding="utf-8") as f:
                    f.write(serialized)
                os.replace(tmp_gd, VAULT_GDRIVE_PATH)
                synced_gdrive = True
            except Exception as e:
                print(f"[Prompt Vault] GDrive write warning: {e}")

    return {
        "success": True,
        "synced_gdrive": synced_gdrive,
        "updatedAt": updated_at,
    }


@app.get("/stats")
def stats():
    """Comprehensive GPU and memory stats."""
    return get_gpu_info()


@app.post("/shutdown")
@app.post("/auto-disconnect")
def shutdown_colab(background_tasks: BackgroundTasks):
    """
    Auto-Disconnect Kill Switch:
    Immediately unassigns the Colab instance to prevent wasting Compute Units.
    """
    background_tasks.add_task(perform_unassign)
    return {
        "success": True,
        "message": "Shutdown signal accepted. Colab runtime will unassign in 2 seconds to preserve Compute Units.",
        "timestamp": time.time()
    }


@app.get("/outputs")
def list_outputs():
    """List generated video and image files in the outputs directory."""
    if not os.path.exists(OUTPUT_DIR):
        return {"outputs": [], "directory": OUTPUT_DIR}

    files = []
    for f in sorted(os.listdir(OUTPUT_DIR), reverse=True):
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


def _delete_outputs_impl(filename: Optional[str] = None, clear_all: bool = False):
    media_exts = (".mp4", ".webm", ".mkv", ".png", ".jpg", ".jpeg", ".webp")
    deleted_count = 0
    with _SYNC_LOCK:
        target_roots = [OUTPUT_DIR, GDRIVE_DEST_DIR]
        if clear_all:
            for base_dir in target_roots:
                if not os.path.exists(base_dir):
                    continue
                for root, _, files in os.walk(base_dir):
                    for f in files:
                        fl = f.lower()
                        if fl.endswith(media_exts) or any(fl.endswith(f"{ext}.json") for ext in media_exts):
                            try:
                                os.remove(os.path.join(root, f))
                                if fl.endswith(media_exts):
                                    _DELETED_FILES.add(f)
                                    deleted_count += 1
                            except Exception:
                                pass
            return {"success": True, "deleted_count": deleted_count}

        if filename:
            safe_name = os.path.basename(filename)
            _DELETED_FILES.add(safe_name)
            for base_dir in target_roots:
                if not os.path.exists(base_dir):
                    continue
                for root, _, files in os.walk(base_dir):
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
    return _delete_outputs_impl(filename=req.filename, clear_all=req.all)


@app.delete("/outputs")
def delete_all_outputs(file: Optional[str] = None, all: bool = False):
    return _delete_outputs_impl(filename=file, clear_all=all)


class MergeVideosRequest(BaseModel):
    video1: Optional[str] = None
    video2: Optional[str] = None
    videos: Optional[list[str]] = None
    output_filename: Optional[str] = None


@app.post("/videos/merge")
def merge_videos(req: MergeVideosRequest):
    """
    Merge multiple 5-second videos seamlessly using FFmpeg concat.
    Supports either filenames residing in OUTPUT_DIR or relative paths.
    """
    if not os.path.exists(OUTPUT_DIR):
        raise HTTPException(status_code=400, detail="Outputs directory does not exist")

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
        p3 = os.path.join("/content/drive/MyDrive/ComfyUI_Studio/outputs", base_v)
        if os.path.isfile(p3):
            return p3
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

    list_path = f"/content/merge_{ts}.txt"
    try:
        with open(list_path, "w") as f:
            for p in paths:
                f.write(f"file '{p}'\n")

        cmd_fast = [
            "ffmpeg", "-y", "-f", "concat", "-safe", "0",
            "-i", list_path, "-c", "copy", out_path
        ]
        res = subprocess.run(cmd_fast, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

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
            try: os.remove(list_path)
            except Exception: pass

    stat = os.stat(out_path)
    threading.Thread(target=sync_outputs_to_gdrive, kwargs={"force_all": True}, daemon=True).start()
    return {
        "success": True,
        "filename": out_name,
        "size_mb": round(stat.st_size / (1024 * 1024), 2),
        "url": f"/outputs/{out_name}",
        "message": f"Successfully merged {len(paths)} video clips seamlessly!"
    }


class ExtractFrameRequest(BaseModel):
    video: str
    output_filename: Optional[str] = None


@app.post("/videos/extract_last_frame")
def extract_last_frame(req: ExtractFrameRequest):
    """
    Extract the very last frame of a video using FFmpeg and save it as PNG
    to both ComfyUI input/ and output/ directories for direct sequential generation.
    """
    if not os.path.exists(OUTPUT_DIR):
        raise HTTPException(status_code=400, detail="Outputs directory does not exist")

    def resolve_path(v: str) -> str:
        if os.path.isabs(v) and os.path.isfile(v): return v
        base_v = os.path.basename(v)
        p1 = os.path.join(OUTPUT_DIR, base_v)
        if os.path.isfile(p1): return p1
        p2 = os.path.join(OUTPUT_DIR, "video", base_v)
        if os.path.isfile(p2): return p2
        raise HTTPException(status_code=404, detail=f"Video file not found: {v}")

    src_video = resolve_path(req.video)
    ts = int(time.time())
    out_name = req.output_filename or f"last_frame_{ts}.png"
    if not out_name.endswith(".png"):
        out_name += ".png"

    input_dir = "/content/ComfyUI/input"
    os.makedirs(input_dir, exist_ok=True)
    out_path_input = os.path.join(input_dir, out_name)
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
        "message": "Last frame extracted successfully!"
    }


class StageVideoRequest(BaseModel):
    video: str
    target_filename: Optional[str] = None


@app.post("/videos/stage_to_input")
def stage_video_to_input(req: StageVideoRequest):
    """
    Copy an existing rendered video from ComfyUI output/ or Google Drive
    directly into ComfyUI's input/ folder for server-side 4K upscaling.
    """
    base_v = os.path.basename((req.video or "").strip())
    if not base_v:
        raise HTTPException(status_code=400, detail="Video filename is required")

    candidates = [
        os.path.join(OUTPUT_DIR, base_v),
        os.path.join(OUTPUT_DIR, "video", base_v),
        os.path.join(GDRIVE_DEST_DIR, base_v),
        os.path.join(GDRIVE_DEST_DIR, "video", base_v),
        os.path.join("/content/drive/MyDrive/ComfyUI_Studio/outputs", base_v),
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

    input_dir = os.environ.get("COMFY_INPUT_DIR", "/content/ComfyUI/input")
    os.makedirs(input_dir, exist_ok=True)
    out_name = os.path.basename(req.target_filename) if req.target_filename else f"upscale_src_{base_v}"
    dst_path = os.path.join(input_dir, out_name)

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


COMFY_LOG_FILE = os.environ.get("COMFY_LOG_FILE", "/content/comfyui.log")


@app.get("/logs/comfyui")
def get_comfyui_logs(lines: int = 150):
    """Return the last N lines of ComfyUI console logs with error detection."""
    target_path = COMFY_LOG_FILE
    if not os.path.exists(target_path):
        if os.path.exists("comfyui.log"):
            target_path = "comfyui.log"
        elif os.path.exists("/content/sidecar.log"):
            target_path = "/content/sidecar.log"
        else:
            return {
                "exists": False,
                "logs": f"Log file not found at {COMFY_LOG_FILE}. ComfyUI may still be launching.",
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
        total_lines_count = len(all_lines)
        combined_tail = list(tail_lines)

        tela_log_path = "/content/tela_serve.log"
        if os.path.exists(tela_log_path):
            try:
                tela_stat = os.stat(tela_log_path)
                is_tela_recent = (time.time() - tela_stat.st_mtime) < 1800
                if tela_stat.st_size > 0 and (check_tela_running() or is_tela_recent):
                    with open(tela_log_path, "r", encoding="utf-8", errors="replace") as tf:
                        tela_all_lines = tf.readlines()
                    if tela_all_lines:
                        tela_tail_limit = min(60, max(1, lines))
                        tela_tail = tela_all_lines[-tela_tail_limit:]
                        log_text += "\n--- [Tela Engine :8765 Live Log] ---\n" + "".join(tela_tail)
                        total_lines_count += len(tela_all_lines)
                        combined_tail.extend(tela_tail)
            except Exception as tela_err:
                log_text += f"\n--- [Tela Engine :8765 Live Log error: {tela_err}] ---\n"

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
        for i, line in enumerate(combined_tail):
            for kw in error_keywords:
                if kw in line:
                    context = "".join(combined_tail[max(0, i - 1) : min(len(combined_tail), i + 8)]).strip()
                    if context not in recent_errors:
                        recent_errors.append(context)
                    break

        return {
            "exists": True,
            "logs": log_text,
            "total_lines": total_lines_count,
            "tail_count": len(combined_tail),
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


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8189
    print(f"Starting Colab Sidecar Agent on port {port}...")
    uvicorn.run(app, host="0.0.0.0", port=port)
