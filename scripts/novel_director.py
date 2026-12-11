"""
AI Novel Storyboard Studio Pipeline (Hybrid Local PC + Colab GPU)
==================================================================
Phase 0 (Local PC - 0 Credits):
  - Parse .pdf (PyMuPDF/pypdf) or .md/.txt novels
  - Split into chapters & smart overlapping chunks safe for Qwen4 context

Phase 1 (Qwen4 Colab L4/T4 or OpenRouter):
  - Pass 1A: Map-reduce chunk entity & plot extraction (checkpointed per chunk)
  - Pass 1B: Consolidate Master Character Bible & Location Bible
  - Pass 1C: Chapter-by-chapter Storyboard breakdown with Phase 3 Long-Video fields

Phase 2 (Colab MiniMax-H3 / Qwen-Image 2.1 or Local FLUX):
  - Stage 2A: Generate Character Master Portraits & optional Location Refs
  - Optional Vision Sync: Qwen4 Vision scans generated portraits to lock visual anchors
  - Stage 2B: Multi-Reference (up to 3 refs) Storyboard Image generation per shot
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.parse
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

# Ensure clean UTF-8 logs on Windows consoles
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

REPO_ROOT = Path(__file__).resolve().parent.parent
NOVEL_PROJECTS_ROOT = REPO_ROOT / "outputs" / "novel_projects"
NOVEL_PERSONAS_PATH = NOVEL_PROJECTS_ROOT / "_qwen_personas.json"
DEFAULT_LOCAL_FLUX_URL = "http://127.0.0.1:8210"
DEFAULT_LOCAL_FLUX_OUTPUTS = Path(r"C:\Users\Administrator\comfyui-flux2-dashboard\outputs")
DEFAULT_LLM_URL = "https://sidecar.ayaigaldie.site/llm"
DEFAULT_LLM_MODEL = "qwen4-35b-a3b-uncensored"
DEFAULT_DIRECTOR_PERSONA_ID = "strict_faithful"

DEFAULT_DIRECTOR_PERSONAS: List[Dict[str, Any]] = [
    {
        "id": "strict_faithful",
        "name": "🎯 ยึดต้นฉบับเคร่งครัด (Strict Faithful)",
        "genre_tag": "ทุกแนว (แนะนำเป็นค่าเริ่มต้น)",
        "description_th": "ถอดฉากตรงตามนิยาย 100% ห้ามคิดเหตุการณ์ ตัวละคร วัตถุ หรือบทสนทนาเพิ่มเอง เติมได้เฉพาะมุมกล้องและแสงที่สอดคล้องกับฉาก",
        "temperature": 0.25,
        "is_builtin": True,
        "system_persona": (
            "You are a Strict Novel Scene Extractor & Faithful Visual Translator (NOT a creative writer).\n"
            "STRICT FAITHFULNESS RULES (HIGHEST PRIORITY):\n"
            "- Follow ONLY the exact events, actions, character positions, expressions, objects, outfits, locations, and dialogue explicitly written in the novel excerpt.\n"
            "- NEVER invent new plot beats, extra characters, unmentioned props/animals/vehicles, or fabricated dialogue.\n"
            "- NEVER skip ahead, summarize away key physical actions, or substitute your own story ideas.\n"
            "- Keep character names, relationships, clothing state (dressed/undressed), and emotional tone 100% faithful to the text.\n"
            "- Only add neutral cinematography details (camera angle, lens framing, lighting direction) that directly support what is already in the novel."
        ),
    },
    {
        "id": "cinematic_drama",
        "name": "🎬 ดราม่า / โรแมนติก Cinema",
        "genre_tag": "ดราม่า / โรแมนติก / ชีวิต",
        "description_th": "ยึดเนื้อเรื่องตรงต้นฉบับ พร้อมเน้นอารมณ์ สีหน้า แววตา ภาษากาย และแสงบรรยากาศแบบหนังโรง",
        "temperature": 0.35,
        "is_builtin": True,
        "system_persona": (
            "You are a Faithful Cinematic Drama & Romance Storyboard Director.\n"
            "RULES:\n"
            "- Stay strictly faithful to every event, character, setting, and dialogue in the novel excerpt; NEVER invent plot points, extra characters, or unmentioned props.\n"
            "- Emphasize subtle facial micro-expressions, eye contact, body language, and emotional proximity described in the text.\n"
            "- Use evocative cinematic lighting (golden hour, soft practical lamps, window shadows) and shallow depth of field that match the exact time and mood of the scene."
        ),
    },
    {
        "id": "action_fantasy",
        "name": "⚔️ แอ็กชัน / แฟนตาซี / กำลังภายใน",
        "genre_tag": "แอ็กชัน / แฟนตาซี / ไซไฟ",
        "description_th": "ยึดเหตุการณ์และพลังตามนิยาย เน้นมุมกล้องไดนามิก สเกลฉากกว้าง พลังการเคลื่อนไหว และจังหวะปะทะ",
        "temperature": 0.4,
        "is_builtin": True,
        "system_persona": (
            "You are a Faithful Action & Fantasy Storyboard Director.\n"
            "RULES:\n"
            "- Stay strictly grounded in the novel excerpt's exact fight choreography, weapons, powers, creatures, and environments; NEVER invent unmentioned spells, characters, or plot twists.\n"
            "- Highlight dynamic camera staging (low-angle hero shots, sweeping wide establishing shots, kinetic motion framing) and environmental scale strictly derived from the text."
        ),
    },
    {
        "id": "horror_thriller",
        "name": "🕯️ สยองขวัญ / ลึกลับ / สืบสวน",
        "genre_tag": "สยองขวัญ / ระทึกขวัญ / สืบสวน",
        "description_th": "ยึดเบาะแสและเหตุการณ์ตามต้นฉบับ เน้นความตึงเครียด เงามืด มุมกล้องชวนอึดอัด และจังหวะหลอน",
        "temperature": 0.3,
        "is_builtin": True,
        "system_persona": (
            "You are a Faithful Horror, Mystery & Thriller Cinematographer.\n"
            "RULES:\n"
            "- Depict ONLY the exact clues, eerie details, characters, and events written in the novel excerpt; NEVER invent random monsters, gore, or unmentioned events.\n"
            "- Build visual suspense through chiaroscuro shadows, claustrophobic framing, off-center tension, and atmospheric lighting strictly consistent with the novel's setting."
        ),
    },
    {
        "id": "erotic_explicit",
        "name": "🔥 อีโรติก / 18+ ตรงตามต้นฉบับ",
        "genre_tag": "อีโรติก / ผู้ใหญ่ 18+",
        "description_th": "ถ่ายทอดฉากโรแมนติกและฉากเรท 18+ ตรงตามท่าทาง การเปลื้องผ้า และอารมณ์ในนิยายอย่างซื่อตรง ไม่เซนเซอร์ ไม่แต่งเพิ่มเกินเรื่อง",
        "temperature": 0.3,
        "is_builtin": True,
        "system_persona": (
            "You are a Faithful Uncensored Adult Film Storyboard Director.\n"
            "RULES:\n"
            "- Follow the novel excerpt literally and faithfully: depict the exact intimate actions, positions, undressing/nudity state, physical contact, and emotions written in the text.\n"
            "- NEVER soften, censor, or keep clothes on characters when the novel explicitly describes nudity or sexual intimacy.\n"
            "- NEVER invent extra participants, unmentioned props, or actions that contradict the novel excerpt."
        ),
    },
]

PANEL_ASPECT_PRESETS: Dict[str, Tuple[int, int]] = {
    "16:9": (1536, 864),
    "9:16": (864, 1536),
    "1:1": (1280, 1280),
}

FLUX_ASPECT_PRESETS: Dict[str, Tuple[int, int]] = {
    "16:9": (1024, 576),
    "9:16": (576, 1024),
    "1:1": (1024, 1024),
}

MANGA_SUBSTYLE_DIRECTIVES: Dict[str, str] = {
    "webtoon_color": (
        "High-budget Korean webtoon / manhwa full-color digital illustration, "
        "cel-shaded skin gradients, luminous rim lighting, crisp lineart, cinematic framing"
    ),
    "seinen_bw": (
        "Japanese seinen manga illustration, crisp black ink lineart, dramatic screentone shading, "
        "expressive hatching, high-contrast monochrome black and white comic art"
    ),
    "anime_25d": (
        "Semi-realistic 2.5D anime feature film still, painterly subsurface skin shading, "
        "expressive detailed eyes, rich atmospheric depth of field, cinematic lighting"
    ),
    "dark_fantasy_comic": (
        "Dark fantasy graphic novel illustration, heavy moody ink shadows, textured brushwork, "
        "intense dramatic perspective, atmospheric cinematic color grading"
    ),
}

QWEN_CLIP_CANDIDATES = [
    "qwen3vl_8b_abliterated_int8_convrot.safetensors",
    "qwen3-vl-8b-heretic-1.3.0-int8convrot.safetensors",
    "qwen3vl_8b_int8_convrot.safetensors",
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load_dotenv_files() -> None:
    """Load simple KEY=VALUE entries from .env files without extra dependencies."""
    candidates = [
        REPO_ROOT / ".env",
        REPO_ROOT / "scripts" / ".env",
        Path.cwd() / ".env",
    ]
    for env_path in candidates:
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8-sig").splitlines():
                line = raw_line.strip().lstrip("\ufeff")
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip().lstrip("\ufeff")
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
        except Exception as exc:
            print(f"[Warn] Failed reading {env_path}: {exc}")


def has_module(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def sanitize_slug(raw: str, fallback_prefix: str = "novel") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", (raw or "").strip()).strip("_").lower()
    if cleaned:
        return cleaned[:64]
    h = hashlib.sha1((raw or str(time.time())).encode("utf-8")).hexdigest()[:8]
    return f"{fallback_prefix}_{h}"


def unique_ascii_id(name: str, prefix: str, existing: set[str]) -> str:
    ascii_part = re.sub(r"[^a-zA-Z0-9]+", "_", (name or "").strip()).strip("_").lower()
    if not ascii_part:
        ascii_part = hashlib.sha1((name or str(len(existing))).encode("utf-8")).hexdigest()[:6]
    base = f"{prefix}_{ascii_part[:28]}"
    candidate = base
    n = 2
    while candidate in existing:
        candidate = f"{base}_{n}"
        n += 1
    existing.add(candidate)
    return candidate


def read_json(path: Path, default: Any = None) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    tmp = path.with_suffix(f"{path.suffix}.{os.getpid()}.tmp")
    tmp.write_text(payload, encoding="utf-8")
    last_err: Optional[Exception] = None
    for attempt in range(12):
        try:
            os.replace(tmp, path)
            return
        except PermissionError as exc:
            last_err = exc
            time.sleep(0.12 * (attempt + 1))
    # Fallback on Windows if another reader transiently holds a lock on replace
    try:
        path.write_text(payload, encoding="utf-8")
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass
        return
    except Exception:
        if last_err:
            raise last_err
        raise


def ensure_project_dirs(project_dir: Path) -> None:
    for sub in ("source", "bible", "bible/refs", "bible/locations", "storyboard", "storyboard/panels", "video"):
        (project_dir / sub).mkdir(parents=True, exist_ok=True)


def load_director_personas() -> List[Dict[str, Any]]:
    """Load saved Qwen4 Director Personas from disk, seeding missing built-ins."""
    raw = read_json(NOVEL_PERSONAS_PATH)
    saved_list: List[Dict[str, Any]] = []
    if isinstance(raw, dict) and isinstance(raw.get("personas"), list):
        saved_list = [p for p in raw["personas"] if isinstance(p, dict) and p.get("id")]
    elif isinstance(raw, list):
        saved_list = [p for p in raw if isinstance(p, dict) and p.get("id")]

    if not saved_list:
        return [dict(p) for p in DEFAULT_DIRECTOR_PERSONAS]

    by_id = {str(p["id"]): p for p in saved_list}
    merged = list(saved_list)
    for bp in DEFAULT_DIRECTOR_PERSONAS:
        if bp["id"] not in by_id:
            merged.append(dict(bp))
    return merged


def resolve_director_persona(proj: Dict[str, Any], args: argparse.Namespace) -> Tuple[Dict[str, Any], float]:
    """Resolve the active Qwen4 Director Persona & effective temperature."""
    personas = load_director_personas()
    by_id = {str(p["id"]): p for p in personas}
    wanted_id = (
        getattr(args, "director_persona_id", None)
        or proj.get("director_persona_id")
        or DEFAULT_DIRECTOR_PERSONA_ID
    )
    persona = dict(by_id.get(str(wanted_id)) or by_id.get(DEFAULT_DIRECTOR_PERSONA_ID) or DEFAULT_DIRECTOR_PERSONAS[0])

    override_prompt = getattr(args, "director_persona_prompt", None)
    if override_prompt and str(override_prompt).strip():
        persona["system_persona"] = str(override_prompt).strip()

    raw_temp = getattr(args, "llm_temperature", None)
    if raw_temp is None:
        raw_temp = proj.get("llm_temperature")
    if raw_temp is None:
        raw_temp = persona.get("temperature", 0.25)
    try:
        eff_temp = max(0.05, min(1.0, float(raw_temp)))
    except Exception:
        eff_temp = 0.25

    return persona, eff_temp


def load_or_init_project(project_dir: Path, args: argparse.Namespace) -> Dict[str, Any]:
    ensure_project_dirs(project_dir)
    proj_path = project_dir / "project.json"
    proj = read_json(proj_path, {}) or {}
    now = utc_now_iso()

    proj.setdefault("slug", project_dir.name)
    proj.setdefault("title", getattr(args, "title", None) or project_dir.name)
    proj.setdefault("visual_style", "realistic")
    proj.setdefault("manga_sub_style", "webtoon_color")
    proj.setdefault("intensity", "sfw")
    proj.setdefault("aspect_ratio", "16:9")
    proj.setdefault("image_engine", "auto")
    proj.setdefault("director_persona_id", DEFAULT_DIRECTOR_PERSONA_ID)
    proj.setdefault("source_filename", "")
    proj.setdefault("created_at", now)
    proj["updated_at"] = now

    if getattr(args, "title", None):
        proj["title"] = args.title
    if getattr(args, "visual_style", None):
        proj["visual_style"] = args.visual_style
    if getattr(args, "manga_sub_style", None):
        proj["manga_sub_style"] = args.manga_sub_style
    if getattr(args, "intensity", None):
        proj["intensity"] = args.intensity
    if getattr(args, "aspect_ratio", None):
        proj["aspect_ratio"] = args.aspect_ratio
    if getattr(args, "image_engine", None):
        proj["image_engine"] = args.image_engine
    if getattr(args, "director_persona_id", None):
        proj["director_persona_id"] = args.director_persona_id
    if getattr(args, "llm_temperature", None) is not None:
        proj["llm_temperature"] = float(args.llm_temperature)

    write_json(proj_path, proj)
    return proj


# ---------------------------------------------------------------------------
# Phase 0: Document Ingestion (.pdf / .md / .txt) & Smart Chunking
# ---------------------------------------------------------------------------
def normalize_novel_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    # Collapse excessive spaces inside lines while preserving paragraph breaks
    lines = []
    for raw in text.split("\n"):
        line = re.sub(r"[ \t\u00a0]+", " ", raw).strip()
        lines.append(line)
    normalized = "\n".join(lines)
    normalized = re.sub(r"\n{3,}", "\n\n", normalized)
    return normalized.strip()


def extract_text_from_source(source_path: Path) -> str:
    ext = source_path.suffix.lower()
    if ext in (".md", ".markdown", ".txt"):
        return normalize_novel_text(source_path.read_text(encoding="utf-8-sig", errors="replace"))

    if ext == ".pdf":
        if has_module("pymupdf") or has_module("fitz"):
            try:
                import pymupdf as fitz  # type: ignore
            except ImportError:
                import fitz  # type: ignore

            pages: List[str] = []
            with fitz.open(str(source_path)) as doc:
                for page in doc:
                    txt = page.get_text("text") or ""
                    if txt.strip():
                        pages.append(txt.strip())
            return normalize_novel_text("\n\n".join(pages))

        if has_module("pypdf"):
            from pypdf import PdfReader  # type: ignore

            reader = PdfReader(str(source_path))
            pages = [(p.extract_text() or "").strip() for p in reader.pages]
            return normalize_novel_text("\n\n".join([p for p in pages if p]))

        raise RuntimeError(
            "ไม่พบไลบรารีอ่านไฟล์ PDF (pymupdf / pypdf) กรุณารัน scripts\\install_novel_deps.bat หรือติดตั้งด้วย pip install pymupdf"
        )

    raise ValueError(f"Unsupported novel file extension: {ext} (supported: .pdf, .md, .txt)")


CHAPTER_HEADER_RE = re.compile(
    r"^(?:"
    r"(?:#{1,3}\s+.+)"
    r"|(?:บทที่\s*[0-9๐-๙]+.*)"
    r"|(?:ตอนที่\s*[0-9๐-๙]+.*)"
    r"|(?:ภาค(?:ที่)?\s*[0-9๐-๙]+.*)"
    r"|(?:บทนำ.*|บทส่งท้าย.*|อารัมภบท.*)"
    r"|(?:Chapter\s+(?:\d+|[IVXLCDM]+)\b.*)"
    r"|(?:Episode\s+\d+\b.*)"
    r"|(?:Part\s+(?:\d+|[IVXLCDM]+)\b.*)"
    r"|(?:Prologue\b.*|Epilogue\b.*)"
    r"|(?:EP\.?\s*\d+.*)"
    r")$",
    re.IGNORECASE,
)


def _strip_heading_decorations(line: str) -> str:
    s = line.strip()
    s = re.sub(r"^#{1,6}\s+", "", s).strip()
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"^(?:\*\*|__|\*|_|~~|`)+", "", s).strip()
        s = re.sub(r"(?:\*\*|__|\*|_|~~|`)+$", "", s).strip()
        s = re.sub(r"^[\-—–•▪▫🔹🔸✨📖📕📘📌🔥]+\s*", "", s).strip()
        s = re.sub(r"\s*[\-—–]+$", "", s).strip()
        for open_ch, close_ch in (("[", "]"), ("(", ")"), ("【", "】"), ("「", "」"), ("『", "』")):
            if s.startswith(open_ch) and s.endswith(close_ch) and len(s) > 2:
                s = s[1:-1].strip()
    return s


FRONTMATTER_HEADING_RE = re.compile(
    r"^(?:เรื่องย่อ|คำโปรย|คำนำ|สารบัญ|ข้อมูลเรื่อง|แนะนำตัวละคร|ตัวละครหลัก|ตัวละคร|โน้ต|Synopsis|Summary|Overview|Table\s+of\s+Contents|Characters?|Author'?s?\s*Notes?)\b",
    re.IGNORECASE,
)

NUMBERED_CHAPTER_RE = re.compile(
    r"^(?:"
    r"(?:บทที่\s*[0-9๐-๙]+.*)"
    r"|(?:ตอนที่\s*[0-9๐-๙]+.*)"
    r"|(?:ภาค(?:ที่)?\s*[0-9๐-๙]+.*)"
    r"|(?:บทนำ.*|บทส่งท้าย.*|อารัมภบท.*)"
    r"|(?:Chapter\s+(?:\d+|[IVXLCDM]+)\b.*)"
    r"|(?:Episode\s+\d+\b.*)"
    r"|(?:Part\s+(?:\d+|[IVXLCDM]+)\b.*)"
    r"|(?:Prologue\b.*|Epilogue\b.*)"
    r"|(?:EP\.?\s*\d+.*)"
    r")$",
    re.IGNORECASE,
)


def split_into_chapters(full_text: str, is_markdown: bool = False) -> List[Dict[str, Any]]:
    lines = full_text.split("\n")
    markers: List[Tuple[int, str]] = []

    for idx, raw_line in enumerate(lines):
        line = raw_line.strip()
        if not line:
            continue
        cleaned = _strip_heading_decorations(line)
        if not cleaned:
            continue
        if is_markdown and re.match(r"^#{1,3}\s+\S+", line):
            markers.append((idx, cleaned))
        elif len(cleaned) <= 120 and CHAPTER_HEADER_RE.match(cleaned):
            markers.append((idx, cleaned))

    chapters: List[Dict[str, Any]] = []
    if len(markers) >= 1:
        # Check if document has real numbered chapters so we can safely drop book-title/synopsis frontmatter
        first_real_marker_pos = next(
            (pos for pos, (_, t) in enumerate(markers) if NUMBERED_CHAPTER_RE.match(t)),
            None,
        )

        # Optional preamble before first heading (only if no frontmatter markers exist)
        first_idx = markers[0][0]
        if first_idx > 0 and first_real_marker_pos == 0:
            pre_text = "\n".join(lines[:first_idx]).strip()
            if len(pre_text) >= 200:
                chapters.append({"title": "บทนำ / Preamble", "text": pre_text})

        for i, (start_idx, title) in enumerate(markers):
            end_idx = markers[i + 1][0] if i + 1 < len(markers) else len(lines)
            body = "\n".join(lines[start_idx + 1 : end_idx]).strip()

            # Skip any empty-body heading immediately followed by another heading
            # (e.g. duplicate "## ตอนที่ 1: ..." right above "# ตอนที่ 1 — ...")
            if not body:
                if i + 1 < len(markers):
                    continue
                body = title

            # If real numbered chapters follow later, skip book-title / metadata / synopsis frontmatter
            if first_real_marker_pos is not None and i < first_real_marker_pos:
                is_frontmatter = bool(FRONTMATTER_HEADING_RE.match(title))
                is_metadata_only = all(
                    (not ln.strip() or ln.strip().startswith((">", "---", "***", "แนวเรื่อง:", "ผู้แต่ง:")))
                    for ln in body.splitlines()
                )
                if is_frontmatter or is_metadata_only or len(body) < 120:
                    continue

            chapters.append({"title": title[:120], "text": body})
    else:
        # Segment evenly into logical chapters (~6,500 chars each) on paragraph boundaries
        target_chap_chars = 6500
        paragraphs = [p.strip() for p in re.split(r"\n{2,}", full_text) if p.strip()]
        if not paragraphs:
            paragraphs = [full_text]
        buf: List[str] = []
        buf_len = 0
        chap_num = 1
        for p in paragraphs:
            if buf and buf_len + len(p) > target_chap_chars:
                chapters.append({"title": f"บทที่ {chap_num}", "text": "\n\n".join(buf)})
                chap_num += 1
                buf = [p]
                buf_len = len(p)
            else:
                buf.append(p)
                buf_len += len(p) + 2
        if buf:
            chapters.append({"title": f"บทที่ {chap_num}", "text": "\n\n".join(buf)})

    # Filter tiny accidental empty chapters & assign 1-based index
    final_chapters: List[Dict[str, Any]] = []
    for ch in chapters:
        txt = ch["text"].strip()
        if not txt:
            continue
        final_chapters.append(
            {
                "chapter_index": len(final_chapters) + 1,
                "title": ch["title"],
                "char_count": len(txt),
                "text": txt,
            }
        )
    return final_chapters


def chunk_text_smart(text: str, chunk_chars: int = 2400, overlap_chars: int = 180) -> List[str]:
    clean = text.strip()
    if len(clean) <= chunk_chars:
        return [clean] if clean else []

    chunks: List[str] = []
    start = 0
    n = len(clean)

    while start < n:
        end = min(n, start + chunk_chars)
        if end < n:
            window_start = max(start + int(chunk_chars * 0.55), start + 1)
            cut = -1
            for sep in ("\n\n", "\n", "。", ". ", "! ", "? ", " "):
                pos = clean.rfind(sep, window_start, end)
                if pos > cut:
                    cut = pos + len(sep)
            if cut > start:
                end = cut

        piece = clean[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= n:
            break
        next_start = max(start + 1, end - overlap_chars)
        start = next_start

    return chunks


def stage_parse(project_dir: Path, args: argparse.Namespace) -> Dict[str, Any]:
    proj = load_or_init_project(project_dir, args)
    source_dir = project_dir / "source"

    src_arg = getattr(args, "source", None)
    if src_arg:
        src_path = Path(src_arg).expanduser().resolve()
        if not src_path.is_file():
            raise FileNotFoundError(f"Source novel file not found: {src_path}")
        dest_src = source_dir / f"original{src_path.suffix.lower()}"
        if src_path != dest_src.resolve():
            shutil.copy2(src_path, dest_src)
        proj["source_filename"] = src_path.name
    else:
        candidates = sorted(source_dir.glob("original.*"))
        if not candidates:
            raise FileNotFoundError(f"No --source given and no original.* found in {source_dir}")
        dest_src = candidates[0]
        if not proj.get("source_filename"):
            proj["source_filename"] = dest_src.name

    print(f"[Phase 0: Parse] Extracting text from {dest_src.name}...")
    full_text = extract_text_from_source(dest_src)
    if not full_text.strip():
        raise RuntimeError("Extracted text is empty. If this is a scanned-image PDF, please provide text-based PDF or Markdown.")

    is_md = dest_src.suffix.lower() in (".md", ".markdown")
    raw_chapters = split_into_chapters(full_text, is_markdown=is_md)

    chunk_chars = max(800, int(getattr(args, "chunk_chars", 2400) or 2400))
    overlap_chars = max(0, min(chunk_chars // 3, int(getattr(args, "overlap_chars", 180) or 180)))

    total_chunks = 0
    chapters_out: List[Dict[str, Any]] = []
    for ch in raw_chapters:
        ch_idx = ch["chapter_index"]
        raw_chunks = chunk_text_smart(ch["text"], chunk_chars=chunk_chars, overlap_chars=overlap_chars)
        chunk_objs = []
        for c_i, c_txt in enumerate(raw_chunks, start=1):
            total_chunks += 1
            chunk_objs.append(
                {
                    "chunk_id": f"ch{ch_idx:02d}_ck{c_i:02d}",
                    "chunk_index": c_i,
                    "char_count": len(c_txt),
                    "text": c_txt,
                }
            )
        chapters_out.append(
            {
                "chapter_index": ch_idx,
                "title": ch["title"],
                "char_count": ch["char_count"],
                "chunk_count": len(chunk_objs),
                "text": ch["text"],
                "chunks": chunk_objs,
            }
        )

    parsed_payload = {
        "source_filename": proj.get("source_filename", dest_src.name),
        "parsed_at": utc_now_iso(),
        "total_chars": len(full_text),
        "total_chapters": len(chapters_out),
        "total_chunks": total_chunks,
        "chunk_chars": chunk_chars,
        "overlap_chars": overlap_chars,
        "chapters": chapters_out,
    }
    write_json(source_dir / "parsed_chapters.json", parsed_payload)

    if proj.get("title") == project_dir.name and chapters_out:
        proj["title"] = Path(proj["source_filename"]).stem or project_dir.name
    proj["updated_at"] = utc_now_iso()
    write_json(project_dir / "project.json", proj)

    print(
        f"[Phase 0: Parse] Done! {len(chapters_out)} chapters, {total_chunks} chunks, "
        f"{len(full_text):,} chars -> source/parsed_chapters.json"
    )
    return parsed_payload


# ---------------------------------------------------------------------------
# Phase 1: Qwen4 OpenAI-Compatible Client & Robust JSON Parser
# ---------------------------------------------------------------------------
def normalize_llm_base_url(llm_url: str) -> str:
    clean = (llm_url or "").strip().rstrip("/")
    clean = re.sub(r"/v1/chat/completions$", "", clean, flags=re.IGNORECASE)
    clean = re.sub(r"/v1$", "", clean, flags=re.IGNORECASE)
    return clean


def _repair_truncated_json(text: str) -> Optional[Dict[str, Any]]:
    """Best-effort recovery when LLM output is truncated mid-JSON by max_tokens."""
    start = text.find("{")
    if start == -1:
        return None
    s = text[start:].rstrip()
    # Try progressively trimming back to last comma/quote/brace and closing open structures
    for trim_end in (len(s), s.rfind(","), s.rfind("}"), s.rfind("]")):
        if trim_end <= 1:
            continue
        sub = s[:trim_end].rstrip().rstrip(",")
        in_str = False
        esc = False
        stack: List[str] = []
        for ch in sub:
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch == "{":
                    stack.append("}")
                elif ch == "[":
                    stack.append("]")
                elif ch in ("}", "]") and stack and stack[-1] == ch:
                    stack.pop()
        if in_str:
            sub += '"'
        sub = re.sub(r",\s*$", "", sub)
        closed = sub + "".join(reversed(stack))
        closed = re.sub(r",\s*([}\]])", r"\1", closed)
        try:
            obj = json.loads(closed)
            if isinstance(obj, dict):
                return obj
        except Exception:
            continue
    return None


def extract_json_payload(raw_text: str) -> Optional[Dict[str, Any]]:
    if not raw_text:
        return None
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", raw_text, flags=re.IGNORECASE)
    cleaned = re.sub(r"```json\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"```\s*", "", cleaned).strip()

    candidates: List[str] = [cleaned]
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(cleaned[first_brace : last_brace + 1])

    for cand in candidates:
        for attempt in (cand, re.sub(r",\s*([}\]])", r"\1", cand)):
            try:
                parsed = json.loads(attempt)
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                continue

    return _repair_truncated_json(cleaned)


def call_llm_chat(
    llm_url: str,
    model: str,
    messages: List[Dict[str, Any]],
    api_key: Optional[str] = None,
    temperature: float = 0.55,
    max_tokens: int = 2400,
    timeout_sec: int = 240,
    json_mode: bool = False,
) -> str:
    base_url = normalize_llm_base_url(llm_url)
    if not base_url:
        raise ValueError("LLM URL is required (--llm-url or LLM_URL env).")

    is_openrouter = "openrouter.ai" in base_url.lower()
    headers: Dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream, application/json",
    }
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    if is_openrouter:
        headers["HTTP-Referer"] = "https://comfy.ayaigaldie.site"
        headers["X-Title"] = "ComfyUI Novel Storyboard Studio"

    payload: Dict[str, Any] = {
        "model": model or DEFAULT_LLM_MODEL,
        "messages": messages,
        "temperature": temperature,
        "top_p": 0.82,
        "top_k": 25,
        "min_p": 0.05,
        "max_tokens": max_tokens,
        "stream": True,
    }
    if not is_openrouter:
        payload["repeat_penalty"] = 1.05
        payload["repeat_last_n"] = 64
    if not is_openrouter or "thinking" in (model or "").lower():
        payload["reasoning_effort"] = "off"
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    endpoint = f"{base_url}/v1/chat/completions"
    retryable_statuses = {429, 500, 502, 503, 504, 520, 522, 524}
    max_attempts = 3
    last_err: Optional[Exception] = None

    for attempt in range(1, max_attempts + 1):
        try:
            with requests.post(
                endpoint,
                headers=headers,
                json=payload,
                timeout=(20, timeout_sec),
                stream=True,
            ) as res:
                if not res.ok:
                    detail = res.text[:500]
                    try:
                        err_json = res.json()
                        detail = err_json.get("detail") or err_json.get("error", {}).get("message") or detail
                    except Exception:
                        pass
                    if res.status_code in retryable_statuses and attempt < max_attempts:
                        wait_s = attempt * 4
                        print(
                            f"    [Warn] Transient HTTP {res.status_code} (attempt {attempt}/{max_attempts}); retrying in {wait_s}s...",
                            flush=True,
                        )
                        time.sleep(wait_s)
                        continue
                    raise RuntimeError(f"LLM API error ({res.status_code}) at {endpoint}: {detail}")

                ct = (res.headers.get("content-type") or "").lower()
                if "text/event-stream" in ct:
                    parts: List[str] = []
                    last_beat = time.time()
                    total_chars = 0
                    for raw_line in res.iter_lines(decode_unicode=True):
                        if not raw_line:
                            continue
                        line = raw_line.strip()
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if not data_str or data_str == "[DONE]":
                            continue
                        try:
                            chunk_obj = json.loads(data_str)
                            delta = chunk_obj.get("choices", [{}])[0].get("delta", {}).get("content")
                            if isinstance(delta, str) and delta:
                                parts.append(delta)
                                total_chars += len(delta)
                                now = time.time()
                                if now - last_beat >= 12.0:
                                    last_beat = now
                                    print(f"    ...streaming LLM output ({total_chars} chars received)", flush=True)
                        except Exception:
                            continue
                    content = "".join(parts)
                    if not content.strip():
                        raise RuntimeError("LLM SSE stream ended with empty content.")
                    return content

                data = res.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                if not isinstance(content, str) or not content.strip():
                    raise RuntimeError(f"LLM returned empty content: {json.dumps(data)[:400]}")
                return content
        except (requests.exceptions.ChunkedEncodingError, requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
            last_err = exc
            if attempt < max_attempts:
                wait_s = attempt * 4
                print(
                    f"    [Warn] Transient stream/network error ({type(exc).__name__}, attempt {attempt}/{max_attempts}); retrying in {wait_s}s...",
                    flush=True,
                )
                time.sleep(wait_s)
                continue
            raise

    if last_err:
        raise last_err
    raise RuntimeError("LLM call failed after retries.")


def call_llm_json(
    llm_url: str,
    model: str,
    messages: List[Dict[str, Any]],
    api_key: Optional[str] = None,
    temperature: float = 0.55,
    max_tokens: int = 2400,
) -> Dict[str, Any]:
    raw = call_llm_chat(
        llm_url=llm_url,
        model=model,
        messages=messages,
        api_key=api_key,
        temperature=temperature,
        max_tokens=max_tokens,
        json_mode=True,
    )
    parsed = extract_json_payload(raw)
    if parsed is not None:
        return parsed

    print("[LLM] JSON parse failed on first pass; retrying with low temperature (0.3)...")
    retry_messages = list(messages) + [
        {
            "role": "user",
            "content": "Your previous reply was not valid JSON or got truncated. Return ONLY concise, valid raw JSON matching the exact schema with no markdown fences and no explanation.",
        }
    ]
    raw2 = call_llm_chat(
        llm_url=llm_url,
        model=model,
        messages=retry_messages,
        api_key=api_key,
        temperature=0.3,
        max_tokens=max_tokens,
        json_mode=True,
    )
    parsed2 = extract_json_payload(raw2)
    if parsed2 is not None:
        return parsed2
    raise RuntimeError(f"Failed to parse JSON from LLM output. Sample: {raw2[:400]}")


def get_novel_style_directive(visual_style: str, manga_sub_style: str) -> str:
    if visual_style == "manga":
        sub = MANGA_SUBSTYLE_DIRECTIVES.get(manga_sub_style, MANGA_SUBSTYLE_DIRECTIVES["webtoon_color"])
        return f"Manga / Webtoon Illustration Style: {sub}"
    return (
        "Photorealistic Cinematic Film Style: live-action 35mm cinema still, realistic human skin texture, "
        "natural fabric folds, volumetric atmospheric lighting, shallow depth of field, high-budget movie production"
    )


def get_intensity_directive(intensity: str, visual_style: str) -> str:
    if intensity == "explicit":
        if visual_style == "manga":
            return (
                "Mature uncensored adult manga/webtoon storytelling when the novel calls for it: "
                "depict passionate romance, explicit nudity, bare bodies, anatomy, and dramatic framing vividly and faithfully — "
                "NEVER keep everyday clothes on characters during sexual intercourse or undressed scenes."
            )
        return (
            "Mature uncensored adult cinematic storytelling when the novel calls for it: "
            "depict explicit intimate/sexual scenes faithfully in photorealistic cinema prose — "
            "when characters are having sex, oral sex, or undressed in the novel, explicitly describe them as completely naked / fully nude "
            "with bare skin, bare breasts, and unclothed bodies (NEVER leave their default shirts, dresses, or swimsuits on during sex)."
        )
    if intensity == "sensual":
        return "Sensual, romantic, emotionally charged aesthetic; evocative gaze, mood lighting, and physical presence without explicit nudity."
    return "Keep imagery tasteful and SFW, focusing on drama, action, emotion, composition, and storytelling."


# ---------------------------------------------------------------------------
# Phase 1A + 1B: Analyze Novel -> Chunk Notes -> Master Bible
# ---------------------------------------------------------------------------
def stage_analyze(project_dir: Path, args: argparse.Namespace) -> Dict[str, Any]:
    proj = load_or_init_project(project_dir, args)
    parsed_path = project_dir / "source" / "parsed_chapters.json"
    parsed = read_json(parsed_path)
    if not parsed or not parsed.get("chapters"):
        raise FileNotFoundError("parsed_chapters.json not found. Run --stage parse first.")

    llm_url = getattr(args, "llm_url", None) or os.environ.get("LLM_URL") or DEFAULT_LLM_URL
    llm_model = getattr(args, "llm_model", None) or os.environ.get("LLM_MODEL") or DEFAULT_LLM_MODEL
    llm_api_key = getattr(args, "llm_api_key", None) or os.environ.get("LLM_API_KEY") or os.environ.get("OPENROUTER_API_KEY")
    force = bool(getattr(args, "force", False))
    director_persona, persona_temp = resolve_director_persona(proj, args)
    analyze_temp = max(0.1, min(persona_temp, 0.4))
    print(
        f"[Director Persona] {director_persona.get('name')} ({director_persona.get('id')}) "
        f"| analyze_temp={analyze_temp:.2f}"
    )

    notes_path = project_dir / "bible" / "chunk_notes.json"
    chunk_notes_data = read_json(notes_path, {"chunks": {}}) or {"chunks": {}}
    chunk_map: Dict[str, Any] = chunk_notes_data.get("chunks") or {}

    chapters = parsed["chapters"]
    total_chunks = parsed.get("total_chunks") or sum(len(c.get("chunks", [])) for c in chapters)
    print(f"[Phase 1A: Analyze] Reading {len(chapters)} chapters ({total_chunks} chunks) via {llm_model}...")

    known_chars: List[str] = []
    for existing_note in chunk_map.values():
        for c in existing_note.get("characters_seen") or []:
            nm = (c.get("name") or "").strip()
            if nm and nm not in known_chars:
                known_chars.append(nm)

    processed = 0
    for ch in chapters:
        ch_idx = ch["chapter_index"]
        ch_title = ch["title"]
        for ck in ch.get("chunks") or []:
            ck_id = ck["chunk_id"]
            processed += 1
            if not force and ck_id in chunk_map:
                print(f"  [Skip] {ck_id} ({processed}/{total_chunks}) already extracted")
                continue

            print(f"  [Pass 1A] Extracting {ck_id} ({processed}/{total_chunks})...")
            known_hint = ", ".join(known_chars[:25]) if known_chars else "(ยังไม่มี)"
            sys_prompt = (
                "You are an expert Thai/English Novel Analyst and Visual Continuity Supervisor.\n"
                "Read the novel excerpt carefully and extract ONLY factual story details explicitly stated in the text for building a Character & Location Bible.\n"
                "STRICT GROUNDING RULE: Do NOT invent physical traits, outfits, locations, or events that are not mentioned in the excerpt. Leave unknown details brief or omit them.\n"
                f"Active Director Persona Guidance:\n{director_persona.get('system_persona', '')}\n\n"
                "Return ONLY valid JSON (no markdown fences) matching:\n"
                "{\n"
                '  "summary_th": "สรุปเหตุการณ์สำคัญในช่วงนี้เป็นภาษาไทย 2-4 ประโยค",\n'
                '  "characters_seen": [\n'
                "    {\n"
                '      "name": "ชื่อหลักของตัวละคร",\n'
                '      "aliases": ["ชื่อเรียกอื่นหรือฉายา"],\n'
                '      "role": "protagonist | supporting | antagonist",\n'
                '      "physical_traits": "อายุ รูปร่าง ใบหน้า สีผม ทรงผม ดวงตา ตำหนิ/จุดเด่น (ระบุตามที่นิยายบอก)",\n'
                '      "outfits": ["ชุดหรือเครื่องแต่งกายที่ปรากฏในช่วงนี้"],\n'
                '      "personality": "บุคลิก/น้ำเสียงสั้นๆ"\n'
                "    }\n"
                "  ],\n"
                '  "locations_seen": [\n'
                "    {\n"
                '      "name": "ชื่อสถานที่",\n'
                '      "visual_details": "ลักษณะฉาก สภาพแวดล้อม ของตกแต่ง ช่วงเวลา",\n'
                '      "mood_lighting": "แสงและบรรยากาศของฉาก"\n'
                "    }\n"
                "  ],\n"
                '  "key_events_th": ["เหตุการณ์ย่อยที่ควรทำเป็นภาพ Storyboard"]\n'
                "}"
            )
            user_prompt = (
                f"Chapter {ch_idx}: {ch_title} (Chunk {ck_id})\n"
                f"Previously seen character names (reuse exact canonical names when same person): {known_hint}\n\n"
                f"Novel excerpt:\n{ck['text']}"
            )
            note = call_llm_json(
                llm_url=llm_url,
                model=llm_model,
                messages=[{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_prompt}],
                api_key=llm_api_key,
                temperature=analyze_temp,
                max_tokens=2600,
            )
            note["chunk_id"] = ck_id
            note["chapter_index"] = ch_idx
            note["chapter_title"] = ch_title
            chunk_map[ck_id] = note

            for c in note.get("characters_seen") or []:
                nm = (c.get("name") or "").strip()
                if nm and nm not in known_chars:
                    known_chars.append(nm)

            write_json(notes_path, {"updated_at": utc_now_iso(), "chunks": chunk_map})

    # Pass 1B: Consolidate into Master Bible
    print("[Phase 1B: Consolidate] Synthesizing Master Character & Location Bible...")
    visual_style = proj.get("visual_style", "realistic")
    manga_sub = proj.get("manga_sub_style", "webtoon_color")
    intensity = proj.get("intensity", "sfw")
    style_dir = get_novel_style_directive(visual_style, manga_sub)
    intensity_dir = get_intensity_directive(intensity, visual_style)

    # Pre-aggregate characters and locations across chunks to eliminate repetition and keep prefill compact
    ordered_notes = [chunk_map[ck["chunk_id"]] for ch in chapters for ck in (ch.get("chunks") or []) if ck["chunk_id"] in chunk_map]

    agg_chars: Dict[str, Dict[str, Any]] = {}
    agg_locs: Dict[str, Dict[str, Any]] = {}
    summary_lines: List[str] = []

    for n in ordered_notes:
        s_th = str(n.get("summary_th") or "").strip()
        if s_th:
            summary_lines.append(f"[{n.get('chunk_id')}] {s_th[:220]}")
        for c in (n.get("characters_seen") or []):
            cname = str(c.get("name") or "").strip()
            if not cname:
                continue
            key = cname.lower()
            rec = agg_chars.setdefault(
                key,
                {"name": cname, "role": "", "aliases": [], "traits": [], "outfits": [], "count": 0},
            )
            rec["count"] += 1
            if not rec["role"] and c.get("role"):
                rec["role"] = str(c.get("role")).strip()
            for a in (c.get("aliases") or []):
                a_s = str(a).strip()
                if a_s and a_s not in rec["aliases"] and len(rec["aliases"]) < 4:
                    rec["aliases"].append(a_s)
            pt = str(c.get("physical_traits") or "").strip()
            if pt and pt not in rec["traits"] and len(rec["traits"]) < 3:
                rec["traits"].append(pt[:160])
            for o in (c.get("outfits") or []):
                o_s = str(o).strip()
                if o_s and o_s not in rec["outfits"] and len(rec["outfits"]) < 5:
                    rec["outfits"].append(o_s[:120])

        for l in (n.get("locations_seen") or []):
            lname = str(l.get("name") or "").strip()
            if not lname:
                continue
            key = lname.lower()
            rec = agg_locs.setdefault(
                key,
                {"name": lname, "details": [], "lighting": [], "count": 0},
            )
            rec["count"] += 1
            vd = str(l.get("visual_details") or "").strip()
            if vd and vd not in rec["details"] and len(rec["details"]) < 2:
                rec["details"].append(vd[:150])
            ml = str(l.get("mood_lighting") or "").strip()
            if ml and ml not in rec["lighting"] and len(rec["lighting"]) < 2:
                rec["lighting"].append(ml[:80])

    top_chars = sorted(agg_chars.values(), key=lambda x: -x["count"])[:14]
    top_locs = sorted(agg_locs.values(), key=lambda x: -x["count"])[:14]

    condensed_lines: List[str] = ["=== Story Summaries ==="]
    used_chars = 0
    for sl in summary_lines:
        if used_chars + len(sl) > 2200:
            break
        condensed_lines.append(sl)
        used_chars += len(sl)

    condensed_lines.append("\n=== Extracted Characters (deduplicated) ===")
    for rec in top_chars:
        alias_txt = f" ({', '.join(rec['aliases'])})" if rec["aliases"] else ""
        trait_txt = " / ".join(rec["traits"])
        outfit_txt = ", ".join(rec["outfits"])
        line = f"- {rec['name']}{alias_txt} [{rec['role'] or 'supporting'}, x{rec['count']}]: {trait_txt}"
        if outfit_txt:
            line += f" | outfits: {outfit_txt}"
        condensed_lines.append(line[:380])

    condensed_lines.append("\n=== Extracted Locations (deduplicated) ===")
    for rec in top_locs:
        det_txt = " / ".join(rec["details"])
        lt_txt = ", ".join(rec["lighting"])
        line = f"- {rec['name']} [x{rec['count']}]: {det_txt}"
        if lt_txt:
            line += f" ({lt_txt})"
        condensed_lines.append(line[:280])

    bible_sys = (
        "You are an elite Visual Director & Character Designer.\n"
        "Merge the extracted chapter notes into a single unified Master Character & Location Bible.\n"
        "STRICT GROUNDING: Keep character traits, outfits, and locations strictly faithful to the extracted notes; do NOT invent contradictory appearances or unmentioned characters.\n"
        "IMPORTANT RULES:\n"
        "1. Merge duplicate character entries/aliases/nicknames into ONE canonical character entry. Include at most the TOP 8 most important characters and TOP 10 recurring locations so the JSON stays concise and never truncates.\n"
        "2. All visual prompts (`visual_anchor_en`, `portrait_prompt_en`, `default_outfit_en`, `visual_prompt_en`, `lighting_lock_en`) MUST be concise, concrete English ready for image generation (max 1-2 sentences per field).\n"
        "   - WARDROBE VARIANTS (2-4 outfits per main character matching the story's distinct scenes/locations): Define 1 to 4 `wardrobe_variants` per character so EVERY distinct setting/occasion in the novel (e.g., daytime beach/resort, evening dinner/bar/club, office/school, casual indoor/sleepwear) has its OWN dedicated, character-appropriate and location-appropriate outfit. Each `outfit_en` must concretely specify ONLY clothing, fabric, colors, and footwear/accessories (NEVER put breast-size or exaggerated anatomy hype words like 'large bust', 'voluptuous curves', or 'prominent breasts' inside `outfit_en` because that distorts proportions when combined with reference images!). NEVER create a 'nude' wardrobe variant (nudity is handled separately per shot).\n"
        "3. `portrait_prompt_en` must describe a clean head-and-shoulders or half-body portrait facing camera against a simple neutral background (for clean identity locking).\n"
        "4. `visual_anchor_en` must be a tight 35-55 word English physical anchor (ethnicity/age, approximate height & realistic grounded body build/proportions e.g. tall lean athletic vs slender natural proportions, face shape, eyes, hair style & color, skin tone, signature marks) to paste consistently into every storyboard shot so multi-character height and body scale stay accurate. NEVER use exaggerated NSFW/glamour body inflation words ('huge breasts', 'massive bust', 'hyper-voluptuous', 'oversized curves') — keep anatomy natural and proportional.\n"
        f"5. Visual Style Target: {style_dir}\n"
        f"6. Content Tone: {intensity_dir}\n\n"
        "Return ONLY valid JSON matching:\n"
        "{\n"
        '  "title": "ชื่อเรื่องนิยาย",\n'
        '  "genre": "แนวนิยาย",\n'
        '  "logline_th": "เรื่องย่อแก่นเรื่องภาษาไทย 2-3 ประโยค",\n'
        '  "visual_style_prompt": "Consistent English art style & rendering directive for the entire project",\n'
        '  "global_color_palette": "Dominant color palette and mood notes",\n'
        '  "characters": [\n'
        "    {\n"
        '      "name": "ชื่อตัวละคร",\n'
        '      "role": "protagonist | supporting | antagonist",\n'
        '      "aliases": ["ชื่อเรียกอื่น"],\n'
        '      "description_th": "คำอธิบายตัวละครและบทบาทภาษาไทย",\n'
        '      "visual_anchor_en": "35-55 words fixed physical identity description in English including approximate height & body build/proportions",\n'
        '      "portrait_prompt_en": "Detailed English portrait prompt on clean neutral studio background, facing camera",\n'
        '      "default_outfit_en": "Primary outfit description in English",\n'
        '      "wardrobe_variants": [\n'
        '        {"id": "outfit_default", "label_th": "ชุดหลักกลางวัน", "occasion_th": "ฉากกลางวัน/ทั่วไป", "outfit_en": "concrete full English outfit description (top, bottom, colors, fabric)"},\n'
        '        {"id": "outfit_evening", "label_th": "ชุดออกงาน/กลางคืน", "occasion_th": "ฉากดินเนอร์/บาร์/กลางคืน", "outfit_en": "concrete full English outfit description fitting character & location"}\n'
        "      ],\n"
        '      "voice_profile_hint": "Thai voice tone/age hint for future Phase 3 TTS"\n'
        "    }\n"
        "  ],\n"
        '  "locations": [\n'
        "    {\n"
        '      "name": "ชื่อสถานที่",\n'
        '      "description_th": "รายละเอียดสถานที่ภาษาไทย",\n'
        '      "visual_prompt_en": "Detailed English environment prompt without characters",\n'
        '      "lighting_lock_en": "Consistent lighting and color temperature keywords for this location"\n'
        "    }\n"
        "  ]\n"
        "}"
    )

    raw_bible = call_llm_json(
        llm_url=llm_url,
        model=llm_model,
        messages=[
            {"role": "system", "content": bible_sys},
            {
                "role": "user",
                "content": f"Novel Title: {proj.get('title', project_dir.name)}\n\nExtracted Notes:\n" + "\n".join(condensed_lines),
            },
        ],
        api_key=llm_api_key,
        temperature=max(0.15, min(persona_temp + 0.05, 0.55)),
        max_tokens=3600,
    )

    bible_path = project_dir / "bible" / "novel_bible.json"
    old_bible = read_json(bible_path, {}) or {}
    old_chars_by_name = {str(c.get("name", "")).strip().lower(): c for c in (old_bible.get("characters") or [])}
    old_locs_by_name = {str(l.get("name", "")).strip().lower(): l for l in (old_bible.get("locations") or [])}

    used_char_ids: set[str] = set()
    characters_out: List[Dict[str, Any]] = []
    for c in raw_bible.get("characters") or []:
        cname = str(c.get("name") or "Character").strip()
        prev = old_chars_by_name.get(cname.lower())
        cid = prev["id"] if prev and prev.get("id") and prev["id"] not in used_char_ids else unique_ascii_id(cname, "char", used_char_ids)
        used_char_ids.add(cid)

        existing_ref = f"bible/refs/{cid}.png"
        ref_rel = existing_ref if (project_dir / existing_ref).is_file() else (prev.get("ref_image_rel") if prev else existing_ref)
        raw_wardrobes = c.get("wardrobe_variants") if isinstance(c.get("wardrobe_variants"), list) else []
        prev_wardrobes_by_id = {
            str(pw.get("id") or "").strip().lower(): pw
            for pw in ((prev.get("wardrobe_variants") if prev else None) or [])
            if isinstance(pw, dict) and pw.get("id")
        }
        wardrobes: List[Dict[str, Any]] = []
        used_wids: set[str] = set()
        for w_idx, w in enumerate(raw_wardrobes[:5]):
            if not isinstance(w, dict):
                continue
            raw_wid = str(w.get("id") or f"outfit_{w_idx + 1}").strip()
            if re.search(r"\b(?:nude|naked|undressed|unclothed)\b", raw_wid, re.IGNORECASE):
                continue
            wid = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw_wid).strip("_").lower()[:32] or f"outfit_{w_idx + 1}"
            if wid in used_wids:
                wid = f"{wid}_{w_idx + 1}"
            used_wids.add(wid)
            w_outfit_en = str(w.get("outfit_en") or "").strip()
            if not w_outfit_en:
                continue
            prev_w = prev_wardrobes_by_id.get(wid)
            expected_w_rel = f"bible/refs/{cid}__{wid}.png"
            w_ref_rel = (
                expected_w_rel
                if (project_dir / expected_w_rel).is_file()
                else (prev_w.get("ref_image_rel") if prev_w and prev_w.get("ref_image_rel") else expected_w_rel)
            )
            wardrobes.append(
                {
                    "id": wid,
                    "label_th": str(w.get("label_th") or f"ชุดที่ {w_idx + 1}").strip(),
                    "occasion_th": str(w.get("occasion_th") or "").strip(),
                    "outfit_en": w_outfit_en,
                    "ref_image_rel": w_ref_rel,
                }
            )
        if not wardrobes:
            default_w_rel = f"bible/refs/{cid}__outfit_default.png"
            wardrobes = [
                {
                    "id": "outfit_default",
                    "label_th": "ชุดหลัก",
                    "occasion_th": "ชุดประจำตัวหลัก",
                    "outfit_en": str(c.get("default_outfit_en") or "casual modern everyday attire"),
                    "ref_image_rel": default_w_rel,
                }
            ]
        default_outfit_en = str(c.get("default_outfit_en") or "").strip() or wardrobes[0]["outfit_en"]

        characters_out.append(
            {
                "id": cid,
                "name": cname,
                "role": str(c.get("role") or "supporting"),
                "aliases": c.get("aliases") if isinstance(c.get("aliases"), list) else [],
                "description_th": str(c.get("description_th") or ""),
                "visual_anchor_en": str(c.get("visual_anchor_en") or ""),
                "portrait_prompt_en": str(c.get("portrait_prompt_en") or c.get("visual_anchor_en") or ""),
                "default_outfit_en": default_outfit_en,
                "wardrobe_variants": wardrobes,
                "voice_profile_hint": str(c.get("voice_profile_hint") or ""),
                "ref_image_rel": ref_rel,
            }
        )

    used_loc_ids: set[str] = set()
    locations_out: List[Dict[str, Any]] = []
    for l in raw_bible.get("locations") or []:
        lname = str(l.get("name") or "Location").strip()
        prev = old_locs_by_name.get(lname.lower())
        lid = prev["id"] if prev and prev.get("id") and prev["id"] not in used_loc_ids else unique_ascii_id(lname, "loc", used_loc_ids)
        used_loc_ids.add(lid)
        existing_loc_ref = f"bible/locations/{lid}.png"
        loc_ref_rel = existing_loc_ref if (project_dir / existing_loc_ref).is_file() else (prev.get("ref_image_rel") if prev else existing_loc_ref)

        locations_out.append(
            {
                "id": lid,
                "name": lname,
                "description_th": str(l.get("description_th") or ""),
                "visual_prompt_en": str(l.get("visual_prompt_en") or ""),
                "lighting_lock_en": str(l.get("lighting_lock_en") or "natural balanced cinematic lighting"),
                "ref_image_rel": loc_ref_rel,
            }
        )

    bible = {
        "title": str(raw_bible.get("title") or proj.get("title") or project_dir.name),
        "genre": str(raw_bible.get("genre") or "Drama"),
        "logline_th": str(raw_bible.get("logline_th") or ""),
        "visual_style": visual_style,
        "manga_sub_style": manga_sub,
        "visual_style_prompt": str(raw_bible.get("visual_style_prompt") or style_dir),
        "global_color_palette": str(raw_bible.get("global_color_palette") or ""),
        "updated_at": utc_now_iso(),
        "characters": characters_out,
        "locations": locations_out,
    }
    write_json(bible_path, bible)

    proj["title"] = bible["title"]
    proj["updated_at"] = utc_now_iso()
    write_json(project_dir / "project.json", proj)

    print(
        f"[Phase 1B: Consolidate] Saved bible/novel_bible.json: "
        f"{len(characters_out)} characters, {len(locations_out)} locations."
    )
    return bible


# ---------------------------------------------------------------------------
# Phase 1C: Chapter-by-Chapter Storyboard Breakdown (Phase 3 Video-Ready)
# ---------------------------------------------------------------------------
def build_empty_shot(
    shot_id: int,
    chapter_index: int,
    chapter_title: str,
    raw: Dict[str, Any],
    valid_char_ids: set[str],
    valid_loc_ids: set[str],
) -> Dict[str, Any]:
    char_ids = [str(c) for c in (raw.get("character_ids") or []) if str(c) in valid_char_ids][:4]
    loc_id = str(raw.get("location_id") or "")
    if loc_id not in valid_loc_ids:
        loc_id = next(iter(valid_loc_ids), "")

    cont = str(raw.get("continuity_mode") or "new_cut")
    if cont not in ("new_cut", "continue_prev"):
        cont = "new_cut"

    dur = raw.get("estimated_duration_sec")
    try:
        dur_int = int(dur)
    except Exception:
        dur_int = 5
    if dur_int not in (3, 5, 10):
        dur_int = 5

    wardrobe_map = raw.get("wardrobe_map") if isinstance(raw.get("wardrobe_map"), dict) else {}

    reality_raw = str(raw.get("scene_reality") or "real").strip().lower()
    if reality_raw not in ("real", "imagination", "flashback", "dream"):
        reality_raw = "real"

    return {
        "shot_id": shot_id,
        "shot_code": f"ch{chapter_index:02d}_sh{shot_id:03d}",
        "chapter_index": chapter_index,
        "chapter_title": chapter_title,
        "scene_index": int(raw.get("scene_index") or 1),
        "title": str(raw.get("title") or f"Shot {shot_id}").strip(),
        "thai_story_beat": str(raw.get("thai_story_beat") or "").strip(),
        "character_ids": char_ids,
        "wardrobe_map": wardrobe_map,
        "location_id": loc_id,
        "shot_type": str(raw.get("shot_type") or "Medium Shot").strip(),
        "camera_angle": str(raw.get("camera_angle") or "Eye-level").strip(),
        "camera_movement": str(raw.get("camera_movement") or "slow push-in").strip(),
        "mood": str(raw.get("mood") or "Cinematic").strip(),
        "scene_reality": reality_raw,
        "continuity_mode": cont,
        "estimated_duration_sec": dur_int,
        "lighting_lock_en": str(raw.get("lighting_lock_en") or "consistent cinematic lighting").strip(),
        "keyframe_prompt_en": str(raw.get("keyframe_prompt_en") or "").strip(),
        "negative_prompt_en": str(
            raw.get("negative_prompt_en")
            or "blurry, deformed anatomy, bad proportions, disproportionate body scale, mismatched character heights, fused limbs, extra limbs, extra fingers, distorted face, watermark, text, low quality"
        ).strip(),
        "motion_prompt_en": str(raw.get("motion_prompt_en") or "").strip(),
        "audio_prompt_en": str(raw.get("audio_prompt_en") or "subtle cinematic ambient atmosphere").strip(),
        "dialogue_or_narration_th": str(raw.get("dialogue_or_narration_th") or "").strip(),
        "panel_image_rel": f"storyboard/panels/shot_{shot_id:03d}.png",
        "panel_status": "pending",
        "panel_engine_used": None,
        "video_status": "pending",
        "video_rel": None,
    }


def stage_storyboard(project_dir: Path, args: argparse.Namespace) -> Dict[str, Any]:
    proj = load_or_init_project(project_dir, args)
    parsed = read_json(project_dir / "source" / "parsed_chapters.json")
    bible = read_json(project_dir / "bible" / "novel_bible.json")
    if not parsed or not bible:
        raise FileNotFoundError("parsed_chapters.json and novel_bible.json are required. Run parse and analyze first.")

    llm_url = getattr(args, "llm_url", None) or os.environ.get("LLM_URL") or DEFAULT_LLM_URL
    llm_model = getattr(args, "llm_model", None) or os.environ.get("LLM_MODEL") or DEFAULT_LLM_MODEL
    llm_api_key = getattr(args, "llm_api_key", None) or os.environ.get("LLM_API_KEY") or os.environ.get("OPENROUTER_API_KEY")
    director_persona, persona_temp = resolve_director_persona(proj, args)
    print(
        f"[Director Persona] {director_persona.get('name')} ({director_persona.get('id')}) "
        f"| temperature={persona_temp:.2f}"
    )

    target_chapter = getattr(args, "chapter", None)
    shots_per_chapter = max(2, min(16, int(getattr(args, "shots_per_chapter", 6) or 6)))
    force = bool(getattr(args, "force", False))

    sb_path = project_dir / "storyboard" / "storyboard.json"
    existing_sb = read_json(sb_path, {}) or {}
    existing_shots: List[Dict[str, Any]] = list(existing_sb.get("shots") or [])

    visual_style = proj.get("visual_style", "realistic")
    manga_sub = proj.get("manga_sub_style", "webtoon_color")
    intensity = proj.get("intensity", "sfw")
    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)
    intensity_dir = get_intensity_directive(intensity, visual_style)

    characters = bible.get("characters") or []
    locations = bible.get("locations") or []
    valid_char_ids = {c["id"] for c in characters if c.get("id")}
    valid_loc_ids = {l["id"] for l in locations if l.get("id")}

    compact_chars = json.dumps(
        [
            {
                "id": c["id"],
                "name": c["name"],
                "visual_anchor_en": c.get("visual_anchor_en", ""),
                "default_outfit_en": c.get("default_outfit_en", ""),
                "wardrobes": [
                    {
                        "id": w.get("id", "outfit_default"),
                        "label_th": w.get("label_th", ""),
                        "occasion_th": w.get("occasion_th", ""),
                        "outfit_en": w.get("outfit_en", ""),
                    }
                    for w in (c.get("wardrobe_variants") or [])[:5]
                    if isinstance(w, dict)
                ],
            }
            for c in characters[:16]
        ],
        ensure_ascii=False,
    )
    compact_locs = json.dumps(
        [
            {
                "id": l["id"],
                "name": l["name"],
                "visual_prompt_en": l.get("visual_prompt_en", ""),
                "lighting_lock_en": l.get("lighting_lock_en", ""),
            }
            for l in locations[:12]
        ],
        ensure_ascii=False,
    )

    chapters = parsed["chapters"]
    if target_chapter is not None:
        chapters_to_run = [c for c in chapters if int(c["chapter_index"]) == int(target_chapter)]
        if not chapters_to_run:
            raise ValueError(f"Chapter {target_chapter} not found in parsed_chapters.json")
    else:
        chapters_to_run = chapters

    # Determine chapters already generated if resuming
    done_chapters = {int(s["chapter_index"]) for s in existing_shots if s.get("chapter_index") is not None}

    for ch in chapters_to_run:
        ch_idx = int(ch["chapter_index"])
        ch_title = ch["title"]

        if not force and ch_idx in done_chapters:
            print(f"[Phase 1C: Storyboard] Skipping Chapter {ch_idx} (already has shots; pass --force to regenerate)")
            continue

        # Remove old shots for this chapter if regenerating
        existing_shots = [s for s in existing_shots if int(s.get("chapter_index", -1)) != ch_idx]
        next_shot_id = max([int(s.get("shot_id", 0)) for s in existing_shots], default=0) + 1

        ch_text = ch.get("text") or ""
        if len(ch_text) <= 4500:
            segments = [(ch_text, shots_per_chapter)]
        else:
            sub_chunks = [ck["text"] for ck in (ch.get("chunks") or [])] or chunk_text_smart(ch_text, 3000, 180)
            n_sub = len(sub_chunks)
            base_q, rem = divmod(shots_per_chapter, n_sub)
            segments = []
            for idx_s, txt_s in enumerate(sub_chunks):
                cnt = max(1, base_q + (1 if idx_s < rem else 0))
                segments.append((txt_s, cnt))

        prev_continuity = "Opening of this chapter."
        if existing_shots:
            last_s = sorted(existing_shots, key=lambda x: int(x.get("shot_id", 0)))[-1]
            prev_continuity = f"Previous shot: {last_s.get('thai_story_beat', '')} (Mood: {last_s.get('mood', '')})"

        print(f"[Phase 1C: Storyboard] Breaking down Chapter {ch_idx}: {ch_title} ({shots_per_chapter} shots)...")
        for seg_idx, (seg_text, seg_shot_count) in enumerate(segments, start=1):
            persona_directive = str(director_persona.get("system_persona") or "").strip()
            sys_prompt = (
                "=== DIRECTOR PERSONA & STORY FAITHFULNESS DIRECTIVE ===\n"
                f"{persona_directive}\n"
                "=======================================================\n\n"
                f"Break the provided novel excerpt into EXACTLY {seg_shot_count} cohesive visual storyboard shots.\n"
                "CRITICAL RULES:\n"
                "0. STRICT NOVEL GROUNDING (NO HALLUCINATION): Every shot's `thai_story_beat`, `dialogue_or_narration_th`, `keyframe_prompt_en`, and `motion_prompt_en` MUST directly reflect what actually happens in the provided Novel Excerpt in chronological order. NEVER invent new plot events, extra characters, unmentioned props, or off-script twists.\n"
                "1. Use valid `character_ids` from the Master Bible for ALL characters present in the scene (can be 1, 2, 3, or more characters; do NOT omit a 3rd character or group if they appear in the novel!).\n"
                "2. INLINE CHARACTER TAGS, DETAILED BLOCKING & ACCURATE WARDROBE/NUDITY: In `keyframe_prompt_en` (110-185 words English for solo/single-subject shots; 140-210 words English whenever 2+ characters appear in the same frame — about 30% richer in physical & spatial detail), tag EVERY character using their exact bracketed ID like `[char_id]` right before their physical traits and build/height (e.g., `[char_965c6d] (tall lean young Thai man with messy black hair)`). The renderer converts `[char_id]` into `<image1>`, `<image2>`, `<image3>` so multi-character scenes NEVER swap faces! Do NOT write `<Picture 1>` or `<image1>` yourself.\n"
                "   - STRICT SPATIAL BLOCKING, STANCE, POSE & PROPORTION RULE (CRITICAL FOR MULTI-CHARACTER SCENES): For EVERY visible character, you MUST explicitly describe ALL FOUR of the following so image generators NEVER distort anatomy, merge limbs, or mis-scale people:\n"
                "     (a) Exact Frame Position & Depth: state where each person is placed (foreground left, midground right, behind/beside whom, approximate distance apart).\n"
                "     (b) Grounded Stance & Weight Distribution: specify exact standing/sitting/kneeling/leaning/lying posture, torso orientation (three-quarter turn, side profile, leaning forward/back), how feet/hips/body rest on the floor, chair, bed, or surface.\n"
                "     (c) Clear Limb & Hand Placement: describe what BOTH arms, hands, and legs are doing for each character (e.g., left hand gripping glass on table, right hand resting on chair arm, legs crossed/planted shoulder-width apart) with clear separation between bodies.\n"
                "     (d) Relative Height & Natural Proportions: explicitly anchor relative height/scale between characters matching perspective depth (e.g., taller man standing half a head above the woman, consistent realistic head-to-body ratio).\n"
                "   - NATURAL PROPORTIONS & NO ANATOMY AMPLIFICATION (CRITICAL): NEVER stack or repeat exaggerated bust/curve hype words ('voluptuous', 'large breasts', 'large bust', 'prominent breasts', 'huge', 'massive', 'busty', 'oversized') inside `keyframe_prompt_en`! Repeating those triggers on uncensored image models inflates breast size far beyond the reference image. Instead, describe natural realistic proportions matching each character's reference (`natural realistic body and bust proportions`).\n"
                "   - STRICT CHARACTER/GENDER/OUTFIT ISOLATION (PREVENT CLOTHING BLEED): Write EACH character in their OWN clearly separated sentence or clause (`[char_id]` + explicit gender + frame position + their own outfit + pose). NEVER let female swimwear/bikini/dress words sit ambiguously next to a male character's `[char_id]` — male characters must ALWAYS have explicitly masculine clothing (`swim trunks`, `shorts`, `shirt`, `trousers`) stated inside their own clause!\n"
                "   - STRICT WARDROBE LOCK (USE BIBLE `wardrobes` IDs ONLY): For EVERY character in `character_ids`, `wardrobe_map[char_id]` MUST select the exact `id` from that character's `wardrobes` list in the Master Bible that best fits the scene's `location_id`, time of day, and character role (e.g., daytime beach vs evening dinner/club vs home). NEVER put swimwear in an indoor club/restaurant/night scene, and NEVER invent random new outfits outside `wardrobes` — describe the EXACT `outfit_en` of the chosen `wardrobe_map[char_id]` in `keyframe_prompt_en` so the pre-generated wardrobe reference image matches 100%!\n"
                "   - EXPLICIT / INTIMATE / UNDRESSED SCENES: Whenever the novel depicts sexual intercourse, oral sex, undressing, or nudity, set their `wardrobe_map` value to `\"nude\"` (or `\"undressed\"`) and explicitly describe the actively intimate characters as completely naked / fully nude (bare breasts, bare skin, unclothed bodies, clothes discarded off-body). NEVER copy `default_outfit_en` onto characters having sex!\n"
                "   - CROWDED PUBLIC PLACES: Whenever a scene happens in a public/crowded place (club, bar, street, restaurant, campus, party), explicitly describe surrounding patrons/bystanders in the midground and background.\n"
                "3. Keep `lighting_lock_en` consistent across consecutive shots in the same scene/location so colors never drift.\n"
                "4. Populate Phase 3 Long-Video fields (`motion_prompt_en`, `audio_prompt_en`, `camera_movement`, `continuity_mode`, `estimated_duration_sec`, `dialogue_or_narration_th`) for every shot.\n"
                f"5. Visual Style: {style_dir}\n"
                f"6. Content Tone: {intensity_dir}\n"
                "7. STRICT CANDID ACTING RULE: Characters must NEVER look at the camera, face the lens, or pose like a photoshoot. ALWAYS describe their exact natural gaze target (looking at each other, glancing downward, eyes closed in emotion, head turned sideways, looking off-frame, or seen from behind/profile).\n"
                "8. DYNAMIC CAMERA VARIETY: Actively vary `shot_type` and `camera_angle` across consecutive shots — mix High-angle looking down, Low-angle looking up, Over-the-Shoulder (OTS), Side Profile, Three-quarter rear view, Bird's-eye/Overhead, Dutch tilt, and Wide environmental shots. Avoid repeating flat eye-level frontal framing.\n"
                "9. MENTAL / IMAGINATION / FLASHBACK / DREAM VISUAL DISTINCTION: Always set `scene_reality` accurately:\n"
                "   - `\"imagination\"`: When a character is imagining, fantasizing, daydreaming, picturing something in their head (จินตนาการ/มโน/คิดในหัว/ภาพในความคิด/เพ้อฝัน), NOT actually happening! Also describe hazy dreamy soft-focus bloom, misty peripheral edges, and ethereal glow in `keyframe_prompt_en` so viewers instantly know it is in their mind.\n"
                "   - `\"flashback\"`: When depicting a past memory (ย้อนอดีต/ความทรงจำ) — use nostalgic faded warm film tones & soft edges.\n"
                "   - `\"dream\"`: When depicting a sleeping dream or nightmare (ความฝัน/ฝันร้าย) — use surreal mist and dreamy haze.\n"
                "   - `\"real\"`: Default for actual events happening in reality.\n\n"
                "Return ONLY valid JSON matching:\n"
                "{\n"
                '  "shots": [\n'
                "    {\n"
                '      "scene_index": 1,\n'
                '      "title": "Short shot title",\n'
                '      "thai_story_beat": "สรุปเหตุการณ์ในช่องนี้เป็นภาษาไทย 1-2 ประโยค",\n'
                '      "character_ids": ["char_id_1"],\n'
                '      "wardrobe_map": {"char_id_1": "outfit_default | outfit_night | outfit_intimate | nude"},\n'
                '      "location_id": "loc_id_1",\n'
                '      "shot_type": "Wide Establishing | Medium Shot | Close-up | Over-the-Shoulder | Low Angle",\n'
                '      "camera_angle": "Eye-level | Low-angle | High-angle | Dutch angle",\n'
                '      "camera_movement": "static | slow push-in | pan left | tracking shot | subtle orbit",\n'
                '      "mood": "Tense | Romantic | Dramatic | Melancholic",\n'
                '      "scene_reality": "real | imagination | flashback | dream",\n'
                '      "continuity_mode": "new_cut | continue_prev",\n'
                '      "estimated_duration_sec": 5,\n'
                '      "lighting_lock_en": "consistent scene lighting description",\n'
                '      "keyframe_prompt_en": "110-185 words English still-frame prompt (140-210 words when 2+ characters appear) tagging each character with [char_id], explicitly detailing each person\'s frame position/depth, grounded standing/sitting stance, torso angle, exact arm/hand/leg placement, relative height & natural proportions, accurate scene-specific clothing or full nudity, facial expression & gaze target, environment/props, lighting, lens & style",\n'
                '      "negative_prompt_en": "blurry, deformed anatomy, bad proportions, disproportionate body scale, mismatched character heights, fused limbs, extra limbs, extra fingers, watermark, low quality",\n'
                '      "motion_prompt_en": "English video motion choreography starting from keyframe",\n'
                '      "audio_prompt_en": "English ambient sound, foley, and subtle score",\n'
                '      "dialogue_or_narration_th": "บทพูดหรือเสียงบรรยายภาษาไทยสั้นๆ ประจำช็อต (ถ้ามี)"\n'
                "    }\n"
                "  ]\n"
                "}"
            )
            user_prompt = (
                f"Novel Title: {bible.get('title')}\n"
                f"Chapter {ch_idx}: {ch_title} (Part {seg_idx}/{len(segments)})\n"
                f"Continuity from before: {prev_continuity}\n\n"
                f"Master Characters:\n{compact_chars}\n\n"
                f"Master Locations:\n{compact_locs}\n\n"
                f"Novel Excerpt:\n{seg_text}"
            )
            seg_max_tokens = min(10000, 1200 + seg_shot_count * 820)
            res_json = call_llm_json(
                llm_url=llm_url,
                model=llm_model,
                messages=[{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_prompt}],
                api_key=llm_api_key,
                temperature=persona_temp,
                max_tokens=seg_max_tokens,
            )
            raw_shots = res_json.get("shots") or []
            if not isinstance(raw_shots, list) or not raw_shots:
                raise RuntimeError(f"LLM returned empty shots list for Chapter {ch_idx} part {seg_idx}")

            # Detect truncated/empty keyframe_prompt_en or repetition loops and retry once cleanly
            def _has_broken_shots(shots_list: List[Dict[str, Any]]) -> bool:
                for item in shots_list[:seg_shot_count]:
                    kp = str(item.get("keyframe_prompt_en") or "").strip()
                    bt = str(item.get("thai_story_beat") or "").strip()
                    if len(kp) < 40:
                        return True
                    if re.search(r"(\b\w+\b)(?:\s+\1){5,}", bt, re.IGNORECASE) or re.search(
                        r"(\b\w+\b)(?:\s+\1){5,}", kp, re.IGNORECASE
                    ):
                        return True
                return False

            if _has_broken_shots(raw_shots):
                print(
                    f"  [Warn] Chapter {ch_idx} part {seg_idx} had empty/truncated prompt or repetition loop; retrying once..."
                )
                retry_res = call_llm_json(
                    llm_url=llm_url,
                    model=llm_model,
                    messages=[
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_prompt},
                        {
                            "role": "user",
                            "content": "Ensure EVERY shot has a complete non-empty `keyframe_prompt_en` (110-185 words for 1 character, 140-210 words for 2+ characters) with `[char_id]` tags, explicit standing/sitting stance, arm/hand/leg placement, frame positions, relative character heights/proportions, and NO repeated words.",
                        },
                    ],
                    api_key=llm_api_key,
                    temperature=max(0.15, persona_temp - 0.1),
                    max_tokens=seg_max_tokens,
                )
                retry_shots = retry_res.get("shots") or []
                if isinstance(retry_shots, list) and retry_shots:
                    raw_shots = retry_shots

            for rs in raw_shots[:seg_shot_count]:
                # Scrub any residual repetition loop in thai_story_beat
                if isinstance(rs.get("thai_story_beat"), str):
                    rs["thai_story_beat"] = re.sub(
                        r"(\b\w+\b)(?:\s+\1){4,}", r"\1", rs["thai_story_beat"], flags=re.IGNORECASE
                    ).strip()
                shot_obj = build_empty_shot(
                    shot_id=next_shot_id,
                    chapter_index=ch_idx,
                    chapter_title=ch_title,
                    raw=rs,
                    valid_char_ids=valid_char_ids,
                    valid_loc_ids=valid_loc_ids,
                )
                existing_shots.append(shot_obj)
                next_shot_id += 1
                prev_continuity = f"{shot_obj['thai_story_beat']} (Location: {shot_obj['location_id']}, Lighting: {shot_obj['lighting_lock_en']})"

        # Sort & renumber shot_id cleanly only if full story or keep sequential
        existing_shots.sort(key=lambda x: (int(x.get("chapter_index", 1)), int(x.get("shot_id", 1))))
        storyboard_payload = {
            "title": bible.get("title") or proj.get("title"),
            "visual_style": visual_style,
            "manga_sub_style": manga_sub,
            "aspect_ratio": proj.get("aspect_ratio", "16:9"),
            "updated_at": utc_now_iso(),
            "total_shots": len(existing_shots),
            "shots": existing_shots,
        }
        write_json(sb_path, storyboard_payload)
        print(f"  [Saved] Chapter {ch_idx} committed -> storyboard/storyboard.json (total {len(existing_shots)} shots)", flush=True)

    final_sb = read_json(sb_path, {}) or {}
    total_final = len(final_sb.get("shots") or existing_shots)
    print(f"\n✅ [Phase 1C: Storyboard] COMPLETED! แตก Storyboard สำเร็จทั้งหมด {total_final} ช็อต -> storyboard/storyboard.json", flush=True)
    return final_sb


# ---------------------------------------------------------------------------
# Phase 2: ComfyUI / Local FLUX Multi-Reference Image Generation
# ---------------------------------------------------------------------------
def is_local_flux_online(flux_url: str) -> bool:
    try:
        r = requests.get(f"{flux_url.rstrip('/')}/api/status", timeout=2.5)
        return r.status_code == 200
    except Exception:
        return False


def _open_local_flux_session(flux_url: str, flux_password: Optional[str] = None) -> requests.Session:
    base = flux_url.rstrip("/")
    session = requests.Session()
    if flux_password:
        try:
            auth_r = session.post(f"{base}/api/gallery/auth/login", json={"password": flux_password}, timeout=5)
            if auth_r.ok and auth_r.json().get("token"):
                session.headers["Authorization"] = f"Bearer {auth_r.json()['token']}"
        except Exception as exc:
            print(f"[Warn] FLUX Hub auth warning: {exc}")

    try:
        st_r = session.get(f"{base}/api/status", timeout=5)
        if st_r.ok and not st_r.json().get("comfyui", {}).get("port_active", False):
            print("[LocalFLUX] Starting local ComfyUI backend via /api/comfyui/start...")
            session.post(f"{base}/api/comfyui/start", json={"low_vram": True}, timeout=15)
            for _ in range(45):
                time.sleep(2.0)
                chk = session.get(f"{base}/api/status", timeout=5)
                if chk.ok and chk.json().get("comfyui", {}).get("port_active", False):
                    print("[LocalFLUX] Local ComfyUI backend READY on port 8188!")
                    break
    except Exception as exc:
        print(f"[Warn] Local FLUX status check warning: {exc}")
    return session


def generate_image_with_local_flux(
    flux_url: str,
    full_prompt: str,
    negative_prompt: str,
    width: int,
    height: int,
    out_path: Path,
    flux_password: Optional[str] = None,
    session: Optional[requests.Session] = None,
    steps: int = 4,
    label: str = "Image",
) -> Path:
    base = flux_url.rstrip("/")
    sess = session or _open_local_flux_session(flux_url, flux_password)
    fw = max(512, (width // 16) * 16)
    fh = max(512, (height // 16) * 16)
    payload = {
        "prompt": full_prompt,
        "negative_prompt": negative_prompt,
        "width": fw,
        "height": fh,
        "batch_size": 1,
        "steps": steps,
        "cfg": 1.0,
        "seed": -1,
    }
    print(f"[LocalFLUX] Generating {label} ({fw}x{fh})...")
    r = sess.post(f"{base}/api/generate", json=payload, timeout=15)
    r.raise_for_status()

    filename: Optional[str] = None
    deadline = time.time() + 180
    while time.time() < deadline:
        sr = sess.get(f"{base}/api/generate/status", timeout=5)
        sr.raise_for_status()
        st = sr.json()
        state = st.get("status")
        if state == "completed":
            imgs = st.get("result_images") or []
            if imgs:
                filename = imgs[0]
            break
        if state in ("error", "cancelled"):
            raise RuntimeError(f"Local FLUX error: {st.get('error_msg')}")
        time.sleep(1.0)

    try:
        sess.post(f"{base}/api/generate/acknowledge", timeout=5)
    except Exception:
        pass

    if not filename:
        raise RuntimeError("Local FLUX completed without returning an image filename.")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    dl = sess.get(f"{base}/outputs/{urllib.parse.quote(filename)}", timeout=20)
    if dl.ok and len(dl.content) > 1000:
        out_path.write_bytes(dl.content)
        return out_path

    local_disk = DEFAULT_LOCAL_FLUX_OUTPUTS / filename
    if local_disk.is_file():
        shutil.copy2(local_disk, out_path)
        return out_path

    raise RuntimeError(f"Generated {filename} on Local FLUX, but failed to download from /outputs/{filename}.")


def comfy_get_node_choices(comfy_url: str, node_name: str, field_name: str) -> List[str]:
    try:
        r = requests.get(f"{comfy_url.rstrip('/')}/object_info/{node_name}", timeout=10)
        if r.ok:
            data = r.json()
            choices = data.get(node_name, {}).get("input", {}).get("required", {}).get(field_name, [[]])[0]
            if isinstance(choices, list):
                return [str(x) for x in choices]
    except Exception:
        pass
    return []


def upload_image_to_comfy(comfy_url: str, image_path: Path) -> str:
    base = comfy_url.rstrip("/")
    with open(image_path, "rb") as f:
        res = requests.post(
            f"{base}/upload/image",
            files={"image": (image_path.name, f, "image/png")},
            data={"overwrite": "true"},
            timeout=60,
        )
    if not res.ok:
        raise RuntimeError(f"ComfyUI /upload/image failed ({res.status_code}): {res.text[:300]}")
    data = res.json()
    return str(data.get("name") or image_path.name)


def comfy_submit_and_download(
    comfy_url: str,
    sidecar_url: Optional[str],
    workflow: Dict[str, Any],
    out_path: Path,
    timeout_sec: int = 420,
) -> Path:
    base = comfy_url.rstrip("/")
    client_id = f"novel_director_{uuid.uuid4().hex[:8]}"
    res = requests.post(f"{base}/prompt", json={"prompt": workflow, "client_id": client_id}, timeout=30)
    if not res.ok:
        raise RuntimeError(f"ComfyUI /prompt rejected ({res.status_code}): {res.text[:500]}")
    prompt_id = res.json()["prompt_id"]
    print(f"[ComfyUI] Queued prompt_id={prompt_id}")

    deadline = time.time() + timeout_sec
    last_log = 0.0
    media_info: Optional[Dict[str, str]] = None

    while time.time() < deadline:
        time.sleep(3.0)
        try:
            hr = requests.get(f"{base}/history/{prompt_id}", timeout=15)
            if hr.ok:
                hist = hr.json()
                entry = hist.get(prompt_id)
                if entry:
                    status_obj = entry.get("status", {})
                    if status_obj.get("status_str") == "error":
                        raise RuntimeError(f"ComfyUI execution error: {json.dumps(status_obj)[:500]}")

                    outputs = entry.get("outputs", {})
                    for _nid, node_out in outputs.items():
                        for key in ("images", "gifs", "videos"):
                            items = node_out.get(key)
                            if items and isinstance(items, list):
                                first = items[0]
                                if isinstance(first, dict) and first.get("filename"):
                                    media_info = {
                                        "filename": first["filename"],
                                        "subfolder": first.get("subfolder", ""),
                                        "type": first.get("type", "output"),
                                    }
                                    break
                        if media_info:
                            break
                    if media_info:
                        break
        except RuntimeError:
            raise
        except Exception as exc:
            print(f"[Warn] Polling /history warning: {exc}")

        now = time.time()
        if now - last_log > 20.0:
            last_log = now
            print(f"  ...rendering ({int(timeout_sec - (deadline - now))}s elapsed)")

    if not media_info:
        raise TimeoutError(f"Timed out after {timeout_sec}s waiting for prompt_id={prompt_id}")

    params = urllib.parse.urlencode(media_info)
    dl = requests.get(f"{base}/view?{params}", timeout=120, stream=True)
    if not dl.ok and sidecar_url:
        dl = requests.get(
            f"{sidecar_url.rstrip('/')}/outputs/{urllib.parse.quote(media_info['filename'])}",
            timeout=120,
            stream=True,
        )
    dl.raise_for_status()

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "wb") as f:
        for chunk in dl.iter_content(chunk_size=1024 * 256):
            if chunk:
                f.write(chunk)
    return out_path


def resolve_image_engine(
    requested_engine: str,
    visual_style: str,
    comfy_url: Optional[str],
    flux_url: str,
) -> Tuple[str, Dict[str, Any]]:
    """Return (resolved_engine, capabilities_dict) where engine in {'minimax_h3', 'qwen21', 'local_flux'}."""
    caps: Dict[str, Any] = {"unets": [], "clips": [], "loras": []}
    comfy_ok = False
    if comfy_url:
        try:
            r = requests.get(f"{comfy_url.rstrip('/')}/system_stats", timeout=8)
            if r.status_code == 200:
                comfy_ok = True
                caps["unets"] = comfy_get_node_choices(comfy_url, "UNETLoader", "unet_name")
                caps["clips"] = comfy_get_node_choices(comfy_url, "CLIPLoader", "clip_name")
                caps["loras"] = comfy_get_node_choices(comfy_url, "LoraLoaderModelOnly", "lora_name")
        except Exception:
            comfy_ok = False

    if requested_engine == "local_flux":
        if not is_local_flux_online(flux_url):
            raise RuntimeError(f"Local FLUX Hub at {flux_url} is offline.")
        return "local_flux", caps

    if requested_engine in ("minimax_h3", "qwen21"):
        if not comfy_ok:
            raise RuntimeError(f"ComfyUI at {comfy_url or '(empty)'} is offline. Connect Colab/ComfyUI or switch to local_flux.")
        return requested_engine, caps

    # Auto selection
    if comfy_ok:
        unets = caps["unets"]
        has_qwen21 = any("qwen-image-2.1" in u.lower() for u in unets)
        has_minimax = any("minimax_h3_image" in u.lower() for u in unets)
        if visual_style == "manga" and has_qwen21:
            return "qwen21", caps
        if visual_style == "realistic" and has_minimax:
            return "minimax_h3", caps
        if has_minimax:
            return "minimax_h3", caps
        if has_qwen21:
            return "qwen21", caps
        return ("qwen21" if visual_style == "manga" else "minimax_h3"), caps

    if is_local_flux_online(flux_url):
        return "local_flux", caps

    raise RuntimeError("Neither ComfyUI nor Local FLUX Hub is reachable.")


def select_minimax_unet(unets: List[str]) -> str:
    for cand in (
        "minimax_h3_image_pruned_bf16.safetensors",
        "minimax_h3_image_pruned_int8_convrot.safetensors",
        "minimax_h3_image_auto.safetensors",
    ):
        if cand in unets:
            return cand
    return "minimax_h3_image_pruned_int8_convrot.safetensors"


def select_qwen_clip(clips: List[str]) -> str:
    for cand in QWEN_CLIP_CANDIDATES:
        if cand in clips:
            return cand
    return "qwen3vl_8b_int8_convrot.safetensors"


def build_minimax_image_workflow(
    prompt: str,
    width: int,
    height: int,
    unet_name: str,
    seed: int,
    prefix: str,
    ref_images: Optional[List[str]] = None,
    use_nsfw_lora: bool = False,
) -> Dict[str, Any]:
    safe_w = max(512, min(4096, (width // 32) * 32))
    safe_h = max(512, min(4096, (height // 32) * 32))
    active_model_node = "12_lora" if use_nsfw_lora else "12"

    graph: Dict[str, Any] = {
        "10": {"class_type": "VAELoader", "inputs": {"vae_name": "minimax_h3_image_vae_fp16.safetensors"}},
        "11": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", "type": "minimax", "device": "default"},
        },
        "12": {"class_type": "UNETLoader", "inputs": {"unet_name": unet_name, "weight_dtype": "default"}},
        "13": {
            "class_type": "MiniMaxH3ImageConditioning",
            "inputs": {"prompt": prompt, "width": safe_w, "height": safe_h, "clip": ["11", 0], "vae": ["10", 0]},
        },
        "14": {"class_type": "BasicGuider", "inputs": {"model": [active_model_node, 0], "conditioning": ["13", 0]}},
        "15": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
        "16": {"class_type": "RandomNoise", "inputs": {"noise_seed": seed}},
        "17": {
            "class_type": "BasicScheduler",
            "inputs": {"scheduler": "simple", "steps": 6, "denoise": 1.0, "model": [active_model_node, 0]},
        },
        "18": {
            "class_type": "SamplerCustomAdvanced",
            "inputs": {
                "noise": ["16", 0],
                "guider": ["14", 0],
                "sampler": ["15", 0],
                "sigmas": ["17", 0],
                "latent_image": ["13", 1],
            },
        },
        "19": {"class_type": "VAEDecode", "inputs": {"samples": ["18", 0], "vae": ["10", 0]}},
        "20": {"class_type": "SaveImage", "inputs": {"filename_prefix": prefix, "images": ["19", 0]}},
    }

    if use_nsfw_lora:
        graph["12_lora"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["12", 0],
                "lora_name": "MysticXXX_MMH3-V4.safetensors",
                "strength_model": 0.60,
            },
        }

    for idx, img_name in enumerate((ref_images or [])[:4], start=1):
        if img_name:
            nid = str(20 + idx)
            graph[nid] = {"class_type": "LoadImage", "inputs": {"image": img_name}}
            graph["13"]["inputs"][f"images.image_{idx}"] = [nid, 0]

    return graph


def build_qwen21_image_workflow(
    prompt: str,
    negative_prompt: str,
    width: int,
    height: int,
    clip_name: str,
    seed: int,
    prefix: str,
    ref_images: Optional[List[str]] = None,
    use_turbo_lora: bool = True,
) -> Dict[str, Any]:
    safe_w = max(512, min(2048, (width // 32) * 32))
    safe_h = max(512, min(2048, (height // 32) * 32))
    valid_refs = [r for r in (ref_images or [])[:4] if r]
    has_refs = len(valid_refs) > 0
    edit_resolution = 768 if has_refs else 1024

    graph: Dict[str, Any] = {
        "3": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": clip_name, "type": "qwen_image", "device": "default"},
        },
        "4": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": "qwen_image_2.1_vae_bf16.safetensors"},
        },
        "5": {
            "class_type": "TextEncodeQwenImage21",
            "inputs": {
                "clip": ["3", 0],
                "prompt": prompt,
                "negative_prompt": "",
                "resolution": edit_resolution,
            },
        },
        "9": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": safe_w, "height": safe_h, "batch_size": 1},
        },
        "10": {
            "class_type": "UNETLoader",
            "inputs": {
                "unet_name": "qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors",
                "weight_dtype": "default",
            },
        },
        "12": {
            "class_type": "QwenImage21Cache",
            "inputs": {"model": ["11" if use_turbo_lora else "10", 0], "device": "auto", "dtype": "default"},
        },
        "13": {
            "class_type": "ModelSamplingFlux",
            "inputs": {
                "model": ["12", 0],
                "max_shift": 0.6935483870967742,
                "base_shift": 0.5,
                "width": safe_w,
                "height": safe_h,
            },
        },
        "14": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["13", 0],
                "positive": ["5", 0],
                "negative": ["5", 1],
                "latent_image": ["9", 0],
                "seed": seed,
                "steps": 8,
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "simple",
                "denoise": 1.0,
            },
        },
        "15": {"class_type": "VAEDecode", "inputs": {"samples": ["14", 0], "vae": ["4", 0]}},
        "16": {"class_type": "SaveImage", "inputs": {"filename_prefix": prefix, "images": ["15", 0]}},
    }

    if use_turbo_lora:
        graph["11"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["10", 0],
                "lora_name": "chatrlabs-omni-turbo-8step-fp32.safetensors",
                "strength_model": 1.0,
            },
        }

    if has_refs:
        graph["5"]["inputs"]["vae"] = ["4", 0]
        for idx, img_name in enumerate(valid_refs, start=1):
            load_id = str(30 + idx * 2 - 1)
            join_id = str(30 + idx * 2)
            graph[load_id] = {"class_type": "LoadImage", "inputs": {"image": img_name}}
            graph[join_id] = {
                "class_type": "JoinImageWithAlpha",
                "inputs": {"image": [load_id, 0], "alpha": [load_id, 1]},
            }
            graph["5"]["inputs"][f"images.image_{idx}"] = [join_id, 0]

    return graph


def stage_gen_refs(project_dir: Path, args: argparse.Namespace) -> None:
    proj = load_or_init_project(project_dir, args)
    bible_path = project_dir / "bible" / "novel_bible.json"
    bible = read_json(bible_path)
    if not bible:
        raise FileNotFoundError("bible/novel_bible.json not found. Run --stage analyze first.")

    comfy_url = getattr(args, "comfy_url", None) or os.environ.get("COMFY_URL")
    sidecar_url = getattr(args, "sidecar_url", None) or os.environ.get("SIDECAR_URL")
    flux_url = getattr(args, "flux_url", None) or os.environ.get("FLUX_URL") or DEFAULT_LOCAL_FLUX_URL
    flux_password = getattr(args, "flux_password", None) or os.environ.get("FLUX_PASSWORD")

    visual_style = proj.get("visual_style", "realistic")
    manga_sub = proj.get("manga_sub_style", "webtoon_color")
    intensity = proj.get("intensity", "sfw")
    req_engine = getattr(args, "image_engine", None) or proj.get("image_engine", "auto")
    force = bool(getattr(args, "force", False))
    target_char_id = getattr(args, "char_id", None)
    target_wardrobe_id = getattr(args, "wardrobe_id", None)
    target_loc_id = getattr(args, "location_id", None)
    include_locations = bool(getattr(args, "include_locations", False)) or bool(target_loc_id)

    engine, caps = resolve_image_engine(req_engine, visual_style, comfy_url, flux_url)
    print(f"[Phase 2A: GenRefs] Engine={engine}, Style={visual_style}")

    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)
    unet_name = select_minimax_unet(caps["unets"])
    clip_name = select_qwen_clip(caps["clips"])
    has_turbo = "chatrlabs-omni-turbo-8step-fp32.safetensors" in caps["loras"] or not caps["loras"]
    has_mystic = "MysticXXX_MMH3-V4.safetensors" in caps["loras"]

    flux_session = _open_local_flux_session(flux_url, flux_password) if engine == "local_flux" else None
    uploaded_master_cache: Dict[str, str] = {}

    # Character Master Face Portraits + Per-Wardrobe Full/3-4 Outfit Reference Sheets
    if not target_loc_id:
        for char in bible.get("characters") or []:
            cid = char["id"]
            if target_char_id and cid != target_char_id:
                continue
            master_path = project_dir / "bible" / "refs" / f"{cid}.png"
            char["ref_image_rel"] = f"bible/refs/{cid}.png"
            base_prompt = char.get("portrait_prompt_en") or char.get("visual_anchor_en") or char.get("name", "character")
            g_noun, brief, _ = _extract_char_role_and_traits(char)

            # Step 1: Master Face/Identity Portrait (clean neutral studio portrait; also used to face-lock wardrobe refs & nude scenes)
            need_master = (
                target_wardrobe_id is None
                or target_wardrobe_id == "__master__"
                or not (master_path.is_file() and master_path.stat().st_size > 5000)
            )
            master_force = force and (target_wardrobe_id is None or target_wardrobe_id == "__master__")
            if need_master:
                if not master_force and master_path.is_file() and master_path.stat().st_size > 5000:
                    print(f"  [Skip] Master face ref exists: {master_path.name}")
                else:
                    full_prompt = (
                        f"{style_dir}. Tight head-and-shoulders facial identity portrait: {base_prompt}. "
                        "Wearing a plain simple neutral charcoal-grey collarless crew-neck t-shirt (minimalist plain neckline only). "
                        "Close-up face and hair reference portrait, clear facial features, "
                        "clean neutral soft studio grey background, balanced even studio lighting."
                    )
                    neg = "multiple people, crowd, blurry, deformed face, extra fingers, text, watermark"
                    seed = int(time.time() * 1000) % 2147483647

                    print(f"  [CharRef:Master] Generating {cid} ({char.get('name')})...")
                    if engine == "local_flux":
                        generate_image_with_local_flux(
                            flux_url=flux_url,
                            full_prompt=full_prompt,
                            negative_prompt=neg,
                            width=768,
                            height=1024,
                            out_path=master_path,
                            flux_password=flux_password,
                            session=flux_session,
                            label=f"char {cid} master",
                        )
                    elif engine == "qwen21":
                        wf = build_qwen21_image_workflow(
                            prompt=full_prompt,
                            negative_prompt=neg,
                            width=1024,
                            height=1280,
                            clip_name=clip_name,
                            seed=seed,
                            prefix=f"Novel_Ref_{cid}",
                            use_turbo_lora=has_turbo,
                        )
                        comfy_submit_and_download(comfy_url, sidecar_url, wf, master_path, timeout_sec=360)
                    else:
                        wf = build_minimax_image_workflow(
                            prompt=full_prompt,
                            width=1024,
                            height=1280,
                            unet_name=unet_name,
                            seed=seed,
                            prefix=f"Novel_Ref_{cid}",
                            use_nsfw_lora=False,
                        )
                        comfy_submit_and_download(comfy_url, sidecar_url, wf, master_path, timeout_sec=360)

                    # Invalidate uploaded cache if master was regenerated
                    uploaded_master_cache.pop(cid, None)
                    write_json(bible_path, bible)

            if target_wardrobe_id == "__master__":
                continue

            # Step 2: Per-Wardrobe Reference Portraits (locked to Master Face via <image1>/<Picture 1>)
            wardrobes = char.get("wardrobe_variants") if isinstance(char.get("wardrobe_variants"), list) else []
            for w_idx, w in enumerate(wardrobes):
                if not isinstance(w, dict):
                    continue
                wid = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(w.get("id") or f"outfit_{w_idx + 1}")).strip("_")
                if not wid or re.search(r"\b(?:nude|naked|undressed|unclothed)\b", wid, re.IGNORECASE):
                    continue
                if target_wardrobe_id and wid != target_wardrobe_id:
                    continue
                outfit_en = _strip_outfit_anatomy_hype(str(w.get("outfit_en") or "").strip())
                if not outfit_en:
                    continue

                w_rel = f"bible/refs/{cid}__{wid}.png"
                w["id"] = wid
                w["ref_image_rel"] = w_rel
                w_out_path = project_dir / w_rel
                if not force and w_out_path.is_file() and w_out_path.stat().st_size > 5000:
                    print(f"  [Skip] Wardrobe ref exists: {w_out_path.name}")
                    continue

                seed = int(time.time() * 1000 + (w_idx + 1) * 131) % 2147483647
                neg = "multiple people, crowd, blurry, deformed face, extra fingers, text, watermark, cropped outfit"
                label_th = w.get("label_th") or wid
                print(f"  [CharRef:Wardrobe] Generating {cid}__{wid} ({char.get('name')} — {label_th})...")

                if engine == "local_flux":
                    w_prompt = (
                        f"{style_dir}. Full-body character costume reference sheet of a {g_noun} ({brief}). "
                        f"Wearing: {outfit_en}. "
                        "Three-quarter to full-body standing model pose facing slightly toward camera so the complete outfit "
                        "(top, bottom, colors, fabric details) is clearly visible, clean neutral soft studio grey background, balanced even studio lighting."
                    )
                    generate_image_with_local_flux(
                        flux_url=flux_url,
                        full_prompt=w_prompt,
                        negative_prompt=neg,
                        width=768,
                        height=1024,
                        out_path=w_out_path,
                        flux_password=flux_password,
                        session=flux_session,
                        label=f"char {cid} wardrobe {wid}",
                    )
                else:
                    ref_list: List[str] = []
                    if master_path.is_file() and master_path.stat().st_size > 5000:
                        if cid not in uploaded_master_cache:
                            uploaded_master_cache[cid] = upload_image_to_comfy(comfy_url, master_path)
                        ref_list.append(uploaded_master_cache[cid])

                    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
                    if ref_list:
                        w_prompt = (
                            f"{style_dir}. Character wardrobe reference portrait of the {g_noun} from {tag} ({brief}). "
                            f"Keep the EXACT same face, facial structure, eyes, skin tone, hairstyle, AND the EXACT natural body build, "
                            f"realistic modest/proportional bust size, waist-to-hip ratio, and human proportions from {tag} "
                            f"(do NOT exaggerate, inflate, or enlarge breast size or body curves beyond {tag}), "
                            f"while replacing their clothing completely so they are wearing: {outfit_en}. "
                            "Three-quarter to full-body standing model portrait facing slightly toward camera so the entire outfit "
                            "(top, bottom, colors, fabric, and accessories) is clearly visible from head to knees/feet, "
                            "clean neutral soft studio grey background, balanced even studio lighting."
                        )
                    else:
                        w_prompt = (
                            f"{style_dir}. Character wardrobe reference portrait of a {g_noun} ({brief}). "
                            f"Wearing: {outfit_en}. Natural realistic human anatomy and well-proportioned body build without exaggeration. "
                            "Three-quarter to full-body standing model portrait facing slightly toward camera so the entire outfit is clearly visible, "
                            "clean neutral soft studio grey background, balanced even studio lighting."
                        )

                    if engine == "qwen21":
                        wf = build_qwen21_image_workflow(
                            prompt=w_prompt,
                            negative_prompt=neg,
                            width=1024,
                            height=1280,
                            clip_name=clip_name,
                            seed=seed,
                            prefix=f"Novel_Ref_{cid}_{wid}",
                            ref_images=ref_list,
                            use_turbo_lora=has_turbo,
                        )
                    else:
                        wf = build_minimax_image_workflow(
                            prompt=w_prompt,
                            width=1024,
                            height=1280,
                            unet_name=unet_name,
                            seed=seed,
                            prefix=f"Novel_Ref_{cid}_{wid}",
                            ref_images=ref_list,
                            use_nsfw_lora=False,
                        )
                    comfy_submit_and_download(comfy_url, sidecar_url, wf, w_out_path, timeout_sec=360)

                write_json(bible_path, bible)

    # Optional Location References
    if include_locations:
        aspect = proj.get("aspect_ratio", "16:9")
        lw, lh = (FLUX_ASPECT_PRESETS if engine == "local_flux" else PANEL_ASPECT_PRESETS).get(aspect, (1536, 864))
        for loc in bible.get("locations") or []:
            lid = loc["id"]
            if target_loc_id and lid != target_loc_id:
                continue
            out_path = project_dir / "bible" / "locations" / f"{lid}.png"
            loc["ref_image_rel"] = f"bible/locations/{lid}.png"
            if not force and out_path.is_file() and out_path.stat().st_size > 5000:
                print(f"  [Skip] Location ref exists: {out_path.name}")
                continue

            full_prompt = (
                f"{style_dir}. {loc.get('visual_prompt_en', '')}. "
                f"Lighting: {loc.get('lighting_lock_en', '')}. Empty establishing environment shot, no people."
            )
            neg = "people, characters, crowd, text, watermark, blurry"
            seed = int(time.time() * 1000) % 2147483647

            print(f"  [LocRef] Generating {lid} ({loc.get('name')})...")
            if engine == "local_flux":
                generate_image_with_local_flux(
                    flux_url=flux_url,
                    full_prompt=full_prompt,
                    negative_prompt=neg,
                    width=lw,
                    height=lh,
                    out_path=out_path,
                    flux_password=flux_password,
                    session=flux_session,
                    label=f"loc {lid}",
                )
            elif engine == "qwen21":
                wf = build_qwen21_image_workflow(
                    prompt=full_prompt,
                    negative_prompt=neg,
                    width=lw,
                    height=lh,
                    clip_name=clip_name,
                    seed=seed,
                    prefix=f"Novel_Loc_{lid}",
                    use_turbo_lora=has_turbo,
                )
                comfy_submit_and_download(comfy_url, sidecar_url, wf, out_path, timeout_sec=360)
            else:
                wf = build_minimax_image_workflow(
                    prompt=full_prompt,
                    width=lw,
                    height=lh,
                    unet_name=unet_name,
                    seed=seed,
                    prefix=f"Novel_Loc_{lid}",
                )
                comfy_submit_and_download(comfy_url, sidecar_url, wf, out_path, timeout_sec=360)

            write_json(bible_path, bible)

    if engine == "local_flux":
        try:
            requests.post(f"{flux_url.rstrip('/')}/api/comfyui/free-memory", timeout=10)
        except Exception:
            pass

    print("[Phase 2A: GenRefs] Completed.")


# ---------------------------------------------------------------------------
# Phase 2A-Vision: Qwen4 Vision scans generated portrait -> updates visual_anchor_en
# ---------------------------------------------------------------------------
def image_to_resized_data_url(img_path: Path, max_dim: int = 768) -> str:
    from PIL import Image  # type: ignore

    with Image.open(img_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        scale = min(1.0, max_dim / max(w, h))
        if scale < 1.0:
            rgb = rgb.resize((max(64, int(w * scale)), max(64, int(h * scale))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=85)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def stage_vision_sync(project_dir: Path, args: argparse.Namespace) -> None:
    bible_path = project_dir / "bible" / "novel_bible.json"
    bible = read_json(bible_path)
    if not bible:
        raise FileNotFoundError("bible/novel_bible.json not found.")

    llm_url = getattr(args, "llm_url", None) or os.environ.get("LLM_URL") or DEFAULT_LLM_URL
    llm_model = getattr(args, "llm_model", None) or os.environ.get("LLM_MODEL") or DEFAULT_LLM_MODEL
    llm_api_key = getattr(args, "llm_api_key", None) or os.environ.get("LLM_API_KEY") or os.environ.get("OPENROUTER_API_KEY")
    target_char_id = getattr(args, "char_id", None)

    updated = 0
    for char in bible.get("characters") or []:
        cid = char["id"]
        if target_char_id and cid != target_char_id:
            continue
        ref_rel = char.get("ref_image_rel") or f"bible/refs/{cid}.png"
        ref_path = project_dir / ref_rel
        if not ref_path.is_file():
            print(f"  [Skip] No reference portrait found for {cid} ({ref_rel})")
            continue

        print(f"[Vision Sync] Inspecting {ref_path.name} with Qwen4 Vision...")
        data_url = image_to_resized_data_url(ref_path, max_dim=768)
        messages = [
            {
                "role": "system",
                "content": (
                    "Inspect the character reference portrait carefully and write a tight, exact 40-60 word English "
                    "`visual_anchor_en` describing ONLY what is actually visible in the portrait: their exact facial features, skin tone, eye shape/color, "
                    "hair length/style/color, approximate height and realistic natural body build/proportions, and distinctive features so future storyboard panels stay 100% faithful to the photo. "
                    "CRITICAL: Base body build STRICTLY on the actual image — NEVER copy or invent exaggerated bust/curve hype words ('voluptuous', 'large breasts', 'prominent breasts', 'huge bust') if the person in the portrait has natural/slender/average proportions! "
                    "In `default_outfit_en`, describe clothing only without anatomy hype words.\n"
                    'Return ONLY valid JSON: {"visual_anchor_en": "...", "default_outfit_en": "..."}'
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": data_url}},
                    {
                        "type": "text",
                        "text": f"Character name: {char.get('name')}\nExisting anchor: {char.get('visual_anchor_en', '')}",
                    },
                ],
            },
        ]
        res_json = call_llm_json(
            llm_url=llm_url,
            model=llm_model,
            messages=messages,
            api_key=llm_api_key,
            temperature=0.35,
            max_tokens=600,
        )
        if res_json.get("visual_anchor_en"):
            char["visual_anchor_en"] = _tame_exaggerated_anatomy_for_refs(str(res_json["visual_anchor_en"]).strip())
        if res_json.get("default_outfit_en"):
            char["default_outfit_en"] = _strip_outfit_anatomy_hype(str(res_json["default_outfit_en"]).strip())
        # Also strip exaggerated bust/curve hype from wardrobe variants so they never fight the real portrait
        for w in (char.get("wardrobe_variants") or []):
            if isinstance(w, dict) and w.get("outfit_en"):
                w["outfit_en"] = _strip_outfit_anatomy_hype(str(w["outfit_en"]).strip())
        updated += 1
        write_json(bible_path, bible)
        print(f"  [Updated] {cid} visual_anchor_en & wardrobes synced to actual portrait proportions.")

    print(f"[Vision Sync] Completed ({updated} character(s) updated).")


# ---------------------------------------------------------------------------
# Phase 2B: Multi-Reference Storyboard Panel Batch Render
# ---------------------------------------------------------------------------
EXPLICIT_BEAT_RE = re.compile(
    r"ร่วมเพศ|เย็ด|สอดใส่|กระแทก|ซอย|ขย่ม|รุม|แตกใน|เลีย|ดูด.*?(?:นม|ถัน|หี|ควย|ยอด)|รูหี|ท่อนเอ็น|ทวาร|เปลือย|แก้ผ้า|ถอดเสื้อผ้า|ครวญคราง|เสียวซ่าน",
    re.IGNORECASE,
)
NUDE_PROMPT_RE = re.compile(
    r"\b(?:fully\s+nude|completely\s+(?:naked|nude|unclothed)|naked\s+(?:body|bodies|skin|woman|man|couple)|nude\s+(?:body|bodies|woman|man|couple)|unclothed|bare\s+breasts|bare\s+buttocks|topless)\b",
    re.IGNORECASE,
)
CLOTHING_CLAUSE_RE = re.compile(
    r"(?:,?\s*(?:wearing|clad\s+in|dressed\s+in)\s+(?:an?\s+)?[^,.;]*(?:shirt|dress|swimsuit|trunks|shorts|trousers|polo|lingerie|negligee|tank\s+top)[^,.;]*)"
    r"|(?:,?\s*(?:his|her)?\s*(?:unbuttoned\s+white\s+linen(?:\s+short-sleeve)?\s+shirt|dark\s+navy\s+swim\s+trunks|open-collar\s+dark\s+floral\s+silk\s+resort\s+shirt|white\s+tailored\s+(?:chino\s+)?shorts|crimson\s+red\s+(?:one-piece\s+)?swimsuit(?:\s+top)?|flowing\s+white\s+linen\s+wrap\s+dress|white\s+linen\s+wrap\s+dress)[^,.;]*)",
    re.IGNORECASE,
)
IMAGINATION_BEAT_RE = re.compile(
    r"จินตนาการ|มโน|คิดในหัว|ภาพในหัว|ภาพในความคิด|นึกภาพ|เพ้อฝัน|หลับตานึก|ฝันกลางวัน|คิดไปเอง|วาดภาพในใจ|"
    r"\b(?:imagines?|imagining|imagined|daydream(?:ing|s)?|mental\s+(?:image|fantasy)|in\s+(?:his|her|their)\s+(?:head|mind|imagination)|fantasiz(?:e|es|ing))\b",
    re.IGNORECASE,
)
FLASHBACK_BEAT_RE = re.compile(
    r"ย้อนอดีต|นึกถึงอดีต|ความทรงจำในอดีต|หวนนึกถึง|ย้อนความหลัง|เมื่อหลายปีก่อน|"
    r"\b(?:flashback|past\s+memory|reminis(?:ce|cing))\b",
    re.IGNORECASE,
)
DREAM_BEAT_RE = re.compile(
    r"ในความฝัน|ฝันเห็น|ฝันร้าย|ห้วงความฝัน|"
    r"\b(?:in\s+a\s+dream|nightmare|dream\s+sequence)\b",
    re.IGNORECASE,
)


def resolve_scene_reality(shot: Dict[str, Any]) -> str:
    """Resolve effective scene reality: 'real' | 'imagination' | 'flashback' | 'dream'.

    Respects explicit shot['scene_reality'] if set; auto-detects from Thai/English story beat
    for legacy storyboards that don't have the field yet.
    """
    explicit = str(shot.get("scene_reality") or "").strip().lower()
    if explicit in ("real", "imagination", "flashback", "dream"):
        return explicit

    text = f"{shot.get('title') or ''} {shot.get('thai_story_beat') or ''} {shot.get('keyframe_prompt_en') or ''}"
    if IMAGINATION_BEAT_RE.search(text):
        return "imagination"
    if DREAM_BEAT_RE.search(text):
        return "dream"
    if FLASHBACK_BEAT_RE.search(text):
        return "flashback"
    return "real"


def get_scene_reality_directive(scene_reality: str, visual_style: str = "realistic") -> str:
    """Return concrete visual styling cues so viewers immediately distinguish imagination/dream/flashback from reality."""
    if scene_reality == "imagination":
        if visual_style == "manga":
            return (
                "IMAGINATION / MENTAL FANTASY PANEL (visualized inside the character's head, NOT reality): "
                "soft hazy dreamy atmosphere, glowing misty white cloudy soft-focus vignette fading around the outer frame edges, "
                "luminous ethereal bloom and pastel light haze, dreamy bokeh sparkles so the viewer instantly knows this is imagined. "
            )
        return (
            "IMAGINATION / MENTAL FANTASY SEQUENCE (visualized inside the character's head, NOT reality): "
            "ethereal dreamy hazy atmosphere, noticeable soft-focus Gaussian blur and misty glowing vignette around the peripheral edges of the frame, "
            "luminous halation and dreamy bloom around highlights, slightly surreal warm glowing mist so the viewer instantly recognizes this is a mental fantasy. "
        )
    if scene_reality == "dream":
        return (
            "SURREAL DREAM SEQUENCE (NOT waking reality): heavy atmospheric mist and ethereal haze, "
            "dreamy soft-focus bloom, blurred dreamlike peripheral vignette, floating luminous dust motes, surreal hazy lighting. "
        )
    if scene_reality == "flashback":
        return (
            "NOSTALGIC FLASHBACK MEMORY (past event, NOT present): warm faded vintage color grading with subtle sepia-amber tint, "
            "soft dreamy halation, gentle blurred vignette around frame edges and fine nostalgic film grain. "
        )
    return ""


ANATOMY_HYPE_CLAUSE_RE = re.compile(
    r"\b(?:voluptuous|busty|heavy[\s-]?chested|large\s+(?:natural\s+)?breasts?|huge\s+breasts?|"
    r"massive\s+breasts?|enormous\s+breasts?|gigantic\s+breasts?|oversized\s+breasts?|"
    r"prominent\s+breasts?|large\s+bust|huge\s+bust|massive\s+bust|prominent\s+bust|"
    r"hourglass\s+figure)\b",
    re.IGNORECASE,
)


def _strip_outfit_anatomy_hype(outfit_text: str) -> str:
    """Remove exaggerated breast/curve inflation terms from outfit descriptions so clothing never distorts reference proportions."""
    text = (outfit_text or "").strip()
    if not text:
        return ""
    replacements = [
        (r"\bhugging\s+(?:her\s+)?(?:large|huge|massive|prominent|voluptuous)\s+(?:bust|breasts?|chest)(?:\s+and\s+hips)?\b", "fitted gracefully to her natural figure"),
        (r"\bclinging\s+to\s+(?:her\s+)?(?:voluptuous|curvy|generous)\s+(?:curves|figure|body)\b", "fitted to her natural silhouette"),
        (r"\b(?:huge|massive|enormous|gigantic|oversized|large|prominent|heavy)\s+(?:natural\s+)?breasts?\b", "natural proportional breasts matching reference"),
        (r"\b(?:huge|massive|enormous|gigantic|oversized|large|prominent|heavy)\s+bust\b", "natural bust matching reference"),
        (r"\bvoluptuous\s+hourglass\s+figure(?:\s+with\s+[^,.;]+)?\b", "natural well-proportioned figure"),
        (r"\bvoluptuous\s+(?:figure|curves|body)\b", "natural proportional silhouette"),
        (r"\bvoluptuous\b", "natural-proportioned"),
        (r"\bbusty\b", "natural-proportioned"),
    ]
    for pat, repl in replacements:
        text = re.sub(pat, repl, text, flags=re.IGNORECASE)
    return re.sub(r"\s{2,}", " ", text).replace(" ,", ",").strip()


def _tame_exaggerated_anatomy_for_refs(prompt_text: str) -> str:
    """De-amplify stacked bust-inflating hype words when character reference images are attached.

    Uncensored Qwen-Image 2.1 / MiniMax models strongly over-inflate breasts whenever words like
    'voluptuous', 'large breasts', 'large bust', or 'prominent breasts' appear alongside <imageN>.
    Preserves explicit nudity keywords ('bare breasts', 'fully nude', 'completely naked') untouched.
    """
    text = (prompt_text or "").strip()
    if not text:
        return ""
    replacements = [
        (r"\bvoluptuous\s+hourglass\s+figure\s+with\s+(?:large|huge|massive|prominent|heavy)\s+(?:natural\s+)?breasts?\b", "natural well-proportioned figure matching reference"),
        (r"\b(?:petite\s+(?:but\s+)?)?curvy\s+figure\s+with\s+(?:large|huge|massive|prominent|heavy)\s+(?:natural\s+)?breasts?\b", "natural proportional figure matching reference"),
        (r"\bvoluptuous\s+hourglass\s+figure\b", "natural well-proportioned figure matching reference"),
        (r"\bvoluptuous\s+(?:figure|curves|body)\b", "natural proportional figure"),
        (r"\b(?:huge|massive|enormous|gigantic|oversized|large|prominent|heavy)\s+(?:natural\s+)?breasts?(?:\s+prominent\b)?", "natural realistic breasts matching reference proportions"),
        (r"\b(?:huge|massive|enormous|gigantic|oversized|large|prominent|heavy)\s+bust\b", "natural proportional bust"),
        (r"\bvoluptuous\b", "naturally proportioned"),
        (r"\bbusty\b", "naturally proportioned"),
    ]
    for pat, repl in replacements:
        text = re.sub(pat, repl, text, flags=re.IGNORECASE)
    return re.sub(r"\s{2,}", " ", text).replace(" ,", ",").strip()


def _extract_char_role_and_traits(char_obj: Dict[str, Any]) -> Tuple[str, str, List[str]]:
    """Return (gender_noun, concise_english_brief, distinctive_match_phrases) from a character bible entry."""
    anchor = (char_obj.get("visual_anchor_en") or "").strip()
    lower = anchor.lower()
    if re.search(r"\b(?:female|woman|girl|mother|lady)\b", lower):
        gender_noun = "woman"
    elif re.search(r"\b(?:male|man|boy|fisherman|husband)\b", lower):
        gender_noun = "man"
    else:
        gender_noun = "person"

    # Split anchor into comma clauses, drop clothing/attire clauses so ref header stays face/hair/body only
    raw_clauses = [c.strip() for c in anchor.split(",") if c.strip()]
    clean_clauses = [
        c
        for c in raw_clauses
        if not re.search(r"\b(?:attire|shirt|dress|swimsuit|shorts|trousers|wearing|clothing|outfit)\b", c, re.IGNORECASE)
    ]
    # Also exclude bust-inflating hype clauses from ref_parts brief so reference header never fights the real reference photo
    safe_brief_clauses = [c for c in clean_clauses if not ANATOMY_HYPE_CLAUSE_RE.search(c)]
    brief = ", ".join((safe_brief_clauses or clean_clauses)[:5]) if clean_clauses else f"{gender_noun} character"

    # Build distinctive English phrases (length >= 8) to locate this character inside existing English prompts
    phrases: List[str] = []
    for cl in clean_clauses:
        cl_norm = cl.strip()
        if len(cl_norm) >= 8 and cl_norm.lower() not in (
            "thai male",
            "thai female",
            "early 20s",
            "mid-20s",
            "late 20s",
            "30s-40s",
            "no facial hair",
            "graceful posture",
            "full lips",
        ):
            phrases.append(cl_norm)
            # Also add shorter 2-3 word core noun phrases (e.g., "lean angular face", "buzzed undercut", "beauty mark")
            for sub in re.split(r"\bwith\b|\band\b", cl_norm, flags=re.IGNORECASE):
                sub_s = sub.strip(" -")
                if len(sub_s) >= 10:
                    phrases.append(sub_s)

    # Include ASCII name/aliases if any (e.g., "Din", "Win", "Rada", "Neuy")
    for candidate_name in [char_obj.get("name", "")] + list(char_obj.get("aliases") or []):
        cn = str(candidate_name or "").strip()
        if cn and re.fullmatch(r"[A-Za-z][A-Za-z0-9 _-]{1,24}", cn):
            phrases.append(cn)

    # Deduplicate preserving longest-first priority
    seen: set[str] = set()
    uniq: List[str] = []
    for p in sorted(phrases, key=len, reverse=True):
        k = p.lower()
        if k not in seen:
            seen.add(k)
            uniq.append(p)
    return gender_noun, brief, uniq


def _inject_inline_ref_tags(
    raw_prompt: str,
    attached_char_refs: List[Tuple[str, str]],
    char_map: Dict[str, Dict[str, Any]],
    engine: str,
) -> Tuple[str, set[str]]:
    """Bind <imageN> (or <Picture N>) tags directly inline next to each character in the English scene prompt."""
    text = raw_prompt
    bound_cids: set[str] = set()
    if not attached_char_refs:
        return text, bound_cids

    def make_tag(idx: int) -> str:
        return f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"

    # Precompute phrases for all attached chars so we only match phrases unique to one character
    char_meta: Dict[str, Tuple[int, str, str, List[str]]] = {}
    phrase_owner_count: Dict[str, int] = {}
    for idx, (cid, _) in enumerate(attached_char_refs, start=1):
        c_obj = char_map.get(cid, {})
        g_noun, brief, phrases = _extract_char_role_and_traits(c_obj)
        char_meta[cid] = (idx, g_noun, brief, phrases)
        for p in phrases:
            pl = p.lower()
            phrase_owner_count[pl] = phrase_owner_count.get(pl, 0) + 1

    # Pass 1: Explicit [char_id] or {char_id} placeholders written by Phase 1C
    for cid, (idx, g_noun, _, _) in char_meta.items():
        tag = make_tag(idx)
        placeholder_re = re.compile(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", re.IGNORECASE)
        if placeholder_re.search(text):
            text = placeholder_re.sub(f"the {g_noun} from {tag}", text)
            bound_cids.add(cid)

    # Pass 1B: Clean up any unattached [char_id] placeholders (e.g., 4th character when only 3 refs fit)
    # so raw bracket IDs never leak into the image model prompt and confuse adjacent character tags.
    for cid, c_obj in char_map.items():
        if cid in bound_cids:
            continue
        placeholder_re = re.compile(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", re.IGNORECASE)
        if placeholder_re.search(text):
            g_noun, _, _ = _extract_char_role_and_traits(c_obj)
            text = placeholder_re.sub(f"the {g_noun}", text)

    # Pass 2: For existing storyboards without [char_id], bind via unique English visual traits
    for cid, (idx, g_noun, _, phrases) in char_meta.items():
        tag = make_tag(idx)
        if cid in bound_cids or tag.lower() in text.lower():
            bound_cids.add(cid)
            continue
        for phrase in phrases:
            if phrase_owner_count.get(phrase.lower(), 0) > 1:
                continue
            m = re.search(re.escape(phrase), text, flags=re.IGNORECASE)
            if m:
                insert_pos = m.end()
                text = text[:insert_pos] + f" (the {g_noun} from {tag})" + text[insert_pos:]
                bound_cids.add(cid)
                break

    return text, bound_cids


def resolve_character_ref_for_shot(
    project_dir: Path,
    char_obj: Dict[str, Any],
    shot: Dict[str, Any],
    intensity: str = "sfw",
) -> Tuple[Optional[Path], str, Optional[Dict[str, Any]]]:
    """Resolve the best character reference image for a shot.

    Returns (ref_path, ref_mode, matched_wardrobe):
      - ref_mode == "wardrobe": matched a pre-generated per-wardrobe reference image (locks BOTH face/hair AND outfit).
      - ref_mode == "face_only": using the clean master face portrait (for nude/undressed scenes or legacy fallback).
    """
    cid = str(char_obj.get("id") or "").strip()
    master_rel = char_obj.get("ref_image_rel") or f"bible/refs/{cid}.png"
    master_path = project_dir / master_rel
    master_ok = master_path.is_file() and master_path.stat().st_size > 5000

    wardrobe_map = shot.get("wardrobe_map") if isinstance(shot.get("wardrobe_map"), dict) else {}
    wanted_raw = str(wardrobe_map.get(cid) or "").strip()
    beat_th = (shot.get("thai_story_beat") or "").strip()
    raw_prompt = (shot.get("keyframe_prompt_en") or "").strip()

    # If the character is explicitly nude/undressed in this shot, ALWAYS use master face portrait (no clothes bleed!)
    is_char_nude = bool(re.search(r"\b(?:nude|naked|undressed|unclothed|topless)\b", wanted_raw, re.IGNORECASE))
    if not is_char_nude and intensity == "explicit":
        is_explicit_beat = bool(EXPLICIT_BEAT_RE.search(beat_th)) or bool(NUDE_PROMPT_RE.search(raw_prompt))
        if is_explicit_beat and len(shot.get("character_ids") or []) <= 2:
            is_char_nude = True

    if is_char_nude:
        return (master_path if master_ok else None), "face_only", None

    # Find matching wardrobe variant in character bible
    variants = [w for w in (char_obj.get("wardrobe_variants") or []) if isinstance(w, dict)]
    matched: Optional[Dict[str, Any]] = None
    if wanted_raw and variants:
        wl = wanted_raw.lower()
        for w in variants:
            if str(w.get("id") or "").strip().lower() == wl:
                matched = w
                break
        if matched is None:
            for w in variants:
                if str(w.get("label_th") or "").strip().lower() == wl:
                    matched = w
                    break
    if matched is None and variants:
        matched = variants[0]

    if matched:
        wid = str(matched.get("id") or "").strip()
        w_rel = matched.get("ref_image_rel") or (f"bible/refs/{cid}__{wid}.png" if wid else "")
        if w_rel:
            w_path = project_dir / w_rel
            if w_path.is_file() and w_path.stat().st_size > 5000:
                return w_path, "wardrobe", matched

    return (master_path if master_ok else None), "face_only", matched


def build_panel_prompt_with_refs(
    engine: str,
    shot: Dict[str, Any],
    char_map: Dict[str, Dict[str, Any]],
    style_dir: str,
    attached_char_refs: List[Tuple[str, str]],  # [(char_id, uploaded_name)]
    has_loc_ref: bool,
    intensity: str = "sfw",
    loc_map: Optional[Dict[str, Dict[str, Any]]] = None,
    char_ref_modes: Optional[Dict[str, Tuple[str, Optional[Dict[str, Any]]]]] = None,
    visual_style: str = "realistic",
) -> str:
    raw_prompt = (shot.get("keyframe_prompt_en") or "").strip()
    beat_th = (shot.get("thai_story_beat") or "").strip()
    wardrobe_map = shot.get("wardrobe_map") if isinstance(shot.get("wardrobe_map"), dict) else {}

    # Detect explicit sexual/undressed scene context
    wardrobe_vals = " ".join(str(v or "") for v in wardrobe_map.values()).lower()
    is_explicit_beat = (
        intensity == "explicit"
        and (
            bool(re.search(r"\b(?:nude|naked|undressed|unclothed|topless)\b", wardrobe_vals))
            or bool(EXPLICIT_BEAT_RE.search(beat_th))
        )
    )

    # Fallback synthesis if keyframe_prompt_en was empty or truncated (e.g., LLM max_tokens cutoff)
    if len(raw_prompt) < 35:
        loc_obj = (loc_map or {}).get(shot.get("location_id") or "", {})
        loc_desc = (loc_obj.get("visual_prompt_en") or "cinematic interior location").strip()
        char_descs: List[str] = []
        for idx, (cid, _) in enumerate(attached_char_refs, start=1):
            g_noun, brief, _ = _extract_char_role_and_traits(char_map.get(cid, {}))
            tag = f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"
            char_descs.append(f"the {g_noun} from {tag} ({brief})")
        if not char_descs:
            for cid in (shot.get("character_ids") or [])[:4]:
                if cid in char_map:
                    _, brief, _ = _extract_char_role_and_traits(char_map[cid])
                    char_descs.append(brief)
        subj_str = ", ".join(char_descs) if char_descs else "characters in the scene"
        state_str = (
            "completely naked and unclothed in an intense passionate intimate embrace, bare skin glistening with sweat, raw emotion"
            if is_explicit_beat
            else f"immersed in a dramatic {shot.get('mood') or 'cinematic'} moment"
        )
        raw_prompt = f"{shot.get('title') or 'Scene'}: {subj_str}, {state_str}. Setting: {loc_desc}."

    # Strip accidental camera-staring phrases so subjects act naturally in-scene
    raw_prompt = re.sub(
        r"\b(?:looking\s+(?:directly\s+)?at\s+(?:the\s+)?(?:camera|viewer|lens)|direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera|viewer)|facing\s+(?:the\s+)?camera)\b",
        "immersed in the scene looking away from the camera",
        raw_prompt,
        flags=re.IGNORECASE,
    )

    # Explicit sex-scene clothing safeguard: if the beat is an explicit sex act but the LLM pasted
    # default_outfit_en (shirts/swimsuits/dresses) without nudity, strip leftover default clothing clauses
    # for 1-2 character intimate scenes and add clear affirmative nudity direction.
    nudity_directive = ""
    if is_explicit_beat:
        if len(shot.get("character_ids") or []) <= 2 and not NUDE_PROMPT_RE.search(raw_prompt):
            raw_prompt = CLOTHING_CLAUSE_RE.sub("", raw_prompt)
            raw_prompt = re.sub(r"\s{2,}", " ", raw_prompt).replace(" ,", ",").strip()
        if not NUDE_PROMPT_RE.search(raw_prompt):
            nudity_directive = (
                "Explicit unclothed intimate scene: the actively intimate characters are completely naked and fully nude, "
                "bare skin, bare breasts and unclothed bodies with zero clothing worn during the act. "
            )

    lighting = (shot.get("lighting_lock_en") or "").strip()
    shot_type = (shot.get("shot_type") or "").strip()
    camera_angle = (shot.get("camera_angle") or "").strip()
    scene_reality = resolve_scene_reality(shot)
    reality_directive = get_scene_reality_directive(scene_reality, visual_style)

    framing_parts = [p for p in (shot_type, camera_angle) if p]
    framing_prefix = (
        f"Candid unposed movie frame, {', '.join(framing_parts)} camera perspective. "
        if framing_parts
        else "Candid unposed movie frame, dynamic cinematic camera angle. "
    )

    # When reference images are attached, de-amplify exaggerated bust/curve hype phrases in raw_prompt
    # so uncensored models (Qwen21 cfg=1.0 / MiniMax) follow the real reference body proportions instead of inflating them.
    if attached_char_refs:
        raw_prompt = _tame_exaggerated_anatomy_for_refs(raw_prompt)

    is_multi_char = (
        len(shot.get("character_ids") or []) >= 2
        or len(attached_char_refs) >= 2
    )
    if is_multi_char:
        proportion_tail = (
            " Consistent realistic human anatomy, true-to-reference body build and natural bust proportions without exaggeration, "
            "and accurate relative height and scale between all characters matching perspective depth, "
            "clearly separated limbs, grounded footing and natural posture, realistic head-to-body proportions."
        )
    elif attached_char_refs:
        proportion_tail = (
            " Natural realistic human anatomy and true-to-reference body build and modest proportional bust size without exaggeration."
        )
    else:
        proportion_tail = ""

    candid_tail = (
        "Authentic film still captured mid-action, subjects completely unaware of the camera, "
        "natural off-camera gaze directed at each other or their surroundings, unposed natural body language."
        f"{proportion_tail}"
    )

    attached_cids = {cid for cid, _ in attached_char_refs}
    unattached_anchors = [
        _extract_char_role_and_traits(char_map[cid])[1]
        for cid in (shot.get("character_ids") or [])
        if cid not in attached_cids and cid in char_map and char_map[cid].get("visual_anchor_en")
    ]
    extra_chars_note = (
        f"Additional characters in the scene: {'; '.join(unattached_anchors)}. "
        if unattached_anchors
        else ""
    )

    if engine in ("qwen21", "minimax_h3"):
        raw_prompt, _bound_cids = _inject_inline_ref_tags(raw_prompt, attached_char_refs, char_map, engine)
        ref_modes = char_ref_modes or {}
        ref_parts: List[str] = []
        wardrobe_locked_count = 0
        face_only_count = 0
        for idx, (cid, _) in enumerate(attached_char_refs, start=1):
            g_noun, brief, _ = _extract_char_role_and_traits(char_map.get(cid, {}))
            tag = f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"
            mode, matched_w = ref_modes.get(cid, ("face_only", None))
            if mode == "wardrobe" and not is_explicit_beat:
                wardrobe_locked_count += 1
                w_outfit = _strip_outfit_anatomy_hype(str((matched_w or {}).get("outfit_en") or "").strip())
                outfit_clause = f"; wearing exact outfit from {tag} ({w_outfit})" if w_outfit else f"; keep exact outfit from {tag}"
                ref_parts.append(
                    f"{tag} = {g_noun} ({brief}) [LOCK face, hair, natural body proportions & bust size, AND exact clothing from {tag}{outfit_clause}]"
                )
            else:
                face_only_count += 1
                ref_parts.append(
                    f"{tag} = {g_noun} ({brief}) [LOCK face, hair, and natural realistic body build/bust proportions from {tag}]"
                )
        loc_tag_idx = len(attached_char_refs) + 1
        loc_tag = f"<image{loc_tag_idx}>" if engine == "qwen21" else f"<Picture {loc_tag_idx}>"

        genders_in_refs = {
            _extract_char_role_and_traits(char_map.get(cid, {}))[0]
            for cid, _ in attached_char_refs
        }
        mixed_gender_guard = (
            " Strictly keep each character's own gender-appropriate clothing strictly on that specific person only "
            "(NEVER bleed or swap female garments like bikinis or dresses onto male characters). "
            if ("man" in genders_in_refs and "woman" in genders_in_refs and not is_explicit_beat)
            else ""
        )

        prefix = ""
        if ref_parts:
            if wardrobe_locked_count > 0 and face_only_count == 0:
                prefix += (
                    "Character & Outfit Reference Mapping (LOCK each person's exact face, facial structure, hair, "
                    "exact natural body build and realistic proportional bust/chest size, AND exact clothing/outfit shown in their reference image — "
                    "do NOT alter outfits and do NOT exaggerate or inflate breast size or body curves beyond their reference image; "
                    f"generate fresh candid pose and camera framing for the scene below): {'; '.join(ref_parts)}.{mixed_gender_guard} "
                )
            elif wardrobe_locked_count > 0:
                prefix += (
                    "Character Reference Mapping (follow each bracketed lock rule strictly — preserve exact face, hair, "
                    "natural body build and realistic bust proportions from each reference image without exaggeration, "
                    f"and locked reference outfit where indicated; generate fresh candid pose and camera framing): {'; '.join(ref_parts)}.{mixed_gender_guard} "
                )
            else:
                prefix += (
                    "Character Reference Mapping (LOCK each person's exact face, facial structure, hair, "
                    "AND natural realistic body build and proportional bust/chest size from their reference image — "
                    "do NOT inflate or exaggerate breast size or anatomy; "
                    f"generate fresh pose, camera framing, and exact scene wardrobe or nudity as written below): {'; '.join(ref_parts)}.{mixed_gender_guard} "
                )
        if has_loc_ref and loc_tag.lower() not in raw_prompt.lower():
            prefix += f"Environment and lighting atmosphere from {loc_tag}. "
        combined = f"{prefix}{reality_directive}{nudity_directive}{extra_chars_note}{framing_prefix}{style_dir}. {raw_prompt} {candid_tail}"
    else:
        anchors = [
            _extract_char_role_and_traits(char_map[cid])[1]
            for cid in (shot.get("character_ids") or [])
            if cid in char_map and char_map[cid].get("visual_anchor_en")
        ]
        anchor_prefix = ("Characters: " + "; ".join(anchors) + ". ") if anchors else ""
        combined = f"{reality_directive}{nudity_directive}{framing_prefix}{style_dir}. {anchor_prefix}{raw_prompt} {candid_tail}"

    if lighting and lighting.lower() not in combined.lower():
        combined += f" Lighting: {lighting}."
    return combined.strip()


def stage_gen_panels(project_dir: Path, args: argparse.Namespace) -> None:
    proj = load_or_init_project(project_dir, args)
    bible = read_json(project_dir / "bible" / "novel_bible.json")
    sb_path = project_dir / "storyboard" / "storyboard.json"
    sb = read_json(sb_path)
    if not bible or not sb or not sb.get("shots"):
        raise FileNotFoundError("novel_bible.json and storyboard.json are required. Run analyze and storyboard first.")

    comfy_url = getattr(args, "comfy_url", None) or os.environ.get("COMFY_URL")
    sidecar_url = getattr(args, "sidecar_url", None) or os.environ.get("SIDECAR_URL")
    flux_url = getattr(args, "flux_url", None) or os.environ.get("FLUX_URL") or DEFAULT_LOCAL_FLUX_URL
    flux_password = getattr(args, "flux_password", None) or os.environ.get("FLUX_PASSWORD")

    visual_style = proj.get("visual_style", "realistic")
    manga_sub = proj.get("manga_sub_style", "webtoon_color")
    intensity = proj.get("intensity", "sfw")
    aspect = proj.get("aspect_ratio", "16:9")
    req_engine = getattr(args, "image_engine", None) or proj.get("image_engine", "auto")

    target_shot_id = getattr(args, "shot_id", None)
    target_chapter = getattr(args, "chapter", None)
    max_panels = getattr(args, "max_panels", None)
    use_loc_ref = bool(getattr(args, "use_location_ref", False))
    force = bool(getattr(args, "force", False))
    auto_disconnect = bool(getattr(args, "auto_disconnect", False))

    engine, caps = resolve_image_engine(req_engine, visual_style, comfy_url, flux_url)
    w, h = (FLUX_ASPECT_PRESETS if engine == "local_flux" else PANEL_ASPECT_PRESETS).get(aspect, (1536, 864))
    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)

    unet_name = select_minimax_unet(caps["unets"])
    clip_name = select_qwen_clip(caps["clips"])
    has_turbo = "chatrlabs-omni-turbo-8step-fp32.safetensors" in caps["loras"] or not caps["loras"]
    has_mystic = "MysticXXX_MMH3-V4.safetensors" in caps["loras"]

    char_map = {c["id"]: c for c in (bible.get("characters") or []) if c.get("id")}
    loc_map = {l["id"]: l for l in (bible.get("locations") or []) if l.get("id")}

    flux_session = _open_local_flux_session(flux_url, flux_password) if engine == "local_flux" else None
    uploaded_cache: Dict[str, str] = {}

    print(f"[Phase 2B: GenPanels] Engine={engine}, Aspect={aspect} ({w}x{h}), LocationRef={use_loc_ref}")

    rendered_count = 0
    rendered_colab = 0
    shots: List[Dict[str, Any]] = sb.get("shots") or []

    for shot in shots:
        sid = int(shot["shot_id"])
        if target_shot_id is not None and sid != int(target_shot_id):
            continue
        if target_chapter is not None and int(shot.get("chapter_index", 0)) != int(target_chapter):
            continue
        if max_panels is not None and rendered_count >= int(max_panels):
            print(f"[Phase 2B] Reached --max-panels={max_panels}. Stopping batch.")
            break

        out_rel = shot.get("panel_image_rel") or f"storyboard/panels/shot_{sid:03d}.png"
        shot["panel_image_rel"] = out_rel
        out_path = project_dir / out_rel

        if not force and shot.get("panel_status") == "completed" and out_path.is_file() and out_path.stat().st_size > 5000:
            print(f"  [Skip] Shot #{sid:03d} panel already exists")
            continue

        # Collect up to 3 character refs (auto-selecting per-wardrobe ref when available!) + optional 1 location ref (max 4 total)
        attached_char_refs: List[Tuple[str, str]] = []
        char_ref_modes: Dict[str, Tuple[str, Optional[Dict[str, Any]]]] = {}
        ref_names_for_graph: List[str] = []

        if engine != "local_flux":
            for cid in (shot.get("character_ids") or [])[:3]:
                c_obj = char_map.get(cid)
                if not c_obj:
                    continue
                ref_file, ref_mode, matched_w = resolve_character_ref_for_shot(project_dir, c_obj, shot, intensity)
                if ref_file and ref_file.is_file():
                    cache_key = f"char_file:{ref_file.name}"
                    if cache_key not in uploaded_cache:
                        uploaded_cache[cache_key] = upload_image_to_comfy(comfy_url, ref_file)
                    up_name = uploaded_cache[cache_key]
                    attached_char_refs.append((cid, up_name))
                    char_ref_modes[cid] = (ref_mode, matched_w)
                    ref_names_for_graph.append(up_name)

            has_loc_ref = False
            if use_loc_ref and len(ref_names_for_graph) < 4:
                lid = shot.get("location_id") or ""
                l_obj = loc_map.get(lid)
                if l_obj:
                    l_rel = l_obj.get("ref_image_rel") or f"bible/locations/{lid}.png"
                    l_file = project_dir / l_rel
                    if l_file.is_file():
                        cache_key = f"loc:{lid}"
                        if cache_key not in uploaded_cache:
                            uploaded_cache[cache_key] = upload_image_to_comfy(comfy_url, l_file)
                        ref_names_for_graph.append(uploaded_cache[cache_key])
                        has_loc_ref = True
        else:
            has_loc_ref = False

        if len((shot.get("keyframe_prompt_en") or "").strip()) < 35:
            print(f"  [Warn] Shot #{sid:03d} had empty/short keyframe_prompt_en -> synthesizing fallback scene prompt")

        scene_reality = resolve_scene_reality(shot)
        prompt = build_panel_prompt_with_refs(
            engine=engine,
            shot=shot,
            char_map=char_map,
            style_dir=style_dir,
            attached_char_refs=attached_char_refs,
            has_loc_ref=has_loc_ref,
            intensity=intensity,
            loc_map=loc_map,
            char_ref_modes=char_ref_modes,
            visual_style=visual_style,
        )
        neg = (
            shot.get("negative_prompt_en")
            or "blurry, deformed anatomy, bad proportions, disproportionate body scale, fused limbs, extra limbs, extra fingers, watermark, text"
        )
        if len(shot.get("character_ids") or []) >= 2 or len(attached_char_refs) >= 2:
            extra_neg_terms = [
                t
                for t in (
                    "bad proportions",
                    "disproportionate body scale",
                    "mismatched character heights",
                    "giant head",
                    "fused limbs",
                    "extra limbs",
                )
                if t not in neg.lower()
            ]
            if extra_neg_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(extra_neg_terms)}"
        if scene_reality in ("imagination", "dream"):
            # Don't suppress dreamy peripheral soft-focus blur & haze with bare "blurry"
            neg = re.sub(r"\bblurry\b,?\s*", "", neg, flags=re.IGNORECASE).strip(", ")
            if not neg:
                neg = "deformed anatomy, extra fingers, watermark, text"
        seed = int(time.time() * 1000 + sid * 97) % 2147483647

        def _fmt_ref_log(idx_i: int, cid_k: str) -> str:
            cname = char_map.get(cid_k, {}).get("name", cid_k)
            rmode, mw = char_ref_modes.get(cid_k, ("face_only", None))
            if rmode == "wardrobe" and mw:
                return f"<image{idx_i}>={cname} [👗 {mw.get('label_th') or mw.get('id')}]"
            return f"<image{idx_i}>={cname} [face-only]"

        ref_map_log = ", ".join(
            _fmt_ref_log(i, cid)
            for i, (cid, _) in enumerate(attached_char_refs, start=1)
        )
        if has_loc_ref:
            ref_map_log = (ref_map_log + ", " if ref_map_log else "") + f"<image{len(attached_char_refs) + 1}>=Location"
        reality_tag = f" | 💭 {scene_reality}" if scene_reality != "real" else ""
        print(
            f"  [Render] Shot #{sid:03d} ({shot.get('title', '')}){reality_tag} | refs={len(ref_names_for_graph)}"
            + (f" [{ref_map_log}]" if ref_map_log else "")
            + "..."
        )
        if engine == "local_flux":
            generate_image_with_local_flux(
                flux_url=flux_url,
                full_prompt=prompt,
                negative_prompt=neg,
                width=w,
                height=h,
                out_path=out_path,
                flux_password=flux_password,
                session=flux_session,
                label=f"shot #{sid:03d}",
            )
        elif engine == "qwen21":
            wf = build_qwen21_image_workflow(
                prompt=prompt,
                negative_prompt=neg,
                width=w,
                height=h,
                clip_name=clip_name,
                seed=seed,
                prefix=f"Novel_Panel_{sid:03d}",
                ref_images=ref_names_for_graph,
                use_turbo_lora=has_turbo,
            )
            comfy_submit_and_download(comfy_url, sidecar_url, wf, out_path, timeout_sec=360)
            rendered_colab += 1
        else:
            w_vals = " ".join(str(v or "") for v in (shot.get("wardrobe_map") or {}).values())
            beat_and_prompt = f"{shot.get('thai_story_beat') or ''} {shot.get('keyframe_prompt_en') or ''}"
            is_shot_explicit = bool(
                re.search(r"\b(?:nude|naked|undressed|unclothed|topless)\b", w_vals, re.IGNORECASE)
                or EXPLICIT_BEAT_RE.search(beat_and_prompt)
                or NUDE_PROMPT_RE.search(beat_and_prompt)
            )
            wf = build_minimax_image_workflow(
                prompt=prompt,
                width=w,
                height=h,
                unet_name=unet_name,
                seed=seed,
                prefix=f"Novel_Panel_{sid:03d}",
                ref_images=ref_names_for_graph,
                use_nsfw_lora=(intensity == "explicit" and has_mystic and is_shot_explicit),
            )
            comfy_submit_and_download(comfy_url, sidecar_url, wf, out_path, timeout_sec=360)
            rendered_colab += 1

        shot["panel_status"] = "completed"
        shot["panel_engine_used"] = engine
        rendered_count += 1
        sb["updated_at"] = utc_now_iso()
        write_json(sb_path, sb)

    if engine == "local_flux":
        try:
            requests.post(f"{flux_url.rstrip('/')}/api/comfyui/free-memory", timeout=10)
        except Exception:
            pass

    if auto_disconnect and sidecar_url and rendered_colab > 0:
        print("[Auto-Disconnect] Sending POST /auto-disconnect to Colab Sidecar...")
        try:
            requests.post(f"{sidecar_url.rstrip('/')}/auto-disconnect", timeout=15)
        except Exception as exc:
            print(f"[Warn] Auto-disconnect request failed: {exc}")

    print(f"[Phase 2B: GenPanels] Done! Rendered {rendered_count} panel(s).")


# ---------------------------------------------------------------------------
# Self-Test Suite
# ---------------------------------------------------------------------------
def run_self_test() -> None:
    print("=== Running Novel Director Self-Test ===")
    try:
        import pymupdf as fitz  # type: ignore
    except ImportError:
        import fitz  # type: ignore

    with tempfile.TemporaryDirectory(prefix="novel_selftest_") as tmp_str:
        tmp_dir = Path(tmp_str)
        proj_dir = tmp_dir / "proj_md"
        md_file = tmp_dir / "sample_novel.md"
        md_file.write_text(
            "# บทที่ 1: คืนฝนพรำ\n\n"
            "ภาคินยืนมองสายฝนที่ตกลงมาหน้าตึกสูงในกรุงเทพฯ เขาสวมสูทสีดำเรียบหรู\n\n"
            "รินเดินถือร่มสีแดงเข้ามาหาด้วยสีหน้ากังวล\n\n"
            "# บทที่ 2: คำสารภาพ\n\n"
            "ทั้งคู่ยืนคุยกันใต้แสงไฟสีส้มริมแม่น้ำเจ้าพระยา เสียงเรือแล่นผ่านเบาๆ\n",
            encoding="utf-8",
        )

        ns = argparse.Namespace(
            source=str(md_file),
            title="Test Thai Novel",
            visual_style="realistic",
            manga_sub_style="webtoon_color",
            intensity="sensual",
            aspect_ratio="16:9",
            image_engine="auto",
            chunk_chars=900,
            overlap_chars=80,
        )
        parsed_md = stage_parse(proj_dir, ns)
        assert parsed_md["total_chapters"] == 2, f"Expected 2 MD chapters, got {parsed_md['total_chapters']}"
        assert parsed_md["total_chunks"] >= 2
        print("[PASS] Markdown parse & Thai chapter splitting")

        # Test PDF creation + Thai extraction via PyMuPDF
        pdf_file = tmp_dir / "sample_novel.pdf"
        doc = fitz.open()
        p1 = doc.new_page()
        p1.insert_text((72, 72), "Chapter 1: Rainy Night\n\nPakin waited under the neon lights.")
        p2 = doc.new_page()
        p2.insert_text((72, 72), "Chapter 2: Rooftop\n\nRin arrived in a red silk dress.")
        doc.save(str(pdf_file))
        doc.close()

        proj_pdf = tmp_dir / "proj_pdf"
        ns_pdf = argparse.Namespace(
            source=str(pdf_file),
            title="Test PDF Novel",
            visual_style="manga",
            manga_sub_style="webtoon_color",
            intensity="sfw",
            aspect_ratio="9:16",
            image_engine="qwen21",
            chunk_chars=900,
            overlap_chars=80,
        )
        parsed_pdf = stage_parse(proj_pdf, ns_pdf)
        assert parsed_pdf["total_chapters"] == 2, f"Expected 2 PDF chapters, got {parsed_pdf['total_chapters']}"
        print("[PASS] PDF parse via PyMuPDF & chapter splitting")

        # Test JSON repair
        noisy = '<think>reasoning...</think>\n```json\n{"title": "OK", "items": [1, 2,],}\n```'
        repaired = extract_json_payload(noisy)
        assert repaired == {"title": "OK", "items": [1, 2]}, f"JSON repair failed: {repaired}"
        print("[PASS] JSON extraction & <think>/trailing-comma repair")

        # Test MiniMax-H3 multi-ref (3 refs) graph wiring
        mm_wf = build_minimax_image_workflow(
            prompt="Keep exact face of A from <Picture 1> and B from <Picture 2> at <Picture 3>.",
            width=1536,
            height=864,
            unet_name="minimax_h3_image_pruned_bf16.safetensors",
            seed=12345,
            prefix="Test_MM",
            ref_images=["char_a.png", "char_b.png", "loc_1.png"],
            use_nsfw_lora=True,
        )
        assert mm_wf["13"]["inputs"]["images.image_1"] == ["21", 0]
        assert mm_wf["13"]["inputs"]["images.image_2"] == ["22", 0]
        assert mm_wf["13"]["inputs"]["images.image_3"] == ["23", 0]
        assert mm_wf["14"]["inputs"]["model"] == ["12_lora", 0]
        assert mm_wf["12_lora"]["inputs"]["strength_model"] == 0.60
        print("[PASS] MiniMax-H3 multi-ref (3 refs + balanced 0.60 LoRA) graph wiring")

        # Test Qwen-Image 2.1 multi-ref (3 refs + JoinImageWithAlpha + VAE) graph wiring
        qw_wf = build_qwen21_image_workflow(
            prompt="Using <image1> as A and <image2> as B at <image3>.",
            negative_prompt="",
            width=864,
            height=1536,
            clip_name="qwen3vl_8b_abliterated_int8_convrot.safetensors",
            seed=67890,
            prefix="Test_QW",
            ref_images=["char_a.png", "char_b.png", "loc_1.png"],
            use_turbo_lora=True,
        )
        assert qw_wf["5"]["inputs"]["resolution"] == 768
        assert qw_wf["5"]["inputs"]["vae"] == ["4", 0]
        assert qw_wf["5"]["inputs"]["images.image_1"] == ["32", 0]
        assert qw_wf["5"]["inputs"]["images.image_2"] == ["34", 0]
        assert qw_wf["5"]["inputs"]["images.image_3"] == ["36", 0]
        assert qw_wf["32"]["class_type"] == "JoinImageWithAlpha"
        print("[PASS] Qwen-Image 2.1 multi-ref (3 refs + JoinImageWithAlpha + VAE) graph wiring")

        # Test Phase 3-ready shot schema
        shot_obj = build_empty_shot(
            shot_id=1,
            chapter_index=1,
            chapter_title="บทที่ 1",
            raw={
                "title": "Rain Arrival",
                "thai_story_beat": "ภาคินยืนรอท่ามกลางสายฝน",
                "character_ids": ["char_pakin", "char_unknown"],
                "location_id": "loc_rooftop",
                "continuity_mode": "new_cut",
                "estimated_duration_sec": 5,
                "lighting_lock_en": "amber neon night rain",
                "keyframe_prompt_en": "cinematic medium shot in rain",
                "motion_prompt_en": "slow push-in as rain falls",
                "audio_prompt_en": "steady rain and city hum",
                "dialogue_or_narration_th": "ทำไมยังไม่มาอีกนะ",
            },
            valid_char_ids={"char_pakin"},
            valid_loc_ids={"loc_rooftop"},
        )
        for req_key in (
            "shot_code",
            "continuity_mode",
            "estimated_duration_sec",
            "lighting_lock_en",
            "keyframe_prompt_en",
            "motion_prompt_en",
            "audio_prompt_en",
            "dialogue_or_narration_th",
            "panel_status",
            "video_status",
        ):
            assert req_key in shot_obj, f"Missing key {req_key}"
        assert shot_obj["character_ids"] == ["char_pakin"]
        print("[PASS] Phase 3-ready storyboard shot schema")

        # Test Qwen-Image 2.1 inline character ref binding, nudity safeguard, and empty-prompt fallback
        test_char_map = {
            "char_din": {
                "id": "char_din",
                "name": "ดิน",
                "visual_anchor_en": "Thai male, early 20s, lean angular face, short messy black hair, slim athletic build",
            },
            "char_neuy": {
                "id": "char_neuy",
                "name": "เนย",
                "visual_anchor_en": "Thai female, early 20s, heart-shaped face, long wavy dark brown hair, beauty mark near left lip",
            },
        }
        test_loc_map = {
            "loc_bed": {"id": "loc_bed", "visual_prompt_en": "Luxury bedroom with rumpled white sheets"}
        }
        # (a) Existing storyboard without [char_id] + explicit sex beat with accidental clothes
        p_explicit = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Intimate Scene",
                "thai_story_beat": "ดินจับสะโพกเนยและกระแทกอย่างหนักหน่วง เนยครวญครางเสียวซ่าน",
                "character_ids": ["char_din", "char_neuy"],
                "wardrobe_map": {"char_din": "outfit_default", "char_neuy": "outfit_default"},
                "location_id": "loc_bed",
                "shot_type": "Medium Shot",
                "camera_angle": "Low-angle",
                "keyframe_prompt_en": (
                    "Low-angle shot of a Thai male with lean angular face and short messy black hair, "
                    "wearing an unbuttoned white linen short-sleeve shirt, gripping a Thai female with heart-shaped face "
                    "and long wavy dark brown hair wearing a crimson red swimsuit on a bed."
                ),
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="explicit",
            loc_map=test_loc_map,
        )
        assert "<image1>" in p_explicit and "<image2>" in p_explicit
        assert "ดิน" not in p_explicit and "เนย" not in p_explicit, "Thai names should not leak into Qwen21 ref header"
        assert "the man from <image1>" in p_explicit and "the woman from <image2>" in p_explicit
        assert "completely naked" in p_explicit.lower()
        assert "crimson red swimsuit" not in p_explicit.lower()
        assert "accurate relative height and scale between all characters" in p_explicit
        # (b) Empty keyframe_prompt_en fallback
        p_empty = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Missing Prompt Shot",
                "thai_story_beat": "ทั้งสองคนร่วมเพศกันกลางหาด",
                "character_ids": ["char_din", "char_neuy"],
                "location_id": "loc_bed",
                "keyframe_prompt_en": "",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="explicit",
            loc_map=test_loc_map,
        )
        assert "the man from <image1>" in p_empty and "the woman from <image2>" in p_empty
        assert "completely naked" in p_empty.lower()
        print("[PASS] Qwen-Image 2.1 inline ref binding, nudity safeguard & empty-prompt fallback")

        # Test Per-Wardrobe Reference Resolution & Prompt Outfit Locking
        tmp_path = Path(tmp_str)
        w_refs_dir = tmp_path / "bible" / "refs"
        w_refs_dir.mkdir(parents=True, exist_ok=True)
        (w_refs_dir / "char_din.png").write_bytes(b"\x89PNG" + b"\x00" * 6000)
        (w_refs_dir / "char_din__outfit_night.png").write_bytes(b"\x89PNG" + b"\x00" * 6000)
        char_din_with_w = {
            **test_char_map["char_din"],
            "ref_image_rel": "bible/refs/char_din.png",
            "wardrobe_variants": [
                {"id": "outfit_day", "label_th": "ชุดกลางวัน", "outfit_en": "white linen shirt and beige shorts", "ref_image_rel": "bible/refs/char_din__outfit_day.png"},
                {"id": "outfit_night", "label_th": "ชุดกลางคืน", "outfit_en": "black silk button-up shirt and dark tailored trousers", "ref_image_rel": "bible/refs/char_din__outfit_night.png"},
            ],
        }
        # Matching wardrobe ref exists -> locks BOTH face and outfit
        r_path, r_mode, r_w = resolve_character_ref_for_shot(
            tmp_path,
            char_din_with_w,
            {"character_ids": ["char_din"], "wardrobe_map": {"char_din": "outfit_night"}, "thai_story_beat": "ดินเดินเข้าบาร์ตอนกลางคืน"},
            intensity="sfw",
        )
        assert r_mode == "wardrobe" and r_path is not None and r_path.name == "char_din__outfit_night.png"
        assert r_w is not None and r_w["id"] == "outfit_night"
        p_locked = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Night Bar",
                "thai_story_beat": "ดินเดินเข้าบาร์ตอนกลางคืน",
                "character_ids": ["char_din"],
                "wardrobe_map": {"char_din": "outfit_night"},
                "keyframe_prompt_en": "Medium shot of [char_din] walking into a dim jazz bar.",
            },
            char_map={"char_din": char_din_with_w},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din__outfit_night.png")],
            has_loc_ref=False,
            intensity="sfw",
            char_ref_modes={"char_din": (r_mode, r_w)},
        )
        assert "LOCK face, hair, natural body proportions & bust size, AND exact clothing from <image1>" in p_locked
        assert "black silk button-up shirt" in p_locked
        # Exaggerated bust/voluptuous amplification guard when reference image is attached
        char_rada = {
            "id": "char_rada",
            "name": "รดา",
            "visual_anchor_en": "Thai woman, late 30s, heart-shaped face, long dark brown hair, voluptuous hourglass figure with large breasts",
            "wardrobe_variants": [
                {
                    "id": "outfit_evening",
                    "label_th": "ชุดราตรี",
                    "outfit_en": "Burgundy satin mini dress hugging large bust and hips, gold drop earrings",
                }
            ],
        }
        p_tamed = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Evening Party",
                "thai_story_beat": "รดายืนคุยริมสระน้ำ",
                "character_ids": ["char_rada"],
                "wardrobe_map": {"char_rada": "outfit_evening"},
                "keyframe_prompt_en": (
                    "Medium shot of [char_rada] (voluptuous hourglass figure with large breasts) wearing a burgundy satin dress "
                    "with large breasts prominent under satin fabric, standing beside the pool."
                ),
            },
            char_map={"char_rada": char_rada},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_rada", "char_rada__outfit_evening.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_modes={"char_rada": ("wardrobe", char_rada["wardrobe_variants"][0])},
        )
        assert "voluptuous" not in p_tamed.lower()
        assert "large breasts" not in p_tamed.lower()
        assert "large bust" not in p_tamed.lower()
        assert "do not exaggerate or inflate breast size" in p_tamed.lower()
        # Mixed-gender clothing isolation guard + unattached 4th-char placeholder cleanup
        p_mixed = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Beach Group",
                "thai_story_beat": "ดินและเนยยืนริมชายหาด",
                "character_ids": ["char_din", "char_neuy", "char_rada"],
                "keyframe_prompt_en": "[char_din] wears black swim trunks while [char_neuy] wears a red bikini and [char_rada] walks nearby.",
            },
            char_map={**test_char_map, "char_rada": char_rada},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "[char_rada]" not in p_mixed
        assert "never bleed or swap female garments like bikinis" in p_mixed.lower()
        # Nude shot -> falls back to clean master face portrait so clothes never bleed
        r_path_nude, r_mode_nude, _ = resolve_character_ref_for_shot(
            tmp_path,
            char_din_with_w,
            {"character_ids": ["char_din"], "wardrobe_map": {"char_din": "nude"}, "thai_story_beat": "ดินเปลือยกายบนเตียง"},
            intensity="explicit",
        )
        assert r_mode_nude == "face_only" and r_path_nude is not None and r_path_nude.name == "char_din.png"
        # Missing wardrobe ref file -> gracefully falls back to master face portrait
        r_path_fb, r_mode_fb, _ = resolve_character_ref_for_shot(
            tmp_path,
            char_din_with_w,
            {"character_ids": ["char_din"], "wardrobe_map": {"char_din": "outfit_day"}, "thai_story_beat": "ดินเดินริมหาด"},
            intensity="sfw",
        )
        assert r_mode_fb == "face_only" and r_path_fb is not None and r_path_fb.name == "char_din.png"
        print("[PASS] Per-wardrobe ref resolution, outfit lock prompt, nude & legacy fallback")

        # Test Scene Reality (imagination / flashback / dream / real) visual cues
        assert resolve_scene_reality({"thai_story_beat": "ดินหลับตาจินตนาการภาพในหัวว่ากำลังเดินจับมือ"}) == "imagination"
        assert resolve_scene_reality({"scene_reality": "real", "thai_story_beat": "ดินจินตนาการในหัว"}) == "real"
        assert resolve_scene_reality({"thai_story_beat": "เนยหวนนึกถึงอดีตเมื่อหลายปีก่อน"}) == "flashback"
        p_imag = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Daydream",
                "thai_story_beat": "ดินจินตนาการภาพในหัว",
                "scene_reality": "imagination",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Soft medium shot of [char_din] smiling in a sunlit garden.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "IMAGINATION / MENTAL FANTASY SEQUENCE" in p_imag
        assert "soft-focus" in p_imag.lower() and "hazy" in p_imag.lower()
        assert "accurate relative height and scale between all characters" not in p_imag
        print("[PASS] Scene reality (imagination/flashback/dream) dreamy hazy visual cues")

        # Test Director Persona loading & resolution
        personas = load_director_personas()
        assert any(p["id"] == "strict_faithful" for p in personas)
        p_obj, p_temp = resolve_director_persona({"director_persona_id": "strict_faithful"}, argparse.Namespace())
        assert p_obj["id"] == "strict_faithful"
        assert 0.05 <= p_temp <= 1.0
        print(f"[PASS] Director Persona resolution ({p_obj['id']}, temp={p_temp:.2f})")

    print("=== ALL NOVEL DIRECTOR SELF-TESTS PASSED ===")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="AI Novel Storyboard Studio Pipeline")
    parser.add_argument(
        "--stage",
        choices=["parse", "analyze", "storyboard", "gen-refs", "vision-sync", "gen-panels"],
        help="Pipeline stage to execute",
    )
    parser.add_argument("--project", help="Project slug under outputs/novel_projects/")
    parser.add_argument("--source", help="Path to source .pdf / .md / .txt file (Phase 0)")
    parser.add_argument("--title", help="Project title")
    parser.add_argument("--visual-style", choices=["realistic", "manga"])
    parser.add_argument(
        "--manga-sub-style",
        choices=["webtoon_color", "seinen_bw", "anime_25d", "dark_fantasy_comic"],
    )
    parser.add_argument("--intensity", choices=["sfw", "sensual", "explicit"])
    parser.add_argument("--aspect-ratio", choices=["16:9", "9:16", "1:1"])
    parser.add_argument("--image-engine", choices=["auto", "minimax_h3", "qwen21", "local_flux"])

    parser.add_argument("--chunk-chars", type=int, default=2400)
    parser.add_argument("--overlap-chars", type=int, default=180)
    parser.add_argument("--chapter", type=int, help="Target chapter index")
    parser.add_argument("--shots-per-chapter", type=int, default=6)
    parser.add_argument("--shot-id", type=int, help="Render specific shot ID only")
    parser.add_argument("--char-id", help="Target specific character ID")
    parser.add_argument("--wardrobe-id", help="Target specific wardrobe variant ID (or __master__ for master face portrait only)")
    parser.add_argument("--location-id", help="Target specific location ID")
    parser.add_argument("--include-locations", action="store_true")
    parser.add_argument("--use-location-ref", action="store_true")
    parser.add_argument("--max-panels", type=int, help="Max panels to render in this batch")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--auto-disconnect", action="store_true")

    parser.add_argument("--llm-url", help="OpenAI-compatible LLM base URL (Qwen4 / OpenRouter)")
    parser.add_argument("--llm-model", help="LLM model name/id")
    parser.add_argument("--llm-api-key", help="Optional LLM API key")
    parser.add_argument("--director-persona-id", help="Saved Qwen4 Director Persona ID (from _qwen_personas.json)")
    parser.add_argument("--director-persona-prompt", help="Optional inline override for Qwen4 Director Persona prompt")
    parser.add_argument("--llm-temperature", type=float, help="Optional LLM temperature override (0.05-1.0)")
    parser.add_argument("--comfy-url", help="ComfyUI server URL")
    parser.add_argument("--sidecar-url", help="Colab Sidecar URL")
    parser.add_argument("--flux-url", help="Local FLUX Hub URL (default http://127.0.0.1:8210)")
    parser.add_argument("--flux-password", help="Optional Local FLUX Hub password")

    parser.add_argument("--self-test", action="store_true", help="Run offline verification suite")
    return parser.parse_args()


def main() -> int:
    load_dotenv_files()
    args = parse_args()

    if args.self_test:
        run_self_test()
        return 0

    if not args.stage:
        print("Error: --stage or --self-test is required.", file=sys.stderr)
        return 2

    slug = sanitize_slug(args.project or (Path(args.source).stem if args.source else ""), fallback_prefix="novel")
    project_dir = NOVEL_PROJECTS_ROOT / slug

    if args.stage == "parse":
        stage_parse(project_dir, args)
    elif args.stage == "analyze":
        stage_analyze(project_dir, args)
    elif args.stage == "storyboard":
        stage_storyboard(project_dir, args)
    elif args.stage == "gen-refs":
        stage_gen_refs(project_dir, args)
    elif args.stage == "vision-sync":
        stage_vision_sync(project_dir, args)
    elif args.stage == "gen-panels":
        stage_gen_panels(project_dir, args)
    else:
        print(f"Unknown stage: {args.stage}", file=sys.stderr)
        return 2

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
