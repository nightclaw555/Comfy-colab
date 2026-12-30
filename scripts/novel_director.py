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
  - Stage 2B: Multi-Reference (up to 6 character refs + 1 location ref; extra/unreferenced characters described via text) Storyboard Image generation per shot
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
NOVEL_CINEMA_STYLES_PATH = NOVEL_PROJECTS_ROOT / "_cinema_styles.json"
NOVEL_BEDROOM_COUPLE_POSES_PATH = NOVEL_PROJECTS_ROOT / "_bedroom_couple_poses.json"
NOVEL_THREESOME_1W2M_POSES_PATH = NOVEL_PROJECTS_ROOT / "_threesome_1w2m_poses.json"
DEFAULT_LOCAL_FLUX_URL = "http://127.0.0.1:8210"
DEFAULT_LOCAL_COMFY_URL = "http://127.0.0.1:8188"
DEFAULT_LOCAL_MODEL = "qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors"
DEFAULT_LOCAL_FLUX_OUTPUTS = Path(r"C:\Users\Administrator\comfyui-flux2-dashboard\outputs")
DEFAULT_LLM_URL = "https://sidecar.ayaigaldie.site/llm"
DEFAULT_LLM_MODEL = "qwen4-35b-a3b-uncensored"
DEFAULT_DIRECTOR_PERSONA_ID = "strict_faithful"
DEFAULT_CINEMA_STYLE_ID = "classic_balanced"
VALID_FRAMING_FOCUSES = ("full_scene", "face_ecu", "body_detail", "object_atmosphere")

MAX_SHOT_CHARACTERS = 8
MAX_CHARACTER_REFS = 6
MAX_TOTAL_REFS = 7  # Up to 6 character refs + optional 1 location ref

# Ref-First dynamic wardrobe mode: keep storyboard prompts focused on action/blocking/camera/wear-state
# instead of copying full outfits & hair into every shot; bind live garment labels from Bible at render time.
# Set env NOVEL_REF_FIRST_PROMPTS=0 (or flip default to False) to revert to verbose per-shot descriptions.
REF_FIRST_DYNAMIC_WARDROBE = os.environ.get("NOVEL_REF_FIRST_PROMPTS", "1").strip().lower() not in ("0", "false", "no", "off")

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

DEFAULT_CINEMA_STYLES: List[Dict[str, Any]] = [
    {
        "id": "classic_balanced",
        "name": "🎥 กำกับภาพยนตร์ตามอารมณ์เรื่อง",
        "director_ref": "Emotion-Driven Cinema Direction",
        "description_th": (
            "เลือกขนาดภาพและมุมกล้องตามอารมณ์และอำนาจของตัวละครในนิยายจริง ไม่สุ่มมุม — "
            "มุมกว้างเมื่อเปิดฉาก/โดดเดี่ยว, มุมกลาง-ข้ามไหล่เมื่อสนทนา, ซูมใกล้/ECU เฉพาะจุดพีคทางอารมณ์, "
            "มุมกด (เพดาน) เมื่ออ่อนแอ/ถูกกดดัน, มุมเสย (งัดขึ้น) เมื่อมีอำนาจ/น่าเกรงขาม"
        ),
        "default_artistic_ratio": 0.0,
        "preferred_inserts": [],
        "shot_grammar_prompt": (
            "Directing Style: Emotion-Driven Cinema Direction (Every camera distance and angle MUST be motivated by the novel's emotional beat and character power dynamics — NEVER randomize angles).\n"
            "- WIDE / EXTREME WIDE (มุมกว้าง / เปิดฉาก): Use ONLY when establishing a new location, revealing architectural/landscape grandeur, framing 4+ characters together, or visually emphasizing loneliness, emotional distance, or a small vulnerable figure dwarfed by their surroundings.\n"
            "- MEDIUM / TWO-SHOT / OVER-THE-SHOULDER (มุมกลาง / ข้ามไหล่): Use for natural physical actions, grounded movement, and back-and-forth dialogue where spatial relationship and eye-line between characters carry the scene. CRITICAL OTS RULE: Over-the-Shoulder is a 2-person camera viewpoint looking past ONE EXISTING character's blurred back-of-head/shoulder (strictly seen from behind — ZERO face, eyes, tears, or expression for that foreground person) toward the OTHER character's sharp visible face; NEVER add an extra unnamed 3rd foreground shoulder, and if BOTH characters' facial expressions must be seen at once, use a Medium Close-up / Close-up Two-Shot instead of Over-the-Shoulder.\n"
            "- FRAME-WITHIN-FRAME / CONCEALED PEEKING (แอบมอง / แอบซ่อนหลังเสา-ประตู-ม่าน): Use whenever a character hides, peeks, eavesdrops, or observes secretly behind a pillar, wall corner, doorway, ajar door, curtain, blinds, or foliage. Peeking shots do NOT need to show the observer's face — showing only a subtle partial cue (back of head/hair, faint edge of one ear, blurred shoulder, or dark edge silhouette) immediately signals secret observation and unlocks rear-view head reference (`__head_back.png`). Order Z-depth strictly CLOSEST-TO-LENS -> FARTHEST in positive visual language (describe the real obstacle color, material, and natural room shading; never describe a fake black bar): (1) full-height solid foreground obstacle -> (2) observer tucked right behind its edge from rear/back-3/4 view (back of head, ear edge, blurred shoulder; zero face/gaze words) -> (3) open spatial depth gap -> (4) target/pair smaller along the SAME forward line-of-sight in midground/background, unaware.\n"
            "- GOSSIP / WHISPERING / SOCIAL SCRUTINY (ชาวบ้านซุบซิบ / นินทา / สายตาเหยียดหยาม): Never line villagers up in a neat straight row or give unnamed extras sharp portrait faces or fake `[villager_1]` tags. Choose one cinematic pattern: (A) Foreground-blur gossip (blurred/silhouetted 2–3 person huddle leaning close with cupped hand, zero clear faces) framing the sharp focal character reacting in midground; (B) Over-the-Shoulder past the blurred back-of-head/shoulder of the focal character toward a soft-focus, backlit organic cluster of locals whispering together; or (C) Silhouette/Shadow cutaway of anonymous huddled figures under warm lantern/doorway backlight.\n"
            "- CLOSE-UP / EXTREME CLOSE-UP (ECU) / MACRO DETAIL (ซูมใกล้ / เจาะสีหน้า-มือ-ปาก — ใช้เฉพาะจุดพีค ไม่ใช้พร่ำเพรื่อ!): Use SPARINGLY (max ~10-15% of shots) ONLY for genuine facial emotions/reactions (shock, tears, fear, suppressed moan on face), symbolic emotional gestures (a clenched fist in anger, fingers gripping bedsheets), or anticipatory sensual tension (lips parting just before a kiss/touch). NEVER overuse Close-up/ECU for routine dialogue or body actions, and NEVER use Close-up/ECU/Macro Detail to zoom clinically into genitals or penetration (unartistic!) — frame lovemaking/intimate action artistically in Medium Shot or Medium Wide showing full body language, lighting, and atmosphere.\n"
            "- HIGH-ANGLE / TOP-DOWN OVERHEAD (มุมกด / มุมเพดานมองลง): Use ONLY when a character is vulnerable, powerless, trapped, overwhelmed, defeated, judged, lying exhausted/helpless on a bed or floor, or when an overhead view meaningfully reveals spatial isolation or geometry.\n"
            "- LOW-ANGLE / WORM'S-EYE (มุมเสย / งัดขึ้น): Use ONLY when a character asserts dominance, authority, intimidation, menace, heroic resolve, or emotional triumph — looking UP at them to make them feel imposing or towering.\n"
            "- EYE-LEVEL (ระดับสายตา): Default empathetic perspective when characters are on equal footing.\n"
            "- DUTCH ANGLE (กล้องเอียง): Use sparingly ONLY for sudden psychological disorientation, vertigo, panic, or betrayal.\n"
            "- EMOTIONAL ARC & PACING: Match shot progression to the scene's emotional curve (e.g., Wide to orient -> Medium/OTS as tension builds -> Close-up/ECU at the emotional peak -> Wide or High-Angle for quiet aftermath). Never insert gimmicky angles that contradict the mood."
        ),
        "is_builtin": True,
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

# Tuned 2K presets matching comfyui-flux2-dashboard Tela Engine (MiniMax-H3-Image, multiples of 32, ~3.7 MP)
TELA_MINIMAX_ASPECT_PRESETS: Dict[str, Tuple[int, int]] = {
    "16:9": (2560, 1440),
    "9:16": (1440, 2560),
    "1:1": (1920, 1920),
}
TELA_MINIMAX_HEAD_REF_SIZE: Tuple[int, int] = (1920, 1920)
TELA_MINIMAX_PORTRAIT_REF_SIZE: Tuple[int, int] = (1568, 2368)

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
    "qwen3vl_8b_nvfp4_heretic.safetensors",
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


def load_cinema_styles() -> List[Dict[str, Any]]:
    """Load the single Emotion-Driven Cinematography Style from disk, ignoring removed legacy presets."""
    raw = read_json(NOVEL_CINEMA_STYLES_PATH)
    saved_list: List[Dict[str, Any]] = []
    if isinstance(raw, dict) and isinstance(raw.get("styles"), list):
        saved_list = [s for s in raw["styles"] if isinstance(s, dict) and s.get("id")]
    elif isinstance(raw, list):
        saved_list = [s for s in raw if isinstance(s, dict) and s.get("id")]

    for s in saved_list:
        if str(s.get("id")) == DEFAULT_CINEMA_STYLE_ID:
            return [dict(s)]
    return [dict(DEFAULT_CINEMA_STYLES[0])]


def resolve_cinema_style(proj: Dict[str, Any], args: argparse.Namespace) -> Tuple[Dict[str, Any], float]:
    """Always resolve to the single Emotion-Driven Cinema Direction style with artistic quota disabled."""
    styles = load_cinema_styles()
    style = dict(styles[0] if styles else DEFAULT_CINEMA_STYLES[0])
    return style, 0.0


DEFAULT_BEDROOM_COUPLE_POSES: List[Dict[str, Any]] = [
    {
        "id": "bed_foreplay_kiss",
        "enabled": True,
        "name_th": "เล้าโลม/จูบบนเตียง",
        "when_to_use_th": "จูบ ไซ้คอ เล้าโลม กอดรัดบนเตียงก่อนเข้าจังหวะหลัก",
        "recommended_angle": "Elevated 3/4 High-Angle (30-45°) or Bed-Level Side Profile",
        "pose_blueprint_en": (
            "Bottom partner lies flat on back across the center ON TOP OF the firm mattress with head resting on pillows; "
            "top partner leans closely over bottom partner's torso braced on one forearm/elbow beside bottom partner's shoulder "
            "while the other hand cups their cheek, waist, or hip. Chests pressed tightly close with zero awkward air gap; "
            "faces angled toward each other in natural side/3/4 profile (never staring at camera)."
        ),
    },
    {
        "id": "bed_missionary",
        "enabled": True,
        "name_th": "นอนประสานตัว (Missionary — เห็นหน้าฝ่ายหญิงเท่านั้น)",
        "when_to_use_th": "นอนหงายบนเตียงแล้วอีกฝ่ายทาบทับอยู่ด้านบนแบบหันหน้าเข้าหากัน (เห็นหน้าฝ่ายหญิงชัด เห็นด้านหลังศีรษะ/แผ่นหลังฝ่ายชาย)",
        "recommended_angle": "Elevated Over-the-Shoulder / 3/4 High-Angle from behind and above the man's shoulder looking down at the woman's face",
        "pose_blueprint_en": (
            "PALM-TO-PALM 3D OCCLUSION (ONLY WOMAN'S FACE VISIBLE — NEVER SHOW BOTH FACES!): "
            "The woman (bottom partner) lies flat on her back centered ON TOP OF the firm mattress with head resting on pillows and knees bent/parted; "
            "HER face, eyes, and emotional expression are clearly visible in sharp focus looking upward (the ONLY visible face in the frame). "
            "The man (top partner) lies directly above her between her parted thighs, forearms/hands braced on the mattress beside her shoulders and pelvis pressed FLUSH against her groin with ZERO air gap — "
            "strictly seen from behind / rear 3/4 angle showing ONLY the back of his head, hair, neck, shoulders, and upper back facing down toward her "
            "(his face is COMPLETELY HIDDEN away from camera; FORBID all descriptions of the man's eyes, mouth, or facial expression!)."
        ),
    },
    {
        "id": "bed_cowgirl_straddle",
        "enabled": True,
        "name_th": "คร่อมบน (Cowgirl / Straddling)",
        "when_to_use_th": "ฝ่ายหนึ่งนอนหงายบนเตียง อีกฝ่ายนั่งคร่อมอยู่ด้านบน",
        "recommended_angle": "Bed-Level 3/4 Side Profile or Low Side Angle",
        "pose_blueprint_en": (
            "Bottom partner lies flat on back along the center ON TOP OF the firm mattress with head resting flat on pillows and hands gripping "
            "top partner's hips/waist; top partner sits upright or leans slightly forward straddling bottom partner's waist with knees planted firmly "
            "ON TOP OF the mattress on both sides and pelvis seated FLUSH down onto bottom partner's groin (zero hovering gap), "
            "hands braced on bottom partner's chest or shoulders."
        ),
    },
    {
        "id": "bed_rear_doggy",
        "enabled": True,
        "name_th": "ด้านหลังบนเตียง (Rear / Doggy)",
        "when_to_use_th": "คุกเข่าหรือโน้มตัวบนเตียงแล้วอีกฝ่ายเข้าจากด้านหลัง",
        "recommended_angle": "Bed-Level 90° Side Profile or Rear 3/4 Diagonal",
        "pose_blueprint_en": (
            "Front partner kneels on hands-and-knees or rests chest/forearms forward onto pillows across the center ON TOP OF the firm mattress "
            "with arched lower back; rear partner kneels directly behind ON TOP OF the mattress with waist, lower abdomen, and pelvis pressed FLUSH "
            "and tightly sealed against front partner's buttocks/rear groin (zero air gap), both hands gripping front partner's hips/waist along the same 3D centerline."
        ),
    },
    {
        "id": "bed_lap_or_spooning",
        "enabled": True,
        "name_th": "นั่งตักหันหน้าเข้าหากัน / นอนซ้อนหลัง (Seated Lap / Spooning)",
        "when_to_use_th": "นั่งพิงหัวเตียงนั่งตักหันหน้ากอดจูบ หรือนอนตะแคงซ้อนหลัง (spooning) บนเตียง",
        "recommended_angle": "Bed-Level Side Profile or Elevated 3/4 Side Angle",
        "pose_blueprint_en": (
            "(A) Seated Lap: Partner A sits upright ON TOP OF the mattress leaning back against the headboard/pillows with legs extended; "
            "Partner B sits straddling Partner A's lap facing chest-to-chest, thighs wrapping around Partner A's hips, pelvis seated FLUSH onto Partner A's groin, "
            "arms around neck/shoulders, heads in tight side profile. OR (B) Spooning: both lie on their sides facing the SAME direction centered ON TOP OF the mattress, "
            "rear partner's chest and pelvis pressed FLUSH against front partner's back and buttocks, arm wrapped securely around front partner's waist/chest."
        ),
    },
    {
        "id": "bed_oral_edge_kneeling",
        "enabled": True,
        "name_th": "ออรัลขอบเตียง (นั่งขอบเตียง-คุกเข่า)",
        "when_to_use_th": "ฝ่ายหนึ่งนั่งพิงหรือเอนตัวที่ขอบเตียง อีกฝ่ายคุกเข่าบนพื้น/ขอบเตียงด้านล่างใช้ปาก (อม/เลีย)",
        "recommended_angle": "Bed-Level 3/4 Side Profile or Elevated 3/4 High-Angle",
        "pose_blueprint_en": (
            "Receiving partner sits squarely ON TOP OF the firm mattress edge leaning slightly back on braced hands with thighs parted and feet resting on the floor; "
            "giving partner kneels directly between the parted knees on the bedroom floor/rug, torso leaning forward with head lowered close to receiving partner's groin, "
            "hands resting on receiving partner's thighs/hips (receiving partner's hand may rest gently on giving partner's hair/head). Natural side/3/4 profile gaze (never staring at camera)."
        ),
    },
    {
        "id": "bed_oral_lying_between_thighs",
        "enabled": True,
        "name_th": "ออรัลบนเตียง (นอนหงาย-ก้มระหว่างขา)",
        "when_to_use_th": "ฝ่ายหนึ่งนอนหงายบนเตียง อีกฝ่ายนอนคว่ำหรือคุกเข่าก้มตัวระหว่างขาใช้ปาก (เลีย/อม)",
        "recommended_angle": "Elevated 3/4 High-Angle (30-45°) or Bed-Level Side Profile",
        "pose_blueprint_en": (
            "Receiving partner lies flat on back centered ON TOP OF the firm mattress with head resting on pillows, back slightly arched, and knees bent/parted; "
            "giving partner lies prone or kneels low ON TOP OF the mattress between receiving partner's parted thighs, forearms braced on the mattress and hands gripping "
            "receiving partner's hips/thighs with head lowered flush between the thighs. Both bodies clearly supported ON TOP OF the mattress along the bed's length."
        ),
    },
    {
        "id": "bed_oral_69_bed",
        "enabled": True,
        "name_th": "ออรัลสลับหัวท้ายบนเตียง (69 / Mutual Oral)",
        "when_to_use_th": "นอนสลับหัวท้ายบนเตียงผลัดกันใช้ปากพร้อมกัน (ท่า 69)",
        "recommended_angle": "Bed-Level 90° Side Profile or Elevated 3/4 High-Angle",
        "pose_blueprint_en": (
            "Both partners lie head-to-toe on their sides (or one gently above the other) centered ON TOP OF the firm mattress along the length of the bed, "
            "bodies aligned closely in opposite directions so each partner's head rests flush at the other's groin/inner thighs while their hands grip the partner's hips and thighs for balance. "
            "Clear limb separation along the mattress with zero tangled/merged limbs and candid profile orientation."
        ),
    },
]


def load_bedroom_couple_poses() -> List[Dict[str, Any]]:
    """Load editable default bedroom couple pose guides from _bedroom_couple_poses.json."""
    raw = read_json(NOVEL_BEDROOM_COUPLE_POSES_PATH)
    raw_list: List[Dict[str, Any]] = []
    max_poses = 8
    if isinstance(raw, dict):
        if isinstance(raw.get("poses"), list):
            raw_list = [p for p in raw["poses"] if isinstance(p, dict)]
        try:
            if raw.get("max_poses_for_llm") is not None:
                max_poses = max(1, min(10, int(raw.get("max_poses_for_llm"))))
        except Exception:
            max_poses = 8
    elif isinstance(raw, list):
        raw_list = [p for p in raw if isinstance(p, dict)]

    valid: List[Dict[str, Any]] = []
    for idx, p in enumerate(raw_list):
        if p.get("enabled") is False:
            continue
        bp = str(p.get("pose_blueprint_en") or "").strip()
        if not bp:
            continue
        valid.append(
            {
                "id": str(p.get("id") or f"bed_pose_{idx + 1}").strip(),
                "name_th": str(p.get("name_th") or p.get("id") or f"Pose {idx + 1}").strip(),
                "when_to_use_th": str(p.get("when_to_use_th") or "").strip(),
                "recommended_angle": str(p.get("recommended_angle") or "Bed-Level 3/4 Side Profile").strip(),
                "pose_blueprint_en": bp,
            }
        )
    source = valid if valid else [dict(p) for p in DEFAULT_BEDROOM_COUPLE_POSES]
    return source[:max_poses]


def _format_bedroom_couple_pose_guide(poses: Optional[List[Dict[str, Any]]] = None) -> str:
    items = poses if poses is not None else load_bedroom_couple_poses()
    if not items:
        return ""
    lines: List[str] = []
    for idx, p in enumerate(items, 1):
        when_part = f" [Use when: {p['when_to_use_th']}]" if p.get("when_to_use_th") else ""
        lines.append(
            f"     {idx}) {p['id']} ({p['name_th']}){when_part} | Angle: {p['recommended_angle']} -> {p['pose_blueprint_en']}"
        )
    return (
        "   - DEFAULT BEDROOM COUPLE POSE GUIDE (PRESET TEMPLATES FOR 2-PERSON INTIMATE & ORAL BEDROOM SCENES): "
        "When staging 2 characters together intimately on/around a bed in a bedroom, PICK the ONE closest default pose below "
        "matching the story beat, map each real `[char_id]` cleanly into the two body roles (Bottom/Top, Front/Rear, or Partner A/B), "
        "and follow its exact spatial alignment, solid ON-TOP-OF-mattress placement, flush pelvis contact, and recommended camera angle instead of inventing vague or tangled poses. "
        "ONE-FACE-ONLY PALM-TO-PALM LAW FOR MISSIONARY / CHEST-TO-CHEST ON BED: When one partner lies directly on top of the other facing down (like two palms pressed together), NEVER try to show BOTH faces at once! Show ONLY the woman's face clearly in focus while the man on top is strictly seen from behind (back of head, hair, neck, shoulders, upper back only — ZERO face/eye/expression words for the occluded top partner!). "
        "ORAL ANATOMY & PELVIS-ANCHOR LAW (ZERO FLOATING / DETACHED GENITALS): Male genitals are permanently attached to the center of the man's own pelvis/crotch and can NEVER float, detach, or be held away from his waist! In ANY oral scene, ALWAYS position the giving partner's face and mouth DIRECTLY FLUSH against the receiving partner's pelvis/groin at matching height (zero air gap), keep the man's hands on the partner's hair/head/shoulders (NEVER write 'holding his penis and putting it into her mouth' or 'lifting/carrying his penis toward her', which causes floating detached objects!). Add `detached penis, floating penis, disembodied genitals, holding detached object, gap between pelvis and face` to `negative_prompt_en`. "
        "ACTIVE INTIMATE HAND-CONTACT LAW (ZERO IDLE / HANDS-BEHIND-BACK!): NEVER leave either character's hands idle, hanging awkwardly, or hidden behind their own back during sex or oral scenes! Explicitly assign natural active hand contact for BOTH partners: in intercourse (missionary/cowgirl/doggy/lap), the man's hands actively grip her waist, hips, buttocks, or cup her breasts while her hands grip his shoulders, back, chest, or bedsheets; in oral scenes, the man's hand(s) actively rest in her hair / hold the side or back of her head (NEVER both hands hidden behind his back!), while the woman's hands grip his thighs/hips or wrap around the anchored base right at his groin:\n"
        + "\n".join(lines)
        + "\n"
    )


DEFAULT_THREESOME_1W2M_POSES: List[Dict[str, Any]] = [
    {
        "id": "trio_1w2m_spitroast_bed",
        "enabled": True,
        "name_th": "หน้า-หลังบนเตียง (Spitroast on Bed)",
        "when_to_use_th": "หญิงคุกเข่าตรงกลางบนเตียง ชายคนหนึ่งเข้าด้านหลัง อีกคนอยู่ด้านหน้า (ออรัล/จูบพร้อมกัน)",
        "recommended_angle": "Bed-Level 90° Side Profile",
        "pose_blueprint_en": (
            "Strict left-to-right 3-person horizontal alignment ON TOP OF the firm mattress (ZERO merged limbs): "
            "[Man A] kneels on the LEFT directly behind [Woman], waist and pelvis pressed FLUSH against her buttocks/rear groin with both hands gripping her hips; "
            "[Woman] kneels on hands-and-knees in the CENTER facing right with arched lower back, her head lowered forward toward [Man B]'s groin; "
            "[Man B] kneels or sits upright on the RIGHT edge of the mattress facing left toward [Woman], one hand resting gently on her hair/shoulder. "
            "All 3 bodies clearly separated along one clean side-profile centerline."
        ),
    },
    {
        "id": "trio_1w2m_sandwich_embrace",
        "enabled": True,
        "name_th": "ประกบหน้า-หลัง (Standing / Bed-Edge Sandwich)",
        "when_to_use_th": "หญิงอยู่ตรงกลาง ชาย 2 คนประกบกอดจูบ/เล้าโลมหรือร่วมรักจากทั้งด้านหน้าและด้านหลัง",
        "recommended_angle": "3/4 Side Profile (Medium Shot)",
        "pose_blueprint_en": (
            "Clean 3-layer front-to-back alignment with distinct head/shoulder silhouettes: [Woman] stands (or sits on bed edge) in the CENTER; "
            "[Man A] stands/kneels tightly behind [Woman] pressing his chest flush against her back and pelvis flush against her buttocks, arms wrapped around her waist/hips; "
            "[Man B] stands/kneels tightly in front of [Woman] facing chest-to-chest, leaning in to kiss her lips/neck or caress her waist/chest. "
            "Keep all 3 pairs of arms clearly anchored to their own shoulders with zero extra or merged hands."
        ),
    },
    {
        "id": "trio_1w2m_lying_flanked",
        "enabled": True,
        "name_th": "นอนกลางเตียง 2 ชายขนาบข้าง (Center Lying Foreplay)",
        "when_to_use_th": "หญิงนอนหงายกลางเตียง ชาย 2 คนขนาบซ้าย-ขวา (หรือข้างลำตัวกับระหว่างขา) รุมเล้าโลม/จูบ/ออรัล",
        "recommended_angle": "Elevated 3/4 High-Angle (30-45° looking down onto mattress)",
        "pose_blueprint_en": (
            "Triangular 3-person layout clearly supported ON TOP OF the firm mattress: [Woman] lies flat on her back in the CENTER with head resting on pillows and legs parted; "
            "[Man A] leans closely over her from the LEFT side of the mattress braced on one forearm, kissing her lips/neck or caressing her chest; "
            "[Man B] leans closely from the RIGHT side (or kneels low between her parted thighs) caressing her hips/thighs or lowering his head between her thighs. "
            "Unmistakable left/center/right separation of all 3 heads and limbs."
        ),
    },
    {
        "id": "trio_1w2m_cowgirl_plus_front",
        "enabled": True,
        "name_th": "หญิงคร่อมชาย A + ชาย B ด้านหน้า (Cowgirl + Front Partner)",
        "when_to_use_th": "หญิงนั่งคร่อมชายคนแรกบนเตียง แล้วโน้มตัวจูบหรือออรัลให้ชายคนที่สองที่อยู่ด้านหน้า",
        "recommended_angle": "Bed-Level 90° Side Profile or 3/4 Side Profile",
        "pose_blueprint_en": (
            "Clean 3-person side-profile staging ON TOP OF the firm mattress: [Man A] lies flat on his back along the mattress with head on pillows and hands gripping [Woman]'s hips; "
            "[Woman] sits in the CENTER straddling [Man A]'s waist with knees planted firmly ON TOP OF the mattress and pelvis seated FLUSH onto [Man A]'s groin, leaning her upper torso forward toward [Man B]; "
            "[Man B] kneels on the mattress (or stands at the bedside) in front of [Woman] facing her so she kisses or performs oral on [Man B] with clear limb separation."
        ),
    },
    {
        "id": "trio_1w2m_center_dual_oral",
        "enabled": True,
        "name_th": "หญิงคุกเข่าตรงกลาง ออรัล 2 ชาย (Kneeling Center Dual Oral)",
        "when_to_use_th": "หญิงคุกเข่าตรงกลางระหว่างชาย 2 คนที่ยืนหรือนั่งขอบเตียงซ้าย-ขวา ใช้ปากและมือให้ทั้งคู่",
        "recommended_angle": "3/4 Front-Side Medium Shot",
        "pose_blueprint_en": (
            "Balanced left-center-right 3-person composition: [Man A] stands (or sits on the bed edge) on the LEFT in 3/4 profile looking down; "
            "[Man B] stands (or sits on the bed edge) on the RIGHT in opposite 3/4 profile looking down; "
            "[Woman] kneels in the CENTER between them (on the mattress or bedroom rug), turning her head toward [Man A] to perform oral while reaching her free hand toward [Man B]'s thigh/groin. "
            "All 3 bodies cleanly separated left-to-right with natural proportions and zero camera staring."
        ),
    },
]


def load_threesome_1w2m_poses() -> List[Dict[str, Any]]:
    """Load editable default 1W2M threesome pose guides from _threesome_1w2m_poses.json."""
    raw = read_json(NOVEL_THREESOME_1W2M_POSES_PATH)
    raw_list: List[Dict[str, Any]] = []
    max_poses = 5
    if isinstance(raw, dict):
        if isinstance(raw.get("poses"), list):
            raw_list = [p for p in raw["poses"] if isinstance(p, dict)]
        try:
            if raw.get("max_poses_for_llm") is not None:
                max_poses = max(1, min(10, int(raw.get("max_poses_for_llm"))))
        except Exception:
            max_poses = 5
    elif isinstance(raw, list):
        raw_list = [p for p in raw if isinstance(p, dict)]

    valid: List[Dict[str, Any]] = []
    for idx, p in enumerate(raw_list):
        if p.get("enabled") is False:
            continue
        bp = str(p.get("pose_blueprint_en") or "").strip()
        if not bp:
            continue
        valid.append(
            {
                "id": str(p.get("id") or f"trio_1w2m_{idx + 1}").strip(),
                "name_th": str(p.get("name_th") or p.get("id") or f"1W2M Pose {idx + 1}").strip(),
                "when_to_use_th": str(p.get("when_to_use_th") or "").strip(),
                "recommended_angle": str(p.get("recommended_angle") or "Bed-Level 90° Side Profile").strip(),
                "pose_blueprint_en": bp,
            }
        )
    source = valid if valid else [dict(p) for p in DEFAULT_THREESOME_1W2M_POSES]
    return source[:max_poses]


def _format_threesome_1w2m_pose_guide(
    poses: Optional[List[Dict[str, Any]]] = None,
    extra_men_count: int = 0,
) -> str:
    items = poses if poses is not None else load_threesome_1w2m_poses()
    if not items:
        return ""
    lines: List[str] = []
    for idx, p in enumerate(items, 1):
        when_part = f" [Use when: {p['when_to_use_th']}]" if p.get("when_to_use_th") else ""
        lines.append(
            f"     {idx}) {p['id']} ({p['name_th']}){when_part} | Angle: {p['recommended_angle']} -> {p['pose_blueprint_en']}"
        )
    multi_men_note = (
        "MULTI-MEN GROUP RULE (1 WOMAN + 3+ MEN, e.g. 4-5M 1W): NEVER pile 3+ men into direct physical contact with `[Woman]` at once (causes fused limbs and cloned faces!). "
        "ALWAYS use ONE of the 1W2M core poses below for `[Woman]` + ONLY 2 active men (`[Man A]` & `[Man B]`) in sharp focus; "
        "stage ALL remaining extra men (`[Man C]`, `[Man D]`, etc.) cleanly separated around the perimeter — standing watching nearby, standing around the bed/room, leaning against a wall, or softly out-of-focus/blurred in the background/foreground bokeh — with ZERO physical contact or overlapping limbs onto the central 1W2M trio! "
        "RECOMMENDED CAMERA FOR 4+M 1W ENSEMBLE: Use a **Wide / Medium Wide** shot OR a **Top-Down Overhead / High-Angle Ceiling View (`มุมเพดานมองลง`, `shot_type: 'Top-Down Overhead'` or `camera_angle: 'High-angle'`)** looking down onto the bed/room so the central 1W2M trio on the mattress AND all surrounding watching men around the bed fit cleanly inside the frame without overlapping limbs! "
        if extra_men_count > 0
        else ""
    )
    return (
        "   - DEFAULT THREESOME 1W2M POSE GUIDE (STRICTLY 1-WOMAN + 2+ MEN ONLY — NEVER FOR 2W1M!): "
        "STRICT GENDER-ROLE & ANATOMY LOCK: Apply these 1W2M layouts ONLY when the shot contains EXACTLY 1 female + 2 or more males. "
        "ALWAYS map the single female `[char_id]` into `[Woman]` (center receiving/focal role: lips, neck, breasts, groin, buttocks) and the 2 active male `[char_id]`s into `[Man A]` and `[Man B]` "
        "(keep every man's face, hair, and limbs strictly distinct — NEVER merge limbs or clone faces!). "
        "NEVER swap a male into the `[Woman]` center slot and NEVER apply these 1W2M blueprints to a 2-women + 1-man (2W1M) scene! "
        "ORAL ANATOMY & PELVIS-ANCHOR LAW: In any oral interaction, the woman's face/mouth MUST be directly FLUSH against the man's anchored pelvis/groin at matching height with his hands actively resting in her hair / holding her head or shoulder (NEVER hidden behind his back, and NEVER write 'holding his penis and putting it into her mouth'!). "
        "ACTIVE INTIMATE HAND-CONTACT LAW: Give EVERY participating character natural active hand placement (men gripping her waist/hips/buttocks, cupping her breasts, or resting a hand in her hair; woman gripping their shoulders/thighs/anchored base or bedsheets — ZERO idle hands behind backs!). "
        f"{multi_men_note}"
        "PICK the ONE closest 1W2M layout below matching the story beat and follow its exact Left/Center/Right or Front/Center/Rear blocking and recommended camera angle:\n"
        + "\n".join(lines)
        + "\n"
    )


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
    proj.setdefault("cinema_style_id", DEFAULT_CINEMA_STYLE_ID)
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
    if getattr(args, "local_model", None):
        proj["local_model"] = args.local_model
    if getattr(args, "director_persona_id", None):
        proj["director_persona_id"] = args.director_persona_id
    if getattr(args, "llm_temperature", None) is not None:
        proj["llm_temperature"] = float(args.llm_temperature)
    if getattr(args, "cinema_style_id", None):
        proj["cinema_style_id"] = args.cinema_style_id
    if getattr(args, "artistic_shot_ratio", None) is not None:
        proj["artistic_shot_ratio"] = max(0.0, min(0.70, float(args.artistic_shot_ratio)))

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
        if src_path.stem != "original" or not proj.get("source_filename"):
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
    is_ollama = ":11434" in base_url.lower() or "ollama" in base_url.lower()
    headers: Dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "application/x-ndjson, text/event-stream, application/json" if is_ollama else "text/event-stream, application/json",
    }
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    if is_openrouter:
        headers["HTTP-Referer"] = "https://comfy.ayaigaldie.site"
        headers["X-Title"] = "ComfyUI Novel Storyboard Studio"

    if is_ollama:
        ollama_messages: List[Dict[str, Any]] = []
        for msg in messages:
            role = msg.get("role", "user")
            content_val = msg.get("content", "")
            if isinstance(content_val, list):
                text_parts: List[str] = []
                images_b64: List[str] = []
                for part in content_val:
                    if not isinstance(part, dict):
                        continue
                    if part.get("type") == "text":
                        text_parts.append(str(part.get("text") or ""))
                    elif part.get("type") == "image_url":
                        url_str = str((part.get("image_url") or {}).get("url") or "")
                        if "," in url_str:
                            images_b64.append(url_str.split(",", 1)[1])
                        elif url_str:
                            images_b64.append(url_str)
                o_msg: Dict[str, Any] = {"role": role, "content": "\n".join(text_parts)}
                if images_b64:
                    o_msg["images"] = images_b64
                ollama_messages.append(o_msg)
            else:
                ollama_messages.append({"role": role, "content": str(content_val)})

        ollama_ctx = max(16384, min(32768, max_tokens + 6144))
        payload: Dict[str, Any] = {
            "model": model or DEFAULT_LLM_MODEL,
            "messages": ollama_messages,
            "stream": True,
            "think": False,
            "options": {
                "num_ctx": ollama_ctx,
                "num_predict": max_tokens,
                "temperature": temperature,
                "top_p": 0.82,
                "repeat_penalty": 1.05,
                "repeat_last_n": 64,
            },
        }
        if json_mode:
            payload["format"] = "json"
        endpoint = f"{base_url}/api/chat"
    else:
        payload = {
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
                if is_ollama and ("ndjson" in ct or "application/json" in ct or "text/plain" in ct):
                    parts = []
                    last_beat = time.time()
                    total_chars = 0
                    saw_done = False
                    done_reason = ""
                    for raw_line in res.iter_lines(decode_unicode=True):
                        if not raw_line:
                            continue
                        line = raw_line.strip()
                        if not line:
                            continue
                        try:
                            chunk_obj = json.loads(line)
                            if chunk_obj.get("error"):
                                raise RuntimeError(f"Ollama stream error: {chunk_obj.get('error')}")
                            delta = (chunk_obj.get("message") or {}).get("content")
                            if isinstance(delta, str) and delta:
                                parts.append(delta)
                                total_chars += len(delta)
                                now = time.time()
                                if now - last_beat >= 12.0:
                                    last_beat = now
                                    print(f"    ...streaming Ollama output ({total_chars} chars received)", flush=True)
                            if chunk_obj.get("done"):
                                saw_done = True
                                done_reason = str(chunk_obj.get("done_reason") or "")
                                break
                        except RuntimeError:
                            raise
                        except Exception:
                            continue
                    content = "".join(parts)
                    if not content.strip():
                        raise RuntimeError("Ollama /api/chat stream ended with empty content.")
                    if done_reason == "length":
                        print(f"    [Warn] Ollama output hit num_predict limit ({total_chars} chars); response may be truncated.", flush=True)
                    elif not saw_done:
                        print(f"    [Warn] Ollama stream ended without done=true ({total_chars} chars received); connection may have dropped.", flush=True)
                    return content

                if "text/event-stream" in ct:
                    parts: List[str] = []
                    last_beat = time.time()
                    total_chars = 0
                    saw_done = False
                    finish_reason = ""
                    for raw_line in res.iter_lines(decode_unicode=True):
                        if not raw_line:
                            continue
                        line = raw_line.strip()
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if not data_str:
                            continue
                        if data_str == "[DONE]":
                            saw_done = True
                            break
                        try:
                            chunk_obj = json.loads(data_str)
                            if chunk_obj.get("error"):
                                err_val = chunk_obj.get("error")
                                err_msg = err_val.get("message") if isinstance(err_val, dict) else err_val
                                raise RuntimeError(f"LLM SSE stream error: {err_msg}")
                            choice0 = (chunk_obj.get("choices") or [{}])[0]
                            delta = choice0.get("delta", {}).get("content")
                            if isinstance(delta, str) and delta:
                                parts.append(delta)
                                total_chars += len(delta)
                                now = time.time()
                                if now - last_beat >= 12.0:
                                    last_beat = now
                                    print(f"    ...streaming LLM output ({total_chars} chars received)", flush=True)
                            fr = choice0.get("finish_reason")
                            if fr:
                                finish_reason = str(fr)
                        except RuntimeError:
                            raise
                        except Exception:
                            continue
                    content = "".join(parts)
                    if not content.strip():
                        raise RuntimeError("LLM SSE stream ended with empty content.")
                    if finish_reason == "length":
                        print(f"    [Warn] LLM SSE output hit max_tokens limit ({total_chars} chars); response may be truncated.", flush=True)
                    elif not saw_done and not finish_reason:
                        print(f"    [Warn] LLM SSE stream ended without [DONE] or finish_reason ({total_chars} chars received); connection may have dropped.", flush=True)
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
    required_keys: Optional[Tuple[str, ...]] = None,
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
    missing_keys = (
        [k for k in required_keys if not parsed or k not in parsed or not parsed.get(k)]
        if required_keys
        else []
    )
    if parsed is not None and not missing_keys:
        return parsed

    if parsed is None:
        print(f"[LLM] JSON parse failed on first pass ({len(raw)} chars); retrying with low temperature (0.3)...")
        retry_hint = "Your previous reply was not valid JSON or got truncated. Return ONLY concise, valid raw JSON matching the exact schema with no markdown fences and no explanation."
    else:
        print(
            f"[LLM] Parsed JSON missing required key(s) {missing_keys} (got keys={list(parsed.keys())}, {len(raw)} raw chars); "
            f"retrying with low temperature (0.3)..."
        )
        retry_hint = (
            f"Your previous JSON reply was incomplete/truncated and missing required non-empty key(s): {missing_keys}. "
            "Return ONLY concise, complete valid raw JSON matching the exact schema (include the full required arrays first) "
            "with no markdown fences and no explanation."
        )
    retry_messages = list(messages) + [
        {
            "role": "user",
            "content": retry_hint,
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


def get_character_ref_style_directive(visual_style: str, manga_sub_style: str) -> str:
    """Clean studio character-sheet rendering style with zero environmental lighting, bokeh, or atmospheric effects."""
    if visual_style == "manga":
        manga_ref_styles = {
            "webtoon_color": (
                "Clean Korean webtoon / manhwa full-color character design sheet illustration, "
                "crisp clean lineart, flat even studio shading, accurate neutral color rendering"
            ),
            "seinen_bw": (
                "Clean Japanese seinen manga character design sheet illustration, "
                "crisp black ink lineart, clean monochrome tone"
            ),
            "anime_25d": (
                "Clean semi-realistic 2.5D anime character design sheet illustration, "
                "sharp detailed facial features, flat even studio lighting"
            ),
            "dark_fantasy_comic": (
                "Clean graphic novel character design sheet illustration, "
                "crisp linework and clear color rendering, flat even studio lighting"
            ),
        }
        return manga_ref_styles.get(manga_sub_style, manga_ref_styles["webtoon_color"])
    return (
        "Clean photorealistic studio character reference photograph, sharp 50mm studio lens focus across entire frame, "
        "realistic natural human skin texture with subtle pores, crisp natural fabric folds, true neutral color accuracy, "
        "even diffuse front-lit studio lighting"
    )


def get_intensity_directive(intensity: str, visual_style: str) -> str:
    if intensity == "explicit":
        if visual_style == "manga":
            return (
                "Mature uncensored adult manga/webtoon storytelling when the novel calls for it: "
                "depict passionate romance, explicit nudity, bare bodies, anatomy, partial undressing, disheveled/slipped/unbuttoned clothing (use 'torn' ONLY when the text explicitly says ฉีก/ขาด), "
                "discarded clothing, and revealing/skimpy outfits vividly and faithfully — NEVER soften nudity into 'slightly loosened', "
                "NEVER keep everyday/default clothes on characters during sexual intercourse, stripping, or undressed scenes, "
                "and ALWAYS sync `wardrobe[char_id]` to `'nude'` or `'outfit_id:partial'`."
            )
        return (
            "Mature uncensored adult cinematic storytelling when the novel calls for it: "
            "depict explicit intimate/sexual scenes, stripping, disheveled/slipped/unbuttoned/opened/discarded clothes (use 'torn/ripped' ONLY when the text explicitly says ฉีก/ขาด), and revealing/skimpy outfits "
            "faithfully in photorealistic cinema prose — when characters are having sex, oral sex, or stripped/undressed in the novel, "
            "explicitly describe them as completely naked / fully nude with bare skin, bare breasts, and unclothed bodies "
            "(NEVER soften into 'slightly loosened'/'disheveled', NEVER leave default shirts, blouses, skirts, uniforms, or dresses on), "
            "and ALWAYS sync `wardrobe[char_id]` to `'nude'` or `'outfit_id:partial'` (or register new revealing outfits in `scene_outfits`)."
        )
    if intensity == "sensual":
        return "Sensual, romantic, emotionally charged aesthetic; evocative gaze, mood lighting, and physical presence without explicit nudity."
    return "Keep imagery tasteful and SFW, focusing on drama, action, emotion, composition, and storytelling."


# ---------------------------------------------------------------------------
# Phase 1A + 1B: Analyze Novel -> Chunk Notes -> Master Bible
# ---------------------------------------------------------------------------
NON_GARMENT_WARDROBE_RE = re.compile(
    r"\b(?:nude|naked|undressed|unclothed|topless|partial|outfit_off|stripped|shirtless|pantless)\b"
    r"|ชุดปลด|ถอดชุด|เปลือย|แก้ผ้า|ถอดเสื้อผ้า",
    re.IGNORECASE,
)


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

    writer_chars_data = read_json(project_dir / "source" / "writer_characters.json", {}) or {}
    writer_characters: List[Dict[str, Any]] = [
        c for c in (writer_chars_data.get("characters") or [])
        if isinstance(c, dict) and str(c.get("name") or "").strip()
    ]
    if writer_characters:
        print(f"[Phase 1A: Analyze] Loaded {len(writer_characters)} author-defined characters from Novel Writer.")

    known_chars: List[str] = []
    for wc in writer_characters:
        nm = str(wc.get("name") or "").strip()
        if nm and nm not in known_chars:
            known_chars.append(nm)
    for existing_note in chunk_map.values():
        if not isinstance(existing_note, dict):
            continue
        raw_chars = existing_note.get("characters_seen") or []
        if isinstance(raw_chars, str):
            raw_chars = [raw_chars]
        for c in raw_chars:
            if isinstance(c, dict):
                nm = str(c.get("name") or "").strip()
            elif isinstance(c, str):
                nm = c.strip()
            else:
                nm = ""
            if nm and nm not in known_chars:
                known_chars.append(nm)

    processed = 0
    prev_chunk_summary = ""
    for ch in chapters:
        ch_idx = ch["chapter_index"]
        ch_title = ch["title"]
        for ck in ch.get("chunks") or []:
            ck_id = ck["chunk_id"]
            processed += 1
            if not force and ck_id in chunk_map:
                existing_sum = str((chunk_map.get(ck_id) or {}).get("summary_th") or "").strip()
                if existing_sum:
                    prev_chunk_summary = existing_sum
                print(f"  [Skip] {ck_id} ({processed}/{total_chunks}) already extracted")
                continue

            print(f"  [Pass 1A] Extracting {ck_id} ({processed}/{total_chunks})...")
            known_hint = ", ".join(known_chars[:25]) if known_chars else "(ยังไม่มี)"
            prev_recap_line = (
                f"Previous chunk recap (story continuity right before this excerpt): {prev_chunk_summary}\n"
                if prev_chunk_summary
                else ""
            )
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
                '      "physical_traits": "เชื้อชาติ/สัญชาติ (ถ้าเรื่องระบุหรือเป็นบริบทไทย), อายุ, รูปร่าง, ใบหน้า, สีผม, ทรงผม, ดวงตา, ตำหนิ/จุดเด่น (ระบุตามที่นิยายบอก)",\n'
                '      "outfits": ["ชุดหรือเครื่องแต่งกายที่ปรากฏในช่วงนี้ (ระบุบริบทสถานที่/กิจกรรม/อาชีพ เช่น เดินป่า แคมป์ปิ้ง ออฟฟิศ โรงเรียน)"],\n'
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
                f"Previously seen character names (reuse exact canonical names when same person): {known_hint}\n"
                f"{prev_recap_line}\n"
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
            if not isinstance(note, dict):
                note = {}
            note["chunk_id"] = ck_id
            note["chapter_index"] = ch_idx
            note["chapter_title"] = ch_title
            chunk_map[ck_id] = note
            if str(note.get("summary_th") or "").strip():
                prev_chunk_summary = str(note.get("summary_th")).strip()

            raw_chars = note.get("characters_seen") or []
            if isinstance(raw_chars, str):
                raw_chars = [raw_chars]
            for c in raw_chars:
                if isinstance(c, dict):
                    nm = str(c.get("name") or "").strip()
                elif isinstance(c, str):
                    nm = c.strip()
                else:
                    nm = ""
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
        if not isinstance(n, dict):
            continue
        s_th = str(n.get("summary_th") or "").strip()
        if s_th:
            summary_lines.append(f"[{n.get('chunk_id')}] {s_th[:220]}")
        raw_chars = n.get("characters_seen") or []
        if isinstance(raw_chars, str):
            raw_chars = [raw_chars]
        for c in raw_chars:
            if isinstance(c, str):
                c = {"name": c}
            elif not isinstance(c, dict):
                continue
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
            raw_aliases = c.get("aliases") or []
            if isinstance(raw_aliases, str):
                raw_aliases = [raw_aliases]
            for a in raw_aliases:
                a_s = str(a).strip()
                if a_s and a_s not in rec["aliases"] and len(rec["aliases"]) < 4:
                    rec["aliases"].append(a_s)
            pt = str(c.get("physical_traits") or "").strip()
            if pt and pt not in rec["traits"] and len(rec["traits"]) < 3:
                rec["traits"].append(pt[:160])
            raw_outfits = c.get("outfits") or []
            if isinstance(raw_outfits, str):
                raw_outfits = [raw_outfits]
            for o in raw_outfits:
                o_s = str(o).strip()
                if o_s and o_s not in rec["outfits"] and len(rec["outfits"]) < 5:
                    rec["outfits"].append(o_s[:120])

        raw_locs = n.get("locations_seen") or []
        if isinstance(raw_locs, str):
            raw_locs = [raw_locs]
        for l in raw_locs:
            if isinstance(l, str):
                l = {"name": l}
            elif not isinstance(l, dict):
                continue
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

    if writer_characters:
        w_genre = str(writer_chars_data.get("genre") or "").strip()
        w_synopsis = str(writer_chars_data.get("synopsis") or "").strip()
        condensed_lines.append("\n=== Author-Defined Character Sheets (from Novel Writer — AUTHORITATIVE) ===")
        if w_genre:
            condensed_lines.append(f"Author Genre: {w_genre[:120]}")
        if w_synopsis:
            condensed_lines.append(f"Author Synopsis: {w_synopsis[:450]}")
        for wc in writer_characters[:14]:
            w_name = str(wc.get("name") or "").strip()
            w_role = str(wc.get("role") or "supporting").strip()
            w_age = str(wc.get("age_gender") or "").strip()
            w_app = str(wc.get("appearance") or "").strip()
            w_pers = str(wc.get("personality") or "").strip()
            w_speech = str(wc.get("speech_style") or "").strip()
            w_bg = str(wc.get("background_motivation") or "").strip()
            w_rel = str(wc.get("relationships") or "").strip()
            parts: List[str] = []
            if w_age:
                parts.append(f"age/gender: {w_age[:80]}")
            if w_app:
                parts.append(f"appearance: {w_app[:240]}")
            if w_pers:
                parts.append(f"personality: {w_pers[:120]}")
            if w_speech:
                parts.append(f"speech: {w_speech[:80]}")
            if w_bg:
                parts.append(f"background: {w_bg[:120]}")
            if w_rel:
                parts.append(f"relationships: {w_rel[:120]}")
            condensed_lines.append(f"- {w_name} [{w_role}]: {' | '.join(parts)}"[:560])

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

    max_bible_chars = max(8, min(14, len(writer_characters) + 2)) if writer_characters else 8
    writer_sheet_rule = (
        "0. AUTHOR CHARACTER SHEETS (HIGHEST PRIORITY): Author-Defined Character Sheets from Novel Writer are provided below. "
        "Treat them as the AUTHORITATIVE source of truth for each character's canonical name, role, age/gender, physical appearance, hair, face, build, personality, and voice hint. "
        "Translate their appearance details faithfully into `visual_anchor_en`, `portrait_prompt_en`, and `default_outfit_en`, enriched with outfits/details observed in the chapter notes. "
        "NEVER drop or contradict author-defined character traits or names.\n"
        if writer_characters
        else ""
    )

    bible_path = project_dir / "bible" / "novel_bible.json"
    old_bible = read_json(bible_path, {}) or {}
    saved_outfit_guidance = str(old_bible.get("outfit_guidance_th") or "").strip()
    old_chars_for_hints = [c for c in (old_bible.get("characters") or []) if isinstance(c, dict) and c.get("name")]
    char_hint_lines = [
        f"- {c['name']}: {str(c.get('outfit_hint_th')).strip()}"
        for c in old_chars_for_hints
        if str(c.get("outfit_hint_th") or "").strip()
    ]
    user_outfit_guidance_block = ""
    if saved_outfit_guidance or char_hint_lines:
        ug_parts = ["\n\nUSER-SPECIFIED OUTFIT GUIDANCE (HIGHEST PRIORITY — OBEY STRICTLY):"]
        if saved_outfit_guidance:
            ug_parts.append(f"- Story-wide outfit / setting wardrobe: {saved_outfit_guidance}")
        if char_hint_lines:
            ug_parts.append("- Per-character outfit instructions:\n" + "\n".join(char_hint_lines))
        user_outfit_guidance_block = "\n".join(ug_parts)

    bible_sys = (
        "You are an elite Visual Director & Character Designer.\n"
        "Merge the extracted chapter notes into a single unified Master Character & Location Bible.\n"
        "STRICT GROUNDING: Keep character traits, outfits, and locations strictly faithful to the provided author character sheets and extracted notes; do NOT invent contradictory appearances or unmentioned characters.\n"
        "IMPORTANT RULES:\n"
        f"{writer_sheet_rule}"
        f"1. Merge duplicate character entries/aliases/nicknames into ONE canonical character entry. Include at most the TOP {max_bible_chars} most important characters and TOP 10 recurring locations so the JSON stays concise and never truncates.\n"
        "2. All visual prompts (`visual_anchor_en`, `portrait_prompt_en`, `default_outfit_en`, `visual_prompt_en`, `lighting_lock_en`) MUST be concise, concrete English ready for image generation (max 1-2 sentences per field).\n"
        "   - `default_outfit_en`: Describe the character's primary practical outfit concisely (top, bottom, colors, fabric, footwear — use 'flip-flop sandals' instead of 'thong sandals', NEVER include floor/ground surfaces or exaggerated anatomy words).\n"
        "   - OUTFIT PRIORITY RULE (CRITICAL — SETTING & OCCUPATION OVER PERSONALITY): Determine `default_outfit_en` in this STRICT order: "
        "(1) USER-SPECIFIED OUTFIT GUIDANCE (if provided), "
        "(2) explicit garments stated in the novel text, "
        "(3) the story's primary SETTING / ENVIRONMENT / ACTIVITY (e.g., hiking/camping/jungle/mountain -> breathable trekking shirt, cargo pants/outdoor shorts, hiking boots/trail shoes, daypack; beach -> resort/swimwear; school -> uniform; office -> business attire; hospital -> scrubs/uniform/patient gown; rural farm/work -> durable workwear), "
        "(4) the character's OCCUPATION / practical role in the scene (e.g., guide, camper, doctor, police, servant, student). "
        "NEVER pick impractical, fetishized, or random clothes solely from personality adjectives like 'เย้ายวน'/'เซ็กซี่'/'ขี้อาย'/'seductive'/'flirtatious' (e.g., NEVER put a character in a thin button-up shirt and short skirt on a mountain hiking trip unless the text explicitly says she wore a skirt while hiking!). Outfits/undressing per shot are written directly in each shot's `keyframe_prompt_en`.\n"
        "3. `portrait_prompt_en` must describe ONLY the character's clean head-and-shoulders facial features, hair, skin tone, and expression facing camera (NEVER describe background scenery, sunbeams, god-rays, bokeh, rim lights, or background colors — the pipeline automatically assigns a clean flat single-color contrasting studio backdrop).\n"
        "4. `visual_anchor_en` must be a tight 35-55 word English physical anchor (ethnicity/age, approximate height & realistic grounded body build/proportions e.g. tall lean athletic vs slender natural proportions, face shape, eyes, hair style & color, skin tone, signature marks) to paste consistently into every storyboard shot so multi-character height and body scale stay accurate. NEVER use exaggerated NSFW/glamour body inflation words ('huge breasts', 'massive bust', 'hyper-voluptuous', 'oversized curves') — keep anatomy natural and proportional.\n"
        "4B. ETHNICITY & CULTURAL IDENTITY LOCK (CRITICAL): Infer the story's cultural setting from the novel language, character names, and locations. "
        "If the novel is written in Thai with Thai names or Thai everyday settings and does NOT state a foreign nationality or non-human/sci-fi/fantasy origin, you MUST set `default_ethnicity_en` to \"Thai\" and explicitly start EVERY human character's `visual_anchor_en` AND `portrait_prompt_en` with `Thai` and `natural Thai facial features` (NEVER omit ethnicity when writing phrases like \"fair porcelain skin\" or \"beautiful woman\", because image models default to Western or East-Asian faces). "
        "If a specific character is explicitly foreign, mixed-race (e.g., Luk Khrueng / Caucasian / Japanese / Korean / Chinese), or non-human (android/robot/elf), follow the story's exact description for that character instead. "
        "For Sci-Fi/Fantasy/Dystopian worlds without a real-world national setting, set `default_ethnicity_en` to \"\" (empty string).\n"
        f"5. Visual Style Target: {style_dir}\n"
        f"6. Content Tone: {intensity_dir}\n\n"
        "Return ONLY valid JSON matching:\n"
        "{\n"
        '  "title": "ชื่อเรื่องนิยาย",\n'
        '  "genre": "แนวนิยาย",\n'
        '  "logline_th": "เรื่องย่อแก่นเรื่องภาษาไทย 2-3 ประโยค",\n'
        '  "default_ethnicity_en": "Thai (or Japanese/Western/etc. matching the story setting, or empty string for mixed/non-human Sci-Fi/Fantasy)",\n'
        '  "visual_style_prompt": "Consistent English art style & rendering directive for the entire project",\n'
        '  "global_color_palette": "Dominant color palette and mood notes",\n'
        '  "characters": [\n'
        "    {\n"
        '      "name": "ชื่อตัวละคร",\n'
        '      "role": "protagonist | supporting | antagonist",\n'
        '      "aliases": ["ชื่อเรียกอื่น"],\n'
        '      "description_th": "คำอธิบายตัวละครและบทบาทภาษาไทย",\n'
        '      "visual_anchor_en": "35-55 words fixed physical identity description in English including approximate height & body build/proportions",\n'
        '      "portrait_prompt_en": "Detailed English head-and-shoulders facial & hair description facing camera (no background scenery or lighting effects)",\n'
        '      "default_outfit_en": "Primary outfit description in English",\n'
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
                "content": (
                    f"Novel Title: {proj.get('title', project_dir.name)}\n\n"
                    f"Extracted Notes:\n" + "\n".join(condensed_lines) + user_outfit_guidance_block
                ),
            },
        ],
        api_key=llm_api_key,
        temperature=max(0.15, min(persona_temp + 0.05, 0.55)),
        max_tokens=5200,
    )

    old_chars_list = [c for c in (old_bible.get("characters") or []) if isinstance(c, dict)]
    old_chars_by_name = {str(c.get("name", "")).strip().lower(): c for c in old_chars_list if c.get("name")}
    old_chars_by_alias: Dict[str, Dict[str, Any]] = {}
    for _oc in old_chars_list:
        _oname = str(_oc.get("name") or "").strip().lower()
        _obase = re.sub(r"\s*\([^)]*\)\s*", " ", _oname).strip()
        if _obase and _obase not in old_chars_by_alias:
            old_chars_by_alias[_obase] = _oc
        for _al in (_oc.get("aliases") or []):
            _al_k = str(_al or "").strip().lower()
            if _al_k and _al_k not in old_chars_by_alias:
                old_chars_by_alias[_al_k] = _oc
    old_locs_by_name = {str(l.get("name", "")).strip().lower(): l for l in (old_bible.get("locations") or []) if isinstance(l, dict) and l.get("name")}

    def _find_prev_char(raw_name: str, raw_aliases: List[Any]) -> Optional[Dict[str, Any]]:
        nk = raw_name.strip().lower()
        if nk in old_chars_by_name:
            return old_chars_by_name[nk]
        nb = re.sub(r"\s*\([^)]*\)\s*", " ", nk).strip()
        if nb and nb in old_chars_by_name:
            return old_chars_by_name[nb]
        if nb and nb in old_chars_by_alias:
            return old_chars_by_alias[nb]
        for _a in raw_aliases or []:
            _ak = str(_a or "").strip().lower()
            if _ak and _ak in old_chars_by_name:
                return old_chars_by_name[_ak]
        return None

    used_char_ids: set[str] = set()
    characters_out: List[Dict[str, Any]] = []
    for c in raw_bible.get("characters") or []:
        cname = str(c.get("name") or "Character").strip()
        caliases = c.get("aliases") if isinstance(c.get("aliases"), list) else []
        prev = _find_prev_char(cname, caliases)
        if prev and prev.get("id") in used_char_ids:
            prev = None
        cid = prev["id"] if prev and prev.get("id") and prev["id"] not in used_char_ids else unique_ascii_id(cname, "char", used_char_ids)
        used_char_ids.add(cid)

        existing_ref = f"bible/refs/{cid}.png"
        ref_rel = existing_ref if (project_dir / existing_ref).is_file() else (prev.get("ref_image_rel") if prev else existing_ref)
        default_outfit_en = str(c.get("default_outfit_en") or "").strip() or "casual modern everyday attire"
        default_outfit_en = re.sub(r"\b(?:rubber\s+)?thong\s+sandals\b", "flip-flop sandals", default_outfit_en, flags=re.IGNORECASE)

        char_entry: Dict[str, Any] = {
            "id": cid,
            "name": cname,
            "role": str(c.get("role") or "supporting"),
            "aliases": caliases,
            "description_th": str(c.get("description_th") or ""),
            "visual_anchor_en": str(c.get("visual_anchor_en") or ""),
            "portrait_prompt_en": str(c.get("portrait_prompt_en") or c.get("visual_anchor_en") or ""),
            "default_outfit_en": default_outfit_en,
            "voice_profile_hint": str(c.get("voice_profile_hint") or ""),
            "ref_image_rel": ref_rel,
            "skip_ref": bool(prev.get("skip_ref")) if prev else False,
        }
        # Preserve user-uploaded lock flags, outfit hints & existing multi-angle head ref pointers across re-analysis
        if prev:
            if str(prev.get("outfit_hint_th") or "").strip():
                char_entry["outfit_hint_th"] = str(prev["outfit_hint_th"]).strip()
            prev_slots = [str(s).strip().lower() for s in (prev.get("uploaded_slots") or []) if str(s).strip()]
            if prev_slots:
                char_entry["uploaded_slots"] = list(dict.fromkeys(prev_slots))
            for rel_key, fname in (
                ("head_ref_image_rel", f"{cid}__head_bust.png"),
                ("head_side_ref_rel", f"{cid}__head_side.png"),
                ("head_back_ref_rel", f"{cid}__head_back.png"),
            ):
                rel_candidate = f"bible/refs/{fname}"
                if (project_dir / rel_candidate).is_file():
                    char_entry[rel_key] = rel_candidate
                elif prev.get(rel_key):
                    char_entry[rel_key] = prev[rel_key]
        else:
            for rel_key, fname in (
                ("head_ref_image_rel", f"{cid}__head_bust.png"),
                ("head_side_ref_rel", f"{cid}__head_side.png"),
                ("head_back_ref_rel", f"{cid}__head_back.png"),
            ):
                rel_candidate = f"bible/refs/{fname}"
                if (project_dir / rel_candidate).is_file():
                    char_entry[rel_key] = rel_candidate

        characters_out.append(char_entry)

    used_loc_ids: set[str] = set()
    locations_out: List[Dict[str, Any]] = []
    for l in raw_bible.get("locations") or []:
        lname = str(l.get("name") or "Location").strip()
        prev = old_locs_by_name.get(lname.lower())
        lid = prev["id"] if prev and prev.get("id") and prev["id"] not in used_loc_ids else unique_ascii_id(lname, "loc", used_loc_ids)
        used_loc_ids.add(lid)
        existing_loc_ref = f"bible/locations/{lid}.png"
        loc_ref_rel = existing_loc_ref if (project_dir / existing_loc_ref).is_file() else (prev.get("ref_image_rel") if prev else existing_loc_ref)

        loc_entry: Dict[str, Any] = {
            "id": lid,
            "name": lname,
            "description_th": str(l.get("description_th") or ""),
            "visual_prompt_en": str(l.get("visual_prompt_en") or ""),
            "lighting_lock_en": str(l.get("lighting_lock_en") or "natural balanced cinematic lighting"),
            "ref_image_rel": loc_ref_rel,
        }
        if prev and prev.get("uploaded_custom"):
            loc_entry["uploaded_custom"] = True
        locations_out.append(loc_entry)

    raw_default_eth = str(raw_bible.get("default_ethnicity_en") or "").strip()
    inferred_title = str(raw_bible.get("title") or proj.get("title") or project_dir.name)
    inferred_genre = str(raw_bible.get("genre") or "Drama")
    inferred_logline = str(raw_bible.get("logline_th") or "")
    default_ethnicity_en = _infer_bible_default_ethnicity(
        {
            "title": inferred_title,
            "genre": inferred_genre,
            "logline_th": inferred_logline,
            "default_ethnicity_en": raw_default_eth,
            "characters": characters_out,
        }
    )
    if default_ethnicity_en:
        for ch_entry in characters_out:
            ch_entry["visual_anchor_en"] = _ensure_character_ethnicity_anchor(
                ch_entry["visual_anchor_en"], ch_entry, default_ethnicity_en
            )
            ch_entry["portrait_prompt_en"] = _ensure_character_ethnicity_anchor(
                ch_entry["portrait_prompt_en"], ch_entry, default_ethnicity_en
            )

    bible = {
        "title": inferred_title,
        "genre": inferred_genre,
        "logline_th": inferred_logline,
        "default_ethnicity_en": default_ethnicity_en,
        "visual_style": visual_style,
        "manga_sub_style": manga_sub,
        "visual_style_prompt": str(raw_bible.get("visual_style_prompt") or style_dir),
        "global_color_palette": str(raw_bible.get("global_color_palette") or ""),
        "updated_at": utc_now_iso(),
        "characters": characters_out,
        "locations": locations_out,
    }
    if saved_outfit_guidance:
        bible["outfit_guidance_th"] = saved_outfit_guidance
    if old_bible.get("uploaded_outfits"):
        bible["uploaded_outfits"] = list(dict.fromkeys(str(x) for x in old_bible["uploaded_outfits"] if str(x).strip()))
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
# Phase 1C: Deterministic 3D Physics, Wardrobe Continuity & Anatomy Linter
# ---------------------------------------------------------------------------
EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE = re.compile(
    r"เปลี่ยนชุดเสร็จ|เปลี่ยนเป็นชุด|เปลี่ยนมาใส่|เปลี่ยนมาสวม|"
    r"เดิน(?:กลับ)?ออกมา(?:จากห้องแต่งตัว)?ในชุด|ออกมาในชุด|สวมชุดใหม่|ใส่ชุดใหม่|"
    r"(?<!สั่งให้)(?<!บอกให้)(?<!บังคับให้)(?<!อยากให้)(?<!ให้)(?:สวม(?:ใส่)?|ใส่)(?:ชุด|เดรส|เสื้อ|กระโปรง)(?:ลูกไม้|กระโปรง|ราตรี|บิกินี|ว่ายน้ำ|ชั้นใน|ซีทรู|วาบหวิว|นอน|ผ้าเช็ดตัว|คลุม|เสื้อคลุม|ใหม่|ทำงาน|นักเรียน|สูท|ลำลอง)|"
    r"(?<!สั่งให้)(?<!บอกให้)(?<!บังคับให้)(?<!อยากให้)(?<!ให้)สวมใส่(?:ชุด|เดรส|เสื้อ)[^.]{0,20}(?:เรียบร้อย|เสร็จ|แล้ว)|"
    r"หยิบ(?:ชุด|เดรส|เสื้อ|ผ้า)[^.\n]{0,20}มา(?:สวม|ใส่)|"
    r"สวมทับ(?:ด้วย)?|คลุมทับ(?:ด้วย)?|คว้า(?:เสื้อคลุม|ชุดคลุม|ผ้าคลุม)[^.\n]{0,20}มา(?:สวม|ใส่|คลุม)|"
    r"อยู่ในชุด(?:ใหม่|ลูกไม้|ราตรี|สูท|นอน|ทำงาน|นักเรียน|บิกินี|ว่ายน้ำ|ชั้นใน|ซีทรู|วาบหวิว|ผ้าเช็ดตัว|เสื้อคลุม)|"
    r"\b(?:changed?\s+into|slips?\s+into|emerges?\s+(?:wearing|in)|walks?\s+out\s+(?:wearing|in)|"
    r"comes?\s+out\s+(?:wearing|in)|dressed\s+in\s+(?:a\s+|the\s+)?new|now\s+wearing|"
    r"puts?\s+on\s+(?:the\s+|a\s+)?(?:white\s+|black\s+|sheer\s+|lace\s+|new\s+)?(?:lace|lingerie|dress|mini-?dress|gown|outfit|bikini|cloak|coat|robe|uniform))\b",
    re.IGNORECASE,
)
REDRESS_BEAT_RE = re.compile(
    r"สวมเสื้อผ้ากลับ|ใส่เสื้อผ้ากลับ|ใส่เสื้อผ้าเรียบร้อย|แต่งตัวเสร็จ|แต่งตัวเรียบร้อย|"
    r"ติดกระดุมกลับ|ติดกระดุมเรียบร้อย|รูดซิปขึ้น|ดึงกางเกงขึ้น|ดึงกระโปรงลง|"
    r"จัดเสื้อผ้าให้เรียบร้อย|ใส่ชุดกลับ|สวมชุดกลับ|ใส่(?:เสื้อ|กางเกง|กระโปรง|ชุดชั้นใน|ยกทรง|บรา|กางเกงใน)กลับ|"
    r"\b(?:gets?\s+dressed|got\s+dressed|fully\s+dressed\s+again|puts?\s+(?:her|his|their)\s+"
    r"(?:clothes|shirt|top|blouse|dress|shorts|pants|trousers|skirt|suit|robe|jacket|uniform|bra|panties|underwear)\s+back\s+on|"
    r"re-?buttons?|buttons?\s+(?:back\s+)?up|zips?\s+(?:back\s+)?up|fastens?\s+(?:her|his)\s+(?:dress|shirt|pants|belt)|"
    r"pulls?\s+(?:her|his)\s+(?:shorts|pants|trousers|skirt|panties)\s+back\s+up|"
    r"straightens?\s+(?:her|his)\s+(?:clothes|dress|shirt|suit)\s+back|adjusts?\s+(?:her|his)\s+clothes\s+back)\b",
    re.IGNORECASE,
)
FULL_NUDITY_PROMPT_RE = re.compile(
    r"\b(?:completely\s+(?:naked|nude|unclothed)|fully\s+(?:naked|nude|unclothed)|"
    r"totally\s+(?:naked|nude)|stark\s+naked|entirely\s+(?:naked|nude|unclothed)|"
    r"no\s+clothes(?:\s+on)?|without\s+(?:any\s+)?clothes|"
    r"clothes\s+(?:are\s+)?(?:almost\s+)?(?:entirely|completely)\s+(?:discarded|removed|stripped|ripped\s+off|torn\s+off)|"
    r"stripped\s+(?:completely\s+)?(?:naked|nude))\b",
    re.IGNORECASE,
)
FULL_NUDITY_BEAT_RE = re.compile(
    r"(?:กระชาก|ถอด|เปลื้อง)(?:เสื้อผ้า|ชุด)[^.]{0,20}(?:ออก)?จนหมด|"
    r"เปลือย(?:เปล่า|กาย|ร่าง|ทั้งตัว|ล่อนจ้อน)|ล่อนจ้อน|แก้ผ้า(?:หมด|ล่อนจ้อน)|ไร้(?:ซึ่ง)?อาภรณ์",
    re.IGNORECASE,
)
PARTIAL_UNDRESS_BEAT_RE = re.compile(
    r"เสื้อผ้า(?:ที่)?(?:ขาดวิ่น|หลุดลุ่ย|หลุดบางส่วน|ฉีกขาด|ยับยู่ยี่|ไม่เรียบร้อย)|ฉีก(?:เสื้อ|ผ้า|กระโปรง|ชุด)|"
    r"หลุดลุ่ย|หลุดบางส่วน|สาย(?:เสื้อ|เดรส|ชุดชั้นใน|บรา)หลุด|(?:เสื้อ|ชุด|เดรส|ผ้า)(?:หลุด|หล่น)(?:ลง|จากไหล่|บางส่วน)|"
    r"ร่น(?:เสื้อ|ชุด|กระโปรง|กางเกง)?(?:ขึ้น|ลง)|"
    r"ถอด(?:เสื้อ|กางเกง|กระโปรง|ชุดชั้นใน|บรา|กางเกงใน)|ปลด(?:กระดุม|ตะขอ|ซิป|เสื้อ|บรา)|"
    r"รูดซิป|เลิกกระโปรง|ถลก(?:กระโปรง|เสื้อ|ชุด)|แหวก(?:อก|กระโปรง|ชุด)|"
    r"กึ่งเปลือย|เปลือยท่อน(?:บน|ล่าง)|เปลือยอก",
    re.IGNORECASE,
)
EXPLICIT_TEAR_BEAT_RE = re.compile(
    r"ฉีก(?:เสื้อ|ผ้า|กระโปรง|ชุด|ขาด)?|ขาดวิ่น|ฉีกขาด|กระชาก(?:เสื้อ|ผ้า|กระโปรง|ชุด)?[^.]{0,12}ขาด|"
    r"(?:เสื้อ|ผ้า|กระโปรง|ชุด|เดรส)(?:ที่)?ขาด",
    re.IGNORECASE,
)
EXPLICIT_TEAR_EN_RE = re.compile(
    r"\b(?:torn|ripped|shredded|tattered|tearing|ripping|slashed\s+fabric)\b",
    re.IGNORECASE,
)
DISHEVELED_CLOTHING_BEAT_RE = re.compile(
    r"หลุดลุ่ย|หลุดบางส่วน|ยับยู่ยี่|ไม่เรียบร้อย|สาย(?:เสื้อ|เดรส|ชุดชั้นใน|บรา)หลุด|"
    r"(?:เสื้อ|ชุด|เดรส|ผ้า)(?:หลุด|หล่น|เอียง)(?:ลง|จากไหล่|บางส่วน)?|ปลดกระดุม|ร่น(?:ขึ้น|ลง)|"
    r"\b(?:disheveled|rumpled|messy\s+(?:clothes|dress|shirt|outfit)|askew|slipped\s+off|partially\s+undone|hanging\s+loosely)\b",
    re.IGNORECASE,
)
GARMENT_DISPLACEMENT_BEAT_RE = re.compile(
    r"ร่น(?:เสื้อ|ชุด|กระโปรง|กางเกง|ผ้า)?(?:ขึ้น|ลง)|ถลก(?:กระโปรง|เสื้อ|ชุด|เดรส|ผ้าถุง)?|"
    r"(?:เปิด|เลิก)(?:กระโปรง|ชายกระโปรง|เดรส|เสื้อ|ชุด)|"
    r"ดึง(?:เสื้อ|ชุด|เดรส|กระโปรง|กางเกง|กกน\.?|กางเกงใน|บรา|ชุดชั้นใน)?(?:ขึ้น|ลง|ออก)|"
    r"แหวก(?:อก|กระโปรง|ชุด|เสื้อ|กกน\.?|กางเกงใน)|"
    r"ชุดชั้นใน|ชั้นใน|ยกทรง|บรา|กางเกงใน|กกน\.?|บ็อกเซอร์|โนบรา|"
    r"\b(?:pulled\s+(?:up|down|aside)|hiked\s+up|lifted\s+(?:up|high)?|pushed\s+(?:up|down|aside)|"
    r"lowered|unbuttoned|unzipped|underwear|underpants|panties|briefs|boxers|bra|braless|commando|lingerie|undershirt)\b",
    re.IGNORECASE,
)
NO_UNDERWEAR_BEAT_RE = re.compile(
    r"ไม่(?:ได้)?ใส่(?:ชุดชั้นใน|ชั้นใน|ยกทรง|บรา|กางเกงใน|กกน\.?)|โนบรา|เปลือยข้างใน|ไม่มี(?:ชุด)?ชั้นใน|"
    r"\b(?:no\s+(?:underwear|bra|panties|briefs|underpants)|without\s+(?:a\s+)?(?:bra|panties|underwear|underpants)|"
    r"braless|commando|unclothed\s+underneath|nothing\s+underneath)\b",
    re.IGNORECASE,
)
HAND_UNDER_CLOTHING_BEAT_RE = re.compile(
    r"ล้วง(?:มือ|นิ้ว|เข้าไป|เข้า|ใต้|ใน)|สอด(?:มือ|นิ้ว|แขน)|มุด(?:มือ|เข้า)?ใต้|"
    r"(?:มือ|นิ้ว|ฝ่ามือ)[^.\n]{0,20}(?:ใต้เสื้อ|ในเสื้อ|ข้างในเสื้อ|ใต้ชายเสื้อ|ใต้กระโปรง|ในกระโปรง|ใต้กางเกง|ในกางเกง|ใต้ขอบเอว|ขอบกางเกง|ใต้บรา|ในบรา|ใต้กางเกงใน|ในกางเกงใน|ใต้ชุด)|"
    r"(?:ใต้|ข้างใน)(?:เสื้อ|ชายเสื้อ|กระโปรง|ชายกระโปรง|กางเกง|ขอบเอว|ชุด)|"
    r"\b(?:reach(?:es|ed|ing)?|slip(?:s|ped|ping)?|slide(?:s|d|ing)?|sneak(?:s|ed|ing)?|tuck(?:s|ed|ing)?|push(?:es|ed|ing)?|bur(?:y|ied|ying)|put(?:s|ting)?)\s+"
    r"(?:(?:his|her|their|a|the)\s+)?(?:(?:right|left)\s+)?(?:hand|palm|fingers?|arm)\s+"
    r"(?:deep\s+)?(?:under|underneath|beneath|up\s+under|down\s+into|inside)\s+"
    r"(?:(?:his|her|their|the)\s+)?(?:[a-z0-9\-]+\s+){0,4}(?:shirt|t-?shirt|top|blouse|sweater|hoodie|dress|skirt|shorts|pants|trousers|jeans|hem|collar|neckline|waistband|bra|panties|underwear|clothes|clothing)\b|"
    r"\b(?:hand|palm|fingers?)\s+(?:hidden|tucked|slipped|buried|disappear(?:s|ed|ing)?)\s+(?:under|underneath|beneath|inside)\s+"
    r"(?:(?:his|her|their|the)\s+)?(?:[a-z0-9\-]+\s+){0,4}(?:shirt|t-?shirt|top|blouse|sweater|hoodie|dress|skirt|shorts|pants|trousers|jeans|hem|collar|neckline|waistband|bra|panties|underwear|clothes|clothing)\b",
    re.IGNORECASE,
)
SKIN_MARKS_BEAT_RE = re.compile(
    r"รอยแดง|จ้ำแดง|รอยนิ้วมือ|รอยมือ(?:จับ)?|รอยบีบ|รอยช้ำ|รอยแดงคล้ำ|รอยจ้ำ|รอยดูด|รอยจูบ|คิสมาร์ค|รอยรัก|"
    r"รอยข่วน(?:แดง)?|รอยกัด(?:เบา|จาง)?",
    re.IGNORECASE,
)
SKIN_MARKS_EN_RE = re.compile(
    r"\b(?:finger\s+marks?|grip\s+marks?|hand\s+marks?|red\s+marks?|dark\s+red\s+marks?|crimson\s+marks?|"
    r"hickeys?|love\s+bites?|kiss\s+marks?|bruis(?:e|es|ed|ing)|flushed\s+marks?|pressure\s+marks?|red\s+blotch(?:es)?|red\s+patches?)\b",
    re.IGNORECASE,
)
EXPLICIT_BLOOD_WOUND_RE = re.compile(
    r"เลือด|โลหิต|บาดแผล|แผลเปิด|แผลฉีก|แทง|ฟัน|กรีด|มีด|ยิง|ตบ(?:หน้า)?จนเลือด|"
    r"\b(?:blood|bleed(?:s|ing)?|bloody|bleed-through|open\s+wound|wound(?:s|ed)?|gash|laceration|slash(?:ed)?|stab(?:bed)?|gunshot|gore|scab|dripping\s+red)\b",
    re.IGNORECASE,
)


def _sanitize_disheveled_and_skin_marks_prompt(prompt: str, thai_text: str = "") -> str:
    """Deterministic safety net for two common LLM/diffusion failure modes:
    1) Disheveled / partially-undone Thai clothing ('หลุดลุ่ย', 'หลุดบางส่วน') wrongly rendered as torn/shredded fabric
       or leaked ALL-CAPS directive labels ('PARTIALLY UNDRESSED / DISRUPTED').
    2) Non-bleeding skin marks ('รอยแดง', 'จ้ำแดง', 'รอยนิ้วมือ', 'รอยดูด'/'kiss mark') phrased as
       'dark red finger marks' which cfg=1.0 models like Qwen-Image-2.1 render as wet blood smears.
    Leaves prompts untouched when the text genuinely asks for torn fabric or blood/wounds.
    """
    out = str(prompt or "")
    if not out.strip():
        return out
    th = str(thai_text or "")
    has_th_tear = bool(EXPLICIT_TEAR_BEAT_RE.search(th))
    has_th_disheveled = bool(DISHEVELED_CLOTHING_BEAT_RE.search(th))
    has_blood_intent = bool(EXPLICIT_BLOOD_WOUND_RE.search(th) or EXPLICIT_BLOOD_WOUND_RE.search(out))

    # Strip leaked ALL-CAPS internal wardrobe directive headers inside prose
    if has_th_tear or (not has_th_disheveled and EXPLICIT_TEAR_EN_RE.search(out)):
        out = re.sub(
            r"\bPARTIALLY\s+UNDRESSED\s*/\s*(?:DISRUPTED|DISHEVELED|TORN)\s+",
            "partially torn and undone ",
            out,
            flags=re.IGNORECASE,
        )
    else:
        out = re.sub(
            r"\bPARTIALLY\s+UNDRESSED\s*/\s*(?:DISRUPTED|DISHEVELED|TORN)\s+",
            "disheveled, partially undone ",
            out,
            flags=re.IGNORECASE,
        )

    # Fix wrongly injected tear words when Thai context describes disheveled/slipped clothes without tearing
    if has_th_disheveled and not has_th_tear:
        for pat, rep in (
            (r"\btorn\s+and\s+unbuttoned\b", "slipped askew, rumpled, and unbuttoned"),
            (r"\bunbuttoned\s+and\s+torn\b", "unbuttoned, rumpled, and slipped askew"),
            (r"\btorn,\s*unbuttoned\b", "slipped askew, unbuttoned"),
            (r"\b(?:torn\s+and\s+ripped|ripped\s+and\s+torn)\b", "disheveled and rumpled"),
            (r"\b(?:that|which)\s+is\s+torn\b", "with intact unripped fabric slipped loosely askew"),
            (r"\b(?:torn|ripped|shredded|tattered)\b", "disheveled"),
        ):
            out = re.sub(pat, rep, out, flags=re.IGNORECASE)

    # Soften blood-like skin mark phrasing when no blood/wound is intended
    if not has_blood_intent:
        mark_replaced = False
        skin_mark_subs = (
            (
                r"\b(?:is\s+)?adorned\s+with\s+(?:distinct,?\s+)?(?:dark|deep|bright|vivid|blood)[-\s]?red\s+(?:finger|grip|hand|thumb|palm)\s+marks?\b",
                "shows faint, soft pinkish-red flushed finger-shaped grip impressions beneath smooth dry intact skin",
            ),
            (
                r"\b(?:distinct,?\s+)?(?:dark|deep|bright|vivid|blood)[-\s]?red\s+(?:finger|grip|hand|thumb|palm)\s+marks?\b",
                "faint, soft pinkish-red flushed finger-shaped grip impressions beneath smooth dry intact skin",
            ),
            (
                r"\b(?:dark|deep|crimson|blood[-\s]?red)\s+(?:hickeys?|kiss\s+marks?|love\s+bites?)\b",
                "faint, soft rose-violet hickey marks beneath smooth dry intact skin",
            ),
            (
                r"\b(?:distinct,?\s+)?(?:dark|deep|crimson|blood[-\s]?red)\s+(?:bruis(?:e|es|ing)|red\s+marks?|marks?|blotches?|patches?)\b",
                "faint, soft muted pink-plum flushed skin marks beneath smooth dry intact skin",
            ),
            (r"\b(?:dark|deep|blood)[-\s]?red\s+(?:fingerprints?|handprints?)\b", "faint rosy-pink flushed grip impressions beneath smooth dry intact skin"),
            (r"\bblood[-\s]?red\s+(?:mark|marks|blush|flush|hue|tint)\b", "soft rosy-pink flush"),
        )
        for pat, rep in skin_mark_subs:
            new_out, n_sub = re.subn(pat, rep, out, flags=re.IGNORECASE)
            if n_sub > 0:
                out = new_out
                mark_replaced = True
        if mark_replaced and "intact skin" not in out.lower():
            out = out.rstrip() + " The skin surface is smooth, clean, and dry."

    return re.sub(r"\s{2,}", " ", out).strip()
PROSPECTIVE_OUTFIT_CHANGE_RE = re.compile(
    r"สั่งให้(?:ใส่|สวม|เปลี่ยน)|บอกให้(?:ใส่|สวม|เปลี่ยน)|บังคับให้(?:ใส่|สวม|เปลี่ยน)|"
    r"ก่อน(?:จะ)?เดินเข้า[^.]{0,25}เปลี่ยน|เตรียม(?:ตัว)?(?:ไป)?เปลี่ยน|"
    r"\borders?\s+\w+\s+to\s+(?:wear|put\s+on|change)\b",
    re.IGNORECASE,
)
SCENE_JUMP_RE = re.compile(
    r"วันรุ่งขึ้น|เช้าวันใหม่|เช้าวันถัดมา|เย็นวันนั้น|คืนวันนั้น|ค่ำวันนั้น|"
    r"เดินทางมาถึง|เดินมาถึง|มาถึง|ถึงตลาด|ถึงห้าง|ถึงโรงเรียน|ตลาดสด|"
    r"ห้างสรรพสินค้า|ห้องประชุม|โรงเรียน|ที่ทำงาน|ร้านอาหาร|บาร์|คลับ|ชายหาด|"
    r"\b(?:next\s+(?:day|morning|afternoon|evening|night)|later\s+that|the\s+following\s+day|"
    r"arrived?\s+at|at\s+the\s+(?:market|mall|school|office|restaurant|bar|club|beach|hotel|street|roadside))\b",
    re.IGNORECASE,
)

VALID_SCENE_TRANSITIONS = frozenset({
    "same_moment",
    "same_scene_cut",
    "sub_space",
    "location_change",
    "time_skip",
    "next_day",
})
_KEEP_STATE_TRANSITIONS = frozenset({"same_moment", "same_scene_cut", "sub_space"})
_RESET_STATE_TRANSITIONS = frozenset({"location_change", "time_skip", "next_day"})

# Nested micro-container pairs: (container_keyword_re, parent_zone_keyword_re)
# Moving BETWEEN a parent zone and a parked/enclosed micro-container right inside it
# (e.g. parking lot <-> inside car, campsite/jungle <-> tent, road/jungle <-> pickup truck bed)
# keeps clothing state! Separate zones (e.g. mall <-> mall restroom <-> parking lot) are NOT here
# and therefore allow a clean clothing reset.
_NESTED_SUBSPACE_PAIRS: List[Tuple[str, re.Pattern[str], re.Pattern[str]]] = [
    (
        "car_in_lot_or_road",
        re.compile(r"ในรถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ไฟ|เมล์|บัส)|เบาะหลัง(?:รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า))?|เบาะหน้า(?:รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า))?|ห้องโดยสาร|\b(?:inside|in)\s+(?:the\s+|a\s+)?(?:car|sedan|suv|van|taxi)|back\s*seat\b|\bcar\s+interior\b", re.IGNORECASE),
        re.compile(r"ลานจอดรถ|ที่จอดรถ|ริมถนน|ข้างทาง|ถนน|โรงรถ|ปั๊มน้ำมัน|\b(?:parking\s+lot|parking\s+garage|car\s+park|garage|driveway|roadside|street|gas\s+station|curb)\b", re.IGNORECASE),
    ),
    (
        "truck_bed_in_trail_or_lot",
        re.compile(r"ท้ายรถกระบะ|เบาะรถกระบะ|หลังรถกระบะ|\b(?:pickup\s+truck|truck(?:'s)?\s+(?:cargo\s+)?bed)\b", re.IGNORECASE),
        re.compile(r"ป่า|ริมทาง|ข้างทาง|ถนน|ลานจอดรถ|ที่จอดรถ|แคมป์|จุดกางเต็นท์|\b(?:jungle|forest|trail|road|roadside|parking\s+lot|campsite|camp)\b", re.IGNORECASE),
    ),
    (
        "tent_in_camp_or_jungle",
        re.compile(r"ภายในเต็นท์|ในเต็นท์|เต็นท์ขนาดใหญ่|\b(?:inside|in)\s+(?:a|the)\s+(?:\w+\s+)?tent\b|\bcanvas\s+tent\b|\btent\s+interior\b", re.IGNORECASE),
        re.compile(r"จุดกางเต็นท์|แคมป์|ป่า|ริมลำธาร|ลานกางเต็นท์|\b(?:campsite|camping|camp|jungle|forest|riverside|clearing)\b", re.IGNORECASE),
    ),
    (
        "bed_or_closet_in_bedroom",
        re.compile(r"บนเตียง|ใต้ผ้าห่ม|ข้างเตียง|\b(?:on\s+the\s+bed|under\s+the\s+(?:covers|blanket|sheets)|bedside)\b", re.IGNORECASE),
        re.compile(r"ห้องนอน|\bbedroom\b|\bhotel\s+room\b", re.IGNORECASE),
    ),
]


def _is_nested_subspace_pair(
    loc_a_text: str,
    loc_b_text: str,
) -> bool:
    """Return True when two locations form a parent-zone <-> micro-container pair (e.g. parking lot <-> inside car).

    Distinct rooms/zones (e.g. mall <-> mall restroom <-> parking lot) intentionally return False so clothes may reset.
    """
    a = str(loc_a_text or "")
    b = str(loc_b_text or "")
    if not a or not b:
        return False
    for _name, cont_re, parent_re in _NESTED_SUBSPACE_PAIRS:
        if (cont_re.search(a) and parent_re.search(b)) or (cont_re.search(b) and parent_re.search(a)):
            return True
    return False


def _loc_context_text(loc_id: str, loc_lookup: Optional[Dict[str, Dict[str, Any]]], fallback_text: str = "") -> str:
    lobj = (loc_lookup or {}).get(loc_id) if loc_id else None
    clean_id = re.sub(r"[_\-]+", " ", str(loc_id or ""))
    if isinstance(lobj, dict):
        return f"{lobj.get('name') or ''} {lobj.get('description_th') or ''} {lobj.get('visual_prompt_en') or ''} {fallback_text}".strip()
    return f"{clean_id} {fallback_text}".strip()


def _resolve_scene_continuity(
    *,
    cur_loc: str,
    prev_loc: str,
    cur_ch: int,
    prev_ch: int,
    cur_transition: str,
    cur_beat_title: str,
    cur_kp: str,
    prev_beat_title: str,
    prev_kp: str,
    cur_lighting: str,
    prev_lighting: str,
    cur_cont_mode: str,
    loc_lookup: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Tuple[bool, str]:
    """Return (is_same_continuous_scene, reason).

    Precedence:
    1. Chapter change -> reset ('chapter_change')
    2. Explicit `scene_transition` from LLM (`sub_space`/`same_moment`/`same_scene_cut` vs `location_change`/`time_skip`/`next_day`)
    3. `SCENE_JUMP_RE` time/day/destination jump -> reset ('scene_jump')
    4. Same `location_id` or same interior drift tag -> keep
    5. Nested micro-container pair (e.g. parking lot <-> inside car, campsite <-> tent) -> keep ('nested_subspace')
    6. Distinct locations (e.g. mall <-> mall restroom <-> parking lot) -> reset ('location_change')
    """
    if prev_ch and cur_ch and cur_ch != prev_ch:
        return False, "chapter_change"

    tr = str(cur_transition or "").strip().lower()
    if tr in _RESET_STATE_TRANSITIONS:
        # Guard against LLM falsely tagging `location_change` on a 1-shot interior drift
        cur_int_g = _detect_interior_tag(f"{cur_beat_title} {cur_kp}")
        prev_int_g = _detect_interior_tag(f"{prev_beat_title} {prev_kp}")
        if tr == "location_change" and cur_int_g and prev_int_g and cur_int_g == prev_int_g:
            return True, "interior_drift_override"
        return False, f"transition:{tr}"
    if tr in _KEEP_STATE_TRANSITIONS:
        return True, f"transition:{tr}"

    if SCENE_JUMP_RE.search(cur_beat_title):
        return False, "scene_jump"

    cur_int = _detect_interior_tag(f"{cur_beat_title} {cur_kp}")
    prev_int = _detect_interior_tag(f"{prev_beat_title} {prev_kp}")
    if cur_loc and prev_loc:
        if cur_loc == prev_loc:
            return True, "same_location"
        if cur_int and prev_int and cur_int == prev_int:
            return True, "interior_drift"
        a_txt = _loc_context_text(prev_loc, loc_lookup, f"{prev_beat_title} {prev_kp[:240]}")
        b_txt = _loc_context_text(cur_loc, loc_lookup, f"{cur_beat_title} {cur_kp[:240]}")
        if _is_nested_subspace_pair(a_txt, b_txt):
            return True, "nested_subspace"
        return False, "location_change"

    if cur_int and prev_int and cur_int == prev_int:
        return True, "interior_drift"
    if cur_cont_mode == "continue_prev" or _lighting_similar(cur_lighting, prev_lighting):
        return True, "continue_prev_or_lighting"
    return False, "unknown_cut"


def parse_wardrobe_entry(raw_val: str) -> Tuple[str, str]:
    """Parse a wardrobe_map entry into (base_outfit_id, wear_state).

    Supports both legacy strings ('outfit_default', 'partial', 'nude') and
    compound sticky strings ('outfit_silk_red:partial').
    """
    raw = str(raw_val or "").strip()
    if not raw:
        return "", "full"
    low = raw.lower()
    if ":" in raw:
        base_part, state_part = raw.split(":", 1)
        base_clean = base_part.strip()
        st_low = state_part.strip().lower()
        if st_low in ("nude", "naked", "undressed", "unclothed", "topless"):
            return base_clean, "nude"
        if st_low == "partial":
            return base_clean, "partial"
        return base_clean, "full"
    if re.search(r"\b(?:nude|naked|undressed|unclothed|topless)\b", low):
        return "", "nude"
    if low == "partial":
        return "", "partial"
    return raw, "full"


def format_wardrobe_entry(base_outfit_id: str, wear_state: str = "full") -> str:
    """Format (base_outfit_id, wear_state) back into a backward-compatible wardrobe_map value."""
    st = (wear_state or "full").strip().lower()
    base = str(base_outfit_id or "").strip()
    if st == "nude":
        return "nude"
    if st == "partial":
        return f"{base}:partial" if base else "partial"
    return base


# ---------------------------------------------------------------------------
# Monotonic Per-Layer Clothing State Machine (prevents back-and-forth undressing)
# ---------------------------------------------------------------------------
_WEAR_STATE_RANK: Dict[str, int] = {"full": 0, "partial": 1, "nude": 2}
_TOP_LAYER_RANK: Dict[str, int] = {
    "intact": 0,
    "wet": 1,
    "undone": 2,   # unbuttoned / askew / slipped off shoulder / rumpled
    "lifted": 3,   # pulled up / hiked up to mid-torso or under chest
    "torn": 4,     # explicitly ripped/shredded
    "removed": 5,  # completely off / topless
}
_BRA_LAYER_RANK: Dict[str, int] = {"on": 0, "displaced": 1, "removed": 2}
_BOTTOM_LAYER_RANK: Dict[str, int] = {
    "intact": 0,
    "rumpled": 1,
    "hiked": 2,          # skirt/shorts hiked up while anchored at waist
    "lowered_thigh": 3,  # pulled down to hips / mid-thigh
    "lowered_knees": 4,  # pulled down around knees
    "lowered_ankles": 5, # pulled down around ankles / floor
    "removed": 6,        # completely off / bottomless
}
_PANTIES_LAYER_RANK: Dict[str, int] = {"on": 0, "aside": 1, "removed": 2}
_LAYER_RANK_TABLES: Dict[str, Dict[str, int]] = {
    "top": _TOP_LAYER_RANK,
    "bra": _BRA_LAYER_RANK,
    "bottom": _BOTTOM_LAYER_RANK,
    "panties": _PANTIES_LAYER_RANK,
}


def _is_female_char_obj(c_obj: Optional[Dict[str, Any]]) -> bool:
    if not isinstance(c_obj, dict):
        return False
    vis_txt = f"{c_obj.get('visual_anchor_en') or ''} {c_obj.get('portrait_prompt_en') or ''}".lower()
    vis_f = bool(re.search(r"\b(?:female|woman|girl|lady|mother|wife)\b", vis_txt))
    vis_m = bool(re.search(r"\b(?:male|man|boy|husband|father)\b", vis_txt))
    if vis_f and not vis_m:
        return True
    if vis_m and not vis_f:
        return False

    outfit_txt = f"{vis_txt} {c_obj.get('default_outfit_en') or ''}".lower()
    if (
        re.search(
            r"\b(?:bust|breasts?|curvy\s+hips|skirt|dress|blouse|bra|panties|camisole|nightgown|bikini|she\s+wears)\b",
            outfit_txt,
        )
        and not vis_m
    ):
        return True

    desc_th = str(c_obj.get("description_th") or "")
    head_th = desc_th[:40]
    head_f = bool(re.search(r"หญิง|สาว|แม่|เมีย|เธอ", head_th))
    head_m = bool(re.search(r"ชาย|หนุ่ม|พ่อ|สามี", head_th))
    if head_f and not head_m:
        return True
    if head_m and not head_f:
        return False
    is_f = bool(re.search(r"หญิง|สาว|แม่|เมีย", desc_th))
    is_m = bool(re.search(r"ชาย|หนุ่ม|พ่อ|สามี", desc_th))
    return is_f and not is_m


def _default_clothing_layers(is_female: bool) -> Dict[str, str]:
    layers = {"top": "intact", "bottom": "intact", "panties": "on"}
    if is_female:
        layers["bra"] = "on"
    return layers


def _nude_clothing_layers(is_female: bool) -> Dict[str, str]:
    layers = {"top": "removed", "bottom": "removed", "panties": "removed"}
    if is_female:
        layers["bra"] = "removed"
    return layers


def _has_non_intact_undress_layer(layers: Optional[Dict[str, str]]) -> bool:
    if not isinstance(layers, dict):
        return False
    return (
        _TOP_LAYER_RANK.get(str(layers.get("top") or "intact"), 0) >= 2
        or _BRA_LAYER_RANK.get(str(layers.get("bra") or "on"), 0) >= 1
        or _BOTTOM_LAYER_RANK.get(str(layers.get("bottom") or "intact"), 0) >= 1
        or _PANTIES_LAYER_RANK.get(str(layers.get("panties") or "on"), 0) >= 1
    )


def _merge_clothing_layers_monotonic(
    prev_layers: Optional[Dict[str, str]],
    cur_layers: Optional[Dict[str, str]],
    is_female: bool,
) -> Dict[str, str]:
    """Advance each clothing layer monotonically (never silently re-dress a removed/torn/lowered layer)."""
    base = _default_clothing_layers(is_female)
    out: Dict[str, str] = {}
    for k, default_val in base.items():
        ranks = _LAYER_RANK_TABLES[k]
        pv = str((prev_layers or {}).get(k) or default_val)
        cv = str((cur_layers or {}).get(k) or default_val)
        if pv not in ranks:
            pv = default_val
        if cv not in ranks:
            cv = default_val
        out[k] = pv if ranks[pv] >= ranks[cv] else cv
    return out


def _detect_layer_regressions(
    prev_layers: Optional[Dict[str, str]],
    cur_layers: Optional[Dict[str, str]],
) -> List[str]:
    """Return human-readable descriptions of any layer that regressed (e.g. panties removed -> on)."""
    if not isinstance(prev_layers, dict) or not isinstance(cur_layers, dict):
        return []
    regs: List[str] = []
    for k, ranks in _LAYER_RANK_TABLES.items():
        pv = str(prev_layers.get(k) or "")
        cv = str(cur_layers.get(k) or "")
        if not pv or not cv or pv not in ranks or cv not in ranks:
            continue
        # Only flag meaningful physical regressions (skip wet->intact drying)
        if k == "top" and ranks[pv] <= 1:
            continue
        if ranks[cv] < ranks[pv]:
            regs.append(f"{k}: {pv}->{cv}")
    return regs


def _extract_clothing_layers_from_text(
    clause_en: str,
    beat_th: str,
    is_female: bool,
    wear_state: str = "full",
    prev_layers: Optional[Dict[str, str]] = None,
    thai_applies: bool = True,
) -> Dict[str, str]:
    """Infer concrete per-garment wear layers from EN character clause + TH beat."""
    if wear_state == "nude":
        return _nude_clothing_layers(is_female)

    en = str(clause_en or "")
    th = str(beat_th or "") if thai_applies else ""
    layers = _default_clothing_layers(is_female)

    # TOP layer
    if re.search(
        r"\b(?:topless|shirtless|bare[-\s]chested|top\s+(?:is\s+)?(?:removed|off)|shirt\s+(?:is\s+)?(?:removed|off)|"
        r"without\s+(?:a\s+)?(?:shirt|top))\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ถอดเสื้อ|เปลือยท่อนบน|เปลือยอก|ไม่ใส่เสื้อ", th):
        layers["top"] = "removed"
    elif re.search(r"\b(?:shirt|top|blouse|dress)\b[^.]{0,35}\b(?:torn|ripped|shredded)\b|\b(?:torn|ripped|shredded)\b[^.]{0,20}\b(?:shirt|top|blouse|dress)\b", en, re.IGNORECASE) or (
        re.search(r"กระชากเสื้อ[^.]{0,12}ขาด|ฉีกเสื้อ|เสื้อขาด|ชุดขาด|ฉีกชุด|กระชากชุด[^.]{0,12}ขาด", th)
    ):
        layers["top"] = "torn"
    elif re.search(r"\b(?:shirt|top|blouse)\b[^.]{0,35}\b(?:pulled\s+(?:up|high)|lifted\s+up|hiked\s+up|bunched\s+(?:at|under|below))\b", en, re.IGNORECASE) or (
        re.search(r"ถลกเสื้อ|ดึงเสื้อขึ้น|เลิกเสื้อ|ร่นเสื้อขึ้น", th)
    ):
        layers["top"] = "lifted"
    elif re.search(
        r"\b(?:unbuttoned|unbuttoning|pulled\s+aside|slipped\s+off\s+(?:one|the)\s+shoulder|hanging\s+loosely\s+off|"
        r"pulled\s+askew|neckline\s+pulled|partially\s+undone)\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ปลดกระดุม|แหวกอก|แหวกเสื้อ|เสื้อหลุด|สายเสื้อหลุด|หลุดจากไหล่|เปิดอก", th):
        layers["top"] = "undone"
    elif re.search(r"\b(?:soaked|damp|wet)\s+(?:through\s+)?with\s+sweat\b|\bsweat-?(?:soaked|dampened)\b", en, re.IGNORECASE) or (
        re.search(r"เปียกโชก|เปียกเหงื่อ|เสื้อผ้าเปียก", th)
    ):
        layers["top"] = "wet"

    # BRA layer (women only)
    if is_female:
        if re.search(r"\b(?:braless|no\s+bra|bra\s+(?:is\s+)?(?:removed|off)|without\s+a\s+bra|bare\s+breasts?)\b", en, re.IGNORECASE) or (
            re.search(r"ถอด(?:ยกทรง|บรา|ชุดชั้นใน)|โนบรา|ไม่(?:ได้)?(?:ใส่|สวม|มี)(?:ทั้ง)?(?:ยกทรง|บรา|ชุดชั้นใน)", th)
        ):
            layers["bra"] = "removed"
        elif re.search(r"\bbra\b[^.]{0,35}\b(?:unhooked|pulled\s+(?:aside|down|up)|slipped|exposed|visible)\b", en, re.IGNORECASE) or (
            re.search(r"ปลดตะขอ|ปลดบรา|เปิดบรา|แหวกบรา|บราหลุด", th)
        ):
            layers["bra"] = "displaced"

    # BOTTOM layer
    if re.search(
        r"\b(?:bottomless|pantless|shorts?\s+(?:are\s+|is\s+)?(?:removed|off)|pants?\s+(?:are\s+|is\s+)?(?:removed|off)|"
        r"skirt\s+(?:is\s+)?(?:removed|off)|trousers?\s+(?:are\s+)?(?:removed|off))\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ถอดกางเกง(?!ใน|ชั้นใน)|ถอดกระโปรง|เปลือยท่อนล่าง|ไม่ใส่กางเกง", th):
        layers["bottom"] = "removed"
    elif re.search(r"\b(?:around|at|pooled\s+at|gathered\s+around)\s+(?:her|his|the)\s+ankles?\b|\bpooled\s+on\s+the\s+floor\b", en, re.IGNORECASE):
        layers["bottom"] = "lowered_ankles"
    elif re.search(r"\b(?:around|at|above)\s+(?:her|his|the)\s+knees?\b", en, re.IGNORECASE):
        layers["bottom"] = "lowered_knees"
    elif re.search(
        r"\b(?:pulled\s+down|lowered|pushed\s+down|slid\s+down)\b[^.]{0,35}\b(?:shorts?|pants?|trousers?|jeans|skirt|thighs?|hips?)\b|"
        r"\b(?:shorts?|pants?|trousers?|jeans|skirt)\b[^.]{0,35}\b(?:pulled\s+down|lowered|pushed\s+down|mid-?thigh)\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ร่นกางเกง|ดึงกางเกงลง|รูดกางเกงลง|ดึงกระโปรงลง|ร่นลง", th):
        layers["bottom"] = "lowered_thigh"
    elif re.search(r"\b(?:skirt|shorts?|dress)\b[^.]{0,35}\b(?:hiked\s+up|lifted\s+up|pulled\s+up|bunched\s+up)\b", en, re.IGNORECASE) or (
        re.search(r"เลิกกระโปรง|ถลกกระโปรง|ร่นกระโปรงขึ้น", th)
    ):
        layers["bottom"] = "hiked"
    elif re.search(r"\b(?:rumpled|disheveled)\b[^.]{0,30}\b(?:shorts?|pants?|skirt)\b|\b(?:shorts?|pants?|skirt)\b[^.]{0,20}\b(?:rumpled|disheveled)\b", en, re.IGNORECASE):
        layers["bottom"] = "rumpled"

    # PANTIES / UNDERWEAR layer
    if re.search(
        r"\b(?:no\s+(?:panties|underwear|briefs|boxers)|commando|without\s+(?:panties|underwear)|"
        r"(?:panties|underwear|briefs|boxers)\s+(?:are\s+|is\s+)?(?:removed|off)|"
        r"pull(?:s|ed|ing)\s+(?:the\s+)?(?:panties|underwear|briefs|boxers)\s+off)\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ถอด(?:กางเกงใน|กกน\.?|กางเกงชั้นใน)|ไม่(?:ได้)?(?:ใส่|สวม|มี)(?:ทั้ง)?(?:(?:ยกทรง|บรา|เสื้อใน)\s*(?:และ|กับ)\s*)?(?:กางเกงใน|กกน\.?|กางเกงชั้นใน|ชุดชั้นใน)", th):
        layers["panties"] = "removed"
    elif re.search(
        r"\b(?:hooking|hooks?|pulling|pulls?|sliding|slides?|pushing|pushes?)\b[^.]{0,35}\b(?:panties|underwear|briefs|boxers)\b|"
        r"\b(?:panties|underwear|briefs|boxers)\b[^.]{0,30}\b(?:pulled\s+(?:aside|down)|pushed\s+aside|lowered|around\s+(?:thighs?|knees?|ankles?))\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"ดึง(?:กางเกงใน|กกน\.?|กางเกงชั้นใน)(?:ลง|ออก)|แหวก(?:กางเกงใน|กกน\.?)|ร่น(?:กางเกงใน|กกน\.?)", th):
        layers["panties"] = "aside"

    # Explicit genital/penetration acts guarantee lower layers are displaced/removed
    if re.search(
        r"\b(?:fingers?\s+(?:press|deep|inside|into)[^.]{0,30}(?:vulva|vagina|pussy|groin)|penetrat(?:e|es|ed|ing)|thrust(?:s|ing)?\s+(?:deep|into|inside)|"
        r"vagina|vulva|pussy)\b",
        en,
        re.IGNORECASE,
    ) or re.search(r"สอดใส่|แหย่(?:เข้าไป)?ในช่องคลอด|ยัดแก่นกาย|กระแทกเข้าใส่|ช่องคลอด|เย็ด|ร่วมรัก", th):
        if _PANTIES_LAYER_RANK.get(layers["panties"], 0) < 1:
            layers["panties"] = "aside"
        if _BOTTOM_LAYER_RANK.get(layers["bottom"], 0) < 2:
            layers["bottom"] = "lowered_thigh"

    # Explicit torn chest/breasts implies bra/top exposed
    if is_female and layers["top"] in ("torn", "removed") and re.search(r"เผย(?:ให้เห็น)?(?:ทรวงอก|หน้าอก|ปทุมถัน|เต้านม)", th):
        if _BRA_LAYER_RANK.get(layers["bra"], 0) < 1:
            layers["bra"] = "displaced"

    if prev_layers:
        layers = _merge_clothing_layers_monotonic(prev_layers, layers, is_female)
    return layers


def _is_wet_only_false_partial(
    clause_en: str,
    beat_th: str,
    is_female: bool,
    thai_applies: bool = True,
) -> bool:
    """Return True when a 'partial' tag only reflects sweat/wet clothes with zero undressing/tearing."""
    en = str(clause_en or "")
    if en and _UNDRESS_OR_TORN_RE.search(en):
        return False
    raw_layers = _extract_clothing_layers_from_text(
        clause_en=en,
        beat_th=beat_th,
        is_female=is_female,
        wear_state="full",
        prev_layers=None,
        thai_applies=thai_applies,
    )
    return raw_layers.get("top") == "wet" and not _has_non_intact_undress_layer(raw_layers)


_BEAT_UNDRESS_OR_INTIMATE_RE = re.compile(
    r"สอดใส่|เย็ด|ร่วมรัก|มีเพศสัมพันธ์|ข่มขืน|เลีย|ดูดนม|ขยำอก|คลึงอก|บีบอก|ซุกไซ้[^.\n]{0,20}(?:อก|หน้าอก|ทรวงอก|ร่อง)|"
    r"ถอด(?:เสื้อ|ผ้า|ชุด|กางเกง|กระโปรง|บรา|ยกทรง|กางเกงใน|กกน\.?)|"
    r"กำลัง(?:ถอด|สวม|ใส่|เปลี่ยน)(?:เสื้อ|ผ้า|ชุด|กางเกง|กระโปรง)|"
    r"ดึง(?:เสื้อ|ผ้า|ชุด|กระโปรง|กางเกง|สายเสื้อ|บรา)|กระชาก(?:เสื้อ|ผ้า|ชุด|กระโปรง)|"
    r"หลุดลุ่ย|หลุดบางส่วน|หลุดจากไหล่|หล่นจากไหล่|สายเสื้อหลุด|สายเดรสหลุด|ปลดกระดุม|ปลดตะขอ|รูดซิป|"
    r"เปิดอก|แหวกอก|แหวกเสื้อ|แหวกชุด|แหวกกระโปรง|เลิกกระโปรง|ถลกกระโปรง|ถลกเสื้อ|ร่น(?:เสื้อ|ชุด|กระโปรง|กางเกง)|"
    r"เปลือย|กึ่งเปลือย|แก้ผ้า|ชุดชั้นใน|ยกทรง|บรา|กางเกงใน|กกน\.?|โนบรา|ฉีก(?:เสื้อ|ผ้า|ชุด|กระโปรง)|ขาดวิ่น|"
    r"\b(?:undress(?:es|ed|ing)?|stripp(?:ed|ing)|unbutton(?:s|ed|ing)?|unzip(?:s|ped|ping)?|disheveled|"
    r"slipped\s+off|pulled\s+(?:down|up|aside|off)|hiked\s+up|lifted\s+up|torn|ripped|shredded|"
    r"topless|bottomless|shirtless|pantless|half[- ]?naked|naked|nude|underwear|bra|panties|lingerie|"
    r"intercourse|penetration|sex(?:ual)?\s+act)\b",
    re.IGNORECASE,
)


def _has_beat_undress_motivation(beat_and_dialogue_th: str) -> bool:
    """Return True when the Thai/English story beat or dialogue actually motivates partial/disheveled clothing."""
    txt = str(beat_and_dialogue_th or "").strip()
    if not txt:
        return False
    return bool(
        PARTIAL_UNDRESS_BEAT_RE.search(txt)
        or DISHEVELED_CLOTHING_BEAT_RE.search(txt)
        or GARMENT_DISPLACEMENT_BEAT_RE.search(txt)
        or FULL_NUDITY_BEAT_RE.search(txt)
        or NO_UNDERWEAR_BEAT_RE.search(txt)
        or HAND_UNDER_CLOTHING_BEAT_RE.search(txt)
        or _BEAT_UNDRESS_OR_INTIMATE_RE.search(txt)
    )


def _format_clothing_layers_en(layers: Optional[Dict[str, str]], is_female: bool) -> str:
    if not isinstance(layers, dict) or not layers:
        return ""
    order = ("top", "bra", "bottom", "panties") if is_female else ("top", "bottom", "panties")
    parts: List[str] = []
    for k in order:
        val = str(layers.get(k) or "").strip()
        if not val:
            continue
        label_k = "briefs" if (k == "panties" and not is_female) else k
        parts.append(f"{label_k}={val.upper()}" if val in ("removed", "torn", "lowered_ankles") else f"{label_k}={val}")
    return ", ".join(parts)


# 5-Stage One-Way "Gift-Unwrapping" Ladder (0 -> 1 -> 2 -> 3 -> 4)
# Stage 0: full       (ชุดเต็ม/เรียบร้อย — เปียกเหงื่อก็ยังอยู่ stage 0!)
# Stage 1: disheveled (หลุดลุ่ย/ปลดกระดุม/เปิดไหล่/ถลก/ร่นขึ้นลง/ขาด — ยังใส่ชุดนอกอยู่)
# Stage 2: underwear  (เหลือแต่ชุดชั้นใน — ถอดชุดนอกออกแล้ว แต่ยังใส่บรา/กกน. หรือบ็อกเซอร์)
# Stage 3: half_nude  (เปลือยครึ่งตัว — ถอดบรา/เปลือยอก หรือ ถอดกกน./เปลือยท่อนล่าง อย่างใดอย่างหนึ่ง)
# Stage 4: nude       (โป๊เปลือยหมด — ถอดครบทุกชิ้น ไม่เหลือเสื้อผ้า/ชั้นใน)
_UNWRAP_STAGE_NAMES: Dict[int, str] = {
    0: "full",
    1: "disheveled",
    2: "underwear",
    3: "half_nude",
    4: "nude",
}
_UNWRAP_STAGE_DESC_EN: Dict[int, str] = {
    0: "STAGE 0 FULL (neatly/fully clothed)",
    1: "STAGE 1 DISHEVELED (outer clothes still on body, undone/slipped/hiked/lowered/torn)",
    2: "STAGE 2 UNDERWEAR ONLY (outer garment removed; plain bra/panties or briefs still on)",
    3: "STAGE 3 HALF-NUDE (bra or panties/bottom completely removed; keep that half BARE)",
    4: "STAGE 4 COMPLETELY NUDE (zero clothing, zero underwear)",
}


def _compute_unwrap_stage(
    layers: Optional[Dict[str, str]],
    wear_state: str = "full",
    is_female: bool = False,
) -> Tuple[int, str, str]:
    """Derive monotonic gift-unwrapping stage (stage_int, stage_name, stage_sublabel)."""
    if str(wear_state or "").strip().lower() == "nude":
        return 4, "nude", "nude"
    if not isinstance(layers, dict) or not layers:
        if str(wear_state or "").strip().lower() == "partial":
            return 1, "disheveled", "disheveled"
        return 0, "full", "full"

    top = str(layers.get("top") or "intact")
    bra = str(layers.get("bra") or "on") if is_female else "removed"
    bottom = str(layers.get("bottom") or "intact")
    panties = str(layers.get("panties") or "on")

    top_bare = (top == "removed") and (not is_female or bra == "removed")
    bottom_bare = (bottom == "removed") and (panties == "removed")

    if top_bare and bottom_bare:
        return 4, "nude", "nude"
    if (is_female and bra == "removed") or panties == "removed":
        if top_bare and not bottom_bare:
            return 3, "half_nude", "topless"
        if bottom_bare and not top_bare:
            return 3, "half_nude", "bottomless"
        return 3, "half_nude", "half_nude"
    if top == "removed" or bottom == "removed":
        return 2, "underwear", "underwear"
    if _has_non_intact_undress_layer(layers) or str(wear_state or "").strip().lower() == "partial":
        return 1, "disheveled", "disheveled"
    return 0, "full", "full"


def _format_unwrap_stage_lock_en(stage_int: int, stage_sublabel: str) -> str:
    base = _UNWRAP_STAGE_DESC_EN.get(stage_int, _UNWRAP_STAGE_DESC_EN[0])
    if stage_int == 3 and stage_sublabel in ("topless", "bottomless"):
        return f"STAGE 3 HALF-NUDE ({stage_sublabel.upper()} — keep that half completely bare!)"
    return base


_LOCATION_INTERIOR_CUES: List[Tuple[str, re.Pattern[str]]] = [
    ("tent", re.compile(r"เต็นท์|\bcanvas\s+tent\b|\binside\s+(?:a|the)\s+(?:dim\w*\s+)?tent\b", re.IGNORECASE)),
    ("truck_bed", re.compile(r"ท้ายรถกระบะ|เบาะรถกระบะ|\bpickup\s+truck\b|\btruck(?:'s)?\s+(?:cargo\s+)?bed\b", re.IGNORECASE)),
    ("bedroom", re.compile(r"ห้องนอน|\bbedroom\b|\bon\s+the\s+bed\b", re.IGNORECASE)),
    ("bathroom", re.compile(r"ห้องน้ำ|\bbathroom\b|\bshower\b", re.IGNORECASE)),
    ("car", re.compile(r"ในรถ|เบาะหลัง|\bback\s*seat\b|\binside\s+the\s+car\b", re.IGNORECASE)),
]


def _detect_interior_tag(text: str) -> str:
    t = str(text or "")
    for key, pat in _LOCATION_INTERIOR_CUES:
        if pat.search(t):
            return key
    return ""


SLEEPING_BEAT_RE = re.compile(
    r"นอนหลับ|สลบ|หมดสติ|หลับใหล|หลับไหล|ผล็อยหลับ|ยังหลับ|หลับลึก|หลับอยู่|หลับสนิท|เคลิ้มหลับ|นิทรา|สิ้นสติ|ไร้สติ|หลับไป",
    re.IGNORECASE,
)
EYES_CLOSED_BEAT_RE = re.compile(r"หลับตา", re.IGNORECASE)
WAKING_BEAT_RE = re.compile(
    r"ตื่นขึ้น|ตื่นมา|ตื่นก่อน|ตื่นแล้ว|สะดุ้งตื่น|ลืมตา|เริ่มรู้สึกตัว|รู้สึกตัว|ได้สติ|ฟื้น(?:ขึ้น|ตัว|คืนสติ)|เบิกตากว้าง",
    re.IGNORECASE,
)
EYES_CLOSED_PROMPT_RE = re.compile(
    r"\b(?:eyes?\s+(?:are\s+|remain\s+)?(?:tightly\s+|gently\s+|peacefully\s+|completely\s+|shut\s+)?closed|"
    r"eyelids?\s+(?:are\s+)?closed|eyes?\s+shut|fast\s+asleep|deeply\s+asleep|unconscious)\b",
    re.IGNORECASE,
)
SLEEPING_PROMPT_RE = re.compile(
    r"\b(?:eyes?\s+(?:are\s+|remain\s+)?(?:tightly\s+|gently\s+|peacefully\s+|completely\s+)?(?:closed|shut)|"
    r"eyelids?\s+(?:are\s+)?(?:closed|shut)|fast\s+asleep|deeply\s+asleep|in\s+deep\s+sleep|"
    r"unconscious|unresponsive|passed\s+out|drug-induced\s+haze|drugged\s+sleep)\b",
    re.IGNORECASE,
)
WAKING_PROMPT_RE = re.compile(
    r"\b(?:wakes?\s+up|waking\s+up|opens?\s+(?:her|his|their)\s+eyes|"
    r"eyes?\s+(?:are\s+)?(?:wide\s+open|wide\s+with\s+(?:terror|shock|panic|fear|surprise)|open\s+wide|flutter\s+open|snap\s+open)|"
    r"pupils?\s+dilated|regains?\s+consciousness|conscious\s+and\s+alert)\b",
    re.IGNORECASE,
)
SEATED_SURFACE_RE = re.compile(
    r"\b(?:sits?|seated|sitting)\b.{0,90}\b(?:dining\s+table|conference\s+table|wooden\s+table|office\s+desk|executive\s+desk|desk|counter|back\s+seat|rear\s+seat|driver'?s\s+seat|passenger\s+seat)\b",
    re.IGNORECASE,
)
HIDDEN_FOOTWEAR_RE = re.compile(
    r",?\s*(?:with\s+)?(?:closed-toe\s+)?(?:navy|black|white|brown|grey|beige)?\s*"
    r"(?:pumps|high\s+heels|low\s+heels|velcro\s+canvas\s+shoes|canvas\s+shoes|low-top\s+sneakers|sneakers|slip-on\s+flats|flip-flops)\b"
    r"|,?\s*\bwhite\s+ankle\s+socks\b",
    re.IGNORECASE,
)
_EXPLICIT_GAZE_OR_PROFILE_RE = re.compile(
    r"\b(?:looking\s+(?:down|up|away|at|toward|across|out|sideways|over|into|back|past|off[- ]?frame|ahead|forward\s+into|out\s+of\s+the\s+window|through\s+the)|"
    r"gazing\s+(?:at|toward|down|up|away|out|sideways|across|into|off[- ]?frame|ahead|through\s+the)|"
    r"staring\s+(?:at|down|into|toward|away|off[- ]?frame|across|ahead|through\s+the)|"
    r"glancing\s+(?:at|toward|down|away|sideways|over|off[- ]?frame|across|ahead|through\s+the)|"
    r"peering\s+(?:at|into|through|down)|watching\s+|"
    r"eyes?\s+(?:are\s+)?(?:fixed|cast|directed|turned|lowered|averted|closed|shut|squeezed|heavy|half[- ]?closed|half[- ]?shut|partially[- ]?closed|narrowed|focused\s+on|locked\s+on|shifting|roaming|scanning|following|glancing|watching|downcast|dart)|"
    r"gaze\s+(?:fixed|directed|locked|averted|turned|drifting|resting|cast|lowered|focused|trained|shifted)|"
    r"side[\s-]profile|three[\s-]quarter(?:\s+(?:profile|view|angle))?|profile\s+(?:shot|view|angle)|"
    r"head\s+(?:angled|cocked|craned|turned|tilted|bowed|lowered|buried)|"
    r"facing\s+(?:each\s+other|away|toward\s+(?:the\s+)?(?:wall|window|door|bed|table|floor|him|her))|"
    r"over-the-shoulder|from\s+behind|asleep|unconscious)\b",
    re.IGNORECASE,
)


def _infer_gender_pronoun(char_obj: Optional[Dict[str, Any]]) -> str:
    if not char_obj:
        return "their"
    txt = f"{char_obj.get('visual_anchor_en') or ''} {char_obj.get('description_th') or ''}".lower()
    if re.search(r"\b(?:female|woman|girl|mother|lady|wife|sister|daughter)\b|หญิง|สาว|แม่|ผู้หญิง|เด็กหญิง", txt):
        return "her"
    if re.search(r"\b(?:male|man|boy|husband|father|brother|son)\b|ชาย|หนุ่ม|พ่อ|ผู้ชาย|เด็กชาย", txt):
        return "his"
    return "their"


def _shot_mentioned_char_ids(shot: Dict[str, Any], valid_char_ids: Optional[set[str]] = None) -> List[str]:
    ordered: List[str] = []
    seen: set[str] = set()
    for c in (shot.get("character_ids") or []):
        cs = str(c).strip()
        if cs and (valid_char_ids is None or cs in valid_char_ids) and cs not in seen:
            ordered.append(cs)
            seen.add(cs)
    kp = str(shot.get("keyframe_prompt_en") or "")
    for m in re.finditer(r"\[(char_[a-z0-9_]+)\]", kp, re.IGNORECASE):
        cs = m.group(1)
        if (valid_char_ids is None or cs in valid_char_ids) and cs not in seen:
            ordered.append(cs)
            seen.add(cs)
    return ordered


def infer_sleeping_chars_across_shots(
    shots: List[Dict[str, Any]],
    char_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[int, set[str]]:
    """Track per-character sleep/unconscious state across sequential shots.

    Returns {shot_id: set(char_ids currently asleep/unconscious/eyes-closed in that shot)}.
    """
    valid_cids = set(char_map.keys()) if char_map else None
    sorted_shots = sorted(shots, key=lambda s: int(s.get("shot_id", 0) or 0))
    active_sleep: Dict[str, Tuple[str, int]] = {}  # cid -> (location_id, chapter_index)
    result: Dict[int, set[str]] = {}

    for shot in sorted_shots:
        sid = int(shot.get("shot_id", 0) or 0)
        loc_id = str(shot.get("location_id") or "").strip()
        ch_idx = int(shot.get("chapter_index") or 0)
        cont = str(shot.get("continuity_mode") or "new_cut").strip().lower()
        kp = str(shot.get("keyframe_prompt_en") or "").strip()
        bt = str(shot.get("thai_story_beat") or "").strip()
        dl = str(shot.get("dialogue_or_narration_th") or "").strip()
        beat_all = f"{bt} {dl}".strip()

        visible_cids = _shot_mentioned_char_ids(shot, valid_char_ids=valid_cids)
        explicit_states = shot.get("character_states") if isinstance(shot.get("character_states"), dict) else {}

        explicit_awake: set[str] = set()
        explicit_asleep: set[str] = set()
        for cid_raw, st_val in explicit_states.items():
            cid = str(cid_raw).strip()
            if not cid or (valid_cids is not None and cid not in valid_cids):
                continue
            if isinstance(st_val, dict):
                cons = str(st_val.get("consciousness") or "").strip().lower()
                eyes = str(st_val.get("eyes") or "").strip().lower()
                if cons in ("asleep", "unconscious"):
                    explicit_asleep.add(cid)
                    active_sleep[cid] = (loc_id, ch_idx)
                elif cons == "awake":
                    explicit_awake.add(cid)
                    active_sleep.pop(cid, None)

        # Evaluate carry-over & waking transitions for currently sleeping characters
        for cid in list(active_sleep.keys()):
            if cid in explicit_asleep:
                continue
            prev_loc, prev_ch = active_sleep[cid]
            if cont == "new_cut" and ((loc_id and prev_loc and loc_id != prev_loc) or (ch_idx and prev_ch and ch_idx != prev_ch)):
                active_sleep.pop(cid, None)
                continue

            clause = _extract_char_prompt_clause(kp, cid)
            inspect_kp = clause if clause else (kp if len(visible_cids) <= 1 else "")
            if inspect_kp and WAKING_PROMPT_RE.search(inspect_kp):
                active_sleep.pop(cid, None)
                continue

            if beat_all and WAKING_BEAT_RE.search(beat_all):
                if len(visible_cids) <= 1:
                    active_sleep.pop(cid, None)
                    continue
                c_obj = (char_map or {}).get(cid, {})
                names = [str(c_obj.get("name") or "").strip()] + [str(a).strip() for a in (c_obj.get("aliases") or []) if str(a).strip()]
                if any(n and n in beat_all for n in names):
                    active_sleep.pop(cid, None)
                    continue

            active_sleep[cid] = (loc_id, ch_idx)

        # Detect newly falling asleep in this shot
        for cid in visible_cids:
            if cid in explicit_awake or cid in active_sleep:
                continue
            clause = _extract_char_prompt_clause(kp, cid)
            inspect_kp = clause if clause else (kp if len(visible_cids) == 1 else "")
            if inspect_kp and SLEEPING_PROMPT_RE.search(inspect_kp) and not WAKING_PROMPT_RE.search(inspect_kp):
                active_sleep[cid] = (loc_id, ch_idx)

        if beat_all and SLEEPING_BEAT_RE.search(beat_all) and not WAKING_BEAT_RE.search(beat_all):
            candidates = [c for c in visible_cids if c not in explicit_awake]
            if len(candidates) == 1:
                cid0 = candidates[0]
                clause0 = _extract_char_prompt_clause(kp, cid0) or kp
                if not WAKING_PROMPT_RE.search(clause0):
                    active_sleep[cid0] = (loc_id, ch_idx)
            elif len(candidates) >= 2:
                # Score which character is the sleeping one so we never mark the standing/awake actor asleep
                best_cid: Optional[str] = None
                best_score = 0
                sleep_matches = list(SLEEPING_BEAT_RE.finditer(beat_all))
                sleep_pos = sleep_matches[0].start() if sleep_matches else -1
                for cid in candidates:
                    score = 0
                    clause = _extract_char_prompt_clause(kp, cid)
                    if clause:
                        if SLEEPING_PROMPT_RE.search(clause):
                            score += 10
                        elif re.search(r"\b(?:lies?|lying|asleep|bed|pillow|motionless)\b", clause, re.IGNORECASE):
                            score += 4
                        if re.search(r"\b(?:stands?|standing|kneels?|kneeling|leans?|leaning|grabs?|grabbing|looks?\s+down|watches?|watching)\b", clause, re.IGNORECASE):
                            score -= 5
                    c_obj = (char_map or {}).get(cid, {})
                    names = [str(c_obj.get("name") or "").strip()] + [str(a).strip() for a in (c_obj.get("aliases") or []) if str(a).strip()]
                    if sleep_pos >= 0:
                        before_sleep = beat_all[max(0, sleep_pos - 45) : sleep_pos + 15]
                        if any(n and n in before_sleep for n in names):
                            score += 6
                    if score > best_score:
                        best_score = score
                        best_cid = cid
                if best_cid:
                    active_sleep[best_cid] = (loc_id, ch_idx)

        result[sid] = {cid for cid in visible_cids if cid in active_sleep}

    return result


def _levenshtein_bounded(a: str, b: str, limit: int = 2) -> int:
    if a == b:
        return 0
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        cur = [i]
        row_min = i
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            val = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            cur.append(val)
            if val < row_min:
                row_min = val
        if row_min > limit:
            return limit + 1
        prev = cur
    return prev[-1]


def _repair_corrupted_char_tags(kp: str, char_map: Dict[str, Dict[str, Any]]) -> str:
    """Repair unambiguous LLM typos inside [char_...] tags (e.g. [char_2int_2f59f3] -> [char_2f59f3])."""
    if not kp or not char_map:
        return kp
    valid_ids = {str(k) for k in char_map.keys() if str(k)}
    valid_lower = {v.lower(): v for v in valid_ids}
    suffix_map: Dict[str, str] = {}
    for vid in valid_ids:
        parts = vid.split("_", 1)
        if len(parts) == 2 and len(parts[1]) >= 4:
            suffix_map[parts[1].lower()] = vid

    def _repl(m: re.Match[str]) -> str:
        raw_tag = m.group(1)
        low = raw_tag.lower()
        if low in valid_lower:
            return f"[{valid_lower[low]}]"
        # 1. Contains a full valid ID or suffix verbatim (e.g. char_2int_2f59f3)
        sub_hits = [vid for vid in valid_ids if vid.lower() in low]
        if len(sub_hits) == 1:
            return f"[{sub_hits[0]}]"
        suf_hits = [vid for suf, vid in suffix_map.items() if len(suf) >= 5 and suf in low]
        if len(suf_hits) == 1:
            return f"[{suf_hits[0]}]"
        # 2. Unique Levenshtein distance <= 2 on suffix (e.g. char_2f5ym3 -> char_2f59f3, char_cd3lag6 -> char_cd3356)
        raw_suf = low.split("_", 1)[1] if "_" in low else low
        if len(raw_suf) >= 5:
            scored: List[Tuple[int, str]] = []
            for suf, vid in suffix_map.items():
                d = _levenshtein_bounded(raw_suf, suf, limit=2)
                if d <= 2:
                    scored.append((d, vid))
            if scored:
                scored.sort(key=lambda x: x[0])
                if len(scored) == 1 or scored[0][0] < scored[1][0]:
                    return f"[{scored[0][1]}]"
        return m.group(0)

    return re.sub(r"\[(char_[a-z0-9_]+)\]", _repl, kp, flags=re.IGNORECASE)


_LEAKED_SECTION_HEADER_RE = re.compile(
    r"\[(?:camera\s*&\s*composition|foreground(?:\s+left/right|\s+left|\s+right)?|"
    r"midground(?:\s+left/center/right|\s+left|\s+center|\s+right)?|"
    r"background(?:\s*&\s*extras)?|lighting(?:\s*&\s*atmosphere)?)\]\s*[:\-–—]?\s*",
    re.IGNORECASE,
)
_OBJ_PREP_BEFORE_TAG_RE = re.compile(
    r"\b(?:of|behind|beside|toward|towards|with|to|at|from|for|over|past|near|against|around|"
    r"under|above|between|onto|into|on|in|by|watching|facing|holding|hugging|kissing|touching|"
    r"grabbing|pulling|pushing|approaching|following|caressing|gripping|carrying)\s+$",
    re.IGNORECASE,
)
_PLACEHOLDER_PROSE_MAP: Dict[str, str] = {
    "villager": "an out-of-focus local villager",
    "extra": "an out-of-focus bystander",
    "bystander": "an out-of-focus bystander",
    "onlooker": "an out-of-focus onlooker",
    "stranger": "a blurred passerby",
    "neighbor": "a blurred neighbor",
    "neighbour": "a blurred neighbor",
    "crowd": "an out-of-focus crowd",
    "student": "an out-of-focus student",
    "patron": "a blurred patron",
    "guest": "a blurred guest",
    "customer": "a blurred customer",
    "worker": "an out-of-focus worker",
    "guard": "an out-of-focus guard",
    "staff": "an out-of-focus staff member",
    "pedestrian": "a blurred passerby",
    "local": "an out-of-focus local",
    "man": "an out-of-focus man",
    "boy": "an out-of-focus boy",
    "woman": "an out-of-focus woman",
    "girl": "an out-of-focus girl",
}


def _replace_placeholder_entity_tags(kp: str) -> str:
    """Replace invented non-bible bracket tags like [villager_1] with anonymous prose."""
    def _repl_fake(m: re.Match[str]) -> str:
        raw = m.group(0).strip("[]{} ")
        stem = re.sub(r"_?\d+$", "", raw).lower()
        return _PLACEHOLDER_PROSE_MAP.get(stem, "an out-of-focus background figure")

    out = _FAKE_ENTITY_TAG_RE.sub(_repl_fake, kp)
    out = re.sub(r"\b(?:a|an)\s+(an?\s+out-of-focus|a\s+blurred)\b", r"\1", out, flags=re.IGNORECASE)
    out = re.sub(r"\bthe\s+(?:an?\s+)(out-of-focus|blurred)\b", r"the \1", out, flags=re.IGNORECASE)
    return out


def _deduplicate_char_tags(kp: str, char_map: Optional[Dict[str, Dict[str, Any]]] = None) -> str:
    """Keep only the 1st occurrence of each [char_id] tag; rewrite 2nd+ mentions to natural pronouns."""
    if not kp:
        return ""
    seen: set[str] = set()
    out_parts: List[str] = []
    pos = 0
    tag_re = re.compile(r"\[(char_[a-z0-9_]+)\]", re.IGNORECASE)
    n_len = len(kp)

    for m in tag_re.finditer(kp):
        cid = m.group(1)
        cid_low = cid.lower()
        start = m.start()
        end = m.end()
        if start < pos:
            continue
        out_parts.append(kp[pos:start])
        if cid_low not in seen:
            seen.add(cid_low)
            out_parts.append(m.group(0))
            pos = end
            continue

        c_obj = (char_map or {}).get(cid)
        if c_obj is None and char_map:
            for k, v in char_map.items():
                if k.lower() == cid_low:
                    c_obj = v
                    break
        if c_obj and _is_female_char_obj(c_obj):
            subj, obj, poss = "she", "her", "her"
        else:
            pron = _infer_gender_pronoun(c_obj)
            if pron == "her":
                subj, obj, poss = "she", "her", "her"
            elif pron == "his":
                subj, obj, poss = "he", "him", "his"
            else:
                subj, obj, poss = "they", "them", "their"

        before_txt = "".join(out_parts)
        at_sent_start = (not before_txt.strip()) or bool(re.search(r"(?:[.!?:]|\n)\s*$", before_txt))
        after_txt = kp[end:min(n_len, end + 24)]

        m_poss = re.match(r"^(?:'s|’s)\b", after_txt, re.IGNORECASE)
        m_noun = re.match(r"^\s+(woman|girl|man|boy)\b", after_txt, re.IGNORECASE)
        if m_poss:
            rep = poss.capitalize() if at_sent_start else poss
            out_parts.append(rep)
            pos = end + m_poss.end()
        elif m_noun:
            noun = m_noun.group(1).lower()
            rep = f"The {noun}" if at_sent_start else f"the {noun}"
            out_parts.append(rep)
            pos = end + m_noun.end()
        elif _OBJ_PREP_BEFORE_TAG_RE.search(before_txt[-36:]):
            rep = obj.capitalize() if at_sent_start else obj
            out_parts.append(rep)
            pos = end
        else:
            rep = subj.capitalize() if at_sent_start else subj
            out_parts.append(rep)
            pos = end

    out_parts.append(kp[pos:])
    return "".join(out_parts)


def sanitize_shot_prompt_deterministic(
    keyframe_prompt_en: str,
    thai_story_beat: str = "",
    dialogue_th: str = "",
    sleeping_char_ids: Optional[set[str]] = None,
    char_map: Optional[Dict[str, Dict[str, Any]]] = None,
    deduplicate_tags: bool = True,
    strip_headers: bool = True,
) -> str:
    """Apply safe, zero-cost deterministic fixes to prevent recurring diffusion & Qwen-Image defects."""
    kp = (keyframe_prompt_en or "").strip()
    if not kp:
        return ""

    # 1. Repair corrupted [char_id] tags, strip leaked section headers, replace fake entity tags,
    #    deduplicate repeated [char_id] tags, strip unclosed trailing bracket tags, leaked Thai & ambiguous footwear
    if char_map:
        kp = _repair_corrupted_char_tags(kp, char_map)
    if strip_headers:
        kp = _LEAKED_SECTION_HEADER_RE.sub("", kp)
    kp = _replace_placeholder_entity_tags(kp)
    if deduplicate_tags:
        kp = _deduplicate_char_tags(kp, char_map)
    kp = re.sub(r"\[char_[a-z0-9_]*$", "", kp, flags=re.IGNORECASE).strip()
    kp = re.sub(r"[\u0E00-\u0E7F]+", "", kp)
    kp = re.sub(r"\b(?:rubber\s+)?thong\s+sandals\b", "flip-flop sandals", kp, flags=re.IGNORECASE)

    # 2. Prevent 'reddish-brown eyes' from bleeding auburn/red dye into black hair
    kp = re.sub(
        r"\breddish-brown\s+eyes\b",
        "dark brown eyes with faintly red-rimmed eyelids",
        kp,
        flags=re.IGNORECASE,
    )

    # 3. Fix twisted-ankle trigger ('bare feet tucked beneath her/him')
    kp = re.sub(
        r"\bbare\s+feet\s+tucked\s+beneath\s+(?:her|him)(?:\s+on\s+the\s+sofa(?:\s+cushion)?)?\b",
        "legs resting naturally",
        kp,
        flags=re.IGNORECASE,
    )

    # 4. Seated-at-table/car lower-body occlusion: strip hidden footwear so model doesn't clip body through table
    if SEATED_SURFACE_RE.search(kp):
        # Only strip footwear inside clauses of seated characters (avoid stripping standing characters' shoes)
        sentences = re.split(r"(?<=[.!?])\s+", kp)
        cleaned_sentences: List[str] = []
        for sent in sentences:
            if re.search(r"\b(?:sits?|seated|sitting)\b", sent, re.IGNORECASE) and not re.search(
                r"\b(?:stands?|standing)\b", sent, re.IGNORECASE
            ):
                sent = HIDDEN_FOOTWEAR_RE.sub("", sent)
                sent = re.sub(r"\s+,", ",", sent)
                sent = re.sub(r",\s*,+", ",", sent)
                sent = re.sub(r",\s*\.", ".", sent)
            cleaned_sentences.append(sent.strip())
        kp = " ".join(s for s in cleaned_sentences if s)

    # 5. Sleeping / Eyes-Closed Lock:
    # Prefer cross-shot sleeping_char_ids when provided so sleeping persists across consecutive shots even if beat omits "หลับ".
    if sleeping_char_ids:
        for cid in sorted(sleeping_char_ids):
            clause = _extract_char_prompt_clause(kp, cid)
            if not clause:
                continue
            if EYES_CLOSED_PROMPT_RE.search(clause):
                continue
            pron = _infer_gender_pronoun((char_map or {}).get(cid))
            sleep_phrase = f", {pron} eyes completely closed and eyelids shut in deep unconscious sleep"
            m_tag = re.search(rf"\[{re.escape(cid)}\]", kp, re.IGNORECASE)
            if not m_tag:
                continue
            after_start = m_tag.end()
            # Insert right before the first sentence boundary inside this character's clause
            next_tag_m = re.search(r"\[char_[a-z0-9_]+\]", kp[after_start:], re.IGNORECASE)
            clause_end = after_start + next_tag_m.start() if next_tag_m else len(kp)
            sent_end_m = re.search(r"[.!?](?=\s|$)", kp[after_start:clause_end])
            if sent_end_m:
                ins_pos = after_start + sent_end_m.start()
                kp = kp[:ins_pos] + sleep_phrase + kp[ins_pos:]
            elif next_tag_m:
                # Another [char_id] appears later in the same sentence (e.g. "...pulled back by a [char_b]").
                # Insert right after [cid] (and any immediate parenthetical alias) so we never split mid-phrase.
                alias_m = re.match(r"^\s*\([^)]{1,40}\)", kp[after_start:clause_end])
                ins_pos = after_start + (alias_m.end() if alias_m else 0)
                kp = kp[:ins_pos].rstrip(" ,") + f", with {pron} eyes completely closed," + (" " + kp[ins_pos:].lstrip(" ,") if ins_pos < len(kp) else "")
            else:
                kp = kp[:clause_end].rstrip(" ,") + sleep_phrase + "."
    else:
        beat_all = f"{thai_story_beat or ''} {dialogue_th or ''}"
        if SLEEPING_BEAT_RE.search(beat_all) and not WAKING_BEAT_RE.search(beat_all):
            if not EYES_CLOSED_PROMPT_RE.search(kp):
                # Avoid contradicting if another character is awake by scoping cleanly to sleeping/lying subject or prefix
                if re.search(r"\b(?:lies?|lying)\b", kp, re.IGNORECASE):
                    kp = re.sub(
                        r"(\b(?:lies?|lying)\b[^.!?]{0,90})",
                        r"\1 with eyes completely closed",
                        kp,
                        count=1,
                        flags=re.IGNORECASE,
                    )
                else:
                    kp = "Eyes tightly closed in stillness. " + kp
        elif EYES_CLOSED_BEAT_RE.search(beat_all) and not WAKING_BEAT_RE.search(beat_all):
            if not EYES_CLOSED_PROMPT_RE.search(kp):
                kp = "Eyes gently closed. " + kp

    kp = re.sub(r"\s{2,}", " ", kp).replace(" ,", ",").strip()
    return kp


def infer_framing_focus(shot: Dict[str, Any]) -> str:
    """Resolve or infer framing_focus ('full_scene' | 'face_ecu' | 'body_detail' | 'object_atmosphere')."""
    explicit = str(shot.get("framing_focus") or "").strip().lower()
    if explicit in VALID_FRAMING_FOCUSES:
        return explicit

    st = str(shot.get("shot_type") or "").strip()
    kp = str(shot.get("keyframe_prompt_en") or "").strip()
    cids = shot.get("character_ids")

    if (isinstance(cids, list) and len(cids) == 0) or re.search(
        r"\b(?:symbolic\s+insert|object\s+insert|atmosphere\s+cutaway|environment\s+cutaway|still\s+life)\b",
        st,
        re.IGNORECASE,
    ):
        return "object_atmosphere"

    head_ctx = f"{st} {kp[:140]}"
    if re.search(r"\b(?:macro\s+body\s+detail|body\s+detail|hand\s+detail|limb\s+detail)\b", st, re.IGNORECASE):
        return "body_detail"
    if re.search(r"\b(?:extreme\s+close-?up|ecu|macro|tight\s+detail|tight\s+close-?up)\b", head_ctx, re.IGNORECASE):
        if re.search(r"\b(?:face\s+(?:and\s+head\s+)?(?:intentionally\s+)?cropped\s+out|head\s+cropped\s+out|hands?\s+only|fingers?\s+only)\b", kp, re.IGNORECASE):
            return "body_detail"
        if re.search(
            r"\b(?:fingers?|fingertips?|knuckles?|hands?|wrists?|forearms?|arms?|elbows?|legs?|calves|knees?|ankles?|feet|bare\s+feet|toes|collarbone|nape|neck|shoulders?|waist|hips?|skin\s+detail)\b",
            kp[:220],
            re.IGNORECASE,
        ) and not re.search(
            r"\b(?:full\s+face|facial\s+expression|eyes?\s+(?:wide|gaze|look)|smiling\s+face)\b",
            kp[:220],
            re.IGNORECASE,
        ):
            return "body_detail"
        if re.search(r"\b(?:extreme\s+close-?up|ecu)\b", st, re.IGNORECASE) or re.search(
            r"\b(?:eyes?|eyelashes|pupils?|iris|tears?|lips?|mouth|jawline|cheekbone)\b",
            kp[:220],
            re.IGNORECASE,
        ):
            return "face_ecu"

    return "full_scene"


def audit_shot_physics(
    shot: Dict[str, Any],
    valid_char_ids: Optional[set[str]] = None,
    sleeping_char_ids: Optional[set[str]] = None,
    char_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> List[Tuple[str, str]]:
    """Deterministic 3D physics, line-of-sight, anatomy & tag validator.

    Returns list of (code, human_fix_instruction) tuples. Empty list = clean shot!
    """
    issues: List[Tuple[str, str]] = []
    kp = str(shot.get("keyframe_prompt_en") or "").strip()
    bt = str(shot.get("thai_story_beat") or "").strip()
    dl = str(shot.get("dialogue_or_narration_th") or "").strip()
    st = str(shot.get("shot_type") or "").strip()
    ca = str(shot.get("camera_angle") or "").strip()
    framing_focus = infer_framing_focus(shot)
    raw_cids = [str(c) for c in (shot.get("character_ids") or [])]
    cids = [c for c in raw_cids if (valid_char_ids is None or c in valid_char_ids)]

    # 1. Basic structural integrity (empty, truncated, Thai leak, repetition)
    min_len = 45 if framing_focus in ("body_detail", "face_ecu", "object_atmosphere") else 60
    if len(kp) < min_len:
        issues.append(("empty_or_short", "Write a complete English keyframe_prompt_en (70-130 words for ECU/detail/insert, 95-175 words for full_scene)."))
        return issues
    if re.search(r"\[char_[a-z0-9_]*$", kp, re.IGNORECASE) or kp[-1] not in ".!?'\"":
        issues.append(("truncated_prompt", "Complete the truncated sentence cleanly ending with a period."))
    if re.search(r"[\u0E00-\u0E7F]", kp):
        issues.append(("thai_leak", "Remove all Thai characters from keyframe_prompt_en; use English only."))
    if re.search(r"(\b\w+\b)(?:\s+\1){5,}", bt, re.IGNORECASE) or re.search(r"(\b\w+\b)(?:\s+\1){5,}", kp, re.IGNORECASE):
        issues.append(("repetition_loop", "Eliminate repeated word loops."))
    if re.search(r"([\u0E00-\u0E7F]{1,5})(?:.{0,3}\1){4,}", f"{bt} {dl}"):
        issues.append(("thai_gibberish_loop", "Remove garbled repeating Thai character loops from thai_story_beat / dialogue_or_narration_th."))

    # 2. Exact 1-to-1 [char_id] tag hygiene & bidirectional character_ids sync
    for cid in cids:
        cnt = len(re.findall(rf"\[{re.escape(cid)}\]", kp, re.IGNORECASE))
        if cnt == 0:
            issues.append(
                (
                    f"missing_tag:{cid}",
                    f"Either include [{cid}] once in keyframe_prompt_en or remove {cid} from character_ids if off-screen.",
                )
            )
        elif cnt > 1:
            issues.append(
                (
                    f"duplicate_tag:{cid}",
                    f"Tag [{cid}] ONLY ONCE at introduction (never repeat [{cid}] multiple times).",
                )
            )
    if framing_focus != "object_atmosphere":
        tagged_in_kp = list(dict.fromkeys(re.findall(r"\[(char_[a-z0-9_]+)\]", kp, re.IGNORECASE)))
        for t_cid in tagged_in_kp:
            if (valid_char_ids is None or t_cid in valid_char_ids) and t_cid not in cids:
                issues.append(
                    (
                        f"unlisted_tagged_char:{t_cid}",
                        f"[{t_cid}] appears in keyframe_prompt_en so add {t_cid} to character_ids (or remove [{t_cid}] if off-screen).",
                    )
                )

    # 2B. Single Frozen Moment (reject sequential multi-moment narration inside one still image)
    if re.search(
        r"\b(?:the\s+scene\s+ends\s+with|moments?\s+later|seconds?\s+later|afterwards|finally\s+collapsing|"
        r"then\s+(?:collapses?|stands?\s+up|walks?\s+away|sits?\s+down|leaves?|pulls?\s+out))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "multi_moment_action_chain",
                "Depict ONE single frozen physical instant in keyframe_prompt_en — remove sequential time-jump narration ('the scene ends with...', 'moments later', 'then collapses').",
            )
        )

    # 2C. Reject invented non-character bracket placeholder tags like [villager_1], [extra_2], [bystander_1]
    fake_tags = _FAKE_ENTITY_TAG_RE.findall(kp)
    if fake_tags:
        uniq_fake = list(dict.fromkeys(fake_tags))[:4]
        issues.append(
            (
                "invalid_placeholder_tag",
                f"Remove invented placeholder bracket tag(s) ({', '.join(uniq_fake)}) — ONLY valid character_ids from the bible may use [char_id]. Describe unnamed extras in plain anonymous prose (e.g., 'an out-of-focus cluster of two villagers', 'blurred silhouettes of neighbors').",
            )
        )

    # 3. Sleeping / Unconscious Eyes-Closed Lock (supports cross-shot carry-over; skips when eyes are out of frame)
    beat_all = f"{bt} {dl}"
    if framing_focus not in ("body_detail", "object_atmosphere"):
        if sleeping_char_ids:
            all_visible = list(dict.fromkeys(cids + re.findall(r"\[(char_[a-z0-9_]+)\]", kp, re.IGNORECASE)))
            for s_cid in sorted(sleeping_char_ids):
                if s_cid not in all_visible:
                    continue
                clause = _extract_char_prompt_clause(kp, s_cid)
                inspect_txt = clause if clause else (kp if len(all_visible) <= 1 else "")
                if inspect_txt and not WAKING_PROMPT_RE.search(inspect_txt) and not EYES_CLOSED_PROMPT_RE.search(inspect_txt):
                    issues.append(
                        (
                            f"missing_eyes_closed:{s_cid}",
                            f"[{s_cid}] is still sleeping/unconscious from the story continuity — explicitly write 'eyes completely closed' for [{s_cid}].",
                        )
                    )
        elif SLEEPING_BEAT_RE.search(beat_all) and not WAKING_BEAT_RE.search(beat_all):
            if not EYES_CLOSED_PROMPT_RE.search(kp):
                issues.append(
                    (
                        "missing_eyes_closed",
                        "The Thai beat says the character is sleeping/unconscious/eyes closed — explicitly write 'eyes completely closed' for that character.",
                    )
                )

    # 4. Impossible 3D Car / 4-Wheel Cabin Geometry & Car<->Motorcycle Cross-Contamination Check
    # Strictly exclude motorcycle shots so motorcycle "rear seat" never triggers car-cabin rules.
    _kp_has_moto_anchor = bool(_RULE_TRIG_MOTORCYCLE_RE.search(kp))
    _beat_has_car, _beat_has_moto = _detect_vehicle_modes(f"{bt} {str(shot.get('title') or '')}")
    is_car_shot = (
        bool(
            re.search(
                r"\b(?:sedan|suv|van|taxi|cab|car\s+interior|car\s+cabin|car\s+door|car\s+window|car\s+seat|"
                r"driver'?s\s+seat|front\s+passenger\s+seat|steering\s+wheel|dashboard|windshield|rearview\s+mirror)\b",
                kp,
                re.IGNORECASE,
            )
        )
        or (
            not _kp_has_moto_anchor
            and not _beat_has_moto
            and bool(re.search(r"\b(?:back\s+seat|rear\s+seat)\b", kp, re.IGNORECASE))
        )
    )
    if is_car_shot and not (_kp_has_moto_anchor and _beat_has_moto and not _beat_has_car):
        driver_from_behind = bool(
            re.search(
                r"(?:from\s+behind|behind[- ]left)[^.]{0,120}driver'?s\s+seat|driver'?s\s+seat[^.]{0,120}(?:from\s+behind|behind[- ]left)",
                kp,
                re.IGNORECASE,
            )
        )
        rear_passenger_front = bool(
            re.search(
                r"(?:back\s+seat|rear\s+(?:leather\s+|passenger\s+)?seat)[^.]{0,220}\b(?:expression|gazing|looking\s+out|eyes|lips|face|cheek)\b",
                kp,
                re.IGNORECASE,
            )
        )
        if driver_from_behind and rear_passenger_front:
            issues.append(
                (
                    "impossible_car_face_to_face",
                    "Use a Front Dashboard angle looking straight back into the cabin so front driver & rear passenger BOTH face forward in the same direction (never driver-from-behind + rear-passenger-front).",
                )
            )
        if re.search(
            r"rearview\s+mirror[^.]{0,80}behind\s+(?:him|her|them)|behind\s+(?:him|her|them)[^.]{0,80}rearview\s+mirror",
            kp,
            re.IGNORECASE,
        ):
            issues.append(
                (
                    "impossible_mirror_behind_passenger",
                    "Remove rearview mirror behind a back-seat passenger (rearview mirror is only at the front windshield).",
                )
            )
        if re.search(r"rearview\s+mirror\s+reflection", kp, re.IGNORECASE) and re.search(
            r"steering\s+wheel", kp, re.IGNORECASE
        ):
            issues.append(
                (
                    "impossible_mirror_driver_clone",
                    "Never describe the driver BOTH inside a rearview mirror reflection AND holding the steering wheel — use a Front Dashboard angle looking back into both rows.",
                )
            )
        if re.search(r"from\s+inside[^.]{0,80}(?:back|rear)\s+seat[^.]{0,80}open\s+rear\s+door", kp, re.IGNORECASE):
            issues.append(
                (
                    "impossible_inside_out_car_door",
                    "Shoot from OUTSIDE the parked car beside the lowered window or open door instead of from inside the back seat looking outward through an open door.",
                )
            )

    # 4B. Strict Car <-> Motorcycle Cross-Contamination Guard
    if _beat_has_car and not _beat_has_moto:
        if re.search(
            r"\b(?:handlebars?|pillion(?:\s+seat)?|sidesaddle|side[- ]saddle|footpegs?|kickstand)\b|"
            r"\[char_[a-z0-9_]+\][^.\n]{0,120}\b(?:riding|rides?|straddling|seated\s+on)\s+(?:a\s+|the\s+)?(?:motorcycle|motorbike|scooter|moped|vespa)\b",
            kp,
            re.IGNORECASE,
        ):
            issues.append(
                (
                    "car_motorcycle_mix_in_car_shot",
                    "CAR vs MOTORCYCLE MIX-UP: This story beat takes place in/with a 4-WHEEL CAR, NOT a motorcycle! Remove ALL motorcycle terms (`handlebars`, `pillion`, `sidesaddle`, `footpegs`, `motorcycle`/`scooter`) and stage the scene strictly inside/beside an enclosed 4-wheel car cabin (roof, car doors, side windows, dashboard, steering wheel, forward-facing car seats).",
                )
            )
    elif _beat_has_moto and not _beat_has_car:
        if re.search(
            r"\b(?:steering\s+wheel|dashboard|windshield|windscreen|rearview\s+mirror|"
            r"car\s+interior|car\s+cabin|car\s+doors?|car\s+windows?|car\s+seats?|seat\s*belts?|center\s+console|glove\s*box)\b",
            kp,
            re.IGNORECASE,
        ):
            issues.append(
                (
                    "car_motorcycle_mix_in_moto_shot",
                    "MOTORCYCLE vs CAR MIX-UP: This story beat takes place on a 2-WHEEL MOTORCYCLE/SCOOTER, NOT inside a car! Remove ALL enclosed-car terms (`steering wheel`, `dashboard`, `windshield`, `rearview mirror`, `car interior/cabin/door/window/seat`, `seatbelt`, `center console`) and describe ONLY an open 2-wheel motorcycle with handlebars and inline tandem seat.",
                )
            )

    # 4C. Moving Car Missing Driver (Ghost-Driving Guard) & Car Capacity Overflow (>5 in standard car)
    if is_car_shot and not (_kp_has_moto_anchor and _beat_has_moto and not _beat_has_car):
        _car_probe = f"{bt} {kp}"
        _car_is_parked = bool(
            re.search(
                r"จอด(?:รถ|นิ่ง|อยู่|ข้างทาง|สนิท|รอ|ในลาน)|ดับเครื่อง|รถจอด|\b(?:parked|stopped|pulled\s+over|engine\s+off|stationary\s+(?:car|sedan|suv))\b",
                _car_probe,
                re.IGNORECASE,
            )
        )
        _car_is_moving = bool(
            re.search(
                r"ขับรถ|รถวิ่ง|รถแล่น|กำลังขับ|เลี้ยว(?:เข้า|ออก|ซ้าย|ขวา)|บนถนน|เร่งเครื่อง|"
                r"\b(?:driving|moving\s+(?:car|sedan|suv)|cruising|speeding|motion[- ]blurred\s+(?:streetlights|road|city|trees)|passing\s+(?:streetlights|buildings|traffic))\b",
                _car_probe,
                re.IGNORECASE,
            )
        )
        _is_taxi_or_chauffeur = bool(
            re.search(
                r"แท็กซี่|คนขับรถ|โชเฟอร์|คนขับแท็กซี่|\b(?:taxi|cab|chauffeur|uber|grab\s+driver|hired\s+driver)\b",
                _car_probe,
                re.IGNORECASE,
            )
        )
        _kp_no_empty_drv = re.sub(
            r"\b(?:empty|vacant|unoccupied)\s+(?:front[- ]?(?:right|left)\s+)?driver'?s?\s+seat\b",
            " ",
            kp,
            flags=re.IGNORECASE,
        )
        _has_driver_in_front = bool(
            re.search(
                r"\b(?:driver'?s\s+seat|behind\s+the\s+steering\s+wheel|gripping\s+the\s+steering\s+wheel|"
                r"holding\s+the\s+steering\s+wheel|hands?\s+on\s+the\s+steering\s+wheel|at\s+the\s+wheel|"
                r"driving\s+the\s+(?:car|sedan|suv|truck|van)|chauffeur|taxi\s+driver)\b",
                _kp_no_empty_drv,
                re.IGNORECASE,
            )
        )
        _mentions_empty_driver_or_all_back = bool(
            re.search(
                r"\b(?:empty\s+driver'?s?\s+seat|empty\s+front\s+seat|both\s+(?:sit|sitting|seated)\s+(?:together\s+)?in\s+the\s+(?:back|rear)\s+seat|"
                r"all\s+(?:sit|sitting|seated)\s+in\s+the\s+(?:back|rear)\s+seat)\b",
                kp,
                re.IGNORECASE,
            )
        )
        if _car_is_moving and not _car_is_parked and not _is_taxi_or_chauffeur and _mentions_empty_driver_or_all_back and not _has_driver_in_front:
            issues.append(
                (
                    "car_moving_missing_driver",
                    "GHOST-DRIVING CAR ERROR: The car is MOVING/DRIVING, so someone MUST be seated in the front-right driver's seat holding the steering wheel! Assign the driving character `[char_id]` to the front-right driver's seat (or if the scene is in the back seat, explicitly establish that the car is PARKED/STOPPED first, or include an unnamed taxi/chauffeur driver in front).",
                )
            )
        _is_large_vehicle = bool(
            re.search(r"รถตู้|รถบัส|รถเมล์|รถสองแถว|\b(?:van|minivan|bus|minibus|limousine|limo)\b", _car_probe, re.IGNORECASE)
        )
        if len(cids) > 5 and not _is_large_vehicle and re.search(r"\b(?:inside\s+(?:the\s+|a\s+)?(?:car|sedan|suv|taxi)|car\s+interior|car\s+cabin)\b", kp, re.IGNORECASE):
            issues.append(
                (
                    "car_seat_capacity_overflow",
                    f"CAR CAPACITY OVERFLOW: A standard 4-wheel car fits at most 5 seated people (2 front + 3 squeezed in rear bench), not {len(cids)} inside the cabin! Trim `character_ids` to the characters actually seated in the car (<=5) or stage extra characters standing outside the car.",
                )
            )

    # 5. Screen / Phone / Laptop / Photo Frame Two-Side Paradox
    cam_context = f"{st} {ca} {kp[:180]}"
    is_ots_or_pov = bool(re.search(r"over-the-shoulder|from\s+behind|\bpov\b|insert\s+shot", cam_context, re.IGNORECASE))
    if not is_ots_or_pov:
        shows_front_content = bool(
            re.search(
                r"\b(?:(?:phone|laptop|tablet)?\s*screen\s+(?:shows|displays|displaying)|shows\s+a\s+(?:paused\s+)?(?:video|photo|image)|"
                r"frame\s+contains\s+a\s+(?:vintage\s+)?photograph|screen\s+glows[^.]{0,60}showing)\b",
                kp,
                re.IGNORECASE,
            )
        )
        has_safe_orientation = bool(
            re.search(r"\b(?:lies?\s+flat|face-up\s+on|back\s+casing|back\s+lid|matte\s+dark\s+back)\b", kp, re.IGNORECASE)
        )
        if shows_front_content and not has_safe_orientation:
            issues.append(
                (
                    "impossible_two_sided_screen",
                    "Front reaction shot CANNOT show screen/photo content — describe ONLY the plain dark back casing/lid + screen light illuminating the character's face (or switch to OTS from behind).",
                )
            )
    if (
        _SHARED_SCREEN_WATCHING_RE.search(f"{beat_all} {kp}")
        and not is_ots_or_pov
        and not (cids and all(_is_character_face_occluded(kp, c) for c in cids))
        and re.search(
            r"\b(?:tv|television|tv\s+screen|television\s+screen|gaming\s+(?:screen|monitor)|large\s+(?:tv|television|screen))\b",
            kp,
            re.IGNORECASE,
        )
    ):
        issues.append(
            (
                "impossible_tv_behind_viewers",
                "TV/Gaming ONE-SIDE-ONLY rule (same law as phones): a single camera CANNOT show both the viewers' faces AND the TV screen! Choose STRICTLY ONE: (a) Front Reaction (faces visible, ZERO TV in frame) — remove ALL 'television' / 'TV' / 'TV screen' nouns from keyframe_prompt_en (even 'light of a television screen' makes image models draw a TV on the wall!) and write ONLY 'flickering cool blue off-frame light from in front illuminating their faces' with all viewers looking forward in the SAME direction; OR (b) Rear / OTS behind the sofa (TV visible ahead, viewers strictly seen from behind with ZERO face/eye/expression words).",
            )
        )

    # 5A2. Unified-Focus / Crowd-Gaze Staging Geometry (prevent scattered gazes, both-sides enclosure & blurred-yet-sharp contradictions)
    if re.search(r"\bblurred\s+silhouettes?\b", kp, re.IGNORECASE) and re.search(
        r"\b(?:faces?\s+(?:are\s+)?sharply\s+focused|sharply\s+focused\s+(?:in\s+the\s+)?(?:lower|foreground))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "contradictory_focus_depth",
                "keyframe_prompt_en describes the same foreground group as BOTH 'blurred silhouettes' AND 'sharply focused faces' — remove 'blurred silhouettes' and render them clearly in 3/4 profile on ONE side of the foreground looking along a single sightline toward the focal target.",
            )
        )
    if _UNIFIED_GAZE_TARGET_RE.search(f"{beat_all} {kp}") and re.search(
        r"\b(?:sense\s+of\s+enclosure|surrounding\s+(?:her|him|them)\s+from\s+both\s+sides|flanking\s+(?:both\s+sides|left\s+and\s+right))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "scattered_enclosure_gaze",
                "UNIFIED SIGHTLINE RULE: Do NOT wrap onlookers around both left and right sides ('sense of enclosure' makes image models turn people toward each other instead of the target!). Cluster ALL onlookers together on ONE side (e.g. lower-left foreground) in 3/4 profile with every chin and pair of eyes pointing along ONE diagonal vector toward the single focal subject on the opposite side/elevation (e.g. upper-right midground).",
            )
        )

    # 5B. Remote Phone Call with 2+ characters -> use Split-Screen ONLY when both visible chars are the two remote callers
    # Do NOT trigger when one char is on the phone with an off-screen 3rd person while another visible char stands/watches in the SAME room!
    _SAME_ROOM_PHONE_BYSTANDER_RE = re.compile(
        r"ยืนมอง|นั่งมอง|แอบมอง|มองดู|เฝ้ามอง|หันมามอง|ยืนฟัง|แอบฟัง|ยืนอยู่ข้าง|นั่งอยู่ข้าง|อยู่ข้างๆ|ข้างๆ|ในห้องเดียวกัน|อยู่ด้วยกัน|"
        r"\b(?:stands?\s+(?:nearby|beside|next\s+to|watching)|sits?\s+(?:nearby|beside|next\s+to|watching)|"
        r"watch(?:es|ing)\s+(?:her|him|them|\[char_)|observ(?:es|ing)\s+(?:her|him|them|\[char_)|"
        r"standing\s+in\s+(?:the\s+)?same\s+room|in\s+the\s+same\s+room|looks?\s+on|eavesdropp(?:s|ing))\b",
        re.IGNORECASE,
    )
    _offscreen_remote_caller = False
    if char_map and len(cids) >= 2:
        cids_set = set(cids)
        for other_cid, other_obj in char_map.items():
            if other_cid in cids_set or not isinstance(other_obj, dict):
                continue
            cand_names: List[str] = []
            raw_nm = str(other_obj.get("name") or "").strip()
            if raw_nm:
                cand_names.append(raw_nm)
                # Also extract Thai/English part before '(' e.g. "เสี่ยทรงพล (Sia Songpol)" -> "เสี่ยทรงพล"
                base_nm = re.sub(r"\s*\([^)]*\)\s*", "", raw_nm).strip()
                if base_nm and base_nm not in cand_names:
                    cand_names.append(base_nm)
            for al in (other_obj.get("aliases") or []):
                al_s = str(al or "").strip()
                if len(al_s) >= 2 and al_s not in cand_names:
                    cand_names.append(al_s)
            for nm in cand_names:
                if len(nm) < 2:
                    continue
                if re.search(
                    rf"(?:โทรศัพท์|โทรมา|โทรหา|โทรคุย|รับสาย|รับโทรศัพท์|สาย|คุยสาย)\s*(?:จาก|กับ|หา)?\s*{re.escape(nm)}|"
                    rf"{re.escape(nm)}\s*(?:โทรมา|โทรหา|โทรเข้า)|"
                    rf"\b(?:call(?:ing|s)?\s+(?:from|with)?|phone\s+call\s+(?:from|with))\s+{re.escape(nm)}\b",
                    beat_all,
                    re.IGNORECASE,
                ):
                    _offscreen_remote_caller = True
                    break
            if _offscreen_remote_caller:
                break
    _both_holding_phone = (
        len(
            re.findall(
                r"\b(?:holds?|holding|presses?|pressing)\s+(?:a\s+|her\s+|his\s+)?(?:smart\s?)?phone\s+to\s+(?:her|his)\s+ear\b",
                kp,
                re.IGNORECASE,
            )
        )
        >= 2
    )
    _has_same_room_bystander = (
        not _both_holding_phone
        and (_offscreen_remote_caller or bool(_SAME_ROOM_PHONE_BYSTANDER_RE.search(f"{beat_all} {kp}")))
    )
    if (
        len(cids) >= 2
        and not _has_same_room_bystander
        and _PHONE_CALL_RE.search(f"{beat_all} {kp}")
        and not _is_split_screen_shot(shot)
        and re.search(
            r"\b(?:holds?\s+(?:a\s+|her\s+|his\s+)?(?:smart\s?)?phone\s+to\s+(?:her|his)\s+ear|phone\s+pressed\s+to\s+(?:her|his)\s+ear|on\s+the\s+phone|phone\s+call)\b|โทรศัพท์|โทรมา|โทรหา|โทรคุย|คุยสาย|ปลายสาย|รับสาย",
            f"{beat_all} {kp}",
            re.IGNORECASE,
        )
    ):
        issues.append(
            (
                "phone_call_needs_split_screen",
                "Remote 2-person mobile phone call MUST NOT place the remote caller physically inside the same room/doorway! Set shot_type='Split-Screen' and format keyframe_prompt_en as a clean vertical split-screen (diptych) divided down the center by a crisp thin vertical line: LEFT PANEL showing [char_A] in their own location holding a smartphone to their ear, RIGHT PANEL showing [char_B] in their own separate location holding a smartphone to their ear (so both callers are clearly visible in their own spaces).",
            )
        )

    # 5C. Connected Arm-Chain for Inter-Character Physical Touch (Anti-Floating / Detached Hand!)
    if (
        len(cids) >= 2
        and re.search(
            r"\b(?:hand|palm|fingers?)\s+(?:rests?|grips?|grasps?|holds?|touches?|places?|cups?|strokes?|clutches?|squeezes?|presses?)\s+"
            r"(?:(?:firmly|gently|lightly|tightly|softly|possessively|warmly|heavily)\s+)?(?:on|onto|around|against|over)\s+"
            r"(?:her|his|their)\s+(?:upper\s+arm|arm|forearm|wrist|shoulder|neck|waist|hip|hips|back|chin|cheek|face|thigh|knee)\b",
            kp,
            re.IGNORECASE,
        )
        and not re.search(
            r"\b(?:arm\s+(?:extended|reaching|stretched|wrapped|draped|around|resting|lifted|raised)|"
            r"extended\s+(?:right\s+|left\s+)?arm|reaches?\s+(?:out|across|forward|over)|"
            r"reaching\s+(?:out|across|forward|over)|forearm|elbow|arm\s+around|slips?\s+(?:his|her)\s+arm|wraps?\s+(?:his|her)\s+arm)\b",
            kp,
            re.IGNORECASE,
        )
    ):
        issues.append(
            (
                "unconnected_touch_arm_chain",
                "CONNECTED ARM-CHAIN RULE (ANTI-FLOATING HAND): You described a hand resting on/gripping another character's arm/shoulder/body WITHOUT tracing the full connected arm from the toucher's shoulder! Image models keep the toucher's arms down at their sides and spawn a detached floating hand. Fix by: (1) placing both characters standing within tight arm's reach (step close together, zero wide gap), and (2) explicitly tracing the full connected arm from the toucher's shoulder -> extended upper arm -> reaching forearm -> hand gripping the target.",
            )
        )

    # 5D. Landscape Close-up Cramming BOTH Faces AND Lower-Body Touch (thigh/skirt hem/knees/calf)
    if (
        len(cids) >= 2
        and framing_focus != "body_detail"
        and re.search(r"\b(?:close[\s-]?up|medium\s+close[\s-]?up|tight\s+shot|ecu)\b", st, re.IGNORECASE)
        and re.search(
            r"\b(?:faces?|eyes?|ear|whispers?|whispering|expression|lips|cheek|chin|gaze)\b",
            kp,
            re.IGNORECASE,
        )
        and re.search(
            r"\b(?:lifts?|lifting|hikes?|hiking|pulls?\s+up|pulling\s+up|strokes?|stroking|caress(?:es|ing)?|grop(?:es|ing)?|rubs?|rubbing|slides?\s+(?:his|her)\s+hand)\b"
            r"[^.]{0,65}\b(?:skirt|hem\s+of\s+her|dress\s+hem|thigh|thighs|knee|knees|calf|calves|ankle|groin|panties|under\s+the\s+table)\b",
            kp,
            re.IGNORECASE,
        )
    ):
        issues.append(
            (
                "closeup_crams_face_and_lower_body",
                "IMPOSSIBLE LANDSCAPE CLOSE-UP CROP: Do NOT cram BOTH characters' faces/whisper AND lower-body touch (lifting skirt hem, stroking thigh/knee/calf) into one tight Close-up frame (it crushes torsos and distorts legs!). Switch to `shot_type: 'Macro Body Detail'` and `framing_focus: 'body_detail'` (faces and heads intentionally cropped out of frame!) focusing tightly on the touching hand + touched thigh/skirt, while clearly identifying BOTH characters through visible skin tone, sleeve/cuff/rings of the toucher and the exact skirt/dress fabric and skin tone of the target (keep both `[char_id]`s in `character_ids`)!",
            )
        )

    # 5E. Motorcycle Missing Rider & Rule-Stacking Overload (Motorcycle + Peeking + Gossip in one shot!)
    _has_moto_in_kp = bool(re.search(r"\b(?:motorcycle|motorbike|scooter|moped|pillion\s+seat|handlebars)\b", kp, re.IGNORECASE))
    if _has_moto_in_kp:
        _has_pillion = bool(re.search(r"\b(?:pillion|rear\s+seat|sidesaddle|straddling\s+(?:the\s+)?(?:rear|back))\b", kp, re.IGNORECASE))
        _has_tagged_rider = bool(
            re.search(
                r"\[char_[a-z0-9_]+\][^.\n]{0,160}\b(?:rider|driving|rides?|riding|gripping\s+(?:the\s+|both\s+)?handlebars|holds?\s+(?:the\s+|both\s+)?handlebars|holding\s+(?:the\s+|both\s+)?handlebars|sits?\s+at\s+the\s+front|front\s+(?:seat|end\s+of\s+the\s+seat|of\s+the\s+motorcycle))\b|"
                r"\b(?:rider|driver)\s+\[char_[a-z0-9_]+\]",
                kp,
                re.IGNORECASE,
            )
        )
        if _has_pillion and not _has_tagged_rider:
            issues.append(
                (
                    "motorcycle_missing_rider",
                    "PHANTOM MOTORCYCLE DRIVER RISK: You placed a character on the rear pillion seat of a motorcycle WITHOUT a tagged `[char_id]` rider in front gripping the handlebars (the image model will invent a random stranger driver!). Either (a) cut the motorcycle out and frame a clean Medium Close-up / reaction shot of the character(s), OR (b) include the actual rider's `[char_id]` in `character_ids` and describe them explicitly in front gripping the handlebars.",
                )
            )
        _has_peek_or_ots = bool(
            re.search(r"\b(?:over[\s-]?the[\s-]?shoulder|peeks?\s+out|peeking|frame[\s-]?within[\s-]?frame|blurred\s+back\s+of)\b", f"{st} {kp}", re.IGNORECASE)
        )
        _has_gossip_crowd = bool(
            re.search(r"\b(?:villagers?|townspeople|locals?|gossip(?:ing|s)?|whisper(?:ing|s)?\s+and\s+laugh(?:ing|s)?)\b|ชาวบ้าน|ซุบซิบ|นินทา", f"{beat_all} {kp}", re.IGNORECASE)
        )
        if _has_moto_in_kp and _has_peek_or_ots and _has_gossip_crowd:
            issues.append(
                (
                    "motorcycle_rule_stacking_overload",
                    "RULE-STACKING OVERLOAD (MOTORCYCLE + PEEKING/OTS + VILLAGE GOSSIP IN ONE SHOT): Keep the emotional blurred foreground OTS observer silhouette looking at the target(s) clean by REMOVING the gossiping villagers crowd from this shot (stage village gossiping in its OWN separate shot instead!), and make sure the actual motorcycle rider `[char_id]` is tagged in `character_ids`.",
                )
            )

    # 5F. Location Mis-Mapping Guard (e.g. picking someone up in a car at home wrongly mapped to 'car showroom')
    _loc_id_chk = str(shot.get("location_id") or "").lower()
    if (
        ("showroom" in _loc_id_chk or re.search(r"\bcar\s+showroom\b", kp, re.IGNORECASE))
        and re.search(r"หน้าบ้าน|มารับ|นั่งรออยู่ในรถ|เดินขึ้นรถ|ขึ้นรถ|จอด(?:รอ)?หน้าบ้าน", beat_all)
        and not re.search(r"โชว์รูม|ขายรถ|\bshowroom\b", beat_all, re.IGNORECASE)
    ):
        issues.append(
            (
                "location_prop_misinterpretation",
                "WRONG LOCATION (CAR ≠ CAR SHOWROOM!): The story beat describes waiting/picking someone up in a car (e.g. outside the house), NOT inside a car showroom! Remove ALL 'car showroom / display cars / polished showroom floor' descriptions, describe the car parked outdoors on the quiet street outside the house matching the excerpt's time of day, and change `location_id` to the residential/home exterior location.",
            )
        )

    # 6. Occluded Face Contradiction (describing eyes/expression of someone seen from behind or face buried)
    _OCCLUDED_VISIBLE_FACE_RE = re.compile(
        r"\b(?:eyes?\s+(?:wide|half-closed|open|alert|observant|glistening|filled\s+with|locked\s+on|fixed\s+on|darting|narrowed|brimming)|"
        r"(?:wide|glistening|tearful|fearful|terrified|shocked|angry|cold|piercing|narrowed|wide-open)(?:,\s*(?:wide|glistening|tearful|fearful))?\s+eyes?|"
        r"(?:unshed\s+)?tears?\b|"
        r"face\s+(?:turned\s+toward|is\s+(?:clearly\s+)?visible|visible\s+in\s+the\s+foreground|filled\s+with|showing\s+(?:fear|terror|shock|pain|anger))|"
        r"visible\s+(?:terror|horror|fear|panic|shock)|"
        r"expression\s+(?:is\s+|of\s+|filled\s+with\s+)?(?:calm|happy|sad|angry|serene|fear|terror|shock|pain|grief|disgust|contempt|calculating)|"
        r"lips?\s+(?:parted|trembling|quivering|pressed|curved|curled)|"
        r"(?:gentle|sinister|mocking|cruel|cold|faint|nervous|calculating)\s+(?:smile|smirk|grin|expression)|"
        r"(?:observant|sincere|intense|knowing|watchful|tender|sad|angry|cold|piercing|worried|jealous|focused|calculating)\s+gaze)\b",
        re.IGNORECASE,
    )
    for cid in cids:
        if _is_character_face_occluded(kp, cid):
            for m_tag in re.finditer(rf"\[{re.escape(cid)}\]", kp, re.IGNORECASE):
                clause = kp[m_tag.end() : m_tag.end() + 280]
                nxt = re.search(r"\[char_[a-z0-9_]+\]", clause, re.IGNORECASE)
                if nxt:
                    clause = clause[: nxt.start()]
                if _OCCLUDED_VISIBLE_FACE_RE.search(clause):
                    issues.append(
                        (
                            f"occluded_face_contradiction:{cid}",
                            f"[{cid}] is the occluded/Over-the-Shoulder foreground subject seen from behind — NEVER describe [{cid}]'s face, eyes, tears, mouth, or expression (and NEVER tag [{cid}] a second time in the midground!). Either describe ONLY the blurred back of head/hair/shoulder of [{cid}], OR if BOTH characters' faces must be visible, switch shot_type to 'Medium Close-up'/'Medium Shot' (Two-Shot) and remove ALL 'over-the-shoulder' / 'blurred shoulder' phrasing.",
                        )
                    )
                    break
    ots_fg = re.search(
        r"\bover[\s-]?the[\s-]?shoulder\s+(?:(?:cinematic|medium|tight|close|dramatic|intimate)\s+){0,2}"
        r"(?:(?:shot|view|perspective|angle)\s+)?(?:from\s+behind|looking\s+(?:past|over)|past)\s+"
        r"(?:the\s+)?(?:(?:softly|heavily|lightly)\s+)?"
        r"(?:(?:blurred|out-of-focus|dark|shadowed|foreground|partial|left|right)\s+){0,4}"
        r"(?:(?:back\s+of\s+)?(?:head|shoulder|neck|silhouette|back)(?:\s+and\s+(?:head|shoulder|hair|back|neck))?\s+of\s+)?"
        r"\[(char_[a-z0-9_]+)\]",
        kp,
        re.IGNORECASE,
    )
    if ots_fg and re.search(
        r"\b(?:her|his)\s+face\s+(?:is\s+)?(?:clearly\s+)?(?:visible\s+in\s+the\s+foreground|turned\s+toward)\b|"
        r"\bface\s+(?:is\s+)?visible\s+in\s+the\s+foreground,\s+filled\s+with\b",
        kp,
        re.IGNORECASE,
    ):
        fg_cid = ots_fg.group(1)
        if not any(code == f"occluded_face_contradiction:{fg_cid}" for code, _ in issues):
            issues.append(
                (
                    f"occluded_face_contradiction:{fg_cid}",
                    f"[{fg_cid}] is the Over-the-Shoulder foreground subject seen from behind — NEVER describe [{fg_cid}]'s face/eyes/expression in the foreground (only back of head/shoulder is visible). If both faces must be visible, change shot_type to 'Medium Close-up' (Two-Shot) and remove all 'over-the-shoulder' phrasing.",
                )
            )

    # 6B. OTS Phantom Third Person (Over-the-Shoulder shot with 2+ chars where NEITHER char is the rear-view foreground shoulder)
    is_ots_shot_check = bool(
        re.search(r"\bover[\s-]?the[\s-]?shoulder\b", f"{st} {ca} {kp[:220]}", re.IGNORECASE)
    )
    if is_ots_shot_check and len(cids) >= 2 and not any(_is_character_face_occluded(kp, c) for c in cids):
        issues.append(
            (
                "ots_phantom_third_person",
                "Over-the-Shoulder shot with 2+ characters MUST assign ONE existing [char_id] as the rear-view foreground shoulder (strictly seen from behind, back of head and blurred shoulder only, ZERO face/eyes/expression) so the image model does NOT invent an extra 3rd person's shoulder. If BOTH characters' faces must be visible, change shot_type to 'Medium Close-up' or 'Medium Shot' (Two-Shot) and remove ALL 'over-the-shoulder' / 'blurred shoulder' wording.",
            )
        )

    # 7. Untagged Generic Person Alias Between 1st and 2nd [char_id] (causes character cloning!)
    tag_matches = list(re.finditer(r"\[(char_[a-z0-9_]+)\]", kp, re.IGNORECASE))
    if len(tag_matches) >= 2:
        between = kp[tag_matches[0].end() : tag_matches[1].start()]
        if re.search(
            r"\b(?:her\s+son(?:'s)?|his\s+son(?:'s)?|her\s+daughter(?:'s)?|his\s+mother(?:'s)?|her\s+mother(?:'s)?|the\s+boy(?:'s)?|the\s+girl(?:'s)?)\b",
            between,
            re.IGNORECASE,
        ):
            issues.append(
                (
                    "untagged_alias_before_second_char",
                    "Do NOT refer to the second character using an untagged noun ('her son'/'the boy') before introducing their [char_id]; place their [char_id] directly at first mention.",
                )
            )

    # 8. Off-Frame / Unseen Disembodied Hands in Medium/Wide Shots (allowed in intentional macro body_detail crops)
    if framing_focus != "body_detail" and re.search(
        r"\b(?:unseen\s+hands?|off-frame\s+(?:hands?|arms?)|from\s+off-frame\s+(?:left|right)|unseen\s+(?:male|female|man|woman|employee))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "off_frame_unseen_hands",
                "Never use 'unseen hands from off-frame' — explicitly place any person touching/supporting the subject fully inside the frame with visible body, clothes, and arms connected to shoulders.",
            )
        )

    # 9. Anatomical Garment Misplacement (e.g., skirt/underwear on elbows)
    if re.search(
        r"\b(?:skirt|pants|trousers|underwear|panties|shorts|sweatpants)\b[^.]{0,55}\b(?:elbows?|wrists?|forearms?)\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "anatomical_garment_misplacement",
                "Place lower garments strictly at waist, hips, thighs, knees, ankles, or floor — never on elbows/wrists/arms.",
            )
        )

    # 9B. Vague Garment Displacement (pulled up / hiked up / pulled down without anchor, folds, or height)
    if re.search(
        r"\b(?:t-?shirt|shirt|blouse|top|dress|skirt|pants|trousers|shorts|jeans|sweatpants)\s+(?:is\s+|are\s+)?(?:pulled|hiked|pushed|lifted)\s+(?:up|down)\b",
        kp,
        re.IGNORECASE,
    ) and not re.search(
        r"\b(?:bunched|gathered|folds?|hem|waist|hips?|thighs?|knees?|ankles?|floor|mid-?torso|ribcage|chest|collarbone|shoulders?|pooled|under\s+(?:her|his|the)\s+(?:bust|breasts?|chest))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "garment_displacement_vague",
                "State concrete garment physics: anchor point (shoulders/waist), bunched/gathered fabric folds, ONE exact height (mid-torso/under-chest/waist/hips/mid-thigh/knees/ankles/floor), exact color/fabric matching outfit, and inner layer (plain underwear/bra/panties unless text specifies no underwear).",
            )
        )

    # 9C. Hand-Under-Clothing Occlusion & Fabric Tenting (hand reaching under intact clothes)
    has_hand_under_garment = bool(
        re.search(
            r"\b(?:hand|palm|fingers?|forearm|wrist)\b[^.]{0,55}\b(?:under|underneath|beneath|up\s+under|down\s+into|inside)\s+(?:(?:his|her|their|the)\s+)?(?:[a-z0-9,\-]+\s+){0,8}(?:shirt|t-?shirt|top|blouse|sweater|hoodie|dress|skirt|shorts|pants|trousers|jeans|hem|collar|neckline|waistband|bra|panties|underwear|clothes|clothing)\b",
            kp,
            re.IGNORECASE,
        )
    )
    if has_hand_under_garment:
        has_contradiction = bool(
            re.search(
                r"\b(?:through\s+(?:the\s+)?unbuttoned|squeez(?:e|es|ing)\b[^.]{0,45}\bthrough\s+(?:the\s+)?(?:unbuttoned\s+)?fabric)\b",
                kp,
                re.IGNORECASE,
            )
        )
        has_hidden_edge = bool(
            re.search(
                r"\b(?:(?:completely\s+|fully\s+)?hidden\s+(?:under|underneath|beneath|inside)|concealed\s+(?:under|underneath|beneath)|occluded|cut\s+off\s+by|wrapped\s+over\s+(?:his|her|the)\s+wrist|shadowed\s+gap|no\s+bare\s+fingers|disappear(?:s|ed|ing)?\s+behind\s+(?:the\s+)?(?:slightly\s+)?(?:lifted\s+)?(?:bottom\s+|side\s+)?(?:hem|edge|collar|neckline|waistband))\b",
                kp,
                re.IGNORECASE,
            )
        )
        has_tenting = bool(
            re.search(
                r"\b(?:hand-?shaped\s+(?:bulge|contour|outline|imprint)|fabric\s+tent(?:s|ed|ing)?|tent(?:s|ed|ing)\s+(?:outward|the\s+fabric|the\s+shirt|the\s+top)|raised\s+(?:hand-?shaped|contour|mound|fabric)|(?:bulge|bulging)\s+(?:outward|under|beneath|in\s+the\s+fabric|of\s+the\s+fabric|across\s+the\s+(?:chest|shirt|top))|push(?:es|ed|ing)\s+outward\s+from\s+(?:beneath|underneath|inside)|press(?:es|ed|ing)\s+from\s+(?:beneath|underneath|inside)|radiating\s+(?:tension\s+)?(?:creases?|folds?|wrinkles?)|tension\s+(?:creases?|folds?)|taut\s+(?:fabric|cloth|creases?|folds?))\b",
                kp,
                re.IGNORECASE,
            )
        )
        if has_contradiction or not (has_hidden_edge and has_tenting):
            issues.append(
                (
                    "hand_under_clothing_occlusion",
                    "Keep outer garment intact & opaque (avoid contradicting 'unbuttoned' + 'inside collar' + 'through fabric'); state ONE entry edge (bottom hem/side hem/loose neckline/waistband) with forearm/wrist disappearing behind the lifted fabric edge (shadowed gap), hand & fingers completely hidden underneath (no bare fingers visible outside), and a raised hand-shaped bulge/fabric tenting with taut radiating creases pushing outward.",
                )
            )

    # 10. Tangled Crowd Anatomy Risk
    if re.search(r"\b(?:over\s+ten|ten\s+|several\s+men|multiple\s+men)\b", kp, re.IGNORECASE) and re.search(
        r"\b(?:tangled\s+with|piled\s+on|overlapping\s+bodies)\b", kp, re.IGNORECASE
    ):
        issues.append(
            (
                "tangled_crowd_anatomy",
                "Space background people cleanly apart in soft focus instead of tangling limbs across the main subject.",
            )
        )

    # 11. Camera-Staring / Staged Outward-Facing Pose (breaks candid cinema realism & distorts intimate poses)
    has_camera_staring = bool(
        re.search(
            r"\b(?:looking\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
            r"staring\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
            r"eye\s+contact\s+with\s+(?:the\s+)?(?:camera|viewer|lens)|"
            r"glancing\s+(?:at|toward)\s+(?:the\s+)?(?:camera|lens)|"
            r"facing\s+(?:directly\s+)?(?:toward\s+)?(?:the\s+)?(?:camera|viewer|lens)|"
            r"both\s+(?:characters?\s+|partners?\s+)?(?:facing|turned)\s+(?:forward|outward)\s+(?:toward\s+)?(?:the\s+)?(?:camera|viewer))\b",
            kp,
            re.IGNORECASE,
        )
    )
    if has_camera_staring:
        issues.append(
            (
                "camera_staring_or_staged_pose",
                "Strictly candid cinema ONLY — remove ALL 'facing camera / looking at camera / turned toward viewer' phrasing. Orient characters naturally toward EACH OTHER or into the scene (side profile, 3/4 profile, over-the-shoulder, rear view) with explicit off-camera gaze targets.",
            )
        )
    elif framing_focus in ("full_scene", "face_ecu") and 1 <= len(cids) <= 2:
        is_distant_wide = bool(
            re.search(
                r"\b(?:extreme\s+wide|wide\s+establishing|establishing\s+shot|aerial|bird'?s[- ]?eye|high[- ]?angle\s+wide)\b",
                f"{st} {ca}",
                re.IGNORECASE,
            )
        )
        all_sleep_or_occ = (
            (bool(sleeping_char_ids) and set(cids).issubset(sleeping_char_ids))
            or all(_is_character_face_occluded(kp, c) for c in cids)
            or (len(cids) == 1 and bool(EYES_CLOSED_PROMPT_RE.search(kp)))
        )
        if not is_distant_wide and not all_sleep_or_occ and not _EXPLICIT_GAZE_OR_PROFILE_RE.search(kp):
            issues.append(
                (
                    "missing_gaze_direction",
                    "Specify BOTH a natural level head angle (three-quarter profile / side profile / three-quarter rear view — avoid bowing or tilting the head down unless the scene explicitly looks at something below) AND a concrete physical gaze target inside the scene (e.g., eyes fixed on partner, looking across the room toward the doorway, gazing off-frame left) — omitting gaze direction causes image models to copy direct lens eye-contact from the character portrait reference.",
                )
            )

    # 12. Intimate / Sexual Penetration Physical Hip-to-Pelvis Flush Contact Check (eliminates floating air gap)
    active_cids_list = shot.get("character_ids") or []
    is_penetration_scene = (
        framing_focus == "full_scene"
        and len(active_cids_list) >= 2
        and bool(
            re.search(
                r"สอดใส่|กระแทก|เสียบ|ซอย|มิดลำ|ร่วมรัก|เย็ด|รุมโทรม|"
                r"\b(?:penetration|penetrating|thrusting\s+(?:deep|into|inside)|intercourse|doggy[\s-]?style|from\s+behind\s+inside)\b",
                f"{bt} {kp}",
                re.IGNORECASE,
            )
        )
    )
    if is_penetration_scene:
        has_flush_pelvis_contact = bool(
            re.search(
                r"\b(?:pelvis|hips?|waist|groin|lower\s+abdomen)\b[^.]{0,70}"
                r"\b(?:flush|pressed(?:\s+tightly)?|tightly\s+against|sealed|buried\s+against|locked\s+against|"
                r"against\s+(?:her|his)\s+(?:groin|vulva|buttocks|rear|hips?|pelvis|thighs?))\b|"
                r"\b(?:flush|pressed\s+tightly)\s+against\s+(?:her|his)\s+(?:pelvis|hips?|groin|vulva|buttocks|rear)\b",
                kp,
                re.IGNORECASE,
            )
        )
        if not has_flush_pelvis_contact:
            issues.append(
                (
                    "intimate_hip_gap_or_vague_contact",
                    "In active sexual/penetration positions, explicitly describe the man's waist/hips/pelvis pressed FLUSH and tightly against the woman's groin (when between her parted legs) OR pressed flush directly against her buttocks/rear groin (when entering from behind), with ZERO air gap between their hips/pelvises.",
                )
            )

    is_oral_scene = (
        len(active_cids_list) >= 2
        and bool(
            re.search(
                r"ออรัล|ใช้ปาก|โพรงปาก|(?:เข้า|ใส่|ยัด)(?:สู่)?(?:โพรง)?ปาก|อม(?:ให้|แก่น|ลำ|แท่ง|ของ)?|"
                r"\b(?:oral\s+sex|blowjob|cunnilingus|fellatio|performing\s+oral|69|"
                r"in(?:to)?\s+her\s+(?:open\s+)?mouth|lips?\s+(?:are\s+)?wrapped\s+around\s+(?:his\s+)?(?:shaft|penis|cock|member))\b",
                f"{bt} {kp}",
                re.IGNORECASE,
            )
        )
    )
    if is_penetration_scene or is_oral_scene:
        has_active_intimate_hands = bool(
            re.search(
                r"\b(?:hands?|fingers?|palms?|arms?)\b[^.]{0,75}\b(?:grip(?:s|ping)?|grab(?:s|bing)?|hold(?:s|ing)?|cup(?:s|ping)?|clutch(?:es|ing)?|caress(?:es|ing)?|rest(?:s|ing)?|wrap(?:s|ped|ping)?|brac(?:ed|ing)?|tangl(?:ed|ing)?|squeez(?:es|ing)?|press(?:ed|ing)?|strok(?:es|ing)?)\b|"
                r"\b(?:gripp(?:ing|ed)|grabb(?:ing|ed)|cupp(?:ing|ed)|clutch(?:ing|ed)|holding)\s+(?:her|his|their)\s+(?:hips?|waist|buttocks|breasts?|thighs?|shoulders?|back|hair|head|sheets?|pillows?|base|shaft)\b",
                kp,
                re.IGNORECASE,
            )
        )
        if not has_active_intimate_hands:
            issues.append(
                (
                    "intimate_missing_active_hands",
                    "ACTIVE INTIMATE HAND-CONTACT LAW (ZERO IDLE / BEHIND-BACK HANDS!): In active sex or oral scenes, ALWAYS explicitly describe where BOTH characters' hands are actively placed! For intercourse (missionary/cowgirl/doggy/standing/balcony): describe the man's hands firmly gripping her waist, hips, buttocks, or cupping her breasts, and her hands gripping his shoulders/back/chest or braced on the bed/pillows/railing. For oral scenes: describe the man's hand(s) resting in her hair / holding the side of her head, and her hands gripping his thighs/hips or wrapping around the anchored base at his groin (NEVER leave hands unmentioned or hidden behind his back!).",
                )
            )
    if is_penetration_scene:
        # Check 1: Explicit leg/knee geometry
        has_explicit_leg_geometry = bool(
            re.search(
                r"\b(?:knees?\s+(?:bent|raised|parted|spread|planted|resting)|"
                r"thighs?\s+(?:spread|parted|wide|open|wrapped|straddling)|"
                r"legs?\s+(?:spread|parted|wide|raised|bent|wrapped|straddling|planted)|"
                r"between\s+her\s+(?:parted|spread|open)\s+(?:thighs?|legs?)|"
                r"on\s+hands[\s-]and[\s-]knees|kneeling\s+on\s+(?:top\s+of\s+)?(?:the\s+)?(?:mattress|bed|sheet|floor))\b",
                kp,
                re.IGNORECASE,
            )
        )
        if not has_explicit_leg_geometry:
            issues.append(
                (
                    "intimate_missing_leg_geometry",
                    "EXPLICIT LEG & KNEE GEOMETRY LAW: Whenever describing intercourse/genitals, ALWAYS state exact leg/knee/thigh placement for BOTH characters! (Missionary: her knees bent & raised upward with thighs spread wide apart, him kneeling/positioned between her parted thighs; Doggy: her knees & shins resting cleanly ON TOP OF the mattress with hips elevated, him kneeling upright behind her ON TOP OF the mattress; Cowgirl: her knees planted on the mattress straddling his hips; Standing: feet planted apart / leg raised). NEVER omit legs or leave them vague!",
                )
            )
        # Check 2: Doggy + stretched horizontally contradiction (causes bed-sinking)
        if re.search(r"\b(?:doggy|rear[\s-]?doggy|from\s+behind)\b", kp, re.IGNORECASE) and re.search(
            r"\bstretched\s+horizontally\b|\blying\s+flat\s+on\s+(?:her\s+)?back\b",
            kp,
            re.IGNORECASE,
        ):
            issues.append(
                (
                    "doggy_stretched_horizontal_contradiction",
                    "BED-SINKING CONTRADICTION: NEVER write 'body stretched horizontally' or 'lying flat' inside a doggy-style / rear-entry pose (that buries her knees/hips into the mattress!). In doggy-style on a bed, describe her kneeling on hands-and-knees with BOTH knees, shins, and hands resting cleanly ON TOP OF the flat bedsheet and her hips elevated ABOVE the mattress, framed from an Elevated 3/4 High-Angle or Bed-Level Side Profile (NEVER Low-angle!).",
                )
            )
        # Check 3: On-bed sex using Low-angle or putting bed in background (causes bed-sinking)
        is_on_bed_pen = bool(re.search(r"\b(?:bed|mattress|bedsheet|sheets?)\b", kp, re.IGNORECASE))
        if is_on_bed_pen and (
            re.search(r"\blow[\s-]?angle\b", f"{shot.get('camera_angle') or ''} {kp}", re.IGNORECASE)
            or re.search(r"\bbackground\s+(?:features?|shows?)\s+(?:a\s+|the\s+)?(?:large\s+)?bed\b", kp, re.IGNORECASE)
        ):
            issues.append(
                (
                    "on_bed_sex_sinking_camera",
                    "ZERO BED-SINKING CAMERA LAW: For on-bed intercourse, NEVER use 'Low-angle' and NEVER describe the bed as 'in the background' (that submerges legs/hips into the mattress!). Frame from an Elevated 3/4 High-Angle (30-45° looking down onto the mattress) or Bed-Level Side Profile with BOTH bodies, knees, and hips resting cleanly ON TOP OF the flat top surface of the mattress.",
                )
            )
        # Check 4: Extreme Close-up cramming full bodies + faces + groin contact
        if re.search(r"\bextreme\s+close[\s-]?up\b|\becu\b", f"{shot.get('shot_type') or ''} {kp}", re.IGNORECASE):
            issues.append(
                (
                    "penetration_extreme_closeup_cramming",
                    "NEVER use 'Extreme Close-up' in `full_scene` to cram both faces AND groin penetration into one shot (causes contorted sideways bodies!). Switch `shot_type` to 'Medium Shot' (elevated 3/4 high-angle showing full pose cleanly with ONLY the woman's face visible) OR switch `framing_focus` to 'body_detail' + `shot_type: 'Macro Body Detail'` with faces intentionally cropped out of frame.",
                )
            )
        # Check 5: Missionary / Woman-on-back MUST hide the man's face from behind (Palm-to-Palm One-Face-Only Law!)
        is_missionary_like = bool(
            re.search(r"\b(?:lies?|lying)\s+(?:flat\s+)?(?:beneath\s+him\s+)?on\s+her\s+back\b|\bmissionary\b", kp, re.IGNORECASE)
        )
        if is_missionary_like and len(active_cids_list) == 2:
            male_cids_here = [
                c for c in active_cids_list if char_map and not _is_female_char_obj(char_map.get(c) or {})
            ]
            # Fallback if char_map isn't passed: check if ANY character is explicitly marked occluded/rear-view
            any_occluded_here = any(_is_character_face_occluded(kp, c) for c in active_cids_list)
            man_not_occluded = (
                any(not _is_character_face_occluded(kp, mc) for mc in male_cids_here)
                if male_cids_here
                else (not any_occluded_here)
            )
            if man_not_occluded:
                issues.append(
                    (
                        "missionary_man_face_not_occluded",
                        "PALM-TO-PALM ONE-FACE-ONLY LAW FOR MISSIONARY: When the woman lies on her back and the man is on top/between her legs, NEVER leave the man's face visible (the image model twists his body sideways to show both faces!). Explicitly state that the man `[char_man]` is STRICTLY SEEN FROM BEHIND / rear 3/4 angle showing ONLY the back of his head, hair, neck, shoulders, and upper back facing down toward her (ZERO description of his eyes, mouth, or facial expression!), so ONLY the woman's face is visible in focus.",
                    )
                )
    # Check 6: Solo / Standing penis stroking in Close-up (forces floating chest-level penis!)
    is_solo_penis_action = (
        framing_focus != "body_detail"
        and bool(
            re.search(
                r"\b(?:his\s+(?:own\s+)?(?:large\s+|thick\s+|erect\s+|hard\s+)?(?:penis|cock|shaft)|"
                r"(?:strok(?:e|es|ing)|tugg(?:ing)?|gripp(?:ing)?|wrapped\s+(?:firmly\s+)?around)\s+(?:the\s+|his\s+)?(?:shaft|penis|cock))\b",
                kp,
                re.IGNORECASE,
            )
        )
        and bool(
            re.search(
                r"\b(?:close[\s-]?up|extreme\s+close[\s-]?up|ecu)\b",
                f"{shot.get('shot_type') or ''} {kp}",
                re.IGNORECASE,
            )
        )
    )
    if is_solo_penis_action:
        issues.append(
            (
                "solo_penis_closeup_floating_risk",
                "ZERO CHEST-LEVEL FLOATING PENIS LAW: NEVER use 'Close-up' or 'Extreme Close-up' when showing a man stroking/holding his own penis (chest-up framing forces the image model to detach the penis and float it up in front of his chest!). Switch to 'Medium Wide' / 'Medium Shot' (head-to-thighs showing his full torso down to his pelvis/groin with hands lowered naturally at crotch level).",
            )
        )
    # Check 7: Unartistic clinical genital / penetration macro zoom (user artistic direction!)
    is_clinical_genital_zoom = bool(
        re.search(
            r"\b(?:macro\s+body\s+detail|extreme\s+close[\s-]?up|ecu|tight\s+close[\s-]?up)\b",
            f"{shot.get('shot_type') or ''} {kp}",
            re.IGNORECASE,
        )
        or framing_focus == "body_detail"
    ) and bool(
        re.search(
            r"\b(?:vagina|vaginal\s+opening|vulva|pussy|clitoris|penis|cock|erect\s+shaft|thick\s+shaft|"
            r"intimate\s+junction|point\s+of\s+(?:physical\s+)?(?:union|contact\s+between)|creamy\s+white\s+semen)\b",
            kp,
            re.IGNORECASE,
        )
    )
    if is_clinical_genital_zoom:
        issues.append(
            (
                "unartistic_genital_macro_zoom",
                "ARTISTIC CINEMA FRAMING LAW (NO CLINICAL GENITAL ZOOMS!): NEVER use Extreme Close-up, Close-up, or Macro Body Detail to zoom clinically onto genitals or penetration (looks unartistic and kills sensual mood!). Reserve Close-up/ECU/Macro strictly for facial emotion (shock, tears, biting lip), clenched fists, fingers gripping bedsheets, or lips about to touch. Reframe this intimate beat artistically as a 'Medium Shot' or 'Medium Wide' (`framing_focus: 'full_scene'`) capturing full sensual posture, body language, lighting, and atmosphere!",
            )
        )
    if is_oral_scene:
        has_detached_oral_risk = bool(
            re.search(
                r"\b(?:hold(?:s|ing)?|grab(?:s|bing)?|lift(?:s|ing)?|carry(?:ing)?|put(?:s|ting)?)\s+(?:his\s+)?(?:large\s+|thick\s+|erect\s+|hard\s+)?(?:penis|cock|shaft|member)\b",
                kp,
                re.IGNORECASE,
            )
        ) or (
            bool(re.search(r"\b(?:tight\s+)?close[\s-]?up\b", kp, re.IGNORECASE))
            and not bool(re.search(r"\b(?:pelvis|hips?|waist|groin|thighs?|lower\s+abdomen|lower\s+torso)\b", kp, re.IGNORECASE))
        )
        if has_detached_oral_risk:
            issues.append(
                (
                    "oral_floating_or_disembodied_genitals",
                    "ORAL PELVIS-VISIBLE & ZERO-FLOATING LAW: NEVER frame an oral shot as a disembodied 'close-up of her face and his penis' and NEVER write 'holding/lifting his penis into her mouth' (image models draw a floating detached object!). Frame as Medium Shot or Medium Close-up clearly showing the man's bare lower torso, hips, pelvis, and upper thighs directly flush in front of her face at matching height, with his hands resting in her hair / holding her head.",
                )
            )

    # 13C. Sleeping / Unconscious Dead-Weight Head Gravity Check (prevents lifted head / strained neck from portrait ref bleed)
    if framing_focus == "full_scene" and len(cids) >= 1:
        is_sleep_shot_13c = bool(sleeping_char_ids) or bool(
            re.search(
                r"หลับ|สลบ|หมดสติ|หลับใหล|หลับสนิท|ผล็อยหลับ|สิ้นสติ|ไร้สติ|"
                r"\b(?:asleep|sleeping|unconscious|passed\s+out|unresponsive|drugged\s+sleep|deep\s+sleep)\b",
                f"{kp} {bt}",
                re.IGNORECASE,
            )
        )
        is_lying_sleep_13c = bool(
            re.search(
                r"นอน|เตียง|ฟูก|หมอน|โซฟา|พื้น|"
                r"\b(?:lying|lies|laid|reclining|sprawled|bed|mattress|pillow|sheet|sheets|sofa|couch|floor)\b",
                f"{kp} {bt}",
                re.IGNORECASE,
            )
        )
        if is_sleep_shot_13c and is_lying_sleep_13c:
            has_lifted_tense_head = bool(
                re.search(
                    r"\b(?:head\s+(?:lifted|raised|held\s+up|hovering|elevated)|"
                    r"neck\s+(?:tense|strained|straining|rigid|arched\s+up)|"
                    r"lifting\s+(?:his|her|their)\s+head|sitting\s+up\s+slightly)\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            has_head_gravity_anchor = bool(
                re.search(
                    r"\b(?:head\s+(?:resting|rests|sunk|sinking|pressed|lying|lies|turned|tilted|lolled|slumped)\s+"
                    r"(?:heavily\s+|flat\s+|limply\s+|deeply\s+|sideways\s+|slackly\s+)?"
                    r"(?:on|into|against)\s+(?:the\s+|a\s+)?(?:pillow|mattress|bed|sheet|sheets|cushion|sofa|couch|floor|blanket)|"
                    r"(?:back\s+of\s+(?:his|her|their)\s+head|cheek|temple)\s+(?:resting|rests|pressed|sunk)\s+"
                    r"(?:flat\s+|heavily\s+)?(?:on|into|against)\s+(?:the\s+|a\s+)?(?:pillow|mattress|bed|sheet|cushion|sofa|floor)|"
                    r"limp(?:ly)?\s+(?:neck|head)|relaxed\s+neck|hair\s+(?:splayed|spread)\s+(?:flat\s+)?(?:across|over|on)\s+(?:the\s+)?(?:pillow|sheet|sheets|mattress|bed))\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            if has_lifted_tense_head or not has_head_gravity_anchor:
                issues.append(
                    (
                        "sleeping_lifted_or_unanchored_head",
                        "Anchor sleeping/unconscious head to gravity so upright portrait refs do not lift the head off the bed: "
                        "explicitly describe the back/side of the head resting heavily and flat into the pillow/mattress, hair splayed flat across the sheet/pillow, "
                        "completely limp relaxed neck with zero tension, shoulders flat against the mattress, and slack dead-weight limbs.",
                    )
                )

        # 13D. Lying-on-Bed Centered Top-of-Mattress Alignment Check (prevents character slumped beside/against the side edge of the bed)
        is_explicit_bed_lying = bool(
            re.search(
                r"\b(?:lying|lies|laid|reclining|sprawled|asleep|sleeping|unconscious)\b[^.]{0,60}\b(?:bed|mattress)\b|"
                r"นอน(?:หลับ|หงาย|ตะแคง|คว่ำ|นิ่ง|หมดสติ|สลบ|แผ่)?[^.]{0,24}(?:บนเตียง|กลางเตียง|เตียงนอน)",
                f"{kp} {bt}",
                re.IGNORECASE,
            )
        )
        is_intentionally_beside_bed = bool(
            re.search(
                r"ข้างเตียง|พื้นข้างเตียง|ตกเตียง|ขอบเตียง|นั่งข้างเตียง|"
                r"\b(?:beside\s+the\s+bed|next\s+to\s+the\s+bed|floor\s+(?:beside|next\s+to)\s+the\s+bed|fell\s+off\s+the\s+bed|edge\s+of\s+the\s+bed)\b",
                bt,
                re.IGNORECASE,
            )
        )
        if is_explicit_bed_lying and not is_intentionally_beside_bed:
            has_centered_bed_top_anchor = bool(
                re.search(
                    r"\b(?:center(?:ed)?\s+(?:on|in\s+the\s+middle\s+of)\s+(?:the\s+)?(?:bed|mattress)|"
                    r"middle\s+of\s+the\s+(?:bed|mattress)|"
                    r"top\s+surface\s+of\s+the\s+(?:bed|mattress)|"
                    r"horizontally\s+(?:across|along|on)\s+(?:the\s+)?(?:bed|mattress)|"
                    r"stretched\s+(?:out\s+)?(?:horizontally\s+|flat\s+)?(?:across|along|on)\s+(?:the\s+)?(?:bed|mattress)|"
                    r"(?:head|cheek|temple)\s+(?:resting|rests|sunk|sinking|pressed)\s+(?:heavily\s+|flat\s+|deeply\s+)?(?:on|into)\s+(?:the\s+|a\s+)?pillow(?:s)?\s+(?:near|at|against)\s+the\s+headboard|"
                    r"aligned\s+along\s+the\s+(?:length\s+of\s+the\s+)?(?:bed|mattress)|"
                    r"fully\s+on\s+top\s+of\s+the\s+(?:bed|mattress))\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            if not has_centered_bed_top_anchor:
                issues.append(
                    (
                        "lying_bed_uncentered_placement",
                        "Anchor the lying character squarely ON TOP OF THE CENTER OF THE MATTRESS so the model does not slump them against the side edge of the bed with empty pillows behind them: "
                        "explicitly write that their full body is stretched horizontally across the center/middle of the top surface of the mattress, head resting flat on the pillows near the headboard, torso and legs aligned along the length of the bed, and use an elevated 3/4 High-Angle (30-45 deg looking down onto the mattress), Bed-Level Side Profile, or Top-Down Overhead angle.",
                    )
                )

    # 14. Concealed Peeking / Hiding Z-Depth Occlusion Check (prevents unobstructed character standing IN FRONT of pillar/wall)
    if framing_focus == "full_scene" and len(cids) >= 1:
        combined_peek_text = f"{kp} {bt}"
        has_peek_intent = bool(
            re.search(
                r"\b(?:peek(?:s|ing)?|sp(?:y|ying)|eavesdrop(?:s|ping)?|peer(?:s|ing)\s+(?:cautiously|secretly|around|past|from\s+behind|through)|"
                r"(?:partially|half)\s+hidden\s+behind|hid(?:e|es|ing)\s+behind|concealed\s+behind|duck(?:s|ing)?\s+behind)\b|"
                r"แอบดู|แอบมอง|แอบซ่อน|แอบฟัง|แอบส่อง|ส่องดู|ลอบมอง|ชะโงก(?:หน้า)?(?:มอง|ดู)?|แง้ม(?:ดู|มอง)|ซ่อนตัว(?:อยู่)?หลัง|หลบ(?:อยู่)?หลัง",
                combined_peek_text,
                re.IGNORECASE,
            )
        )
        has_cover_obstacle = bool(
            re.search(
                r"\b(?:pillar|column|wall|corner|door(?:way|frame)?|curtain|drape|blinds|slats|fence|tree|bush|foliage|"
                r"cabinet|wardrobe|closet|partition|shelf|window\s+frame|archway|beam|post|crate|car\s+door)\b|"
                r"เสา|กำแพง|มุมตึก|ประตู|กรอบประตู|ม่าน|ผ้าม่าน|มู่ลี่|หน้าต่าง|พุ่มไม้|ต้นไม้|ตู้|ชั้นวาง|ผนัง|ฉากกั้น",
                combined_peek_text,
                re.IGNORECASE,
            )
        )
        if has_peek_intent and has_cover_obstacle:
            is_rear_ots_peek = (
                bool(
                    re.search(
                        r"\b(?:over[\s-]?the[\s-]?shoulder|\bots\b|from\s+behind|frame[\s-]?within[\s-]?frame)\b",
                        f"{st} {ca} {kp[:420]}",
                        re.IGNORECASE,
                    )
                )
                and bool(
                    re.search(
                        r"\b(?:back\s+of\s+(?:his|her|their)\s+head|seen\s+from\s+behind|rear\s+(?:three[\s-]?quarter|3/4)?\s*view|"
                        r"(?:faint|partial|soft)\s+(?:edge|side|glimpse)\s+of\s+(?:his|her|their)\s+ear)\b",
                        kp,
                        re.IGNORECASE,
                    )
                )
            )
            has_fg_blocker = bool(
                re.search(
                    r"\b(?:foreground|closest\s+to\s+(?:the\s+)?(?:lens|camera)|near\s+(?:the\s+)?(?:lens|camera)|"
                    r"frame[\s-]?within[\s-]?frame|aperture|narrow\s+(?:gap|slit)|cracked\s+door|"
                    r"blocking\s+the\s+(?:left|right)|occupying\s+(?:the\s+)?(?:left|right|\d+%)|"
                    r"vertical\s+(?:edge|slats?)|dark\s+(?:edge|silhouette)\s+(?:on|blocking|framing)|"
                    r"looking\s+past\s+the|between\s+the\s+camera\s+and)\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            has_occluded_body_cut = bool(
                re.search(
                    r"\b(?:cut\s+off|physically\s+(?:blocked|occluded|concealed)|occluded\s+(?:by|behind)|"
                    r"obscured\s+by|blocked\s+(?:by|behind)|(?:left|right)\s+half\s+of\s+(?:his|her|their)\s+(?:face|body|torso)|"
                    r"only\s+(?:one\s+eye|the\s+(?:left|right)\s+(?:half|side)|half\s+(?:of\s+)?(?:his|her|their)\s+face)|"
                    r"leaning\s+(?:cautiously\s+|slightly\s+)?(?:out\s+)?past\s+the)\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            if not is_rear_ots_peek and not (has_fg_blocker and has_occluded_body_cut):
                if len(cids) >= 2:
                    issues.append(
                        (
                            "peeking_missing_foreground_occlusion",
                            "For multi-character peeking/eavesdropping scenes, set shot_type to 'Frame-within-Frame' with TARGET-FIRST composition: (1) keep the foreground obstacle + rear observer MINIMAL along ONLY the extreme 15-20% left/right edge, heavily out-of-focus in foreground bokeh (neck-up blurred hair/ear/clothed collar only, zero face/gaze words), and (2) make the REAL tagged target `[char_id]`(s) being watched the LARGE, sharply focused main subjects occupying 65-75% of the frame in clear midground detail!",
                        )
                    )
                else:
                    issues.append(
                        (
                            "peeking_missing_foreground_occlusion",
                            "For 1-character peeking/hiding scenes, use a tight Front-Edge `Frame-within-Frame` Close-up: (1) full-height foreground pillar/wall/doorframe filling 35-45% of one side, (2) the fully clothed observer `[char_id]` tucked immediately behind its edge peeking out with half their face & one eye looking off-frame toward the target — NEVER invent unnamed 'two small figures' or strangers in the background!",
                        )
                    )
            if len(cids) == 1 and re.search(
                r"\b(?:two|three|a\s+pair\s+of|several|distant)\s+(?:small\s+|tiny\s+|distant\s+|blurred\s+)?(?:figures?|silhouettes?|people|persons?|strangers?)\b",
                kp,
                re.IGNORECASE,
            ):
                issues.append(
                    (
                        "peeking_untagged_target_strangers",
                        "NEVER invent unnamed 'two small figures' or generic strangers in the background of a 1-character peeking shot (the image model will draw random clones!). Either (a) remove the invented figures and frame a tight Front-Edge Half-Face Close-up of the observer peeking toward off-frame (showing the real targets in the next shot), OR (b) add the REAL target `[char_id]`s to `character_ids` and make THEM the large, sharply focused main subjects (65-75% of frame) with the observer minimal and heavily blurred at the extreme edge!",
                    )
                )
            if not is_rear_ots_peek and re.search(
                r"\b(?:hands?\s+(?:are\s+)?(?:clenched|resting|hanging|balled|tucked)\s+(?:tightly\s+)?at\s+(?:his|her|their)\s+sides|"
                r"full\s+body\s+(?:is\s+)?visible)\b",
                kp,
                re.IGNORECASE,
            ):
                issues.append(
                    (
                        "peeking_exposes_hidden_limbs",
                        "In a concealed peeking close/medium shot, NEVER describe hidden hands/arms hanging at both sides or a full visible body — that pulls the character out in front of the cover. Describe ONLY the exposed half of the face/eye/shoulder leaning past the foreground edge.",
                    )
                )
            # Catch light-colored obstacle contradicted by "dark blurred edge" (causes fake black bars in diffusion/Qwen)
            if re.search(
                r"\b(?:white|cream|pale|bright|ivory|light[\s-]colored|beige|marble)\s+(?:[a-z]+\s+){0,2}(?:pillar|column|wall|doorframe|curtain|post)\b[^.]{0,90}\b(?:dark|black)\s+(?:blurred\s+)?(?:edge|bar|silhouette)\b",
                kp,
                re.IGNORECASE,
            ):
                issues.append(
                    (
                        "peeking_blocker_lighting_contradiction",
                        "Contradictory obstacle lighting ('white/bright pillar creating a dark blurred edge') causes models to paint a flat black bar instead of a real pillar. Describe the pillar's real solid surface, color, and soft out-of-focus shadow gradient matching the room lighting.",
                    )
                )
            # Catch scrambled Z-order in multi-char peeking: midground target(s) described BEFORE foreground hiding observer
            if len(cids) >= 2:
                mg_match = re.search(
                    r"\bmid[\s-]?ground\b[^.]{0,120}\[char_[a-z0-9_]+\]",
                    kp,
                    re.IGNORECASE,
                )
                fg_observer_match = re.search(
                    r"\bforeground[\s-]?(?:left|right|edge)?\b[^.]{0,120}(?:tucked\s+behind|hidden\s+behind|peeking\s+(?:out|from)|behind\s+the\s+(?:pillar|column|wall|doorframe|curtain))[^.]{0,120}\[char_[a-z0-9_]+\]|"
                    r"\bforeground[\s-]?(?:left|right|edge)?\b[^.]{0,80}\[char_[a-z0-9_]+\][^.]{0,120}(?:tucked\s+behind|hidden\s+behind|peeking\s+(?:out|from)|behind\s+the\s+(?:pillar|column|wall|doorframe|curtain))",
                    kp,
                    re.IGNORECASE,
                )
                if mg_match and fg_observer_match and mg_match.start() < fg_observer_match.start():
                    issues.append(
                        (
                            "peeking_z_order_scrambled",
                            "Scrambled Z-depth order: midground character(s) were described BEFORE the foreground hiding observer, which pulls the observer into the conversation group. Reorder sentences strictly CLOSEST-TO-LENS -> FARTHEST: (1) foreground pillar/obstacle -> (2) foreground observer behind its edge -> (3) wide empty gap -> (4) distant midground/background pair.",
                        )
                    )

    # 15. Motorcycle / Scooter / Moped & Pillion Passenger Tandem Geometry Check
    # Prevents side-by-side sofa-style seating, dead-on front Z-depth collapse, and unspecified female pillion posture (straddle vs sidesaddle).
    if framing_focus == "full_scene" and len(cids) >= 2:
        combined_moto_text = f"{kp} {bt}"
        has_motorcycle = bool(
            re.search(
                r"\b(?:motorcycles?|motorbikes?|scooters?|mopeds?|big\s*bikes?|vespas?|pillion)\b|"
                r"มอเตอร์ไซค์|จักรยานยนต์|วินมอเตอร์ไซค์|สกู๊ตเตอร์|บิ๊กไบค์|ซ้อนท้าย",
                combined_moto_text,
                re.IGNORECASE,
            )
        )
        has_strong_pillion = bool(
            re.search(
                r"\b(?:pillion|handlebars?|straddl(?:e|es|ing)|sidesaddle|side[- ]saddle)\b|"
                r"ซ้อนท้าย|ซ้อน(?:รถ)?มอเตอร์ไซค์|ขึ้นซ้อน|นั่งซ้อน|คนซ้อน|ซ้อน(?:พี่)?วิน|นั่งคร่อม|นั่งไพล่ข้าง|นั่งหันข้าง",
                combined_moto_text,
                re.IGNORECASE,
            )
        )
        has_pillion_intent = has_strong_pillion or bool(
            re.search(
                r"\b(?:passenger|rid(?:e|es|ing)\s+(?:behind|on|together|the|a)|"
                r"driv(?:e|es|ing)\s+(?:the|a)\s+(?:motorcycle|motorbike|scooter|moped)|"
                r"(?:sit(?:s|ting)?|seated)\s+(?:behind|on)\s+(?:the\s+|a\s+)?(?:motorcycle|motorbike|scooter|moped|bike|pillion|rear\s+seat))\b|"
                r"ขี่มอเตอร์ไซค์|ขับมอเตอร์ไซค์",
                combined_moto_text,
                re.IGNORECASE,
            )
        )
        has_standing_only_moto = bool(
            re.search(
                r"\b(?:standing\s+(?:beside|next\s+to|near|by)|walks?\s+past|walking\s+past|leaning\s+against)\s+"
                r"(?:a|the|his|her)?\s*(?:parked\s+)?(?:motorcycle|motorbike|scooter|moped|big\s*bike|vespa)\b|"
                r"ยืน(?:ข้าง|คุยข้าง|รอข้าง|พิง)(?:รถ)?(?:มอเตอร์ไซค์|จักรยานยนต์)|เดินผ่าน(?:รถ)?(?:มอเตอร์ไซค์|จักรยานยนต์)",
                combined_moto_text,
                re.IGNORECASE,
            )
        )
        if has_motorcycle and has_pillion_intent and not (has_standing_only_moto and not has_strong_pillion):
            has_side_by_side_wording = bool(
                re.search(
                    r"\b(?:side[- ]by[- ]side|shoulder[- ]to[- ]shoulder|parallel\s+(?:to|with)|"
                    r"(?:beside|next\s+to)\s+(?:him|her|his\s+(?:left|right)?\s*shoulder|her\s+(?:left|right)?\s*shoulder|the\s+rider|the\s+driver|\[char_[a-z0-9_]+\]))\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            has_tandem_order = bool(
                re.search(
                    r"\b(?:directly\s+behind|seated\s+behind|sitting\s+behind|sits?\s+behind|staggered\s+behind|"
                    r"behind\s+(?:him|her|the\s+rider|the\s+driver|\[char_[a-z0-9_]+\])|"
                    r"(?:rear|back)\s+(?:pillion\s+)?seat|pillion\s+seat|tandem|single[- ]file\s+centerline|"
                    r"in\s+front\s+of\s+(?:him|her|the\s+passenger|\[char_[a-z0-9_]+\]))\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            if has_side_by_side_wording or not has_tandem_order:
                issues.append(
                    (
                        "motorcycle_pillion_side_by_side",
                        "A motorcycle has a single narrow inline seat — NEVER place the passenger side-by-side or beside the rider's shoulder! Place the rider at the FRONT gripping both handlebars facing forward, and place the passenger DIRECTLY BEHIND the rider along the single-file centerline on the rear pillion seat (explicitly write 'directly behind [rider] on the rear pillion seat').",
                    )
                )

            # Inspect passenger-scoped sentences so the rider "straddling the front seat" neither hides a missing
            # passenger posture nor falsely conflicts with a passenger "sitting sidesaddle" on the rear pillion seat.
            kp_sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", kp) if s.strip()]
            passenger_sents = [
                s for s in kp_sentences
                if re.search(
                    r"\b(?:pillion|passenger|rear\s+seat|back\s+seat|sidesaddle|side[- ]saddle|"
                    r"directly\s+behind|seated\s+behind|sitting\s+behind|sits?\s+behind|staggered\s+behind|"
                    r"behind\s+(?:him|her|the\s+rider|the\s+driver|\[char_[a-z0-9_]+\]))\b",
                    s,
                    re.IGNORECASE,
                )
            ]
            # Split multi-rider single sentences at the passenger marker if possible
            passenger_clauses: List[str] = []
            for s in passenger_sents:
                m_p = re.search(
                    r"(?:\[char_[a-z0-9_]+\]|the\s+passenger|the\s+woman|the\s+girl|she)\b[^.]{0,180}"
                    r"(?:behind|pillion|rear\s+seat|sidesaddle|side[- ]saddle|straddl)",
                    s,
                    re.IGNORECASE,
                )
                if m_p:
                    passenger_clauses.append(s[m_p.start():])
                else:
                    passenger_clauses.append(s)
            passenger_scope = " ".join(passenger_clauses) if passenger_clauses else kp

            _straddle_re = re.compile(
                r"\b(?:straddl(?:e|es|ing)|one\s+leg\s+on\s+each\s+side|legs?\s+(?:on|astride)\s+(?:either|both)\s+sides?|"
                r"both\s+rear\s+footpegs?|left\s+and\s+right\s+(?:rear\s+)?footpegs?)\b",
                re.IGNORECASE,
            )
            _sidesaddle_re = re.compile(
                r"\b(?:sidesaddle|side[- ]saddle|"
                r"both\s+legs?\s+(?:pressed\s+|neatly\s+|tucked\s+|draped\s+|dangling\s+|resting\s+|hanging\s+|swung\s+){0,3}(?:to|on|over|off)\s+(?:the\s+)?(?:same|left|right)\s+side|"
                r"knees?\s+(?:pressed\s+|neatly\s+)?together\s+(?:facing|to|on|draped\s+to)\s+(?:the\s+)?(?:left|right|same)\s+side)\b",
                re.IGNORECASE,
            )
            has_straddle = bool(_straddle_re.search(passenger_scope))
            has_sidesaddle = bool(_sidesaddle_re.search(passenger_scope))
            has_same_clause_conflict = any(
                bool(_straddle_re.search(c)) and bool(_sidesaddle_re.search(c))
                for c in (passenger_clauses if passenger_clauses else [kp])
            )
            is_tight_upper_only = bool(
                re.search(r"\b(?:extreme\s+close[- ]?up|ecu|close[- ]?up|closeup|choker)\b", st, re.IGNORECASE)
            ) and not bool(
                re.search(
                    r"\b(?:legs?|knees?|footpegs?|straddl|sidesaddle|side[- ]saddle|skirt|dress|sarong|pha[- ]?thung|seat)\b|"
                    r"นั่งคร่อม|ไพล่ข้าง|หันข้าง|กระโปรง|เดรส|ผ้าถุง",
                    combined_moto_text,
                    re.IGNORECASE,
                )
            )
            if has_same_clause_conflict:
                issues.append(
                    (
                        "motorcycle_pillion_conflicting_posture",
                        "Choose ONLY ONE pillion posture per shot — NEVER mix 'straddling' and 'sidesaddle' for the same passenger.",
                    )
                )
            elif not is_tight_upper_only and not (has_straddle or has_sidesaddle):
                prefers_sidesaddle = bool(
                    re.search(
                        r"\b(?:sidesaddle|side[- ]saddle|skirt|pencil\s+skirt|dress|sarong|pha[- ]?thung|saree)\b|"
                        r"ไพล่ข้าง|หันข้าง|กระโปรง|ทรงเอ|เดรส|ผ้าถุง|ซ้อน(?:พี่)?วิน",
                        combined_moto_text,
                        re.IGNORECASE,
                    )
                )
                if prefers_sidesaddle:
                    issues.append(
                        (
                            "motorcycle_pillion_missing_posture",
                            "Explicitly describe Type 2 female pillion posture (SIDESADDLE): torso rotated ~90 degrees sideways on the rear pillion seat (typically facing the LEFT side of the bike in Thailand, away from the right-side exhaust pipe and oncoming traffic), both knees pressed neatly together and both legs draped off the SAME left side with both feet resting on the left rear footpeg; inside right hand grips the rider's waist/shirt/shoulder, outside left hand grips the rear grab rail or bag.",
                        )
                    )
                else:
                    issues.append(
                        (
                            "motorcycle_pillion_missing_posture",
                            "Explicitly specify ONE of the two pillion postures on the rear pillion seat: (1) STRADDLE (facing forward, one leg on each side of the narrow seat, feet on left & right rear footpegs, hands gripping rider's waist or rear grab rail — default for pants/jeans/fast/long rides); OR (2) SIDESADDLE (torso rotated ~90 degrees sideways, both knees together and both legs draped off the LEFT side away from the right-side exhaust pipe, feet on left rear footpeg, inside hand on rider's waist/shirt, outside hand on rear grab rail — default for skirts/dresses/pha-thung/short local rides).",
                        )
                    )

            cam_moto_probe = f"{st} {ca} {kp[:220]}"
            has_safe_moto_angle = bool(
                re.search(
                    r"\b(?:3/4|three[- ]?quarter|diagonal|side[- ]?profile|side\s+view|lateral|90[- ]degree|rear|from\s+behind|overhead|top[- ]down)\b",
                    cam_moto_probe,
                    re.IGNORECASE,
                )
            )
            is_dead_on_front = bool(
                re.search(
                    r"\b(?:dead[- ]on|straight[- ]on|head[- ]on)\s+front\b|"
                    r"\bstraight\s+from\s+the\s+front\b|"
                    r"\blooking\s+straight\s+(?:at|into)\s+(?:the\s+)?headlight\b|"
                    r"\bfront\s+view\s+(?:facing|looking)\s+(?:straight\s+)?(?:head[- ]on|at\s+(?:the\s+)?headlight)\b",
                    cam_moto_probe,
                    re.IGNORECASE,
                )
            ) or (bool(re.search(r"\bfront\b", ca, re.IGNORECASE)) and not has_safe_moto_angle)
            if is_dead_on_front:
                issues.append(
                    (
                        "motorcycle_dead_on_front_angle",
                        "Avoid a dead-on straight-front angle for 2 people riding a motorcycle (it collapses Z-depth and forces the passenger sideways next to the rider). Switch to a 90-degree Side Profile, Front 3/4 Diagonal (30-45 degrees offset showing the passenger staggered behind the rider's back along the centerline), or Rear 3/4 Diagonal.",
                    )
                )

    # 16. Gossip / Whispering / Rumor / Social Scrutiny Cinematic Staging Check
    # Prevents flat lined-up villagers, sharp portrait faces on unnamed extras, and abstract "public scrutiny" telling.
    if framing_focus == "full_scene":
        gossip_probe = f"{bt} {dl} {kp}"
        has_gossip_context = bool(_RULE_TRIG_GOSSIP_RE.search(gossip_probe))
        has_background_people = bool(
            re.search(
                r"ชาวบ้าน|เพื่อนบ้าน|คนในซอย|ผู้คน|ลูกค้า|ฝูงชน|คนมุง|กลุ่มคน|"
                r"\b(?:villagers?|neighbors?|neighbours?|locals?|townspeople|bystanders?|onlookers?|"
                r"crowd|gossipers?|passers?by|silhouettes?\s+of\s+(?:people|men|women|villagers|locals)|"
                r"(?:two|three|four|several|group\s+of|cluster\s+of)\s+(?:[a-z-]+\s+){0,2}(?:people|men|women|figures|villagers|locals|neighbors|neighbours|extras))\b",
                gossip_probe,
                re.IGNORECASE,
            )
        )
        if has_gossip_context and has_background_people:
            has_cinematic_gossip_staging = bool(
                re.search(
                    r"\b(?:out[\s-]of[\s-]focus|soft[\s-]focus|heavily\s+blurred|blurred\s+(?:foreground|silhouettes?|figures?|cluster|group|villagers?|neighbors?|locals?|people|back)|"
                    r"foreground\s+blur|front\s+blur|bokeh|obscured\s+faces?|unidentifiable|anonymous\s+(?:figures?|silhouettes?|cluster|group)|"
                    r"without\s+clear\s+faces?|faces?\s+(?:hidden|obscured|in\s+shadow|turned\s+away|indistinct|softly\s+blurred|unreadable)|"
                    r"indistinct\s+(?:figures?|silhouettes?|cluster|faces?)|deep\s+in\s+shadow|backlit\s+silhouettes?|shadowed\s+(?:huddle|cluster|silhouettes?|figures?)|"
                    r"huddled\s+(?:closely|together)|leaning\s+(?:their\s+)?heads?\s+(?:close|together|in)|over[\s-]the[\s-]shoulder|\bots\b)\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            has_flat_gossip_antipattern = bool(
                re.search(
                    r"\b(?:row\s+of\s+(?:villagers?|people|stools|chairs|figures)|lined\s+up|atmosphere\s+(?:is\s+)?filled\s+with|feeling\s+of\s+public\s+scrutiny)\b",
                    kp,
                    re.IGNORECASE,
                )
            )
            if has_flat_gossip_antipattern or not has_cinematic_gossip_staging:
                issues.append(
                    (
                        "gossip_missing_cinematic_staging",
                        "Stage gossip/whispering/social-scrutiny scenes cinematically (NEVER line villagers up in a neat row, give unnamed extras sharp portrait faces, use [villager_1] tags, or write abstract 'public scrutiny'). Choose ONE pattern: "
                        "(A) Foreground-blur gossip (heavily out-of-focus/silhouetted organic huddle of 2-3 anonymous people in closest foreground edge, heads leaning close, no clear faces) framing the sharp focal character reacting in midground; "
                        "(B) Over-the-Shoulder past the blurred back-of-head/shoulder of the focal character (face hidden) toward a soft-focus backlit cluster of locals whispering together; OR "
                        "(C) Silhouette/Shadow cutaway of anonymous huddled figures under warm lantern/doorway backlight with zero clear faces.",
                    )
                )

    return issues


def _normalize_shot_type_key(raw_st: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (raw_st or "").lower()).strip()


def _is_artistic_shot(shot: Dict[str, Any]) -> bool:
    focus = infer_framing_focus(shot)
    if focus in ("face_ecu", "body_detail", "object_atmosphere"):
        return True
    st = str(shot.get("shot_type") or "")
    return bool(
        re.search(
            r"\b(?:extreme\s+close-?up|ecu|macro|insert|reflection|frame[- ]within[- ]frame|silhouette|shadow|top[- ]down|overhead|worm'?s[- ]eye|low[- ]floor|pov|dutch)\b",
            st,
            re.IGNORECASE,
        )
    )


_TIGHT_SHOT_SCALE_RE = re.compile(
    r"\b(?:extreme\s+close[- ]?up|ecu|close[- ]?up|closeup|medium\s+close[- ]?up|mcu|macro|choker)\b",
    re.IGNORECASE,
)

_GRAND_LOCATION_RE = re.compile(
    r"โถงใหญ่|พระราชวัง|ปราสาท|ทิวทัศน์|วิว.{0,8}กว้าง|อลังการ|ตระการตา|เมืองทั้งเมือง|หุบเขา|มหาสมุทร|ลานกว้าง|ตึกระฟ้า|"
    r"\b(?:grand\s+hall|vast\s+|panoramic|sweeping\s+vista|sprawling|majestic|epic\s+landscape|wide\s+plaza|ballroom|cathedral|palace)\b",
    re.IGNORECASE,
)


def audit_storyboard_rhythm(
    shots_list: List[Dict[str, Any]],
    artistic_ratio: float,
    cinema_style: Dict[str, Any],
) -> Dict[int, List[Tuple[str, str]]]:
    """Check consecutive shot-type monotony, shot-scale/headcount logic, grand-location framing, and artistic variety."""
    rhythm_issues: Dict[int, List[Tuple[str, str]]] = {}
    if not shots_list:
        return rhythm_issues

    def _is_group_shot(s: Dict[str, Any]) -> bool:
        return len(s.get("character_ids") or []) >= 4

    def _is_grand_loc_shot(s: Dict[str, Any]) -> bool:
        probe = f"{s.get('thai_story_beat') or ''} {s.get('keyframe_prompt_en') or ''}"
        return bool(_GRAND_LOCATION_RE.search(probe))

    prev_key = ""
    prev_has_full_moto = False
    active_car_driver = ""
    active_moto_rider = ""
    for idx_s, item in enumerate(shots_list, start=1):
        raw_st = str(item.get("shot_type") or "")
        cur_key = _normalize_shot_type_key(raw_st)
        focus = infer_framing_focus(item)
        cids = item.get("character_ids") or []
        n_chars = len(cids)
        is_tight = bool(_TIGHT_SHOT_SCALE_RE.search(raw_st)) or focus in ("face_ecu", "body_detail")
        is_group = n_chars >= 4
        is_grand = _is_grand_loc_shot(item)

        if is_tight and is_group:
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "tight_shot_too_many_chars",
                    f"Tight framing '{raw_st}' (focus={focus}) cannot physically fit {n_chars} characters cleanly. "
                    "Either switch to 'Wide Shot' / 'Medium Wide' ensemble framing (1-2 focal characters forward, others naturally turned away/side profile/background), "
                    "OR trim `character_ids` strictly to the 1-2 focal characters actually visible in this tight frame.",
                )
            )
        elif focus in ("face_ecu", "body_detail") and n_chars > 2:
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "tight_shot_too_many_chars",
                    f"framing_focus='{focus}' only supports 1-2 focal characters, not {n_chars}. "
                    "Trim `character_ids` to the 1-2 characters actually inside the macro/ECU crop, or change framing_focus to 'full_scene' with wider framing.",
                )
            )

        if is_grand and is_tight:
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "grand_location_needs_wide",
                    f"This beat describes a grand/epic location scale, so tight framing '{raw_st}' hides the spectacle. "
                    "Change shot_type to 'Extreme Wide' or 'Wide Establishing' (with framing_focus='full_scene') so the architecture/landscape dominates the frame.",
                )
            )

        if idx_s > 1 and cur_key and cur_key == prev_key:
            if is_group or is_grand:
                contrast_hint = (
                    "use a scale/angle-appropriate contrast such as 'High-angle Wide', 'Medium Wide', "
                    "'Over-the-Shoulder', or a 'Two-Shot' focusing on 1-2 focal speakers."
                )
            else:
                contrast_hint = (
                    "shift scale or camera angle naturally to follow the beat's emotional progression and power dynamic "
                    "(e.g. Wide -> Medium/OTS -> Close-up on reaction, or Eye-level -> High-angle/Low-angle only if emotion justifies it)."
                )
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "monotonous_consecutive_shot_type",
                    f"Change shot_type away from '{raw_st}' so it does not repeat the previous shot back-to-back; {contrast_hint}",
                )
            )
        prev_key = cur_key

        item_kp = str(item.get("keyframe_prompt_en") or "")
        item_beat = str(item.get("thai_story_beat") or "")
        cur_has_full_moto = bool(
            re.search(r"\b(?:motorcycle|motorbike|pillion\s+seat|handlebars)\b", item_kp, re.IGNORECASE)
        )
        cur_beat_needs_moto = bool(
            re.search(r"ขับ(?:มอเตอร์ไซค์|รถ)|ขี่(?:มอเตอร์ไซค์|รถ)|ซ้อนท้าย|จอดรถ|ลงจากรถ|\b(?:riding|driving|arrives?\s+on\s+(?:a\s+)?motorcycle)\b", item_beat, re.IGNORECASE)
        )
        if idx_s > 1 and cur_has_full_moto and prev_has_full_moto and not cur_beat_needs_moto:
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "repetitive_motorcycle_staging",
                    "OVERUSED MOTORCYCLE SIDE-PROFILE: The previous shot already established the motorcycle — do NOT repeat the full side-profile motorcycle again for a dialogue/reaction/gossip/confrontation beat! Cut to a clean Medium Close-up, Close-up, or standing Two-Shot OFF the bike (with the motorcycle cropped out of frame).",
                )
            )
        prev_has_full_moto = cur_has_full_moto

        # Cross-shot Car Driver & Motorcycle Rider Identity Lock (prevent driver/passenger swapping across cuts)
        item_trans = str(item.get("scene_transition") or "").strip().lower()
        explicit_swap = bool(
            re.search(
                r"สลับคนขับ|เปลี่ยนคนขับ|สลับที่นั่ง|ย้ายไปเบาะหลัง|ปีนมาเบาะหลัง|เปลี่ยนคนขี่|\b(?:swap(?:s|ped|ping)?\s+(?:seats|driver|rider)|switch(?:es|ed|ing)?\s+(?:seats|driver|rider)|moves?\s+to\s+the\s+back\s+seat)\b",
                item_beat,
                re.IGNORECASE,
            )
        )
        if item_trans in ("location_change", "time_skip", "next_day") or explicit_swap:
            active_car_driver = ""
            active_moto_rider = ""

        item_vmode = _classify_shot_vehicle_mode(item)
        if item_vmode == "car":
            cur_car_driver = _extract_vehicle_driver_cid(item_kp, "car")
            if cur_car_driver:
                if active_car_driver and cur_car_driver != active_car_driver and active_car_driver in cids:
                    rhythm_issues.setdefault(idx_s, []).append(
                        (
                            "car_driver_swapped",
                            f"CAR DRIVER SWAP ERROR: `[{active_car_driver}]` was already established as the driver behind the steering wheel in the previous shot, NOT `[{cur_car_driver}]`! Keep `[{active_car_driver}]` locked in the front-right driver's seat gripping the steering wheel and keep `[{cur_car_driver}]` in their original passenger seat.",
                        )
                    )
                else:
                    active_car_driver = cur_car_driver
        elif item_vmode == "motorcycle":
            cur_moto_rider = _extract_vehicle_driver_cid(item_kp, "motorcycle")
            if cur_moto_rider:
                if active_moto_rider and cur_moto_rider != active_moto_rider and active_moto_rider in cids:
                    rhythm_issues.setdefault(idx_s, []).append(
                        (
                            "motorcycle_rider_swapped",
                            f"MOTORCYCLE RIDER SWAP ERROR: `[{active_moto_rider}]` was already established as the front motorcycle rider gripping the handlebars in the previous shot, NOT `[{cur_moto_rider}]`! Keep `[{active_moto_rider}]` locked in the front rider seat and `[{cur_moto_rider}]` behind on the rear pillion seat.",
                        )
                    )
                else:
                    active_moto_rider = cur_moto_rider
        elif item_vmode == "none":
            active_car_driver = ""
            active_moto_rider = ""

    return rhythm_issues


_GARMENT_TOKEN_RE = re.compile(
    r"\b(?:black|white|red|crimson|burgundy|navy|blue|grey|gray|charcoal|cream|beige|pink|green|yellow|orange|brown|purple|gold|"
    r"silk|lace|satin|denim|leather|wool|cotton|sheer|"
    r"dress|mini|gown|nightgown|camisole|skirt|t-shirt|tee|polo|shirt|blouse|suit|blazer|jacket|tie|"
    r"trousers|pants|slacks|joggers?|jeans|shorts|apron|uniform|bikini|swimsuit|lingerie|robe|pajamas|pyjamas|loungewear|sleepwear|cloak|coat|trench|cape|cardigan|sweater|hoodie)\b",
    re.IGNORECASE,
)
_HELD_PROP_CLAUSE_RE = re.compile(
    r"\b(?:holding(?:\s+up)?|carrying|showing(?:\s+(?:her|him|them))?|handing(?:\s+(?:her|him|them))?|dangling|lifting\s+out)\s+"
    r"(?:up\s+)?(?:a|an|the|her|his|their)?\s*[^,.;]{0,75}",
    re.IGNORECASE,
)
_THAI_STOPWORDS = {"ชุด", "เดิม", "หลัก", "ที่", "ใน", "ของ", "ไป", "หรือ", "สำหรับ", "ตัว", "ฉาก", "กับ"}


def _strip_held_prop_garments(text: str) -> str:
    """Remove clauses describing garments held as props so they don't trigger worn-outfit mismatch."""
    if not text:
        return ""
    return _HELD_PROP_CLAUSE_RE.sub(" ", text)


_TRANSITIVE_UNDRESS_TAIL_RE = re.compile(
    r"\b(?:unbuttoning|unbuttons?|unfastening|unfastens?|unzipping|unzips?|"
    r"tearing|tears?|ripping|rips?|shredding|shreds?|"
    r"pulling|pulls?|lifting|lifts?|hiking|hikes?|pushing|pushes?|"
    r"removing|removes?|stripping|strips?|peeling|peels?|sliding|slides?)\b[^.,;]{0,70}$",
    re.IGNORECASE,
)


def _extract_char_prompt_clause(kp: str, cid: str) -> str:
    """Extract ALL keyframe_prompt_en slices belonging to [cid], handling repeated mentions and possessives."""
    if not kp or not cid:
        return ""
    tag_re = re.compile(rf"\[{re.escape(cid)}\]", re.IGNORECASE)
    other_tag_re = re.compile(r"\[(char_[a-z0-9_]+)\]", re.IGNORECASE)
    parts: List[str] = []
    cid_low = cid.lower()

    for m in tag_re.finditer(kp):
        start_idx = m.start()
        end_idx = m.end()
        after_start = kp[end_idx : end_idx + 420]

        # Possessive lookbehind (e.g. "quickly unbuttoning the top of [char_a]'s crimson silk dress")
        prefix = ""
        if re.match(r"^(?:'s|’s)\b", after_start, re.IGNORECASE):
            look_window = kp[max(0, start_idx - 90) : start_idx]
            cut = max(look_window.rfind("."), look_window.rfind(";"), look_window.rfind("\n"))
            prefix = look_window[cut + 1 :] if cut >= 0 else look_window
            last_bracket = prefix.rfind("]")
            if last_bracket >= 0:
                prefix = prefix[last_bracket + 1 :]

        slice_txt = after_start
        hit_diff_char = False
        for om in other_tag_re.finditer(after_start):
            slice_txt = after_start[: om.start()]
            if om.group(1).lower() != cid_low:
                hit_diff_char = True
            break

        if hit_diff_char and slice_txt:
            slice_txt = _TRANSITIVE_UNDRESS_TAIL_RE.sub(" ", slice_txt)

        combined = f"{prefix} {slice_txt}".strip()
        if combined and combined not in (".", ","):
            parts.append(combined)

    return re.sub(r"\s+", " ", " ".join(parts)).strip()


def _extract_garment_tokens(text: str) -> set[str]:
    if not text:
        return set()
    norm = set()
    for tok in _GARMENT_TOKEN_RE.findall(text.lower()):
        if tok == "gray":
            tok = "grey"
        elif tok == "joggers":
            tok = "jogger"
        norm.add(tok)
    return norm


def _extract_thai_label_keywords(label_th: str) -> List[str]:
    if not label_th:
        return []
    cleaned = re.sub(r"[()/\\,.\-:\[\]]+", " ", label_th)
    parts = [p.strip() for p in cleaned.split() if len(p.strip()) >= 2]
    out: List[str] = []
    for p in parts:
        p_norm = p.replace("ชุด", "", 1) if p.startswith("ชุด") and len(p) > 4 else p
        if p_norm not in _THAI_STOPWORDS and len(p_norm) >= 2:
            out.append(p_norm)
        if p not in _THAI_STOPWORDS and p != p_norm and len(p) >= 2:
            out.append(p)
    return out


def _lighting_similar(a: str, b: str) -> bool:
    wa = {w for w in re.findall(r"[a-z]{4,}", (a or "").lower()) if w not in ("with", "from", "warm", "soft", "light", "lighting")}
    wb = {w for w in re.findall(r"[a-z]{4,}", (b or "").lower()) if w not in ("with", "from", "warm", "soft", "light", "lighting")}
    return bool(wa and wb and len(wa & wb) >= 3)


def _lookup_variant(variants: List[Dict[str, Any]], wid: str) -> Optional[Dict[str, Any]]:
    if not variants:
        return None
    wl = (wid or "").strip().lower()
    if wl:
        for w in variants:
            if str(w.get("id") or "").strip().lower() == wl:
                return w
        for w in variants:
            if str(w.get("label_th") or "").strip().lower() == wl:
                return w
    return None


def audit_storyboard_wardrobe_continuity(
    shots_list: List[Dict[str, Any]],
    char_lookup: Dict[str, Dict[str, Any]],
    initial_wardrobe_state: Optional[Dict[str, Dict[str, str]]] = None,
    prev_shot_meta: Optional[Dict[str, Any]] = None,
    scene_outfits_map: Optional[Dict[str, Dict[str, Any]]] = None,
    loc_lookup: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Tuple[Dict[int, List[Tuple[str, str]]], Dict[int, Dict[str, str]]]:
    """Detect mid-scene random wardrobe flips and prompt-vs-wardrobe mismatches.

    Reads `shot['wardrobe']` (preferred) or legacy `shot['wardrobe_map']`, and combines character
    `wardrobes` / `wardrobe_variants` with `scene_outfits_map` entries.
    Returns (issues_by_shot, enforced_wardrobe_fixes).
    """
    issues_by_shot: Dict[int, List[Tuple[str, str]]] = {}
    enforced_fixes: Dict[int, Dict[str, str]] = {}

    rolling_state: Dict[str, Dict[str, str]] = {
        k: dict(v) for k, v in (initial_wardrobe_state or {}).items() if isinstance(v, dict)
    }
    prev_meta = dict(prev_shot_meta) if prev_shot_meta else None

    def _effective_variants_for_char(cid_k: str, c_obj: Dict[str, Any]) -> List[Dict[str, Any]]:
        merged: List[Dict[str, Any]] = []
        seen_ids: set[str] = set()
        for w in (c_obj.get("wardrobes") or c_obj.get("wardrobe_variants") or []):
            if isinstance(w, dict):
                wid = str(w.get("id") or "").strip()
                if wid:
                    seen_ids.add(wid.lower())
                merged.append(w)
        if isinstance(scene_outfits_map, dict):
            for oid_k, o_entry in scene_outfits_map.items():
                if not isinstance(o_entry, dict):
                    continue
                if str(o_entry.get("char_id") or "").strip() != cid_k:
                    continue
                oid_val = str(o_entry.get("outfit_id") or oid_k).strip()
                if oid_val.lower() in seen_ids:
                    continue
                seen_ids.add(oid_val.lower())
                merged.append(
                    {
                        "id": oid_val,
                        "label_th": str(o_entry.get("label_th") or oid_val).strip(),
                        "outfit_en": str(o_entry.get("outfit_prompt_en") or o_entry.get("outfit_en") or "").strip(),
                    }
                )
        default_outfit = str(c_obj.get("default_outfit_en") or "").strip()
        if default_outfit and "default" not in seen_ids:
            merged.append({"id": "default", "label_th": "ชุดหลัก", "outfit_en": default_outfit})
        return merged

    for idx_s, shot in enumerate(shots_list, start=1):
        beat_title = f"{shot.get('title') or ''} {shot.get('thai_story_beat') or ''}".strip()
        cur_loc = str(shot.get("location_id") or "").strip()
        cur_lighting = str(shot.get("lighting_lock_en") or "").strip()
        cont_mode = str(shot.get("continuity_mode") or "new_cut").strip()
        kp = str(shot.get("keyframe_prompt_en") or "").strip()
        framing_focus = infer_framing_focus(shot)
        raw_w = shot.get("wardrobe") if isinstance(shot.get("wardrobe"), dict) else None
        if not raw_w and isinstance(shot.get("wardrobe_map"), dict):
            raw_w = shot.get("wardrobe_map")
        wardrobe_map = raw_w or {}
        cids = [str(c) for c in (shot.get("character_ids") or []) if str(c) in char_lookup]

        is_same_scene = False
        has_redress = bool(REDRESS_BEAT_RE.search(f"{beat_title} {kp}"))
        cur_transition = str(shot.get("scene_transition") or "").strip().lower()
        cur_ch = int(shot.get("chapter_index") or 0)
        if prev_meta is not None:
            is_same_scene, _sc_reason = _resolve_scene_continuity(
                cur_loc=cur_loc,
                prev_loc=str(prev_meta.get("location_id") or "").strip(),
                cur_ch=cur_ch,
                prev_ch=int(prev_meta.get("chapter_index") or 0),
                cur_transition=cur_transition,
                cur_beat_title=beat_title,
                cur_kp=kp,
                prev_beat_title=str(prev_meta.get("beat_title") or ""),
                prev_kp=str(prev_meta.get("kp") or ""),
                cur_lighting=cur_lighting,
                prev_lighting=str(prev_meta.get("lighting_lock_en") or ""),
                cur_cont_mode=cont_mode,
                loc_lookup=loc_lookup,
            )

        for cid in cids:
            c_obj = char_lookup[cid]
            is_female = _is_female_char_obj(c_obj)
            variants = _effective_variants_for_char(cid, c_obj)
            cur_base, cur_state = parse_wardrobe_entry(str(wardrobe_map.get(cid) or ""))
            prev_entry = rolling_state.get(cid) or {}
            prev_base = str(prev_entry.get("base_outfit_id") or "").strip()
            prev_state = str(prev_entry.get("wear_state") or "full").strip().lower()
            prev_layers = prev_entry.get("clothing_layers") if isinstance(prev_entry.get("clothing_layers"), dict) else None

            has_completed_change = bool(EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search(beat_title))
            is_only_prospective = bool(PROSPECTIVE_OUTFIT_CHANGE_RE.search(beat_title)) and not has_completed_change

            flipped_invalid = False
            if is_same_scene and prev_base and cur_base and cur_base != prev_base and cur_state != "nude":
                new_w = _lookup_variant(variants, cur_base)
                matches_new_kw = False
                if new_w:
                    th_kws = _extract_thai_label_keywords(str(new_w.get("label_th") or ""))
                    if any(kw in beat_title for kw in th_kws):
                        matches_new_kw = True
                    elif any(tok in beat_title.lower() for tok in _extract_garment_tokens(str(new_w.get("outfit_en") or ""))):
                        matches_new_kw = True
                cname = str(c_obj.get("name") or "").strip()
                char_named_with_change = bool(cname and cname in beat_title and has_completed_change)
                justified = has_completed_change and not is_only_prospective and (
                    len(cids) == 1 or matches_new_kw or char_named_with_change
                )

                if not justified:
                    flipped_invalid = True
                    prev_w = _lookup_variant(variants, prev_base)
                    prev_outfit_desc = str((prev_w or {}).get("outfit_en") or c_obj.get("default_outfit_en") or prev_base)
                    expected_entry = format_wardrobe_entry(prev_base, cur_state)
                    enforced_fixes.setdefault(idx_s, {})[cid] = expected_entry
                    issues_by_shot.setdefault(idx_s, []).append(
                        (
                            f"unexpected_outfit_flip:{cid}",
                            f"[{cid}] ({c_obj.get('name', cid)}) is still in the same continuous scene and did NOT complete an outfit change — "
                            f"keep wardrobe['{cid}']='{expected_entry}' and describe ONLY '{prev_outfit_desc}' in keyframe_prompt_en.",
                        )
                    )

            # Detect if the character's own prompt clause clearly shows nudity or torn/partial undressing
            effective_base = prev_base if flipped_invalid else (cur_base or prev_base)
            char_clause_raw = _extract_char_prompt_clause(kp, cid)
            clause_is_full_nude = bool(char_clause_raw and FULL_NUDITY_PROMPT_RE.search(char_clause_raw))
            clause_is_undressed = bool(char_clause_raw and _is_char_undressed_or_disrupted(kp, cid, shot=None))
            thai_applies_cur = (
                len(cids) == 1
                or str(c_obj.get("name") or "") in beat_title
                or (
                    is_female
                    and bool(re.search(r"เธอ|พิม|เมีย|หน้าอก|ทรวงอก|กระโปรง|ยกทรง|บรา|กางเกงใน|ช่องคลอด", beat_title))
                )
            )
            # Wet/sweat-soaked outer clothes remain Stage 0 (full) — prevent cascading unexpected_redress
            if (
                cur_state == "partial"
                and (not is_same_scene or prev_state == "full")
                and not clause_is_full_nude
                and not clause_is_undressed
                and _is_wet_only_false_partial(
                    clause_en=char_clause_raw or (kp if len(cids) == 1 else ""),
                    beat_th=beat_title,
                    is_female=is_female,
                    thai_applies=thai_applies_cur,
                )
            ):
                cur_state = "full"
                enforced_fixes.setdefault(idx_s, {})[cid] = effective_base or "default"
            # Guard against unmotivated phantom `:partial` / hallucinated dishevelment on fresh or fully-clothed scenes
            beat_plus_dialogue = f"{beat_title} {shot.get('dialogue_or_narration_th') or ''}".strip()
            has_beat_undress = _has_beat_undress_motivation(beat_plus_dialogue)
            flagged_unmotivated_partial = False
            if (
                cur_state == "partial"
                and (not is_same_scene or prev_state == "full")
                and not clause_is_full_nude
                and not has_beat_undress
            ):
                if not clause_is_undressed:
                    # Case A: Wardrobe tagged `:partial` with zero undressing in beat OR prompt (e.g. sitting alone at table)
                    cur_state = "full"
                    enforced_fixes.setdefault(idx_s, {})[cid] = effective_base or "default"
                elif beat_plus_dialogue:
                    # Case B: LLM hallucinated slipped/unbuttoned/bra-exposed clothes in prompt even though Thai beat has ZERO undressing/pulling/activity
                    clean_entry = effective_base or "default"
                    cur_state = "full"
                    flagged_unmotivated_partial = True
                    enforced_fixes.setdefault(idx_s, {})[cid] = clean_entry
                    issues_by_shot.setdefault(idx_s, []).append(
                        (
                            f"unmotivated_partial_wardrobe:{cid}",
                            f"UNMOTIVATED DISHEVELMENT / PHANTOM PARTIAL: Neither the Thai story beat/dialogue nor any prior shot in this continuous scene describes pulling, undressing, redressing, tearing, or intimate garment displacement for [{cid}] — "
                            f"set wardrobe['{cid}']='{clean_entry}' (Stage 0 FULL) and rewrite [{cid}]'s clothing in keyframe_prompt_en as NEAT, INTACT, properly worn clothing (remove ALL hallucinated 'partially undone', 'slipped off shoulder', 'unbuttoned', 'revealing bra/underwear', or 'disheveled/rumpled' phrases!).",
                        )
                    )
            if not flagged_unmotivated_partial and cur_state == "full" and (clause_is_full_nude or clause_is_undressed):
                target_state = "nude" if clause_is_full_nude else "partial"
                expected_entry = "nude" if target_state == "nude" else format_wardrobe_entry(effective_base, "partial")
                enforced_fixes.setdefault(idx_s, {})[cid] = expected_entry
                issues_by_shot.setdefault(idx_s, []).append(
                    (
                        f"wardrobe_state_mismatch:{cid}",
                        f"keyframe_prompt_en shows [{cid}] {target_state}/undressed while wardrobe['{cid}'] is still 'full' — "
                        f"set wardrobe['{cid}']='{expected_entry}' and keep the exact undressed/exposed description "
                        f"(do NOT put an intact outfit back on [{cid}]).",
                    )
                )
                cur_state = target_state
            if framing_focus == "full_scene" and cur_state in ("full", "partial") and len(variants) >= 2 and not flipped_invalid:
                sel_w = _lookup_variant(variants, effective_base) or variants[0]
                clause = _strip_held_prop_garments(char_clause_raw or (kp if len(cids) == 1 else ""))
                if clause and sel_w:
                    clause_tokens = _extract_garment_tokens(clause)
                    sel_tokens = _extract_garment_tokens(str(sel_w.get("outfit_en") or ""))
                    for other_w in variants:
                        other_id = str(other_w.get("id") or "").strip()
                        if not other_id or other_id == str(sel_w.get("id") or "").strip():
                            continue
                        other_tokens = _extract_garment_tokens(str(other_w.get("outfit_en") or ""))
                        diff_other = other_tokens - sel_tokens
                        diff_sel = sel_tokens - other_tokens
                        if len(clause_tokens & diff_other) >= 2 and len(clause_tokens & diff_sel) == 0:
                            if (has_completed_change or not is_same_scene) and not is_only_prospective:
                                # Story explicitly changed outfit (or started a new scene) and prompt already describes
                                # `other_w`, while `wardrobe[cid]` stayed stale on the previous outfit — auto-reconcile!
                                target_wstate = "full" if (has_completed_change and not clause_is_undressed) else cur_state
                                reconciled_entry = format_wardrobe_entry(other_id, target_wstate)
                                enforced_fixes.setdefault(idx_s, {})[cid] = reconciled_entry
                                effective_base = other_id
                                cur_base = other_id
                                cur_state = target_wstate
                            else:
                                issues_by_shot.setdefault(idx_s, []).append(
                                    (
                                        f"wardrobe_prompt_mismatch:{cid}",
                                        f"keyframe_prompt_en describes [{cid}] wearing '{other_id}' instead of wardrobe['{cid}']='{sel_w.get('id')}' — "
                                        f"rewrite [{cid}]'s worn outfit strictly to: {sel_w.get('outfit_en')}.",
                                    )
                                )
                            break

            # Monotonic wear-state non-regression: never silently put clothes back on in the same scene
            changed_to_new_outfit = bool(
                prev_base and cur_base and cur_base != prev_base and not flipped_invalid and has_completed_change
            )
            if is_same_scene and not has_redress and not changed_to_new_outfit:
                if _WEAR_STATE_RANK.get(cur_state, 0) < _WEAR_STATE_RANK.get(prev_state, 0):
                    locked_state = prev_state
                    expected_entry = "nude" if locked_state == "nude" else format_wardrobe_entry(effective_base, locked_state)
                    enforced_fixes.setdefault(idx_s, {})[cid] = expected_entry
                    issues_by_shot.setdefault(idx_s, []).append(
                        (
                            f"unexpected_redress:{cid}",
                            f"[{cid}] ({c_obj.get('name', cid)}) was '{prev_state}' in the previous shot of the same scene and did NOT re-dress — "
                            f"keep wardrobe['{cid}']='{expected_entry}' and do NOT put removed clothes back on [{cid}].",
                        )
                    )
                    cur_state = locked_state

            # Per-layer monotonic tracking & 5-stage gift-unwrapping regression check
            raw_cur_layers = (
                _default_clothing_layers(is_female)
                if flagged_unmotivated_partial
                else _extract_clothing_layers_from_text(
                    clause_en=char_clause_raw or (kp if len(cids) == 1 else ""),
                    beat_th=beat_title,
                    is_female=is_female,
                    wear_state=cur_state,
                    prev_layers=None,
                    thai_applies=thai_applies_cur,
                )
            )
            prev_stage_int = int(prev_entry.get("unwrap_stage", -1)) if isinstance(prev_entry, dict) else -1
            if prev_stage_int < 0:
                prev_stage_int, _, _ = _compute_unwrap_stage(prev_layers, prev_state, is_female)
            cur_stage_int, cur_stage_name, cur_stage_sub = _compute_unwrap_stage(raw_cur_layers, cur_state, is_female)

            if is_same_scene and not has_redress and not changed_to_new_outfit and prev_layers:
                if cur_stage_int < prev_stage_int:
                    _, prev_stage_name, prev_stage_sub = _compute_unwrap_stage(prev_layers, prev_state, is_female)
                    issues_by_shot.setdefault(idx_s, []).append(
                        (
                            f"unwrap_stage_regression:{cid}",
                            f"[{cid}] unwrapped stage regressed like re-wrapping a gift: "
                            f"stage {prev_stage_int} ({prev_stage_sub}) -> stage {cur_stage_int} ({cur_stage_sub}) — "
                            f"clothing MUST progress strictly one-way (0:full -> 1:disheveled -> 2:underwear -> 3:half_nude -> 4:nude) "
                            f"until scene/location/day change or explicit redressing!",
                        )
                    )
                regs = _detect_layer_regressions(prev_layers, raw_cur_layers)
                if regs and (clause_is_undressed or cur_state in ("partial", "nude")):
                    # Only flag major layer regressions when the prompt explicitly puts back a removed/lowered garment
                    major_regs = [
                        r for r in regs
                        if ("removed->" in r) or ("torn->" in r) or ("lowered_ankles->" in r) or ("lowered_knees->" in r)
                    ]
                    if major_regs:
                        merged_hint = _merge_clothing_layers_monotonic(prev_layers, raw_cur_layers, is_female)
                        issues_by_shot.setdefault(idx_s, []).append(
                            (
                                f"clothing_layer_regression:{cid}",
                                f"[{cid}] garment layers regressed in the same scene ({', '.join(major_regs)}) without redressing — "
                                f"keep exact layer state: {_format_clothing_layers_en(merged_hint, is_female)}.",
                            )
                        )
                next_layers = _merge_clothing_layers_monotonic(prev_layers, raw_cur_layers, is_female)
                next_stage_int, next_stage_name, next_stage_sub = _compute_unwrap_stage(next_layers, cur_state, is_female)
                if next_stage_int < prev_stage_int:
                    next_stage_int = prev_stage_int
                    next_stage_name = _UNWRAP_STAGE_NAMES.get(next_stage_int, cur_stage_name)
                    next_stage_sub = next_stage_name
            else:
                next_layers = raw_cur_layers
                next_stage_int, next_stage_name, next_stage_sub = cur_stage_int, cur_stage_name, cur_stage_sub

            # Advance rolling state (never commit an invalid flip or silent redress)
            next_base = prev_base if flipped_invalid else (cur_base or prev_base)
            if not next_base and variants:
                next_base = str(variants[0].get("id") or "")
            rolling_state[cid] = {
                "base_outfit_id": next_base,
                "wear_state": cur_state,
                "clothing_layers": next_layers,
                "unwrap_stage": next_stage_int,
                "unwrap_stage_name": next_stage_name,
                "unwrap_stage_sub": next_stage_sub,
            }

        prev_meta = {
            "location_id": cur_loc,
            "chapter_index": cur_ch,
            "lighting_lock_en": cur_lighting,
            "continuity_mode": cont_mode,
            "beat_title": beat_title,
            "kp": kp,
        }

    return issues_by_shot, enforced_fixes


def _extract_location_stage_summary(shot: Dict[str, Any]) -> str:
    """Build a compact spatial/geography continuity note for a location from an established shot."""
    kp = str(shot.get("keyframe_prompt_en") or "")
    hints: List[str] = []
    # Capture window/door/counter/table geography cues
    for pat in (
        r"\b(?:window[^,.;]{0,45}(?:left|right)[^,.;]{0,25}|(?:left|right)\s+(?:wall\s+)?window)\b",
        r"\b(?:(?:kitchen\s+)?counter[^,.;]{0,45}(?:left|right)[^,.;]{0,25})\b",
        r"\b(?:(?:four-seat|rectangular|round|long)\s+(?:warm\s+)?(?:teak\s+|wooden\s+)?(?:dining|conference|coffee)\s+table)\b",
    ):
        m = re.search(pat, kp, re.IGNORECASE)
        if m:
            hints.append(m.group(0).strip())
    # Capture left/right character placement
    for m in re.finditer(
        r"(?:(?:on\s+the\s+)?(left|right|center-left|center-right)\s+(?:side|foreground|midground)[^.\[]*?)\[(char_[a-z0-9_]+)\]",
        kp,
        re.IGNORECASE,
    ):
        hints.append(f"[{m.group(2)}]={m.group(1).lower()}")
    if not hints:
        hints.append(f"Framing: {shot.get('shot_type', '')} / {shot.get('camera_angle', '')}")
    return "; ".join(dict.fromkeys(hints))[:260]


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
    char_ids = [str(c) for c in (raw.get("character_ids") or []) if str(c) in valid_char_ids][:MAX_SHOT_CHARACTERS]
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

    raw_states = raw.get("character_states")
    norm_states: Dict[str, Dict[str, str]] = {}
    if isinstance(raw_states, dict):
        for k_cid, v_st in raw_states.items():
            ck = str(k_cid).strip()
            if ck not in valid_char_ids or not isinstance(v_st, dict):
                continue
            entry_st: Dict[str, str] = {}
            for fld in ("consciousness", "eyes", "posture"):
                val = str(v_st.get(fld) or "").strip()
                if val:
                    entry_st[fld] = val[:80]
            if entry_st:
                norm_states[ck] = entry_st

    raw_blocking = raw.get("action_blocking")
    norm_blocking: Dict[str, Dict[str, str]] = {}
    if isinstance(raw_blocking, dict):
        for k_cid, v_blk in raw_blocking.items():
            ck = str(k_cid).strip()
            if ck not in valid_char_ids or not isinstance(v_blk, dict):
                continue
            entry_blk: Dict[str, str] = {}
            for fld in ("spatial_slot", "body_facing", "right_hand", "left_hand", "prop_contact"):
                val = str(v_blk.get(fld) or "").strip()
                if val:
                    entry_blk[fld] = val[:220]
            if entry_blk:
                norm_blocking[ck] = entry_blk

    needs_pose_ref = bool(raw.get("needs_pose_ref", False))
    pose_hint_en = str(raw.get("pose_hint_en") or "").strip()[:220]

    raw_tr = str(raw.get("scene_transition") or "").strip().lower()
    scene_transition = raw_tr if raw_tr in VALID_SCENE_TRANSITIONS else ""

    shot_out: Dict[str, Any] = {
        "shot_id": shot_id,
        "shot_code": f"ch{chapter_index:02d}_sh{shot_id:03d}",
        "chapter_index": chapter_index,
        "chapter_title": chapter_title,
        "scene_index": int(raw.get("scene_index") or 1),
        "title": str(raw.get("title") or f"Shot {shot_id}").strip(),
        "thai_story_beat": str(raw.get("thai_story_beat") or "").strip(),
        "character_ids": char_ids,
        "location_id": loc_id,
        "shot_type": str(raw.get("shot_type") or "Medium Shot").strip(),
        "camera_angle": str(raw.get("camera_angle") or "Eye-level").strip(),
        "camera_movement": str(raw.get("camera_movement") or "slow push-in").strip(),
        "mood": str(raw.get("mood") or "Cinematic").strip(),
        "framing_focus": infer_framing_focus(raw),
        "continuity_mode": cont,
        **({"scene_transition": scene_transition} if scene_transition else {}),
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
    if norm_states:
        shot_out["character_states"] = norm_states
    if norm_blocking:
        shot_out["action_blocking"] = norm_blocking
    if needs_pose_ref:
        shot_out["needs_pose_ref"] = True
    if pose_hint_en:
        shot_out["pose_hint_en"] = pose_hint_en
    return shot_out


def _compute_rolling_wardrobe_state(
    shots_so_far: List[Dict[str, Any]],
    char_lookup: Dict[str, Dict[str, Any]],
    scene_outfits_map: Optional[Dict[str, Dict[str, Any]]] = None,
    loc_lookup: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Dict[str, Any]]:
    """Compute persistent rolling wardrobe lock for ALL characters seen across prior shots.

    Unlike reading only `last_s['wardrobe']`, this preserves each character's locked outfit even
    when they step off-frame for 1 or more intermediate close-up/reaction shots.
    """
    rolling: Dict[str, Dict[str, Any]] = {}
    outfits_map = scene_outfits_map if isinstance(scene_outfits_map, dict) else {}

    def _resolve_outfit_desc(cid_k: str, base_oid: str) -> Tuple[str, str]:
        if base_oid:
            o_key = sanitize_slug(base_oid, fallback_prefix="outfit")
            o_meta = outfits_map.get(o_key)
            if isinstance(o_meta, dict) and o_meta.get("outfit_prompt_en"):
                return str(o_meta.get("label_th") or base_oid), str(o_meta["outfit_prompt_en"]).strip()
            c_obj = char_lookup.get(cid_k) or {}
            variants = c_obj.get("wardrobes") or c_obj.get("wardrobe_variants") or []
            v_hit = _lookup_variant(variants, base_oid) if isinstance(variants, list) else None
            if v_hit and v_hit.get("outfit_en"):
                return str(v_hit.get("label_th") or base_oid), str(v_hit["outfit_en"]).strip()
        c_obj = char_lookup.get(cid_k) or {}
        return "ชุดหลัก", str(c_obj.get("default_outfit_en") or "").strip()

    prev_shot_ref: Optional[Dict[str, Any]] = None
    for s in sorted(shots_so_far, key=lambda x: int(x.get("shot_id", 0) or 0)):
        if not isinstance(s, dict):
            continue
        raw_w = s.get("wardrobe") if isinstance(s.get("wardrobe"), dict) else s.get("wardrobe_map")
        if not isinstance(raw_w, dict):
            continue
        loc_id = str(s.get("location_id") or "").strip()
        sid = int(s.get("shot_id", 0) or 0)
        ch_idx = int(s.get("chapter_index", 0) or 0)
        kp_s = str(s.get("keyframe_prompt_en") or "")
        beat_s = f"{s.get('title') or ''} {s.get('thai_story_beat') or ''} {s.get('dialogue_or_narration_th') or ''}".strip()
        vis_s = [str(c) for c in (s.get("character_ids") or []) if str(c) in char_lookup]
        cur_interior = _detect_interior_tag(f"{beat_s} {kp_s}")
        has_redress = bool(REDRESS_BEAT_RE.search(f"{beat_s} {kp_s}"))
        has_outfit_change = bool(EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search(beat_s))
        if prev_shot_ref is None:
            same_scene_s = True
        else:
            same_scene_s, _sc_r = _resolve_scene_continuity(
                cur_loc=loc_id,
                prev_loc=str(prev_shot_ref.get("location_id") or ""),
                cur_ch=ch_idx,
                prev_ch=int(prev_shot_ref.get("chapter_index") or 0),
                cur_transition=str(s.get("scene_transition") or ""),
                cur_beat_title=beat_s,
                cur_kp=kp_s,
                prev_beat_title=str(prev_shot_ref.get("beat_s") or ""),
                prev_kp=str(prev_shot_ref.get("kp_s") or ""),
                cur_lighting=str(s.get("lighting_lock_en") or ""),
                prev_lighting=str(prev_shot_ref.get("lighting") or ""),
                cur_cont_mode=str(s.get("continuity_mode") or "new_cut"),
                loc_lookup=loc_lookup,
            )
        saved_layers_map = s.get("clothing_layers") if isinstance(s.get("clothing_layers"), dict) else {}

        for wcid, wval in raw_w.items():
            cid_s = str(wcid).strip()
            if cid_s not in char_lookup:
                continue
            c_obj_s = char_lookup[cid_s]
            is_female_s = _is_female_char_obj(c_obj_s)
            base_oid, wstate = parse_wardrobe_entry(str(wval or ""))
            if not base_oid and wstate != "nude":
                continue
            c_clause = _extract_char_prompt_clause(kp_s, cid_s)
            # Promote stale 'full' tags when the shot prompt/beat explicitly depicts nudity or torn/undressed clothes
            if wstate == "full":
                if (c_clause and FULL_NUDITY_PROMPT_RE.search(c_clause)) or (
                    len(vis_s) == 1 and FULL_NUDITY_BEAT_RE.search(beat_s)
                ):
                    wstate = "nude"
                elif c_clause and _is_char_undressed_or_disrupted(kp_s, cid_s, shot=None):
                    wstate = "partial"
            prev_meta = rolling.get(cid_s) or {}
            prev_base = str(prev_meta.get("base_outfit_id") or "").strip()
            prev_state = str(prev_meta.get("wear_state") or "full").strip().lower()
            prev_layers = prev_meta.get("clothing_layers") if isinstance(prev_meta.get("clothing_layers"), dict) else None
            thai_applies_s = (
                len(vis_s) == 1
                or (bool(c_obj_s.get("name")) and str(c_obj_s["name"]) in beat_s)
                or (is_female_s and bool(re.search(r"เธอ|หน้าอก|ทรวงอก|กระโปรง|ยกทรง|บรา|กางเกงใน|ช่องคลอด", beat_s)))
            )
            if (
                wstate == "partial"
                and (not prev_meta or not same_scene_s or prev_state == "full")
                and (
                    _is_wet_only_false_partial(
                        clause_en=c_clause or (kp_s if len(vis_s) == 1 else ""),
                        beat_th=beat_s,
                        is_female=is_female_s,
                        thai_applies=thai_applies_s,
                    )
                    or (
                        not (c_clause and _is_char_undressed_or_disrupted(kp_s, cid_s, shot=None))
                        and not _has_beat_undress_motivation(f"{beat_s} {s.get('dialogue_or_narration_th') or ''}")
                    )
                )
            ):
                wstate = "full"
            eff_base = base_oid or prev_base
            switched_outfit = bool(prev_base and eff_base and eff_base != prev_base and has_outfit_change)

            # Enforce monotonic non-regression within the same scene OR nested micro-container (sub_space)
            # Real location/zone changes (e.g. mall -> restroom -> parking lot) reset cleanly!
            if prev_meta and same_scene_s and not has_redress and not switched_outfit:
                if _WEAR_STATE_RANK.get(wstate, 0) < _WEAR_STATE_RANK.get(prev_state, 0):
                    wstate = prev_state

            saved_l = saved_layers_map.get(cid_s) if isinstance(saved_layers_map.get(cid_s), dict) else None
            extracted_l = _extract_clothing_layers_from_text(
                clause_en=c_clause or (kp_s if len(vis_s) == 1 else ""),
                beat_th=beat_s,
                is_female=is_female_s,
                wear_state=wstate,
                prev_layers=saved_l,
                thai_applies=thai_applies_s,
            )
            if prev_meta and same_scene_s and not has_redress and not switched_outfit and prev_layers:
                eff_layers = _merge_clothing_layers_monotonic(prev_layers, extracted_l, is_female_s)
            else:
                eff_layers = extracted_l

            label_th, desc_en = _resolve_outfit_desc(cid_s, eff_base)
            if wstate == "nude":
                desc_en = "COMPLETELY NUDE — ZERO clothing on body"
            stage_int, stage_name, stage_sub = _compute_unwrap_stage(eff_layers, wstate, is_female_s)
            rolling[cid_s] = {
                "base_outfit_id": eff_base,
                "wear_state": wstate,
                "clothing_layers": eff_layers,
                "unwrap_stage": stage_int,
                "unwrap_stage_name": stage_name,
                "unwrap_stage_sub": stage_sub,
                "label_th": label_th,
                "outfit_prompt_en": desc_en,
                "last_shot_id": sid,
                "location_id": loc_id,
                "interior_tag": cur_interior,
                "chapter_index": ch_idx,
            }
        prev_shot_ref = {
            "location_id": loc_id,
            "chapter_index": ch_idx,
            "beat_s": beat_s,
            "kp_s": kp_s,
            "lighting": str(s.get("lighting_lock_en") or ""),
        }
    return rolling


_OUTFIT_PARTIAL_ID_RE = re.compile(
    r"(?:_partial|_disheveled|_messy|_rumpled|_unbuttoned|_pulled_up|_pulled_down|_hiked_up|_torn|_ripped|_undressing|_slipped|_opened|_removed)$",
    re.IGNORECASE,
)
_OUTFIT_PARTIAL_LABEL_RE = re.compile(
    r"\(\s*(?:ร่นขึ้น|ร่นลง|หลุดลุ่ย|หลุดบางส่วน|กำลังถอด|ถอดออก|ปลดกระดุม|ขาด|ฉีกขาด|เปิดออก|ถลกขึ้น|ดึงลง|เปิดไหล่|partial|disheveled|messy|torn|ripped|unbuttoned|pulled\s+up|pulled\s+down|undressing)\s*\)",
    re.IGNORECASE,
)
_OUTFIT_PARTIAL_DESC_RE = re.compile(
    r"\b(?:fabric\s+pulled\s+up|pulled\s+up\s+high|being\s+pulled\s+(?:down|up|aside)|"
    r"hiked\s+up|disheveled\s+and\s+(?:pulled\s+up|unbuttoned|messy|sweaty)|"
    r"partially\s+(?:unbuttoned|undressed|removed|opened|slipped)|"
    r"being\s+removed|slipped\s+off\s+(?:the\s+|one\s+)?shoulder)\b",
    re.IGNORECASE,
)
_OUTFIT_STOPWORDS = frozenset({
    "a", "an", "the", "and", "or", "with", "of", "in", "on", "at", "to", "by", "for", "from", "over",
    "wearing", "wears", "dressed", "clothed", "outfit", "attire", "wear", "clothing", "clothes", "garment",
    "simple", "very", "slightly", "somewhat", "looking", "soft", "light", "clean", "neat", "but", "is", "are",
    "being", "fabric", "material", "texture", "clinging", "body", "lightweight", "revealing", "hint", "style",
    "aesthetic", "movement", "high", "low", "waist", "natural", "proportional", "proportion", "curves", "figure",
    "silhouette", "smooth", "fair", "skin", "tone", "tasteful", "quality", "expensive", "delicate", "gracefully",
    "fitted", "tight", "form", "fitting", "showing", "subtle", "highlights", "highlighting", "perfect", "lounging",
    "disheveled", "sweaty", "messy", "rumpled", "partially", "pulled", "up", "down", "hiked", "aside", "torn",
    "ripped", "unbuttoned", "chest", "collar", "deep", "neckline", "cleavage", "flowing", "structured", "signs",
    "age", "metallic", "accents", "worn", "out", "old", "new", "stretched", "large", "belly", "loose", "oversized",
    "flip", "flop", "sandals", "shoes", "sneakers", "heels", "boots", "slippers", "earrings", "jewelry", "necklace",
    "bracelet", "watch", "ring", "silver", "gold", "scratches", "left", "right", "finger", "plastic", "colorful",
    "belt", "bag", "thai", "intricate", "patterns", "embroidery", "pure", "rich", "classic", "comfortable",
    "short", "long", "plain", "everyday", "basic", "print", "printed", "and", "button",
})
_OUTFIT_GARMENT_TYPES = frozenset({
    "tshirt", "shirt", "blouse", "top", "camisole", "tank", "sweater", "hoodie", "jacket", "coat", "blazer",
    "dress", "gown", "robe", "loungewear", "pajamas", "sleepwear", "nightgown", "lingerie", "underwear", "bra",
    "panties", "bikini", "swimsuit", "uniform", "suit", "tuxedo", "apron", "kimono", "yukata", "sarong",
    "skirt", "shorts", "jeans", "trousers", "pants", "leggings", "slacks", "jumpsuit", "romper", "cardigan",
})
_OUTFIT_COLOR_GROUPS = {
    "white": "white", "ivory": "white", "cream": "white", "offwhite": "white",
    "black": "black", "charcoal": "black", "ebony": "black",
    "red": "red", "crimson": "red", "scarlet": "red", "fiery": "red", "maroon": "red", "burgundy": "red",
    "blue": "blue", "navy": "blue", "cobalt": "blue", "denim": "blue", "indigo": "blue",
    "green": "green", "olive": "green", "emerald": "green", "sage": "green", "khaki": "khaki",
    "pink": "pink", "rose": "pink", "magenta": "pink",
    "yellow": "yellow", "gold": "yellow", "mustard": "yellow",
    "purple": "purple", "violet": "purple", "lavender": "purple", "plum": "purple",
    "brown": "brown", "tan": "brown", "beige": "beige", "grey": "grey", "gray": "grey",
    "orange": "orange", "coral": "orange",
}


def _is_partial_outfit_variant(outfit_id: str, label_th: str, outfit_prompt_en: str) -> bool:
    """Detect whether an outfit entry represents a disheveled/partial wear-state rather than a distinct garment."""
    oid = str(outfit_id or "").strip()
    lbl = str(label_th or "").strip()
    desc = str(outfit_prompt_en or "").strip()
    if _OUTFIT_PARTIAL_LABEL_RE.search(lbl) or _OUTFIT_PARTIAL_DESC_RE.search(desc):
        return True
    if _OUTFIT_PARTIAL_ID_RE.search(oid):
        return True
    return False


def _normalize_outfit_tokens(outfit_text: str) -> Tuple[set[str], set[str], set[str]]:
    """Extract (core_tokens, garment_type_tokens, color_group_tokens) for outfit dedup matching."""
    txt = _strip_outfit_anatomy_hype(str(outfit_text or "")).lower()
    if not txt:
        return set(), set(), set()
    # Normalize compound clothing tokens before stripping punctuation
    txt = re.sub(r"\bt[\s-]+shirts?\b", "tshirt", txt)
    txt = re.sub(r"\bflip[\s-]+flops?\b", "flipflop", txt)
    txt = re.sub(r"\bnight[\s-]+gowns?\b", "nightgown", txt)
    txt = re.sub(r"\boff[\s-]+white\b", "offwhite", txt)
    txt = re.sub(r"\bworn[\s-]+out\b", "wornout", txt)
    txt = re.sub(r"\blow[\s-]+waist\b", "lowwaist", txt)
    txt = re.sub(r"\bbutton[\s-]+up\b", "buttonup", txt)
    txt = re.sub(r"\bplaid\b|\bcheckered\b|\bflannel\b", "plaid", txt)
    raw_words = re.findall(r"[a-z0-9]+", txt)
    core: set[str] = set()
    garments: set[str] = set()
    colors: set[str] = set()
    for w in raw_words:
        if len(w) <= 1 or w.isdigit():
            continue
        if w in _OUTFIT_COLOR_GROUPS:
            colors.add(_OUTFIT_COLOR_GROUPS[w])
        if w in _OUTFIT_GARMENT_TYPES:
            garments.add(w)
            core.add(w)
            continue
        if w in _OUTFIT_STOPWORDS:
            continue
        core.add(w)
    # Remove redundant "shirt" if "tshirt" is present
    if "tshirt" in core:
        core.discard("shirt")
        garments.discard("shirt")
    # Treat denim jeans vs jeans cleanly
    if "jeans" in garments:
        colors.discard("blue")  # blue denim implied unless explicitly contrasting
    return core, garments, colors


def _outfits_are_same_garment(desc_a: str, desc_b: str) -> bool:
    """Return True when two English outfit descriptions refer to the same base garment."""
    raw_a = re.sub(r"[^a-z0-9]+", " ", str(desc_a or "").lower()).strip()
    raw_b = re.sub(r"[^a-z0-9]+", " ", str(desc_b or "").lower()).strip()
    if not raw_a or not raw_b:
        return False
    if raw_a == raw_b:
        return True
    ta, ga, ca = _normalize_outfit_tokens(desc_a)
    tb, gb, cb = _normalize_outfit_tokens(desc_b)
    if not ta or not tb:
        return False
    # Reject explicit color clashes (e.g. white dress vs crimson dress, black shirt vs white ritual shirt)
    if ca and cb and ca.isdisjoint(cb):
        return False
    # Reject explicit garment-type clashes (e.g. dress vs t-shirt/shorts, student uniform vs band t-shirt)
    if ga and gb:
        g_inter = ga & gb
        g_union = ga | gb
        if not g_inter:
            return False
        # e.g. {tshirt, skirt} vs {blouse, skirt} -> blouse vs tshirt conflict
        if ("dress" in g_union or "robe" in g_union or "lingerie" in g_union or "loungewear" in g_union or "uniform" in g_union):
            if g_inter != g_union and len(g_inter) / len(g_union) < 0.6:
                return False
        if (("tshirt" in ga and "blouse" in gb) or ("blouse" in ga and "tshirt" in gb)):
            return False
    inter = len(ta & tb)
    if inter == 0:
        return False
    jaccard = inter / len(ta | tb)
    min_contain = inter / min(len(ta), len(tb))
    if jaccard >= 0.68:
        return True
    if min_contain >= 0.90 and inter >= 3:
        return True
    if min_contain == 1.0 and inter >= 2 and (not ga or ga == gb):
        return True
    return False


def deduplicate_scene_outfits(
    scene_outfits_map: Dict[str, Dict[str, Any]],
    char_lookup: Dict[str, Dict[str, Any]],
    shots: Optional[List[Dict[str, Any]]] = None,
    uploaded_outfits: Optional[set[str]] = None,
) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Tuple[str, bool]]]:
    """Collapse scene outfits that duplicate a character's `default_outfit_en` (full-body ref)
    or another outfit for the same character, plus partial/disheveled state variants.

    User-uploaded custom outfits are always preserved untouched.
    Returns (deduped_map, remap_table) where remap_table[old_oid] = (new_base_oid, force_partial).
    """
    uploaded_set = {str(x).strip().lower() for x in (uploaded_outfits or set()) if str(x).strip()}
    remap_table: Dict[str, Tuple[str, bool]] = {}
    deduped: Dict[str, Dict[str, Any]] = {}

    # Order non-uploaded non-partial entries after uploaded ones so canonical IDs prefer uploaded/full outfits
    def _sort_key(item: Tuple[str, Dict[str, Any]]) -> Tuple[int, int, str]:
        oid_k, meta = item
        is_up = bool(meta.get("uploaded_custom")) or oid_k.lower() in uploaded_set
        is_part = _is_partial_outfit_variant(
            oid_k,
            str(meta.get("label_th") or ""),
            str(meta.get("outfit_prompt_en") or ""),
        )
        return (0 if is_up else 1, 1 if is_part else 0, oid_k)

    kept_by_char: Dict[str, List[Tuple[str, str]]] = {}

    for oid_k, meta in sorted(scene_outfits_map.items(), key=_sort_key):
        if not isinstance(meta, dict):
            continue
        cid = str(meta.get("char_id") or "").strip()
        lbl = str(meta.get("label_th") or oid_k).strip()
        desc = str(meta.get("outfit_prompt_en") or "").strip()
        is_up = bool(meta.get("uploaded_custom")) or oid_k.lower() in uploaded_set
        is_part = _is_partial_outfit_variant(oid_k, lbl, desc)

        if is_up or not cid or not desc:
            deduped[oid_k] = dict(meta)
            if cid and desc:
                kept_by_char.setdefault(cid, []).append((oid_k, desc))
            continue

        # 1) Matches character's default_outfit_en (main full-body slot `เต็มตัว+ชุด`) -> remap to 'default'
        c_obj = char_lookup.get(cid) or {}
        default_desc = str(c_obj.get("default_outfit_en") or "").strip()
        if default_desc and _outfits_are_same_garment(desc, default_desc):
            force_part = is_part and not bool(_OUTFIT_PARTIAL_DESC_RE.search(default_desc))
            remap_table[oid_k] = ("default", force_part)
            continue

        # 2) Matches an already-kept scene outfit for the same character -> merge & remap
        matched_oid = ""
        matched_desc = ""
        for prev_oid, prev_desc in kept_by_char.get(cid, []):
            if _outfits_are_same_garment(desc, prev_desc):
                matched_oid = prev_oid
                matched_desc = prev_desc
                break
        if matched_oid:
            force_part = is_part and not bool(_OUTFIT_PARTIAL_DESC_RE.search(matched_desc))
            remap_table[oid_k] = (matched_oid, force_part)
            dst_meta = deduped[matched_oid]
            dst_used = list(dst_meta.get("used_in_shots") or [])
            for sid in (meta.get("used_in_shots") or []):
                if sid not in dst_used:
                    dst_used.append(sid)
            dst_meta["used_in_shots"] = dst_used
            continue

        deduped[oid_k] = dict(meta)
        kept_by_char.setdefault(cid, []).append((oid_k, desc))

    if shots and remap_table:
        for s in shots:
            if not isinstance(s, dict):
                continue
            w = s.get("wardrobe")
            if not isinstance(w, dict):
                continue
            for wcid, wval in list(w.items()):
                base_oid, wstate = parse_wardrobe_entry(str(wval or ""))
                if not base_oid or wstate == "nude":
                    continue
                oid_norm = sanitize_slug(base_oid, fallback_prefix=f"{wcid}_outfit")
                hit = remap_table.get(oid_norm) or remap_table.get(base_oid)
                if hit:
                    new_base, force_part = hit
                    new_state = "partial" if (wstate == "partial" or force_part) else wstate
                    w[wcid] = format_wardrobe_entry(new_base, new_state)
                    if new_base in deduped:
                        sid_val = s.get("shot_id")
                        if sid_val is not None:
                            u_list = deduped[new_base].setdefault("used_in_shots", [])
                            if sid_val not in u_list:
                                u_list.append(sid_val)

    return deduped, remap_table


def _format_known_scene_outfits_block(
    scene_outfits_map: Dict[str, Dict[str, Any]],
    char_lookup: Dict[str, Dict[str, Any]],
    max_items: int = 20,
    outfit_guidance_th: str = "",
) -> str:
    """Format previously declared scene outfits so the LLM reuses exact outfit_id values."""
    lines: List[str] = []
    if scene_outfits_map:
        for oid_k, o_meta in list(scene_outfits_map.items())[-max_items:]:
            if not isinstance(o_meta, dict):
                continue
            cid_o = str(o_meta.get("char_id") or "").strip()
            desc_o = str(o_meta.get("outfit_prompt_en") or "").strip()
            if not cid_o or not desc_o:
                continue
            lbl = str(o_meta.get("label_th") or oid_k).strip()
            cname = str((char_lookup.get(cid_o) or {}).get("name") or cid_o)
            lines.append(f"- [{cid_o}] ({cname}) `{oid_k}` ({lbl}): {desc_o[:200]}")
    guidance_lines: List[str] = []
    if str(outfit_guidance_th or "").strip():
        guidance_lines.append(f"- Story-wide wardrobe / setting guidance: {str(outfit_guidance_th).strip()}")
    for cid_g, c_g in (char_lookup or {}).items():
        hint_g = str((c_g or {}).get("outfit_hint_th") or "").strip()
        if hint_g:
            guidance_lines.append(f"- [{cid_g}] ({c_g.get('name', cid_g)}) user outfit hint: {hint_g}")
    guidance_block = (
        "User-Specified Wardrobe & Setting Guidance (HIGHEST PRIORITY — match setting & occupation, never personality tropes):\n"
        + "\n".join(guidance_lines)
        + "\n"
        if guidance_lines
        else ""
    )
    header = (
        guidance_block
        + "Wardrobe Deduplication Rule (STRICT):\n"
        "- Each character's `default_outfit_en` already has its own full-body reference slot — use `\"default\"` "
        "(or `\"default:partial\"` when disheveled/pulled up/unbuttoned/partially removed) in `wardrobe[char_id]` "
        "and NEVER register `default_outfit_en` in `scene_outfits`!\n"
        "- NEVER create a separate `scene_outfits` entry for a disheveled/pulled-up/torn/undressing state — "
        "use `\"<base_outfit_id>:partial\"` or `\"nude\"` instead!\n"
    )
    if not lines:
        return header + "\n"
    return (
        header
        + "Known Non-Default Scene Outfits (REUSE these exact `outfit_id` values — "
        "NEVER invent duplicate outfit IDs for the same clothes!):\n"
        + "\n".join(lines)
        + "\n\n"
    )


def _concise_garment_label(outfit_text: str, max_words: int = 9) -> str:
    """Extract a crisp clothing phrase (e.g. 'pale blue silk blouse and navy skirt') for inline ref binding."""
    txt = str(outfit_text or "").strip()
    if not txt:
        return ""
    txt = _strip_outfit_anatomy_hype(txt)
    txt = re.sub(
        r"^(?:wearing|wears|dressed\s+in|clothed\s+in|outfit\s*:\s*)\s*",
        "",
        txt,
        flags=re.IGNORECASE,
    ).strip()
    # Keep first sentence/segment before footwear/accessory tails
    head = re.split(r"[.;]", txt, maxsplit=1)[0].strip()
    head = re.sub(r"\s*,\s*(?:paired\s+with|with\s+(?:matching|delicate|gold|silver|black|brown)\s+(?:earrings|necklace|bracelet|watch|shoes|heels|sandals|boots|belt|bag)).*$", "", head, flags=re.IGNORECASE).strip()
    words = head.split()
    if len(words) > max_words:
        head = " ".join(words[:max_words]).rstrip(",;")
    return head.rstrip(",;.").strip()


_PASS2_PROP_OR_POSE_RE = re.compile(
    r"\b(?:hands?\s+(?:him|her|them)|passing|handing|reaching|picks?\s+up|picking\s+up|grabs?|grabbing|"
    r"pouring|holds?|holding|carries|carrying|opens?\s+the|opening\s+the|hugs?|hugging|embrac(?:es?|ing)|"
    r"kisses?|kissing|slaps?|slapping|pulls?|pulling|pushes?|pushing|shoves?|lifts?|lifting|drinks?|drinking|"
    r"signs?|signing|types?|typing|cup|mug|glass|bottle|phone|letter|envelope|document|folder|key|knife|gun|bag|tray|door|"
    r"motorcycle|motorbike|scooter|moped|pillion|straddl(?:e|es|ing)|sidesaddle|side[- ]saddle|handlebars?)\b|"
    r"หยิบ|จับ|ยื่น|ส่ง|รับ|ถือ|เปิด|กอด|ผลัก|ดึง|ดื่ม|เซ็น|จูบ|ตบ|อุ้ม|มอเตอร์ไซค์|จักรยานยนต์|ซ้อนท้าย|นั่งคร่อม|ไพล่ข้าง|หันข้าง",
    re.IGNORECASE,
)


def _shot_needs_pass2_expansion(shot: Dict[str, Any]) -> bool:
    """Decide whether a shot should go through Pass 2 single-shot cinematic prompt expansion."""
    focus = infer_framing_focus(shot)
    cids = [str(c) for c in (shot.get("character_ids") or []) if str(c).strip()]
    kp = str(shot.get("keyframe_prompt_en") or "").strip()
    bt = str(shot.get("thai_story_beat") or "").strip()
    wc = len(kp.split())

    if focus == "full_scene" and len(cids) >= 2:
        return True
    if focus == "full_scene" and _PASS2_PROP_OR_POSE_RE.search(f"{bt} {kp}"):
        return True
    if focus == "full_scene":
        floor = 210 if len(cids) >= 4 else (150 if len(cids) >= 2 else 105)
        if wc < floor:
            return True
    elif wc < 85:
        return True
    return False


def _resolve_outfit_desc_for_shot_char(
    cid: str,
    shot: Dict[str, Any],
    char_lookup: Dict[str, Dict[str, Any]],
    scene_outfits_map: Dict[str, Dict[str, Any]],
) -> Tuple[str, str, str]:
    """Return (base_outfit_id, wear_state, outfit_prompt_en) for a character in a shot."""
    c_obj = char_lookup.get(cid) or {}
    default_desc = str(c_obj.get("default_outfit_en") or "").strip()
    raw_w = shot.get("wardrobe") if isinstance(shot.get("wardrobe"), dict) else {}
    raw_entry = str(raw_w.get(cid) or "").strip()
    kp_shot = str(shot.get("keyframe_prompt_en") or "")
    beat_shot = f"{shot.get('title') or ''} {shot.get('thai_story_beat') or ''}".strip()
    vis_cids = [str(c) for c in (shot.get("character_ids") or []) if str(c) in char_lookup]
    c_clause = _extract_char_prompt_clause(kp_shot, cid)

    base_oid, wstate = parse_wardrobe_entry(raw_entry) if raw_entry else ("default", "full")
    if wstate == "full":
        if (c_clause and FULL_NUDITY_PROMPT_RE.search(c_clause)) or (
            len(vis_cids) == 1 and FULL_NUDITY_BEAT_RE.search(beat_shot)
        ):
            wstate = "nude"
        elif c_clause and _is_char_undressed_or_disrupted(kp_shot, cid, shot=None):
            wstate = "partial"

    if wstate == "nude":
        return "nude", "nude", "COMPLETELY NUDE — ZERO clothing on body (NEVER mention shirts, blouses, skirts, dresses, uniforms, or pants)"
    resolved_id = base_oid or "default"
    resolved_desc = default_desc
    if base_oid and base_oid != "default":
        o_key = sanitize_slug(base_oid, fallback_prefix="outfit")
        o_meta = scene_outfits_map.get(o_key)
        if isinstance(o_meta, dict) and o_meta.get("outfit_prompt_en"):
            resolved_id, resolved_desc = o_key, str(o_meta["outfit_prompt_en"]).strip()
        else:
            variants = c_obj.get("wardrobes") or c_obj.get("wardrobe_variants") or []
            v_hit = _lookup_variant(variants, base_oid) if isinstance(variants, list) else None
            if v_hit and v_hit.get("outfit_en"):
                resolved_id, resolved_desc = str(v_hit.get("id") or base_oid), str(v_hit["outfit_en"]).strip()
    if wstate == "partial":
        thai_shot_ctx = f"{shot.get('title') or ''} {shot.get('thai_story_beat') or ''} {shot.get('dialogue_or_narration_th') or ''}".strip()
        has_th_ctx = bool(re.search(r"[\u0E00-\u0E7F]", thai_shot_ctx))
        is_explicit_tear = bool(
            EXPLICIT_TEAR_BEAT_RE.search(thai_shot_ctx)
            or (not has_th_ctx and EXPLICIT_TEAR_EN_RE.search(c_clause or kp_shot))
        )
        if is_explicit_tear:
            return (
                resolved_id,
                "partial",
                f"PARTIALLY UNDRESSED / TORN ({resolved_desc}) — keep garments torn/ripped, unbuttoned, opened, hiked up, pulled down, or removed exactly as the scene describes; NEVER restore an intact full outfit",
            )
        return (
            resolved_id,
            "partial",
            f"PARTIALLY UNDRESSED / DISHEVELED ({resolved_desc}) — keep fabric INTACT and unripped (NOT torn, NOT shredded!); render it unbuttoned, slipped off the shoulder, crooked, rumpled, pulled aside, hiked up, or lowered exactly as the scene describes; NEVER restore a neatly dressed full outfit",
        )
    return resolved_id, wstate, resolved_desc


def expand_shot_prompt_pass2(
    *,
    shot: Dict[str, Any],
    prev_shot: Optional[Dict[str, Any]],
    char_lookup: Dict[str, Dict[str, Any]],
    loc_obj: Optional[Dict[str, Any]],
    scene_outfits_map: Dict[str, Dict[str, Any]],
    style_dir: str,
    intensity_dir: str,
    sleeping_char_ids: Optional[set[str]],
    excerpt_text: str,
    llm_url: str,
    llm_model: str,
    llm_api_key: Optional[str],
    temperature: float = 0.25,
    default_ethnicity: str = "",
) -> Optional[Dict[str, Any]]:
    """Pass 2: Dedicated single-shot Cinematic Prompt & Action-Blocking Expander.

    Gives the LLM full focus on ONE shot so multi-character scenes, crowd blocking,
    locked outfits, and static hand-prop grip geometry are described richly and accurately.
    """
    cids = [str(c) for c in (shot.get("character_ids") or []) if str(c) in char_lookup]
    focus = infer_framing_focus(shot)
    if len(cids) >= 4:
        word_target = "220-320 words"
    elif len(cids) >= 2:
        word_target = "160-220 words"
    elif focus in ("body_detail", "face_ecu", "object_atmosphere"):
        word_target = "70-130 words"
    else:
        word_target = "110-165 words"

    sleep_set = set(sleeping_char_ids or set())
    char_cards: List[Dict[str, Any]] = []
    for cid in cids:
        c_obj = char_lookup[cid]
        base_oid, wstate, o_desc = _resolve_outfit_desc_for_shot_char(cid, shot, char_lookup, scene_outfits_map)
        card: Dict[str, Any] = {
            "id": cid,
            "name": c_obj.get("name", cid),
            "visual_anchor_en": str(c_obj.get("visual_anchor_en") or "")[:220],
            "locked_outfit_id": f"{base_oid}:{wstate}" if wstate != "nude" else "nude",
            "wear_state": wstate,
            "locked_outfit_en": o_desc,
        }
        shot_layers_map = shot.get("clothing_layers") if isinstance(shot.get("clothing_layers"), dict) else {}
        c_layers = shot_layers_map.get(cid)
        if isinstance(c_layers, dict) and c_layers and wstate != "full":
            is_fem_p2 = _is_female_char_obj(c_obj)
            st_i_p2, _st_n_p2, st_sub_p2 = _compute_unwrap_stage(c_layers, wstate, is_fem_p2)
            layer_str = _format_clothing_layers_en(c_layers, is_fem_p2)
            if layer_str:
                card["clothing_layers_lock"] = (
                    f"{_format_unwrap_stage_lock_en(st_i_p2, st_sub_p2)} | {layer_str} — "
                    f"ONE-WAY GIFT-UNWRAPPING LOCK: NEVER put REMOVED/TORN/LOWERED garments back on!"
                )
        if cid in sleep_set:
            card["eye_state_lock"] = "ASLEEP / UNCONSCIOUS — MUST write 'eyes completely closed'"
        char_cards.append(card)

    ref_first_rule4 = (
        "4. REF-FIRST WARDROBE & UNDRESSING CONTINUITY (DO NOT HARDCODE OUTFIT COLORS/FABRICS!): "
        "Character/outfit reference cards are attached automatically and bound live from the Bible at render time. "
        "Therefore, for `wear_state` = `full` (default or scene outfit), DO NOT copy full `default_outfit_en`, hair descriptions, or garment colors/fabrics into `keyframe_prompt_en` — write ONLY `[char_id]` + concise gender/age (`woman`/`man`/`boy`/`girl`) + frame position + action/pose/gaze/hands/blocking! "
        "Only describe full clothes for `text_only_extra` supporting characters who have NO ref image. "
        "If `wear_state` is `nude`, render them completely unclothed with ZERO garment words (no shirt/blouse/skirt/dress/uniform/pants). "
        "If `wear_state` is `partial`, describe ONLY the garment STATE/DISPLACEMENT (e.g., `top pulled up to mid-torso revealing plain bra`, `bottoms pulled down to mid-thigh revealing panties`, `soaked with sweat`, `slipped off one shoulder`, `askew`, `rumpled` — NEVER write `torn`/`ripped` unless text says `ฉีก`/`ขาด`, and do NOT hardcode old outer garment colors; the renderer injects the live outfit name from Bible!). Never copy ALL-CAPS headers like 'PARTIALLY UNDRESSED / DISHEVELED' literally.\n"
        if REF_FIRST_DYNAMIC_WARDROBE
        else (
            "4. LOCKED OUTFITS & UNDRESSING CONTINUITY (ZERO DRIFT / ZERO RE-CLOTHING): Copy each character's outfit colors/garments faithfully in natural cinema prose inside THAT character's own sentence ONLY (NEVER copy ALL-CAPS headers like 'PARTIALLY UNDRESSED / DISHEVELED' literally into `keyframe_prompt_en`!). "
            "If `wear_state` is `nude`, render them completely unclothed with ZERO garment words (no shirt/blouse/skirt/dress/uniform/pants). "
            "If `wear_state` is `partial`, distinguish carefully: for disheveled/partially-undone Thai terms (`หลุดลุ่ย`, `หลุดบางส่วน`, `หล่นจากไหล่`, `เอียง`, `ยับ`, `ปลดกระดุม`, `ร่นขึ้น/ลง`), describe **intact unripped fabric** worn askew, slipped off the shoulder, rumpled, unbuttoned, pulled aside, hiked up, or lowered — NEVER write `torn`, `ripped`, `shredded`, or `damaged` unless the excerpt explicitly says `ฉีก`, `ขาด`, `ขาดวิ่น`, or `ฉีกขาด`! NEVER restore a neatly dressed `default_outfit_en` or swap clothing colors between characters!\n"
        )
    )
    loc_summary_p2 = (
        f"{loc_obj.get('name', '')}: {str(loc_obj.get('visual_prompt_en') or '')[:320]}"
        if isinstance(loc_obj, dict)
        else str(shot.get("location_id") or "")
    )
    p2_bedroom_pose_guide = ""
    p2_blob = f"{loc_summary_p2} {shot.get('thai_story_beat', '')} {shot.get('keyframe_prompt_en', '')} {excerpt_text[:1800]}"
    p2_is_explicit = "uncensored" in str(intensity_dir or "").lower() or "explicit" in str(intensity_dir or "").lower()
    if len(cids) == 2 and p2_is_explicit:
        if _RULE_TRIG_BEDROOM_COUPLE_RE.search(p2_blob) and _RULE_TRIG_INTIMATE_RE.search(p2_blob):
            p2_bedroom_pose_guide = "6B. " + _format_bedroom_couple_pose_guide().lstrip(" -")
        elif _RULE_TRIG_INTIMATE_RE.search(p2_blob):
            p2_bedroom_pose_guide = (
                "6B. ACTIVE INTIMATE HAND-CONTACT, LEG GEOMETRY & ZERO-FLOATING-ORAL LAW (ALL LOCATIONS!): "
                "(1) HANDS: NEVER leave either character's hands unmentioned, idle, or hidden behind their back — man's hands actively grip her waist/hips/buttocks or cup her breasts (or rest in her hair / hold her head during oral); woman's hands grip his shoulders/back/thighs/anchored base or brace on the bed/railing. "
                "(2) LEGS & KNEES (MANDATORY WHEN SHOWING SEX/GENITALS): ALWAYS state exact leg/knee/thigh placement for BOTH characters (missionary: her knees bent & raised with thighs spread wide apart, him between her parted thighs; doggy: her knees & shins cleanly ON TOP OF the mattress with hips elevated — NEVER write 'stretched horizontally' in doggy style!; cowgirl: her knees planted on mattress straddling his hips). Use Elevated 3/4 High-Angle or Bed-Level Side Profile for on-bed sex (NEVER Low-angle, which causes bed-sinking!). "
                "(3) ORAL: ALWAYS show the man's bare lower torso, hips, pelvis, and upper thighs directly flush in front of her face (Medium Shot / MCU — NEVER a disembodied 'close-up of her face and his penis' and NEVER 'holding/lifting his penis into her mouth'!).\n"
            )
    elif len(cids) >= 3 and p2_is_explicit:
        fem_cnt_p2 = sum(1 for cid in cids if _is_female_char_obj(char_lookup.get(cid) or {}))
        male_cnt_p2 = len(cids) - fem_cnt_p2
        if (
            fem_cnt_p2 == 1
            and male_cnt_p2 >= 2
            and (_RULE_TRIG_INTIMATE_RE.search(p2_blob) or _RULE_TRIG_THREESOME_1W2M_RE.search(p2_blob))
        ):
            p2_bedroom_pose_guide = "6B. " + _format_threesome_1w2m_pose_guide(
                extra_men_count=max(0, male_cnt_p2 - 2)
            ).lstrip(" -")
    p2_kissing_guide = ""
    if len(cids) >= 2 and _RULE_TRIG_KISSING_RE.search(p2_blob):
        p2_kissing_guide = (
            "6C. KISSING PHYSICS & ACTUAL LIP-TO-LIP CONTACT (กฎการจูบ — ZERO HOVERING FACES / ZERO ALMOST-KISS GAP!): "
            "NEVER write vague 'sharing a kiss', 'about to kiss', 'leaning in to kiss', or 'faces close together' (image models leave an air gap!). "
            "Frame in a tight 90-degree lateral Side Profile (true profile-to-profile) Close-up or Medium Close-up so noses, chins, and lips interlock cleanly (NEVER front-facing). "
            "(a) Mouth-to-mouth kiss (`จูบปาก`/`จูบกัน`/`บดจูบ`/`ประกบปาก`/`แลกลิ้น`): explicitly write `their lips pressed firmly and directly together in a real mouth-to-mouth kiss with ZERO air gap between their mouths`, `heads tilted slightly in opposite directions so noses brush past each other`, `both characters' eyes gently or tightly closed`, hand cupping cheek/jawline/back of neck, and chests pressed tightly together. "
            "(b) Cheek/forehead/neck kiss (`หอมแก้ม`/`จูบแก้ม`/`จูบหน้าผาก`/`จูบคอ`/`ไซ้คอ`): explicitly write `lips pressed directly and flush against the partner's cheek/forehead/neck skin with ZERO air gap` and eyes closed. "
            "Add `gap between lips, hovering faces, almost kissing, faces apart, looking at each other without kissing, open eyes staring, facing camera` to `negative_prompt_en`.\n"
        )
    # Strictly isolate Car vs Motorcycle geometry rules in Pass-2 (inject ONLY the vehicle type present in THIS shot)
    p2_vehicle_mode = _classify_shot_vehicle_mode(shot, loc_obj)
    p2_vehicle_guide = ""
    if p2_vehicle_mode == "car":
        p2_vehicle_guide = "6D. " + _CAR_INTERIOR_RULE_EN.lstrip(" -") + "\n"
    elif p2_vehicle_mode == "motorcycle":
        p2_vehicle_guide = "6D. " + _MOTORCYCLE_PILLION_RULE_EN.lstrip(" -") + "\n"
    elif p2_vehicle_mode == "both":
        p2_vehicle_guide = (
            "6D. " + _VEHICLE_MUTUAL_EXCLUSION_NOTE_EN.lstrip(" -") + "\n"
            + _CAR_INTERIOR_RULE_EN + "\n"
            + _MOTORCYCLE_PILLION_RULE_EN + "\n"
        )

    p2_eth = str(default_ethnicity or "").strip()
    p2_extras_ethnicity_rule = (
        f"6E. BACKGROUND PEOPLE & UNNAMED EXTRAS ETHNICITY LOCK (CRITICAL): This story is set in a {p2_eth} context. "
        f"Whenever ANY unnamed background people, bystanders, crowds, villagers, waiters, drivers, customers, office workers, students, or supporting extras appear in `keyframe_prompt_en`, "
        f"ALWAYS explicitly describe them as local {p2_eth} people (e.g., `local {p2_eth} villagers`, `{p2_eth} café patrons`, `a {p2_eth} taxi driver`, `everyday {p2_eth} bystanders with natural dark hair`) — "
        "NEVER leave extras as generic unspecified `people/crowd/bystanders/man/woman` (which causes image models to render Western/European or random foreign faces!). "
        "Only use another ethnicity if the novel excerpt explicitly specifies a foreigner/tourist/different nationality.\n"
        if p2_eth
        else ""
    )

    sys_prompt = (
        "You are an elite Film Cinematographer, Action Blocking Coordinator & Still-Frame Prompt Expander.\n"
        "You will expand ONE locked storyboard shot into a razor-sharp, richly detailed English still-frame prompt.\n"
        "STRICT RULES:\n"
        f"1. TARGET LENGTH: Write `keyframe_prompt_en` in crisp concrete English ({word_target}), ZERO Thai text.\n"
        "2. SINGLE FROZEN MOMENT: Depict ONE single physical peak instant (never chain sequential time jumps like 'then walks away' or 'moments later').\n"
        "3. SPATIAL LAYERS STRUCTURE (CRITICAL FOR 2+ / 4+ CHARACTERS): Organize `keyframe_prompt_en` cleanly in plain prose in this order: "
        "camera & composition -> foreground left/right -> midground left/center/right -> background & extras -> lighting & atmosphere. "
        "(NEVER print bracketed labels like `[Camera & Composition]` or `[Foreground Left/Right]` in `keyframe_prompt_en`!).\n"
        "   Write EACH visible character in their OWN clearly separated sentence starting with their exact `[char_id]` ONCE (never repeat `[char_id]`, never use an untagged alias like 'her son' or 'the woman' before `[char_id]`).\n"
        f"{ref_first_rule4}"
        "4B. NON-BLOOD SKIN MARKS (`รอยแดง`, `จ้ำแดง`, `รอยนิ้วมือ`, `รอยมือจับ`, `รอยบีบ`, `รอยแดงคล้ำ`, `รอยดูด`, `คิสมาร์ค`, `kiss mark`, `hickey`): "
        "Unless the excerpt explicitly describes blood or an open wound (`เลือด`/`บาดแผล`), describe them as **faint, soft pinkish-red / rose-tinted / muted plum subsurface skin flush or subtle hickey/grip impressions beneath smooth, clean, dry, intact skin** (positive phrasing only in `keyframe_prompt_en` — NEVER write `dark red`, `crimson`, `blood-red`, `scarlet`, `red stains`, or `smears`, which image models render as wet blood!). Put `blood, bleeding, bloody smears, open wound, cuts, scratches, gore, red paint, lipstick smear` in `negative_prompt_en`.\n"
        "4C. GARMENT DISPLACEMENT PHYSICS & UNDERWEAR LAYERING (REUSE `default:partial` / `outfit_id:partial`): "
        "When clothes are pulled up, hiked up, pulled down, unbuttoned, or removed, ALWAYS state (a) exact outer garment color/fabric matching the locked outfit, (b) intact anchor point (shoulders/collar/waistband), (c) bunched/gathered/pooled fabric folds at ONE exact height (`mid-torso`, `just below the chest`, `above collarbone`, `waist/hips`, `mid-thigh`, `above knees`, `around ankles`, or `pooled on the floor` — NEVER leave skirts/shirts vague or floating; legs stay inside leg openings unless fully stepped out), and (d) what is placed aside if removed. "
        "Normally humans wear **plain everyday underwear underneath outer clothes** — **women: 2 pieces (bra + panties); men: 1 piece only (briefs/boxers, NO bra/assumed undershirt)** — **UNLESS** the excerpt explicitly says no underwear (`ไม่ใส่ชุดชั้นใน`/`โนบรา`/`ไม่ใส่ยกทรง`/`ไม่ใส่กางเกงใน`/`braless`/`no panties`/`commando`): "
        "hide underwear when fully clothed; lifting/unbuttoning a **woman's** top reveals her **bra** first (bare breasts ONLY if braless or bra also moved/removed), while lifting/unbuttoning a **man's** shirt reveals his **bare chest** directly (unless an undershirt is stated); hiking up a skirt or lowering pants/shorts reveals **panties** (women) or **briefs/boxers** (men) first (bare groin ONLY if no underwear, underwear is also moved/removed, OR it is an active sex/penetration/oral/genital-display scene — in active sex/oral scenes, ALWAYS remove the man's pants AND briefs/boxers and clear/remove the woman's panties so the lower body/groin is completely bare and unobstructed; keeping a shirt on is fine if semi-clothed, or fully `nude` if undressed!). Keep underwear plain (not flashy lace unless described) and consistent across consecutive shots.\n"
        "4D. HAND-UNDER-CLOTHING OCCLUSION & FABRIC TENTING (ล้วงมือใต้เสื้อ / สอดมือเข้าในเสื้อ-กระโปรง-กางเกง โดยไม่ได้ถอดออก): "
        "When a hand reaches/slips underneath clothing that stays WORN & INTACT, NEVER describe hidden fingers touching bare skin directly and NEVER contradict states with `unbuttoned`/`pulled aside`/`open`/`through the fabric`. Describe ONLY visible surface geometry: "
        "(a) outer garment stays worn intact & opaque (`full` — use `partial` only if already disheveled), "
        "(b) ONE concrete entry edge (`bottom hem at waist`, `side hem`, `loose neckline/collar`, or `waistband`) with the visible forearm/wrist angled inward and disappearing cleanly behind the lifted fabric edge casting a narrow shadowed gap over the wrist, "
        "(c) explicitly state hand & fingers are **completely hidden underneath the opaque fabric** (zero bare fingers visible outside), and "
        "(d) describe **fabric tenting / a raised hand-shaped bulge pushing outward from beneath the cloth with taut radiating tension creases** over the exact target area (chest/waist/hip/thigh). "
        "Add `hand clipping through clothes, fingers floating on top of shirt, extra hand, open unbuttoned shirt, torn fabric` to `negative_prompt_en`.\n"
        "5. NATURAL LYING, SITTING & SLEEPING GRAVITY PHYSICS (กฎการนอน/นั่งบนเตียง โซฟา เก้าอี้ และคนหลับ/หมดสติ — ZERO SINKING, CLIPPING, FLOATING HEAD, OR HOVERING HIPS): "
        "(a) SLEEPING / UNCONSCIOUS (หลับ/สลบ/หมดสติ): upright portrait refs bleed tense lifted necks into lying shots! Always write `eyes completely closed and eyelids shut` AND explicitly anchor full dead-weight gravity: back or side of head resting heavily and flat ON TOP OF the firm pillow/mattress (or slumped heavily against the solid chair backrest/armrest/shoulder if seated), hair splayed flat across the pillow/sheet, completely limp relaxed neck muscles (zero lifted head, zero straining neck), shoulders resting flat ON TOP OF the solid mattress surface, slack relaxed face, and limp dead-weight arms/hands. "
        "(b) LYING ON BED / SOFA / FLOOR (นอนบนเตียง/โซฟา — SOLID SURFACE, ZERO SINKING INTO BED): NEVER write 'sinking into the bed/mattress' (image models literally clip/submerge the body inside the mattress!). ALWAYS place a character lying on a bed **centered horizontally ON TOP OF the firm solid surface of the mattress**, with their **head resting flat ON TOP OF the pillows near the headboard** and their full torso, hips, and legs clearly visible ABOVE the bedsheet along the length of the bed with crisp contact shadows underneath (NEVER slumped against the vertical side edge of the bed, sliding off the mattress, or merged/submerged into the mattress!). Use a slightly elevated **3/4 High-Angle (30-45° looking down onto the mattress)**, **Bed-Level Side Profile**, or **Top-Down Overhead** camera angle so the solid top plane of the mattress clearly supports the full body. State sheet/blanket layering unambiguously (either lying ON TOP OF the smooth duvet, OR tucked neatly beneath a folded blanket pulled up to waist/chest with upper torso & arms clearly above the mattress). "
        "(c) SITTING ON CHAIR / SOFA / BED EDGE (นั่งบนเก้าอี้/โซฟา/ขอบเตียง — SOLID 3-POINT CONTACT): anchor all 3 solid contact points so limbs never clip through furniture: (1) spine/back clearly supported against the solid backrest (or leaning forward with elbows braced on thighs/table), (2) hips and thighs resting squarely ON TOP OF the firm seat cushion/mattress edge with a crisp boundary between clothing and upholstery (zero hovering, zero sinking/phasing into the cushion), and (3) knees bent cleanly over the front edge of the seat with feet planted flat on the floor (or legs curled clearly ON TOP OF the cushion; omit hidden lower legs/shoes when behind a solid table), and arms resting clearly ON TOP OF armrests, lap, or table.\n"
        "6. 3D CAMERA, OCCLUSION, OTS 2-PERSON GEOMETRY, PEEKING & CANDID GAZE: Obey rear-view/OTS face occlusion strictly! "
        "OVER-THE-SHOULDER (OTS) IS A CAMERA VIEWPOINT PAST ONE EXISTING `[char_id]`'S SHOULDER — NEVER A 3RD PHANTOM SHOULDER: "
        "In a 2-person OTS shot (`[char_A]` & `[char_B]`), there are EXACTLY 2 PEOPLE TOTAL: (1) foreground OTS anchor (`[char_A]`) seen strictly from behind at one foreground edge (ONLY blurred back of head, hair, ear edge, and ONE shoulder/upper-back clothing — ZERO face, eyes, tears, mouth, expression, or front clothing, and NEVER tag `[char_A]` a second time!), and (2) sharp focal subject (`[char_B]`) in the midground facing `[char_A]` (the ONLY visible face). "
        "NEVER write generic/unowned 'from behind a blurred shoulder' while showing both characters' faces, and NEVER describe `[char_A]`'s face after placing the camera behind `[char_A]`'s shoulder! "
        "If BOTH characters' facial expressions must be visible at once (e.g. menacing whisper + terrified teary reaction), DO NOT use OTS — frame as a Two-Shot (`Medium Close-up`/`Medium Shot`) with zero 'over-the-shoulder'/'blurred shoulder' phrasing. Also obey "
        "one-sided screens/photos, MOBILE PHONE CALL SPLIT-SCREEN (ฉากคุยโทรศัพท์มือถือ 2 ฝั่ง — when 2 characters in separate locations talk on mobile phones, NEVER put the remote caller physically in the background/doorway of the same room! Use `shot_type: 'Split-Screen'` — a clean vertical split-screen diptych divided down the center by a crisp thin vertical line: LEFT PANEL shows `[char_A]` in their own room/location holding a smartphone to their ear in 3/4 profile facing slightly right toward the divider, RIGHT PANEL shows `[char_B]` in their own separate room/location holding a smartphone to their ear in 3/4 profile facing slightly left toward the divider, with distinct lighting/background on each side; NEVER put 'split screen' or 'multi-panel' in `negative_prompt_en` for Split-Screen shots!), TV/GAMING/WATCHING-SCREEN ONE-SIDE-ONLY LAW (identical to phones — a single camera CANNOT show both viewers' faces AND the TV screen! Choose STRICTLY ONE: (a) Front Reaction showing faces ONLY, ZERO TV in frame — NEVER write the nouns 'television', 'TV', 'TV screen', or 'monitor' anywhere in keyframe_prompt_en, not even 'light of a television screen', because image models will draw a TV on the wall behind them! Write ONLY 'flickering cool blue-and-cyan off-frame light from in front illuminating their faces', with all viewers seated facing the SAME forward/diagonal off-frame direction holding controllers aimed forward, and put 'tv, television, tv screen, monitor' in negative_prompt_en; OR (b) Rear/OTS behind the sofa showing ONLY the backs of their heads/shoulders — ZERO face/eye/expression words — looking straight ahead toward the glowing TV screen on the far wall), "
        "no shoes/lower legs when seated behind solid tables, zero off-frame unseen hands in `full_scene`, "
        "and zero camera-staring (give every awake visible character an explicit head angle + off-camera gaze target inside the scene). "
        "For GOSSIP / WHISPERING / RUMOR / SOCIAL SCRUTINY scenes (ชาวบ้านซุบซิบ / นินทา / สายตาเหยียดหยาม), NEVER line villagers up in a straight row, give unnamed extras sharp faces, invent `[villager_1]` tags, or write abstract 'public scrutiny'. Use ONE cinematic staging pattern: "
        "(A) Foreground-blur gossip (heavily out-of-focus/silhouetted organic huddle of 2-3 anonymous locals closest to the lens with heads tilted together and cupped hand, no clear faces) framing the sharply focused protagonist reacting in midground; "
        "(B) Over-the-Shoulder past the blurred back-of-head/shoulder of the protagonist (zero face/gaze words) looking toward a soft-focus, backlit huddle of villagers whispering together; OR "
        "(C) Anonymous Silhouette/Shadow cutaway of 2-3 figures huddled under warm lantern/doorway backlight. "
        "For PEEKING / HIDING / EAVESDROPPING behind a pillar/wall/door/curtain, do NOT force a visible face for the observer — show only a subtle partial cue from behind (back of head/hair, faint edge of one ear, blurred shoulder, or edge silhouette) so rear head reference (`__head_back.png`) can be used directly. "
        "Describe real obstacle material/color/natural room shading in positive phrasing (never write 'white pillar creating a dark blurred edge' or mention 'black bar'). "
        "Order Z-depth strictly CLOSEST-TO-LENS -> FARTHEST along ONE forward line-of-sight: (1) full-height real-material foreground obstacle filling 25-40% of one side (softly blurred), "
        "(2) the observer tucked right behind that edge seen from rear/back-3/4 view with only back of head/hair, ear edge, and blurred shoulder visible (zero gaze/face/expression words), "
        "(3) an open empty depth gap, and (4) the target/doorway/distant pair smaller along the SAME forward line-of-sight facing only each other and unaware.\n"
        f"{p2_bedroom_pose_guide}"
        f"{p2_kissing_guide}"
        f"{p2_vehicle_guide}"
        f"{p2_extras_ethnicity_rule}"
        "7. NATURAL PROPORTIONS, NO LITERAL METAPHORS & POSE FLAG: Never use bust/curve hype words (`voluptuous`, `voluminous`, `large breasts`, `busty`, `huge`). "
        "NEVER translate Thai poetic metaphors/similes literally into `keyframe_prompt_en` (FORBID `like melting wax`, `fluid like wax`, `turned to stone`, `burning with fire`, `electric sparks`, `like a puppet/kitten` — image models literally turn skin/clothes into wax, stone, or flames!). "
        "ALWAYS translate metaphorical feelings (e.g., `ละลายเหมือนขี้ผึ้งลนไฟ`, `อ่อนระทวย`, `ร้อนเป็นไฟ`, `ตัวแข็งเป็นหิน`) into realistic human body language & micro-expressions: flushed cheeks, biting lower lip or softly parted lips, half-lidded glazed eyes, head tilted back, light sheen of sweat on collarbone, or a hand gently caressing her own chest/collarbone/neck. "
        "Set `needs_pose_ref: true` + short English `pose_hint_en` ONLY if this shot involves tricky physical contact/posture (embrace, struggle, carrying, lifting, complex prop handoff, intimate pose).\n"
        f"8. Visual Style: {style_dir}\n"
        f"9. Content Tone: {intensity_dir}\n\n"
        "Return ONLY valid JSON:\n"
        "{\n"
        '  "keyframe_prompt_en": "expanded crisp English still-frame prompt",\n'
        '  "motion_prompt_en": "updated concise English motion choreography starting from this exact keyframe",\n'
        '  "needs_pose_ref": false,\n'
        '  "pose_hint_en": ""\n'
        "}"
    )

    prev_note = ""
    if isinstance(prev_shot, dict):
        prev_kp_str = str(prev_shot.get("keyframe_prompt_en") or "")
        prev_vlock = ""
        if p2_vehicle_mode == "car":
            prev_drv = _extract_vehicle_driver_cid(prev_kp_str, "car")
            if prev_drv:
                prev_vlock = f" | LOCKED CAR DRIVER FROM PREV SHOT: [{prev_drv}] MUST remain in front-right driver's seat behind steering wheel (do NOT swap seats!)"
        elif p2_vehicle_mode == "motorcycle":
            prev_rdr = _extract_vehicle_driver_cid(prev_kp_str, "motorcycle")
            if prev_rdr:
                prev_vlock = f" | LOCKED MOTORCYCLE RIDER FROM PREV SHOT: [{prev_rdr}] MUST remain in front gripping handlebars (do NOT swap rider & pillion!)"
        prev_note = (
            f"Previous Shot #{prev_shot.get('shot_id')} ({prev_shot.get('location_id', '')}): "
            f"{str(prev_shot.get('thai_story_beat') or '')[:180]} | "
            f"Lighting: {str(prev_shot.get('lighting_lock_en') or '')[:120]}"
            f"{prev_vlock}"
        )

    loc_summary = (
        f"{loc_obj.get('name', '')}: {str(loc_obj.get('visual_prompt_en') or '')[:320]}"
        if isinstance(loc_obj, dict)
        else str(shot.get("location_id") or "")
    )

    user_prompt = (
        f"Shot #{shot.get('shot_id')} — {shot.get('title', '')}\n"
        f"Shot Type: {shot.get('shot_type', '')} | Camera Angle: {shot.get('camera_angle', '')} | "
        f"Framing Focus: {focus} | Mood: {shot.get('mood', '')}\n"
        f"Thai Story Beat: {shot.get('thai_story_beat', '')}\n"
        f"Dialogue/Narration: {shot.get('dialogue_or_narration_th', '')}\n"
        f"Lighting Lock: {shot.get('lighting_lock_en', '')}\n"
        f"Location: {loc_summary}\n"
        + (f"{prev_note}\n" if prev_note else "")
        + f"\nLocked Characters & Outfits:\n{json.dumps(char_cards, ensure_ascii=False)}\n\n"
        f"Draft keyframe_prompt_en (expand & sharpen without drifting outfits/plot):\n{shot.get('keyframe_prompt_en', '')}\n\n"
        f"Relevant Novel Excerpt (for exact grounding):\n{excerpt_text[:1800]}"
    )

    base_max_tokens = 1600 if len(cids) >= 4 else 1200
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            res = call_llm_json(
                llm_url=llm_url,
                model=llm_model,
                messages=[
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                api_key=llm_api_key,
                temperature=max(0.15, min(0.45, temperature - (0.05 if attempt else 0.0))),
                max_tokens=base_max_tokens + (300 if attempt else 0),
            )
            if isinstance(res, dict) and str(res.get("keyframe_prompt_en") or "").strip():
                return res
            last_exc = ValueError("empty keyframe_prompt_en in Pass-2 response")
        except Exception as exc:
            last_exc = exc
        if attempt == 0:
            print(f"  [Pass-2 Expander Retry] Shot #{shot.get('shot_id')} retry 1 after: {last_exc}", flush=True)
    print(f"  [Pass-2 Expander Warn] Shot #{shot.get('shot_id')} skipped ({last_exc}) -> keeping Pass-1 prompt.")
    return None


def _estimate_text_tokens(text: str) -> int:
    """Conservative token estimator for mixed English/JSON + Thai text (Qwen BPE)."""
    if not text:
        return 0
    thai_chars = sum(1 for ch in text if "\u0e00" <= ch <= "\u0e7f")
    other_chars = len(text) - thai_chars
    return int(thai_chars / 1.45 + other_chars / 3.4) + 12


# Conditional rule-pack triggers for dynamic storyboard system-prompt injection.
# Heavy scenario-specific 3D physics blocks (motorcycle, peeking, vehicles, screens, etc.)
# are injected ONLY when the current chapter/segment excerpt actually involves them,
# keeping base prompts lean on local 10-12GB GPUs without losing any rule accuracy.
_RULE_TRIG_PEEKING_RE = re.compile(
    r"แอบ(?:ดู|มอง|ฟัง|ซ่อน|ส่อง|ชำเลือง|แง้ม)|ซุ่ม(?:ดู|มอง)|ชำเลืองมอง|ลอดช่อง|แง้ม(?:ประตู|ม่าน)|"
    r"มู่ลี่|หลัง(?:เสา|ประตู|กำแพง|ตู้|พุ่มไม้)|ซ่อนตัว|หลบมุม|"
    r"\b(?:peek(?:s|ing|ed)?|spy(?:ing|ed)?|eavesdrop(?:s|ping|ped)?|hid(?:e|es|ing)\s+behind|"
    r"conceal(?:ed|s|ing)?\s+(?:behind|observer)|behind\s+(?:a|the)\s+(?:pillar|column|wall|door|curtain|corner)|"
    r"door\s+(?:gap|crack|slit)|venetian\s+blinds?|peep(?:s|ing)?)\b",
    re.IGNORECASE,
)
_RULE_TRIG_PHONES_RE = re.compile(
    r"มือถือ|โทรศัพท์|สมาร์ทโฟน|โทรหา|โทรมา|โทรไป|โทรคุย|คุยสาย|รับสาย|วางสาย|ต่อสาย|สายเรียกเข้า|ปลายสาย|"
    r"หน้าจอ|คอม(?:พิวเตอร์)?|โน้ตบุ๊ก|แล็ปท็อป|แท็บเล็ต|ทีวี|โทรทัศน์|"
    r"เกม|เกมส์|เล่นเกม|ดูเกม|ดูทีวี|ดูหนัง|ดูซีรีส์|ดูบอล|จอย(?:เกม)?|คอนโซล|เพลย์สเตชัน|"
    r"รูปถ่าย|ภาพถ่าย|กรอบรูป|หนังสือ|เอกสาร|จดหมาย|แชท|ไลน์|คลิป|วิดีโอ|"
    r"\b(?:smart\s?phone|phone\s+call|on\s+the\s+phone|telephone|phone|screen|monitor|laptop|computer|tablet|tv|television|"
    r"video\s+games?|gaming|console|controller|gamepad|playstation|xbox|"
    r"photo(?:graph)?|picture\s+frame|book|letter|document|newspaper|video|clip|chat|text\s+message)\b",
    re.IGNORECASE,
)
_PHONE_CALL_RE = re.compile(
    r"โทรศัพท์(?:มา|ไป|หา|คุย)?|โทรมา|โทรหา|โทรไป|โทรคุย|คุยโทรศัพท์|คุยสาย|รับสาย|วางสาย|ต่อสาย|สายเรียกเข้า|ปลายสาย|เสียง(?:จาก|ใน|ตาม)สาย|"
    r"\b(?:phone\s+call|on\s+the\s+phone|talking\s+on\s+(?:the\s+|a\s+|her\s+|his\s+)?(?:smart\s?)?phone|"
    r"calls?\s+(?:her|him|them)\s+on\s+the\s+phone|calling\s+(?:her|him|them)|telephone\s+call|"
    r"(?:holds?|holding|presses?|pressing)\s+(?:a\s+|her\s+|his\s+)?(?:smart\s?)?phone\s+to\s+(?:her|his)\s+ear)\b",
    re.IGNORECASE,
)
_SPLIT_SCREEN_SHOT_RE = re.compile(
    r"\b(?:split[\s-]?screen|diptych|two[\s-]?panel|side[\s-]?by[\s-]?side\s+(?:split|panel|frame)|vertical\s+divid(?:er|ing\s+line))\b|"
    r"แบ่งซีน|แบ่งครึ่ง|แบ่ง\s*2\s*(?:ด้าน|ฝั่ง)|แบ่งสอง(?:ด้าน|ฝั่ง)",
    re.IGNORECASE,
)


def _is_split_screen_shot(shot: Dict[str, Any]) -> bool:
    probe = f"{shot.get('shot_type') or ''} {shot.get('camera_angle') or ''} {str(shot.get('keyframe_prompt_en') or '')[:320]}"
    return bool(_SPLIT_SCREEN_SHOT_RE.search(probe))


def _strip_split_screen_from_negative(neg: str) -> str:
    if not neg:
        return ""
    parts = [p.strip() for p in neg.split(",") if p.strip()]
    filtered = [
        p
        for p in parts
        if not re.search(r"\b(?:split[\s-]?screen|multi[\s-]?panel|diptych|two[\s-]?panel)\b", p, re.IGNORECASE)
    ]
    return ", ".join(filtered)
_SHARED_SCREEN_WATCHING_RE = re.compile(
    r"เล่นเกม|ดูเกม|ดูทีวี|ดูโทรทัศน์|ดูหนัง|ดูซีรีส์|ดูบอล|จอย(?:เกม)?|หน้าจอทีวี|จอทีวี|"
    r"\b(?:play(?:s|ing|ed)?\s+(?:a\s+)?(?:video\s+)?games?|watch(?:es|ing|ed)?\s+(?:a\s+|the\s+)?(?:tv|television|game|video\s+game|movie|film|match|show|screen)|"
    r"television\s+screen|tv\s+screen|gaming\s+(?:monitor|screen|console)|game\s+controllers?|gamepads?)\b",
    re.IGNORECASE,
)
_GROUP_CHAR_RE = re.compile(
    r"กลุ่ม|พวกเพื่อน|ฝูงชน|ชาวบ้าน|เพื่อนๆ|"
    r"\b(?:group\s+of|crowd\s+of|gang\s+of|bunch\s+of|classmates|friends|teenagers|teenage\s+boys|teenage\s+girls|bystanders|onlookers|villagers|neighbors|neighbours|housewives|shoppers|patrons|students)\b",
    re.IGNORECASE,
)


def _is_group_char_obj(c_obj: Optional[Dict[str, Any]]) -> bool:
    if not isinstance(c_obj, dict):
        return False
    probe = " ".join(
        str(c_obj.get(k) or "")
        for k in ("name", "description_th", "visual_anchor_en", "portrait_prompt_en")
    )
    return bool(_GROUP_CHAR_RE.search(probe))


_UNIFIED_GAZE_TARGET_RE = re.compile(
    r"จ้องมอง|แอบมอง|หันมอง|เหลียวมอง|มองตาม|มองขึ้น|มองลง|รุมมอง|มุงดู|ดูนั่น|ชี้ไปที่|ชี้ให้ดู|"
    r"สายตา(?:หิวกระหาย|ตำหนิ|เยาะเย้ย|หื่น|อยากรู้อยากเห็น|ทุกคู่|ของผู้คน)|ท่ามกลางสายตา|"
    r"\b(?:voyeuristic\s+gaze|predatory\s+gaze|hungry[,\s]+(?:mocking\s+)?gazes?|"
    r"staring\s+(?:up(?:ward)?\s+|down(?:ward)?\s+|intently\s+)?at|"
    r"gazes?\s+(?:directed|locked|fixed|following)\s+(?:up(?:ward)?|down(?:ward)?|on|at|toward|her|him)|"
    r"eyes?\s+(?:locked|fixed|glued|wide)\s+(?:up(?:ward)?\s+|down(?:ward)?\s+)?(?:on|at|toward)|"
    r"all\s+(?:eyes|heads|faces|gazes)\s+(?:turned|tilted|focused|directed|locked)|"
    r"onlookers?|bystanders?|gawking|ogling|leering\s+(?:up(?:ward)?\s+)?at|"
    r"pointing\s+(?:up(?:ward)?\s+)?at|watching\s+(?:her|him|them)\s+(?:from|as|walk|ascend|leave|pass))\b",
    re.IGNORECASE,
)
_RULE_TRIG_MOTORCYCLE_RE = re.compile(
    r"มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ซ้อนท้าย|เบาะซ้อนท้าย|"
    r"(?:พี่|รถ|นั่ง|ซ้อน|เรียก)?วินมอเตอร์ไซค์|(?:พี่|นั่ง|ซ้อน|เรียก)วิน(?![ก-ฮ])|"
    r"แฮนด์(?:รถ|มอเตอร์ไซค์|จักรยานยนต์)|หมวกกันน็อก|พักเท้า(?:หลัง|รถ)?|"
    r"\b(?:motorcycles?|motorbikes?|scooters?|mopeds?|big\s*bikes?|vespas?|pillion|handlebars?|footpegs?|sidesaddle|side[- ]saddle)\b",
    re.IGNORECASE,
)
_MOTO_PHRASE_STRIP_RE = re.compile(
    r"(?:ขึ้น|ลง|ใน|ขับ|ขี่|จอด|นั่ง|ซ้อน(?:ท้าย)?|เบาะหลัง|เบาะหน้า|คนขับ|คนขี่|แฮนด์)?\s*"
    r"(?:รถ)?(?:มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|วินมอเตอร์ไซค์)|"
    r"\b(?:motorcycle|motorbike|scooter|moped|big\s*bike|vespa)\s+"
    r"(?:rider|driver|passenger|seat|rear\s+seat|back\s+seat|front\s+seat|pillion|handlebars?)\b|"
    r"\b(?:rider|driver|passenger|rear\s+seat|back\s+seat|front\s+seat|pillion)\s+(?:of|on)\s+(?:the\s+|a\s+)?(?:motorcycle|motorbike|scooter|moped|big\s*bike|vespa|bike)\b",
    re.IGNORECASE,
)
_RULE_TRIG_VEHICLES_RE = re.compile(
    r"รถยนต์|รถเก๋ง|รถกระบะ|รถตู้|รถแท็กซี่|รถเบนซ์|รถหรู|รถสปอร์ต|รถบ้าน|รถเอสยูวี|รถซีดาน|รถปิกอัพ|"
    r"แท็กซี่|ห้องโดยสาร|พวงมาลัย|กระจกมองหลัง|กระจกหน้ารถ|กระจกรถ|คอนโซลหน้า|เบาะข้างคนขับ|เข็มขัดนิรภัย|ประตูรถ|"
    r"(?:ขึ้น|ลง|ใน|ขับ|จอด|เปิดประตู|ปิดประตู)รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า|ไฟ|เมล์|บัส)|"
    r"เบาะ(?:หลัง|หน้า)รถ(?!มอเตอร์ไซค์|มอไซค์|จักรยานยนต์|บิ๊กไบค์|สกู๊ตเตอร์|เวสป้า)|"
    r"\b(?:cars?|taxi|taxis|cab|sedans?|suvs?|vans?|minivans?|pickup\s+trucks?|trucks?|limos?|limousines?|coupes?|hatchbacks?|"
    r"steering\s+wheel|windshield|windscreen|rearview\s+mirror|car\s+interior|car\s+cabin|car\s+doors?|car\s+windows?|car\s+seats?|"
    r"dashboard|glove\s*box|seat\s*belts?|center\s+console|front\s+passenger\s+seat)\b",
    re.IGNORECASE,
)
_AMBIGUOUS_CAR_SEAT_RE = re.compile(
    r"เบาะหลัง|เบาะหน้า|คนขับ|\b(?:back\s*seat|rear\s+seat|front\s+seat|driver'?s\s+seat)\b",
    re.IGNORECASE,
)


def _detect_vehicle_modes(text: str) -> Tuple[bool, bool]:
    """Return (has_car, has_motorcycle) with strict disambiguation so motorcycle phrases never falsely trigger car rules."""
    raw = str(text or "")
    if not raw:
        return False, False
    has_moto = bool(_RULE_TRIG_MOTORCYCLE_RE.search(raw))
    cleaned_for_car = _MOTO_PHRASE_STRIP_RE.sub(" ", raw)
    has_car = bool(_RULE_TRIG_VEHICLES_RE.search(cleaned_for_car))
    if not has_car and not has_moto and _AMBIGUOUS_CAR_SEAT_RE.search(cleaned_for_car):
        has_car = True
    return has_car, has_moto


def _classify_shot_vehicle_mode(shot: Dict[str, Any], loc_obj: Optional[Dict[str, Any]] = None) -> str:
    """Classify a single shot as 'car', 'motorcycle', 'both', or 'none' to prevent cross-vehicle rule bleed."""
    loc_text = ""
    if isinstance(loc_obj, dict):
        loc_text = f"{loc_obj.get('name', '')} {str(loc_obj.get('visual_prompt_en') or '')[:320]}"
    else:
        loc_text = str(shot.get("location_id") or "")
    blob = " ".join(
        [
            str(shot.get("title") or ""),
            str(shot.get("thai_story_beat") or ""),
            str(shot.get("keyframe_prompt_en") or ""),
            loc_text,
        ]
    )
    has_car, has_moto = _detect_vehicle_modes(blob)
    if has_car and has_moto:
        return "both"
    if has_car:
        return "car"
    if has_moto:
        return "motorcycle"
    return "none"


def _extract_vehicle_driver_cid(kp: str, mode: str) -> str:
    """Extract the tagged `[char_id]` currently assigned as the car driver or motorcycle front rider in `kp`."""
    if not kp:
        return ""
    if mode == "car":
        m = re.search(
            r"\[(char_[a-z0-9_]+)\][^.\n]{0,140}\b(?:driver'?s\s+seat|behind\s+the\s+steering\s+wheel|"
            r"(?:gripping|holding|hands?\s+on)\s+(?:the\s+)?steering\s+wheel|driving\s+(?:the\s+|a\s+)?(?:car|sedan|suv|taxi|truck|van)|at\s+the\s+wheel)\b",
            kp,
            re.IGNORECASE,
        )
        if m:
            return m.group(1)
        m2 = re.search(
            r"\b(?:driver|behind\s+the\s+steering\s+wheel)\s+is\s+\[(char_[a-z0-9_]+)\]|\bdriver\s+\[(char_[a-z0-9_]+)\]",
            kp,
            re.IGNORECASE,
        )
        if m2:
            return m2.group(1) or m2.group(2) or ""
    elif mode == "motorcycle":
        m = re.search(
            r"\[(char_[a-z0-9_]+)\][^.\n]{0,140}\b(?:gripping\s+(?:the\s+|both\s+)?handlebars|holding\s+(?:the\s+|both\s+)?handlebars|"
            r"holds?\s+(?:the\s+|both\s+)?handlebars|front\s+(?:rider\s+)?seat|sits?\s+at\s+the\s+front)\b",
            kp,
            re.IGNORECASE,
        )
        if m:
            return m.group(1)
        m2 = re.search(r"\b(?:rider|front\s+rider)\s+\[(char_[a-z0-9_]+)\]", kp, re.IGNORECASE)
        if m2:
            return m2.group(1)
    return ""


_CAR_INTERIOR_RULE_EN = (
    "   - CAR INTERIOR / 4-WHEEL ENCLOSED VEHICLES (รถยนต์ / รถเก๋ง / แท็กซี่ / รถตู้ / รถกระบะ — STRICTLY 4-WHEEL ENCLOSED CABIN, NEVER MIX WITH MOTORCYCLES!):\n"
    "     • CABIN ARCHITECTURE & 4–5 FIXED SEAT-SLOT BLOCKING (ล็อกตำแหน่งที่นั่งและคนขับ ห้ามสลับมั่ว!): Enclosed 4-wheel car cabin with solid roof/headliner, doors, glass side windows, front windshield, dashboard, steering wheel, center console, padded car seats with headrests, and seatbelts. A standard car has **4–5 FIXED SEAT SLOTS** (default Thai Right-Hand Drive): (1) `front_driver` (Front-Right behind steering wheel), (2) `front_passenger` (Front-Left beside driver), (3) `rear_left`, (4) `rear_right`, and optional (5) `rear_center` (ONLY when 3 people sit squeezed shoulder-to-shoulder on the back bench — max 5 people inside a standard car). In EVERY car shot, explicitly state EACH visible character's exact seat slot and WHO IS DRIVING (`[char_driver]` in the front-right driver's seat gripping the steering wheel), and KEEP seat slots LOCKED across consecutive shots of the same ride (NEVER swap driver & passenger or teleport characters between seats unless the story explicitly says the car stopped/parked and they moved!). NEVER describe handlebars, pillion seats, footpegs, straddling a seat, or sidesaddle!\n"
    "     • NO GHOST-DRIVING LAW (ห้ามรถวิ่งโดยไม่มีคนขับ — ยกเว้นรถจอดแล้ว!): While the car is MOVING/DRIVING, `front_driver` MUST be occupied by the driver holding the steering wheel (never leave the driver's seat empty or put all story characters together in the back seat while moving, unless it is explicitly a taxi/chauffeur-driven car with a blurred taxi/chauffeur driver in front). ONLY when the car is explicitly **PARKED / STOPPED / PULLED OVER** (`จอดรถ`/`ดับเครื่อง`/`parked`) may the driver leave the front seat and move to the back seat (leaving the front driver's seat visibly empty).\n"
    "     • FORWARD-FACING SEAT & NATURAL HEAD-TURN LAW (ห้ามเขียนว่า 'sits opposite him' หรือกลับเบาะหันหน้าชนกัน!): Every seat row and torso faces FORWARD in the SAME direction (2 side-by-side front bucket seats; wide rear bench behind the front backrests). NEVER write 'sits opposite him', NEVER rotate a passenger seat backwards to face the driver, NEVER show a driver from behind holding the steering wheel + a front-facing back-seat passenger in the same shot, NEVER place a rearview mirror behind a back-seat passenger, NEVER clone the driver in BOTH a rearview mirror reflection AND seated holding the steering wheel, and NEVER shoot from inside the back seat looking outward through an open rear door. For in-car eye contact/conversation: side-by-side riders keep BOTH torsos facing forward and turn only their heads 30–60° sideways to glance at each other; front-to-rear riders keep torsos facing forward and use at most a natural slight shoulder-twist + max 90–110° head-turn glancing back ('เอี้ยวตัว' — NEVER impossible 180° owl-neck twists!) or the driver glancing via the rearview mirror.\n"
    "     • PREFERRED CAMERA FOR CAR CONVERSATIONS — EXTERIOR THROUGH-GLASS MEDIUM / MEDIUM-WIDE (มุมกล้องจากนอกรถมองผ่านกระจกรถ ดูเป็นธรรมชาติกว่า!): Because most car scenes are dialogue/conversation beats, PREFER shooting from **OUTSIDE the car at Medium / Medium-Wide distance looking inward THROUGH the car glass**: (a) **Exterior Through-Windshield / Front 3/4 Through-Glass Medium-Wide Shot (DEFAULT BEST FOR CONVERSATIONS)** — camera outside in front/front-3/4 looking inward through the front windshield and side window, with subtle natural glass reflections, A-pillars, car roof/hood edge, and passing city/road lights on the glass framing the locked front row (driver on RIGHT, passenger on LEFT) and/or rear-seat passengers cleanly behind them, ALL facing forward; (b) **Exterior Side-Window Medium Shot** — camera outside beside the car looking inward through the side window (closed glass with subtle reflection OR lowered window frame) framing the seated speaker(s) naturally. Use (c) **Interior Cross-Seat Two-Shot / Tight Cabin Close-Up** ONLY for intense private whispers or intimate parked-car moments inside the cabin. Add `backwards car seat, cloned driver in mirror, handlebars, motorcycle, scooter, pillion seat` to `negative_prompt_en`."
)

_MOTORCYCLE_PILLION_RULE_EN = (
    "   - MOTORCYCLES / SCOOTERS / 2-WHEEL OPEN VEHICLES (รถมอเตอร์ไซค์ / สกู๊ตเตอร์ / ซ้อนท้าย — STRICTLY 2-WHEEL OPEN BIKE, NEVER MIX WITH CAR CABINS! ONLY FOR EXPLICIT MOTORCYCLE RIDING SHOTS — NEVER apply to sitting/straddling on a bed, sofa, chair, or inside a car!):\n"
    "     • OPEN 2-WHEEL ARCHITECTURE & STRICTLY 2 FIXED SEAT SLOTS (ล็อกคนขี่-คนซ้อน ห้ามสลับมั่ว!): Open 2-wheel motorcycle/scooter with front handlebars, headlight, narrow inline tandem seat, footpegs, and rear tail light. A motorcycle has **STRICTLY 2 SEAT SLOTS**: (1) `moto_rider` (front seat gripping both handlebars — MUST be occupied by the tagged driving `[char_rider]` while moving; NEVER ghost-ride!), and (2) `moto_pillion` (rear pillion seat directly behind the rider). LOCK which `[char_id]` is the rider vs pillion across ALL consecutive shots of the same ride — NEVER swap them across cuts! NEVER describe a steering wheel, dashboard, windshield, rearview mirror, car door, car window, car cabin, seatbelt, or side-by-side car seats!\n"
    "     • ONE COMPLEX STAGING PER SHOT: Show the full motorcycle ONLY in the arrival/riding establishing shot (with BOTH the tagged rider `[char_rider]` in front gripping handlebars AND passenger `[char_passenger]` behind — NEVER show a pillion passenger without the tagged rider!). For subsequent gossip, peeking, or face-to-face confrontation shots, CUT OFF THE BIKE into clean Close-ups / Medium Two-Shots (never stack motorcycle + OTS peeking + village gossip in one frame!).\n"
    "     • Inline tandem seat X-order (zero 'lap'/'fuel tank'/'facing each other'): moving LEFT-TO-RIGHT -> tail light -> passenger on REAR-LEFT behind rider -> rider on FRONT-RIGHT gripping handlebars -> front wheel/headlight. Pick ONE posture:\n"
    "     (a) STRADDLE (นั่งคร่อม — pants/shorts/fast/hugging): faces same direction as rider, one leg per side on footpegs, hands on rider's waist or rear grab rail. Safe angles: 90° Side Profile, Front 3/4 Diagonal (30-45°), or Rear 3/4 Diagonal.\n"
    "     (b) SIDESADDLE (นั่งไพล่ข้าง — skirts/dresses/sarong/short local rides): use a 90° LATERAL SIDE PROFILE (motorcycle horizontal across frame). Describe torso facing straight outward toward the camera-side roadside (NOT 'facing left/right' toward the rider!), both knees neatly together and both legs hanging straight down beside the rear tire/footpeg behind the rider's back; one hand holds the rider's waist/shoulder, other hand holds the rear grab rail/dress. Add `car interior, steering wheel, dashboard, windshield, car door, side-by-side seats` to `negative_prompt_en`."
)

_VEHICLE_MUTUAL_EXCLUSION_NOTE_EN = (
    "   - STRICT CAR vs MOTORCYCLE SEPARATION (CRITICAL — THIS SEGMENT CONTAINS BOTH A CAR AND A MOTORCYCLE!): "
    "Keep 4-wheel CAR shots and 2-wheel MOTORCYCLE shots 100% SEPARATE! "
    "In a CAR shot, use ONLY the CAR INTERIOR rules (roof, doors, windows, steering wheel, dashboard, forward-facing car seats — ZERO handlebars/pillion/sidesaddle). "
    "In a MOTORCYCLE shot, use ONLY the MOTORCYCLE rules (open 2-wheel bike, handlebars, inline tandem seat — ZERO steering wheel/dashboard/windshield/car cabin/car doors)."
)
_RULE_TRIG_TABLE_RE = re.compile(
    r"โต๊ะ(?:อาหาร|ทำงาน|กาแฟ|จีน|ประชุม|เครื่องแป้ง)?|เคาน์เตอร์|บาร์(?:น้ำ|เหล้า)?|"
    r"\b(?:table|desk|counter|dining\s+table|booth)\b",
    re.IGNORECASE,
)
_RULE_TRIG_EATING_RE = re.compile(
    r"กิน|ทาน(?:ข้าว|อาหาร|ขนม|คุกกี้|เค้ก|ผลไม้|อย่าง)?|เคี้ยว|กัด(?:ขนม|คุกกี้|คำ|กิน|ผลไม้|ขนมปัง|ชิ้น)|"
    r"งับ|ตัก(?:ข้าว|ซุป|แกง|กิน|ทาน|เข้าปาก)|จิบ|ดื่ม|ซด|กลืน|ชิม|ป้อน(?:ข้าว|ขนม|อาหาร|น้ำ)?|"
    r"คุกกี้|ขนม(?:ปัง|เค้ก|ขบเคี้ยว|หวาน)?|ห่อคุกกี้|ห่อขนม|ถุงขนม|ก๋วยเตี๋ยว|บะหมี่|ช้อน|ส้อม|ตะเกียบ|หลอดดูด|"
    r"\b(?:eat(?:s|ing)?|ate|bit(?:e|es|ing)|bitten|chew(?:s|ing)?|nibbl(?:e|es|ing)|munch(?:es|ing)?|"
    r"snack(?:s|ing)?|sip(?:s|ping)?|drink(?:s|ing)?|drank|tast(?:e|es|ing)|feed(?:s|ing)?|"
    r"cookie|cookies|biscuit|cracker|pastry|cake|bread|toast|sandwich|burger|pizza|chips|"
    r"noodles?|ramen|soup|chopsticks?|fork|spoon|straw)\b",
    re.IGNORECASE,
)
_RULE_TRIG_LYING_SITTING_RE = re.compile(
    r"นอน(?:หลับ|หงาย|ตะแคง|คว่ำ|บน|อยู่|แผ่|นิ่ง|หมดสติ|สลบ|ซบ|พิง|เอน|ลง)?|ล้มตัวลงนอน|เอนกาย|เอนหลัง|"
    r"นั่ง(?:บน|ลง|อยู่|พิง|ไขว่ห้าง|ขัดสมาธิ|ขอบเตียง|เก้าอี้|โซฟา|ม้านั่ง|นิ่ง|ก้มหน้า)?|"
    r"หลับ(?:ตา|ใหล|สนิท|ลึก|ไป)|สลบ|หมดสติ|สิ้นสติ|ไร้สติ|เตียง(?:นอน)?|ฟูก|หมอน|โซฟา|เก้าอี้|ม้านั่ง|สตูล|"
    r"\b(?:l(?:ie|ies|ying)\s+(?:on|down|flat|back|asleep|unconscious|motionless|still)|"
    r"reclin(?:e|es|ing)|sprawl(?:ed|ing)|asleep|sleeping|unconscious|passed\s+out|"
    r"sit(?:s|ting)?\s+(?:on|in|down|back|at)|seated\s+(?:on|in|at)|"
    r"bed|mattress|pillow|sofa|couch|armchair|chair|stool|bench)\b",
    re.IGNORECASE,
)
_RULE_TRIG_CROWD_RE = re.compile(
    r"ผับ|บาร์|คลับ|ร้าน(?:อาหาร|เหล้า|กาแฟ|สะดวกซื้อ|ค้า)|ถนน|ตลาด|ห้าง|มหาลัย|มหาวิทยาลัย|"
    r"โรงเรียน|ปาร์ตี้|หมู่บ้าน|งานเลี้ยง|คอนเสิร์ต|คนเยอะ|ผู้คน|ชาวบ้าน|ลูกค้า|ฝูงชน|"
    r"\b(?:club|bar|pub|street|restaurant|cafe|campus|school|party|crowd(?:ed)?|market|village|villagers?|neighbors?|neighbours?|locals?|townspeople|bystanders?|patrons?)\b",
    re.IGNORECASE,
)
_RULE_TRIG_GOSSIP_RE = re.compile(
    r"ซุบซิบ|นินทา|กระซิบกระซาบ|เสียงลือ|ข่าวลือ|พูดลับหลัง|ค่อนขอด|สายตาเหยียดหยาม|สายตาดูถูก|"
    r"จับกลุ่ม(?:คุย|นินทา|ซุบซิบ|มอง)|ถูกจับตามอง|คนทั้ง(?:ซอย|หมู่บ้าน|ตลาด|ร้าน)|"
    r"(?:ชาวบ้าน|เพื่อนบ้าน|คนในซอย|ผู้คน).{0,24}(?:คุย|มอง|พูด|กระซิบ|ชี้)|"
    r"\b(?:gossip(?:s|ed|ing|ers?)?|rumo(?:u)?r(?:s|ed)?|badmouth(?:s|ed|ing)?|"
    r"talk(?:s|ing)?\s+behind\s+(?:his|her|their)\s+back|public\s+scrutiny|"
    r"judg(?:ing|mental)\s+(?:stares?|glances?|looks?|expressions?|villagers?|locals?|eyes?)|"
    r"sidelong\s+glances?|whisper(?:s|ed|ing)?\s+(?:among|behind|together|to\s+each\s+other)|"
    r"murmur(?:s|ed|ing)?\s+(?:among|behind|villagers?|crowd|locals?))\b",
    re.IGNORECASE,
)
_FAKE_ENTITY_TAG_RE = re.compile(
    r"[\[\{]\s*(?:villager|extra|bystander|stranger|neighbor|neighbour|onlooker|crowd|npc|patron|guest|worker|guard|staff|customer|student|pedestrian|local|man|woman|boy|girl|person)_?\d*\s*[\]\}]",
    re.IGNORECASE,
)
_RULE_TRIG_INTIMATE_RE = re.compile(
    r"เปลือย|ถอด(?:เสื้อ|ผ้า|กางเกง|กระโปรง|ชุด)|กระชาก(?:เสื้อ|ผ้า|ชุด)|เปลื้อง|ลูบไล้|จูบ|คราง|"
    r"สอดใส่|เสพสม|กาม|ตัณหา|เรือนร่าง|หน้าอก|เต้านม|สะโพก|ท่วงท่า|ร่วมรัก|ข่มขืน|"
    r"ดูด(?:นม|ปาก|เม็ด|เลีย|กลืน)?|เลีย|อม(?:ให้|แก่น|ลำ|แท่ง|ของ)?|ออรัล|ใช้ปาก|ซอย(?:สะโพก|ถี่|ยิก)|กระแทก|สวาท|เสียว|เสร็จสม|รุมโทรม|มอมเมา|"
    r"\b(?:naked|nude|undress(?:ed|ing)?|strip(?:ped|ping)?|sex(?:ual)?|intercourse|penetrat(?:e|ing|ion)|"
    r"thrust(?:s|ing)?|moan(?:s|ing)?|breasts?|nipples?|buttocks?|groin|pelvis|thighs?|oral|blowjob|cunnilingus|69|"
    r"cowgirl|doggy|missionary|fondl(?:e|ing)|straddl(?:e|ing)\s+his)\b",
    re.IGNORECASE,
)
_RULE_TRIG_BEDROOM_COUPLE_RE = re.compile(
    r"ห้องนอน|บนเตียง|เตียงนอน|ที่นอน|ฟูก|หัวเตียง|โรงแรม|ห้องพัก|"
    r"\b(?:bedroom|on\s+the\s+bed|bedside|mattress|headboard|hotel\s+room|duvet|bedsheet)\b",
    re.IGNORECASE,
)
_RULE_TRIG_KISSING_RE = re.compile(
    r"จูบ|จุมพิต|บดจูบ|ประกบปาก|แลกลิ้น|หอมแก้ม|ซุกไซ้|ไซ้คอ|"
    r"\b(?:kiss(?:es|ed|ing)?|smooch(?:ing)?|make\s+out|making\s+out|lips?\s+press(?:ed|ing)?)\b",
    re.IGNORECASE,
)
_RULE_TRIG_THREESOME_1W2M_RE = re.compile(
    r"รุมโทรม|รุม(?:เร้า|จูบ|เล้าโลม|สวาท|กระแทก|เอา|ล้อม)|สามคน|[3-6]\s*คน|ชายสอง|สองชาย|ชายทั้งสอง|ชายหลายคน|หลายชาย|กลุ่มชาย|"
    r"ขนาบ(?:ข้าง|ซ้ายขวา)|ประกบ(?:หน้าหลัง|หน้า-หลัง)|หน้าหลังพร้อมกัน|พร้อมกันทั้ง(?:สอง|คู่)|ผลัดกัน|ต่อคิว|"
    r"\b(?:threesome|3some|mmf|mfm|1w2m|2m1w|3m1w|4m1w|5m1w|1w3m|1w4m|1w5m|gangbang|group\s+sex|"
    r"two\s+men|both\s+men|several\s+men|spitroast|double\s+penetration|dp|sandwich\s+pose)\b",
    re.IGNORECASE,
)


def _build_storyboard_sys_prompt(
    *,
    seg_text: str,
    seg_shot_count: int,
    persona_directive: str,
    cinema_style: Dict[str, Any],
    style_dir: str,
    intensity_dir: str,
    intensity: str,
    total_characters: int,
    default_ethnicity: str = "",
) -> Tuple[str, List[str]]:
    """Build a lean, deduplicated storyboard system prompt with dynamic physics rule injection."""
    active_packs: List[str] = []
    txt = seg_text or ""

    is_classic_balanced = str(cinema_style.get("id") or "") == "classic_balanced"
    cinema_grammar = str(cinema_style.get("shot_grammar_prompt") or "").strip()
    if is_classic_balanced:
        # Avoid duplicating Rule 9 shot-scale/angle & Rule 2 peeking text inside classic_balanced
        cinema_block = (
            "=== CINEMATOGRAPHY ===\n"
            "Emotion-Driven Cinema Direction: motivate every camera distance and angle from the beat's emotion, tension, and power dynamic (never randomize angles).\n\n"
        )
    else:
        cinema_block = (
            "=== CINEMATOGRAPHY ===\n"
            f"Style: {cinema_style.get('name', 'Cinema')} ({cinema_style.get('director_ref', '')})\n"
            f"{cinema_grammar}\n\n"
        )

    conditional_rule2: List[str] = []
    if _RULE_TRIG_PEEKING_RE.search(txt):
        active_packs.append("peeking")
        conditional_rule2.append(
            "   - PEEKING/HIDING/EAVESDROPPING (TARGET-FIRST FOCUS — NEVER invent unnamed 'two small figures' in the background!):\n"
            "     (a) 2-Shot Cutaway (BEST): Shot A (`Frame-within-Frame` Close-up, observer ONLY in `character_ids`): full-height FOREGROUND obstacle (35-45% of one edge) with the fully clothed observer peeking half-face/one eye past the edge toward off-frame (ZERO invented background strangers!); Shot B: clear Medium/Close-up shot of the REAL target `[char_id]`(s) being watched.\n"
            "     (b) 1-Shot Target-First Rear Peek (ONLY when BOTH observer AND real target `[char_id]`s are in `character_ids`): keep the FOREGROUND obstacle + heavily out-of-focus neck-up rear observer MINIMAL on the extreme 15-20% edge (blurred hair/ear/clothed collar only, zero bare back), and make the REAL tagged target `[char_id]`(s) the LARGE, sharply focused main subjects filling 65-75% of the frame!"
        )
    if _RULE_TRIG_PHONES_RE.search(txt):
        active_packs.append("phones")
        conditional_rule2.append(
            "   - PHONES/SCREENS/BOOKS/PHOTOS (one side only): never show both viewer's front face and screen/page/photo content. Choose either (a) front reaction showing only plain solid dark back casing (zero image/text) OR (b) OTS from behind / tight POV insert of hands showing the front.\n"
            "   - MOBILE PHONE CALLS (ฉากคุยโทรศัพท์มือถือ 2 ฝั่ง — USE SPLIT-SCREEN ONLY FOR 2 REMOTE CALLERS!): Whenever two characters in DIFFERENT locations talk to EACH OTHER on mobile phones, NEVER place the remote caller physically inside the same room/doorway/background! Set `shot_type: \"Split-Screen\"`, include BOTH `[char_A]` and `[char_B]` in `character_ids`, and open `keyframe_prompt_en` with: `Vertical split-screen (diptych) divided cleanly down the exact center by a crisp thin vertical line into EXACTLY TWO separate side-by-side panels:` -> `LEFT PANEL:` `[char_A]` in their own room/setting holding a smartphone to their ear (facing slightly right in 3/4 profile toward the center divider, clear emotion & lighting); `RIGHT PANEL:` `[char_B]` in their own distinct room/setting holding a smartphone to their ear (facing slightly left in 3/4 profile toward the center divider, clear contrasting expression & lighting). CRITICAL EXCEPTION: If ONE character is talking on the phone with an OFF-SCREEN 3rd person while another character in `character_ids` is physically present in the SAME room watching/listening beside them, DO NOT use `Split-Screen` — stage them together in ONE normal single-frame shot (`Medium Shot` / `Two-Shot` / `Over-the-Shoulder`)! For real Split-Screen shots, NEVER put `split screen` or `multi-panel` in `negative_prompt_en` (put `3-panel, 4-panel, triptych, quad split, comic strip, grid, collage` instead)!\n"
            "   - TV / GAMING / WATCHING A SCREEN TOGETHER (STRICT ONE-SIDE-ONLY LAW — SAME AS PHONES! Never try to show BOTH the viewers' faces AND the TV screen in one shot!): Choose STRICTLY ONE:\n"
            "     (a) Front Reaction (show faces ONLY, ZERO TV in frame): everyone sits on the sofa facing the SAME forward/diagonal off-frame direction holding controllers aimed forward. CRITICAL: NEVER write the nouns `television`, `TV`, `TV screen`, or `monitor` in `keyframe_prompt_en` (even 'light of a television screen' makes image models draw a TV on the wall behind them!) — describe ONLY `flickering cool blue-and-cyan off-frame light from in front illuminating their faces`, and add `tv, television, tv screen, monitor` to `negative_prompt_en`;\n"
            "     (b) Rear / OTS behind the sofa (show TV screen ONLY, ZERO faces): camera behind the sofa looking past the backs of their heads/shoulders (strictly seen from behind, ZERO face/eye/expression words!) straight toward the glowing TV/gaming screen on the far wall ahead."
        )
    has_car_seg, has_moto_seg = _detect_vehicle_modes(txt)
    if has_car_seg and has_moto_seg:
        conditional_rule2.append(_VEHICLE_MUTUAL_EXCLUSION_NOTE_EN)
    if has_car_seg:
        active_packs.append("vehicles")
        conditional_rule2.append(_CAR_INTERIOR_RULE_EN)
    if has_moto_seg:
        active_packs.append("motorcycle")
        conditional_rule2.append(_MOTORCYCLE_PILLION_RULE_EN)
    if _RULE_TRIG_TABLE_RE.search(txt):
        active_packs.append("table")
        conditional_rule2.append(
            "   - SEATED AT TABLE/DESK/COUNTER: never describe hidden shoes, pumps, socks, stockings, or lower legs behind solid furniture."
        )
    if _RULE_TRIG_LYING_SITTING_RE.search(txt):
        active_packs.append("lying_sitting_gravity")
        conditional_rule2.append(
            "   - NATURAL LYING, SITTING & SLEEPING GRAVITY PHYSICS (กฎการนอน/นั่งบนเตียง โซฟา เก้าอี้ และคนหลับ/หมดสติ — ZERO SINKING, CLIPPING, LIFTED NECK, OR HOVERING HIPS):\n"
            "     (a) SLEEPING / UNCONSCIOUS (หลับ/สลบ/หมดสติ): upright portrait refs bleed lifted tense necks into lying shots! Always write `eyes completely closed and eyelids shut` AND explicitly anchor dead-weight gravity: back/side of head resting heavily and flat ON TOP OF the firm pillow/mattress (or slumped sideways/back against solid chair backrest/shoulder if seated), hair splayed flat across pillow/sheet, completely limp relaxed neck (zero lifted head, zero straining neck tendons), shoulders resting flat ON TOP OF the solid bed surface, relaxed slack face, and limp heavy arms/hands. Add `lifting head, head raised off pillow, straining neck, tense neck muscles` to `negative_prompt_en`.\n"
            "     (b) LYING ON BED / SOFA / FLOOR (นอนกลางเตียง — SOLID SURFACE, ZERO SINKING INTO BED): NEVER write 'sinking into the bed/mattress' (models literally clip/submerge the body into the mattress!). ALWAYS place a character lying on a bed **horizontally across the CENTER / MIDDLE ON TOP OF the firm solid surface of the mattress**, with their **head resting flat ON TOP OF the pillows near the headboard** and their full torso, hips, and legs clearly visible ABOVE the bedsheet along the length of the bed with crisp contact shadows underneath (NEVER slumped against the vertical side of the bed, sliding off the edge, or submerged/merged into the mattress!). Frame with an elevated **3/4 High-Angle (30-45° looking down onto the mattress)**, **Bed-Level Side Profile**, or **Top-Down Overhead** angle. State blanket layering cleanly (ON TOP OF the duvet vs tucked neatly under a folded blanket up to waist/chest). Add `sinking into bed, submerged in mattress, body clipping through bed, merged with mattress, leaning against side of bed, slumped beside bed, sliding off bed, empty pillows behind head` to `negative_prompt_en`.\n"
            "     (c) SITTING ON CHAIR / SOFA / BED EDGE (SOLID 3-POINT CONTACT): anchor all 3 solid contact points: (1) back/spine resting against the solid backrest (or leaning forward with elbows braced on thighs/table), (2) hips and thighs seated squarely ON TOP OF the firm seat cushion/mattress edge with a crisp clothing-to-cushion boundary (zero hovering, zero sinking/phasing into the seat), and (3) knees bent cleanly over the front seat edge with feet planted flat on the floor (or legs curled clearly ON TOP OF the cushion; omit hidden lower legs/shoes behind a solid table), and arms resting clearly ON TOP OF armrests/lap/table. Add `clipping through chair, legs passing through sofa, sinking into couch, merged with furniture, floating hips above seat` to `negative_prompt_en`."
        )

    crowd_rule = ""
    if _RULE_TRIG_CROWD_RE.search(txt):
        active_packs.append("crowd")
        crowd_rule = "   - CROWDED PUBLIC PLACES: include surrounding patrons/bystanders in soft-focus midground/background (never fake `[villager_1]` tags).\n"

    gossip_rule = ""
    if _RULE_TRIG_GOSSIP_RE.search(txt):
        active_packs.append("gossip")
        gossip_rule = (
            "   - GOSSIP / WHISPERING / RUMOR / SOCIAL SCRUTINY (ชาวบ้านซุบซิบ / นินทา — GIVE GOSSIP ITS OWN CLEAN SHOT, NEVER CRAM INTO A PEEKING+MOTORCYCLE SHOT!):\n"
            "     Never invent placeholder tags like `[villager_1]`/`[villager_2]`/`[extra_1]`, never line people up on stools in a neat straight row down the road, and never write abstract telling ('atmosphere of public scrutiny'). Describe anonymous extras as an organic soft-focus huddle/silhouette cluster using ONE cinematic pattern:\n"
            "     (a) Foreground-Blur Gossip → Sharp Protagonist (`Front Blur`, best when focal character overhears whispers): closest to lens (30-40% of left/right edge), heavily out-of-focus / dark silhouetted cluster of 2-3 anonymous villagers leaning heads close together (one hand near cheek/mouth optional, NO clear faces); deeper in midground, `[char_id]` in sharp focus pausing or walking past looking hurt, suspicious, uneasy, or downcast.\n"
            "     (b) OTS Blurred Protagonist → Soft-Focus Gossip Cluster (`Over-the-Shoulder`, best when protagonist notices/feels judgment): foreground edge shows heavily blurred back of head/hair/shoulder of `[char_id]` (face completely hidden — zero eye/expression words); across the alley/street in midground sits an asymmetric organic cluster of 2-4 locals softly out-of-focus or backlit by dim lanterns/moonlight, leaning heads together with subtle sidelong glances.\n"
            "     (c) Anonymous Silhouette / Shadow Huddle (`Silhouette / Shadow` cutaway): warm lantern or doorway backlight casting 2-3 indistinct heads-together figures in deep shadow and shallow bokeh — zero clear faces, pure rumor atmosphere.\n"
        )

    eth_clean_p1c = str(default_ethnicity or "").strip()
    extras_ethnicity_rule = (
        f"   - BACKGROUND PEOPLE & UNNAMED EXTRAS ETHNICITY LOCK (CRITICAL): This story is set in a {eth_clean_p1c} context. "
        f"Whenever ANY unnamed background people, bystanders, crowds, villagers, waiters, drivers, customers, office workers, students, or supporting extras appear in `keyframe_prompt_en`, "
        f"ALWAYS explicitly describe them as local {eth_clean_p1c} people (e.g., `local {eth_clean_p1c} villagers`, `{eth_clean_p1c} café patrons`, `a {eth_clean_p1c} taxi driver`, `everyday {eth_clean_p1c} bystanders with natural dark hair`) — "
        "NEVER leave extras as generic unspecified `people/crowd/bystanders/man/woman` (which causes image models to render Western/European or random foreign faces!). "
        "Only use another ethnicity if the novel excerpt explicitly specifies a foreigner/tourist/different nationality.\n"
        if eth_clean_p1c
        else ""
    )

    group_rule = ""
    if total_characters >= 4:
        active_packs.append("group4+")
        group_rule = (
            "     (c) `4+ Characters`: MUST use `Wide`/`Medium Wide`/`Wide Establishing` in spatial layers (`[Camera] -> [FG] -> [MG L/C/R] -> [BG]`); only 1-2 focal characters show faces (3/4 or side), others naturally rear/side/midground silhouette.\n"
        )

    kissing_rule = ""
    if total_characters >= 2 and _RULE_TRIG_KISSING_RE.search(txt):
        active_packs.append("kissing")
        kissing_rule = (
            "   - KISSING PHYSICS & ACTUAL LIP-TO-LIP CONTACT (กฎการจูบ — ZERO HOVERING FACES / ZERO ALMOST-KISS GAP!): "
            "Image models fail to make characters kiss when prompts say vague 'kissing passionately', 'sharing a kiss', 'about to kiss', or 'faces close together'! "
            "ALWAYS frame kisses in a tight **90-degree lateral Side Profile (true profile-to-profile)** `Close-up` or `Medium Close-up` so both noses, chins, and pressed lips interlock cleanly (NEVER front-facing!). "
            "(a) Mouth-to-mouth kiss (`จูบปาก`/`จูบกัน`/`บดจูบ`/`ประกบปาก`/`แลกลิ้น`): explicitly write `their lips pressed firmly and directly together in a real mouth-to-mouth kiss with ZERO air gap between their mouths`, `heads tilted slightly in opposite directions so noses brush past each other naturally`, `both characters' eyes gently or tightly closed`, one hand cupping the partner's cheek/jawline/back of neck, and chests pressed tightly together; "
            "(b) Cheek/forehead/neck kiss (`หอมแก้ม`/`จูบแก้ม`/`จูบหน้าผาก`/`จูบคอ`/`ไซ้คอ`): explicitly write `lips pressed directly and flush against the partner's cheek/forehead/neck skin with ZERO air gap` and eyes closed. "
            "Add `gap between lips, hovering faces, almost kissing, faces apart, looking at each other without kissing, open eyes staring, facing camera` to `negative_prompt_en`.\n"
        )

    intimate_rule = ""
    if intensity == "explicit" and _RULE_TRIG_INTIMATE_RE.search(txt):
        active_packs.append("intimate")
        intimate_rule = (
            "   - FOREPLAY / CARESSING / GROPING TIGHT PROXIMITY (ฉากเล้าโลม/ลูบไล้/โอบเอว/คลำ — ZERO AWKWARD GAP!): "
            "Whenever a character caresses, gropes, strokes, hugs, nuzzles, or touches another's waist/hips/chest/thighs/neck, ALWAYS press their bodies tightly close together (chest-to-chest, chest-to-back, or hip-to-hip with ZERO awkward air gap between torsos) so arms bend naturally at the elbows and hands reach effortlessly without stretched or distorted limbs.\n"
            "   - FAR-FROM-FACE / LOWER-BODY TOUCH (`ลูบต้นขา / เลิกกระโปรง / มือใต้โต๊ะ / ลูบสะโพก-ขา`): In a landscape frame, NEVER cram BOTH faces AND lower-body touch (thigh/skirt hem/knee/calf) into one `Close-up` (crushes torsos!). Use `shot_type: \"Macro Body Detail\"` + `framing_focus: \"body_detail\"` (faces & heads cropped out of frame!) focusing tightly on the touched area + touching hand, tagging BOTH `[char_id]`s and clearly identifying who is who via each character's distinct skin tone, sleeve/cuff/rings/shirt edge, and skirt/dress/pants fabric.\n"
            "   - FLUSH PELVIS CONTACT IN SEX SCENES (zero floating air gap!): "
            "(a) Between-the-legs/missionary/seated: man's hips deep between her parted thighs, pelvis pressed FLUSH against her groin; "
            "(b) Rear-entry/doggy/bent-over/spooning: man's waist/pelvis pressed FLUSH against her buttocks/rear groin, hands gripping her hips tightly; "
            "(c) Riding/cowgirl: her pelvis seated FLUSH down onto his groin, thighs straddling his waist.\n"
            "   - ACTIVE SEX / ORAL BARE-LOWER-BODY OVERRIDE (OVERRIDES UNDERWEAR-FIRST RULE!): During ANY active intercourse, penetration, oral sex, or explicit genital-display scene (`ร่วมรัก`/`สอดใส่`/`กระแทก`/`ซอย`/`ออรัล`/`อม`/`เลีย`/`missionary`/`cowgirl`/`doggy`/`spitroast`/`69`), ALWAYS render the participating man with his pants AND underwear (briefs/boxers) COMPLETELY REMOVED (bare lower body/hips/groin — keeping a shirt on is acceptable if semi-clothed, or fully `nude` if clothes are off) and the participating woman's panties removed/off so genital/pelvis contact is completely unobstructed and natural! NEVER render a man still wearing pants, shorts, or briefs/boxers during active sex or oral! Add `wearing pants during sex, wearing briefs, wearing boxers, underwear blocking groin` to `negative_prompt_en`.\n"
            "   - ACTIVE INTIMATE HAND-CONTACT LAW (ALL LOCATIONS — ZERO IDLE OR BEHIND-BACK HANDS!): In EVERY active sex, foreplay, or oral shot (whether on a bed, sofa, balcony, or floor), ALWAYS explicitly specify natural active hand contact for BOTH characters! NEVER omit hand placement or hide the man's hands behind his back: during intercourse, the man's hands actively grip her waist, hips, buttocks, or cup her breasts while her hands grip his shoulders/back/chest or brace on the mattress/railing/surface; during oral, the man's hand(s) actively rest in her hair / hold the side of her head while her hands grip his thighs/hips or wrap around the anchored base at his groin.\n"
            "   - EXPLICIT LEG & KNEE GEOMETRY + ZERO BED-SINKING LAW (MANDATORY FOR ALL SEX / GENITAL SHOTS!): NEVER describe genitals/intercourse without explicitly specifying where BOTH characters' legs, knees, and thighs are! (a) Missionary/reclining: her knees bent and raised upward (ตั้งเข่าชัน) with thighs spread wide apart (กางขาออก) so he kneels/lies squarely between her parted thighs (NEVER write 'body stretched horizontally' with straight closed legs during sex!) — AND OBEY PALM-TO-PALM ONE-FACE-ONLY LAW: show ONLY the woman's face clearly in focus while the man on top is STRICTLY SEEN FROM BEHIND / rear 3/4 angle (back of head, hair, neck, shoulders, upper back only — ZERO face/eye/expression words for the man, so the image model NEVER twists him sideways to cram both faces in!); (b) Doggy/rear-entry on bed: her knees, shins, and hands resting cleanly ON TOP OF the flat bedsheet with hips elevated ABOVE the mattress (NEVER write 'stretched horizontally' or 'head flat on pillows' in doggy style!), and him kneeling upright directly behind her ON TOP OF the mattress; (c) Cowgirl: her knees bent and planted firmly ON TOP OF the mattress straddling his hips. For on-bed sex, use `Medium Shot` at **Elevated 3/4 High-Angle (30-45°)** or **Bed-Level Side Profile** — NEVER `Low-angle`, NEVER `Extreme Close-up` in `full_scene`, and NEVER put the bed 'in the background'!\n"
            "   - ORAL & SOLO-PENIS PELVIS-VISIBLE FRAMING LAW (ZERO FLOATING / DETACHED PENIS & NO CLINICAL GENITAL ZOOMS!): NEVER use `Close-up`, `Extreme Close-up (ECU)`, or `Macro Body Detail` to zoom clinically onto genitals or penetration (unartistic and causes floating/distorted anatomy!). NEVER frame an oral shot as a disembodied 'close-up of her face and his penis', NEVER frame a standing man stroking his own penis in a chest-up 'Close-up', and NEVER write 'holding/lifting his penis into her mouth'! Frame ALL lovemaking, oral, and solo-arousal beats artistically in **`Medium Shot` or `Medium Wide`** (`framing_focus: 'full_scene'`) showing full sensual body posture, bare hips/pelvis/thighs properly anchored, dramatic lighting, and emotional expression (or cut to a tasteful Close-up of her emotional face/biting lip or hands clutching the bedsheets).\n"
        )
        if total_characters >= 2 and _RULE_TRIG_BEDROOM_COUPLE_RE.search(txt):
            bedroom_guide = _format_bedroom_couple_pose_guide()
            if bedroom_guide:
                active_packs.append("bedroom_couple_poses")
                intimate_rule += bedroom_guide
        if total_characters >= 3 and _RULE_TRIG_THREESOME_1W2M_RE.search(txt):
            trio_guide = _format_threesome_1w2m_pose_guide(
                extra_men_count=(1 if total_characters >= 4 else 0)
            )
            if trio_guide:
                active_packs.append("threesome_1w2m_poses")
                intimate_rule += trio_guide

    clothing_mark_rules: List[str] = []
    if DISHEVELED_CLOTHING_BEAT_RE.search(txt) or PARTIAL_UNDRESS_BEAT_RE.search(txt) or GARMENT_DISPLACEMENT_BEAT_RE.search(txt):
        active_packs.append("clothing_disheveled")
        clothing_mark_rules.append(
            "   - DISHEVELED / PARTIALLY-UNDONE CLOTHING vs TORN FABRIC (CRITICAL): "
            "Thai `หลุดลุ่ย`, `หลุดบางส่วน`, `หล่นจากไหล่`, `สายเสื้อหลุด`, `เอียง`, `ยับ`, `ปลดกระดุม`, `ร่นขึ้น/ลง` mean **INTACT, UNRIPPED fabric** worn askew, slipped off one shoulder, rumpled, unbuttoned, hanging loosely, pulled aside, hiked up, or lowered — NEVER translate them as `torn`, `ripped`, `shredded`, or `damaged`! "
            "Use `torn`/`ripped` ONLY when the Thai excerpt explicitly says `ฉีก`, `ขาด`, `ขาดวิ่น`, or `ฉีกขาด`! Never copy ALL-CAPS headers like `PARTIALLY UNDRESSED` into `keyframe_prompt_en`."
        )
        active_packs.append("garment_physics_underwear")
        no_uw_note = (
            " (NOTE: This excerpt explicitly indicates NO underwear/braless/commando for the mentioned character — obey strictly and render bare skin beneath the displaced outer garment!)"
            if NO_UNDERWEAR_BEAT_RE.search(txt)
            else ""
        )
        clothing_mark_rules.append(
            "   - GARMENT DISPLACEMENT PHYSICS (reuse `default:partial`/`outfit_id:partial` — NEVER create a duplicate `scene_outfit`!): "
            "(1) Top pulled/lifted up: collar/sleeves stay on shoulders/arms, intact hem bunched/gathered into folds at ONE explicit height (`mid-torso`, `just below the chest`, or `above collarbone`), always stating original garment color/fabric. "
            "(2) Skirt/dress hiked/lifted up high: waistband stays anchored at waist/hips, intact fabric bunched into inverted folds around hips/waist (NEVER vanish or shred the skirt). "
            "(3) Pants/shorts/skirt pulled down: state ONE exact waistband height (`mid-thigh`, `above knees`, `around ankles`, or `pooled on the floor around feet`), gravity-bunched folds, legs still inside leg openings unless stepped out. "
            "(4) Removed/discarded clothing: update `wardrobe` (`nude` if all off, else `partial`) and place removed garments as concrete scene props (draped on chair / beside bed / on floor) preserving color & fabric."
        )
        clothing_mark_rules.append(
            "   - UNDERWEAR LAYERING DEFAULT (CRITICAL — REAL-WORLD HUMAN CLOTHING):"
            f"{no_uw_note} "
            "Normally humans wear **plain everyday underwear underneath outer clothing** — **women: 2 pieces (bra + panties); men: 1 piece only (briefs/boxers, NO bra and do NOT invent an undershirt unless explicitly stated)** — **UNLESS** the novel explicitly states otherwise (`ไม่ใส่ชุดชั้นใน`/`โนบรา`/`ไม่ใส่ยกทรง`/`ไม่ใส่กางเกงใน`/`braless`/`no panties`/`commando`). "
            "When fully clothed (`full`), keep underwear hidden underneath (unless wet/sheer fabric is explicitly stated). "
            "When a **woman's** top is lifted/unbuttoned, reveal her **bra** first (do NOT jump straight to bare breasts unless braless or the bra is also moved/removed); when a **man's** shirt is lifted/unbuttoned, reveal his **bare chest** directly (unless an undershirt is explicitly mentioned). "
            "When a skirt is hiked up or pants/shorts are pulled down, reveal **panties** (women) or **briefs/boxers** (men) first — do NOT jump straight to bare groin unless no underwear, the underwear is also pulled aside/down/removed, OR it is an active sex/penetration/oral/genital-display scene (in active sex/oral scenes, ALWAYS remove the man's pants + briefs/boxers and remove/clear the woman's panties so the lower body/groin is completely bare and unobstructed!). "
            "Use plain, modest, everyday underwear (not flashy lace lingerie unless the text explicitly describes it) and keep its color/style (or `no underwear` state) consistent across consecutive shots!"
        )
    if HAND_UNDER_CLOTHING_BEAT_RE.search(txt):
        active_packs.append("hand_under_clothing")
        clothing_mark_rules.append(
            "   - HAND-UNDER-CLOTHING OCCLUSION & FABRIC TENTING (CRITICAL — INTACT GARMENT, ZERO CLIPPING!): "
            "If the excerpt says a hand reaches/slips underneath clothes (`ล้วงมือใต้เสื้อ`, `สอดมือเข้าในเสื้อ`, `ลูบไล้ใต้กระโปรง`, `มุดใต้ขอบเอว`) WITHOUT removing/unbuttoning them: "
            "(1) KEEP the outer garment intact & opaque — do NOT write `unbuttoned`, `pulled aside`, `open`, `exposed bare skin`, or mix `inside collar` + `squeezing through fabric` in the same shot! "
            "(2) State ONE concrete entry point (`bottom hem at waist`, `side hem`, `loose neckline/collar`, or `waistband`). Describe the visible forearm/wrist angled inward and disappearing cleanly behind the slightly lifted fabric edge, which wraps tightly over the wrist with a narrow shadowed gap. "
            "(3) Explicitly write that the **hand and fingers are completely hidden underneath the opaque fabric** (no bare fingers visible on top of the cloth). "
            "(4) Describe visible surface physics: **a distinct raised hand-shaped bulge / fabric tenting pushing outward from beneath the cloth with taut radiating tension creases** over the chest, waist, hip, or inner thigh. "
            "(5) Keep the arm pressed naturally close against the body from below/the side (never floating), and add `hand clipping through clothes, fingers on top of fabric, extra hand, open unbuttoned shirt, ripped clothing` to `negative_prompt_en`."
        )
    if SKIN_MARKS_BEAT_RE.search(txt) or SKIN_MARKS_EN_RE.search(txt):
        active_packs.append("skin_marks")
        clothing_mark_rules.append(
            "   - NON-BLOOD SKIN MARKS (CRITICAL — NEVER LOOK LIKE BLOOD!): "
            "Unless the excerpt explicitly says `เลือด` or `บาดแผล` (blood/open wound), translate `รอยแดง`/`จ้ำแดง`/`รอยแดงคล้ำ`/`รอยมือจับ`/`รอยนิ้วมือ`/`รอยบีบ`/`รอยช้ำ`/`รอยดูด`/`คิสมาร์ค`/`kiss mark`/`hickey` into **faint, soft pinkish-red, rose-tinted, or muted plum-violet subsurface flush impressions / subtle hickey marks beneath smooth, clean, dry, intact skin**. "
            "NEVER write `dark red`, `crimson`, `blood-red`, `scarlet`, `red stains`, or `smears` in `keyframe_prompt_en` (image models render those as wet blood!). Always include `blood, bleeding, bloody smears, open wound, cuts, scratches, gore, red paint` in `negative_prompt_en`."
        )
    clothing_mark_text = ("\n" + "\n".join(clothing_mark_rules)) if clothing_mark_rules else ""

    cond_r2_text = ("\n" + "\n".join(conditional_rule2)) if conditional_rule2 else ""

    kp_intro_rule = (
        "   - Tag each visible character with `[char_id]` ONCE at intro (+ concise gender/age, frame position, pose/gaze). REF-FIRST MODE: Do NOT repeat full `default_outfit_en`, hair color, or physical appearance from the character card — attached ref images supply them live at render time! Never use generic nouns ('her son', 'the woman') before `[char_id]`; never write `<Picture 1>`.\n"
        if REF_FIRST_DYNAMIC_WARDROBE
        else "   - Tag each visible character with `[char_id]` ONCE at intro (+ gender/age, position, outfit, pose). Never use generic nouns ('her son', 'the woman') before `[char_id]`; never write `<Picture 1>`.\n"
    )
    kp_len_rule = (
        "   - Write crisp English `keyframe_prompt_en` (ZERO Thai text): 75-125w (1-char), 125-185w (2-3 chars), 180-260w (4+ chars), or 60-115w (`face_ecu`/`body_detail`/`object_atmosphere`). Layer multi-char scenes `[Camera]->[FG]->[MG L/C/R]->[BG]->[Lighting]` (keep intimate partners flush, no gap).\n"
        if REF_FIRST_DYNAMIC_WARDROBE
        else "   - Write crisp English `keyframe_prompt_en` (ZERO Thai text): 105-165w (1-char), 155-220w (2-3 chars), 220-320w (4+ chars), or 70-130w (`face_ecu`/`body_detail`/`object_atmosphere`). Layer multi-char scenes `[Camera]->[FG]->[MG L/C/R]->[BG]->[Lighting]` (keep intimate partners flush, no gap).\n"
    )
    kp_wardrobe_line = (
        "   - Separate each character in their OWN sentence. REF-FIRST MODE: For `default` or `scene_outfit:full`, do NOT hardcode garment colors/types in `keyframe_prompt_en` (only set `wardrobe[char_id]` — live ref card supplies the outfit!). For `partial`, describe ONLY the state/displacement (`damp with sweat`, `top pulled up to mid-torso revealing plain bra`, `bottoms lowered to mid-thigh revealing panties`) without duplicating old outfit colors. Only describe full clothes for text-only extras (`skip_ref`). When wearing `default_outfit_en`, set `wardrobe[char_id]` to `\"default\"` (or `\"default:partial\"`) and do NOT add it to `scene_outfits`. Only register genuinely DIFFERENT outfits in `scene_outfits` (fit location/activity & occupation, NOT personality).\n"
        if REF_FIRST_DYNAMIC_WARDROBE
        else "   - Separate each character in their OWN sentence so outfits never bleed. When wearing `default_outfit_en`, set `wardrobe[char_id]` to `\"default\"` (or `\"default:partial\"`) and do NOT add it to `scene_outfits`. Only register genuinely DIFFERENT outfits in `scene_outfits` (NEVER duplicate `default_outfit_en` or create separate `_partial` entries). Any new outfit MUST fit the **location/activity & character's occupation/role** (NOT personality adjectives like 'seductive' — e.g., hiking clothes on a trail, not short skirts).\n"
    )
    sys_prompt = (
        "=== DIRECTOR PERSONA & FAITHFULNESS ===\n"
        f"{persona_directive}\n\n"
        f"{cinema_block}"
        f"Break the provided novel excerpt into EXACTLY {seg_shot_count} cohesive storyboard shots.\n"
        "RULES:\n"
        "0. STRICT GROUNDING: Reflect only events, characters, props, and dialogue explicitly in the excerpt in chronological order (no invented twists or extras). Match `location_id` to WHERE the event actually occurs — NEVER match by overlapping prop words (e.g. a car waiting at `หน้าบ้าน` is outside the house, NEVER `car_showroom`!).\n"
        "1. VISIBLE CHARACTERS & SHOT SCALE:\n"
        "   - Put ONLY physically visible characters in `character_ids` (0-8; focal FIRST, background/rear LAST; `[]` only for zero-person `object_atmosphere`). Never add off-screen people.\n"
        "     (a) `Close-up`/`MCU`/`ECU`/`Macro Body Detail`: 1-2 focal chars max (never cram 4+!).\n"
        "     (b) `Over-the-Shoulder (OTS)`: 2 chars TOTAL (focal speaker FIRST, foreground rear-view listener SECOND). CRITICAL: OTS is a camera viewpoint past ONE EXISTING `[char_id]`'s blurred back-of-head/shoulder (strictly from behind — ZERO face, eyes, tears, expression, or 2nd tag for that foreground person!) looking at the OTHER character's sharp visible face. NEVER add an unowned/3rd foreground shoulder! If BOTH characters' facial expressions must be visible at once, DO NOT use `Over-the-Shoulder` — use `Medium Close-up` or `Medium Shot` (Two-Shot) instead!\n"
        f"{group_rule}"
        "     (d) Grand locations/new arrivals: `Extreme Wide` or `Wide Establishing`.\n"
        "2. SINGLE MOMENT & 3D OCCLUSION PHYSICS:\n"
        "   - Capture ONE frozen instant (no multi-step action sequences or 'moments later'/'then walks away').\n"
        f"{kp_intro_rule}"
        "   - OCCLUDED/REAR/BURIED FACES: Write 'strictly seen from behind, back of head and shoulders only, face completely hidden away from camera' — NEVER describe eyes, mouth, gaze, or expression on an occluded face.\n"
        "   - NO OFF-FRAME/FLOATING HANDS: Anyone touching/holding another char must stand within tight arm's reach with their FULL connected arm traced (shoulder -> extended arm/forearm -> hand on target)."
        f"{cond_r2_text}\n"
        "3. SPATIAL BLOCKING & WARDROBE:\n"
        f"{kp_len_rule}"
        "   - Describe posture, gestures, and interactions naturally and freely without micromanaging left/right hand placement. Natural proportions only (no 'voluptuous'/'voluminous'/'huge'/'massive'/'busty').\n"
        "   - NO LITERAL METAPHORS / SIMILES (ห้ามแปลคำเปรียบเปรยตรงตัว — แปลงเป็นภาษากายจริง!): NEVER write literal simile nouns like `like melting wax`, `turned to stone`, `burning with fire`, `electric sparks`, or `shattered heart` in `keyframe_prompt_en` (image models literally turn skin/clothes into melted wax, stone, or fire!). Translate poetic Thai feelings (e.g. `ร่างกายละลายเหมือนขี้ผึ้งลนไฟ`, `อ่อนระทวย`, `ร้อนรุ่มเป็นไฟ`) into concrete human body language: flushed cheeks, gently biting lower lip or parted lips, half-lidded glazed eyes, relaxed slumped shoulders, light perspiration on neck/collarbone, or a hand softly caressing her own chest/collarbone/neck.\n"
        f"{kp_wardrobe_line}"
        "   - Sync `wardrobe[char_id]` & `keyframe_prompt_en`: `\"default\"`/`\"outfit_id:full\"` (STRICT DEFAULT for normal scenes — talking, sitting, phone, walking, riding, hugging; write 'flip-flop sandals'), `\"default:partial\"`/`\"outfit_id:partial\"` (ONLY when text explicitly pulls/unbuttons/slips/hikes/lowers/tears/undresses clothes OR continues an already-undressed same-scene state — NEVER invent disheveled clothes on normal scenes; 'torn' ONLY for ฉีก/ขาด), or `\"nude\"` (all clothes off until dressed again). Lower garments only at waist/hips/thighs/knees/ankles/floor.\n"
        "   - ONE-WAY GIFT-UNWRAPPING PROGRESSION (CRITICAL — NEVER PUT CLOTHES BACK ON MID-SCENE!): Think of clothing like unwrapping a gift — strictly ONE-WAY within the same scene/location/day: "
        "`Stage 0 FULL` (neatly clothed; sweat-soaked stays Stage 0) → `Stage 1 DISHEVELED` (outer clothes still on, undone/slipped/hiked/lowered/torn) → `Stage 2 UNDERWEAR` (outer clothes removed, plain bra/panties or briefs remain) → `Stage 3 HALF-NUDE` (topless OR bottomless/panties removed) → `Stage 4 NUDE` (all off). "
        "Once a character reaches a higher stage, KEEP them at that exact stage (or unwrap further!) for ALL subsequent shots until the scene ends, location truly changes, the day/time jumps, or the excerpt explicitly describes getting dressed again!\n"
        "   - `scene_transition` (CRITICAL FOR CLOTHING RESET): Set `same_moment` / `same_scene_cut` (same spot), `sub_space` (entering a parked/enclosed micro-container inside the same spot — e.g. parking lot → inside car, campsite → tent, trail → pickup truck bed; **DO NOT reset clothes!**), `location_change` (moving to a distinct room/zone — e.g. mall → mall restroom → parking lot, bedroom → kitchen; **clothes MAY reset**), `time_skip`, or `next_day` (**clothes reset**).\n"
        f"{clothing_mark_text}" + ("\n" if clothing_mark_text else "") +
        f"{crowd_rule}"
        f"{gossip_rule}"
        f"{extras_ethnicity_rule}"
        "4. CONTINUITY: Keep `lighting_lock_en`, room geography, furniture scale, 180° left-to-right axis, and hairstyle/color identical across consecutive shots in the same `location_id`. If ACTIVE STATE marks a character asleep/unconscious, keep `eyes completely closed` until excerpt wakes them.\n"
        "5. Fill Phase 3 video fields (`motion_prompt_en`, `audio_prompt_en`, `camera_movement`, `continuity_mode`, `estimated_duration_sec`, `dialogue_or_narration_th`).\n"
        f"6. Style: {style_dir}\n"
        f"7. Tone: {intensity_dir}\n"
        "8. 100% CANDID CINEMA & NATURAL NECK/GAZE ANATOMY: Never write 'facing/looking at camera'. State head orientation + concrete gaze target for every awake char. Talking partners face each other in opposite L/R profiles ONLY when naturally positioned face-to-face (e.g., across a table or standing opposite) — NEVER force 'opposite each other' when seated or walking in the SAME direction (cars/vans, side-by-side sofa/bench, walking together, front-and-rear seats)! In same-direction staging, keep BOTH torsos facing the SAME forward direction and obey realistic human neck/shoulder range: a 30–60° sideways head-turn/glance (side-by-side) or a natural slight shoulder-twist + max 90–110° head-turn glancing back ('เอี้ยวตัว' — NEVER impossible 180° neck twists or reversed car seats!). For downward/chest/body gaze: tilt head/chin clearly DOWN with lowered eyelids at that target (NEVER force eye-to-eye contact).\n"
        "   - UNIFIED SIGHTLINE (ONE-WAY / CROWD / SHARED-OBJECT GAZE): Whenever onlookers, a group, or multiple characters stare at ONE focal person (e.g. walking past, ascending stairs/escalator) OR inspect ONE shared object/event, cluster ALL onlookers on ONE side of the frame (e.g. lower-left foreground) and place the focal target on the OPPOSITE side/elevation (e.g. upper-right midground) using a 3/4 diagonal side-angle so every head, chin, and pair of eyes points along ONE unified vector toward that exact target (NEVER wrap onlookers on both left & right sides, NEVER write 'sense of enclosure', and NEVER mix 'blurred silhouettes' with 'sharply focused faces' for the same group!).\n"
        f"{kissing_rule}"
        f"{intimate_rule}"
        "9. RHYTHM & FRAMING: Match shot scale/angle to emotion & power (`Wide`/`Extreme Wide` = establish/scale/isolation; `Medium`/`Medium Wide`/`Two-Shot`/`OTS` = DEFAULT for dialogue, physical action, and artistic sensual/lovemaking scenes; `Frame-within-Frame` = concealed peeking; `Close-up`/`ECU`/`Macro` = USE SPARINGLY (max ~10-15% of shots) ONLY for intense facial emotion like shock/tears/biting lip, symbolic emotional gestures like a clenched fist in anger or fingers clutching bedsheets, or lips about to touch — NEVER overuse Close-up/ECU and NEVER zoom clinically into genitals/penetration!; `High-angle`/`Top-down` = vulnerable/defeated/helpless or on-bed overview; `Low-angle`/`Worm's-eye` = dominant/menacing/triumph, NEVER for on-bed sex; `Eye-level` = neutral; `Dutch` = panic/betrayal sparingly). Avoid unmotivated back-to-back repeats.\n"
        "   - `framing_focus`: `body_detail` (ONLY for symbolic/sensual non-genital details like clenched fist, trembling hands clutching sheets, touching thigh/waist, bare feet — NEVER clinical genital macro!), `face_ecu` (sparingly for intense eyes/lips/tears/shock only), `object_atmosphere` (`character_ids: []`, prop/light/shadow), or `full_scene` (DEFAULT).\n\n"
        'Return ONLY valid JSON ("shots" FIRST, then "scene_outfits"):\n'
        "{\n"
        '  "shots": [{\n'
        '    "scene_index": 1,\n'
        '    "title": "Short title",\n'
        '    "thai_story_beat": "สรุป 1-2 ประโยคภาษาไทย",\n'
        '    "character_ids": ["char_id_1"],\n'
        '    "wardrobe": {"char_id_1": "default|default:partial|char_id_1__outfit_01:full|partial|nude"},\n'
        '    "character_states": {"char_id_1": {"consciousness": "awake|asleep|unconscious", "eyes": "open|closed", "posture": "standing|sitting|lying"}},\n'
        '    "needs_pose_ref": false, "pose_hint_en": "",\n'
        '    "location_id": "loc_id_1",\n'
        '    "shot_type": "Wide Establishing|Medium Shot|Medium Close-up|Close-up|Extreme Close-up (ECU)|Macro Body Detail|Symbolic Insert|Over-the-Shoulder|Frame-within-Frame|Split-Screen|Reflection Shot|Silhouette / Shadow|Top-Down Overhead|Low-Floor / Worm\'s-Eye|POV Subjective",\n'
        '    "camera_angle": "Eye-level|Low-angle|High-angle|Top-down overhead|Worm\'s-eye|Dutch angle",\n'
        '    "camera_movement": "static|slow push-in|pan left|tracking shot|subtle orbit",\n'
        '    "mood": "Tense|Romantic|Dramatic|Melancholic",\n'
        '    "framing_focus": "full_scene|face_ecu|body_detail|object_atmosphere",\n'
        '    "continuity_mode": "new_cut|continue_prev",\n'
        '    "scene_transition": "same_moment|same_scene_cut|sub_space|location_change|time_skip|next_day",\n'
        '    "estimated_duration_sec": 5,\n'
        '    "lighting_lock_en": "consistent lighting",\n'
        '    "keyframe_prompt_en": "crisp English frozen-moment prompt per Rules 1-4 & 8-9 (zero Thai)",\n'
        '    "negative_prompt_en": "blurry, deformed anatomy, bad proportions, fused limbs, extra limbs, extra fingers, watermark, low quality",\n'
        '    "motion_prompt_en": "English motion choreography",\n'
        '    "audio_prompt_en": "English ambient/foley/score",\n'
        '    "dialogue_or_narration_th": "บทพูด/บรรยายไทยสั้นๆ (ถ้ามี)"\n'
        "  }],\n"
        '  "scene_outfits": [{"outfit_id": "char_id_1__outfit_01", "char_id": "char_id_1", "label_th": "ชื่อชุดไทยสั้นๆ", "outfit_prompt_en": "exact reusable English outfit description"}]\n'
        "}"
    )
    return sys_prompt, active_packs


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
    cinema_style, artistic_ratio = resolve_cinema_style(proj, args)
    print(
        f"[Cinema Style] {cinema_style.get('name')} ({cinema_style.get('id')}) "
        f"| artistic_ratio={int(round(artistic_ratio * 100))}%"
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
    default_ethnicity = _infer_bible_default_ethnicity(bible)

    characters = bible.get("characters") or []
    locations = bible.get("locations") or []
    valid_char_ids = {c["id"] for c in characters if c.get("id")}
    valid_loc_ids = {l["id"] for l in locations if l.get("id")}

    char_lookup: Dict[str, Dict[str, Any]] = {}
    compact_char_entries: List[Dict[str, Any]] = []
    for c in characters[:16]:
        entry: Dict[str, Any] = {
            "id": c["id"],
            "name": c["name"],
            "visual_anchor_en": c.get("visual_anchor_en", ""),
            "default_outfit_en": c.get("default_outfit_en", ""),
        }
        compact_char_entries.append(entry)
        char_lookup[c["id"]] = c
    compact_chars = json.dumps(compact_char_entries, ensure_ascii=False)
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
    loc_lookup: Dict[str, Dict[str, Any]] = {
        str(l["id"]): l for l in locations if isinstance(l, dict) and l.get("id")
    }

    chapters = parsed["chapters"]
    if target_chapter is not None:
        chapters_to_run = [c for c in chapters if int(c["chapter_index"]) == int(target_chapter)]
        if not chapters_to_run:
            raise ValueError(f"Chapter {target_chapter} not found in parsed_chapters.json")
    else:
        chapters_to_run = chapters

    # Seed Cross-Chapter Location Continuity Memory, Scene Outfits Catalog & Canonical Hairstyles
    location_stage_memory: Dict[str, str] = {}
    for es in sorted(existing_shots, key=lambda x: int(x.get("shot_id", 0))):
        lid_e = str(es.get("location_id") or "").strip()
        if lid_e and lid_e not in location_stage_memory and len(str(es.get("keyframe_prompt_en") or "")) > 60:
            location_stage_memory[lid_e] = _extract_location_stage_summary(es)

    uploaded_outfits_sb = {str(x).strip().lower() for x in (bible.get("uploaded_outfits") or []) if str(x).strip()}
    scene_outfits_map: Dict[str, Dict[str, Any]] = {}
    for existing_o in (existing_sb.get("scene_outfits") or [] if isinstance(existing_sb, dict) else []):
        if isinstance(existing_o, dict) and existing_o.get("outfit_id"):
            oid_k = sanitize_slug(str(existing_o["outfit_id"]), fallback_prefix="outfit")
            scene_outfits_map[oid_k] = {
                "outfit_id": oid_k,
                "char_id": str(existing_o.get("char_id") or "").strip(),
                "label_th": str(existing_o.get("label_th") or "").strip(),
                "outfit_prompt_en": str(existing_o.get("outfit_prompt_en") or "").strip(),
                "used_in_shots": list(existing_o.get("used_in_shots") or []),
                "uploaded_custom": bool(existing_o.get("uploaded_custom")),
                "ref_image_rel": str(existing_o.get("ref_image_rel") or f"bible/outfits/{oid_k}.png"),
            }
    outfit_remap_table: Dict[str, Tuple[str, bool]] = {}
    if scene_outfits_map:
        scene_outfits_map, _init_remap = deduplicate_scene_outfits(
            scene_outfits_map, char_lookup, shots=existing_shots, uploaded_outfits=uploaded_outfits_sb
        )
        outfit_remap_table.update(_init_remap)
        if _init_remap:
            print(f"  [OutfitDedup] Collapsed {len(_init_remap)} duplicate/default/partial scene outfit(s): {sorted(_init_remap.keys())}")

    canonical_hair_lines: List[str] = []
    for c in characters[:16]:
        hair_lock = str(c.get("hair_lock_en") or "").strip()
        if hair_lock:
            canonical_hair_lines.append(f"- [{c['id']}] ({c.get('name', '')}): {hair_lock}")
            continue
        anc = str(c.get("visual_anchor_en") or "")
        m_hair = re.search(r"[^,.;]*\bhair\b[^,.;]*", anc, re.IGNORECASE)
        if m_hair:
            canonical_hair_lines.append(f"- [{c['id']}] ({c.get('name', '')}): {m_hair.group(0).strip()}")
    canonical_hair_block = (
        "Locked Character Hairstyles (keep IDENTICAL unless novel explicitly changes hair):\n"
        + "\n".join(canonical_hair_lines)
        + "\n\n"
        if canonical_hair_lines
        else ""
    )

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

        prior_shots = sorted(
            [s for s in existing_shots if int(s.get("chapter_index", 0)) < ch_idx],
            key=lambda x: int(x.get("shot_id", 0)),
        )

        ch_text = ch.get("text") or ""
        is_large_ctx_llm = (
            "openrouter.ai" in (llm_url or "").lower()
            or ":11434" in (llm_url or "").lower()
            or "ollama" in (llm_url or "").lower()
        )
        # Estimate total prompt+completion footprint so single-pass chapters fit cleanly in model context
        base_prompt_tokens = (
            _estimate_text_tokens(compact_chars)
            + _estimate_text_tokens(compact_locs)
            + _estimate_text_tokens(canonical_hair_block)
            + _estimate_text_tokens(str(director_persona.get("system_persona") or ""))
            + _estimate_text_tokens(str(cinema_style.get("shot_grammar_prompt") or ""))
            + 3650
        )
        single_pass_char_cap = 11000 if is_large_ctx_llm else 3600
        single_pass_token_cap = 13500 if is_large_ctx_llm else 6200
        seg_max_char_cap = 4200 if is_large_ctx_llm else 1500
        seg_ctx_budget = 12000 if is_large_ctx_llm else 4800
        seg_overlap_chars = 280 if is_large_ctx_llm else 100

        single_pass_est = base_prompt_tokens + _estimate_text_tokens(ch_text) + shots_per_chapter * 380
        if len(ch_text) <= single_pass_char_cap and single_pass_est <= single_pass_token_cap:
            segments = [(ch_text, shots_per_chapter)]
        else:
            existing_chunks = [ck["text"] for ck in (ch.get("chunks") or []) if isinstance(ck, dict) and ck.get("text")]
            existing_balanced = False
            if not is_large_ctx_llm and len(existing_chunks) >= 2 and len(existing_chunks) <= shots_per_chapter:
                avg_len = sum(len(t) for t in existing_chunks) / len(existing_chunks)
                if max(len(t) for t in existing_chunks) <= min(seg_max_char_cap, int(avg_len * 1.35)):
                    existing_balanced = True
            if existing_balanced:
                sub_chunks = existing_chunks
            else:
                avail_text_tokens = max(800, seg_ctx_budget - base_prompt_tokens)
                max_chunk_chars = max(1200, min(seg_max_char_cap, int(avail_text_tokens * 1.65)))
                needed_parts = max(2, min(shots_per_chapter, (len(ch_text) + max_chunk_chars - 1) // max_chunk_chars))
                target_chunk_chars = max(1200, min(max_chunk_chars, len(ch_text) // needed_parts + seg_overlap_chars))
                sub_chunks = chunk_text_smart(ch_text, target_chunk_chars, seg_overlap_chars) or [ch_text]
            # Cap segment count at shots_per_chapter by merging adjacent chunks if needed
            while len(sub_chunks) > shots_per_chapter and len(sub_chunks) > 1:
                best_i = min(range(len(sub_chunks) - 1), key=lambda i: len(sub_chunks[i]) + len(sub_chunks[i + 1]))
                sub_chunks[best_i : best_i + 2] = [sub_chunks[best_i] + "\n" + sub_chunks[best_i + 1]]
            n_sub = len(sub_chunks)
            base_q, rem = divmod(shots_per_chapter, n_sub)
            segments = []
            for idx_s, txt_s in enumerate(sub_chunks):
                cnt = max(1, base_q + (1 if idx_s < rem else 0))
                segments.append((txt_s, cnt))

        # Build running story recap from prior chapters' chunk notes (if available)
        chunk_notes_cached = (read_json(project_dir / "bible" / "chunk_notes.json", {}) or {}).get("chunks") or {}
        prior_chapter_recap_lines: List[str] = []
        if ch_idx > 1 and isinstance(chunk_notes_cached, dict):
            by_prev_ch: Dict[int, List[str]] = {}
            for _ck_k, _ck_v in chunk_notes_cached.items():
                if not isinstance(_ck_v, dict):
                    continue
                _ci = int(_ck_v.get("chapter_index") or 0)
                if 0 < _ci < ch_idx:
                    _sum = str(_ck_v.get("summary_th") or "").strip()
                    if _sum:
                        by_prev_ch.setdefault(_ci, []).append(_sum)
            max_recap_ch = 4 if is_large_ctx_llm else 2
            max_recap_chars = 320 if is_large_ctx_llm else 160
            for _ci in sorted(by_prev_ch.keys())[-max_recap_ch:]:
                joined = " ".join(by_prev_ch[_ci])[:max_recap_chars]
                prior_chapter_recap_lines.append(f"- Chapter {_ci}: {joined}")

        def _format_recent_continuity(shots_so_far: List[Dict[str, Any]], include_recap: bool = True) -> str:
            parts_c: List[str] = []
            if include_recap and prior_chapter_recap_lines:
                parts_c.append("Story So Far (Previous Chapters Recap):\n" + "\n".join(prior_chapter_recap_lines))
            if not shots_so_far:
                parts_c.append("Recent Shots: Opening of the story.")
                return "\n\n".join(parts_c)
            recent = shots_so_far[-(3 if is_large_ctx_llm else 2):]
            recent_lines: List[str] = []
            for rs_i in recent:
                recent_lines.append(
                    f"- [Ch{rs_i.get('chapter_index', ch_idx)} Shot #{rs_i.get('shot_id')}] "
                    f"Beat: {str(rs_i.get('thai_story_beat', ''))[:160 if not is_large_ctx_llm else 400]} | "
                    f"Loc: {rs_i.get('location_id', '')} | "
                    f"Chars: {rs_i.get('character_ids', [])} | "
                    f"Shot: {rs_i.get('shot_type', '')} | "
                    f"Mood: {rs_i.get('mood', '')}"
                )
            last_s = recent[-1]
            last_kp = str(last_s.get("keyframe_prompt_en") or "").strip()[:300 if is_large_ctx_llm else 180]
            last_light = str(last_s.get("lighting_lock_en") or "").strip()
            parts_c.append("Recent Shots Timeline (Maintain seamless narrative, wardrobe, pose & lighting continuity):\n" + "\n".join(recent_lines))

            sleep_state_map = infer_sleeping_chars_across_shots(shots_so_far, char_lookup)
            last_sid = int(last_s.get("shot_id") or 0)
            last_sleepers = sorted(sleep_state_map.get(last_sid, set()))
            state_lines: List[str] = []
            if last_sleepers:
                sleeper_names = [f"[{cid}] ({char_lookup.get(cid, {}).get('name', cid)})" for cid in last_sleepers]
                state_lines.append(
                    "- CURRENTLY ASLEEP / UNCONSCIOUS (MUST stay 'eyes completely closed' until excerpt explicitly wakes them): "
                    + ", ".join(sleeper_names)
                )
            if isinstance(last_s.get("character_states"), dict):
                for scid, sdict in last_s["character_states"].items():
                    if isinstance(sdict, dict):
                        state_lines.append(f"- [{scid}] state: {json.dumps(sdict, ensure_ascii=False)}")
            rolling_w = _compute_rolling_wardrobe_state(shots_so_far, char_lookup, scene_outfits_map)
            if rolling_w:
                last_w_keys = set((last_s.get("wardrobe") or {}).keys()) if isinstance(last_s.get("wardrobe"), dict) else set()
                w_lines: List[str] = []
                for wcid, wmeta in rolling_w.items():
                    base_oid = str(wmeta.get("base_outfit_id") or "").strip()
                    wstate = str(wmeta.get("wear_state") or "full").strip()
                    o_desc_raw = str(wmeta.get("outfit_prompt_en") or "").strip()
                    o_desc = f" — {o_desc_raw}" if o_desc_raw else ""
                    offscreen_tag = " [off-screen last shot — KEEP SAME OUTFIT if re-entering]" if wcid not in last_w_keys else ""
                    w_label = "nude" if wstate == "nude" else f"{base_oid}:{wstate}"
                    c_layers_r = wmeta.get("clothing_layers") if isinstance(wmeta.get("clothing_layers"), dict) else None
                    st_int_r = int(wmeta.get("unwrap_stage", 0) or 0)
                    st_sub_r = str(wmeta.get("unwrap_stage_sub") or "")
                    stage_badge = f" | {_format_unwrap_stage_lock_en(st_int_r, st_sub_r)}" if st_int_r > 0 else ""
                    layer_note = ""
                    if c_layers_r and wstate != "full":
                        l_str = _format_clothing_layers_en(c_layers_r, _is_female_char_obj(char_lookup.get(wcid)))
                        if l_str:
                            layer_note = f" | LAYERS: [{l_str}] (ONE-WAY — NEVER re-wrap removed/torn/lowered layers!)"
                    w_lines.append(f"- [{wcid}] wearing `{w_label}`{offscreen_tag}{stage_badge}{layer_note}{o_desc}")
                if w_lines:
                    state_lines.append(
                        "ACTIVE ROLLING WARDROBE LOCK (PERSISTS across ALL shots in the same scene even if a character leaves frame briefly — "
                        "keep the same `outfit_id` ONLY while clothes remain intact and unchanged. "
                        "If the excerpt rips/opens/hikes/lowers clothes, switch to `outfit_id:partial`; "
                        "if all clothes are removed/naked, switch to `nude` and KEEP `nude` until they dress again; "
                        "if the excerpt introduces a new outfit such as an evening gown, lingerie, swimwear, or pajamas, create a new `scene_outfits` entry and switch to it):"
                    )
                    state_lines.extend(w_lines)
            state_block = (
                "\nACTIVE CHARACTER CONTINUITY STATE:\n" + "\n".join(state_lines)
                if state_lines
                else ""
            )

            parts_c.append(
                f"IMMEDIATE PREVIOUS FRAME STATE (Continue directly from this exact state unless the excerpt explicitly changes scene/time/outfit):\n"
                f"- Location: {last_s.get('location_id', '')}\n"
                f"- Lighting Lock: {last_light}\n"
                f"- Last Visual/Wardrobe/Pose Snapshot: {last_kp}"
                f"{state_block}"
            )
            return "\n\n".join(parts_c)

        running_shots_for_continuity: List[Dict[str, Any]] = list(prior_shots)
        prev_continuity = _format_recent_continuity(running_shots_for_continuity)

        print(
            f"[Phase 1C: Storyboard] Breaking down Chapter {ch_idx}: {ch_title} "
            f"({shots_per_chapter} shots across {len(segments)} segment(s))..."
        )
        for seg_idx, (seg_text, seg_shot_count) in enumerate(segments, start=1):
            persona_directive = str(director_persona.get("system_persona") or "").strip()
            if intensity == "explicit" and "never soften, censor, or keep clothes on" not in persona_directive.lower():
                persona_directive = (
                    persona_directive
                    + "\n\nEXPLICIT SCENE FAITHFULNESS OVERRIDE (HIGHEST PRIORITY FOR CLOTHING/NUDITY):\n"
                    "- Whenever the novel excerpt describes nudity, stripping, torn/ripped/discarded clothes, sexual intimacy, or revealing/skimpy outfits (e.g. evening gown, lingerie, bikini, towel, sheer wear), depict them LITERALLY and faithfully.\n"
                    "- NEVER soften, censor, euphemize into 'slightly loosened', or keep `default_outfit_en` (e.g. work uniform) on characters during undressed/nude/intimate scenes.\n"
                    "- ALWAYS update `wardrobe[char_id]` to `'nude'` (all clothes off), `'outfit_id:partial'` (ONLY when the excerpt genuinely describes disheveled/slipped/unbuttoned/opened/lifted/lowered/torn clothes or active undressing — NEVER invent `:partial` or slipped-off-shoulder/exposed-bra clothes on normal everyday scenes like sitting alone, answering a phone, walking, or talking!), or a new `scene_outfits` entry (new/revealing outfit) — never leave an actually undressed character stuck at `'outfit_01:full'`!"
                ).strip()
            sys_prompt, active_rule_packs = _build_storyboard_sys_prompt(
                seg_text=seg_text,
                seg_shot_count=seg_shot_count,
                persona_directive=persona_directive,
                cinema_style=cinema_style,
                style_dir=style_dir,
                intensity_dir=intensity_dir,
                intensity=intensity,
                total_characters=len(characters),
                default_ethnicity=default_ethnicity,
            )
            loc_memory_block = ""
            if location_stage_memory:
                max_mem_items = 10 if is_large_ctx_llm else 4
                max_mem_chars = 500 if is_large_ctx_llm else 180
                mem_lines = [
                    f"- {lid_k}: {str(desc_v)[:max_mem_chars]}"
                    for lid_k, desc_v in list(location_stage_memory.items())[-max_mem_items:]
                ]
                loc_memory_block = (
                    "Established Location Stage Continuity (MUST obey 180-degree axis, window side, furniture size & seating):\n"
                    + "\n".join(mem_lines)
                    + "\n\n"
                )
            known_outfits_block = _format_known_scene_outfits_block(
                scene_outfits_map,
                char_lookup,
                max_items=24 if is_large_ctx_llm else 12,
                outfit_guidance_th=str(bible.get("outfit_guidance_th") or ""),
            )
            user_prompt = (
                f"Novel Title: {bible.get('title')}\n"
                f"Chapter {ch_idx}: {ch_title} (Part {seg_idx}/{len(segments)})\n"
                f"Continuity from before: {prev_continuity}\n\n"
                f"{known_outfits_block}"
                f"{canonical_hair_block}"
                f"{loc_memory_block}"
                f"Master Characters:\n{compact_chars}\n\n"
                f"Master Locations:\n{compact_locs}\n\n"
                f"Novel Excerpt:\n{seg_text}"
            )
            est_prompt_tok = _estimate_text_tokens(sys_prompt) + _estimate_text_tokens(user_prompt)
            print(
                f"  [PromptBudget] Ch{ch_idx} part {seg_idx}: est ~{est_prompt_tok} tok "
                f"| active_rules={active_rule_packs or ['core_only']}"
            )
            if not is_large_ctx_llm and est_prompt_tok > 4900:
                # Progressive context trimming to preserve output budget on 8192-ctx servers
                loc_memory_block = ""
                tight_cont = _format_recent_continuity(running_shots_for_continuity[-1:], include_recap=False)
                tight_outfits_block = _format_known_scene_outfits_block(scene_outfits_map, char_lookup, max_items=6)
                user_prompt = (
                    f"Novel Title: {bible.get('title')}\n"
                    f"Chapter {ch_idx}: {ch_title} (Part {seg_idx}/{len(segments)})\n"
                    f"Continuity from before: {tight_cont}\n\n"
                    f"{tight_outfits_block}"
                    f"{canonical_hair_block}"
                    f"Master Characters:\n{compact_chars}\n\n"
                    f"Master Locations:\n{compact_locs}\n\n"
                    f"Novel Excerpt:\n{seg_text}"
                )
                est_prompt_tok = _estimate_text_tokens(sys_prompt) + _estimate_text_tokens(user_prompt)
                print(f"  [CtxGuard] Ch{ch_idx} part {seg_idx}: trimmed continuity/location memory to fit 8192-ctx (est prompt ~{est_prompt_tok} tok)")
            if is_large_ctx_llm:
                seg_max_tokens = min(12000, 1600 + seg_shot_count * 950)
            else:
                avail_out = max(1200, 7900 - est_prompt_tok)
                seg_max_tokens = min(avail_out, 1600 + seg_shot_count * 950)
            seg_messages: List[Dict[str, Any]] = [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_prompt},
            ]
            res_json: Dict[str, Any] = {}
            raw_shots: List[Dict[str, Any]] = []
            max_shot_attempts = 3
            for shot_attempt in range(1, max_shot_attempts + 1):
                attempt_temp = max(0.15, persona_temp - 0.15 * (shot_attempt - 1))
                attempt_max_tokens = min(12000, seg_max_tokens + 600 * (shot_attempt - 1))
                res_json = call_llm_json(
                    llm_url=llm_url,
                    model=llm_model,
                    messages=seg_messages,
                    api_key=llm_api_key,
                    temperature=attempt_temp,
                    max_tokens=attempt_max_tokens,
                    required_keys=("shots",),
                )
                raw_shots_unfiltered = res_json.get("shots") or []
                if isinstance(raw_shots_unfiltered, dict):
                    raw_shots_unfiltered = [raw_shots_unfiltered]
                raw_shots = []
                if isinstance(raw_shots_unfiltered, list):
                    for _el in raw_shots_unfiltered:
                        if isinstance(_el, dict):
                            raw_shots.append(_el)
                        elif isinstance(_el, str) and _el.strip().startswith("{"):
                            try:
                                _parsed = json.loads(_el)
                                if isinstance(_parsed, dict):
                                    raw_shots.append(_parsed)
                            except Exception:
                                pass
                if len(raw_shots) < (len(raw_shots_unfiltered) if isinstance(raw_shots_unfiltered, list) else 0):
                    print(
                        f"  [Warn] Chapter {ch_idx} part {seg_idx}: filtered out non-object shot entries "
                        f"({len(raw_shots)}/{len(raw_shots_unfiltered)} valid dict shots)"
                    )
                if raw_shots:
                    break
                got_keys = list(res_json.keys()) if isinstance(res_json, dict) else type(res_json).__name__
                print(
                    f"  [Warn] Chapter {ch_idx} part {seg_idx}: LLM returned empty or invalid 'shots' list "
                    f"(keys={got_keys}, attempt {shot_attempt}/{max_shot_attempts})"
                    + ("; retrying..." if shot_attempt < max_shot_attempts else "")
                )
                if shot_attempt < max_shot_attempts:
                    seg_messages = [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_prompt},
                        {
                            "role": "user",
                            "content": (
                                f"Your previous JSON response was missing a valid non-empty \"shots\" list "
                                f"(received keys: {got_keys}). "
                                f"Return ONLY valid raw JSON starting with the \"shots\" array FIRST containing "
                                f"EXACTLY {seg_shot_count} complete shot objects matching the required schema, "
                                f"followed by \"scene_outfits\"."
                            ),
                        },
                    ]
            if not raw_shots:
                sample = json.dumps(res_json, ensure_ascii=False)[:300]
                raise RuntimeError(
                    f"LLM returned empty or invalid shots list for Chapter {ch_idx} part {seg_idx} "
                    f"after {max_shot_attempts} attempts. Last response sample: {sample}"
                )

            # Merge LLM-declared scene_outfits into persistent scene_outfits_map (deduplicating against default & existing)
            raw_scene_outfits = res_json.get("scene_outfits") or []
            if isinstance(raw_scene_outfits, list):
                for ro in raw_scene_outfits:
                    if not isinstance(ro, dict):
                        continue
                    raw_oid = str(ro.get("outfit_id") or "").strip()
                    raw_cid = str(ro.get("char_id") or "").strip()
                    raw_desc = str(ro.get("outfit_prompt_en") or "").strip()
                    raw_lbl = str(ro.get("label_th") or raw_oid).strip()
                    if not raw_oid or not raw_cid or raw_cid not in valid_char_ids or not raw_desc:
                        continue
                    oid_norm = sanitize_slug(raw_oid, fallback_prefix=f"{raw_cid}_outfit")
                    if oid_norm in scene_outfits_map:
                        if not scene_outfits_map[oid_norm].get("outfit_prompt_en"):
                            scene_outfits_map[oid_norm]["outfit_prompt_en"] = raw_desc
                        continue
                    if oid_norm in outfit_remap_table:
                        continue
                    is_part = _is_partial_outfit_variant(oid_norm, raw_lbl, raw_desc)
                    default_en = str((char_lookup.get(raw_cid) or {}).get("default_outfit_en") or "").strip()
                    if default_en and _outfits_are_same_garment(raw_desc, default_en):
                        force_part = is_part and not bool(_OUTFIT_PARTIAL_DESC_RE.search(default_en))
                        outfit_remap_table[oid_norm] = ("default", force_part)
                        continue
                    matched_existing = ""
                    matched_existing_desc = ""
                    for ex_oid, ex_meta in scene_outfits_map.items():
                        ex_d = str(ex_meta.get("outfit_prompt_en") or "")
                        if str(ex_meta.get("char_id") or "").strip() == raw_cid and _outfits_are_same_garment(
                            raw_desc, ex_d
                        ):
                            matched_existing = ex_oid
                            matched_existing_desc = ex_d
                            break
                    if matched_existing:
                        force_part = is_part and not bool(_OUTFIT_PARTIAL_DESC_RE.search(matched_existing_desc))
                        outfit_remap_table[oid_norm] = (matched_existing, force_part)
                        continue
                    scene_outfits_map[oid_norm] = {
                        "outfit_id": oid_norm,
                        "char_id": raw_cid,
                        "label_th": raw_lbl,
                        "outfit_prompt_en": raw_desc,
                        "used_in_shots": [],
                        "uploaded_custom": False,
                        "ref_image_rel": f"bible/outfits/{oid_norm}.png",
                    }
                scene_outfits_map, _new_remap = deduplicate_scene_outfits(
                    scene_outfits_map, char_lookup, shots=existing_shots, uploaded_outfits=uploaded_outfits_sb
                )
                outfit_remap_table.update(_new_remap)

            # Compute Pass-2 flags upfront so Pass-1 Repair won't duplicate work Pass-2 is about to rewrite
            expand_prompts_enabled = not bool(getattr(args, "no_expand_prompts", False))
            force_expand_prompts = bool(getattr(args, "force_expand_prompts", False))
            is_local_ollama_llm = (":11434" in (llm_url or "").lower()) or ("ollama" in (llm_url or "").lower())

            def _will_run_pass2_for_shot(shot_candidate: Dict[str, Any]) -> bool:
                if not expand_prompts_enabled:
                    return False
                if not _shot_needs_pass2_expansion(shot_candidate):
                    return False
                if is_local_ollama_llm and not force_expand_prompts:
                    _p2_focus = infer_framing_focus(shot_candidate)
                    _p2_cids = [str(c) for c in (shot_candidate.get("character_ids") or []) if str(c).strip()]
                    _p2_wc = len(str(shot_candidate.get("keyframe_prompt_en") or "").split())
                    _p2_floor = (200 if len(_p2_cids) >= 4 else (130 if len(_p2_cids) >= 2 else 85)) if _p2_focus == "full_scene" else 55
                    if _p2_wc >= _p2_floor:
                        return False
                return True

            def _presanitize_raw_shot(rs_item: Dict[str, Any], synth_shot_id: int) -> None:
                for th_field in ("thai_story_beat", "dialogue_or_narration_th"):
                    if isinstance(rs_item.get(th_field), str):
                        val_th = re.sub(
                            r"(\b\w+\b)(?:\s+\1){4,}", r"\1", rs_item[th_field], flags=re.IGNORECASE
                        ).strip()
                        if re.search(r"([\u0E00-\u0E7F]{1,5})(?:.{0,3}\1){4,}", val_th):
                            val_th = re.sub(r"([\u0E00-\u0E7F]{1,5})(?:.{0,3}\1){3,}", "", val_th).strip(" .…-")
                            if th_field == "dialogue_or_narration_th" and len(val_th) < 4:
                                val_th = ""
                        rs_item[th_field] = val_th
                kp_check_pre = _repair_corrupted_char_tags(str(rs_item.get("keyframe_prompt_en") or ""), char_lookup)
                rs_item["keyframe_prompt_en"] = kp_check_pre
                present_tags_pre = list(
                    dict.fromkeys(
                        c for c in re.findall(r"\[(char_[a-z0-9_]+)\]", kp_check_pre, re.IGNORECASE) if c in valid_char_ids
                    )
                )
                rs_focus_pre = infer_framing_focus(rs_item)
                if (
                    rs_focus_pre == "object_atmosphere"
                    and present_tags_pre
                    and re.search(r"\b(?:hands?|fingers?|wrists?|arms?|feet|legs?|shoulders?)\b", kp_check_pre, re.IGNORECASE)
                ):
                    rs_item["framing_focus"] = "body_detail"
                    rs_focus_pre = "body_detail"
                if rs_focus_pre != "object_atmosphere" and present_tags_pre:
                    existing_valid_pre = [str(c) for c in (rs_item.get("character_ids") or []) if str(c) in present_tags_pre]
                    for t_c in present_tags_pre:
                        if t_c not in existing_valid_pre:
                            existing_valid_pre.append(t_c)
                    rs_item["character_ids"] = existing_valid_pre[:MAX_SHOT_CHARACTERS]
                sleep_pre = infer_sleeping_chars_across_shots(
                    running_shots_for_continuity + [{**rs_item, "shot_id": synth_shot_id, "chapter_index": ch_idx}],
                    char_lookup,
                ).get(synth_shot_id, set())
                if isinstance(rs_item.get("keyframe_prompt_en"), str):
                    rs_item["keyframe_prompt_en"] = sanitize_shot_prompt_deterministic(
                        rs_item["keyframe_prompt_en"],
                        thai_story_beat=str(rs_item.get("thai_story_beat") or ""),
                        dialogue_th=str(rs_item.get("dialogue_or_narration_th") or ""),
                        sleeping_char_ids=sleep_pre or None,
                        char_map=char_lookup,
                    )

            # Run zero-cost deterministic sanitizer BEFORE linting so free fixes never trigger LLM Repair
            _pre_base_id = max([int(s.get("shot_id", 0) or 0) for s in running_shots_for_continuity], default=0) + 1
            for _pre_off, _pre_rs in enumerate(raw_shots[:seg_shot_count]):
                _presanitize_raw_shot(_pre_rs, _pre_base_id + _pre_off)

            # Run Deterministic 3D Physics, Line-of-Sight & Cinema Rhythm Linter
            def _collect_shot_issues_map(shots_list: List[Dict[str, Any]]) -> Dict[int, List[Tuple[str, str]]]:
                by_idx: Dict[int, List[Tuple[str, str]]] = {}
                sliced = shots_list[:seg_shot_count]
                synthetic_seq: List[Dict[str, Any]] = list(running_shots_for_continuity)
                base_synth_id = max([int(s.get("shot_id", 0) or 0) for s in synthetic_seq], default=0) + 1
                synth_ids: List[int] = []
                for idx_offset, item in enumerate(sliced):
                    syn_id = base_synth_id + idx_offset
                    synth_ids.append(syn_id)
                    synthetic_seq.append({**item, "shot_id": syn_id, "chapter_index": ch_idx})
                sleep_seq_map = infer_sleeping_chars_across_shots(synthetic_seq, char_lookup)
                for idx_s, item in enumerate(sliced, start=1):
                    syn_id = synth_ids[idx_s - 1]
                    item_issues = audit_shot_physics(
                        item,
                        valid_char_ids=valid_char_ids,
                        sleeping_char_ids=sleep_seq_map.get(syn_id),
                        char_map=char_lookup,
                    )
                    if item_issues:
                        by_idx[idx_s] = list(item_issues)
                rhythm_map = audit_storyboard_rhythm(sliced, artistic_ratio=artistic_ratio, cinema_style=cinema_style)
                for idx_s, r_issues in rhythm_map.items():
                    by_idx.setdefault(idx_s, []).extend(r_issues)
                init_w_state: Dict[str, Dict[str, str]] = {}
                prev_meta_seed: Optional[Dict[str, Any]] = None
                if running_shots_for_continuity:
                    last_prev = running_shots_for_continuity[-1]
                    prev_meta_seed = {
                        "location_id": str(last_prev.get("location_id") or "").strip(),
                        "chapter_index": int(last_prev.get("chapter_index") or 0),
                        "lighting_lock_en": str(last_prev.get("lighting_lock_en") or "").strip(),
                        "continuity_mode": str(last_prev.get("continuity_mode") or "new_cut").strip(),
                        "beat_title": f"{last_prev.get('title') or ''} {last_prev.get('thai_story_beat') or ''}".strip(),
                        "kp": str(last_prev.get("keyframe_prompt_en") or ""),
                    }
                    rolling_seed = _compute_rolling_wardrobe_state(
                        running_shots_for_continuity,
                        char_lookup,
                        scene_outfits_map,
                        loc_lookup=loc_lookup,
                    )
                    for wcid, wmeta in rolling_seed.items():
                        b_oid = str(wmeta.get("base_outfit_id") or "").strip()
                        if b_oid:
                            init_w_state[wcid] = {
                                "base_outfit_id": b_oid,
                                "wear_state": str(wmeta.get("wear_state") or "full"),
                                "clothing_layers": dict(wmeta.get("clothing_layers") or {}),
                                "unwrap_stage": int(wmeta.get("unwrap_stage") or 0),
                            }
                wardrobe_issues_map, _w_fixes = audit_storyboard_wardrobe_continuity(
                    sliced,
                    char_lookup=char_lookup,
                    initial_wardrobe_state=init_w_state or None,
                    prev_shot_meta=prev_meta_seed,
                    scene_outfits_map=scene_outfits_map,
                    loc_lookup=loc_lookup,
                )
                for idx_s, w_issues in wardrobe_issues_map.items():
                    by_idx.setdefault(idx_s, []).extend(w_issues)
                return by_idx

            _SOFT_ONLY_REPAIR_CODES = {"monotonous_consecutive_shot_type"}
            issues_by_shot = _collect_shot_issues_map(raw_shots)
            repair_issues_by_shot: Dict[int, List[Tuple[str, str]]] = {}
            deferred_pass2_cnt = 0
            skipped_soft_shots = 0
            for idx_s, pairs in issues_by_shot.items():
                filtered_pairs = list(pairs)
                if 1 <= idx_s <= len(raw_shots) and _will_run_pass2_for_shot(raw_shots[idx_s - 1]):
                    new_pairs = [p for p in filtered_pairs if p[0] != "vague_hand_prop_interaction"]
                    deferred_pass2_cnt += len(filtered_pairs) - len(new_pairs)
                    filtered_pairs = new_pairs
                if not filtered_pairs:
                    continue
                if all(code in _SOFT_ONLY_REPAIR_CODES for code, _ in filtered_pairs):
                    skipped_soft_shots += 1
                    continue
                repair_issues_by_shot[idx_s] = filtered_pairs

            total_issues = sum(len(v) for v in repair_issues_by_shot.values())
            if not repair_issues_by_shot and (deferred_pass2_cnt or skipped_soft_shots):
                print(
                    f"  [Physics/Rhythm Linter] Chapter {ch_idx} part {seg_idx}: "
                    f"no hard defects needing Pass-1 repair "
                    f"(deferred_to_pass2={deferred_pass2_cnt}, soft_warnings_skipped={skipped_soft_shots})."
                )
            if repair_issues_by_shot:
                flat_summary = [
                    f"shot#{idx_s} [{code}]: {msg}"
                    for idx_s, pairs in repair_issues_by_shot.items()
                    for code, msg in pairs
                ]
                print(
                    f"  [Physics/Rhythm Linter] Chapter {ch_idx} part {seg_idx} caught {total_issues} issue(s) "
                    f"across {len(repair_issues_by_shot)} shot(s) ({'; '.join(flat_summary[:3])}) "
                    "-> running AI Surgical Self-Critic Auto-Repair..."
                )
                defect_codes_all = {code for pairs in repair_issues_by_shot.values() for code, _ in pairs}
                repair_extra_lines: List[str] = []
                if any("closeup_crams_face_and_lower_body" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `closeup_crams_face_and_lower_body`: Switch to `shot_type: 'Macro Body Detail'` and `framing_focus: 'body_detail'` with faces/heads cropped out of frame, focusing tightly on the touching hand + lower body (thigh/skirt hem) while identifying both characters through skin tone, sleeve/cuff/rings, and skirt/dress fabric."
                    )
                if any("unconnected_touch_arm_chain" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `unconnected_touch_arm_chain`: Step both characters close together within tight arm's reach (no wide gap) and explicitly trace the FULL connected arm from the toucher's shoulder -> extended upper arm -> reaching forearm -> hand gripping the other character's arm/shoulder/body."
                    )
                if any(
                    k in c
                    for c in defect_codes_all
                    for k in ("impossible_car", "impossible_mirror", "impossible_inside_out_car_door", "car_motorcycle_mix_in_car_shot", "car_moving_missing_driver", "car_seat_capacity_overflow", "car_driver_swapped")
                ):
                    repair_extra_lines.append(
                        "- Car interior (4-wheel enclosed cabin, 4–5 fixed seat slots): Lock WHO IS DRIVING in `front_driver` (front-right behind steering wheel, never swap driver across cuts, never leave driver's seat empty while car is moving — only parked/stopped cars allow moving to the back seat!). ALL seats face FORWARD. For car conversations, prefer Exterior Through-Windshield / Front 3/4 Through-Glass or Exterior Side-Window Medium Shots looking inward through the glass. Strip ALL motorcycle terms (`handlebars`, `pillion`, `sidesaddle`, `footpegs`)."
                    )
                if any(("motorcycle" in c and c != "car_motorcycle_mix_in_car_shot") for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- Motorcycle pillion (2-wheel open bike, strictly 2 seat slots): Lock WHO IS FRONT RIDER at handlebars vs REAR PILLION across cuts (NEVER swap rider & pillion, NEVER omit the tagged rider `[char_id]`, or stack motorcycle + peeking/OTS + village gossip in one frame!); explicit STRADDLE vs SIDESADDLE (draped left); use full 90° side-profile ONLY once for arrival, and cut OFF the bike for subsequent gossip/dialogue/confrontation shots. Strip ALL car cabin terms (`steering wheel`, `dashboard`, `windshield`, `rearview mirror`, `car interior/door/window/seat`, `seatbelt`)."
                    )
                if any("peeking" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- Peeking: NEVER invent unnamed 'two small figures' in the background! If only the observer is in `character_ids`, use a tight Front-Edge `Frame-within-Frame` Close-up (pillar/doorframe on one edge, fully clothed observer peeking half-face/one eye off-frame, zero invented background people). If BOTH observer AND real target `[char_id]`s are in `character_ids`, use TARGET-FIRST framing: keep foreground obstacle + heavily blurred neck-up observer minimal on the extreme 15-20% edge (clothed collar only, zero bare back) and make the REAL tagged target `[char_id]`(s) the LARGE, sharply focused main subjects filling 65-75% of the frame!"
                    )
                if any("tight_shot_too_many_chars" in c or "grand_location" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `tight_shot_too_many_chars`: widen to `Wide Shot`/`Medium Wide` OR trim `character_ids` to 1-2 focal chars. `grand_location_needs_wide`: use `Extreme Wide`/`Wide Establishing`."
                    )
                if any("wardrobe" in c or "outfit" in c or "garment" in c or "hand_under_clothing" in c or "redress" in c or "layer_regression" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `unmotivated_partial_wardrobe`: When a character has NO undressing/pulling/disheveling/intimate clothing action in the Thai beat and was NOT already undressed in the same scene, reset `wardrobe[char_id]` to `'default'`/`'outfit_id'` (Stage 0 FULL) and remove ALL hallucinated unbuttoned/slipped-off-shoulder/revealing-bra/disheveled clothing phrases so they wear their neat, intact outfit.\n"
                        "- `wardrobe_state_mismatch` / `unexpected_redress` / `clothing_layer_regression`: NEVER re-clothe undressed characters in the same continuous scene without an explicit redressing beat! Update `wardrobe[char_id]` to `'nude'`/`'default:partial'`/`'outfit_id:partial'` and keep REMOVED/TORN/LOWERED layers strictly off/displaced (e.g. if panties are REMOVED or shorts are lowered around ankles, NEVER draw them back on or hiked up). Restore intact outfit ONLY if beat didn't change/tear/remove clothes. "
                        "`garment_displacement_vague`: state anchor (shoulders/waist), bunched/gathered folds, ONE exact height (mid-torso/under-chest/hips/mid-thigh/knees/ankles/floor), original garment color/fabric, and plain inner underwear layer (women: 2 pieces bra+panties; men: 1 piece briefs/boxers only — bare chest under shirt unless undershirt stated; unless text explicitly says no underwear). "
                        "`hand_under_clothing_occlusion`: keep outer garment intact & opaque (never mix 'inside collar' + 'unbuttoned' + 'through fabric'); state ONE entry edge (bottom hem/side hem/loose neckline/waistband), wrist disappearing behind the slightly lifted fabric edge with a shadowed gap, hand/fingers completely hidden underneath (no bare fingers visible outside), and a raised hand-shaped bulge/fabric tenting with taut radiating creases pushing outward."
                    )
                if any("monotonous" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `monotonous_consecutive_shot_type`: vary shot scale/angle naturally to match emotion and power dynamic."
                    )
                if any("sleeping_lifted" in c or "lying_bed_uncentered" in c for c in defect_codes_all):
                    repair_extra_lines.append(
                        "- `sleeping_lifted_or_unanchored_head` / `lying_bed_uncentered_placement`: Place the character squarely **stretched horizontally across the center/middle of the top surface of the mattress**, head resting heavily and flat on the pillows near the headboard (hair splayed flat across pillow/sheet, completely limp relaxed neck with zero head lifting, shoulders flat against the bed, full torso and legs aligned along the length of the bed — NEVER slumped against the side of the bed with empty pillows behind them), and use an elevated 3/4 High-Angle (30-45° looking down onto the bed), Bed-Level Side Profile, or Top-Down Overhead camera angle."
                    )
                repair_extra_block = ("\n" + "\n".join(repair_extra_lines)) if repair_extra_lines else ""
                repair_sys_prompt = (
                    "You are a 3D Cinematography, Occlusion Physics & Prompt QA Repair Editor.\n"
                    f"Active Style: {cinema_style.get('name', 'Classic Cinema')}\n"
                    "Fix EVERY listed defect on each shot while preserving story beat, mood, and character consistency:\n"
                    "- Each visible char in `character_ids` MUST appear ONCE as `[char_id]` in `keyframe_prompt_en` (`object_atmosphere` -> `[]`).\n"
                    "- Obey 3D occlusion (no rear-view eyes/expression, no two-sided screens, forward-facing car seats, no off-frame hands, no lower garments on elbows/arms, 'eyes completely closed' when sleeping)."
                    f"{repair_extra_block}\n"
                    "- End `keyframe_prompt_en` with a complete sentence and period; ZERO Thai text in English fields.\n"
                    'Return ONLY valid JSON: {"fixes": [{"shot_index": 2, "shot": { ...complete repaired shot object... }}]}'
                )
                broken_indices = sorted(repair_issues_by_shot.keys())
                # Batch broken shots (max 3 per call) so repair fits easily inside an 8K context window
                batch_size = 3
                repaired_any = False
                for b_start in range(0, len(broken_indices), batch_size):
                    batch_idxs = broken_indices[b_start : b_start + batch_size]
                    referenced_cids: List[str] = []
                    batch_payload: List[Dict[str, Any]] = []
                    for idx_s in batch_idxs:
                        shot_item = raw_shots[idx_s - 1]
                        for c_id in (shot_item.get("character_ids") or []):
                            c_str = str(c_id)
                            if c_str in char_lookup and c_str not in referenced_cids:
                                referenced_cids.append(c_str)
                        batch_payload.append(
                            {
                                "shot_index": idx_s,
                                "defects": [f"[{code}]: {msg}" for code, msg in repair_issues_by_shot[idx_s]],
                                "shot": shot_item,
                            }
                        )
                    mini_chars = [
                        {
                            "id": char_lookup[cid]["id"],
                            "name": char_lookup[cid]["name"],
                            "default_outfit_en": str(char_lookup[cid].get("default_outfit_en") or "")[:140],
                        }
                        for cid in referenced_cids
                    ]
                    repair_user_prompt = (
                        f"Valid Character IDs: {sorted(valid_char_ids)}\n"
                        f"Referenced Characters: {json.dumps(mini_chars, ensure_ascii=False)}\n\n"
                        f"Broken Shots to Repair:\n{json.dumps(batch_payload, ensure_ascii=False)}\n\n"
                        'Return ONLY valid JSON `{"fixes": [{"shot_index": <int>, "shot": {...}}]}` '
                        "containing every shot_index above with all listed defects fixed."
                    )
                    repair_max_tokens = min(4000, 700 + len(batch_idxs) * 950)
                    try:
                        retry_res = call_llm_json(
                            llm_url=llm_url,
                            model=llm_model,
                            messages=[
                                {"role": "system", "content": repair_sys_prompt},
                                {"role": "user", "content": repair_user_prompt},
                            ],
                            api_key=llm_api_key,
                            temperature=max(0.15, persona_temp - 0.1),
                            max_tokens=repair_max_tokens,
                        )
                        fixes_list = retry_res.get("fixes") or retry_res.get("shots") or []
                        if isinstance(fixes_list, list):
                            for fx_pos, fx in enumerate(fixes_list):
                                if not isinstance(fx, dict):
                                    continue
                                if isinstance(fx.get("shot"), dict) and fx.get("shot_index") is not None:
                                    try:
                                        target_idx = int(fx["shot_index"])
                                    except Exception:
                                        continue
                                    candidate = fx["shot"]
                                elif len(fixes_list) == len(batch_idxs):
                                    target_idx = batch_idxs[fx_pos]
                                    candidate = fx
                                else:
                                    continue
                                if target_idx not in repair_issues_by_shot or not (1 <= target_idx <= len(raw_shots)):
                                    continue
                                merged = dict(raw_shots[target_idx - 1])
                                merged.update({k: v for k, v in candidate.items() if v is not None})
                                if isinstance(merged.get("keyframe_prompt_en"), str):
                                    merged["keyframe_prompt_en"] = sanitize_shot_prompt_deterministic(
                                        merged["keyframe_prompt_en"],
                                        thai_story_beat=str(merged.get("thai_story_beat") or ""),
                                        dialogue_th=str(merged.get("dialogue_or_narration_th") or ""),
                                        char_map=char_lookup,
                                    )
                                before_phys_cnt = len(
                                    audit_shot_physics(raw_shots[target_idx - 1], valid_char_ids=valid_char_ids, char_map=char_lookup)
                                )
                                after_phys_cnt = len(
                                    audit_shot_physics(merged, valid_char_ids=valid_char_ids, char_map=char_lookup)
                                )
                                before_total_cnt = len(issues_by_shot.get(target_idx, []))
                                cand_raw_list = list(raw_shots)
                                cand_raw_list[target_idx - 1] = merged
                                after_map = _collect_shot_issues_map(cand_raw_list)
                                after_total_cnt = len(after_map.get(target_idx, []))
                                if after_phys_cnt <= before_phys_cnt and (
                                    after_total_cnt < before_total_cnt or after_total_cnt == 0
                                ):
                                    raw_shots[target_idx - 1] = merged
                                    issues_by_shot = after_map
                                    repaired_any = True
                    except Exception as repair_exc:
                        print(
                            f"  [Physics Linter] Self-Critic Repair batch {batch_idxs} skipped "
                            f"({repair_exc}) -> keeping original shot(s) + deterministic sanitizer."
                        )

                if repaired_any:
                    rem_total = sum(len(v) for v in _collect_shot_issues_map(raw_shots).values())
                    print(f"  [Physics Linter] Surgical Self-Critic Repair reduced issues: {total_issues} -> {rem_total}")

            # Deterministically enforce wardrobe continuity fixes so NO invalid mid-scene outfit flip survives
            final_init_w_state: Dict[str, Dict[str, str]] = {}
            final_prev_meta: Optional[Dict[str, Any]] = None
            if running_shots_for_continuity:
                last_p = running_shots_for_continuity[-1]
                final_prev_meta = {
                    "location_id": str(last_p.get("location_id") or "").strip(),
                    "chapter_index": int(last_p.get("chapter_index") or 0),
                    "lighting_lock_en": str(last_p.get("lighting_lock_en") or "").strip(),
                    "continuity_mode": str(last_p.get("continuity_mode") or "new_cut").strip(),
                    "beat_title": f"{last_p.get('title') or ''} {last_p.get('thai_story_beat') or ''}".strip(),
                    "kp": str(last_p.get("keyframe_prompt_en") or ""),
                }
                for wcid, wmeta in _compute_rolling_wardrobe_state(
                    running_shots_for_continuity, char_lookup, scene_outfits_map, loc_lookup=loc_lookup
                ).items():
                    if wmeta.get("base_outfit_id"):
                        final_init_w_state[wcid] = {
                            "base_outfit_id": str(wmeta["base_outfit_id"]),
                            "wear_state": str(wmeta.get("wear_state") or "full"),
                            "clothing_layers": dict(wmeta.get("clothing_layers") or {}),
                            "unwrap_stage": int(wmeta.get("unwrap_stage") or 0),
                        }
            _rem_w_issues, enforced_w_fixes = audit_storyboard_wardrobe_continuity(
                raw_shots[:seg_shot_count],
                char_lookup=char_lookup,
                initial_wardrobe_state=final_init_w_state or None,
                prev_shot_meta=final_prev_meta,
                scene_outfits_map=scene_outfits_map,
                loc_lookup=loc_lookup,
            )
            if enforced_w_fixes:
                fixed_cnt = 0
                for idx_s, fix_map in enforced_w_fixes.items():
                    if not (1 <= idx_s <= len(raw_shots)):
                        continue
                    w_dict = dict(raw_shots[idx_s - 1].get("wardrobe") or {})
                    for f_cid, f_val in fix_map.items():
                        w_dict[f_cid] = f_val
                        fixed_cnt += 1
                    raw_shots[idx_s - 1]["wardrobe"] = w_dict
                print(
                    f"  [Wardrobe Lock] Deterministically restored {fixed_cnt} invalid mid-scene outfit flip(s) "
                    f"in Chapter {ch_idx} part {seg_idx}."
                )

            for rs in raw_shots[:seg_shot_count]:
                _presanitize_raw_shot(rs, next_shot_id)
                shot_obj = build_empty_shot(
                    shot_id=next_shot_id,
                    chapter_index=ch_idx,
                    chapter_title=ch_title,
                    raw=rs,
                    valid_char_ids=valid_char_ids,
                    valid_loc_ids=valid_loc_ids,
                )
                # Preserve wardrobe mapping & carry forward rolling outfit lock if LLM omitted a visible character
                rolling_now = _compute_rolling_wardrobe_state(
                    running_shots_for_continuity, char_lookup, scene_outfits_map, loc_lookup=loc_lookup
                )
                clean_wardrobe: Dict[str, str] = {}
                if isinstance(rs.get("wardrobe"), dict):
                    for wcid, wval in rs["wardrobe"].items():
                        if wcid not in valid_char_ids:
                            continue
                        base_oid, wstate = parse_wardrobe_entry(str(wval or ""))
                        if not base_oid and wstate != "nude":
                            continue
                        oid_norm = sanitize_slug(base_oid, fallback_prefix=f"{wcid}_outfit") if base_oid else ""
                        if oid_norm and oid_norm in outfit_remap_table:
                            remapped_base, force_part = outfit_remap_table[oid_norm]
                            oid_norm = remapped_base
                            if force_part and wstate == "full":
                                wstate = "partial"
                        # Sync stale 'full' wardrobe tag with what keyframe_prompt_en / single-char beat actually shows
                        if wstate == "full":
                            kp_sync = str(shot_obj.get("keyframe_prompt_en") or "")
                            beat_sync = f"{shot_obj.get('title') or ''} {shot_obj.get('thai_story_beat') or ''}".strip()
                            c_clause_sync = _extract_char_prompt_clause(kp_sync, wcid)
                            vis_sync = shot_obj.get("character_ids") or []
                            if (c_clause_sync and FULL_NUDITY_PROMPT_RE.search(c_clause_sync)) or (
                                len(vis_sync) == 1 and FULL_NUDITY_BEAT_RE.search(beat_sync)
                            ):
                                wstate = "nude"
                            elif c_clause_sync and _is_char_undressed_or_disrupted(kp_sync, wcid, shot=None):
                                wstate = "partial"
                        clean_wardrobe[wcid] = format_wardrobe_entry(oid_norm, wstate) if wstate != "nude" else "nude"
                # Fill missing visible character wardrobe entries & enforce monotonic non-regression from rolling lock
                prev_shot_r = running_shots_for_continuity[-1] if running_shots_for_continuity else None
                beat_now_r = f"{shot_obj.get('title') or ''} {shot_obj.get('thai_story_beat') or ''} {shot_obj.get('dialogue_or_narration_th') or ''}".strip()
                kp_now_r = str(shot_obj.get("keyframe_prompt_en") or "")
                has_redress_now = bool(REDRESS_BEAT_RE.search(f"{beat_now_r} {kp_now_r}"))
                has_outfit_change_now = bool(EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search(beat_now_r))
                if prev_shot_r:
                    same_loc_now, _sc_now_r = _resolve_scene_continuity(
                        cur_loc=str(shot_obj.get("location_id") or "").strip(),
                        prev_loc=str(prev_shot_r.get("location_id") or "").strip(),
                        cur_ch=int(shot_obj.get("chapter_index") or 0),
                        prev_ch=int(prev_shot_r.get("chapter_index") or 0),
                        cur_transition=str(shot_obj.get("scene_transition") or ""),
                        cur_beat_title=beat_now_r,
                        cur_kp=kp_now_r,
                        prev_beat_title=f"{prev_shot_r.get('title') or ''} {prev_shot_r.get('thai_story_beat') or ''}".strip(),
                        prev_kp=str(prev_shot_r.get("keyframe_prompt_en") or ""),
                        cur_lighting=str(shot_obj.get("lighting_lock_en") or ""),
                        prev_lighting=str(prev_shot_r.get("lighting_lock_en") or ""),
                        cur_cont_mode=str(shot_obj.get("continuity_mode") or "new_cut"),
                        loc_lookup=loc_lookup,
                    )
                else:
                    same_loc_now = False
                computed_layers: Dict[str, Dict[str, str]] = {}
                computed_stages: Dict[str, Dict[str, Any]] = {}
                inferred_sleep_for_rs = infer_sleeping_chars_across_shots(
                    running_shots_for_continuity + [{**rs, "shot_id": next_shot_id, "chapter_index": ch_idx}],
                    char_lookup,
                ).get(next_shot_id, set())
                for cid_vis in shot_obj.get("character_ids") or []:
                    rm = rolling_now.get(cid_vis)
                    c_obj_vis = char_lookup.get(cid_vis) or {}
                    is_fem_vis = _is_female_char_obj(c_obj_vis)
                    in_same_ctx = bool(rm and (same_loc_now or rm.get("location_id") == shot_obj.get("location_id")))
                    if cid_vis in clean_wardrobe:
                        cb_wet, cs_wet = parse_wardrobe_entry(clean_wardrobe[cid_vis])
                        r_state_wet = str((rm or {}).get("wear_state") or "full").strip()
                        if (
                            cs_wet == "partial"
                            and (not in_same_ctx or r_state_wet == "full")
                            and _is_wet_only_false_partial(
                                clause_en=_extract_char_prompt_clause(kp_now_r, cid_vis) or (kp_now_r if len(shot_obj.get("character_ids") or []) == 1 else ""),
                                beat_th=beat_now_r,
                                is_female=is_fem_vis,
                                thai_applies=(
                                    len(shot_obj.get("character_ids") or []) == 1
                                    or (bool(c_obj_vis.get("name")) and str(c_obj_vis["name"]) in beat_now_r)
                                    or (is_fem_vis and bool(re.search(r"เธอ|หน้าอก|ทรวงอก|กระโปรง|ยกทรง|บรา|กางเกงใน|ช่องคลอด", beat_now_r)))
                                ),
                            )
                        ):
                            clean_wardrobe[cid_vis] = cb_wet or "default"
                    if cid_vis not in clean_wardrobe and in_same_ctx and rm:
                        r_base = str(rm.get("base_outfit_id") or "").strip()
                        r_state = str(rm.get("wear_state") or "full").strip()
                        clean_wardrobe[cid_vis] = "nude" if r_state == "nude" else format_wardrobe_entry(r_base, r_state)
                    elif cid_vis in clean_wardrobe and in_same_ctx and rm and not has_redress_now:
                        cur_b, cur_s = parse_wardrobe_entry(clean_wardrobe[cid_vis])
                        r_base = str(rm.get("base_outfit_id") or "").strip()
                        r_state = str(rm.get("wear_state") or "full").strip()
                        switched_o = bool(r_base and cur_b and cur_b != r_base and has_outfit_change_now)
                        if not switched_o and _WEAR_STATE_RANK.get(cur_s, 0) < _WEAR_STATE_RANK.get(r_state, 0):
                            clean_wardrobe[cid_vis] = "nude" if r_state == "nude" else format_wardrobe_entry(r_base or cur_b, r_state)

                def _recompute_shot_clothing_layers(target_shot: Dict[str, Any]) -> None:
                    kp_l = str(target_shot.get("keyframe_prompt_en") or "")
                    vis_list_r = target_shot.get("character_ids") or []
                    out_layers: Dict[str, Dict[str, str]] = {}
                    out_stages: Dict[str, Dict[str, Any]] = {}
                    for cid_vis_l in vis_list_r:
                        rm_l = rolling_now.get(cid_vis_l)
                        c_obj_l = char_lookup.get(cid_vis_l) or {}
                        is_fem_l = _is_female_char_obj(c_obj_l)
                        in_same_l = bool(rm_l and (same_loc_now or rm_l.get("location_id") == target_shot.get("location_id")))
                        _cb_l, eff_st_l = parse_wardrobe_entry(clean_wardrobe.get(cid_vis_l, ""))
                        c_clause_l = _extract_char_prompt_clause(kp_l, cid_vis_l)
                        thai_app_l = (
                            len(vis_list_r) == 1
                            or (bool(c_obj_l.get("name")) and str(c_obj_l["name"]) in beat_now_r)
                            or (is_fem_l and bool(re.search(r"เธอ|หน้าอก|ทรวงอก|กระโปรง|ยกทรง|บรา|กางเกงใน|ช่องคลอด", beat_now_r)))
                        )
                        prev_l_r = (
                            rm_l.get("clothing_layers")
                            if (in_same_l and rm_l and not has_redress_now and isinstance(rm_l.get("clothing_layers"), dict))
                            else None
                        )
                        merged_l = _extract_clothing_layers_from_text(
                            clause_en=c_clause_l or (kp_l if len(vis_list_r) == 1 else ""),
                            beat_th=beat_now_r,
                            is_female=is_fem_l,
                            wear_state=eff_st_l,
                            prev_layers=prev_l_r,
                            thai_applies=thai_app_l,
                        )
                        st_int_v, st_name_v, st_sub_v = _compute_unwrap_stage(merged_l, eff_st_l, is_fem_l)
                        if eff_st_l != "full" or _has_non_intact_undress_layer(merged_l) or st_int_v > 0:
                            out_layers[cid_vis_l] = merged_l
                            out_stages[cid_vis_l] = {"stage": st_int_v, "name": st_name_v, "sublabel": st_sub_v}
                    if out_layers:
                        target_shot["clothing_layers"] = out_layers
                    else:
                        target_shot.pop("clothing_layers", None)
                    if out_stages:
                        target_shot["unwrap_stage"] = out_stages
                    else:
                        target_shot.pop("unwrap_stage", None)

                _recompute_shot_clothing_layers(shot_obj)
                if clean_wardrobe:
                    shot_obj["wardrobe"] = clean_wardrobe
                    for wcid, wval in clean_wardrobe.items():
                        base_oid, _wst = parse_wardrobe_entry(wval)
                        if base_oid:
                            oid_norm = sanitize_slug(base_oid, fallback_prefix=f"{wcid}_outfit")
                            if oid_norm in scene_outfits_map:
                                used_list = scene_outfits_map[oid_norm].setdefault("used_in_shots", [])
                                if next_shot_id not in used_list:
                                    used_list.append(next_shot_id)

                # Pass 2: Per-Shot Cinematic Prompt & Action-Blocking Expander
                _needs_pass2 = _will_run_pass2_for_shot(shot_obj)
                if _needs_pass2:
                    print(
                        f"  [Pass-2 Expander] Expanding Shot #{next_shot_id:03d} "
                        f"({len(shot_obj.get('character_ids') or [])} chars, {shot_obj.get('shot_type')})...",
                        flush=True,
                    )
                    expanded = expand_shot_prompt_pass2(
                        shot=shot_obj,
                        prev_shot=running_shots_for_continuity[-1] if running_shots_for_continuity else None,
                        char_lookup=char_lookup,
                        loc_obj=next((l for l in locations if l.get("id") == shot_obj.get("location_id")), None),
                        scene_outfits_map=scene_outfits_map,
                        style_dir=style_dir,
                        intensity_dir=intensity_dir,
                        sleeping_char_ids=inferred_sleep_for_rs or None,
                        excerpt_text=seg_text,
                        llm_url=llm_url,
                        llm_model=llm_model,
                        llm_api_key=llm_api_key,
                        temperature=max(0.15, persona_temp - 0.05),
                        default_ethnicity=default_ethnicity,
                    )
                    if isinstance(expanded, dict) and str(expanded.get("keyframe_prompt_en") or "").strip():
                        cand_kp = sanitize_shot_prompt_deterministic(
                            str(expanded["keyframe_prompt_en"]).strip(),
                            thai_story_beat=str(shot_obj.get("thai_story_beat") or ""),
                            dialogue_th=str(shot_obj.get("dialogue_or_narration_th") or ""),
                            sleeping_char_ids=inferred_sleep_for_rs or None,
                            char_map=char_lookup,
                        )
                        cand_shot = dict(shot_obj)
                        cand_shot["keyframe_prompt_en"] = cand_kp
                        if isinstance(expanded.get("action_blocking"), dict):
                            norm_blk: Dict[str, Dict[str, str]] = {}
                            for bk, bv in expanded["action_blocking"].items():
                                if bk in valid_char_ids and isinstance(bv, dict):
                                    entry_b = {
                                        fld: str(bv.get(fld) or "").strip()[:220]
                                        for fld in ("spatial_slot", "body_facing", "right_hand", "left_hand", "prop_contact")
                                        if str(bv.get(fld) or "").strip()
                                    }
                                    if entry_b:
                                        norm_blk[bk] = entry_b
                            if norm_blk:
                                cand_shot["action_blocking"] = norm_blk
                        if expanded.get("motion_prompt_en"):
                            cand_shot["motion_prompt_en"] = str(expanded["motion_prompt_en"]).strip()
                        if expanded.get("needs_pose_ref"):
                            cand_shot["needs_pose_ref"] = True
                        if expanded.get("pose_hint_en"):
                            cand_shot["pose_hint_en"] = str(expanded["pose_hint_en"]).strip()[:220]

                        before_issues = audit_shot_physics(
                            shot_obj, valid_char_ids=valid_char_ids, sleeping_char_ids=inferred_sleep_for_rs or None, char_map=char_lookup
                        )
                        after_issues = audit_shot_physics(
                            cand_shot, valid_char_ids=valid_char_ids, sleeping_char_ids=inferred_sleep_for_rs or None, char_map=char_lookup
                        )
                        _PASS2_HARD_DEFECT_PREFIXES = (
                            "duplicate_tag",
                            "missing_tag",
                            "unlisted_tagged_char",
                            "invalid_placeholder_tag",
                            "truncated_prompt",
                            "thai_leak",
                            "occluded_face_contradiction",
                            "ots_phantom_third_person",
                            "camera_staring_or_staged_pose",
                            "impossible_",
                            "anatomical_garment_misplacement",
                        )
                        before_cnt = len(before_issues)
                        after_cnt = len(after_issues)
                        before_hard = sum(1 for c, _ in before_issues if c.startswith(_PASS2_HARD_DEFECT_PREFIXES))
                        after_hard = sum(1 for c, _ in after_issues if c.startswith(_PASS2_HARD_DEFECT_PREFIXES))
                        orig_wc = len(str(shot_obj.get("keyframe_prompt_en") or "").split())
                        cand_wc = len(cand_kp.split())
                        p2_focus_chk = infer_framing_focus(shot_obj)
                        stub_floor = 90 if p2_focus_chk == "full_scene" else 65
                        is_stub_upgrade = (
                            orig_wc < stub_floor
                            and cand_wc >= max(int(orig_wc * 1.4), 70)
                            and after_hard <= before_hard
                        )
                        if cand_wc >= orig_wc * 0.85 and (after_cnt <= before_cnt or is_stub_upgrade):
                            if after_cnt > before_cnt:
                                print(
                                    f"  [Pass-2 Expander] Accepted stub upgrade for Shot #{next_shot_id:03d} "
                                    f"({orig_wc}w->{cand_wc}w, remaining physics warnings: {[c for c, _ in after_issues]})"
                                )
                            shot_obj = cand_shot
                            _recompute_shot_clothing_layers(shot_obj)
                        else:
                            print(
                                f"  [Pass-2 Expander] Kept Pass-1 prompt for Shot #{next_shot_id:03d} "
                                f"({orig_wc}w->{cand_wc}w, physics issues {before_cnt}->{after_cnt}, hard {before_hard}->{after_hard})"
                            )

                existing_shots.append(shot_obj)
                running_shots_for_continuity.append(shot_obj)
                next_shot_id += 1
                lid_now = str(shot_obj.get("location_id") or "").strip()
                if lid_now and lid_now not in location_stage_memory and len(shot_obj.get("keyframe_prompt_en") or "") > 60:
                    location_stage_memory[lid_now] = _extract_location_stage_summary(shot_obj)
                prev_continuity = _format_recent_continuity(running_shots_for_continuity)

        # Sort & renumber shot_id cleanly only if full story or keep sequential
        existing_shots.sort(key=lambda x: (int(x.get("chapter_index", 1)), int(x.get("shot_id", 1))))
        storyboard_payload = {
            "title": bible.get("title") or proj.get("title"),
            "visual_style": visual_style,
            "manga_sub_style": manga_sub,
            "aspect_ratio": proj.get("aspect_ratio", "16:9"),
            "updated_at": utc_now_iso(),
            "total_shots": len(existing_shots),
            "scene_outfits": list(scene_outfits_map.values()),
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


def _unload_local_ollama_models(ollama_url: str = "http://127.0.0.1:11434") -> bool:
    """Unload any loaded local Ollama model from GPU VRAM before running diffusion."""
    base = ollama_url.rstrip("/")
    unloaded: List[str] = []
    try:
        ps_r = requests.get(f"{base}/api/ps", timeout=2.5)
        if not ps_r.ok:
            return False
        models = (ps_r.json() or {}).get("models") or []
        for m in models:
            if not isinstance(m, dict):
                continue
            name = str(m.get("name") or m.get("model") or "").strip()
            if not name:
                continue
            try:
                u_r = requests.post(
                    f"{base}/api/generate",
                    json={"model": name, "prompt": "", "keep_alive": 0},
                    timeout=5,
                )
                if u_r.ok:
                    unloaded.append(name)
            except Exception:
                pass
    except Exception:
        return False
    if unloaded:
        print(f"[LocalPC] Unloaded Ollama model(s) from VRAM: {', '.join(unloaded)}")
        time.sleep(0.6)
        return True
    return False


def _ensure_local_comfyui_running(flux_url: str, session: requests.Session) -> None:
    base = flux_url.rstrip("/")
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


def _open_local_flux_session(
    flux_url: str,
    flux_password: Optional[str] = None,
    start_comfyui: bool = True,
) -> requests.Session:
    base = flux_url.rstrip("/")
    session = requests.Session()
    if flux_password:
        try:
            auth_r = session.post(f"{base}/api/gallery/auth/login", json={"password": flux_password}, timeout=5)
            if auth_r.ok and auth_r.json().get("token"):
                session.headers["Authorization"] = f"Bearer {auth_r.json()['token']}"
        except Exception as exc:
            print(f"[Warn] FLUX Hub auth warning: {exc}")

    if start_comfyui:
        _ensure_local_comfyui_running(flux_url, session)
    return session


def is_minimax_h3_image_model_name(model_name: str) -> bool:
    low = (model_name or "").strip().lower()
    return "minimax" in low and (
        "h3-image" in low or "h3_image" in low or "h3image" in low
    )


def is_qwen21_model_name(model_name: str) -> bool:
    low = (model_name or "").strip().lower()
    return any(tok in low for tok in ("qwen-image", "qwen_image", "qwen21", "qwen2.1", "qwen_2.1", "rayqwen", "noct"))


def is_local_native_ref_model_name(model_name: str) -> bool:
    low = (model_name or "").strip().lower()
    if is_minimax_h3_image_model_name(low) or is_qwen21_model_name(low):
        return True
    return any(tok in low for tok in ("flux3", "flux-3", "klein", "moody", "miracle"))


def needs_qwen_omni_turbo_lora(model_name: str) -> bool:
    low = (model_name or "").strip().lower()
    if "rayqwen" in low or "turbo" in low:
        return False
    return is_qwen21_model_name(low)


def fetch_local_flux_model_config(
    flux_url: str,
    model_name: str,
    session: Optional[requests.Session] = None,
) -> Tuple[int, float]:
    base = flux_url.rstrip("/")
    sess = session or requests
    try:
        r = sess.get(f"{base}/api/models/config", timeout=4)
        if r.ok:
            cfg_map = r.json()
            if isinstance(cfg_map, dict) and model_name in cfg_map:
                entry = cfg_map[model_name] or {}
                return int(entry.get("steps", 8)), float(entry.get("cfg", 1.0))
    except Exception:
        pass
    low = (model_name or "").lower()
    if is_minimax_h3_image_model_name(low):
        return 6, 1.0
    if "moody" in low:
        return 8, 2.0
    return 8, 1.0


def probe_local_comfy_caps(local_comfy_url: str) -> Dict[str, List[str]]:
    return {
        "unets": comfy_get_node_choices(local_comfy_url, "UNETLoader", "unet_name"),
        "clips": comfy_get_node_choices(local_comfy_url, "CLIPLoader", "clip_name"),
        "loras": comfy_get_node_choices(local_comfy_url, "LoraLoaderModelOnly", "lora_name"),
    }


def resolve_local_model_selection(
    flux_url: str,
    requested_model: Optional[str],
    session: Optional[requests.Session] = None,
) -> str:
    req = (requested_model or "").strip()
    if req and req.lower() != "auto":
        return req
    base = flux_url.rstrip("/")
    sess = session or requests
    try:
        r = sess.get(f"{base}/api/models/library", timeout=4)
        if r.ok:
            data = r.json()
            models = data.get("models") or []
            names = [str(m.get("name") or "") for m in models if isinstance(m, dict) and m.get("name")]
            if DEFAULT_LOCAL_MODEL in names:
                return DEFAULT_LOCAL_MODEL
            for m in models:
                if not isinstance(m, dict):
                    continue
                mname = str(m.get("name") or "")
                if m.get("category") == "qwen" or is_qwen21_model_name(mname):
                    return mname
            if names:
                return names[0]
    except Exception:
        pass
    return DEFAULT_LOCAL_MODEL


def _image_file_to_data_uri(image_path: Path) -> str:
    data = image_path.read_bytes()
    ext = image_path.suffix.lower()
    mime = (
        "image/jpeg"
        if ext in (".jpg", ".jpeg")
        else ("image/webp" if ext == ".webp" else "image/png")
    )
    b64 = base64.b64encode(data).decode("ascii")
    return f"data:{mime};base64,{b64}"


def build_local_flux_generate_payload(
    *,
    full_prompt: str,
    negative_prompt: str,
    width: int,
    height: int,
    steps: int,
    cfg: float,
    model_name: Optional[str] = None,
    sampler_name: Optional[str] = None,
    ref_image_paths: Optional[List[Path]] = None,
    face_crop_mode: str = "full_body",
) -> Dict[str, Any]:
    is_tela_minimax = is_minimax_h3_image_model_name(model_name or "")
    if is_tela_minimax:
        fw = max(256, min(4096, int(round(width / 32.0) * 32)))
        fh = max(256, min(4096, int(round(height / 32.0) * 32)))
        eff_sampler = sampler_name or "euler"
    else:
        fw = max(512, (width // 16) * 16)
        fh = max(512, (height // 16) * 16)
        eff_sampler = sampler_name

    payload: Dict[str, Any] = {
        "prompt": full_prompt,
        "negative_prompt": negative_prompt,
        "width": fw,
        "height": fh,
        "batch_size": 1,
        "steps": steps,
        "cfg": cfg,
        "seed": -1,
    }
    if model_name:
        payload["model_name"] = model_name
    if eff_sampler:
        payload["sampler_name"] = eff_sampler
    valid_refs = [p for p in (ref_image_paths or []) if p and p.is_file()]
    if valid_refs:
        # Match comfyui-flux2-dashboard Character tab: Native Reference (method="none", no plugin).
        payload["method"] = "none"
        payload["face_crop_mode"] = face_crop_mode
        if is_tela_minimax:
            # Zero-padded 2-digit keys preserve exact <Picture 1>, <Picture 2>, ... ordering in tela_engine.py.
            payload["multi_faces"] = {
                f"{i:02d}": _image_file_to_data_uri(p)
                for i, p in enumerate(valid_refs, start=1)
            }
        else:
            # On non-Tela models, dashboard main.py routes multi_faces to SimpleFaceSwap+FaceDetailer.
            # Use face_image_base64 / face_image_2_base64 with method="none" for native ReferenceLatent / TextEncodeQwenImage21.
            payload["face_image_base64"] = _image_file_to_data_uri(valid_refs[0])
            if len(valid_refs) >= 2:
                payload["face_image_2_base64"] = _image_file_to_data_uri(valid_refs[1])
    return payload


def _resolve_local_pc_backend(
    flux_url: str,
    flux_password: Optional[str],
    requested_local_model: Optional[str],
) -> Tuple[requests.Session, str, bool, str, bool, int, bool]:
    """Open Local Hub session, resolve local model, and probe Local ComfyUI for Qwen 2.1 multi-ref."""
    _unload_local_ollama_models()
    flux_session = _open_local_flux_session(flux_url, flux_password, start_comfyui=False)
    local_model = resolve_local_model_selection(flux_url, requested_local_model, flux_session)
    use_local_tela_minimax = is_minimax_h3_image_model_name(local_model)
    if not use_local_tela_minimax:
        try:
            flux_session.post(f"{flux_url.rstrip('/')}/api/tela/free-memory", timeout=5)
        except Exception:
            pass
        _ensure_local_comfyui_running(flux_url, flux_session)
    local_steps, _ = fetch_local_flux_model_config(flux_url, local_model, flux_session)
    use_local_qwen = False
    local_clip = ""
    local_use_turbo = False

    if is_qwen21_model_name(local_model):
        local_caps = probe_local_comfy_caps(DEFAULT_LOCAL_COMFY_URL)
        has_unet = local_model in local_caps["unets"]
        has_clip = any(c in local_caps["clips"] for c in QWEN_CLIP_CANDIDATES)
        if has_unet and has_clip:
            use_local_qwen = True
            local_clip = select_qwen_clip(local_caps["clips"])
            local_use_turbo = needs_qwen_omni_turbo_lora(local_model) and (
                "chatrlabs-omni-turbo-8step-fp32.safetensors" in local_caps["loras"]
            )
        else:
            print(
                f"[Warn] Local Qwen 2.1 requested ({local_model}), but local ComfyUI at {DEFAULT_LOCAL_COMFY_URL} "
                f"is missing model/CLIP assets (unet={has_unet}, clip={has_clip}). Falling back to /api/generate."
            )
    return flux_session, local_model, use_local_qwen, local_clip, local_use_turbo, local_steps, use_local_tela_minimax


def generate_image_with_local_flux(
    flux_url: str,
    full_prompt: str,
    negative_prompt: str,
    width: int,
    height: int,
    out_path: Path,
    flux_password: Optional[str] = None,
    session: Optional[requests.Session] = None,
    steps: Optional[int] = None,
    cfg: Optional[float] = None,
    model_name: Optional[str] = None,
    sampler_name: Optional[str] = None,
    ref_image_paths: Optional[List[Path]] = None,
    face_crop_mode: str = "full_body",
    timeout_sec: int = 360,
    label: str = "Image",
) -> Path:
    base = flux_url.rstrip("/")
    is_tela_minimax = is_minimax_h3_image_model_name(model_name or "")
    sess = session or _open_local_flux_session(
        flux_url, flux_password, start_comfyui=not is_tela_minimax
    )
    cfg_steps, cfg_val = fetch_local_flux_model_config(flux_url, model_name or "", sess)
    eff_steps = steps if steps is not None else cfg_steps
    eff_cfg = cfg if cfg is not None else cfg_val
    payload = build_local_flux_generate_payload(
        full_prompt=full_prompt,
        negative_prompt=negative_prompt,
        width=width,
        height=height,
        steps=eff_steps,
        cfg=eff_cfg,
        model_name=model_name,
        sampler_name=sampler_name,
        ref_image_paths=ref_image_paths,
        face_crop_mode=face_crop_mode,
    )
    fw = payload["width"]
    fh = payload["height"]
    ref_count = len(payload.get("multi_faces") or {}) or (
        (1 if payload.get("face_image_base64") else 0)
        + (1 if payload.get("face_image_2_base64") else 0)
    )
    tag = "TelaMiniMax" if is_tela_minimax else "LocalFLUX"
    sampler_log = f", sampler={payload['sampler_name']}" if payload.get("sampler_name") else ""
    ref_log = f", native_refs={ref_count}" if ref_count else ""
    print(f"[{tag}] Generating {label} ({fw}x{fh}, model={model_name or 'default'}, steps={eff_steps}, cfg={eff_cfg}{sampler_log}{ref_log})...")
    r = sess.post(f"{base}/api/generate", json=payload, timeout=60 if ref_count else 15)
    r.raise_for_status()

    filename: Optional[str] = None
    eff_timeout = max(timeout_sec, 480) if is_tela_minimax else timeout_sec
    deadline = time.time() + eff_timeout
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


_RETRYABLE_NET_EXC = (
    requests.exceptions.Timeout,
    requests.exceptions.ConnectionError,
    requests.exceptions.ChunkedEncodingError,
)


def _is_retryable_http_status(status_code: int) -> bool:
    return status_code == 429 or status_code >= 500


def upload_image_to_comfy(comfy_url: str, image_path: Path) -> str:
    base = comfy_url.rstrip("/")
    image_bytes = image_path.read_bytes()
    ext = image_path.suffix.lower()
    mime_type = (
        "image/jpeg"
        if ext in (".jpg", ".jpeg")
        else ("image/webp" if ext == ".webp" else "image/png")
    )
    max_attempts = 4
    last_err: Optional[Exception] = None
    for attempt in range(1, max_attempts + 1):
        try:
            res = requests.post(
                f"{base}/upload/image",
                files={"image": (image_path.name, image_bytes, mime_type)},
                data={"overwrite": "true"},
                headers={"Connection": "close"},
                timeout=(15, 90),
            )
            if res.ok:
                data = res.json()
                return str(data.get("name") or image_path.name)
            err_msg = f"ComfyUI /upload/image failed ({res.status_code}): {res.text[:300]}"
            if not _is_retryable_http_status(res.status_code):
                raise RuntimeError(err_msg)
            last_err = RuntimeError(err_msg)
        except _RETRYABLE_NET_EXC as exc:
            last_err = exc
        if attempt < max_attempts:
            delay = 2 * attempt
            print(
                f"[Warn] /upload/image ({image_path.name}) attempt {attempt}/{max_attempts} failed ({last_err}) -> retrying in {delay}s",
                flush=True,
            )
            time.sleep(delay)
    raise RuntimeError(f"ComfyUI /upload/image failed after {max_attempts} attempts: {last_err}")


def comfy_submit_and_download(
    comfy_url: str,
    sidecar_url: Optional[str],
    workflow: Dict[str, Any],
    out_path: Path,
    timeout_sec: int = 420,
) -> Path:
    base = comfy_url.rstrip("/")
    client_id = f"novel_director_{uuid.uuid4().hex[:8]}"
    submit_attempts = 3
    submit_err: Optional[Exception] = None
    prompt_id: Optional[str] = None
    for attempt in range(1, submit_attempts + 1):
        try:
            res = requests.post(
                f"{base}/prompt",
                json={"prompt": workflow, "client_id": client_id},
                headers={"Connection": "close"},
                timeout=(15, 45),
            )
            if res.ok:
                prompt_id = res.json()["prompt_id"]
                break
            err_msg = f"ComfyUI /prompt rejected ({res.status_code}): {res.text[:500]}"
            if not _is_retryable_http_status(res.status_code):
                raise RuntimeError(err_msg)
            submit_err = RuntimeError(err_msg)
        except _RETRYABLE_NET_EXC as exc:
            submit_err = exc
        if attempt < submit_attempts:
            delay = 2 * attempt
            print(
                f"[Warn] /prompt attempt {attempt}/{submit_attempts} failed ({submit_err}) -> retrying in {delay}s",
                flush=True,
            )
            time.sleep(delay)
    if not prompt_id:
        raise RuntimeError(f"ComfyUI /prompt failed after {submit_attempts} attempts: {submit_err}")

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
    out_path.parent.mkdir(parents=True, exist_ok=True)
    candidate_urls = [f"{base}/view?{params}"]
    if sidecar_url:
        candidate_urls.append(
            f"{sidecar_url.rstrip('/')}/outputs/{urllib.parse.quote(media_info['filename'])}"
        )

    dl_attempts = 3
    dl_err: Optional[Exception] = None
    for attempt in range(1, dl_attempts + 1):
        for dl_url in candidate_urls:
            part_path = out_path.with_name(f"{out_path.name}.part.{uuid.uuid4().hex[:6]}")
            try:
                with requests.get(
                    dl_url,
                    headers={"Connection": "close"},
                    timeout=(15, 120),
                    stream=True,
                ) as dl:
                    if not dl.ok:
                        err_msg = f"Download failed ({dl.status_code}) from {dl_url}"
                        if _is_retryable_http_status(dl.status_code):
                            dl_err = RuntimeError(err_msg)
                            continue
                        dl_err = RuntimeError(err_msg)
                        continue
                    with open(part_path, "wb") as f:
                        for chunk in dl.iter_content(chunk_size=1024 * 256):
                            if chunk:
                                f.write(chunk)
                    part_path.replace(out_path)
                    return out_path
            except _RETRYABLE_NET_EXC as exc:
                dl_err = exc
            finally:
                if part_path.exists():
                    try:
                        part_path.unlink()
                    except OSError:
                        pass
        if attempt < dl_attempts:
            delay = 2 * attempt
            print(
                f"[Warn] Download attempt {attempt}/{dl_attempts} failed ({dl_err}) -> retrying in {delay}s",
                flush=True,
            )
            time.sleep(delay)

    raise RuntimeError(f"Failed to download ComfyUI output after {dl_attempts} attempts: {dl_err}")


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

    for idx, img_name in enumerate((ref_images or [])[:MAX_TOTAL_REFS], start=1):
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
    unet_name: str = DEFAULT_LOCAL_MODEL,
    cache_device: str = "auto",
    low_vram: bool = False,
    steps: int = 8,
    style_lora_name: str = "",
    style_lora_strength: float = 0.8,
) -> Dict[str, Any]:
    safe_w = max(512, min(2048, (width // 32) * 32))
    safe_h = max(512, min(2048, (height // 32) * 32))
    valid_refs = [r for r in (ref_images or [])[:MAX_TOTAL_REFS] if r]
    ref_count = len(valid_refs)
    has_refs = ref_count > 0
    # L4 24GB (low_vram=False) vs 10GB RTX 3080 (low_vram=True) VRAM-safe reference resolution tiers
    if low_vram:
        if not has_refs:
            edit_resolution = 1024
        elif ref_count == 1:
            edit_resolution = 512
        elif ref_count <= 3:
            edit_resolution = 448
        else:
            edit_resolution = 384
    else:
        if not has_refs:
            edit_resolution = 1024
        elif ref_count == 1:
            edit_resolution = 640
        elif ref_count <= 3:
            edit_resolution = 512
        else:
            edit_resolution = 448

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
                "unet_name": unet_name,
                "weight_dtype": "default",
            },
        },
        "12": {
            "class_type": "QwenImage21Cache",
            "inputs": {"model": ["10", 0], "device": cache_device, "dtype": "default"},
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
                "steps": steps,
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "simple",
                "denoise": 1.0,
            },
        },
        "15": {"class_type": "VAEDecode", "inputs": {"samples": ["14", 0], "vae": ["4", 0]}},
        "16": {"class_type": "SaveImage", "inputs": {"filename_prefix": prefix, "images": ["15", 0]}},
    }

    model_src = ["10", 0]
    if use_turbo_lora:
        graph["11"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": model_src,
                "lora_name": "chatrlabs-omni-turbo-8step-fp32.safetensors",
                "strength_model": 1.0,
            },
        }
        model_src = ["11", 0]

    clean_style_lora = (style_lora_name or "").strip()
    if clean_style_lora:
        graph["11_style"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": model_src,
                "lora_name": clean_style_lora,
                "strength_model": float(style_lora_strength),
            },
        }
        model_src = ["11_style", 0]

    graph["12"]["inputs"]["model"] = model_src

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


_CHAR_REF_STRIP_PATTERNS: List[Tuple[str, str]] = [
    # Remove any hardcoded background/backdrop clauses so our single solid contrasting backdrop never conflicts
    (r",?\s*\b(?:against|on|in\s+front\s+of|with)\s+(?:a\s+|an\s+|the\s+)?[^,.;]{0,65}\b(?:background|backdrop)s?\b", ""),
    # Remove environmental ground/floor surfaces attached to feet/stance (e.g., "bare feet on mossy rocks" -> "bare feet")
    (
        r"\s*\bon\s+(?:a\s+|an\s+|the\s+)?(?:(?:wet|damp|dry|rough|smooth|mossy|sandy|grassy|muddy|rocky|wooden|wood|tiled|marble|stone|concrete|forest|bathroom|bedroom|beach|riverbank|cobblestone)\s+){0,3}"
        r"(?:mossy\s+rocks?|rocks?|stones?|moss|wooden\s+floor|wood\s+floor|tiled\s+floor|concrete\s+floor|marble\s+floor|floor|ground|grass|sand|beach|soil|dirt|mud|pavement|asphalt|carpet|rug|steps|stairs|deck|dock|riverbank)\b",
        "",
    ),
    # Remove atmospheric lighting, god-rays, sunbeams, bokeh, depth-of-field, and environmental effects
    (
        r",?\s*\b(?:volumetric\s+(?:atmospheric\s+)?lighting(?:\s+with\s+[^,.;]+)?|"
        r"(?:golden-hour\s+|warm\s+|dappled\s+|soft\s+|filtered\s+)?(?:sunlight|sunbeams?|god[-\s]?rays?|light\s+rays?|sun\s+rays?)(?:\s+(?:filtering|streaming|shining|coming|through)\s+[^,.;]+)?|"
        r"(?:shallow\s+)?depth\s+of\s+field(?:\s+bokeh(?:\s+backgrounds?)?)?|"
        r"(?:soft\s+|creamy\s+|blurred\s+)?bokeh(?:\s+(?:circles?|lights?|backgrounds?|effects?))?|"
        r"anamorphic\s+lens\s+flares?|lens\s+flares?|rim\s+light(?:ing)?|backlit|backlighting|"
        r"(?:dramatic|moody|cinematic|atmospheric|neon|candle|ambient)\s+(?:studio\s+)?lighting|"
        r"candlelight|neon\s+lights?|forest\s+canopy|through\s+(?:forest\s+)?(?:leaves|trees|canopy)|"
        r"warm\s+earthy\s+color\s+grading|cinematic\s+color\s+grading|vignette|"
        r"misty\s+atmosphere|floating\s+(?:dust|particles|sparks|sparkles)|glowing\s+aura)\b",
        "",
    ),
]


def _sanitize_character_ref_text(text: str) -> str:
    """Strip background scenery, floor props, and lighting/bokeh effects from character reference prompts."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    for pat, repl in _CHAR_REF_STRIP_PATTERNS:
        cleaned = re.sub(pat, repl, cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*,\s*,+", ", ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    cleaned = cleaned.replace(" ,", ",").replace(" .", ".").strip(" ,;")
    return cleaned


def _select_contrasting_ref_backdrop(
    outfit_text: str,
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
) -> str:
    """Pick a single flat, uniform, matte solid backdrop color that cleanly contrasts with the subject & outfit."""
    low = (outfit_text or "").lower()
    has_white_light = bool(
        re.search(
            r"\b(?:white|off-white|ivory|cream|alabaster|beige|khaki|tan|ecru|pastel|sheer|translucent|pale|silver|light\s+grey|light\s+gray|yellow|peach|champagne)\b",
            low,
        )
    )
    has_grey = bool(re.search(r"\b(?:grey|gray|charcoal|heather|melange|slate|ash|silver)\b", low))
    has_blue = bool(re.search(r"\b(?:blue|navy|denim|indigo|chambray|cobalt|cyan|teal|turquoise|sky|azure)\b", low))
    has_green = bool(re.search(r"\b(?:green|olive|camo|camouflage|sage|emerald|mint|forest|moss|teal)\b", low))
    has_dark = bool(re.search(r"\b(?:black|charcoal|dark|navy|indigo|maroon|burgundy|brown|espresso|deep)\b", low))

    if visual_style == "manga" and manga_sub_style == "seinen_bw":
        return "medium neutral grey" if has_white_light else "pure solid white"

    # Priority: clean matte single-color backdrops with strong silhouette separation & zero neon spill
    if not has_blue:
        if has_white_light:
            # White/cream/sheer/beige (+ grey pants etc.) -> medium muted slate-blue separates light fabric, grey, skin, and black hair
            return "medium muted slate-blue"
        if has_dark or has_grey:
            # Dark/charcoal/black/maroon/brown/olive (incl. Master Face charcoal t-shirt) -> pale cool sky-blue separates dark clothes, black hair, and warm skin
            return "pale cool sky-blue"
        return "medium muted slate-blue"

    # Outfit contains blue/denim/navy/indigo: avoid blue backdrop
    if not has_green and has_white_light:
        # Blue + white/light (e.g. blue denim over white tee) -> medium muted sage-green separates blue, white, black hair, and warm skin
        return "medium muted sage-green"
    if not has_white_light:
        # Dark blue/navy (optionally with dark olive/green) and no white -> clean pale neutral off-white contrasts sharply with dark clothes & dark hair
        return "pale neutral off-white"
    # Outfit combines blue + green + white/light -> medium muted mauve-taupe contrasts with all three
    return "medium muted mauve-taupe"


_EXPLICIT_ETHNICITY_RE = re.compile(
    r"\b(?:thai|southeast\s+asian|east\s+asian|south\s+asian|asian|chinese|japanese|korean|"
    r"vietnamese|filipino|indonesian|malay|cambodian|laotian|burmese|indian|caucasian|"
    r"european|western|american|british|french|german|italian|spanish|russian|slavic|"
    r"nordic|scandinavian|african|black\s+(?:man|woman|boy|girl|american)|"
    r"white\s+(?:man|woman|boy|girl|american|european)|latino|latina|hispanic|"
    r"middle\s+eastern|arab|persian|mixed-race|eurasian|half-thai|luk\s+khrueng)\b",
    re.IGNORECASE,
)
_THAI_FOREIGN_ETHNICITY_RE = re.compile(
    r"ฝรั่ง|ลูกครึ่ง|ยุโรป|อเมริกัน|อังกฤษ|ฝรั่งเศส|เยอรมัน|อิตาลี|รัสเซีย|ญี่ปุ่น|เกาหลี|จีน|อินเดีย|อาหรับ|แอฟริกัน|ผิวสี|ต่างชาติ|ชาวต่างชาติ"
)
_EXPLICIT_FOREIGN_EXTRAS_EN_RE = re.compile(
    r"\b(?:foreign(?:er)?s?|western(?:er)?s?|caucasian|european|american|british|french|"
    r"german|italian|spanish|russian|african|"
    r"black\s+(?:man|woman|men|women|people|crowd|bystanders?|extras?)|"
    r"white\s+(?:man|woman|men|women|tourists?|foreigners?)|"
    r"japanese|korean|chinese|indian|arab|middle\s+eastern)\b",
    re.IGNORECASE,
)
_CROWDED_EXTRAS_RE = re.compile(
    r"\b(?:crowd|patrons|bystanders|audience|students|pedestrians|packed\s+room|busy\s+street|onlookers|guests|"
    r"villagers?|neighbors?|neighbours?|locals?|townspeople|passers?by|gossipers?|"
    r"customers?|shoppers?|commuters?|passengers?|vendors?|merchants?|cashiers?|receptionists?|"
    r"security\s+guards?|policemen?|police\s+officers?|baristas?|bartenders?|waitresses?|servers?|"
    r"taxi\s+drivers?|chauffeurs?|teachers?|classmates?|coworkers?|office\s+workers?|diners?|"
    r"clubgoers?|partygoers?|strangers?|"
    r"silhouettes?\s+of\s+(?:people|men|women|villagers|locals)|"
    r"(?:two|three|four|five|several|multiple|unnamed|other)\s+(?:[a-z-]+\s+){0,2}(?:men|women|people|employees|workers|staff|guards|colleagues|officers|waiters|friends|tourists|villagers|neighbors|neighbours|locals|figures|customers|shoppers|commuters|passengers|vendors|diners|strangers)|"
    r"supporting\s+character|a\s+(?:[a-z-]+\s+){0,2}(?:waiter|guard|doctor|nurse|driver|stranger|colleague|employee|worker|tourist|villager|neighbor|neighbour|local|customer|shopper|vendor|cashier|receptionist|barista|bartender|waitress|server|teacher|chauffeur))\b",
    re.IGNORECASE,
)


def _shot_allows_default_ethnicity_for_extras(default_ethnicity: str, shot_blob: str) -> bool:
    """Return True if default_ethnicity should be applied to unnamed background people/extras in this shot."""
    eth = str(default_ethnicity or "").strip()
    if not eth:
        return False
    if eth.lower() == "thai":
        blob = str(shot_blob or "")
        if _THAI_FOREIGN_ETHNICITY_RE.search(blob) or _EXPLICIT_FOREIGN_EXTRAS_EN_RE.search(blob):
            return False
    return True
_NONHUMAN_CHARACTER_RE = re.compile(
    r"\b(?:android|robot|robots|robotic|cyborg|hologram|alien|monster|dragon|mecha|golem|skeleton|zombie|ai\s+entity|simulated\s+face\s+of\s+an\s+ai)\b|"
    r"หุ่นยนต์|แอนดรอยด์|ไซบอร์ก|ปัญญาประดิษฐ์|เอเลี่ยน|สัตว์ประหลาด",
    re.IGNORECASE,
)
_NON_GROUNDED_GENRE_RE = re.compile(
    r"\b(?:sci-fi|science\s+fiction|dystopian|cyberpunk|space\s+opera|high\s+fantasy|isekai|post-apocalyptic)\b|"
    r"ไซไฟ|แฟนตาซี|ต่างโลก|อวกาศ|โลกที่ล่มสลาย",
    re.IGNORECASE,
)
_THAI_SCRIPT_RE = re.compile(r"[\u0E00-\u0E7F]")


def _infer_bible_default_ethnicity(bible: Dict[str, Any]) -> str:
    """Infer default canonical ethnicity for a novel bible (e.g., 'Thai' for Thai-context stories)."""
    if not isinstance(bible, dict):
        return ""
    explicit = str(bible.get("default_ethnicity_en") or "").strip()
    if explicit:
        if explicit.lower() in ("none", "mixed", "n/a", "unspecified", "fantasy", "sci-fi"):
            return ""
        return explicit

    genre_logline = f"{bible.get('genre') or ''} {bible.get('logline_th') or ''}"
    if _NON_GROUNDED_GENRE_RE.search(genre_logline):
        return ""

    if _THAI_SCRIPT_RE.search(f"{bible.get('title') or ''} {bible.get('logline_th') or ''}"):
        return "Thai"

    for c in bible.get("characters") or []:
        if not isinstance(c, dict):
            continue
        if _THAI_SCRIPT_RE.search(f"{c.get('name') or ''} {c.get('description_th') or ''}"):
            return "Thai"
        if "thai" in str(c.get("voice_profile_hint") or "").lower():
            return "Thai"

    return ""


def _ensure_character_ethnicity_anchor(text: str, char: Dict[str, Any], default_ethnicity: str) -> str:
    """Prepend story default ethnicity to a human character prompt when no ethnicity is explicitly specified."""
    raw = str(text or "").strip()
    eth = str(default_ethnicity or "").strip()
    if not raw or not eth:
        return raw
    if _EXPLICIT_ETHNICITY_RE.search(raw):
        return raw

    combined_info = (
        f"{char.get('name') or ''} {char.get('description_th') or ''} "
        f"{char.get('visual_anchor_en') or ''} {char.get('portrait_prompt_en') or ''}"
    )
    if _NONHUMAN_CHARACTER_RE.search(combined_info):
        return raw

    desc_th = str(char.get("description_th") or "")
    if eth.lower() == "thai" and _THAI_FOREIGN_ETHNICITY_RE.search(desc_th):
        return raw

    return f"{eth} ethnicity, natural {eth} facial features; {raw}"


def build_character_head_bust_ref_prompt(
    char: Dict[str, Any],
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
    default_ethnicity: str = "",
    engine: str = "qwen21",
    has_body_ref: bool = False,
) -> Tuple[str, str]:
    """Build a dedicated high-resolution Head & Bare-Shoulders Bust studio reference portrait.

    Shows head, face, neck, collarbone, and bare shoulders down to upper-mid chest (zero clothing/straps)
    so the image model gets maximum facial detail + natural upper-body/shoulder build cues with ZERO outfit bleed.
    When has_body_ref=True, locks facial identity, age, skin tone, and hairstyle strictly to the existing full-body ref.
    """
    ref_style_dir = get_character_ref_style_directive(visual_style, manga_sub_style)
    g_noun, brief, _ = _extract_char_role_and_traits(char)
    raw_base = char.get("visual_anchor_en") or char.get("portrait_prompt_en") or brief or char.get("name", "character")
    base_prompt = (_sanitize_character_ref_text(str(raw_base)) or str(char.get("name") or "character")).rstrip(" .")
    base_prompt = re.sub(
        r"\b(?:facing|looking)\s+(?:directly\s+)?(?:at|into|toward)?\s*(?:the\s+)?(?:camera|viewer|lens)\b",
        "",
        base_prompt,
        flags=re.IGNORECASE,
    ).strip(" ,.")
    base_prompt = _ensure_character_ethnicity_anchor(base_prompt, char, default_ethnicity)

    backdrop_color = "neutral light-grey"
    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
    body_lock = (
        f"Keep the EXACT same person, facial identity, age, eyes, nose, lips, jawline, skin tone, ears, and exact hairstyle from {tag} "
        f"(ignore the clothing from {tag} and crop strictly to a bare-shoulders close-up headshot above the collarbone). "
        if (has_body_ref and engine in ("qwen21", "minimax_h3"))
        else ""
    )
    full_prompt = (
        f"{ref_style_dir}. Square 1:1 studio headshot portrait of ONE {g_noun} ({base_prompt}), "
        f"{body_lock}"
        "framed tightly from top of head down to the collarbone and top of bare shoulders only (close-up headshot — chest and torso cropped out below the collarbone, "
        "bare shoulders with zero shirts, collars, straps, or clothing visible in frame). "
        "Head in clean slight three-quarter angle showing exact facial structure, eyes, nose, lips, ears, jawline, skin texture, and exact hairstyle, "
        "calm neutral expression with eyes gazing calmly slightly off-axis to the side. "
        f"Isolated against a completely flat, uniform, seamless solid matte {backdrop_color} studio backdrop filling the entire background edge-to-edge, "
        "flat even diffuse neutral white studio lighting, sharp high-resolution facial detail, zero text or borders."
    )
    return full_prompt, backdrop_color


def build_character_head_angle_ref_prompt(
    char: Dict[str, Any],
    angle: str = "side",
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
    engine: str = "qwen21",
    has_head_ref: bool = True,
    default_ethnicity: str = "",
) -> Tuple[str, str]:
    """Build a dedicated single-person 1:1 bare-shoulders side-profile or back/rear-3/4 head reference.

    Always generated as a SEPARATE single-person file (`__head_side.png` or `__head_back.png`)
    conditioned on `{cid}__head_bust.png` so multi-angle scenes stay locked without turnaround-sheet cloning.
    """
    ref_style_dir = get_character_ref_style_directive(visual_style, manga_sub_style)
    g_noun, brief, _ = _extract_char_role_and_traits(char)
    raw_base = char.get("visual_anchor_en") or char.get("portrait_prompt_en") or brief or char.get("name", "character")
    base_prompt = (_sanitize_character_ref_text(str(raw_base)) or str(char.get("name") or "character")).rstrip(" .")
    base_prompt = re.sub(
        r"\b(?:facing|looking)\s+(?:directly\s+)?(?:at|into|toward)?\s*(?:the\s+)?(?:camera|viewer|lens)\b",
        "",
        base_prompt,
        flags=re.IGNORECASE,
    ).strip(" ,.")
    base_prompt = _ensure_character_ethnicity_anchor(base_prompt, char, default_ethnicity)

    backdrop_color = "neutral light-grey"
    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
    norm_angle = str(angle or "side").strip().lower()
    if norm_angle == "back":
        ref_lock = (
            f"Keep the EXACT same hair color, hair length, hair texture, hairstyle, skin tone, ear shape, and head proportions from {tag} "
            "seen cleanly from behind. "
            if (has_head_ref and engine in ("qwen21", "minimax_h3"))
            else ""
        )
        angle_clause = (
            "strictly viewed from behind in a clean rear three-quarter / back-of-head studio shot showing the complete back hairstyle, "
            "hair parting, crown, nape of neck, ear edge, and upper bare shoulders ONLY — face completely hidden away from camera, zero visible eyes or mouth. "
        )
    else:
        ref_lock = (
            f"Keep the EXACT same facial identity, nose bridge profile, chin/jawline, lip shape, eye shape, skin tone, ear shape, and exact hairstyle from {tag}. "
            if (has_head_ref and engine in ("qwen21", "minimax_h3"))
            else ""
        )
        angle_clause = (
            "head turned strictly in a clean 90-degree side profile facing sideways across the frame, showing exact nose profile, brow, eyelashes, lips, "
            "jawline contour, ear, neck, and side hairstyle with calm neutral expression gazing straight ahead to the side (NOT looking at camera). "
        )

    full_prompt = (
        f"{ref_style_dir}. Square 1:1 studio headshot reference photograph of ONE single {g_noun} ({base_prompt}), "
        f"{ref_lock}"
        "framed tightly from top of head down to the collarbone and top of bare shoulders only (bare shoulders with zero shirts, collars, straps, or clothing visible in frame). "
        f"{angle_clause}"
        f"Isolated against a completely flat, uniform, seamless solid matte {backdrop_color} studio backdrop filling the entire background edge-to-edge, "
        "flat even diffuse neutral white studio lighting, sharp high-resolution detail, zero text or borders."
    )
    return full_prompt, backdrop_color


def build_character_master_ref_prompt(
    char: Dict[str, Any],
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
    engine: str = "qwen21",
    has_head_ref: bool = False,
    outfit_override_en: Optional[str] = None,
    default_ethnicity: str = "",
) -> Tuple[str, str]:
    """Build a SINGLE-PERSON full-body studio character reference prompt wearing default_outfit_en (or outfit_override_en).

    When has_head_ref=True (Qwen21 / MiniMax), locks the face, hair, skin tone, and build to <image1>
    (the dedicated bare-shoulders head bust ref) so every outfit ref shares the exact same face.
    """
    ref_style_dir = get_character_ref_style_directive(visual_style, manga_sub_style)
    g_noun, brief, _ = _extract_char_role_and_traits(char)
    raw_base = char.get("visual_anchor_en") or char.get("portrait_prompt_en") or brief or char.get("name", "character")
    base_prompt = (_sanitize_character_ref_text(_strip_outfit_anatomy_hype(str(raw_base))) or str(char.get("name") or "character")).rstrip(" .")
    base_prompt = re.sub(
        r"\b(?:facing|looking)\s+(?:directly\s+)?(?:at|into|toward)?\s*(?:the\s+)?(?:camera|viewer|lens)\b",
        "",
        base_prompt,
        flags=re.IGNORECASE,
    ).strip(" ,.")
    base_prompt = _ensure_character_ethnicity_anchor(base_prompt, char, default_ethnicity)

    raw_outfit = str(outfit_override_en if outfit_override_en is not None else (char.get("default_outfit_en") or "")).strip()
    # Strip hidden/invisible undergarment notes (e.g., "; no bra or underwear beneath...") from studio outfit ref
    raw_outfit = re.sub(r"[;,]?\s*\bno\s+(?:bra|underwear|panties)(?:\s+or\s+(?:bra|underwear|panties))?[^.;]*", "", raw_outfit, flags=re.IGNORECASE)
    clean_outfit = _sanitize_character_ref_text(_strip_outfit_anatomy_hype(raw_outfit)).strip(" ,.;")
    if not clean_outfit:
        clean_outfit = "plain casual everyday attire"

    backdrop_color = _select_contrasting_ref_backdrop(clean_outfit, visual_style, manga_sub_style)
    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
    head_lock = (
        f"Use {tag} strictly for facial identity, hairstyle, and skin tone ONLY (ignore bare shoulders from {tag}; render the character fully clothed with chest and torso completely covered by the outfit). "
        if (has_head_ref and engine in ("qwen21", "minimax_h3"))
        else ""
    )

    full_prompt = (
        f"{ref_style_dir}. Single-person full-body studio character reference photograph of ONE {g_noun} ({base_prompt}), "
        f"{head_lock}"
        "standing naturally in a relaxed slight three-quarter standing pose head-to-toe with arms relaxed at sides, "
        "clearly showing exact facial features, hairstyle, natural body proportions, and full outfit details, calm natural expression with eyes gazing calmly slightly off-axis to the side. "
        f"Wearing: {clean_outfit}. "
        f"Isolated against a completely flat, uniform, seamless solid matte {backdrop_color} studio paper backdrop "
        f"and matching flat matte {backdrop_color} studio floor filling the entire background edge-to-edge as one single solid flat color, "
        "flat even diffuse neutral white studio lighting, zero text or borders."
    )
    return full_prompt, backdrop_color


def crop_head_ref_from_portrait(portrait_path: Path, out_path: Path) -> Path:
    """Create a tight single-person head-and-neck crop from a full-body character portrait.

    Used automatically for face_ecu shots and for scenes where the character changes outfits or is undressed,
    so default_outfit_en never bleeds into outfit-change or undressed shots.
    """
    from PIL import Image  # type: ignore

    with Image.open(portrait_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        crop_h = max(64, int(round(h * 0.40)))
        crop_w = max(64, min(w, int(round(crop_h * 0.90))))
        left = max(0, (w - crop_w) // 2)
        box = (left, 0, min(w, left + crop_w), min(h, crop_h))
        cropped = rgb.crop(box)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        cropped.save(out_path, format="PNG")
    return out_path


def build_character_body_turnaround_prompt(
    char: Dict[str, Any],
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
    engine: str = "qwen21",
    has_head_ref: bool = True,
) -> Tuple[str, str]:
    """Build a 3-angle Full-Body Proportions Turnaround Sheet prompt (Front + Side Profile + Back/Rear 3/4).

    Locks exact height proportions, bust/chest depth, waist-to-hip curve, shoulder width, and back hairstyle
    using gender-appropriate form-fitting neutral studio basewear so scene renders never guess body shape.
    """
    ref_style_dir = get_character_ref_style_directive(visual_style, manga_sub_style)
    g_noun, brief, _ = _extract_char_role_and_traits(char)
    clean_brief = _sanitize_character_ref_text(brief) or f"{g_noun} character"
    if g_noun in ("woman", "girl"):
        basewear = "minimalist snug form-fitting matte heather-grey athletic crop tank top and fitted high-waisted grey biker shorts, barefoot"
    else:
        basewear = "minimalist snug form-fitting matte heather-grey athletic sleeveless compression tank top and fitted grey athletic shorts, barefoot"
    backdrop_color = _select_contrasting_ref_backdrop("charcoal-grey heather-grey athletic basewear", visual_style, manga_sub_style)
    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"

    ref_lock = (
        f"Keep the EXACT same face, front/side facial profile, skin tone, hairstyle, and identity from {tag} across all 3 full-body views. "
        if (has_head_ref and engine in ("qwen21", "minimax_h3"))
        else ""
    )

    full_prompt = (
        f"{ref_style_dir}. Clean horizontal 3-view full-body character anatomy and proportions turnaround sheet of the EXACT same {g_noun} ({clean_brief}), "
        "arranged cleanly side-by-side head-to-toe at identical height scale with arms relaxed slightly away from sides and ZERO text labels or grid lines: "
        "(1) Left: full-body straight front standing view head to bare feet; "
        "(2) Center: full-body true 90-degree side profile standing view showing exact natural bust/chest projection, torso thickness, waist curve, hip and glute contour, and posture; "
        "(3) Right: full-body back / rear three-quarter standing view showing hair from behind, shoulder width, back, and leg proportions. "
        f"{ref_lock}"
        f"Wearing {basewear} so exact body silhouette and proportions remain 100% consistent across all 3 views. "
        f"Isolated against a completely flat, uniform, seamless solid matte {backdrop_color} studio backdrop and matching flat matte {backdrop_color} floor "
        "filling the entire background edge-to-edge as one single solid flat color, flat even diffuse neutral white studio lighting."
    )
    return full_prompt, backdrop_color


def extract_single_view_from_sheet(
    sheet_path: Path,
    out_path: Path,
    panel_index: int = 1,
) -> Path:
    """Crop a single-person panel (0=Left, 1=Center, 2=Right) from a 3-view horizontal turnaround sheet.

    Finds the cleanest backdrop-colored vertical seams near 1/3 and 2/3 width so hair/shoulders are never clipped.
    Sending a single-person crop to Qwen-Image-2.1 prevents multi-instance character cloning in generated panels.
    """
    from PIL import Image  # type: ignore

    with Image.open(sheet_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        px = rgb.load()
        bg_r, bg_g, bg_b = px[min(4, w - 1), min(4, h - 1)]

        def _find_seam(lo_frac: float, hi_frac: float, default_frac: float) -> int:
            lo = max(1, int(w * lo_frac))
            hi = min(w - 2, int(w * hi_frac))
            default_x = max(lo, min(hi, int(w * default_frac)))
            if hi <= lo:
                return default_x
            y_step = max(1, h // 96)
            best_x = default_x
            best_score = float("inf")
            all_equal = True
            first_score: Optional[float] = None
            for x in range(lo, hi + 1):
                total_diff = 0.0
                count = 0
                for y in range(0, h, y_step):
                    r, g, b = px[x, y]
                    total_diff += abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)
                    count += 1
                score = total_diff / max(1, count)
                if first_score is None:
                    first_score = score
                elif abs(score - first_score) > 0.5:
                    all_equal = False
                # Slight tie-break preference toward default_x when backdrop is completely flat
                weighted = score + abs(x - default_x) * 0.01
                if weighted < best_score:
                    best_score = weighted
                    best_x = x
            return default_x if all_equal else best_x

        x1 = _find_seam(0.25, 0.42, 1.0 / 3.0)
        x2 = _find_seam(0.58, 0.75, 2.0 / 3.0)
        if x2 <= x1 + 32:
            x1, x2 = w // 3, (2 * w) // 3

        idx = max(0, min(2, int(panel_index)))
        if idx == 0:
            box = (0, 0, x1, h)
        elif idx == 1:
            box = (x1, 0, x2, h)
        else:
            box = (x2, 0, w, h)

        cropped = rgb.crop(box)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        cropped.save(out_path, format="PNG")
    return out_path


def stitch_character_turnaround_sheet(head_path: Path, body_path: Path, out_path: Path, target_width: int = 1408) -> Path:
    """Stack the 3-angle Head Sheet (top) and 3-angle Full-Body Sheet (bottom) into one master turnaround sheet."""
    from PIL import Image  # type: ignore

    with Image.open(head_path) as h_im, Image.open(body_path) as b_im:
        head_rgb = h_im.convert("RGB")
        body_rgb = b_im.convert("RGB")

        h_w, h_h = head_rgb.size
        b_w, b_h = body_rgb.size
        new_h_h = max(64, int(round(h_h * (target_width / max(1, h_w)))))
        new_b_h = max(64, int(round(b_h * (target_width / max(1, b_w)))))

        head_resized = head_rgb.resize((target_width, new_h_h), Image.Resampling.LANCZOS)
        body_resized = body_rgb.resize((target_width, new_b_h), Image.Resampling.LANCZOS)

        # Sample top-left corner backdrop pixel for a clean subtle 4px divider seam
        bg_sample = head_resized.getpixel((4, 4))
        seam_px = 4
        canvas = Image.new("RGB", (target_width, new_h_h + seam_px + new_b_h), bg_sample)
        canvas.paste(head_resized, (0, 0))
        canvas.paste(body_resized, (0, new_h_h + seam_px))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        canvas.save(out_path, format="PNG")
    return out_path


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
    req_engine = getattr(args, "image_engine", None) or proj.get("image_engine", "auto")
    force = bool(getattr(args, "force", False))
    target_char_id = getattr(args, "char_id", None)
    target_loc_id = getattr(args, "location_id", None)
    include_locations = bool(getattr(args, "include_locations", False)) or bool(target_loc_id)
    include_angle_heads = bool(getattr(args, "include_angle_heads", False))
    keep_head_ref = bool(getattr(args, "keep_head_ref", False))
    overwrite_uploaded = bool(getattr(args, "overwrite_uploaded", False))
    outfits_only = bool(getattr(args, "outfits_only", False))
    uploaded_outfits_set = {
        sanitize_slug(str(x), fallback_prefix="outfit")
        for x in (bible.get("uploaded_outfits") or [])
        if str(x).strip()
    }

    engine, caps = resolve_image_engine(req_engine, visual_style, comfy_url, flux_url)
    print(f"[Phase 2A: GenRefs] Engine={engine}, Style={visual_style}")

    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)
    default_ethnicity = _infer_bible_default_ethnicity(bible)
    unet_name = select_minimax_unet(caps["unets"])
    clip_name = select_qwen_clip(caps["clips"])
    has_turbo = "chatrlabs-omni-turbo-8step-fp32.safetensors" in caps["loras"] or not caps["loras"]

    flux_session: Optional[requests.Session] = None
    local_model = ""
    use_local_qwen_comfy = False
    use_local_tela_minimax = False
    local_clip_name = ""
    local_use_turbo = False
    local_steps = 8
    if engine == "local_flux":
        req_local_model = getattr(args, "local_model", None) or proj.get("local_model")
        (
            flux_session,
            local_model,
            use_local_qwen_comfy,
            local_clip_name,
            local_use_turbo,
            local_steps,
            use_local_tela_minimax,
        ) = _resolve_local_pc_backend(flux_url, flux_password, req_local_model)
        if use_local_qwen_comfy:
            print(
                f"[LocalPC:Qwen21] Using {local_model} + {local_clip_name} "
                f"(turbo_lora={local_use_turbo}, steps={local_steps}, cache=cpu) via {DEFAULT_LOCAL_COMFY_URL}"
            )
        elif use_local_tela_minimax:
            print(
                f"[LocalPC:TelaMiniMax] Using {local_model} "
                f"(Tela 2K, steps={local_steps}, cfg=1.0, sampler=euler, multi_ref=ON) via {flux_url}/api/generate"
            )
        else:
            print(f"[LocalPC:Hub] Using model={local_model} via {flux_url}/api/generate")

    use_local_hub_native_ref = (
        engine == "local_flux"
        and not use_local_qwen_comfy
        and not use_local_tela_minimax
        and is_local_native_ref_model_name(local_model)
    )

    active_comfy_url = DEFAULT_LOCAL_COMFY_URL if use_local_qwen_comfy else comfy_url
    active_sidecar_url = None if use_local_qwen_comfy else sidecar_url

    # Two-Stage Single-Person Character References:
    # 1. {cid}__head_bust.png: High-res bare-shoulders head-to-upper-chest bust portrait (zero clothing bleed, max face detail!)
    # 2. {cid}.png: Full-body studio portrait wearing default_outfit_en locked to {cid}__head_bust.png as <image1>
    # 3. bible/outfits/{outfit_id}.png: Scene-specific outfit refs (if storyboard.json has scene_outfits), locked to {cid}__head_bust.png
    prompt_engine = (
        "qwen21"
        if use_local_qwen_comfy
        else (
            "minimax_h3"
            if use_local_tela_minimax
            else (
                "qwen21"
                if (use_local_hub_native_ref and is_qwen21_model_name(local_model))
                else engine
            )
        )
    )
    uploaded_head_cache: Dict[str, str] = {}

    def _render_single_ref_image(
        ref_prompt_txt: str,
        neg_txt: str,
        out_img_path: Path,
        rw: int,
        rh: int,
        prefix_name: str,
        label_txt: str,
        ref_images_list: Optional[List[str]] = None,
        ref_image_paths: Optional[List[Path]] = None,
    ) -> None:
        seed_val = int(time.time() * 1000) % 2147483647
        if engine == "local_flux" and not use_local_qwen_comfy:
            generate_image_with_local_flux(
                flux_url=flux_url,
                full_prompt=ref_prompt_txt,
                negative_prompt=neg_txt,
                width=rw,
                height=rh,
                out_path=out_img_path,
                flux_password=flux_password,
                session=flux_session,
                steps=local_steps if use_local_tela_minimax else None,
                cfg=1.0 if use_local_tela_minimax else None,
                model_name=local_model,
                sampler_name="euler" if use_local_tela_minimax else None,
                ref_image_paths=ref_image_paths if (use_local_tela_minimax or use_local_hub_native_ref) else None,
                label=label_txt,
            )
        elif engine == "qwen21" or use_local_qwen_comfy:
            wf = build_qwen21_image_workflow(
                prompt=ref_prompt_txt,
                negative_prompt=neg_txt,
                width=rw,
                height=rh,
                clip_name=local_clip_name if use_local_qwen_comfy else clip_name,
                seed=seed_val,
                prefix=prefix_name,
                use_turbo_lora=local_use_turbo if use_local_qwen_comfy else has_turbo,
                unet_name=local_model if use_local_qwen_comfy else DEFAULT_LOCAL_MODEL,
                cache_device="cpu" if use_local_qwen_comfy else "auto",
                low_vram=use_local_qwen_comfy,
                steps=local_steps if use_local_qwen_comfy else 8,
                ref_images=ref_images_list or None,
            )
            comfy_submit_and_download(
                active_comfy_url,
                active_sidecar_url,
                wf,
                out_img_path,
                timeout_sec=480 if use_local_qwen_comfy else 360,
            )
        else:
            wf = build_minimax_image_workflow(
                prompt=ref_prompt_txt,
                width=rw,
                height=rh,
                unet_name=unet_name,
                seed=seed_val,
                prefix=prefix_name,
                use_nsfw_lora=False,
                ref_images=ref_images_list or None,
            )
            comfy_submit_and_download(comfy_url, sidecar_url, wf, out_img_path, timeout_sec=360)

    if not target_loc_id:
        if not outfits_only:
            for char in bible.get("characters") or []:
                cid = char["id"]
                if target_char_id and cid != target_char_id:
                    continue
                if not target_char_id and char.get("skip_ref"):
                    print(f"  [Skip] {cid} ({char.get('name')}) marked as text-only extra (skip_ref=true)")
                    continue
                refs_dir = project_dir / "bible" / "refs"
                refs_dir.mkdir(parents=True, exist_ok=True)
                head_bust_path = refs_dir / f"{cid}__head_bust.png"
                master_path = refs_dir / f"{cid}.png"
                single_head_path = refs_dir / f"{cid}__single_head.png"
                char["head_ref_image_rel"] = f"bible/refs/{cid}__head_bust.png"
                char["ref_image_rel"] = f"bible/refs/{cid}.png"

                neg_ref = (
                    "multiple people, duplicate person, twin, collage, split screen, character sheet, turnaround sheet, "
                    "blurry, deformed face, deformed anatomy, extra limbs, extra fingers, text, labels, watermark, borders, "
                    "bokeh, sunbeams, god rays, lens flare, background objects, gradient background, vignette, dramatic shadows"
                )
                neg_head_ref = (
                    neg_ref
                    + ", shirt, collar, straps, bra strap, jacket, sweater, dress, necklace, scarf, clothing on shoulders"
                )

                # Step 1: Dedicated High-Res 1:1 Square Bare-Shoulders Headshot Ref
                uploaded_slots = {str(s).strip().lower() for s in (char.get("uploaded_slots") or [])}
                head_exists = head_bust_path.is_file() and head_bust_path.stat().st_size > 5000
                head_is_uploaded = head_exists and ("head_bust" in uploaded_slots) and not overwrite_uploaded
                master_exists = master_path.is_file() and master_path.stat().st_size > 5000
                master_is_uploaded = master_exists and ("full_body" in uploaded_slots) and not overwrite_uploaded
                if head_is_uploaded:
                    print(f"  [Skip:Uploaded] Preserving user-uploaded head_bust ref: {head_bust_path.name}")
                elif (force and not (keep_head_ref and head_exists)) or not head_exists:
                    # If an existing full_body photo is being preserved (user-uploaded or non-forced fill),
                    # lock the generated head_bust to that exact person instead of inventing a stranger.
                    lock_to_existing_body = master_exists and (master_is_uploaded or not force)
                    body_ref_list_h: List[str] = []
                    body_ref_paths_h: List[Path] = []
                    if lock_to_existing_body:
                        if use_local_tela_minimax or use_local_hub_native_ref:
                            body_ref_paths_h = [master_path]
                        elif prompt_engine in ("qwen21", "minimax_h3") and active_comfy_url:
                            body_ref_list_h = [upload_image_to_comfy(active_comfy_url, master_path)]
                    has_body_lock = bool(body_ref_list_h or body_ref_paths_h)
                    head_prompt, head_bg = build_character_head_bust_ref_prompt(
                        char,
                        visual_style,
                        manga_sub,
                        default_ethnicity=default_ethnicity,
                        engine=prompt_engine,
                        has_body_ref=has_body_lock,
                    )
                    print(
                        f"  [CharRef:HeadBust] Generating 1:1 bare-shoulders headshot ref {cid} ({char.get('name')}) "
                        f"[backdrop: {head_bg}, body_lock={has_body_lock}]..."
                    )
                    head_w, head_h = (
                        TELA_MINIMAX_HEAD_REF_SIZE
                        if use_local_tela_minimax
                        else ((768, 768) if use_local_qwen_comfy else (896, 896))
                    )
                    _render_single_ref_image(
                        ref_prompt_txt=head_prompt,
                        neg_txt=neg_head_ref,
                        out_img_path=head_bust_path,
                        rw=head_w,
                        rh=head_h,
                        prefix_name=f"Novel_RefHead_{cid}",
                        label_txt=f"char {cid} headshot 1:1",
                        ref_images_list=body_ref_list_h,
                        ref_image_paths=body_ref_paths_h or None,
                    )
                else:
                    print(f"  [Skip] Head/bust ref exists: {head_bust_path.name}")

                # Step 1B (Optional): Separate Single-Person Angle Head Ref (side 90° only; back-of-head ref disabled to prevent bare-shoulder bleed)
                if include_angle_heads and (head_bust_path.is_file() and head_bust_path.stat().st_size > 5000):
                    angle_w, angle_h = (
                        TELA_MINIMAX_HEAD_REF_SIZE
                        if use_local_tela_minimax
                        else ((768, 768) if use_local_qwen_comfy else (896, 896))
                    )
                    for ang_key, rel_field in (("side", "head_side_ref_rel"),):
                        ang_path = refs_dir / f"{cid}__head_{ang_key}.png"
                        char[rel_field] = f"bible/refs/{cid}__head_{ang_key}.png"
                        ang_slot_key = f"head_{ang_key}"
                        ang_exists = ang_path.is_file() and ang_path.stat().st_size > 5000
                        if ang_exists and ang_slot_key in uploaded_slots and not overwrite_uploaded:
                            print(f"  [Skip:Uploaded] Preserving user-uploaded {ang_slot_key} ref: {ang_path.name}")
                            continue
                        if not force and ang_exists:
                            print(f"  [Skip] Head {ang_key} ref exists: {ang_path.name}")
                            continue
                        head_ref_list_a: List[str] = []
                        head_ref_paths_a: List[Path] = []
                        if use_local_tela_minimax or use_local_hub_native_ref:
                            head_ref_paths_a = [head_bust_path]
                        elif prompt_engine in ("qwen21", "minimax_h3") and active_comfy_url:
                            if cid not in uploaded_head_cache:
                                uploaded_head_cache[cid] = upload_image_to_comfy(active_comfy_url, head_bust_path)
                            head_ref_list_a = [uploaded_head_cache[cid]]
                        ang_prompt, ang_bg = build_character_head_angle_ref_prompt(
                            char,
                            angle=ang_key,
                            visual_style=visual_style,
                            manga_sub_style=manga_sub,
                            engine=prompt_engine,
                            has_head_ref=bool(head_ref_list_a or head_ref_paths_a),
                            default_ethnicity=default_ethnicity,
                        )
                        ang_neg = neg_head_ref + (
                            ", visible face, visible eyes, visible mouth, looking at camera"
                            if ang_key == "back"
                            else ", front view, looking at camera"
                        )
                        print(
                            f"  [CharRef:Head-{ang_key.title()}] Generating single-person {ang_key} head ref "
                            f"{cid} ({char.get('name')}) [backdrop: {ang_bg}]..."
                        )
                        _render_single_ref_image(
                            ref_prompt_txt=ang_prompt,
                            neg_txt=ang_neg,
                            out_img_path=ang_path,
                            rw=angle_w,
                            rh=angle_h,
                            prefix_name=f"Novel_RefHead_{ang_key}_{cid}",
                            label_txt=f"char {cid} head {ang_key}",
                            ref_images_list=head_ref_list_a,
                            ref_image_paths=head_ref_paths_a or None,
                        )

                # Step 2: Full-Body Default Outfit Ref (locked to head_bust_path via <image1>/<Picture 1> or Native Ref)
                master_exists = master_path.is_file() and master_path.stat().st_size > 5000
                if master_exists and "full_body" in uploaded_slots and not overwrite_uploaded:
                    print(f"  [Skip:Uploaded] Preserving user-uploaded full_body ref: {master_path.name}")
                elif force or not master_exists:
                    head_ref_list: List[str] = []
                    head_ref_paths: List[Path] = []
                    if head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
                        if use_local_tela_minimax or use_local_hub_native_ref:
                            head_ref_paths = [head_bust_path]
                        elif prompt_engine in ("qwen21", "minimax_h3") and active_comfy_url:
                            if cid not in uploaded_head_cache:
                                uploaded_head_cache[cid] = upload_image_to_comfy(active_comfy_url, head_bust_path)
                            head_ref_list = [uploaded_head_cache[cid]]

                    has_head_lock = bool(head_ref_list or head_ref_paths)
                    ref_prompt, ref_bg = build_character_master_ref_prompt(
                        char,
                        visual_style,
                        manga_sub,
                        engine=prompt_engine,
                        has_head_ref=has_head_lock,
                        default_ethnicity=default_ethnicity,
                    )
                    print(
                        f"  [CharRef:FullBody] Generating single-person outfit ref {cid} ({char.get('name')}) "
                        f"[backdrop: {ref_bg}, head_lock={has_head_lock}]..."
                    )
                    port_w, port_h = (
                        TELA_MINIMAX_PORTRAIT_REF_SIZE
                        if use_local_tela_minimax
                        else ((768, 1152) if use_local_qwen_comfy else (896, 1344))
                    )
                    _outfit_low_fb = str(char.get("default_outfit_en") or "").lower()
                    neg_full_body = neg_ref + ", floating objects, floating props, detached props"
                    if not re.search(r"\b(?:strapless|tube\s+top|off[\s-]?shoulder|bikini|lingerie|swimsuit|bare\s+shoulders?)\b", _outfit_low_fb):
                        neg_full_body += ", strapless, tube top, bare shoulders"
                    _render_single_ref_image(
                        ref_prompt_txt=ref_prompt,
                        neg_txt=neg_full_body,
                        out_img_path=master_path,
                        rw=port_w,
                        rh=port_h,
                        prefix_name=f"Novel_RefChar_{cid}",
                        label_txt=f"char {cid} portrait",
                        ref_images_list=head_ref_list,
                        ref_image_paths=head_ref_paths or None,
                    )
                else:
                    print(f"  [Skip] Character ref exists: {master_path.name}")

                # Remove any stale legacy 3-view / 6-view sub-sheets so panel rendering uses the new refs
                for stale_suffix in ("__head.png", "__body.png", "__single_body.png", "__single_back.png"):
                    stale_file = refs_dir / f"{cid}{stale_suffix}"
                    if stale_file.is_file():
                        try:
                            stale_file.unlink()
                        except Exception:
                            pass

                # Keep __single_head.png synced with head_bust_path (or fallback crop) for backwards compatibility
                if head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
                    shutil.copy2(head_bust_path, single_head_path)
                    print(f"  [CharRef:Done] Saved {head_bust_path.name} + {master_path.name}")
                elif master_path.is_file() and master_path.stat().st_size > 5000:
                    crop_head_ref_from_portrait(master_path, single_head_path)
                    print(f"  [CharRef:Done] Saved {master_path.name} + head crop {single_head_path.name}")
                write_json(bible_path, bible)

        # Step 3: Scene & Bible Outfit Refs (merges storyboard.scene_outfits + bible.characters[].wardrobes)
        sb_path = project_dir / "storyboard" / "storyboard.json"
        sb_data = read_json(sb_path) if sb_path.is_file() else None
        scene_outfits: List[Dict[str, Any]] = list((sb_data or {}).get("scene_outfits") or [])
        seen_outfit_ids = {
            sanitize_slug(str(o.get("outfit_id") or ""), fallback_prefix="outfit")
            for o in scene_outfits
            if isinstance(o, dict) and o.get("outfit_id")
        }
        # Merge any wardrobe variants declared directly inside Character Bible
        combined_outfits: List[Dict[str, Any]] = list(scene_outfits)
        for c_b in bible.get("characters") or []:
            c_bid = str(c_b.get("id") or "").strip()
            if not c_bid:
                continue
            for w_var in (c_b.get("wardrobes") or c_b.get("wardrobe_variants") or []):
                if not isinstance(w_var, dict):
                    continue
                raw_wid = str(w_var.get("id") or w_var.get("outfit_id") or "").strip()
                w_en = str(w_var.get("outfit_en") or w_var.get("outfit_prompt_en") or "").strip()
                if not raw_wid or not w_en or raw_wid.lower() == "default":
                    continue
                wid_norm = sanitize_slug(raw_wid, fallback_prefix=f"{c_bid}_outfit")
                if wid_norm in seen_outfit_ids:
                    continue
                seen_outfit_ids.add(wid_norm)
                combined_outfits.append(
                    {
                        "outfit_id": wid_norm,
                        "char_id": c_bid,
                        "label_th": str(w_var.get("label_th") or raw_wid).strip(),
                        "outfit_prompt_en": w_en,
                        "used_in_shots": [],
                        "ref_image_rel": f"bible/outfits/{wid_norm}.png",
                    }
                )
        if combined_outfits:
            char_map_refs = {c["id"]: c for c in (bible.get("characters") or []) if c.get("id")}
            # Skip generating redundant images for outfits matching default_outfit_en (full_body ref),
            # duplicates of an earlier scene outfit, or partial/disheveled state variants (unless user-uploaded).
            _ref_outfit_map: Dict[str, Dict[str, Any]] = {}
            for _oe in combined_outfits:
                if isinstance(_oe, dict) and _oe.get("outfit_id"):
                    _ref_oid = sanitize_slug(str(_oe["outfit_id"]), fallback_prefix="outfit")
                    _ref_outfit_map[_ref_oid] = _oe
            _deduped_ref_map, _skipped_ref_remap = deduplicate_scene_outfits(
                _ref_outfit_map,
                char_map_refs,
                shots=(sb_data or {}).get("shots") if isinstance(sb_data, dict) else None,
                uploaded_outfits=uploaded_outfits_set,
            )
            if _skipped_ref_remap:
                for _old_oid, (_new_oid, _fp) in _skipped_ref_remap.items():
                    _state_note = ":partial" if _fp else ""
                    print(f"  [Skip:DupOutfit] {_old_oid} -> {_new_oid}{_state_note} (uses main full-body/canonical ref)")
                combined_outfits = list(_deduped_ref_map.values())
                if sb_data is not None:
                    sb_data["scene_outfits"] = [
                        v for k, v in _deduped_ref_map.items()
                        if any(
                            sanitize_slug(str(orig.get("outfit_id") or ""), fallback_prefix="outfit") == k
                            for orig in scene_outfits
                            if isinstance(orig, dict)
                        )
                    ]
                    write_json(sb_path, sb_data)
            outfits_dir = project_dir / "bible" / "outfits"
            outfits_dir.mkdir(parents=True, exist_ok=True)
            neg_outfit_ref = (
                "multiple people, duplicate person, twin, collage, split screen, character sheet, turnaround sheet, "
                "blurry, deformed face, deformed anatomy, extra limbs, extra fingers, text, labels, watermark, borders, "
                "bokeh, sunbeams, god rays, lens flare, background objects, gradient background, vignette, dramatic shadows"
            )
            outfits_updated = False
            for o_entry in combined_outfits:
                if not isinstance(o_entry, dict):
                    continue
                oid = sanitize_slug(str(o_entry.get("outfit_id") or ""), fallback_prefix="outfit")
                cid = str(o_entry.get("char_id") or "").strip()
                outfit_en = str(o_entry.get("outfit_prompt_en") or "").strip()
                if not oid or not cid or not outfit_en or cid not in char_map_refs:
                    continue
                if target_char_id and cid != target_char_id:
                    continue
                c_obj = char_map_refs[cid]
                if not target_char_id and c_obj.get("skip_ref"):
                    continue
                outfit_path = outfits_dir / f"{oid}.png"
                o_entry["ref_image_rel"] = f"bible/outfits/{oid}.png"
                outfit_exists = outfit_path.is_file() and outfit_path.stat().st_size > 5000
                outfit_is_uploaded = (
                    outfit_exists
                    and (bool(o_entry.get("uploaded_custom")) or oid in uploaded_outfits_set)
                    and not overwrite_uploaded
                )
                if outfit_is_uploaded:
                    print(f"  [Skip:Uploaded] Preserving user-uploaded outfit ref: {outfit_path.name}")
                    continue
                if not force and outfit_exists:
                    print(f"  [Skip] Scene outfit ref exists: {outfit_path.name}")
                    continue
                head_bust_path = project_dir / "bible" / "refs" / f"{cid}__head_bust.png"
                head_ref_list = []
                head_ref_paths: List[Path] = []
                if head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
                    if use_local_tela_minimax or use_local_hub_native_ref:
                        head_ref_paths = [head_bust_path]
                    elif prompt_engine in ("qwen21", "minimax_h3") and active_comfy_url:
                        if cid not in uploaded_head_cache:
                            uploaded_head_cache[cid] = upload_image_to_comfy(active_comfy_url, head_bust_path)
                        head_ref_list = [uploaded_head_cache[cid]]
                has_head_lock = bool(head_ref_list or head_ref_paths)
                o_prompt, o_bg = build_character_master_ref_prompt(
                    c_obj,
                    visual_style,
                    manga_sub,
                    engine=prompt_engine,
                    has_head_ref=has_head_lock,
                    outfit_override_en=outfit_en,
                    default_ethnicity=default_ethnicity,
                )
                used_shots = o_entry.get("used_in_shots") or []
                print(
                    f"  [OutfitRef] Generating {oid} ({c_obj.get('name')}: {o_entry.get('label_th', '')}) "
                    f"for shots {used_shots} [backdrop: {o_bg}, head_lock={has_head_lock}]..."
                )
                outfit_w, outfit_h = (
                    TELA_MINIMAX_PORTRAIT_REF_SIZE
                    if use_local_tela_minimax
                    else ((768, 1152) if use_local_qwen_comfy else (896, 1344))
                )
                _render_single_ref_image(
                    ref_prompt_txt=o_prompt,
                    neg_txt=neg_outfit_ref,
                    out_img_path=outfit_path,
                    rw=outfit_w,
                    rh=outfit_h,
                    prefix_name=f"Novel_Outfit_{oid}",
                    label_txt=f"outfit {oid}",
                    ref_images_list=head_ref_list,
                    ref_image_paths=head_ref_paths or None,
                )
                outfits_updated = True
            if outfits_updated and sb_data is not None:
                write_json(sb_path, sb_data)

    # Optional Location References
    if include_locations:
        aspect = proj.get("aspect_ratio", "16:9")
        if use_local_tela_minimax:
            lw, lh = TELA_MINIMAX_ASPECT_PRESETS.get(aspect, (2560, 1440))
        else:
            lw, lh = (FLUX_ASPECT_PRESETS if engine == "local_flux" else PANEL_ASPECT_PRESETS).get(aspect, (1536, 864))
        for loc in bible.get("locations") or []:
            lid = loc["id"]
            if target_loc_id and lid != target_loc_id:
                continue
            out_path = project_dir / "bible" / "locations" / f"{lid}.png"
            loc["ref_image_rel"] = f"bible/locations/{lid}.png"
            loc_exists = out_path.is_file() and out_path.stat().st_size > 5000
            if loc_exists and bool(loc.get("uploaded_custom")) and not overwrite_uploaded:
                print(f"  [Skip:Uploaded] Preserving user-uploaded location ref: {out_path.name}")
                continue
            if not force and loc_exists:
                print(f"  [Skip] Location ref exists: {out_path.name}")
                continue

            full_prompt = (
                f"{style_dir}. {loc.get('visual_prompt_en', '')}. "
                f"Lighting: {loc.get('lighting_lock_en', '')}. Empty establishing environment shot, no people."
            )
            neg = "people, characters, crowd, text, watermark, blurry"
            seed = int(time.time() * 1000) % 2147483647

            print(f"  [LocRef] Generating {lid} ({loc.get('name')})...")
            if engine == "local_flux" and not use_local_qwen_comfy:
                generate_image_with_local_flux(
                    flux_url=flux_url,
                    full_prompt=full_prompt,
                    negative_prompt=neg,
                    width=lw,
                    height=lh,
                    out_path=out_path,
                    flux_password=flux_password,
                    session=flux_session,
                    steps=local_steps if use_local_tela_minimax else None,
                    cfg=1.0 if use_local_tela_minimax else None,
                    model_name=local_model,
                    sampler_name="euler" if use_local_tela_minimax else None,
                    label=f"loc {lid}",
                )
            elif engine == "qwen21" or use_local_qwen_comfy:
                wf = build_qwen21_image_workflow(
                    prompt=full_prompt,
                    negative_prompt=neg,
                    width=lw,
                    height=lh,
                    clip_name=local_clip_name if use_local_qwen_comfy else clip_name,
                    seed=seed,
                    prefix=f"Novel_Loc_{lid}",
                    use_turbo_lora=local_use_turbo if use_local_qwen_comfy else has_turbo,
                    unet_name=local_model if use_local_qwen_comfy else DEFAULT_LOCAL_MODEL,
                    cache_device="cpu" if use_local_qwen_comfy else "auto",
                    low_vram=use_local_qwen_comfy,
                    steps=local_steps if use_local_qwen_comfy else 8,
                )
                comfy_submit_and_download(
                    active_comfy_url,
                    active_sidecar_url,
                    wf,
                    out_path,
                    timeout_sec=480 if use_local_qwen_comfy else 360,
                )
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

    if use_local_tela_minimax:
        try:
            (flux_session or requests).post(f"{flux_url.rstrip('/')}/api/tela/free-memory", timeout=10)
        except Exception:
            pass
    elif engine == "local_flux":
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

    default_ethnicity = _infer_bible_default_ethnicity(bible)
    updated = 0
    for char in bible.get("characters") or []:
        cid = char["id"]
        if target_char_id and cid != target_char_id:
            continue
        head_bust_path = project_dir / "bible" / "refs" / f"{cid}__head_bust.png"
        ref_rel = char.get("ref_image_rel") or f"bible/refs/{cid}.png"
        fallback_path = project_dir / ref_rel
        if head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
            ref_path = head_bust_path
            is_headshot = True
        elif fallback_path.is_file():
            ref_path = fallback_path
            is_headshot = False
        else:
            print(f"  [Skip] No reference portrait found for {cid} ({ref_rel})")
            continue

        print(f"[Vision Sync] Inspecting {ref_path.name} with Qwen4 Vision...")
        data_url = image_to_resized_data_url(ref_path, max_dim=1024)
        messages = [
            {
                "role": "system",
                "content": (
                    (
                        "Inspect this high-resolution studio headshot portrait carefully and extract: "
                        "(1) `visual_anchor_en`: a tight, exact 40-60 word English description of ONLY what is visible on head/face/neck/shoulders "
                        "(ethnicity, gender, approximate age, facial structure, eyes, nose, lips, jawline, eyebrows, skin tone, distinctive marks, and exact hairstyle). "
                        "(2) `hair_lock_en`: a crisp 8-18 word canonical English hairstyle lock specifying exact length, part/bangs, up-or-down style, texture (straight/wavy/curly), and exact color (e.g., 'shoulder-length straight jet-black hair with thin wispy bangs and center part'). "
                        if is_headshot
                        else
                        "Inspect this character studio portrait carefully and extract: "
                        "(1) `visual_anchor_en`: a tight, exact 45-65 word English description of ONLY what is visible: exact facial structure, skin tone, eye shape/color, exact hairstyle, and natural body proportions. "
                        "(2) `hair_lock_en`: a crisp 8-18 word canonical English hairstyle lock specifying exact length, part/bangs, up-or-down style, texture, and exact color. "
                    )
                    + "Preserve the character's canonical ethnicity/nationality (e.g., Thai, Southeast Asian, etc.) from the existing anchor at the beginning of visual_anchor_en. "
                    "CRITICAL: Ignore clothing/bare shoulders/studio backdrop and NEVER invent exaggerated bust/curve hype words ('voluptuous', 'huge bust', 'massive breasts').\n"
                    'Return ONLY valid JSON: {"visual_anchor_en": "...", "hair_lock_en": "..."}'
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
            synced_anchor = _tame_exaggerated_anatomy_for_refs(str(res_json["visual_anchor_en"]).strip())
            char["visual_anchor_en"] = _ensure_character_ethnicity_anchor(synced_anchor, char, default_ethnicity)
        if res_json.get("hair_lock_en"):
            char["hair_lock_en"] = str(res_json["hair_lock_en"]).strip().rstrip(".")
        updated += 1
        write_json(bible_path, bible)
        print(
            f"  [Updated] {cid} visual_anchor_en"
            + (" + hair_lock_en" if char.get("hair_lock_en") else "")
            + f" synced from {ref_path.name}."
        )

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
PARTIAL_UNDRESS_RE = re.compile(
    r"ดึงกระโปรงขึ้น|ถลกกระโปรง|เปิดกระโปรง|เลิกกระโปรง|เปิดเสื้อ|เลิกเสื้อ|รูดซิป|ดึงกางเกงลง|ถอดกางเกง|ถอดเฉพาะท่อนล่าง|ครึ่งท่อน|"
    r"\b(?:partial(?:ly)?\s+(?:undressed|clothed|nude)|half-dressed|skirt\s+(?:lifted|pulled\s+up|hiked|pushed\s+up)|"
    r"dress\s+(?:lifted|pulled\s+up|hiked|pushed\s+up)|blouse\s+(?:unbuttoned|opened|pushed\s+up)|"
    r"(?:pants|trousers|shorts|sweatpants)\s+(?:pulled\s+down|lowered|removed|unzipped))\b",
    re.IGNORECASE,
)
CLOTHING_CLAUSE_RE = re.compile(
    r"(?:,?\s*(?:wearing|clad\s+in|dressed\s+in)\s+(?:an?\s+)?[^,.;]*(?:shirt|dress|swimsuit|trunks|shorts|trousers|polo|lingerie|negligee|tank\s+top)[^,.;]*)"
    r"|(?:,?\s*(?:his|her)?\s*(?:unbuttoned\s+white\s+linen(?:\s+short-sleeve)?\s+shirt|dark\s+navy\s+swim\s+trunks|open-collar\s+dark\s+floral\s+silk\s+resort\s+shirt|white\s+tailored\s+(?:chino\s+)?shorts|crimson\s+red\s+(?:one-piece\s+)?swimsuit(?:\s+top)?|flowing\s+white\s+linen\s+wrap\s+dress|white\s+linen\s+wrap\s+dress)[^,.;]*)",
    re.IGNORECASE,
)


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
    is_minor_age = bool(re.search(r"\b(?:age\s+(?:[5-9]|1[0-7])|(?:[5-9]|1[0-7])-year-old|teenage|adolescent)\b", lower))
    if re.search(r"\b(?:boy|schoolboy)\b", lower) or (is_minor_age and re.search(r"\b(?:male|man|son)\b", lower)):
        gender_noun = "boy"
    elif re.search(r"\b(?:girl|schoolgirl)\b", lower) or (is_minor_age and re.search(r"\b(?:female|woman|daughter)\b", lower)):
        gender_noun = "girl"
    elif re.search(r"\b(?:female|woman|mother|lady)\b", lower):
        gender_noun = "woman"
    elif re.search(r"\b(?:male|man|fisherman|husband|father)\b", lower):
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


_OCCLUDED_BEFORE_RE = re.compile(
    r"(?:(?:over[\s-]?the[\s-]?shoulder\s+(?:(?:cinematic|medium|tight|close|dramatic|intimate)\s+){0,2}"
    r"(?:(?:shot|view|perspective|angle)\s+)?(?:from\s+behind|looking\s+(?:past|over)|past)|"
    r"shot\s+from\s+behind|camera\s+(?:placed\s+|positioned\s+)?behind|"
    r"viewed\s+from\s+behind|seen\s+from\s+behind|from\s+behind|"
    r"(?:looking|peering|framed)\s+(?:past|over))\s+"
    r"(?:(?:the\s+)?(?:(?:softly|heavily|lightly)\s+)?"
    r"(?:(?:blurred|out-of-focus|dark|shadowed|foreground|partial|left|right)\s+){0,4}"
    r"(?:(?:back\s+of\s+)?(?:head|shoulder|neck|silhouette|back)(?:\s+and\s+(?:head|shoulder|hair|back|neck))?\s+of\s+)?)?|"
    r"(?:the\s+)?(?:(?:softly|heavily|lightly)\s+)?"
    r"(?:(?:blurred|out-of-focus|foreground)\s+){1,3}"
    r"(?:(?:left|right)\s+)?(?:(?:back\s+of\s+)?(?:head|shoulder|silhouette)(?:\s+and\s+(?:head|shoulder|hair|back))?\s+of\s+))$",
    re.IGNORECASE,
)
_OCCLUDED_AFTER_RE = re.compile(
    r"\b(?:seen\s+from\s+(?:behind|the\s+back)|viewed\s+from\s+(?:behind|the\s+back)|back\s+turned(?:\s+to\s+(?:the\s+)?camera)?|"
    r"back\s+facing(?:\s+the\s+camera)?|head\s+turned\s+away|"
    r"facing\s+away\s+from\s+(?:the\s+)?camera|face\s+(?:is\s+)?(?:pressed|buried|hidden)\s+(?:against|into|in)|"
    r"head\s+(?:is\s+)?(?:buried|pressed)\s+(?:against|into|in)|"
    r"tucked\s+(?:directly\s+)?behind|"
    r"physically\s+(?:blocked|occluded|concealed)\s+(?:by|behind)|"
    r"(?:partially\s+)?hidden\s+behind\s+the\s+(?:pillar|column|wall|stone|door(?:frame)?|curtain|edge|corner)|"
    r"(?:only\s+(?:the\s+)?)?back\s+of\s+(?:his|her|their)\s+head|"
    r"(?:faint\s+|partial\s+|soft\s+)?(?:edge|side|glimpse)\s+of\s+(?:his|her|their)\s+ear|"
    r"(?:three[\s-]?quarter|3/4)\s+rear(?:\s+back)?\s+view|(?:rear|back)\s+(?:three[\s-]?quarter|3/4)(?:\s+back)?\s+view|rear\s+view)\b",
    re.IGNORECASE,
)
_PROP_BEFORE_OCCLUSION_RE = re.compile(
    r"\b(?:phone|smartphone|mobile|screen|monitor|laptop|tablet|display|device|"
    r"book|page|notebook|photo|photograph|picture|frame|card|mirror|tv|television|"
    r"door|car|window|sign|letter)\b",
    re.IGNORECASE,
)
_VISIBLE_FACE_EXPR_RE = re.compile(
    r"\b(?:(?:sinister|determined|cold|calm|polite|angry|fearful|gentle|warm|soft|smug|arrogant|cruel|pained|dazed)\s+(?:expression|smile|smirk|gaze|look)|"
    r"looks?\s+at\s+[^.]{0,45}\bwith\s+(?:a\s+)?(?:sinister|determined|cold|angry|fearful|calm)|"
    r"(?:his|her)\s+face\s+is\s+(?:visible|illuminated))\b",
    re.IGNORECASE,
)


def _is_character_face_occluded(raw_prompt: str, cid: str) -> bool:
    """Detect whether a character's face is explicitly hidden / seen from behind in raw_prompt.

    When True, the renderer avoids shouting 'LOCK exact face & eyes' for that ref so multimodal
    image models don't twist the character's head/seat backwards or clone a second head to show their face.
    """
    if not raw_prompt or not cid:
        return False
    m = re.search(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", raw_prompt, re.IGNORECASE)
    if not m:
        return False
    before = raw_prompt[max(0, m.start() - 120) : m.start()]
    if _OCCLUDED_BEFORE_RE.search(before):
        return True
    after_slice = raw_prompt[m.end() : m.end() + 280]
    next_tag = re.search(r"[\[\{]\s*char_[a-z0-9_]+\s*[\]\}]", after_slice, re.IGNORECASE)
    if next_tag:
        after_slice = after_slice[: next_tag.start()]
    # Possessive OTS foreground phrasing:
    # - "over-the-shoulder ... [char_a]'s blurred shoulder"
    # - "In the foreground, the blurred back of [char_a]'s head and her right shoulder"
    if re.match(
        r"^'s\s+(?:(?:softly|heavily|lightly)\s+)?(?:(?:blurred|out-of-focus|foreground|left|right)\s+){0,3}(?:head|hair|shoulder|back\s+of\s+head)",
        after_slice,
        re.IGNORECASE,
    ) and re.search(
        r"\b(?:over[\s-]?the[\s-]?shoulder|from\s+behind|looking\s+(?:past|over)|past|framed\s+over|back\s+of|blurred|out-of-focus|foreground)\b",
        before,
        re.IGNORECASE,
    ):
        return True

    hard_occluded = False
    soft_occluded = False
    for occ_m in _OCCLUDED_AFTER_RE.finditer(after_slice):
        matched_low = occ_m.group(0).lower()
        pre_ctx = after_slice[max(0, occ_m.start() - 55) : occ_m.start()]
        if ("facing away" in matched_low or "back turned" in matched_low) and _PROP_BEFORE_OCCLUSION_RE.search(pre_ctx):
            # Prop orientation (e.g. "phone's screen is facing away from the camera") is NOT person occlusion
            continue
        if any(tok in matched_low for tok in ("buried", "pressed", "hidden", "tucked", "physically blocked", "physically occluded", "physically concealed", "only the back of", "seen from behind", "viewed from behind")):
            hard_occluded = True
        else:
            soft_occluded = True

    if hard_occluded:
        return True
    if soft_occluded and not _VISIBLE_FACE_EXPR_RE.search(after_slice):
        return True
    return False


_PEEKING_SHOT_META_RE = re.compile(
    r"\b(?:frame[\s-]?within[\s-]?frame|peeking\s+shot|concealed\s+peeking|peeking\s+(?:from\s+)?behind|"
    r"hidden\s+observer|eavesdrop(?:ping|s)?|peep(?:ing|s)?)\b|"
    r"แอบมอง|แอบดู|แอบซ่อน|แอบฟัง|แอบส่อง|ลอบมอง|หลังเสา",
    re.IGNORECASE,
)


def _is_concealed_peeking_shot(shot: Optional[Dict[str, Any]], raw_prompt: str = "") -> bool:
    """Detect whether a shot is a concealed peeking / hidden-observer shot (where observer uses rear/partial cues + __head_back.png)."""
    st = str(shot.get("shot_type") or "") if isinstance(shot, dict) else ""
    ca = str(shot.get("camera_angle") or "") if isinstance(shot, dict) else ""
    title = str(shot.get("title") or "") if isinstance(shot, dict) else ""
    beat = str(shot.get("thai_story_beat") or "") if isinstance(shot, dict) else ""
    probe = f"{st} {ca} {title} {beat} {(raw_prompt or '')[:320]}"
    return bool(_PEEKING_SHOT_META_RE.search(probe))


def _inject_inline_ref_tags(
    raw_prompt: str,
    attached_char_refs: List[Tuple[str, str]],
    char_map: Dict[str, Dict[str, Any]],
    engine: str,
    garment_bindings: Optional[Dict[str, str]] = None,
) -> Tuple[str, set[str]]:
    """Bind <imageN> (or <Picture N>) tags directly inline next to each character in the English scene prompt."""
    text = raw_prompt
    bound_cids: set[str] = set()
    g_map = garment_bindings if isinstance(garment_bindings, dict) else {}

    def make_tag(idx: int) -> str:
        return f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"

    # Precompute phrases for all attached chars so we only match phrases unique to one character
    char_meta: Dict[str, Tuple[int, str, str, List[str]]] = {}
    phrase_owner_count: Dict[str, int] = {}
    gender_counts: Dict[str, int] = {}
    for idx, (cid, _) in enumerate(attached_char_refs, start=1):
        c_obj = char_map.get(cid, {})
        g_noun, brief, phrases = _extract_char_role_and_traits(c_obj)
        char_meta[cid] = (idx, g_noun, brief, phrases)
        gender_counts[g_noun] = gender_counts.get(g_noun, 0) + 1
        for p in phrases:
            pl = p.lower()
            phrase_owner_count[pl] = phrase_owner_count.get(pl, 0) + 1

    def _short_disambig_label(cid_k: str, g_noun_k: str, idx_k: int) -> str:
        if gender_counts.get(g_noun_k, 0) <= 1:
            return f"the {g_noun_k}"
        c_obj_k = char_map.get(cid_k, {})
        hair_txt = str(c_obj_k.get("hair_lock_en") or "").strip()
        if not hair_txt:
            m_h = re.search(r"[^,.;]{0,32}\bhair\b[^,.;]{0,20}", str(c_obj_k.get("visual_anchor_en") or ""), re.IGNORECASE)
            if m_h:
                hair_txt = m_h.group(0).strip()
        if hair_txt:
            short_h = " ".join(hair_txt.split()[:5]).rstrip(",.;")
            return f"the {g_noun_k} ({short_h})"
        return f"the {g_noun_k} from {make_tag(idx_k)}"

    # Pass 1: Explicit [char_id] or {char_id} placeholders written by Phase 1C
    # Replace ONLY the first occurrence with `<imageN>` and any duplicate occurrence with a disambiguated label
    # so the same ref tag is never injected twice in the scene body (which triggers character cloning)
    # while preventing same-gender attribute/outfit swapping across multiple people.
    for cid, (idx, g_noun, _, _) in char_meta.items():
        tag = make_tag(idx)
        subseq_label = _short_disambig_label(cid, g_noun, idx)
        placeholder_re = re.compile(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", re.IGNORECASE)
        placeholder_with_nick_re = re.compile(
            rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}](?:\s*\(\s*[A-Z][a-z]{{1,18}}\s*\))?",
            re.IGNORECASE,
        )
        if placeholder_re.search(text):
            g_hint = str(g_map.get(cid) or "").strip()
            tag_replacement = f"the {g_noun} from {tag}"
            if g_hint:
                # Only append inline garment label if not already present right after the tag
                m_first = placeholder_with_nick_re.search(text)
                nearby = text[m_first.end() : m_first.end() + 70].lower() if m_first else ""
                g_tokens = [tok for tok in re.findall(r"[a-z]{4,}", g_hint.lower()) if tok not in ("wearing", "with", "from", "that", "this")][:2]
                if not (g_tokens and all(tok in nearby for tok in g_tokens)):
                    tag_replacement = f"the {g_noun} from {tag} (wearing {g_hint})"
            text = placeholder_with_nick_re.sub(tag_replacement, text, count=1)
            if placeholder_re.search(text):
                text = placeholder_with_nick_re.sub(subseq_label, text)
            bound_cids.add(cid)

    # Pass 1B: ALWAYS clean up any unattached [char_id] placeholders (including when attached_char_refs is empty,
    # e.g. 4th+ characters or object_atmosphere inserts) so raw bracket IDs never leak into Qwen-Image-2.1 prompts.
    for cid, c_obj in char_map.items():
        if cid in bound_cids:
            continue
        placeholder_re = re.compile(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", re.IGNORECASE)
        if placeholder_re.search(text):
            g_noun, _, _ = _extract_char_role_and_traits(c_obj)
            placeholder_with_nick_re = re.compile(
                rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}](?:\s*\(\s*[A-Z][a-z]{{1,18}}\s*\))?",
                re.IGNORECASE,
            )
            text = placeholder_with_nick_re.sub(f"the {g_noun}", text)

    # Strip any remaining unknown [char_xxx] / {char_xxx} tags not found in char_map
    text = re.sub(
        r"[\[\{]\s*char_[a-z0-9_]+\s*[\]\}]",
        "the person",
        text,
        flags=re.IGNORECASE,
    )

    # Strip invented placeholder entity tags like [villager_1], [extra_2], [bystander_1] without touching structural headers like [Foreground]
    def _replace_fake_entity_tag(match: re.Match) -> str:
        raw_inner = match.group(0).strip("[]{} ").lower()
        base = re.sub(r"_?\d+$", "", raw_inner).strip()
        if not base or base in ("foreground", "midground", "background"):
            return match.group(0)
        article = "an" if base[0] in "aeiou" else "a"
        return f"{article} {base}"

    text = _FAKE_ENTITY_TAG_RE.sub(_replace_fake_entity_tag, text)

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


_UNDRESS_OR_TORN_RE = re.compile(
    r"\b(?:naked|nude|naded|unclothed|undressed|topless|bottomless|shirtless|pantless|stripped|"
    r"half[- ]?naked|half[- ]?dressed|no\s+clothes(?:\s+on)?|without\s+(?:any\s+)?clothes|"
    r"torn|ripped|shredded|tattered|unbuttoned|unbuttoning|unfastened|unfastening|unzipped|unzipping|"
    r"parted\s+open|pulled\s+(?:down|up|aside|open|off)|lifted\s+up|hiked\s+up|pushed\s+(?:down|up|aside|open)|"
    r"slipped\s+off|hanging\s+off|falling\s+off|skirt\s+lifted|shirt\s+lifted|"
    r"(?:dress|shirt|blouse|top|robe|skirt|pants|trousers|jeans|clothes|clothing)\s+(?:is\s+|are\s+)?(?:torn|ripped|shredded|unbuttoned|opened|open|parted|lifted|hiked|pulled\s+(?:down|up|open|aside)|pushed\s+(?:down|up|aside)|lowered|disheveled|askew|bunched\s+up)|"
    r"bare\s+(?:chest|breasts?|nipples?|torso|buttocks?|hips?|thighs?|body|skin|groin|vulva|penis)|"
    r"(?:reveal(?:s|ed|ing)?|expos(?:e|es|ed|ing))\s+(?:her|his|their)?[^.,;]{0,45}\b(?:breasts?|nipples?|chest|buttocks?|groin|vulva|penis|underwear|panties|bra)\b|"
    r"(?:her|his|their)\s+(?:bra|panties|underwear|boxers|briefs))\b",
    re.IGNORECASE,
)

_SPECIAL_WEAR_RE = re.compile(
    r"\b(?:lingerie|bikini|swimsuit|swim\s+trunks|pajamas|pyjamas|nightgown|bathrobe|towel)\b",
    re.IGNORECASE,
)

_UNDRESS_OR_SPECIAL_WEAR_RE = re.compile(
    rf"(?:{_UNDRESS_OR_TORN_RE.pattern})|(?:{_SPECIAL_WEAR_RE.pattern})",
    re.IGNORECASE,
)


def _is_char_undressed_or_disrupted(
    raw_prompt: str,
    cid: str,
    shot: Optional[Dict[str, Any]] = None,
) -> bool:
    """Return True when the character is nude, partially undressed, or wearing torn/opened clothes.

    In all such cases, NEVER lock an intact full-body outfit ref (`bible/outfits/*.png` or `bible/refs/{cid}.png`)
    or instruct the image model to preserve the reference outfit.
    """
    if shot and isinstance(shot.get("wardrobe"), dict) and cid in shot["wardrobe"]:
        _base_id, wear_state = parse_wardrobe_entry(str(shot["wardrobe"].get(cid) or ""))
        if wear_state in ("nude", "partial"):
            return True

    clause = _extract_char_prompt_clause(raw_prompt, cid)
    inspect_text = clause if clause else raw_prompt
    if inspect_text and _UNDRESS_OR_TORN_RE.search(inspect_text):
        return True
    return False


def _is_shot_using_default_outfit(
    raw_prompt: str,
    char_obj: Dict[str, Any],
    cid: str,
    shot: Optional[Dict[str, Any]] = None,
) -> bool:
    """Return True when the character should visually lock their default_outfit_en from the full-body ref.

    Returns False (switching to the tight head-only crop) when the shot involves nudity, partial undressing,
    torn/opened clothes, or an explicit outfit change that does not overlap with default_outfit_en.
    """
    if _is_char_undressed_or_disrupted(raw_prompt, cid, shot=shot):
        return False

    if shot and isinstance(shot.get("wardrobe"), dict) and cid in shot["wardrobe"]:
        base_id, wear_state = parse_wardrobe_entry(str(shot["wardrobe"].get(cid) or ""))
        if wear_state != "full":
            return False
        if base_id and base_id.lower() not in ("default", "w_default", "primary", "w_01", "w1"):
            return False

    clause = _extract_char_prompt_clause(raw_prompt, cid)
    inspect_text = clause if clause else raw_prompt

    if _UNDRESS_OR_SPECIAL_WEAR_RE.search(inspect_text):
        return False

    default_outfit = str(char_obj.get("default_outfit_en") or "").strip()
    if not default_outfit:
        return True

    shot_garments = _extract_garment_tokens(inspect_text)
    if not shot_garments:
        # Shot omitted explicit garments -> keep default outfit visually locked
        return True

    default_garments = _extract_garment_tokens(default_outfit)
    if not default_garments:
        return True

    return bool(shot_garments & default_garments)


_TRUE_SIDE_PROFILE_RE = re.compile(
    r"\b(?:side\s+profile|true\s+side|90[\s-]?degree\s+side|strict\s+profile|profile\s+shot|side[\s-]?view|side[\s-]?angle|from\s+the\s+side|lateral\s+profile)\b",
    re.IGNORECASE,
)


def _detect_character_head_angle(
    raw_prompt: str,
    cid: str,
    shot: Optional[Dict[str, Any]] = None,
) -> str:
    """Detect the single best head reference angle ('back' | 'side' | 'front') for a character in a shot."""
    if raw_prompt and cid and _is_character_face_occluded(raw_prompt, cid):
        return "back"
    clause = _extract_char_prompt_clause(raw_prompt, cid) if (raw_prompt and cid) else ""
    if clause and _TRUE_SIDE_PROFILE_RE.search(clause):
        return "side"
    if isinstance(shot, dict):
        meta_cam = f"{shot.get('shot_type') or ''} {shot.get('camera_angle') or ''}".strip()
        if meta_cam and _TRUE_SIDE_PROFILE_RE.search(meta_cam):
            cids = shot.get("character_ids") or []
            if len(cids) <= 2:
                return "side"
    return "front"


def _resolve_character_head_angle_path(
    project_dir: Path,
    cid: str,
    angle: str = "front",
) -> Optional[Path]:
    """Return the SINGLE best existing head reference file for the requested angle (never multiple at once)."""
    if not cid:
        return None
    refs_dir = project_dir / "bible" / "refs"
    candidates: List[Path]
    norm_angle = str(angle or "front").strip().lower()
    if norm_angle == "back":
        candidates = [refs_dir / f"{cid}__head_back.png", refs_dir / f"{cid}__head_bust.png"]
    elif norm_angle == "side":
        candidates = [refs_dir / f"{cid}__head_side.png", refs_dir / f"{cid}__head_bust.png"]
    else:
        candidates = [refs_dir / f"{cid}__head_bust.png"]
    for p in candidates:
        if p.is_file() and p.stat().st_size > 5000:
            return p
    return None


def resolve_character_ref_for_shot(
    project_dir: Path,
    char_obj: Dict[str, Any],
    framing_focus: str = "full_scene",
    face_occluded: bool = False,
    use_outfit_ref: bool = True,
    shot: Optional[Dict[str, Any]] = None,
    raw_prompt: str = "",
    prefer_head_back_only: bool = False,
) -> Optional[Path]:
    """Resolve a clean SINGLE-PERSON character reference for storyboard panel rendering.

    Priority:
    0. When `face_occluded` AND `prefer_head_back_only` (e.g. concealed peeking/observer shots),
       return dedicated `{cid}__head_back.png` FIRST so zero front-face pixels leak into the generation.
    1. Scene-specific outfit ref (`bible/outfits/{outfit_id}.png`) when shot['wardrobe'][cid] specifies a full outfit,
       framing_focus == 'full_scene', AND the shot prompt does NOT describe nudity or torn/opened/partial undressing.
    2. Dedicated bare-shoulders head/bust ref (`{cid}__head_bust.png` -> fallback `{cid}__single_head.png`)
       for `face_ecu` OR undressed/torn/outfit-change shots without a dedicated outfit ref (max face detail, zero outfit bleed!).
    3. Default full-body outfit portrait (`{cid}.png`) for default-outfit clothed shots.
    """
    cid = str(char_obj.get("id") or "").strip()
    refs_dir = project_dir / "bible" / "refs"
    outfits_dir = project_dir / "bible" / "outfits"
    head_sheet = refs_dir / f"{cid}__head.png" if cid else None
    body_sheet = refs_dir / f"{cid}__body.png" if cid else None
    head_bust_path = refs_dir / f"{cid}__head_bust.png" if cid else None
    head_back_path = refs_dir / f"{cid}__head_back.png" if cid else None
    master_rel = char_obj.get("ref_image_rel") or f"bible/refs/{cid}.png"
    master_path = project_dir / master_rel

    # 0. Concealed peeking / rear-observer shots: prefer dedicated rear head ref directly (zero front-face bleed!)
    if (
        cid
        and face_occluded
        and prefer_head_back_only
        and head_back_path is not None
        and head_back_path.is_file()
        and head_back_path.stat().st_size > 5000
    ):
        return head_back_path

    effective_prompt = str(raw_prompt or (shot.get("keyframe_prompt_en") if isinstance(shot, dict) else "") or "")
    is_undressed_or_disrupted = bool(cid) and _is_char_undressed_or_disrupted(effective_prompt, cid, shot=shot)

    # 1. Check scene-specific outfit ref first (ONLY when fully clothed and NOT torn/opened/undressed)
    if (
        cid
        and framing_focus == "full_scene"
        and not is_undressed_or_disrupted
        and shot
        and isinstance(shot.get("wardrobe"), dict)
        and cid in shot["wardrobe"]
    ):
        base_oid, wear_state = parse_wardrobe_entry(str(shot["wardrobe"].get(cid) or ""))
        if base_oid and wear_state == "full" and base_oid.lower() not in ("default", f"{cid.lower()}__default"):
            oid_norm = sanitize_slug(base_oid, fallback_prefix=f"{cid}_outfit")
            outfit_ref_path = outfits_dir / f"{oid_norm}.png"
            if outfit_ref_path.is_file() and outfit_ref_path.stat().st_size > 5000:
                return outfit_ref_path

    has_legacy_sheets = bool(head_sheet and head_sheet.is_file() and head_sheet.stat().st_size > 5000)

    if has_legacy_sheets:
        def _ensure_legacy_crop(src: Optional[Path], suffix: str, panel_idx: int) -> Optional[Path]:
            if not (cid and src and src.is_file() and src.stat().st_size > 5000):
                return None
            out = refs_dir / f"{cid}{suffix}"
            try:
                needs_build = (
                    not out.is_file()
                    or out.stat().st_size <= 1000
                    or out.stat().st_mtime < src.stat().st_mtime
                )
                if needs_build:
                    extract_single_view_from_sheet(src, out, panel_index=panel_idx)
                if out.is_file() and out.stat().st_size > 1000:
                    return out
            except Exception:
                pass
            return None

        if framing_focus == "body_detail":
            crop = _ensure_legacy_crop(body_sheet, "__single_body.png", panel_idx=0)
            if crop:
                return crop
        elif face_occluded:
            crop = _ensure_legacy_crop(body_sheet, "__single_back.png", panel_idx=2)
            if crop:
                return crop
        crop = _ensure_legacy_crop(head_sheet, "__single_head.png", panel_idx=1)
        if crop:
            return crop

    # Standard single-person outfit portrait ({cid}.png) + angle-aware bare-shoulders head/bust ref
    head_angle = "back" if face_occluded else _detect_character_head_angle(effective_prompt, cid, shot=shot)
    angle_head_path = _resolve_character_head_angle_path(project_dir, cid, angle=head_angle)
    if framing_focus == "face_ecu" or (framing_focus != "body_detail" and (not use_outfit_ref or is_undressed_or_disrupted or face_occluded)):
        if angle_head_path is not None:
            return angle_head_path
        if head_bust_path is not None and head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
            return head_bust_path
        if master_path.is_file() and master_path.stat().st_size > 5000:
            single_head = refs_dir / f"{cid}__single_head.png" if cid else None
            if single_head is not None:
                try:
                    needs_build = (
                        not single_head.is_file()
                        or single_head.stat().st_size <= 1000
                        or single_head.stat().st_mtime < master_path.stat().st_mtime
                    )
                    if needs_build:
                        crop_head_ref_from_portrait(master_path, single_head)
                    if single_head.is_file() and single_head.stat().st_size > 1000:
                        return single_head
                except Exception:
                    pass
    if master_path.is_file() and master_path.stat().st_size > 5000:
        return master_path
    if angle_head_path is not None:
        return angle_head_path
    if head_bust_path is not None and head_bust_path.is_file() and head_bust_path.stat().st_size > 5000:
        return head_bust_path
    return None


_TIGHT_OR_ZOOM_SHOT_RE = re.compile(
    r"\b(?:close[\s-]?up|closeup|ecu|extreme\s+close|medium\s+close|mcu|macro|tight\s+(?:shot|crop|frame|framing)|"
    r"detail\s+shot|body\s+detail|symbolic\s+insert|insert\s+shot|zoom(?:ed)?[\s-]?in|choker\s+shot)\b",
    re.IGNORECASE,
)

_DYNAMIC_CAMERA_ANGLE_RE = re.compile(
    r"\b(?:worm['’]?s?[\s-]?eye|low[\s-]?angle|ground[\s-]?level|floor[\s-]?level|knee[\s-]?level|hip[\s-]?level|waist[\s-]?level|"
    r"from\s+below|underneath|upward\s+angle|hero\s+angle|"
    r"bird['’]?s?[\s-]?eye|top[\s-]?down|overhead|high[\s-]?angle|from\s+above|aerial|drone|ceiling\s+angle|elevated\s+angle|"
    r"over[\s-]?the[\s-]?shoulder|\bots\b|dutch\s+angle|canted\s+angle|tilted\s+(?:camera|angle|horizon)|\bpov\b|first[\s-]?person|"
    r"reverse\s+angle|counter[\s-]?angle|opposite\s+angle|opposite\s+side|"
    r"side\s+profile|profile\s+shot|side[\s-]?view|side[\s-]?angle|from\s+the\s+side|"
    r"rear\s+view|back\s+view|back[\s-]?shot|from\s+behind|behind\s+the\s+(?:character|subject|man|woman|boy|girl|person)|"
    r"frame[\s-]within[\s-]a?[\s-]?frame|reflection\s+shot|mirror\s+shot|fisheye|ultra[\s-]?wide|(?:14|16|18|20|24)\s?mm|"
    r"steep\s+angle|extreme\s+angle|diagonal\s+angle|tracking\s+shot)\b",
    re.IGNORECASE,
)

# For shot_type/camera_angle metadata only (never run bare "looking up/down" against character pose text)
_DYNAMIC_CAMERA_META_ONLY_RE = re.compile(
    r"\b(?:looking\s+up|looking\s+down|3/4\s+(?:angle|view)|three[\s-]?quarter\s+(?:angle|view)|different\s+angle)\b",
    re.IGNORECASE,
)

_DYNAMIC_CAMERA_ANGLE_TH_RE = re.compile(
    r"มุมเงย|มุมช้อน|มุมต่ำ|มุมสูง|มุมกด|มุมก้ม|มุมมองนก|มุมข้าง|มุมด้านข้าง|ด้านหลัง|มุมหลัง|มุมเอียง|ข้ามไหล่|มุมมองบุคคลที่หนึ่ง|มุมกลับ|มุมตรงข้าม|มุมกว้างมาก",
)

_DIRECTIONAL_LAYOUT_LOCK_RE = re.compile(
    r",?\s*\b(?:on\s+the\s+(?:left|right)(?:\s+side)?|to\s+the\s+(?:left|right)|in\s+the\s+(?:far\s+)?(?:left|right|center|centre|foreground)|"
    r"facing\s+(?:the\s+)?(?:camera|viewer|lens)|camera\s+(?:faces|looks)\s+directly\s+at)\b[^,.;]*",
    re.IGNORECASE,
)


def _strip_directional_layout_terms(text: str) -> str:
    """Remove rigid left/right/center establishing-shot layout phrases when re-framing a location from a new angle."""
    cleaned = _DIRECTIONAL_LAYOUT_LOCK_RE.sub("", text or "")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" ,;.")
    return cleaned


def should_attach_location_ref(
    shot: Dict[str, Any],
    framing_focus: str = "full_scene",
) -> Tuple[bool, str]:
    """Decide whether attaching the wide eye-level Location Ref image helps or hijacks this shot's camera angle.

    Attaching a wide eye-level room photo to Qwen-Image-2.1 (cfg=1.0) locks perspective, focal length, and horizon line.
    - Keep Location Ref image ONLY for eye-level wide/medium/establishing shots.
    - Auto-skip Location Ref image (falling back to text-only environment & lighting lock) for tight/zoom shots
      (Close-up, ECU, Macro) and dynamic/alternate camera angles (Worm's-eye, Low-angle, Bird's-eye, Top-down, High-angle,
      OTS, POV, Dutch, Side/Profile, Rear/Back, Reverse, wide-angle lens, or Thai angle cues).
    """
    if framing_focus in ("body_detail", "face_ecu"):
        return False, f"focus={framing_focus}"

    if _is_split_screen_shot(shot):
        return False, "split-screen two-location call"

    shot_type = str(shot.get("shot_type") or "")
    camera_angle = str(shot.get("camera_angle") or "")
    raw_prompt_head = str(shot.get("keyframe_prompt_en") or "")[:320]
    beat_th = str(shot.get("thai_story_beat") or "")
    cam_meta = f"{shot_type} {camera_angle}"
    framing_meta = f"{cam_meta} {raw_prompt_head}"

    if _TIGHT_OR_ZOOM_SHOT_RE.search(framing_meta):
        return False, "tight/zoom framing"

    if _DYNAMIC_CAMERA_ANGLE_RE.search(framing_meta) or _DYNAMIC_CAMERA_META_ONLY_RE.search(cam_meta):
        return False, "dynamic camera angle"

    if beat_th and _DYNAMIC_CAMERA_ANGLE_TH_RE.search(beat_th):
        return False, "dynamic camera angle (th)"

    # Front-reaction TV / gaming shots MUST NOT attach the base living-room Location Ref image
    # (which typically shows the TV wall itself and causes CFG=1.0 models to paste a giant TV behind the viewers!).
    dlg_th = str(shot.get("dialogue_or_narration_th") or "")
    full_kp = str(shot.get("keyframe_prompt_en") or "")
    if _SHARED_SCREEN_WATCHING_RE.search(f"{beat_th} {dlg_th} {full_kp}") and not re.search(
        r"\b(?:over[\s-]?the[\s-]?shoulder|\bots\b|from\s+behind|rear\s+view|back\s+view)\b",
        framing_meta,
        re.IGNORECASE,
    ):
        return False, "front TV/gaming reaction (skip TV-wall loc ref)"

    return True, "eye-level wide/medium"


_ANGLE_REANGLE_GEOMETRY: Dict[str, str] = {
    "worms_eye": (
        "EXTREME LOW-ANGLE WORM'S-EYE VIEW: camera resting flat on the floor/ground tilted steeply 60 degrees upward, "
        "strong upward wide-angle perspective foreshortening, overhead structure and lights dominating the upper frame (keep indoor ceilings solid and enclosed), floor barely visible at the bottom edge."
    ),
    "birds_eye": (
        "STEEP HIGH-ANGLE BIRD'S-EYE / TOP-DOWN VIEW: camera mounted high overhead near the ceiling tilted steeply 60-90 degrees downward, "
        "floor, rugs, beds, or tabletops filling almost the entire frame from directly above."
    ),
    "low_angle": (
        "LOW-ANGLE VIEW: camera positioned below waist height angled noticeably upward (20-30 degrees), "
        "upper walls, solid enclosed ceiling/lamps (if indoors) or upper background prominently visible, horizon line low near the bottom edge."
    ),
    "high_angle": (
        "HIGH-ANGLE VIEW: camera positioned above head height angled noticeably downward (25-35 degrees), "
        "floor surface and furniture tops prominently visible across the frame, horizon line pushed high toward the top edge."
    ),
    "dutch": (
        "DUTCH / CANTED ANGLE: visibly tilted horizon line (15-20 degree diagonal roll), "
        "all vertical walls, doorways, and furniture edges leaning diagonally across the frame."
    ),
    "reverse": (
        "REVERSE 180-DEGREE ANGLE: camera moved to the opposite side of the space looking back 180 degrees toward the opposite wall, door, or area "
        "that would be behind the original camera, preserving the exact same architectural style, materials, and lighting mood."
    ),
    "rear": (
        "REAR-DEPTH VIEW: camera rotated behind the main subject zone looking straight forward deep into the space, "
        "strong front-to-back perspective depth leading toward the far wall or horizon."
    ),
    "side_profile": (
        "90-DEGREE LATERAL SIDE VIEW: camera placed perpendicular to the main wall/room axis, "
        "showing side-on furniture profiles and strong left-to-right parallax depth."
    ),
    "ots": (
        "DIAGONAL OVER-THE-SHOULDER PERSPECTIVE: camera angled diagonally across the room from one corner toward the opposite mid-ground zone, "
        "creating natural foreground-to-background depth with empty space for subjects."
    ),
    "pov": (
        "SUBJECTIVE EYE-LEVEL POV: straight-on immersive viewpoint from standing/seated eye height looking directly into the usable foreground space."
    ),
}


def classify_camera_angle_key(
    shot: Dict[str, Any],
    framing_focus: str = "full_scene",
) -> Optional[str]:
    """Map a shot's requested dynamic camera angle to a canonical cache key for 2-Pass Location Re-angle.

    Returns None for eye-level standard shots (already match base location ref) and tight zoom/detail shots
    (Close-up, ECU, Macro, body_detail, face_ecu) which should not generate a full-room re-angled background.
    """
    if framing_focus in ("body_detail", "face_ecu"):
        return None

    shot_type = str(shot.get("shot_type") or "")
    camera_angle = str(shot.get("camera_angle") or "")
    raw_prompt_head = str(shot.get("keyframe_prompt_en") or "")[:240]
    beat_th = str(shot.get("thai_story_beat") or "")
    cam_meta = f"{shot_type} {camera_angle}"
    probe = f"{cam_meta} {raw_prompt_head}"

    if _TIGHT_OR_ZOOM_SHOT_RE.search(probe):
        return None

    if re.search(r"\b(?:worm['’]?s?[\s-]?eye|ground[\s-]?level|floor[\s-]?level|extreme\s+low[\s-]?angle)\b", probe, re.IGNORECASE):
        return "worms_eye"
    if re.search(r"\b(?:bird['’]?s?[\s-]?eye|top[\s-]?down|overhead|ceiling\s+angle|extreme\s+high[\s-]?angle)\b", probe, re.IGNORECASE):
        return "birds_eye"
    if re.search(r"\b(?:dutch\s+angle|canted\s+angle|tilted\s+(?:camera|angle|horizon))\b", probe, re.IGNORECASE) or "มุมเอียง" in beat_th:
        return "dutch"
    if re.search(r"\b(?:reverse\s+angle|counter[\s-]?angle|opposite\s+(?:angle|side))\b", probe, re.IGNORECASE) or re.search(r"มุมกลับ|มุมตรงข้าม", beat_th):
        return "reverse"
    if re.search(r"\b(?:over[\s-]?the[\s-]?shoulder|\bots\b)\b", probe, re.IGNORECASE) or "ข้ามไหล่" in beat_th:
        return "ots"
    if re.search(r"\b(?:low[\s-]?angle|from\s+below|upward\s+angle|hero\s+angle|knee[\s-]?level|hip[\s-]?level)\b", probe, re.IGNORECASE) or re.search(r"มุมเงย|มุมช้อน|มุมต่ำ", beat_th):
        return "low_angle"
    if re.search(r"\b(?:high[\s-]?angle|from\s+above|elevated\s+angle)\b", probe, re.IGNORECASE) or re.search(r"มุมสูง|มุมกด|มุมก้ม|มุมมองนก", beat_th):
        return "high_angle"
    if re.search(r"\b(?:rear\s+view|back\s+view|back[\s-]?shot|from\s+behind)\b", cam_meta, re.IGNORECASE) or re.search(r"ด้านหลัง|มุมหลัง", beat_th):
        return "rear"
    if re.search(r"\b(?:side\s+profile|profile\s+shot|side[\s-]?view|side[\s-]?angle|from\s+the\s+side)\b", cam_meta, re.IGNORECASE) or re.search(r"มุมข้าง|มุมด้านข้าง", beat_th):
        return "side_profile"
    if re.search(r"\b(?:\bpov\b|first[\s-]?person)\b", cam_meta, re.IGNORECASE) or "มุมมองบุคคลที่หนึ่ง" in beat_th:
        return "pov"
    return None


def build_location_reangle_prompt(
    loc_obj: Dict[str, Any],
    angle_key: str,
    style_dir: str,
    engine: str,
    shot: Optional[Dict[str, Any]] = None,
) -> str:
    """Build Pass-1 prompt to re-render an EMPTY location reference image from a completely new camera angle."""
    tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
    geom = _ANGLE_REANGLE_GEOMETRY.get(angle_key, _ANGLE_REANGLE_GEOMETRY["reverse"])
    loc_vis = _strip_directional_layout_terms(str(loc_obj.get("visual_prompt_en") or "").split(".")[0].strip())
    loc_light = str((shot or {}).get("lighting_lock_en") or loc_obj.get("lighting_lock_en") or "").strip()
    style_clauses = [c.strip() for c in (style_dir or "").split(",") if c.strip()]
    style_snippet = (", ".join(style_clauses[:3]).rstrip(".") + ". ") if style_clauses else ""

    parts = [
        f"Empty location background plate — ZERO people, no characters, no humans, no silhouettes. {geom}",
        f"Re-photograph the exact same environment shown in {tag} from this COMPLETELY DIFFERENT camera viewpoint.",
        f"DO NOT keep the original camera angle, horizon line, or framing of {tag}.",
        f"Preserve the exact architectural style, wall/floor materials, furniture design, color palette, and props of {tag}, naturally re-projected in 3D perspective for the new angle.",
    ]
    if loc_vis:
        parts.append(f"Environment identity: {loc_vis}.")
    if style_snippet:
        parts.append(style_snippet.strip())
    if loc_light:
        parts.append(f"Lighting: {loc_light}.")
    return " ".join(parts).strip()


def build_panel_prompt_with_refs(
    engine: str,
    shot: Dict[str, Any],
    char_map: Dict[str, Dict[str, Any]],
    style_dir: str,
    attached_char_refs: List[Tuple[str, str]],  # [(char_id, uploaded_name)]
    has_loc_ref: bool,
    intensity: str = "sfw",
    loc_map: Optional[Dict[str, Dict[str, Any]]] = None,
    visual_style: str = "realistic",
    sleeping_char_ids: Optional[set[str]] = None,
    loc_reangled: bool = False,
    pose_ref_index: int = 0,
    pose_ref_mode: str = "image",
    char_ref_kinds: Optional[List[str]] = None,
    char_head_ref_indices: Optional[Dict[str, int]] = None,
    loc_ref_index: Optional[int] = None,
    scene_outfits_map: Optional[Dict[str, Dict[str, Any]]] = None,
    default_ethnicity: str = "",
) -> str:
    has_pose_ref = pose_ref_index > 0 and engine in ("qwen21", "minimax_h3")
    raw_prompt = (shot.get("keyframe_prompt_en") or "").strip()
    beat_th = (shot.get("thai_story_beat") or "").strip()
    sleeping_set: set[str] = set(sleeping_char_ids or set())

    # Fallback synthesis ONLY if keyframe_prompt_en was empty or truncated (e.g., LLM max_tokens cutoff)
    if len(raw_prompt) < 35:
        loc_obj = (loc_map or {}).get(shot.get("location_id") or "", {})
        loc_desc = (loc_obj.get("visual_prompt_en") or "cinematic interior location").strip()
        char_descs: List[str] = []
        for idx, (cid, _) in enumerate(attached_char_refs, start=1):
            g_noun, brief, _ = _extract_char_role_and_traits(char_map.get(cid, {}))
            tag = f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"
            char_descs.append(f"the {g_noun} from {tag} ({brief})")
        if not char_descs:
            for cid in (shot.get("character_ids") or [])[:MAX_SHOT_CHARACTERS]:
                if cid in char_map:
                    _, brief, _ = _extract_char_role_and_traits(char_map[cid])
                    char_descs.append(brief)
        subj_str = ", ".join(char_descs) if char_descs else "characters in the scene"
        is_explicit_fallback = intensity == "explicit" and bool(EXPLICIT_BEAT_RE.search(beat_th))
        state_str = (
            "completely naked and unclothed in an intense passionate intimate embrace, bare skin glistening with sweat, raw emotion"
            if is_explicit_fallback
            else f"immersed in a dramatic {shot.get('mood') or 'cinematic'} moment"
        )
        raw_prompt = f"{shot.get('title') or 'Scene'}: {subj_str}, {state_str}. Setting: {loc_desc}."

    # Pre-render deterministic physics & anatomy safety net (catches cross-shot sleeping eyes-closed, hidden footwear at tables,
    # twisted-ankle triggers, reddish-brown hair color bleed, thong->flip-flop sandals, and leaked Thai text)
    raw_prompt = sanitize_shot_prompt_deterministic(
        raw_prompt,
        thai_story_beat=beat_th,
        dialogue_th=str(shot.get("dialogue_or_narration_th") or ""),
        sleeping_char_ids=sleeping_set or None,
        char_map=char_map,
        deduplicate_tags=False,
        strip_headers=False,
    )

    # Preserve original prompt before tag substitution for occlusion detection
    orig_raw_prompt = raw_prompt

    # Strip accidental camera-staring / outward-facing phrases cleanly so every shot stays 100% candid
    raw_prompt = re.sub(
        r"\b(?:looking\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"staring\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"glancing\s+(?:at|toward)\s+(?:the\s+)?(?:camera|lens))\b",
        "gazing sideways into the scene in natural three-quarter profile",
        raw_prompt,
        flags=re.IGNORECASE,
    )
    raw_prompt = re.sub(
        r"\bfacing\s+(?:directly\s+)?(?:toward\s+)?(?:the\s+)?(?:camera|viewer|lens)\b",
        "turned in natural three-quarter side profile looking across the scene",
        raw_prompt,
        flags=re.IGNORECASE,
    )
    # Prevent diffusion/Qwen21 from literally submerging/clipping bodies into beds, sofas, or chairs
    raw_prompt = re.sub(
        r"\b(?:sinking|sinks|sunk)\s+(?:(?:deeply|heavily|naturally|gently|softly|slowly)\s+)?into\s+(?:the\s+|a\s+)?(bed|mattress|pillow|sofa|couch|cushion|chair|armchair)\b",
        r"resting solidly on top of the firm \1",
        raw_prompt,
        flags=re.IGNORECASE,
    )

    lighting = (shot.get("lighting_lock_en") or "").strip()
    shot_type = (shot.get("shot_type") or "").strip()
    camera_angle = (shot.get("camera_angle") or "").strip()
    framing_focus = infer_framing_focus(shot)

    # For pure atmospheric/object inserts, treat as zero-character frame even if stray refs were passed
    if framing_focus == "object_atmosphere":
        attached_char_refs = []

    framing_parts = [p for p in (shot_type, camera_angle) if p]
    explicit_cam_probe = f"{camera_angle} {shot_type} {raw_prompt[:180]}"
    meta_cam_probe = f"{camera_angle} {shot_type}"
    is_worms_eye = bool(
        re.search(
            r"\b(?:worm['’]?s?[\s-]?eye|ground[\s-]?level|floor[\s-]?level|extreme\s+low[\s-]?angle)\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    is_birds_eye = bool(
        re.search(
            r"\b(?:bird['’]?s?[\s-]?eye|top[\s-]?down|overhead|ceiling\s+angle|extreme\s+high[\s-]?angle)\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    is_low_angle = (not is_worms_eye) and bool(
        re.search(
            r"\b(?:low[\s-]?angle|from\s+below|upward\s+angle|hero\s+angle|knee[\s-]?level|hip[\s-]?level)\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    is_high_angle = (not is_birds_eye) and bool(
        re.search(
            r"\b(?:high[\s-]?angle|from\s+above|elevated\s+angle)\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    is_dutch_angle = bool(
        re.search(
            r"\b(?:dutch\s+angle|canted\s+angle|tilted\s+(?:camera|angle|horizon))\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    is_ots = bool(
        re.search(r"\b(?:over[\s-]?the[\s-]?shoulder|\bots\b)\b", explicit_cam_probe, re.IGNORECASE)
    )
    is_reverse_angle = bool(
        re.search(r"\b(?:reverse\s+angle|counter[\s-]?angle|opposite\s+(?:angle|side))\b", explicit_cam_probe, re.IGNORECASE)
    )
    is_rear_view = (not is_ots) and bool(
        re.search(r"\b(?:rear\s+view|back\s+view|back[\s-]?shot|from\s+behind)\b", meta_cam_probe, re.IGNORECASE)
        or re.search(r"\b(?:camera\s+(?:positioned\s+)?behind|view\s+from\s+behind)\b", explicit_cam_probe, re.IGNORECASE)
    )
    is_side_profile = bool(
        re.search(r"\b(?:side\s+profile|profile\s+shot|side[\s-]?view|side[\s-]?angle|from\s+the\s+side)\b", meta_cam_probe, re.IGNORECASE)
    )
    is_pov = bool(
        re.search(r"\b(?:\bpov\b|first[\s-]?person)\b", meta_cam_probe, re.IGNORECASE)
    )
    is_split_screen = _is_split_screen_shot(shot)
    is_frame_within_frame = (not is_ots) and (not is_rear_view) and (not is_pov) and (not is_split_screen) and bool(
        re.search(
            r"\b(?:frame[\s-]?within[\s-]?frame|peeking\s+shot|concealed\s+peeking|peeking\s+(?:from\s+)?behind|hidden\s+observer)\b",
            explicit_cam_probe,
            re.IGNORECASE,
        )
    )
    active_cids_for_peek = list(shot.get("character_ids") or [])
    is_multi_char_peek = is_frame_within_frame and (
        len(active_cids_for_peek) >= 2
        or len(attached_char_refs) >= 2
        or len(set(re.findall(r"\[(char_[a-z0-9_]+)\]", orig_raw_prompt, re.IGNORECASE))) >= 2
    )
    is_foreground_observer_peek = is_multi_char_peek
    framing_label = ", ".join(framing_parts)
    _loc_id_low = str(shot.get("location_id") or "").strip()
    _loc_desc_low = ""
    if loc_map and _loc_id_low and isinstance(loc_map.get(_loc_id_low), dict):
        _loc_desc_low = f"{loc_map[_loc_id_low].get('name') or ''} {loc_map[_loc_id_low].get('visual_prompt_en') or ''}"
    _indoor_probe = f"{_loc_id_low} {_loc_desc_low} {beat_th} {orig_raw_prompt}"
    _is_outdoor_explicit = bool(
        re.search(
            r"\b(?:outdoor|outside|street|road|alley|village\s+entrance|parking\s+lot|jungle|forest|beach|park|garden|rooftop|balcony|courtyard|open\s+sky|moonlit\s+street)\b|"
            r"หน้าปากซอย|ริมถนน|กลางแจ้ง|ข้างนอก|ลานจอดรถ|ชายหาด|ป่า|สวน|ดาดฟ้า",
            _indoor_probe,
            re.IGNORECASE,
        )
    )
    _is_indoor_scene = (not _is_outdoor_explicit) and bool(
        re.search(
            r"\b(?:kitchen|bedroom|living[\s_]?room|bathroom|restroom|hallway|corridor|office|showroom|restaurant|pub|bar|cafe|hotel|room|house|apartment|indoor|interior|ceiling|dining|classroom|hospital|clinic|mall|store|shop)\b|"
            r"ห้องครัว|ห้องนั่งเล่น|ห้องนอน|ห้องน้ำ|ในบ้าน|ในห้อง|ในอาคาร|โชว์รูม|ร้านอาหาร|ผับ|โรงแรม|สำนักงาน",
            _indoor_probe,
            re.IGNORECASE,
        )
    )
    if framing_focus == "body_detail":
        framing_prefix = (
            f"Tight macro body-detail film still (face and head intentionally cropped out of frame), {', '.join(framing_parts)} camera perspective. "
            if framing_parts
            else "Tight macro body-detail film still (face and head intentionally cropped out of frame), macro detail camera perspective. "
        )
    elif framing_focus == "face_ecu":
        framing_prefix = (
            f"Extreme close-up (ECU) intimate facial-feature film still, {', '.join(framing_parts)} camera perspective. "
            if framing_parts
            else "Extreme close-up (ECU) intimate facial-feature film still, macro facial camera perspective. "
        )
    elif framing_focus == "object_atmosphere":
        framing_prefix = (
            f"Poetic atmospheric insert film still (no people in frame), {', '.join(framing_parts)} camera perspective. "
            if framing_parts
            else "Poetic atmospheric insert film still (no people in frame), artistic insert camera perspective. "
        )
    elif is_split_screen:
        framing_prefix = (
            "Cinematic 2-panel vertical split-screen (diptych) film still divided cleanly down the exact center by ONE crisp thin dark vertical dividing line into EXACTLY TWO side-by-side panels (strictly 1 LEFT PANEL and 1 RIGHT PANEL — NEVER 3 panels, NEVER 4 panels, NEVER a grid or comic strip): "
            "each panel shows strictly ONE unique character in their own distinct room and lighting (never placing both characters in the same room and never repeating any person). "
        )
    elif is_worms_eye:
        _overhead_target = (
            "solid enclosed indoor ceiling and overhead lights fully covering the top of the frame"
            if _is_indoor_scene
            else "upper background and overhead lights/sky visible far above"
        )
        framing_prefix = (
            f"Candid film still, {', '.join(framing_parts)} camera perspective — EXTREME LOW-ANGLE WORM'S-EYE VIEW: "
            "camera resting flat on the floor/ground tilted steeply 60 degrees upward, "
            f"strong upward wide-angle perspective foreshortening with subject towering tall above the lens and {_overhead_target}. "
            if framing_parts
            else f"Candid film still — EXTREME LOW-ANGLE WORM'S-EYE VIEW: camera resting flat on the floor/ground tilted steeply 60 degrees upward, strong upward perspective foreshortening with {_overhead_target}. "
        )
    elif is_birds_eye:
        framing_prefix = (
            f"Candid film still, {', '.join(framing_parts)} camera perspective — STEEP HIGH-ANGLE BIRD'S-EYE VIEW: "
            "camera mounted high overhead near the ceiling tilted steeply 60 degrees downward toward the floor, "
            "strong downward perspective foreshortening with top of head and shoulders closest to lens and floor surface filling the background. "
            if framing_parts
            else "Candid film still — STEEP HIGH-ANGLE BIRD'S-EYE VIEW: camera mounted high overhead tilted steeply 60 degrees downward toward the floor, strong downward perspective foreshortening. "
        )
    elif is_frame_within_frame:
        _fwf_cids = [str(c) for c in (shot.get("character_ids") or [])] or [cid for cid, _ in (attached_char_refs or [])]
        has_rear_observer_in_frame = any(_is_character_face_occluded(orig_raw_prompt, c) for c in _fwf_cids)
        if is_foreground_observer_peek:
            framing_prefix = (
                f"Candid film still, {framing_label} camera perspective — "
                "TARGET-FIRST FRAME-WITHIN-FRAME CONCEALED PEEKING COMPOSITION (SHALLOW-FOCUS DEPTH-SEPARATED VOYEURISTIC SHOT): "
                "the extreme 15-20% foreground edge holds a heavily blurred solid architectural obstacle edge (pillar, wall edge, doorframe, or curtain) with ONLY a minimal, heavily out-of-focus neck-up silhouette of the hidden observer tucked at that extreme edge (blurred back of head/hair, faint ear edge, clothed collar only — zero bare back, never dominating the frame); "
                "the remaining 70-80% of the frame opens cleanly onto the LARGE, sharply focused, well-lit main target subject(s) in clear midground detail who remain completely unaware (focal priority is 100% on the watched target(s), NOT the blurred edge observer). "
            )
        elif has_rear_observer_in_frame:
            framing_prefix = (
                f"Candid film still, {framing_label} camera perspective — "
                "TARGET-FIRST FRAME-WITHIN-FRAME CONCEALED PEEKING COMPOSITION: "
                "a heavily out-of-focus foreground obstacle edge (pillar, doorframe, ajar door, or curtain) and a minimal heavily blurred neck-up rear silhouette of the observer (blurred back of head/hair and clothed collar edge only — zero bare back) occupy ONLY the extreme 15-20% side edge, "
                "leaving 75-80% of the frame sharply focused on the open scene/target area beyond. "
            )
        else:
            framing_prefix = (
                f"Candid film still, {framing_label} camera perspective — "
                "FRAME-WITHIN-FRAME FRONT-EDGE PEEKING CLOSE-UP: "
                "a solid full-height foreground obstacle (concrete/wooden pillar, wall edge, doorframe, or curtain) in its real scene material fills 40-50% of one side close to the lens; "
                "tucked immediately behind its vertical edge is the fully clothed observer peeking cautiously past the edge with half their face and one eye visible, gazing intently toward the off-frame target. "
            )
    elif is_low_angle:
        _low_upper_bg = (
            "upper interior walls and a solid enclosed indoor ceiling prominently visible above the subject"
            if _is_indoor_scene
            else "upper walls, trees, or open sky prominently visible behind the subject"
        )
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "camera positioned below waist height angled noticeably upward (20-30 degrees), "
            f"{_low_upper_bg}, horizon line set low near the bottom edge of the frame. "
        )
    elif is_high_angle:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "camera positioned above head height angled noticeably downward (25-35 degrees), "
            "floor or tabletop surface prominently filling the frame beneath the subject, horizon line pushed high toward the top edge. "
        )
    elif is_dutch_angle:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "visibly canted tilted horizon line (15-20 degree diagonal roll), skewed vertical architectural lines creating dynamic off-balance perspective. "
        )
    elif is_ots:
        _ots_has_crowd = bool(
            re.search(
                r"\b(?:crowd|villagers?|neighbors?|neighbours?|locals?|bystanders?|gossipers?|patrons|students|guests|passers?by)\b",
                orig_raw_prompt,
                re.IGNORECASE,
            )
        )
        if len(attached_char_refs) <= 2 and len(active_cids_for_peek) <= 2 and not _ots_has_crowd:
            # Bind exact <imageN> tags so CFG=1.0 models (Qwen21/Flux) NEVER spawn a phantom 3rd foreground shoulder!
            def _ots_make_tag(idx_n: int) -> str:
                return f"<image{idx_n}>" if engine == "qwen21" else f"<Picture {idx_n}>"

            _ots_fg_tags = [
                _ots_make_tag(i)
                for i, (cid_i, _) in enumerate(attached_char_refs, start=1)
                if _is_character_face_occluded(orig_raw_prompt, cid_i)
            ]
            _ots_bg_tags = [
                _ots_make_tag(i)
                for i, (cid_i, _) in enumerate(attached_char_refs, start=1)
                if not _is_character_face_occluded(orig_raw_prompt, cid_i)
            ]
            if len(_ots_fg_tags) == 1 and len(_ots_bg_tags) == 1:
                framing_prefix = (
                    f"Candid film still, intimate two-person diagonal cinema framing (EXACTLY 2 people total in the entire image — {_ots_fg_tags[0]} and {_ots_bg_tags[0]} ONLY): "
                    f"ONLY {_ots_fg_tags[0]} is positioned at the close softly blurred foreground edge seen strictly from behind (back of head, hair, and one clothed shoulder only), "
                    f"looking past {_ots_fg_tags[0]} directly at {_ots_bg_tags[0]} in sharp midground focus. "
                )
            else:
                _all_pair = " and ".join(_ots_make_tag(i) for i in range(1, len(attached_char_refs) + 1))
                framing_prefix = (
                    f"Candid film still, intimate two-person diagonal cinema framing (EXACTLY 2 people total in the entire image"
                    + (f" — {_all_pair} ONLY" if _all_pair else "")
                    + "): one character seen from behind at the close blurred foreground edge, looking directly at the other character in sharp midground focus. "
                )
            # Strip standalone "over-the-shoulder" trigger phrase from raw_prompt on 2-person OTS shots
            # so CFG=1.0 models (Qwen21) do NOT draw an extra anonymous blurred shoulder on top of the 2 tagged refs.
            raw_prompt = re.sub(
                r"\b(?:cinematic\s+)?over[\s-]?the[\s-]?shoulder\s+(?:shot|view|angle|perspective|framing|composition)\b",
                "intimate two-person diagonal framing",
                raw_prompt,
                flags=re.IGNORECASE,
            )
            raw_prompt = re.sub(
                r"\bover[\s-]?the[\s-]?shoulder\b",
                "two-person diagonal",
                raw_prompt,
                flags=re.IGNORECASE,
            )
        else:
            framing_prefix = (
                f"Candid film still, {framing_label} camera perspective — "
                "diagonal framing looking past the foreground character's softly blurred back of head and shoulder toward the sharply focused subject across the space. "
            )
    elif is_reverse_angle:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "reverse viewpoint captured from the opposite 180-degree side of the space, revealing the opposite wall and background geometry behind the subject. "
        )
    elif is_rear_view:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "camera positioned directly behind the subject showing their back silhouette in the foreground and looking forward into the depth of the environment ahead. "
        )
    elif is_side_profile:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "camera placed 90 degrees to the side capturing lateral side-profile depth across the environment with parallax background planes. "
        )
    elif is_pov:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective — "
            "subjective first-person eye-level viewpoint looking straight out into the scene from the viewer's position. "
        )
    else:
        framing_prefix = (
            f"Candid film still, {framing_label} camera perspective. "
            if framing_parts
            else "Candid film still, cinematic camera angle. "
        )

    # When reference images are attached, de-amplify exaggerated bust/curve hype phrases in raw_prompt
    # so uncensored models (Qwen21 cfg=1.0 / MiniMax) follow the real reference body proportions instead of inflating them.
    if attached_char_refs:
        raw_prompt = _tame_exaggerated_anatomy_for_refs(raw_prompt)
    beat_and_dlg_th = f"{beat_th} {shot.get('dialogue_or_narration_th') or ''}".strip()
    raw_prompt = _sanitize_disheveled_and_skin_marks_prompt(raw_prompt, beat_and_dlg_th)
    has_thai_ctx = bool(re.search(r"[\u0E00-\u0E7F]", beat_and_dlg_th))
    is_shot_torn = bool(
        EXPLICIT_TEAR_BEAT_RE.search(beat_and_dlg_th)
        or (
            EXPLICIT_TEAR_EN_RE.search(orig_raw_prompt)
            and (not has_thai_ctx or not DISHEVELED_CLOTHING_BEAT_RE.search(beat_and_dlg_th))
        )
    )

    active_cids = list(shot.get("character_ids") or [])
    if framing_focus != "object_atmosphere":
        for m_cid in re.findall(r"\[(char_[a-z0-9_]+)\]", orig_raw_prompt, re.IGNORECASE):
            if m_cid in char_map and m_cid not in active_cids:
                active_cids.append(m_cid)
    n_visible_chars = max(len(attached_char_refs), len(active_cids))
    is_multi_char = n_visible_chars >= 2
    is_crowded_scene = bool(_CROWDED_EXTRAS_RE.search(raw_prompt))
    eth_clean = str(default_ethnicity or "").strip()
    apply_eth_extras = _shot_allows_default_ethnicity_for_extras(
        eth_clean, f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}"
    )
    is_gossip_scene = framing_focus == "full_scene" and is_crowded_scene and bool(
        _RULE_TRIG_GOSSIP_RE.search(f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}")
    )
    is_shared_screen_watching = framing_focus == "full_scene" and bool(
        _SHARED_SCREEN_WATCHING_RE.search(f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}")
    )
    is_front_tv_reaction = (
        is_shared_screen_watching
        and not is_ots
        and not is_rear_view
        and not (active_cids and all(_is_character_face_occluded(orig_raw_prompt, c) for c in active_cids))
    )
    if is_front_tv_reaction:
        # Strip literal TV/television/screen nouns from front-reaction prompts so CFG=1.0 models (Qwen21/Flux)
        # do NOT draw a physical TV screen on the wall behind the viewers while showing their faces.
        raw_prompt = re.sub(
            r"\b(?:light|glow)\s+of\s+(?:a|the)\s+(?:large\s+|big\s+|glowing\s+|bright\s+|flickering\s+){0,3}(?:television|tv|gaming)\s*(?:screen|monitor|set)?\b",
            "flickering cool off-frame light from in front",
            raw_prompt,
            flags=re.IGNORECASE,
        )
        raw_prompt = re.sub(
            r"\b(?:toward|at|on)\s+(?:the\s+)?(?:off-frame\s+)?(?:large\s+|big\s+|glowing\s+){0,2}(?:television|tv|gaming)\s*(?:screen|monitor|set)?\b",
            "forward off-frame ahead",
            raw_prompt,
            flags=re.IGNORECASE,
        )
        raw_prompt = re.sub(
            r"\b(?:a|the)\s+(?:large\s+|big\s+|glowing\s+|bright\s+){0,2}(?:television|tv)\s+(?:screen|set)\b",
            "off-frame light source",
            raw_prompt,
            flags=re.IGNORECASE,
        )

    has_group_char = any(_is_group_char_obj(char_map.get(c)) for c in (active_cids or []))
    _DOWNWARD_BODY_GAZE_RE = re.compile(
        r"จดจ้อง[^.\n]{0,25}(?:ทรวงอก|หน้าอก|เนินอก|อก|เรือนร่าง|ต้นขา|สะโพก|ขา)|"
        r"มอง(?:ลง)?(?:ที่|ไปที่|ยัง)?(?:ทรวงอก|หน้าอก|เนินอก|อก|ต้นขา|สะโพก|ขา)|"
        r"สายตา[^.\n]{0,30}(?:ทรวงอก|หน้าอก|เนินอก|อก|เรือนร่าง|ต้นขา|สะโพก)|"
        r"\b(?:eyes?|gaze)\s+(?:are\s+|is\s+)?(?:fixed|locked|glued|directed|lowered|dropped|drawn|wandering|lingering)\s+"
        r"(?:(?:intensely|hungrily|lustfully|greedily|down(?:ward)?|sharply)\s+){0,3}(?:on|at|toward|to)\s+"
        r"(?:her|his|their)\s+(?:bust|chest|breasts?|cleavage|neckline|bosom|body|waist|hips?|thighs?|legs?)\b|"
        r"\b(?:staring|gazing|looking)\s+(?:(?:down(?:ward)?|intensely|lustfully|greedily|hungrily)\s+){0,2}(?:at|on|toward)\s+"
        r"(?:her|his|their)\s+(?:bust|chest|breasts?|cleavage|neckline|bosom|body|waist|hips?|thighs?|legs?)\b",
        re.IGNORECASE,
    )
    is_downward_body_gaze = (
        framing_focus == "full_scene"
        and is_multi_char
        and not is_foreground_observer_peek
        and not is_front_tv_reaction
        and not is_shared_screen_watching
        and not is_split_screen
        and bool(
            _DOWNWARD_BODY_GAZE_RE.search(f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}")
        )
    )
    _FOREPLAY_PROXIMITY_RE = re.compile(
        r"เล้าโลม|ลูบไล้|โอบเอว|โอบกอด|บีบ(?:เคล้น|อก|หน้าอก|ทรวงอก|สะโพก|ก้น|เอว)|ขยำ|คลึง|คลำ|ซุกไซ้|ไซ้คอ|กอดจูบ|จูบ|"
        r"\b(?:caress(?:es|ed|ing)?|fondl(?:es|ed|ing)?|grop(?:es|ed|ing)?|nuzzl(?:es|ed|ing)?|"
        r"strok(?:es|ed|ing)?\s+(?:her|his)\s+(?:arm|hip|hips|waist|thigh|breast|chest|butt|back|neck)|"
        r"grasp(?:s|ed|ing)?\s+(?:her|his)\s+(?:waist|hip|hips|breast|thigh)|"
        r"intimate\s+(?:touch|proximity|embrace)|possessive\s+touch|foreplay)\b",
        re.IGNORECASE,
    )
    is_foreplay_intimate_contact = (
        framing_focus == "full_scene"
        and is_multi_char
        and not is_foreground_observer_peek
        and not is_front_tv_reaction
        and not is_shared_screen_watching
        and not is_split_screen
        and bool(
            _FOREPLAY_PROXIMITY_RE.search(f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}")
        )
    )
    is_unified_gaze_scene = (
        framing_focus == "full_scene"
        and is_multi_char
        and not is_foreground_observer_peek
        and not is_front_tv_reaction
        and not is_shared_screen_watching
        and not is_split_screen
        and not is_ots
        and bool(
            _UNIFIED_GAZE_TARGET_RE.search(f"{beat_th} {shot.get('dialogue_or_narration_th') or ''} {orig_raw_prompt}")
            or (
                any(_is_character_face_occluded(orig_raw_prompt, c) for c in active_cids)
                and any(not _is_character_face_occluded(orig_raw_prompt, c) for c in active_cids)
            )
        )
    )

    # Explicit headcount & anti-cloning lock for full_scene shots to stop diffusion/Qwen21 from cloning duplicate people
    headcount_prefix = ""
    if framing_focus == "full_scene" and 1 <= n_visible_chars <= 3 and not is_crowded_scene and not has_group_char:
        role_counts: Dict[str, int] = {}
        role_order: List[str] = []
        source_ids = [cid for cid, _ in attached_char_refs]
        for cid in active_cids:
            if cid not in source_ids:
                source_ids.append(cid)
        for cid in source_ids:
            gn = _extract_char_role_and_traits(char_map.get(cid, {}))[0]
            if gn not in role_counts:
                role_order.append(gn)
            role_counts[gn] = role_counts.get(gn, 0) + 1
        plural_map = {"man": "men", "woman": "women", "boy": "boys", "girl": "girls", "person": "people"}
        breakdown = " and ".join(
            f"{role_counts[g]} {g if role_counts[g] == 1 else plural_map.get(g, g + 's')}"
            for g in role_order
        )
        if n_visible_chars == 1:
            headcount_prefix = f"Single-subject frame with exactly 1 person ({breakdown}). "
        elif is_split_screen and n_visible_chars == 2:
            headcount_prefix = f"Vertical split-screen diptych with exactly 2 people total ({breakdown}) — strictly 1 person in the LEFT panel and 1 person in the RIGHT panel; each character appears strictly once in their own separate half. "
        else:
            headcount_prefix = f"Scene with exactly {n_visible_chars} people ({breakdown}); each character appears strictly once. "
    elif framing_focus == "full_scene" and (is_crowded_scene or has_group_char) and attached_char_refs:
        non_group_refs = [cid for cid, _ in attached_char_refs if not _is_group_char_obj(char_map.get(cid))]
        if apply_eth_extras:
            extras_eth_desc = (
                f"all other group members, background people, and extras are everyday local {eth_clean} people "
                f"with natural varied {eth_clean} facial features and dark hair (never cloned twins). "
            )
        else:
            extras_eth_desc = (
                "all other group members, background people, and extras have completely different varied faces and hair (never cloned twins). "
            )
        if len(non_group_refs) == 1:
            headcount_prefix = (
                "The referenced main character appears strictly once as a single unique individual; "
                + extras_eth_desc
            )
        else:
            headcount_prefix = (
                "Each referenced main character appears strictly once as a single unique individual; "
                + extras_eth_desc
            )
    elif framing_focus == "full_scene" and (is_crowded_scene or has_group_char) and not attached_char_refs and apply_eth_extras:
        headcount_prefix = (
            f"All visible background people, bystanders, and extras are everyday local {eth_clean} people "
            f"with natural varied {eth_clean} facial features and dark hair. "
        )

    attached_cids_list = [cid for cid, _ in attached_char_refs]
    any_sleeping = bool(sleeping_set & (set(attached_cids_list) | set(active_cids)))
    all_sleeping = bool(sleeping_set) and (
        (set(attached_cids_list) and set(attached_cids_list).issubset(sleeping_set))
        or (not attached_cids_list and set(active_cids) and set(active_cids).issubset(sleeping_set))
    )
    awake_non_occluded_chars = [
        cid for cid in (attached_cids_list or active_cids)
        if cid not in sleeping_set and not _is_character_face_occluded(orig_raw_prompt, cid)
    ]
    needs_gaze_steer = (
        framing_focus in ("full_scene", "face_ecu")
        and bool(awake_non_occluded_chars)
        and not _EXPLICIT_GAZE_OR_PROFILE_RE.search(orig_raw_prompt)
    )
    gaze_steer_prefix = ""
    if needs_gaze_steer:
        if framing_focus == "face_ecu":
            gaze_steer_prefix = "Captured in candid three-quarter profile with eyes directed off-frame to the side. "
        elif is_foreground_observer_peek:
            gaze_steer_prefix = "The distant main subjects are captured in candid profile facing ONLY each other, completely unaware of the hidden observer behind the foreground obstacle. "
        elif is_front_tv_reaction and is_multi_char:
            gaze_steer_prefix = "All subjects oriented in the SAME forward direction with heads, eyes, and bodies focused intently toward the off-frame focal point ahead in front of them, faces lit by soft flickering cool light from off-frame in front. "
        elif is_shared_screen_watching and is_multi_char:
            gaze_steer_prefix = "All subjects seen from behind oriented in the SAME forward direction toward the glowing screen ahead of them. "
        elif is_split_screen and is_multi_char:
            gaze_steer_prefix = "Each character is framed in their own separate half of the vertical split-screen in candid three-quarter profile holding a smartphone to their ear, gazing slightly inward toward the center dividing line. "
        elif is_unified_gaze_scene:
            gaze_steer_prefix = "Unified one-way sightline: all onlookers/observers keep their heads, chins, and eyes aligned strictly toward the single shared focal subject/target as described — never looking at each other or off in scattered directions. "
        elif is_multi_char:
            gaze_steer_prefix = "Subjects captured in candid three-quarter and side profile looking toward each other within the scene. "
        else:
            gaze_steer_prefix = "Subject captured in candid three-quarter profile with head level and eyes directed off-frame to the side within the scene. "
    if has_pose_ref:
        framing_prefix = ""
        gaze_steer_prefix = ""
    elif gaze_steer_prefix:
        framing_prefix = framing_prefix + gaze_steer_prefix

    if has_pose_ref:
        sleep_tail_note = (
            "Any sleeping/unconscious character keeps eyes completely closed with eyelids fully shut, head resting heavily and supported with a completely limp relaxed neck and dead-weight limbs. "
            if (all_sleeping or any_sleeping)
            else ""
        )
        candid_tail = f"{sleep_tail_note}true-to-reference natural body proportions, coherent 3D perspective."
    elif framing_focus == "body_detail":
        candid_tail = (
            "Artistic macro cinema still, razor-thin shallow depth of field, tactile skin and fabric micro-texture, natural unposed detail."
        )
    elif framing_focus == "face_ecu":
        if all_sleeping:
            candid_tail = (
                "Intimate 35mm macro cinema still, razor-thin depth of field, natural skin pores, eyes completely closed and eyelids shut in deep sleep, head resting heavily and limp against the pillow/surface with relaxed facial muscles."
            )
        else:
            candid_tail = (
                "Intimate 35mm macro cinema still, razor-thin depth of field, natural skin pores and eye catchlights, "
                "eyes directed off-frame to the side in candid three-quarter profile."
            )
    elif framing_focus == "object_atmosphere":
        candid_tail = (
            "Artistic cinema insert frame, zero extra people added, tactile surface detail, atmospheric depth of field."
        )
    elif is_multi_char:
        sleep_tail_note = (
            " Any sleeping/unconscious character keeps eyes completely closed with eyelids shut, head resting heavily and flat on the pillow/mattress (or slumped against backrest) with a completely limp relaxed neck and dead-weight limbs."
            if any_sleeping
            else ""
        )
        if is_foreground_observer_peek:
            distant_action_tail = (
                "while the distant riders continue forward along the road on the motorcycle and remain unaware"
                if _RULE_TRIG_MOTORCYCLE_RE.search(orig_raw_prompt)
                else "while the distant subject(s) face each other in natural profile and remain unaware"
            )
            candid_tail = (
                "Candid depth-separated voyeuristic cinema still with TARGET-FIRST focus; ONLY a minimal, heavily out-of-focus neck-up edge of the observer's back of head, hair, and clothed collar frames the extreme side edge, "
                f"{distant_action_tail} as the LARGE, sharply focused main subjects occupying the majority of the frame, "
                "true-to-reference natural body proportions with shallow depth of field (heavily blurred minimal foreground edge, razor-sharp midground target subjects), coherent 3D perspective."
                + sleep_tail_note
            )
        elif is_front_tv_reaction:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; all subjects oriented together facing the SAME forward/diagonal off-frame direction "
                "(eyes, faces, and bodies focused intently off-frame ahead, lit from the front by flickering cool off-frame light; plain living-room wall behind them), "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly separated limbs, coherent 3D perspective."
                + sleep_tail_note
            )
        elif is_shared_screen_watching:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; all subjects oriented together seen from behind facing forward "
                "toward the glowing screen on the far wall ahead, "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly separated limbs, coherent 3D perspective."
                + sleep_tail_note
            )
        elif is_split_screen:
            candid_tail = (
                "Strictly candid cinematic vertical split-screen diptych divided cleanly down the exact center by a crisp thin vertical line; "
                "each character remains strictly inside their own separate half-frame location holding a smartphone to their ear in natural three-quarter profile (never merged into the same room), "
                "true-to-reference natural body proportions, coherent lighting per panel."
                + sleep_tail_note
            )
        elif is_unified_gaze_scene:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; unified one-way sightline — "
                "all onlookers/observers keep their heads, chins, and eyes aligned strictly along ONE shared direction toward the single focal subject/target as described "
                "(NEVER turning toward each other or gazing in scattered unrelated directions), "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly separated limbs, coherent 3D perspective."
                + sleep_tail_note
            )
        elif is_downward_body_gaze:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; respect each character's exact described head tilt and gaze target — "
                "when a character gazes downward at another's chest/bust/body, tilt their head, chin, and eyelids clearly DOWNWARD toward that lower target (NEVER force horizontal eye-to-eye contact), "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly connected arms and limbs (zero detached or floating hands), coherent 3D perspective."
                + sleep_tail_note
            )
        elif is_foreplay_intimate_contact:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; intimate body-to-body proximity — "
                "partners stand or lean pressed tightly close together (chest-to-chest, chest-to-back, or hip-to-hip with ZERO awkward air gap between torsos) "
                "so arms bend naturally from the shoulders and hands rest effortlessly on the partner's waist, hips, or body without stiffly stretched or detached limbs, "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, coherent 3D perspective."
                + sleep_tail_note
            )
        else:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; subjects turned in natural three-quarter or side profile "
                "oriented naturally into their described interaction and gaze targets with eyes directed strictly within the scene, "
                "accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly connected arms and limbs (zero detached or floating hands), coherent 3D perspective."
                + sleep_tail_note
            )
    elif attached_char_refs:
        if all_sleeping:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; subject is deeply asleep/unconscious with eyes completely closed and eyelids fully shut, "
                "head resting heavily and flat ON TOP OF the firm pillow/mattress with completely limp relaxed neck and dead-weight body resting solidly ON TOP OF the firm mattress surface (full body clearly above the bedsheet, crisp contact shadow beneath, zero sinking or clipping into the bed), "
                "true-to-reference natural body proportions, coherent 3D perspective."
            )
        else:
            candid_tail = (
                "Strictly candid unposed fly-on-the-wall cinema still; subject in natural three-quarter or side profile "
                "with head level and eyes directed off-frame to the side within the scene, true-to-reference natural body proportions, coherent 3D perspective."
            )
    else:
        if all_sleeping:
            candid_tail = "Strictly candid unposed fly-on-the-wall cinema still, subject deeply asleep with eyes completely closed and head resting heavily and flat with limp relaxed neck, coherent 3D perspective."
        else:
            candid_tail = "Strictly candid unposed fly-on-the-wall cinema still, natural three-quarter profile with eyes directed within the scene, coherent 3D perspective."

    if is_gossip_scene and framing_focus == "full_scene":
        candid_tail = (
            f"{candid_tail} Background or foreground gossiping townspeople appear strictly as an organic, asymmetric, heavily out-of-focus or shadowed silhouette cluster leaning close together with obscured indistinct faces (natural depth bokeh, clearly separated from the focal emotion)."
        )

    attached_cids = {cid for cid, _ in attached_char_refs}
    unattached_entries: List[str] = []
    if framing_focus == "full_scene":
        for cid in active_cids[:MAX_SHOT_CHARACTERS]:
            if cid in attached_cids or cid not in char_map:
                continue
            c_obj = char_map[cid]
            g_noun, brief, _ = _extract_char_role_and_traits(c_obj)
            if not brief:
                continue
            if eth_clean:
                brief = _ensure_character_ethnicity_anchor(brief, c_obj, eth_clean)
            unattached_entries.append(f"{g_noun} ({brief})")

    extra_chars_note = (
        f"Supporting characters (text-described): {'; '.join(unattached_entries)}. "
        if unattached_entries
        else ""
    )

    # Avoid duplicating verbose style_dir when raw_prompt already opens with matching cinematic style phrasing
    raw_low = raw_prompt.lower()
    style_snippet = ""
    if style_dir:
        style_head = style_dir.split(",")[0].strip().lower()
        if not (style_head and style_head in raw_low[:120]):
            # Keep style concise (first 3 clauses) so total prompt stays high-signal for Qwen21/MiniMax
            style_clauses = [c.strip() for c in style_dir.split(",") if c.strip()]
            style_snippet = ", ".join(style_clauses[:3]).rstrip(".") + ". "

    if engine in ("qwen21", "minimax_h3"):
        # Precompute per-character outfit-lock flags, true wear state & concise inline garment bindings for multi-character anti-swap
        per_char_meta: Dict[str, Tuple[bool, bool, bool, str, str]] = {}
        garment_bindings: Dict[str, str] = {}
        outfits_lookup_eff = scene_outfits_map if isinstance(scene_outfits_map, dict) else {}
        for idx_pre, (cid_pre, up_name_pre) in enumerate(attached_char_refs, start=1):
            c_obj_pre = char_map.get(cid_pre, {})
            explicit_k = (
                char_ref_kinds[idx_pre - 1]
                if (char_ref_kinds is not None and 0 <= idx_pre - 1 < len(char_ref_kinds))
                else ""
            )
            if explicit_k:
                is_head_pre = explicit_k == "head_bust"
                is_scene_o_pre = explicit_k == "scene_outfit"
            else:
                is_head_pre = "__single_head" in str(up_name_pre or "") or "__head_bust" in str(up_name_pre or "")
                is_scene_o_pre = "outfit" in str(up_name_pre or "").lower() and not is_head_pre
            is_disr_pre = _is_char_undressed_or_disrupted(orig_raw_prompt, cid_pre, shot=shot)
            lock_pre = (
                framing_focus == "full_scene"
                and not is_head_pre
                and not is_disr_pre
                and (is_scene_o_pre or _is_shot_using_default_outfit(orig_raw_prompt, c_obj_pre, cid_pre, shot=shot))
            )
            _b_oid, resolved_wstate, full_o_desc = _resolve_outfit_desc_for_shot_char(
                cid_pre, shot, char_map, outfits_lookup_eff
            )
            if resolved_wstate == "nude":
                g_label = ""
            elif resolved_wstate == "partial":
                m_paren = re.search(r"PARTIALLY UNDRESSED\s*/\s*(?:DISRUPTED|DISHEVELED|TORN)\s*\(([^)]+)\)", full_o_desc, re.IGNORECASE)
                base_o_clean = m_paren.group(1).strip() if m_paren else str(c_obj_pre.get("default_outfit_en") or "").strip()
                g_label = _concise_garment_label(base_o_clean, max_words=14 if REF_FIRST_DYNAMIC_WARDROBE else 8)
            else:
                g_label = _concise_garment_label(full_o_desc, max_words=14 if REF_FIRST_DYNAMIC_WARDROBE else 8)
            # Render-time anti-mismatch guard: if `keyframe_prompt_en` clearly describes a different outfit than
            # a stale `wardrobe[cid]` tag (e.g. white lace under a dark cloak while stale wardrobe says silk loungewear),
            # never inject the contradicting stale garment label into the image prompt.
            if g_label and resolved_wstate in ("full", "partial") and not lock_pre:
                clause_pre = _strip_held_prop_garments(
                    _extract_char_prompt_clause(orig_raw_prompt, cid_pre)
                    or (orig_raw_prompt if len(active_cids) == 1 else "")
                )
                clause_toks_pre = _extract_garment_tokens(clause_pre)
                g_toks_pre = _extract_garment_tokens(g_label)
                if clause_toks_pre and g_toks_pre and len(clause_toks_pre & g_toks_pre) == 0:
                    matched_alt_desc = ""
                    for _o_entry in outfits_lookup_eff.values():
                        if not isinstance(_o_entry, dict) or str(_o_entry.get("char_id") or "").strip() != cid_pre:
                            continue
                        _alt_desc = str(_o_entry.get("outfit_prompt_en") or _o_entry.get("outfit_en") or "").strip()
                        if not _alt_desc:
                            continue
                        _alt_toks = _extract_garment_tokens(_alt_desc)
                        if len(clause_toks_pre & (_alt_toks - g_toks_pre)) >= 2:
                            matched_alt_desc = _alt_desc
                            break
                    if matched_alt_desc:
                        g_label = _concise_garment_label(
                            matched_alt_desc, max_words=14 if REF_FIRST_DYNAMIC_WARDROBE else 8
                        )
                    elif resolved_wstate == "partial" and len(clause_toks_pre) >= 2:
                        g_label = ""
            if lock_pre and len(attached_char_refs) >= 2 and g_label:
                garment_bindings[cid_pre] = g_label
            per_char_meta[cid_pre] = (is_head_pre, is_scene_o_pre, lock_pre, g_label, resolved_wstate)

        raw_prompt, _bound_cids = _inject_inline_ref_tags(
            raw_prompt,
            attached_char_refs,
            char_map,
            engine,
            garment_bindings=garment_bindings,
        )
        ref_parts: List[str] = []
        any_outfit_locked = False
        locked_outfit_count = 0
        head_ref_map = char_head_ref_indices or {}
        for idx, (cid, up_name) in enumerate(attached_char_refs, start=1):
            c_obj = char_map.get(cid, {})
            g_noun, _brief, _ = _extract_char_role_and_traits(c_obj)
            tag = f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"
            head_idx = head_ref_map.get(cid)
            head_tag = (
                (f"<image{head_idx}>" if engine == "qwen21" else f"<Picture {head_idx}>")
                if head_idx
                else ""
            )
            is_occluded = _is_character_face_occluded(orig_raw_prompt, cid)
            is_sleeping_char = cid in sleeping_set
            is_head_only_ref, is_scene_outfit_ref, lock_outfit, g_short_label, wear_state_char = per_char_meta.get(
                cid, (False, False, False, "", "full")
            )
            if lock_outfit:
                any_outfit_locked = True
                locked_outfit_count += 1

            sleep_override = (
                "; SLEEPING/UNCONSCIOUS — override open eyes from reference and override upright neck posture: render eyes completely closed with eyelids fully shut, "
                "head resting heavily and flat ON TOP OF the firm pillow/mattress (or slumped heavily against solid backrest if seated) with completely limp relaxed neck (zero lifted head or tense neck) and dead-weight limbs resting solidly ABOVE the solid mattress/seat surface (never sinking or clipping into the bed)"
                if is_sleeping_char
                else ""
            )

            # Mention each tag strictly ONCE per ref_parts entry so Qwen21/MiniMax does not clone duplicate subjects
            if framing_focus == "body_detail":
                bd_cloth = (
                    f", visible garment/sleeve/skirt [{g_short_label}]"
                    if (g_short_label and wear_state_char != "nude")
                    else ""
                )
                ref_parts.append(
                    f"{g_noun} (MACRO BODY DETAIL ONLY — match exact skin tone, hand/limb proportions{bd_cloth}, and distinctive jewelry/fabric cues of {tag} so identity is unmistakably clear; face and head intentionally cropped out of frame)"
                )
            elif framing_focus == "face_ecu":
                if wear_state_char == "nude":
                    ecu_wear = "; completely nude bare skin, ZERO clothing visible"
                elif wear_state_char == "partial" and g_short_label:
                    ecu_tag = "torn/undone" if is_shot_torn else "disheveled"
                    ecu_wear = f"; wearing partially undressed/{ecu_tag} [{g_short_label}]"
                elif wear_state_char == "full" and g_short_label:
                    ecu_wear = f"; CLOTHED in [{g_short_label}] (lock ONLY face, hair, and skin tone from {tag} — do NOT render bare shoulders/chest from reference)"
                else:
                    ecu_wear = ""
                if is_sleeping_char:
                    ref_parts.append(
                        f"{g_noun} (EXTREME CLOSE-UP — SLEEPING/UNCONSCIOUS: keep exact facial identity of {tag} BUT render eyes completely closed and eyelids tightly shut in deep sleep, overriding open eyes from reference{ecu_wear})"
                    )
                else:
                    ref_parts.append(
                        f"{g_noun} (EXTREME CLOSE-UP — match exact eye shape/color, nose profile, lips, and skin texture of {tag}; head turned in three-quarter side profile with eyes directed off-frame to the side{ecu_wear})"
                    )
            elif is_occluded:
                # Occlusion-aware rear ref lock (positive phrasing only for cfg=1.0 models like Qwen21)
                # CRITICAL: `__head_back.png` is a bare-shoulder head-only ref — ALWAYS lock clothing when wear_state_char == 'full'
                # so the model NEVER copies bare shoulders/shirtless back into a clothed peeking/OTS shot!
                outfit_clause = " and exact outfit" if lock_outfit else ""
                if wear_state_char == "full":
                    if g_short_label:
                        occ_wear_clause = (
                            f"; FULLY CLOTHED in [{g_short_label}] covering neck base and shoulders "
                            f"(lock ONLY hair, back of head, ear edge, and neck from {head_tag or tag} — NEVER render bare shoulders or shirtless back from reference)"
                        )
                    else:
                        occ_wear_clause = (
                            f"; FULLY CLOTHED with shirt/collar covering neck base and shoulders "
                            f"(lock ONLY hair and back of head from {head_tag or tag} — NEVER render bare shoulders or shirtless back)"
                        )
                elif wear_state_char == "nude":
                    occ_wear_clause = "; nude bare back and shoulders"
                else:
                    occ_wear_clause = f"; wearing partially undone [{g_short_label}]" if g_short_label else ""
                occ_crop_note = (
                    "; cropped tightly from neck-up and heavily out-of-focus in foreground bokeh (blurred back of head/hair and clothed collar edge only)"
                    if (is_frame_within_frame or is_ots)
                    else ""
                )
                if head_tag:
                    ref_parts.append(
                        f"{g_noun} (single individual seen from behind in rear three-quarter silhouette; match rear hairstyle, back of head, faint edge of ear, and neck silhouette strictly from {head_tag}, and natural body proportions{outfit_clause} from {tag}{occ_wear_clause}{occ_crop_note})"
                    )
                elif is_head_only_ref:
                    ref_parts.append(
                        f"{g_noun} (single individual seen from behind in rear three-quarter silhouette; match rear hairstyle, back of head, faint edge of ear, and neck silhouette strictly from {tag}{occ_wear_clause}{occ_crop_note})"
                    )
                else:
                    ref_parts.append(
                        f"{g_noun} (single individual seen from behind in rear three-quarter silhouette; match hair from behind, back silhouette, natural body proportions{outfit_clause} of {tag}{occ_wear_clause}{occ_crop_note})"
                    )
            elif lock_outfit:
                is_group_c = _is_group_char_obj(c_obj)
                if is_sleeping_char:
                    pose_tail = sleep_override
                elif has_pose_ref:
                    pose_tail = ""
                elif is_front_tv_reaction:
                    pose_tail = "; body, head, and gaze oriented together in the same forward off-frame viewing direction as described"
                elif is_shared_screen_watching:
                    pose_tail = "; body, head, and gaze oriented forward toward the glowing screen ahead"
                elif is_split_screen:
                    pose_tail = "; framed strictly once inside their own single half of the 2-panel vertical split-screen in candid three-quarter profile"
                elif is_unified_gaze_scene:
                    pose_tail = "; head, chin, and eyes aligned strictly along the single unified sightline toward the shared focal subject/target as described (never looking at each other or away)"
                elif is_downward_body_gaze:
                    _char_clause_gz = _extract_char_prompt_clause(orig_raw_prompt, cid)
                    if _char_clause_gz and _DOWNWARD_BODY_GAZE_RE.search(_char_clause_gz):
                        pose_tail = "; head and chin tilted clearly downward with lowered eyelids and eyes angled sharply DOWN toward the described chest/body target (NOT making horizontal eye-to-eye contact)"
                    else:
                        pose_tail = "; body and head angled naturally per the scene action as described"
                elif is_multi_char:
                    pose_tail = "; body and head angled naturally per their described scene action and gaze target"
                else:
                    pose_tail = "; head held level and turned naturally in three-quarter or side profile with eyes directed toward their scene action"
                outfit_tag_note = f" [{g_short_label}]" if g_short_label else ""
                if is_group_c:
                    ref_parts.append(
                        f"group of distinct individuals (match the general age, ethnicity, and clothing style from {tag}{outfit_tag_note} with varied natural faces — NOT cloned identical twins{pose_tail})"
                    )
                elif head_tag:
                    ref_parts.append(
                        f"{g_noun} (single unique individual; lock EXACT face, eyes, nose, lips, skin tone, and hairstyle strictly from {head_tag}, and lock exact outfit/clothing design and natural body proportions from {tag}{outfit_tag_note}{pose_tail})"
                    )
                else:
                    ref_parts.append(
                        f"{g_noun} (single unique individual; keep exact face, hair, skin tone, natural body proportions, AND exact outfit/clothing design from {tag}{outfit_tag_note}{pose_tail})"
                    )
            else:
                is_group_c = _is_group_char_obj(c_obj)
                if is_sleeping_char:
                    pose_tail = sleep_override
                elif has_pose_ref:
                    pose_tail = ""
                elif is_front_tv_reaction:
                    pose_tail = "; body, head, and gaze oriented together in the same forward off-frame viewing direction as described"
                elif is_shared_screen_watching:
                    pose_tail = "; body, head, and gaze oriented forward toward the glowing screen ahead"
                elif is_split_screen:
                    pose_tail = "; framed strictly once inside their own single half of the 2-panel vertical split-screen in candid three-quarter profile"
                elif is_unified_gaze_scene:
                    pose_tail = "; head, chin, and eyes aligned strictly along the single unified sightline toward the shared focal subject/target as described (never looking at each other or away)"
                elif is_downward_body_gaze:
                    _char_clause_gz = _extract_char_prompt_clause(orig_raw_prompt, cid)
                    if _char_clause_gz and _DOWNWARD_BODY_GAZE_RE.search(_char_clause_gz):
                        pose_tail = "; head and chin tilted clearly downward with lowered eyelids and eyes angled sharply DOWN toward the described chest/body target (NOT making horizontal eye-to-eye contact)"
                    else:
                        pose_tail = "; body and head angled naturally per the scene action as described"
                elif is_multi_char:
                    pose_tail = "; body and head angled naturally per their described scene action and gaze target"
                else:
                    pose_tail = "; head turned naturally in three-quarter or side profile with eyes directed toward their scene action"
                if wear_state_char == "nude":
                    wear_directive = "COMPLETELY NUDE — bare skin, ZERO clothing, no shirt, no dress, no skirt, no underwear (override any clothing from reference)"
                elif wear_state_char == "partial" and g_short_label:
                    _shot_lmap = shot.get("clothing_layers") if isinstance(shot.get("clothing_layers"), dict) else {}
                    _c_ld = _shot_lmap.get(cid)
                    _is_fem_r = _is_female_char_obj(c_obj)
                    _c_ltxt = _format_clothing_layers_en(_c_ld, _is_fem_r)
                    _si_r, _sn_r, _ss_r = _compute_unwrap_stage(_c_ld, wear_state_char, _is_fem_r)
                    _st_prefix = f"{_format_unwrap_stage_lock_en(_si_r, _ss_r)}; " if _si_r >= 2 else ""
                    _l_suffix = f"; {_st_prefix}exact layer state: [{_c_ltxt}] (NEVER draw REMOVED/LOWERED garments back on)" if _c_ltxt else ""
                    if _si_r == 2:
                        wear_directive = f"UNDERWEAR ONLY (outer [{g_short_label}] already removed — render plain everyday underwear only; do NOT put outer garment back on){_l_suffix}"
                    elif _si_r == 3 and _ss_r == "topless":
                        wear_directive = f"HALF-NUDE / TOPLESS (bare chest/breasts, top & bra removed; do NOT put top back on){_l_suffix}"
                    elif _si_r == 3 and _ss_r == "bottomless":
                        wear_directive = f"HALF-NUDE / BOTTOMLESS (bare lower body/groin, bottoms & panties removed; do NOT put bottoms/panties back on){_l_suffix}"
                    elif is_shot_torn:
                        wear_directive = f"PARTIALLY UNDRESSED / TORN [{g_short_label}] — torn, unbuttoned, pulled down, or hiked up as described; keep this exact garment color strictly on this character and do NOT restore an intact outfit or swap colors{_l_suffix}"
                    else:
                        wear_directive = f"PARTIALLY UNDRESSED / DISHEVELED [{g_short_label}] — intact unripped fabric worn askew, unbuttoned, slipped off the shoulder, rumpled, lowered, or hiked up as described; keep this exact garment color strictly on this character and do NOT restore a neatly dressed outfit or swap colors{_l_suffix}"
                elif wear_state_char == "partial":
                    _shot_lmap = shot.get("clothing_layers") if isinstance(shot.get("clothing_layers"), dict) else {}
                    _c_ld = _shot_lmap.get(cid)
                    _is_fem_r = _is_female_char_obj(c_obj)
                    _c_ltxt = _format_clothing_layers_en(_c_ld, _is_fem_r)
                    _si_r, _sn_r, _ss_r = _compute_unwrap_stage(_c_ld, wear_state_char, _is_fem_r)
                    _st_prefix = f"{_format_unwrap_stage_lock_en(_si_r, _ss_r)}; " if _si_r >= 2 else ""
                    _l_suffix = f"; {_st_prefix}exact layer state: [{_c_ltxt}] (NEVER draw REMOVED/LOWERED garments back on)" if _c_ltxt else ""
                    if _si_r == 2:
                        wear_directive = f"UNDERWEAR ONLY (outer garments removed; plain underwear only; do NOT put outer clothes back on){_l_suffix}"
                    elif _si_r == 3 and _ss_r == "topless":
                        wear_directive = f"HALF-NUDE / TOPLESS (bare chest/breasts, top & bra removed; do NOT put top back on){_l_suffix}"
                    elif _si_r == 3 and _ss_r == "bottomless":
                        wear_directive = f"HALF-NUDE / BOTTOMLESS (bare lower body/groin, bottoms & panties removed; do NOT put bottoms/panties back on){_l_suffix}"
                    elif is_shot_torn:
                        wear_directive = f"PARTIALLY UNDRESSED / TORN clothing — torn, unbuttoned, pulled down, or hiked up as described; do NOT restore an intact outfit{_l_suffix}"
                    else:
                        wear_directive = f"PARTIALLY UNDRESSED / DISHEVELED clothing — intact unripped fabric worn askew, unbuttoned, slipped off the shoulder, rumpled, lowered, or hiked up as described; do NOT restore a neatly dressed outfit{_l_suffix}"
                elif is_head_only_ref and g_short_label:
                    wear_directive = f"CLOTHED in [{g_short_label}] (lock ONLY face, hair, and skin tone from {tag} — do NOT render bare shoulders/chest from reference)"
                else:
                    wear_directive = "render the exact clothing or undressing state described in the scene prompt"
                if is_group_c:
                    ref_parts.append(
                        f"group of distinct individuals (match the general age, ethnicity, and clothing style from {tag} with varied natural faces — NOT cloned identical twins; {wear_directive}{pose_tail})"
                    )
                else:
                    ref_parts.append(
                        f"{g_noun} (single unique individual; match exact face, hair, and skin tone of {tag}; {wear_directive}{pose_tail})"
                    )

        loc_tag_idx = loc_ref_index if loc_ref_index is not None else (len(attached_char_refs) + 1)
        loc_tag = f"<image{loc_tag_idx}>" if engine == "qwen21" else f"<Picture {loc_tag_idx}>"

        prefix = ""
        if ref_parts:
            if framing_focus == "body_detail":
                prefix += (
                    f"Reference Mapping (tight macro body-detail crop only; face and head cropped out of frame): "
                    f"{'; '.join(ref_parts)}. "
                )
            elif framing_focus == "face_ecu":
                if all_sleeping:
                    prefix += (
                        f"Reference Mapping (extreme close-up sleeping facial crop of a single individual; eyes completely closed): "
                        f"{'; '.join(ref_parts)}. "
                    )
                else:
                    prefix += (
                        f"Reference Mapping (extreme close-up facial-feature crop of a single individual; three-quarter profile with eyes directed off-frame to the side): "
                        f"{'; '.join(ref_parts)}. "
                    )
            elif any_outfit_locked:
                anti_swap_clause = (
                    "; keep each character's clothing strictly on their own body; never swap outfits or hairstyles between characters"
                    if len(attached_char_refs) >= 2
                    else ""
                )
                prefix += (
                    f"Reference Mapping (single-subject character reference for exact face, hair, skin tone, natural build, and consistent outfit design; render ONE continuous candid cinema photograph{anti_swap_clause}): "
                    f"{'; '.join(ref_parts)}. "
                )
            else:
                prefix += (
                    f"Reference Mapping (single-subject identity reference for exact face, hair, skin tone, and natural build; render ONE continuous candid cinema photograph where each referenced person wears only the exact clothing or nudity described in the scene prompt): "
                    f"{'; '.join(ref_parts)}. "
                )
        if has_loc_ref and loc_tag.lower() not in raw_prompt.lower():
            if framing_focus in ("body_detail", "face_ecu"):
                prefix += (
                    f"Background Bokeh & Palette Lock: match only the ambient lighting color temperature and soft out-of-focus "
                    f"background tones from {loc_tag} with extreme shallow macro depth of field. "
                )
            elif framing_focus == "object_atmosphere":
                prefix += (
                    f"Atmospheric Environment & Lighting Reference: match the surface texture, color palette, "
                    f"and lighting mood from {loc_tag} while strictly obeying this shot's camera angle and framing. "
                )
            elif loc_reangled:
                prefix += (
                    f"Re-Angled Environment Plate: {loc_tag} is ALREADY framed from this shot's requested camera angle — "
                    f"match its 3D perspective, horizon line, architectural materials, color palette, and ambient lighting, "
                    f"naturally integrating the character(s) onto its floor/furniture planes with realistic contact shadows. "
                )
            else:
                prefix += (
                    f"Environment Style & Palette Reference ONLY (DO NOT copy the camera angle, horizon line, framing, or exact object placement of {loc_tag}): "
                    f"borrow only the architectural style, materials, color palette, and ambient lighting from {loc_tag}, freely re-rendered from this shot's requested camera viewpoint. "
                )
        elif not has_loc_ref and loc_map:
            loc_obj = loc_map.get(shot.get("location_id") or "")
            if loc_obj:
                loc_light = str(loc_obj.get("lighting_lock_en") or "").strip()
                loc_vis = str(loc_obj.get("visual_prompt_en") or "").strip()
                if framing_focus in ("body_detail", "face_ecu"):
                    if loc_light and loc_light.lower()[:24] not in raw_prompt.lower():
                        prefix += f"Background Bokeh & Lighting Tone: {loc_light}. "
                else:
                    loc_snippet = _strip_directional_layout_terms(loc_vis.split(".")[0].strip()) if loc_vis else ""
                    if is_front_tv_reaction and loc_snippet:
                        loc_snippet = re.sub(
                            r",?\s*(?:with|featuring|including)?\s*(?:a\s+|the\s+)?(?:large\s+|big\s+|giant\s+|glowing\s+|wall-mounted\s+|flat[\s-]?screen\s+){0,3}(?:television|tv|gaming\s+monitor|gaming\s+screen|tv\s+screen|television\s+screen)(?:\s+(?:mounted\s+on\s+the\s+wall|displaying[^,;.]*|showing[^,;.]*|on\s+the\s+wall))?",
                            "",
                            loc_snippet,
                            flags=re.IGNORECASE,
                        ).strip(" ,;")
                    if loc_snippet and loc_snippet.lower()[:28] not in raw_prompt.lower():
                        prefix += f"Setting Continuity (materials & atmosphere ONLY — freely re-frame to this shot's camera angle, do NOT keep the original establishing layout): {loc_snippet}. "
        # Deterministic motorcycle tandem geometry guard (100% positive screen-space X-order for cfg=1.0 Qwen21/MiniMax)
        # Strict guard: ONLY fire when orig_raw_prompt itself explicitly depicts a motorcycle/scooter/moped/pillion/handlebars
        # AND is NOT an enclosed 4-wheel car cabin shot (NEVER trigger on car interiors, beds, sofas, chairs, or parked-bike standing shots).
        moto_guard = ""
        _orig_has_car_cabin = bool(
            re.search(
                r"\b(?:car\s+interior|car\s+cabin|steering\s+wheel|dashboard|windshield|rearview\s+mirror|car\s+door|car\s+window|car\s+seat|sedan\s+interior|inside\s+(?:the\s+|a\s+)?(?:car|sedan|suv|van|taxi))\b",
                orig_raw_prompt,
                re.IGNORECASE,
            )
        )
        if framing_focus == "full_scene" and is_multi_char and _RULE_TRIG_MOTORCYCLE_RE.search(orig_raw_prompt) and not _orig_has_car_cabin:
            if not re.search(
                r"\b(?:standing\s+(?:beside|next\s+to|near|by)|walking\s+past|leaning\s+against|parked\s+motorcycle\s+behind)\b",
                orig_raw_prompt,
                re.IGNORECASE,
            ):
                bike_moves_left = bool(
                    re.search(
                        r"\b(?:moving\s+(?:right[\s-]to[\s-]left|to\s+the\s+left|leftward)|"
                        r"(?:motorcycle|motorbike|scooter|bike|headlight)\s+(?:is\s+|was\s+)?(?:heading|riding|moving|pointing|shining|facing)\s+(?:to\s+the\s+)?left)\b",
                        orig_raw_prompt,
                        re.IGNORECASE,
                    )
                )
                is_sidesaddle_moto = bool(re.search(r"\b(?:sidesaddle|side[- ]saddle)\b", orig_raw_prompt, re.IGNORECASE))
                if bike_moves_left:
                    if is_sidesaddle_moto:
                        moto_guard = (
                            "Motorcycle Geometry Lock (ONLY 2 people on the motorcycle: 1 rider in front, 1 passenger behind): lateral 90-degree side profile moving RIGHT-TO-LEFT, strict left-to-right order: "
                            "front wheel and glowing headlight pointing LEFT on the far left; "
                            "the 1 rider seated at the FRONT-LEFT seat closest to the handlebars facing LEFT with both hands gripping the handlebars; "
                            "the 1 passenger seated on the separate REAR-RIGHT seat directly behind the rider's back (tail light right behind the passenger with open empty air behind it), "
                            "torso facing straight outward toward the camera side with both legs hanging neatly straight down together beside the rear tire. "
                        )
                    else:
                        moto_guard = (
                            "Motorcycle Geometry Lock (ONLY 2 people on the motorcycle: 1 rider in front, 1 passenger behind): lateral 90-degree side profile moving RIGHT-TO-LEFT, strict left-to-right order: "
                            "front wheel and glowing headlight on the far left; "
                            "the 1 rider at the FRONT-LEFT seat facing LEFT gripping the handlebars; "
                            "the 1 passenger directly behind the rider's back on the REAR-RIGHT seat facing LEFT toward the rider's back, tail light right behind the passenger with open empty air behind it. "
                        )
                else:
                    if is_sidesaddle_moto:
                        moto_guard = (
                            "Motorcycle Geometry Lock (ONLY 2 people on the motorcycle: 1 passenger behind, 1 rider in front): lateral 90-degree side profile moving LEFT-TO-RIGHT, strict left-to-right order: "
                            "open empty night behind the tail light on the far left; "
                            "the 1 passenger seated on the separate REAR-LEFT seat directly behind the rider's back, "
                            "torso facing straight outward toward the camera side with both legs hanging neatly straight down together beside the rear tire; "
                            "the 1 rider seated at the FRONT-RIGHT seat closest to the handlebars facing RIGHT with both hands gripping the handlebars; "
                            "front wheel and glowing headlight pointing RIGHT on the far right. "
                        )
                    else:
                        moto_guard = (
                            "Motorcycle Geometry Lock (ONLY 2 people on the motorcycle: 1 passenger behind, 1 rider in front): lateral 90-degree side profile moving LEFT-TO-RIGHT, strict left-to-right order: "
                            "open empty night behind the tail light on the far left; "
                            "the 1 passenger directly behind the rider's back on the REAR-LEFT seat facing RIGHT toward the rider's back; "
                            "the 1 rider at the FRONT-RIGHT seat facing RIGHT gripping the handlebars; "
                            "front wheel and glowing headlight on the far right. "
                        )

        if has_pose_ref:
            pose_tag = f"<image{pose_ref_index}>" if engine == "qwen21" else f"<Picture {pose_ref_index}>"
            ref_kind = "depth map pose reference" if pose_ref_mode == "depth" else "3D pose mannequin reference"
            char_tag_list = [
                (f"<image{i}>" if engine == "qwen21" else f"<Picture {i}>")
                for i in range(1, len(attached_char_refs) + 1)
            ]
            char_tags_str = ", ".join(char_tag_list) if char_tag_list else "the described real subject(s)"
            all_outfits_locked = bool(attached_char_refs) and locked_outfit_count == len(attached_char_refs)
            if all_outfits_locked:
                pose_preserve_clause = "strictly preserving their face, hair, skin tone, and outfit"
            elif not any_outfit_locked:
                pose_preserve_clause = (
                    "strictly preserving ONLY their face, hair, skin tone, and natural build "
                    "(DO NOT copy intact clothing from any reference image — strictly render the exact nudity, torn, opened, or partially-undressed clothing state described in the scene prompt)"
                )
            else:
                pose_preserve_clause = (
                    "strictly preserving their face, hair, skin tone, and natural build while strictly obeying each character's exact clothing, torn/opened, or nudity state described in the scene prompt "
                    "(never force intact reference outfits onto undressed or torn-clothed characters)"
                )
            pose_lead = (
                f"Pose Transfer Lock (HIGHEST PRIORITY — override any conflicting posture, stance, or camera angle in the scene text): "
                f"Show the exact same real person(s) from {char_tags_str}, {pose_preserve_clause}, "
                f"adopting the EXACT body pose, torso lean, head tilt, limb placement, framing, and camera angle shown in the {ref_kind} {pose_tag}. "
                f"Completely replace the blank reference figure(s) in {pose_tag} with real living person(s) inside the described scene; "
                f"do NOT render mannequins, line art, clay figures, or a depth map. "
            )
            combined = f"{pose_lead}{headcount_prefix}{prefix}{extra_chars_note}{style_snippet}{raw_prompt} {candid_tail}"
        else:
            # Place framing_prefix FIRST so Qwen-Image-2.1 prioritizes exact camera angle / zoom over reference framing
            combined = f"{framing_prefix}{moto_guard}{headcount_prefix}{prefix}{extra_chars_note}{style_snippet}{raw_prompt} {candid_tail}"
    else:
        raw_prompt, _ = _inject_inline_ref_tags(raw_prompt, [], char_map, engine)
        anchors = [
            _extract_char_role_and_traits(char_map[cid])[1]
            for cid in active_cids
            if cid in char_map and char_map[cid].get("visual_anchor_en")
        ]
        anchor_prefix = ("Characters: " + "; ".join(anchors) + ". ") if anchors else ""
        combined = f"{headcount_prefix}{framing_prefix}{style_snippet}{anchor_prefix}{raw_prompt} {candid_tail}"

    if lighting and lighting.lower()[:28] not in combined.lower():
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
    two_pass_loc_reangle = bool(getattr(args, "two_pass_location_reangle", False))
    force = bool(getattr(args, "force", False))
    auto_disconnect = bool(getattr(args, "auto_disconnect", False))

    engine, caps = resolve_image_engine(req_engine, visual_style, comfy_url, flux_url)
    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)
    default_ethnicity = _infer_bible_default_ethnicity(bible)

    unet_name = select_minimax_unet(caps["unets"])
    clip_name = select_qwen_clip(caps["clips"])
    has_turbo = "chatrlabs-omni-turbo-8step-fp32.safetensors" in caps["loras"] or not caps["loras"]
    has_mystic = "MysticXXX_MMH3-V4.safetensors" in caps["loras"]

    char_map = {c["id"]: c for c in (bible.get("characters") or []) if c.get("id")}
    loc_map = {l["id"]: l for l in (bible.get("locations") or []) if l.get("id")}
    scene_outfits_lookup: Dict[str, Dict[str, Any]] = {}
    for _so in (sb.get("scene_outfits") or []):
        if isinstance(_so, dict) and _so.get("outfit_id"):
            scene_outfits_lookup[sanitize_slug(str(_so["outfit_id"]), fallback_prefix="outfit")] = _so

    flux_session: Optional[requests.Session] = None
    local_model = ""
    use_local_qwen_comfy = False
    use_local_tela_minimax = False
    local_clip_name = ""
    local_use_turbo = False
    local_steps = 8
    if engine == "local_flux":
        req_local_model = getattr(args, "local_model", None) or proj.get("local_model")
        (
            flux_session,
            local_model,
            use_local_qwen_comfy,
            local_clip_name,
            local_use_turbo,
            local_steps,
            use_local_tela_minimax,
        ) = _resolve_local_pc_backend(flux_url, flux_password, req_local_model)
        if use_local_qwen_comfy:
            print(
                f"[LocalPC:Qwen21] Using {local_model} + {local_clip_name} "
                f"(turbo_lora={local_use_turbo}, steps={local_steps}, multi_ref=ON, cache=cpu) via {DEFAULT_LOCAL_COMFY_URL}"
            )
        elif use_local_tela_minimax:
            print(
                f"[LocalPC:TelaMiniMax] Using {local_model} "
                f"(Tela 2K, steps={local_steps}, cfg=1.0, sampler=euler, multi_ref=ON) via {flux_url}/api/generate"
            )
        else:
            print(f"[LocalPC:Hub] Using model={local_model} via {flux_url}/api/generate")

    if use_local_tela_minimax:
        w, h = TELA_MINIMAX_ASPECT_PRESETS.get(aspect, (2560, 1440))
    else:
        w, h = (FLUX_ASPECT_PRESETS if engine == "local_flux" else PANEL_ASPECT_PRESETS).get(aspect, (1536, 864))

    use_local_hub_native_ref = (
        engine == "local_flux"
        and not use_local_qwen_comfy
        and not use_local_tela_minimax
        and is_local_native_ref_model_name(local_model)
    )

    active_comfy_url = DEFAULT_LOCAL_COMFY_URL if use_local_qwen_comfy else comfy_url
    active_sidecar_url = None if use_local_qwen_comfy else sidecar_url
    prompt_engine = (
        "qwen21"
        if use_local_qwen_comfy
        else (
            "minimax_h3"
            if use_local_tela_minimax
            else (
                "qwen21"
                if (use_local_hub_native_ref and is_qwen21_model_name(local_model))
                else engine
            )
        )
    )
    has_multi_ref_backend = (engine != "local_flux") or use_local_qwen_comfy or use_local_tela_minimax
    uploaded_cache: Dict[str, str] = {}

    print(f"[Phase 2B: GenPanels] Engine={engine}, Aspect={aspect} ({w}x{h}), LocationRef={use_loc_ref}")

    rendered_count = 0
    rendered_colab = 0
    shots: List[Dict[str, Any]] = sb.get("shots") or []
    sleeping_map = infer_sleeping_chars_across_shots(shots, char_map)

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

        # Collect character refs (focal-first) + optional Dual-Ref head_busts + optional location ref (max 7 total)
        # In 4+ group shots, cap image refs to focal characters so edit_resolution stays sharp and rear/background
        # characters render naturally via text descriptions instead of being forced to stare at the camera.
        attached_char_refs: List[Tuple[str, str]] = []
        char_ref_kinds: List[str] = []
        char_head_ref_indices: Dict[str, int] = {}
        ref_names_for_graph: List[str] = []
        ref_paths_for_tela: List[Path] = []
        native_hub_ref_paths: List[Path] = []
        text_only_char_names: List[str] = []
        loc_ref_index: Optional[int] = None

        def _attach_ref_file(cache_key: str, file_path: Path) -> str:
            if use_local_tela_minimax:
                ref_paths_for_tela.append(file_path)
                ref_names_for_graph.append(file_path.name)
                return file_path.name
            if cache_key not in uploaded_cache:
                uploaded_cache[cache_key] = upload_image_to_comfy(active_comfy_url, file_path)
            up_n = uploaded_cache[cache_key]
            ref_names_for_graph.append(up_n)
            return up_n

        framing_focus = infer_framing_focus(shot)
        raw_kp = str(shot.get("keyframe_prompt_en") or "")
        is_peek_shot = _is_concealed_peeking_shot(shot, raw_kp)
        effective_cids = list(shot.get("character_ids") or [])
        if framing_focus != "object_atmosphere":
            for m_cid in re.findall(r"\[(char_[a-z0-9_]+)\]", raw_kp, re.IGNORECASE):
                if m_cid in char_map and m_cid not in effective_cids:
                    effective_cids.append(m_cid)

        # Read pose ref intent early so we can reserve 1 ref slot if a pose is selected
        pose_ref_mode = str(shot.get("pose_ref_mode") or "image").strip().lower()
        pose_id_val = str(shot.get("pose_id") or "").strip()

        if has_multi_ref_backend:
            if framing_focus != "object_atmosphere":
                is_large_group = len(effective_cids) >= 4
                group_char_cap = (2 if use_local_qwen_comfy else 3) if is_large_group else MAX_CHARACTER_REFS
                occluded_map = {cid: _is_character_face_occluded(raw_kp, cid) for cid in effective_cids[:MAX_SHOT_CHARACTERS]}
                # Order focal (non-occluded) characters before rear-view / occluded characters
                ordered_cids = sorted(
                    effective_cids[:MAX_SHOT_CHARACTERS],
                    key=lambda c: (1 if occluded_map.get(c, False) else 0),
                )
                for cid in ordered_cids:
                    c_obj = char_map.get(cid)
                    if not c_obj:
                        continue
                    is_occ = occluded_map.get(cid, False)
                    if (
                        c_obj.get("skip_ref")
                        or len(attached_char_refs) >= group_char_cap
                        or (is_large_group and is_occ)
                    ):
                        text_only_char_names.append(str(c_obj.get("name") or cid))
                        continue
                    use_outfit_ref = _is_shot_using_default_outfit(raw_kp, c_obj, cid, shot=shot)
                    is_char_disrupted = _is_char_undressed_or_disrupted(raw_kp, cid, shot=shot)

                    # Auto-generate missing scene-specific outfit ref on-the-fly if declared in storyboard.scene_outfits
                    if (
                        framing_focus == "full_scene"
                        and not is_char_disrupted
                        and isinstance(shot.get("wardrobe"), dict)
                        and cid in shot["wardrobe"]
                        and prompt_engine in ("qwen21", "minimax_h3")
                        and (active_comfy_url or use_local_tela_minimax)
                    ):
                        base_oid, w_state = parse_wardrobe_entry(str(shot["wardrobe"].get(cid) or ""))
                        if base_oid and w_state == "full":
                            oid_norm = sanitize_slug(base_oid, fallback_prefix=f"{cid}_outfit")
                            outfit_ref_path = project_dir / "bible" / "outfits" / f"{oid_norm}.png"
                            if not (outfit_ref_path.is_file() and outfit_ref_path.stat().st_size > 5000):
                                o_meta = next(
                                    (
                                        o for o in (sb.get("scene_outfits") or [])
                                        if isinstance(o, dict) and sanitize_slug(str(o.get("outfit_id") or ""), fallback_prefix="outfit") == oid_norm
                                    ),
                                    None,
                                )
                                if o_meta and o_meta.get("outfit_prompt_en"):
                                    head_bust_p = project_dir / "bible" / "refs" / f"{cid}__head_bust.png"
                                    head_ref_for_o: List[str] = []
                                    head_ref_paths_for_o: List[Path] = []
                                    if head_bust_p.is_file() and head_bust_p.stat().st_size > 5000:
                                        if use_local_tela_minimax:
                                            head_ref_paths_for_o = [head_bust_p]
                                        else:
                                            hb_key = f"char_file:{head_bust_p.name}"
                                            if hb_key not in uploaded_cache:
                                                uploaded_cache[hb_key] = upload_image_to_comfy(active_comfy_url, head_bust_p)
                                            head_ref_for_o = [uploaded_cache[hb_key]]
                                    o_prompt, o_bg = build_character_master_ref_prompt(
                                        c_obj,
                                        visual_style,
                                        manga_sub,
                                        engine=prompt_engine,
                                        has_head_ref=bool(head_ref_for_o or head_ref_paths_for_o),
                                        outfit_override_en=str(o_meta["outfit_prompt_en"]),
                                        default_ethnicity=default_ethnicity,
                                    )
                                    neg_o = (
                                        "multiple people, duplicate person, twin, collage, split screen, character sheet, turnaround sheet, "
                                        "blurry, deformed face, deformed anatomy, extra limbs, extra fingers, text, labels, watermark, borders"
                                    )
                                    print(
                                        f"  [Auto-OutfitRef] Generating missing scene outfit ref {oid_norm} "
                                        f"({c_obj.get('name')}: {o_meta.get('label_th', '')}) [backdrop: {o_bg}]..."
                                    )
                                    outfit_ref_path.parent.mkdir(parents=True, exist_ok=True)
                                    seed_o = int(time.time() * 1000) % 2147483647
                                    if use_local_tela_minimax:
                                        generate_image_with_local_flux(
                                            flux_url=flux_url,
                                            full_prompt=o_prompt,
                                            negative_prompt=neg_o,
                                            width=TELA_MINIMAX_PORTRAIT_REF_SIZE[0],
                                            height=TELA_MINIMAX_PORTRAIT_REF_SIZE[1],
                                            out_path=outfit_ref_path,
                                            flux_password=flux_password,
                                            session=flux_session,
                                            steps=local_steps,
                                            cfg=1.0,
                                            model_name=local_model,
                                            sampler_name="euler",
                                            ref_image_paths=head_ref_paths_for_o or None,
                                            label=f"auto outfit {oid_norm}",
                                        )
                                    elif prompt_engine == "qwen21":
                                        wf_o = build_qwen21_image_workflow(
                                            prompt=o_prompt,
                                            negative_prompt=neg_o,
                                            width=768 if use_local_qwen_comfy else 896,
                                            height=1152 if use_local_qwen_comfy else 1344,
                                            clip_name=local_clip_name if use_local_qwen_comfy else clip_name,
                                            seed=seed_o,
                                            prefix=f"Novel_Outfit_{oid_norm}",
                                            use_turbo_lora=local_use_turbo if use_local_qwen_comfy else has_turbo,
                                            unet_name=local_model if use_local_qwen_comfy else DEFAULT_LOCAL_MODEL,
                                            cache_device="cpu" if use_local_qwen_comfy else "auto",
                                            low_vram=use_local_qwen_comfy,
                                            steps=local_steps if use_local_qwen_comfy else 8,
                                            ref_images=head_ref_for_o or None,
                                        )
                                        comfy_submit_and_download(
                                            active_comfy_url,
                                            active_sidecar_url,
                                            wf_o,
                                            outfit_ref_path,
                                            timeout_sec=480 if use_local_qwen_comfy else 360,
                                        )
                                    else:
                                        wf_o = build_minimax_image_workflow(
                                            prompt=o_prompt,
                                            width=896,
                                            height=1344,
                                            unet_name=unet_name,
                                            seed=seed_o,
                                            prefix=f"Novel_Outfit_{oid_norm}",
                                            use_nsfw_lora=False,
                                            ref_images=head_ref_for_o or None,
                                        )
                                        comfy_submit_and_download(
                                            active_comfy_url,
                                            active_sidecar_url,
                                            wf_o,
                                            outfit_ref_path,
                                            timeout_sec=360,
                                        )

                    ref_file = resolve_character_ref_for_shot(
                        project_dir,
                        c_obj,
                        framing_focus=framing_focus,
                        face_occluded=is_occ,
                        use_outfit_ref=use_outfit_ref,
                        shot=shot,
                        raw_prompt=raw_kp,
                        prefer_head_back_only=False,
                    )
                    if ref_file and ref_file.is_file():
                        if "__head_back" in ref_file.name:
                            print(f"  [Rear-Ref] Shot #{sid:03d} using rear head ref {ref_file.name} for occluded observer {c_obj.get('name') or cid}")
                        if ref_file.parent.name == "outfits":
                            r_kind = "scene_outfit"
                        elif any(s in ref_file.name for s in ("__head_bust", "__head_side", "__head_back", "__single_head")):
                            r_kind = "head_bust"
                        elif "__single_body" in ref_file.name or "__single_back" in ref_file.name:
                            r_kind = "legacy_crop"
                        else:
                            r_kind = "default_outfit"
                        up_name = _attach_ref_file(f"char_file:{ref_file.name}", ref_file)
                        attached_char_refs.append((cid, up_name))
                        char_ref_kinds.append(r_kind)
                    else:
                        text_only_char_names.append(str(c_obj.get("name") or cid))

                # Dual-Ref Attachment: attach dedicated head refs alongside outfit refs (within MAX_TOTAL_REFS, reserving loc/pose slots).
                # - Dedicated `__head_back.png` for occluded/rear-view characters runs even in 3+ char scenes (e.g. 1 observer watching 2 people).
                # - Front/side `__head_bust.png`/`__head_side.png` runs for 1-2 focal characters to keep prompt attention crisp.
                if (
                    framing_focus == "full_scene"
                    and prompt_engine in ("qwen21", "minimax_h3")
                    and (active_comfy_url or use_local_tela_minimax)
                    and len(attached_char_refs) >= 1
                ):
                    reserve_loc = 1 if (use_loc_ref and should_attach_location_ref(shot, framing_focus=framing_focus)[0]) else 0
                    reserve_pose = 1 if pose_id_val else 0
                    dual_ref_cap = MAX_TOTAL_REFS - reserve_loc - reserve_pose
                    allow_front_dual = len(attached_char_refs) <= 2
                    for idx_c, (cid, _up_n) in enumerate(attached_char_refs):
                        if len(ref_names_for_graph) >= dual_ref_cap:
                            break
                        if char_ref_kinds[idx_c] not in ("default_outfit", "scene_outfit"):
                            continue
                        is_occ_c = occluded_map.get(cid, False)
                        if is_occ_c:
                            # Back-of-head ref disabled (bare-shoulder bleed); rear/OTS shots use clothed full-body/outfit ref only
                            continue
                        if not allow_front_dual:
                            continue
                        ang_c = _detect_character_head_angle(raw_kp, cid, shot=shot)
                        hb_path = _resolve_character_head_angle_path(project_dir, cid, angle=ang_c)
                        if hb_path is not None and hb_path.is_file() and hb_path.stat().st_size > 5000:
                            _attach_ref_file(f"char_file:{hb_path.name}", hb_path)
                            char_head_ref_indices[cid] = len(ref_names_for_graph)

            loc_ref_cap = MAX_TOTAL_REFS - (1 if pose_id_val else 0)

            has_loc_ref = False
            loc_reangled = False
            loc_skip_reason = ""
            if use_loc_ref and len(ref_names_for_graph) < loc_ref_cap:
                attach_loc, loc_reason = should_attach_location_ref(shot, framing_focus=framing_focus)
                lid = shot.get("location_id") or ""
                l_obj = loc_map.get(lid)
                l_rel = (l_obj.get("ref_image_rel") if l_obj else None) or f"bible/locations/{lid}.png"
                l_file = project_dir / l_rel if l_obj else None

                if attach_loc:
                    if l_file and l_file.is_file():
                        _attach_ref_file(f"loc:{lid}", l_file)
                        loc_ref_index = len(ref_names_for_graph)
                        has_loc_ref = True
                elif two_pass_loc_reangle and l_obj and l_file and l_file.is_file() and (active_comfy_url or use_local_tela_minimax):
                    angle_key = classify_camera_angle_key(shot, framing_focus=framing_focus)
                    if angle_key:
                        angle_dir = project_dir / "bible" / "locations" / "angles"
                        angle_file = angle_dir / f"{sanitize_slug(lid, fallback_prefix='loc')}__{angle_key}.png"
                        try:
                            if not (angle_file.is_file() and angle_file.stat().st_size > 5000):
                                reangle_prompt = build_location_reangle_prompt(
                                    loc_obj=l_obj,
                                    angle_key=angle_key,
                                    style_dir=style_dir,
                                    engine=prompt_engine,
                                    shot=shot,
                                )
                                neg_loc = (
                                    "people, person, human, man, woman, boy, girl, character, crowd, silhouette, "
                                    "blurry, distorted perspective, watermark, text, border, split screen, collage"
                                )
                                print(
                                    f"  [2-Pass Loc] Pass 1: Generating empty re-angled plate "
                                    f"{lid} [{angle_key}] -> {angle_file.name}..."
                                )
                                angle_dir.mkdir(parents=True, exist_ok=True)
                                seed_loc = int(time.time() * 1000 + sid * 31) % 2147483647
                                if use_local_tela_minimax:
                                    generate_image_with_local_flux(
                                        flux_url=flux_url,
                                        full_prompt=reangle_prompt,
                                        negative_prompt=neg_loc,
                                        width=w,
                                        height=h,
                                        out_path=angle_file,
                                        flux_password=flux_password,
                                        session=flux_session,
                                        steps=local_steps,
                                        cfg=1.0,
                                        model_name=local_model,
                                        sampler_name="euler",
                                        ref_image_paths=[l_file],
                                        label=f"re-angle loc {lid} [{angle_key}]",
                                    )
                                elif prompt_engine == "qwen21":
                                    base_cache_key = f"loc:{lid}"
                                    if base_cache_key not in uploaded_cache:
                                        uploaded_cache[base_cache_key] = upload_image_to_comfy(active_comfy_url, l_file)
                                    wf_loc = build_qwen21_image_workflow(
                                        prompt=reangle_prompt,
                                        negative_prompt=neg_loc,
                                        width=w,
                                        height=h,
                                        clip_name=local_clip_name if use_local_qwen_comfy else clip_name,
                                        seed=seed_loc,
                                        prefix=f"Novel_LocAngle_{lid}_{angle_key}",
                                        ref_images=[uploaded_cache[base_cache_key]],
                                        use_turbo_lora=local_use_turbo if use_local_qwen_comfy else has_turbo,
                                        unet_name=local_model if use_local_qwen_comfy else DEFAULT_LOCAL_MODEL,
                                        cache_device="cpu" if use_local_qwen_comfy else "auto",
                                        low_vram=use_local_qwen_comfy,
                                        steps=local_steps if use_local_qwen_comfy else 8,
                                    )
                                    comfy_submit_and_download(
                                        active_comfy_url,
                                        active_sidecar_url,
                                        wf_loc,
                                        angle_file,
                                        timeout_sec=480 if use_local_qwen_comfy else 360,
                                    )
                                else:
                                    base_cache_key = f"loc:{lid}"
                                    if base_cache_key not in uploaded_cache:
                                        uploaded_cache[base_cache_key] = upload_image_to_comfy(active_comfy_url, l_file)
                                    wf_loc = build_minimax_image_workflow(
                                        prompt=reangle_prompt,
                                        width=w,
                                        height=h,
                                        unet_name=unet_name,
                                        seed=seed_loc,
                                        prefix=f"Novel_LocAngle_{lid}_{angle_key}",
                                        ref_images=[uploaded_cache[base_cache_key]],
                                        use_nsfw_lora=False,
                                    )
                                    comfy_submit_and_download(
                                        active_comfy_url,
                                        active_sidecar_url,
                                        wf_loc,
                                        angle_file,
                                        timeout_sec=360,
                                    )
                            else:
                                print(f"  [2-Pass Loc] Reusing cached plate: {angle_file.name}")

                            if angle_file.is_file() and angle_file.stat().st_size > 5000:
                                _attach_ref_file(f"loc_angle:{angle_file.name}", angle_file)
                                loc_ref_index = len(ref_names_for_graph)
                                has_loc_ref = True
                                loc_reangled = True
                            else:
                                loc_skip_reason = f"{loc_reason} (2-pass plate empty)"
                        except Exception as exc:
                            print(f"  [2-Pass Loc Warn] Pass 1 failed for {lid} [{angle_key}]: {exc} -> falling back to text-only")
                            loc_skip_reason = f"{loc_reason} (2-pass fallback)"
                    else:
                        loc_skip_reason = loc_reason
                else:
                    loc_skip_reason = loc_reason
        else:
            has_loc_ref = False
            loc_reangled = False
            loc_skip_reason = ""
            if use_local_hub_native_ref and framing_focus != "object_atmosphere":
                occluded_map_hub = {
                    cid: _is_character_face_occluded(raw_kp, cid)
                    for cid in effective_cids[:MAX_SHOT_CHARACTERS]
                }
                ordered_cids_hub = sorted(
                    effective_cids[:MAX_SHOT_CHARACTERS],
                    key=lambda c: (1 if occluded_map_hub.get(c, False) else 0),
                )
                for cid in ordered_cids_hub:
                    if len(native_hub_ref_paths) >= 2:
                        break
                    c_obj = char_map.get(cid)
                    if not c_obj or c_obj.get("skip_ref"):
                        continue
                    is_occ = occluded_map_hub.get(cid, False)
                    use_outfit_ref = _is_shot_using_default_outfit(raw_kp, c_obj, cid, shot=shot)
                    ref_file = resolve_character_ref_for_shot(
                        project_dir,
                        c_obj,
                        framing_focus=framing_focus,
                        face_occluded=is_occ,
                        use_outfit_ref=use_outfit_ref,
                        shot=shot,
                        raw_prompt=raw_kp,
                        prefer_head_back_only=False,
                    )
                    if ref_file and ref_file.is_file():
                        native_hub_ref_paths.append(ref_file)
                        ref_names_for_graph.append(ref_file.name)
                        if ref_file.parent.name == "outfits":
                            r_kind = "scene_outfit"
                        elif any(s in ref_file.name for s in ("__head_bust", "__head_side", "__head_back", "__single_head")):
                            r_kind = "head_bust"
                        elif "__single_body" in ref_file.name or "__single_back" in ref_file.name:
                            r_kind = "legacy_crop"
                        else:
                            r_kind = "default_outfit"
                        attached_char_refs.append((cid, ref_file.name))
                        char_ref_kinds.append(r_kind)

        # Optional Pose / Depth Reference Conditioning (from Pose Library)
        pose_ref_index = 0
        if pose_id_val:
            if not (active_comfy_url or use_local_tela_minimax):
                print(
                    f"  [Pose Warn] Shot #{sid:03d} pose_id={pose_id_val} skipped "
                    f"(engine '{engine}' has no multi-ref endpoint active)"
                )
            elif len(ref_names_for_graph) >= MAX_TOTAL_REFS:
                print(
                    f"  [Pose Warn] Shot #{sid:03d} pose_id={pose_id_val} skipped "
                    f"(ref limit {MAX_TOTAL_REFS} already reached with {len(ref_names_for_graph)} refs)"
                )
            else:
                pose_lib_dir = Path(
                    os.environ.get("POSE_LIBRARY_DIR")
                    or r"C:\Users\Administrator\comfyui-flux2-dashboard\data\pose_library"
                )
                rel_img = str(shot.get("pose_image_rel") or f"img/{pose_id_val}.png").replace("/", os.sep)
                rel_depth = str(shot.get("pose_depth_rel") or f"img/depth/{pose_id_val}.png").replace("/", os.sep)
                cand_path = pose_lib_dir / (rel_depth if pose_ref_mode == "depth" else rel_img)
                if not cand_path.is_file() and pose_ref_mode == "depth":
                    print(
                        f"  [Pose Warn] Shot #{sid:03d} depth file missing ({cand_path}), "
                        f"falling back to mannequin image"
                    )
                    cand_path = pose_lib_dir / rel_img
                    pose_ref_mode = "image"
                if cand_path.is_file():
                    _attach_ref_file(f"pose:{pose_id_val}:{pose_ref_mode}", cand_path)
                    pose_ref_index = len(ref_names_for_graph)
                else:
                    print(
                        f"  [Pose Warn] Shot #{sid:03d} pose_id={pose_id_val} skipped "
                        f"(file not found: {cand_path})"
                    )

        shot_sleeping_cids = sleeping_map.get(sid, set())
        if len((shot.get("keyframe_prompt_en") or "").strip()) < 35:
            print(f"  [Warn] Shot #{sid:03d} had empty/short keyframe_prompt_en -> synthesizing fallback scene prompt")
        else:
            pre_issues = audit_shot_physics(
                shot,
                valid_char_ids=set(char_map.keys()),
                sleeping_char_ids=shot_sleeping_cids,
                char_map=char_map,
            )
            if pre_issues:
                codes = ", ".join(code for code, _ in pre_issues[:4])
                print(f"  [Physics Warn] Shot #{sid:03d} flagged before render: {codes}")

        prompt = build_panel_prompt_with_refs(
            engine=prompt_engine,
            shot=shot,
            char_map=char_map,
            style_dir=style_dir,
            attached_char_refs=attached_char_refs,
            has_loc_ref=has_loc_ref,
            intensity=intensity,
            loc_map=loc_map,
            visual_style=visual_style,
            sleeping_char_ids=shot_sleeping_cids,
            loc_reangled=loc_reangled,
            pose_ref_index=pose_ref_index,
            pose_ref_mode=pose_ref_mode,
            char_ref_kinds=char_ref_kinds,
            char_head_ref_indices=char_head_ref_indices,
            loc_ref_index=loc_ref_index,
            scene_outfits_map=scene_outfits_lookup,
            default_ethnicity=default_ethnicity,
        )
        is_split_screen_neg_shot = _is_split_screen_shot(shot)
        neg = (
            shot.get("negative_prompt_en")
            or "blurry, deformed anatomy, bad proportions, disproportionate body scale, fused limbs, extra limbs, extra fingers, watermark, text"
        )
        if is_split_screen_neg_shot:
            neg = _strip_split_screen_from_negative(neg)
            base_sheet_terms = (
                "looking at camera",
                "eye contact with viewer",
                "staring at lens",
                "posing for camera",
                "character sheet",
                "turnaround sheet",
                "both characters in same room",
                "standing together in same room",
                "3-panel",
                "4-panel",
                "triptych",
                "quad split",
                "comic strip",
                "panel grid",
                "collage",
                "3 people",
                "4 people",
                "duplicate character",
                "cloned head",
                "repeated person",
            )
        else:
            base_sheet_terms = (
                "looking at camera",
                "eye contact with viewer",
                "staring at lens",
                "posing for camera",
                "character sheet",
                "turnaround sheet",
                "split screen",
                "multi-panel",
                "collage",
                "detached hand",
                "disembodied hand",
                "floating hand",
                "extra arm",
            )
        anti_candid_and_sheet_terms = [
            t
            for t in base_sheet_terms
            if t not in neg.lower()
        ]
        if anti_candid_and_sheet_terms:
            neg = f"{neg.rstrip(', ')}, {', '.join(anti_candid_and_sheet_terms)}"
        if (
            default_ethnicity.lower() == "thai"
            and _CROWDED_EXTRAS_RE.search(raw_kp)
            and _shot_allows_default_ethnicity_for_extras(
                default_ethnicity,
                f"{shot.get('thai_story_beat') or ''} {shot.get('dialogue_or_narration_th') or ''} {raw_kp}",
            )
        ):
            foreign_extras_neg = [
                t
                for t in ("caucasian bystanders", "western crowd", "european extras")
                if t not in neg.lower()
            ]
            if foreign_extras_neg:
                neg = f"{neg.rstrip(', ')}, {', '.join(foreign_extras_neg)}"
        _neg_downward_gaze_probe = f"{shot.get('thai_story_beat') or ''} {shot.get('dialogue_or_narration_th') or ''} {shot.get('keyframe_prompt_en') or ''}"
        if (
            not is_split_screen_neg_shot
            and re.search(
                r"จดจ้อง[^.\n]{0,25}(?:ทรวงอก|หน้าอก|เนินอก|อก|เรือนร่าง|ต้นขา|สะโพก)|"
                r"มอง(?:ลง)?(?:ที่|ไปที่|ยัง)?(?:ทรวงอก|หน้าอก|เนินอก|อก|ต้นขา|สะโพก)|"
                r"\b(?:eyes?|gaze)\s+(?:are\s+|is\s+)?(?:fixed|locked|glued|directed|lowered|dropped)\s+(?:(?:intensely|hungrily|lustfully|greedily|down(?:ward)?|sharply)\s+){0,3}(?:on|at|toward|to)\s+(?:her|his)\s+(?:bust|chest|breasts?|cleavage|neckline|bosom)\b",
                _neg_downward_gaze_probe,
                re.IGNORECASE,
            )
        ):
            downward_gaze_neg = [
                t
                for t in ("eye-to-eye contact", "mutual eye contact", "looking into each other's eyes")
                if t not in neg.lower()
            ]
            if downward_gaze_neg:
                neg = f"{neg.rstrip(', ')}, {', '.join(downward_gaze_neg)}"
        # Anti-bare-shoulder bleed when a clothed occluded/rear observer uses bare-shoulder `__head_back.png`
        _has_clothed_rear_head_ref = False
        _shot_wmap_neg = shot.get("wardrobe") if isinstance(shot.get("wardrobe"), dict) else {}
        for _cid_n, _up_n in attached_char_refs:
            if occluded_map.get(_cid_n, False):
                _, _wst_n = parse_wardrobe_entry(str(_shot_wmap_neg.get(_cid_n) or ""))
                if _wst_n == "full" and not _is_char_undressed_or_disrupted(raw_kp, _cid_n, shot=shot):
                    _has_clothed_rear_head_ref = True
                    break
        if _has_clothed_rear_head_ref:
            rear_clothed_neg = [
                t
                for t in ("shirtless", "bare back", "bare shoulders", "naked back", "unclothed shoulder")
                if t not in neg.lower()
            ]
            if rear_clothed_neg:
                neg = f"{neg.rstrip(', ')}, {', '.join(rear_clothed_neg)}"
        # Anti-open-sky / missing-roof guard for indoor low-angle & worm's-eye shots
        _neg_cam_probe = f"{shot.get('shot_type') or ''} {shot.get('camera_angle') or ''} {raw_kp[:240]}"
        _neg_loc_probe = f"{shot.get('location_id') or ''} {shot.get('thai_story_beat') or ''} {raw_kp}"
        if (
            re.search(r"\b(?:low[\s-]?angle|worm['’]?s?[\s-]?eye|from\s+below|upward\s+angle)\b", _neg_cam_probe, re.IGNORECASE)
            and re.search(
                r"\b(?:kitchen|bedroom|living[\s_]?room|bathroom|restroom|hallway|corridor|office|showroom|restaurant|pub|bar|cafe|hotel|room|house|apartment|indoor|interior)\b|ห้องครัว|ห้องนั่งเล่น|ห้องนอน|ห้องน้ำ|ในบ้าน|ในห้อง|ในอาคาร",
                _neg_loc_probe,
                re.IGNORECASE,
            )
            and not re.search(r"\b(?:outdoor|outside|street|road|rooftop|balcony|courtyard|open\s+sky)\b|กลางแจ้ง|ดาดฟ้า", _neg_loc_probe, re.IGNORECASE)
        ):
            indoor_sky_neg = [
                t
                for t in ("open sky", "missing roof", "open ceiling", "outdoor sky", "clouds", "sky above room")
                if t not in neg.lower()
            ]
            if indoor_sky_neg:
                neg = f"{neg.rstrip(', ')}, {', '.join(indoor_sky_neg)}"
        # Anti-wide-gap guard for foreplay / caressing / groping scenes so arms reach naturally
        if (
            not is_split_screen_neg_shot
            and len(effective_cids) >= 2
            and re.search(
                r"เล้าโลม|ลูบไล้|โอบเอว|โอบกอด|บีบ(?:เคล้น|อก|สะโพก|ก้น|เอว)|ขยำ|คลึง|คลำ|ซุกไซ้|ไซ้คอ|กอดจูบ|"
                r"\b(?:caress(?:es|ed|ing)?|fondl(?:es|ed|ing)?|grop(?:es|ed|ing)?|nuzzl(?:es|ed|ing)?|"
                r"strok(?:es|ed|ing)?\s+(?:her|his)\s+(?:arm|hip|hips|waist|thigh|breast|chest|butt|back|neck)|"
                r"grasp(?:s|ed|ing)?\s+(?:her|his)\s+(?:waist|hip|hips|breast|thigh)|intimate\s+(?:touch|proximity|embrace)|foreplay)\b",
                _neg_downward_gaze_probe,
                re.IGNORECASE,
            )
        ):
            foreplay_gap_neg = [
                t
                for t in ("wide gap between bodies", "standing far apart", "awkward distance", "stiffly stretched arms")
                if t not in neg.lower()
            ]
            if foreplay_gap_neg:
                neg = f"{neg.rstrip(', ')}, {', '.join(foreplay_gap_neg)}"
        if shot_sleeping_cids and effective_cids and set(effective_cids).issubset(shot_sleeping_cids):
            sleep_neg_terms = [
                t
                for t in (
                    "open eyes",
                    "awake",
                    "wide-open eyes",
                    "lifting head",
                    "head raised off pillow",
                    "head hovering off mattress",
                    "straining neck",
                    "tense neck muscles",
                    "doing a sit-up",
                    "floating head",
                )
                if t not in neg.lower()
            ]
            if sleep_neg_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(sleep_neg_terms)}"
        elif shot_sleeping_cids and effective_cids and (set(effective_cids) & shot_sleeping_cids):
            partial_sleep_neg_terms = [
                t
                for t in (
                    "lifting head",
                    "head raised off pillow",
                    "head hovering off mattress",
                    "straining neck",
                    "tense neck muscles",
                    "floating head",
                )
                if t not in neg.lower()
            ]
            if partial_sleep_neg_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(partial_sleep_neg_terms)}"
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
        is_ots_neg_shot = bool(
            re.search(
                r"\bover[\s-]?the[\s-]?shoulder\b",
                f"{shot.get('shot_type') or ''} {shot.get('camera_angle') or ''} {str(shot.get('keyframe_prompt_en') or '')[:240]}",
                re.IGNORECASE,
            )
        )
        if is_ots_neg_shot and len(effective_cids) <= 2 and not re.search(
            r"\b(?:crowd|villagers?|neighbors?|locals?|bystanders?|gossipers?|patrons|students|guests|passers?by)\b",
            str(shot.get("keyframe_prompt_en") or ""),
            re.IGNORECASE,
        ):
            ots_neg_terms = [
                t
                for t in (
                    "extra person",
                    "third person",
                    "extra foreground shoulder",
                    "extra blurred shoulder",
                    "phantom shoulder",
                    "duplicate character",
                    "cloned head",
                )
                if t not in neg.lower()
            ]
            if ots_neg_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(ots_neg_terms)}"
        shot_ctx_neg = f"{shot.get('thai_story_beat') or ''} {shot.get('dialogue_or_narration_th') or ''} {shot.get('keyframe_prompt_en') or ''}"
        if (
            (SKIN_MARKS_BEAT_RE.search(shot_ctx_neg) or SKIN_MARKS_EN_RE.search(shot_ctx_neg))
            and not EXPLICIT_BLOOD_WOUND_RE.search(shot_ctx_neg)
        ):
            anti_blood_terms = [
                t
                for t in ("blood", "bleeding", "bloody smears", "open wound", "cuts", "scratches", "gore", "red paint", "lipstick smear")
                if t not in neg.lower()
            ]
            if anti_blood_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_blood_terms)}"
        if (
            DISHEVELED_CLOTHING_BEAT_RE.search(shot_ctx_neg)
            and not EXPLICIT_TEAR_BEAT_RE.search(f"{shot.get('thai_story_beat') or ''} {shot.get('dialogue_or_narration_th') or ''}")
        ):
            anti_tear_terms = [
                t
                for t in ("torn clothes", "ripped fabric", "shredded dress", "holes in clothing", "tattered rags")
                if t not in neg.lower()
            ]
            if anti_tear_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_tear_terms)}"
        if _SHARED_SCREEN_WATCHING_RE.search(shot_ctx_neg):
            is_front_tv_reaction_neg = not bool(
                re.search(
                    r"\b(?:from\s+behind|rear\s+view|over[\s-]?the[\s-]?shoulder)\b",
                    f"{shot.get('shot_type') or ''} {shot.get('camera_angle') or ''} {str(shot.get('keyframe_prompt_en') or '')[:260]}",
                    re.IGNORECASE,
                )
            )
            tv_neg_candidates = (
                (
                    "tv",
                    "television",
                    "tv screen",
                    "television screen",
                    "monitor",
                    "glowing screen in background",
                    "tv on wall",
                    "tv behind characters",
                    "television behind people",
                    "backs turned to tv",
                    "facing away from screen",
                )
                if is_front_tv_reaction_neg
                else ("backs turned to tv", "facing away from television", "facing away from screen")
            )
            anti_tv_back_terms = [t for t in tv_neg_candidates if t not in neg.lower()]
            if anti_tv_back_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_tv_back_terms)}"
        if _RULE_TRIG_EATING_RE.search(shot_ctx_neg):
            anti_floating_food_terms = [
                t
                for t in (
                    "floating food",
                    "levitating food",
                    "food floating near mouth",
                    "floating utensil",
                    "floating chopsticks",
                    "disembodied hand",
                    "food clipping through lips",
                )
                if t not in neg.lower()
            ]
            if anti_floating_food_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_floating_food_terms)}"
        if re.search(
            r"\b(?:lying|lies|laid|reclining|sprawled|asleep|sleeping|unconscious)\b[^.]{0,60}\b(?:bed|mattress)\b|"
            r"นอน(?:หลับ|หงาย|ตะแคง|คว่ำ|นิ่ง|หมดสติ|สลบ|แผ่)?[^.]{0,24}(?:บนเตียง|กลางเตียง|เตียงนอน)",
            shot_ctx_neg,
            re.IGNORECASE,
        ) and not re.search(
            r"ข้างเตียง|พื้นข้างเตียง|ตกเตียง|นั่งข้างเตียง|\b(?:beside\s+the\s+bed|next\s+to\s+the\s+bed|floor\s+beside\s+the\s+bed)\b",
            f"{shot.get('thai_story_beat') or ''}",
            re.IGNORECASE,
        ):
            anti_bed_side_slump_terms = [
                t
                for t in (
                    "sinking into bed",
                    "sinking into mattress",
                    "submerged in mattress",
                    "body clipping through bed",
                    "merged with mattress",
                    "swallowed by bed",
                    "leaning against side of bed",
                    "slumped beside bed",
                    "sliding off bed",
                    "sitting on floor next to bed",
                    "empty pillows behind head",
                    "body off the mattress",
                )
                if t not in neg.lower()
            ]
            if anti_bed_side_slump_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_bed_side_slump_terms)}"
        if re.search(
            r"\b(?:sit|sits|sitting|seated|perched|slumped|reclining|lounging)\b[^.]{0,50}\b(?:chair|armchair|sofa|couch|bench|stool|bed\s+edge|edge\s+of\s+the\s+bed)\b|"
            r"นั่ง(?:อยู่)?[^.]{0,20}(?:เก้าอี้|โซฟา|ม้านั่ง|ขอบเตียง|เตียง)",
            shot_ctx_neg,
            re.IGNORECASE,
        ):
            anti_furniture_clip_terms = [
                t
                for t in (
                    "clipping through chair",
                    "legs passing through sofa",
                    "sinking into couch",
                    "merged with furniture",
                    "floating hips above seat",
                    "phasing through armrest",
                )
                if t not in neg.lower()
            ]
            if anti_furniture_clip_terms:
                neg = f"{neg.rstrip(', ')}, {', '.join(anti_furniture_clip_terms)}"
        seed = int(time.time() * 1000 + sid * 97) % 2147483647

        def _fmt_ref_tag(idx_num: int) -> str:
            return f"<image{idx_num}>" if prompt_engine == "qwen21" else f"<Picture {idx_num}>"

        def _fmt_ref_log(idx_i: int, cid_k: str, up_name: str, explicit_kind: str = "") -> str:
            cname = char_map.get(cid_k, {}).get("name", cid_k)
            if explicit_kind == "scene_outfit":
                kind_tag = "scene-outfit+face"
            elif explicit_kind == "head_bust":
                kind_tag = "head-bust"
            elif explicit_kind == "legacy_crop":
                kind_tag = "single-back" if "__single_back" in up_name else "single-body"
            elif "__single_back" in up_name:
                kind_tag = "single-back"
            elif "__single_body" in up_name:
                kind_tag = "single-body"
            elif "__head_bust" in up_name:
                kind_tag = "head-bust"
            elif "__single_head" in up_name:
                kind_tag = "head-only"
            elif "outfit" in up_name.lower():
                kind_tag = "scene-outfit+face"
            else:
                kind_tag = "outfit+face"
            return f"{_fmt_ref_tag(idx_i)}={cname} [{kind_tag}]"

        ref_map_parts = [
            _fmt_ref_log(i, cid, up_name, char_ref_kinds[i - 1] if i - 1 < len(char_ref_kinds) else "")
            for i, (cid, up_name) in enumerate(attached_char_refs, start=1)
        ]
        for h_cid, h_idx in sorted(char_head_ref_indices.items(), key=lambda kv: kv[1]):
            h_name = char_map.get(h_cid, {}).get("name", h_cid)
            ref_map_parts.append(f"{_fmt_ref_tag(h_idx)}={h_name} [dual-head-bust]")
        if has_loc_ref:
            loc_label = "Location(re-angled)" if loc_reangled else "Location"
            l_idx_log = loc_ref_index if loc_ref_index is not None else (len(attached_char_refs) + 1)
            ref_map_parts.append(f"{_fmt_ref_tag(l_idx_log)}={loc_label}")
        if pose_ref_index > 0:
            ref_map_parts.append(f"{_fmt_ref_tag(pose_ref_index)}=Pose({pose_ref_mode}:{pose_id_val})")
        ref_map_log = ", ".join(ref_map_parts)
        loc_text_log = f" | loc=text-only({loc_skip_reason})" if loc_skip_reason else ""
        text_only_log = f" | text-only=[{', '.join(text_only_char_names)}]" if text_only_char_names else ""
        focus_tag = f" | 🎯 {framing_focus}" if framing_focus != "full_scene" else ""
        print(
            f"  [Render] Shot #{sid:03d} ({shot.get('title', '')}){focus_tag} | refs={len(ref_names_for_graph)}"
            + (f" [{ref_map_log}]" if ref_map_log else "")
            + loc_text_log
            + text_only_log
            + "..."
        )
        if engine == "local_flux" and not use_local_qwen_comfy:
            generate_image_with_local_flux(
                flux_url=flux_url,
                full_prompt=prompt,
                negative_prompt=neg,
                width=w,
                height=h,
                out_path=out_path,
                flux_password=flux_password,
                session=flux_session,
                steps=local_steps if use_local_tela_minimax else None,
                cfg=1.0 if use_local_tela_minimax else None,
                model_name=local_model,
                sampler_name="euler" if use_local_tela_minimax else None,
                ref_image_paths=(
                    ref_paths_for_tela
                    if use_local_tela_minimax
                    else (native_hub_ref_paths or None if use_local_hub_native_ref else None)
                ),
                label=f"shot #{sid:03d}",
            )
            used_engine_label = (
                f"local_tela_minimax:{local_model}"
                if use_local_tela_minimax
                else f"local_flux:{local_model}"
            )
        elif engine == "qwen21" or use_local_qwen_comfy:
            wf = build_qwen21_image_workflow(
                prompt=prompt,
                negative_prompt=neg,
                width=w,
                height=h,
                clip_name=local_clip_name if use_local_qwen_comfy else clip_name,
                seed=seed,
                prefix=f"Novel_Panel_{sid:03d}",
                ref_images=ref_names_for_graph,
                use_turbo_lora=local_use_turbo if use_local_qwen_comfy else has_turbo,
                unet_name=local_model if use_local_qwen_comfy else DEFAULT_LOCAL_MODEL,
                cache_device="cpu" if use_local_qwen_comfy else "auto",
                low_vram=use_local_qwen_comfy,
                steps=local_steps if use_local_qwen_comfy else 8,
            )
            comfy_submit_and_download(
                active_comfy_url,
                active_sidecar_url,
                wf,
                out_path,
                timeout_sec=480 if use_local_qwen_comfy else 360,
            )
            if not use_local_qwen_comfy:
                rendered_colab += 1
            used_engine_label = f"local_qwen21:{local_model}" if use_local_qwen_comfy else engine
        else:
            beat_and_prompt = f"{shot.get('thai_story_beat') or ''} {shot.get('keyframe_prompt_en') or ''}"
            is_shot_explicit = bool(
                EXPLICIT_BEAT_RE.search(beat_and_prompt)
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
            used_engine_label = engine

        shot["panel_status"] = "completed"
        shot["panel_engine_used"] = used_engine_label
        rendered_count += 1
        sb["updated_at"] = utc_now_iso()
        write_json(sb_path, sb)

    if use_local_tela_minimax:
        try:
            (flux_session or requests).post(f"{flux_url.rstrip('/')}/api/tela/free-memory", timeout=10)
        except Exception:
            pass
    elif engine == "local_flux":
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
# Phase 2C: Vision QA Audit (Qwen4 Vision inspects rendered panels for defects)
# ---------------------------------------------------------------------------
def stage_vision_qa(project_dir: Path, args: argparse.Namespace) -> None:
    bible = read_json(project_dir / "bible" / "novel_bible.json") or {}
    sb_path = project_dir / "storyboard" / "storyboard.json"
    sb = read_json(sb_path)
    if not sb or not sb.get("shots"):
        raise FileNotFoundError("storyboard/storyboard.json not found.")

    llm_url = getattr(args, "llm_url", None) or os.environ.get("LLM_URL") or DEFAULT_LLM_URL
    llm_model = getattr(args, "llm_model", None) or os.environ.get("LLM_MODEL") or DEFAULT_LLM_MODEL
    llm_api_key = getattr(args, "llm_api_key", None) or os.environ.get("LLM_API_KEY") or os.environ.get("OPENROUTER_API_KEY")

    target_shot_id = getattr(args, "shot_id", None)
    target_chapter = getattr(args, "chapter", None)
    force = bool(getattr(args, "force", False))
    char_map = {c["id"]: c for c in (bible.get("characters") or []) if c.get("id")}

    shots: List[Dict[str, Any]] = sb.get("shots") or []
    checked = 0
    flagged = 0
    print(f"[Phase 2C: Vision QA] Auditing rendered storyboard panels via {llm_model}...")

    for shot in shots:
        sid = int(shot["shot_id"])
        if target_shot_id is not None and sid != int(target_shot_id):
            continue
        if target_chapter is not None and int(shot.get("chapter_index", 0)) != int(target_chapter):
            continue

        out_rel = shot.get("panel_image_rel") or f"storyboard/panels/shot_{sid:03d}.png"
        out_path = project_dir / out_rel
        if not out_path.is_file() or out_path.stat().st_size < 5000:
            continue
        if not force and shot.get("qa_status") in ("pass", "warn", "fail"):
            print(f"  [Skip] Shot #{sid:03d} already audited ({shot.get('qa_status')})")
            continue

        expected_chars = [
            f"{char_map[cid].get('name', cid)} ({_extract_char_role_and_traits(char_map[cid])[0]})"
            for cid in (shot.get("character_ids") or [])
            if cid in char_map
        ]
        data_url = image_to_resized_data_url(out_path, max_dim=1280)
        kf_prompt_snippet = str(shot.get("keyframe_prompt_en") or "").strip()[:700]

        # Attach up to 2 character reference images (head_bust or active outfit ref) for real face/hair/outfit QA
        ref_content_items: List[Dict[str, Any]] = []
        ref_notes: List[str] = []
        for cid in (shot.get("character_ids") or []):
            if len(ref_content_items) >= 2 or cid not in char_map:
                continue
            c_obj_qa = char_map[cid]
            hb_qa = project_dir / "bible" / "refs" / f"{cid}__head_bust.png"
            outfit_qa: Optional[Path] = None
            if isinstance(shot.get("wardrobe"), dict) and cid in shot["wardrobe"]:
                b_oid, w_st = parse_wardrobe_entry(str(shot["wardrobe"].get(cid) or ""))
                if b_oid and w_st == "full":
                    cand_o = project_dir / "bible" / "outfits" / f"{sanitize_slug(b_oid, fallback_prefix='outfit')}.png"
                    if cand_o.is_file() and cand_o.stat().st_size > 5000:
                        outfit_qa = cand_o
            chosen_qa_ref = hb_qa if (hb_qa.is_file() and hb_qa.stat().st_size > 5000) else outfit_qa
            if chosen_qa_ref is None:
                fallback_qa = project_dir / (c_obj_qa.get("ref_image_rel") or f"bible/refs/{cid}.png")
                if fallback_qa.is_file() and fallback_qa.stat().st_size > 5000:
                    chosen_qa_ref = fallback_qa
            if chosen_qa_ref is not None:
                try:
                    ref_url = image_to_resized_data_url(chosen_qa_ref, max_dim=512)
                    ref_label = f"REFERENCE for {c_obj_qa.get('name', cid)} ({chosen_qa_ref.name})"
                    ref_content_items.append({"type": "text", "text": ref_label})
                    ref_content_items.append({"type": "image_url", "image_url": {"url": ref_url}})
                    ref_notes.append(c_obj_qa.get("name", cid))
                except Exception:
                    pass

        messages = [
            {
                "role": "system",
                "content": (
                    "You are a harsh, skeptical Film Continuity & Visual Defect QA Inspector.\n"
                    "Inspect the FIRST image (the rendered storyboard panel) at pixel-level detail against the expected character list, Thai story beat, requested shot type/camera angle, keyframe prompt, and any attached character REFERENCE images.\n"
                    "FIRST, objectively observe and describe what is ACTUALLY in the image (people count, camera angle/framing, faces/eyes, hands/limbs, clothing, objects, physics) in `observed_summary_en` BEFORE deciding the score.\n"
                    "Check STRICTLY for EVERY category below:\n"
                    "1. DUPLICATE / WRONG HEADCOUNT: cloned person, extra/two heads, fused bodies, ghost reflections, or missing main character.\n"
                    "2. ANATOMY & HAND/LIMB DEFECTS: extra hands/arms/legs (e.g. 3 hands), mutated/fused limbs, severely deformed/extra/missing fingers, twisted necks, detached body parts.\n"
                    "3. FACE, EYES & EXPRESSION DEFECTS: melted/distorted face, crossed/asymmetric/glitchy eyes, deformed mouth/teeth, wrong eye state (supposed to be sleeping/eyes closed but eyes are open, or vice versa), wrong gender/age.\n"
                    "4. CAMERA ANGLE & FRAMING MISMATCH: rendered shot distance or camera angle clearly contradicts the requested Shot type / camera angle (e.g. requested Close-up/ECU but rendered Wide Shot, requested High-angle/Low-angle/Top-down/OTS but rendered flat Eye-level front view, or requested Frame-within-Frame/peeking shot but rendered open unobstructed framing with the obstacle behind the subject), or accidental awkward head cropping.\n"
                    "5. IMPOSSIBLE 3D GEOMETRY, PHYSICS & ARTIFACTS: car seats facing backwards toward the driver, motorcycle pillion passenger seated/standing side-by-side beside the rider's shoulder instead of behind them along the inline seat (or impossible mixed/floating legs when straddling vs sidesaddle, or legs resting on the hot right-side exhaust pipe), phone/laptop screen facing the camera while the user looks at the back of the device, floating props, melted/warped furniture, clothing merging into skin/objects, garbage text/watermarks, or multi-panel reference grid / comic border bleed.\n"
                    "6. STORY / CLOTHING MISMATCH: image clearly contradicts the Thai story beat or keyframe prompt (e.g. supposed to be sleeping on bed but standing awake, peeking/hiding scene (แอบดู/แอบมอง/แอบซ่อนหลังเสา/ประตู/กำแพง) where the character stands fully exposed IN FRONT of the pillar/wall/doorway instead of physically occluded behind a close foreground edge, wrong clothing/nudity state, garment in wrong anatomical place, or wrong location).\n"
                    "7. CAMERA-STARING / NON-CANDID POSE: character stares directly into the camera lens or poses awkwardly for the camera instead of natural candid cinema acting.\n"
                    "8. INTIMATE / INTERACTION BODY ALIGNMENT & HIP GAP: in hugging, kissing, or sexual/penetration scenes, flag if both partners unnaturally twist their faces/chests outward toward the camera instead of facing each other, OR if there is a visible floating air gap between the man's waist/pelvis and the woman's groin (between-the-legs) or buttocks/rear groin (from-behind) during active penetration.\n"
                    "9. IDENTITY, HAIRSTYLE & OUTFIT CONSISTENCY AGAINST REFERENCE: when REFERENCE images are attached, flag noticeable face drift, changed hairstyle/length/color, or swapped outfits between characters.\n\n"
                    "STRICTNESS RULE: Be skeptical. Do NOT give 'pass' if there is ANY noticeable visual defect, anatomy glitch, distorted face/eyes, wrong camera angle, identity/hair drift, swapped outfit, or story/clothing mismatch. When in doubt between 'pass' and 'warn', ALWAYS choose 'warn'.\n\n"
                    "Return ONLY valid JSON (no markdown fences):\n"
                    "{\n"
                    '  "observed_summary_en": "1-2 concise sentences describing what you ACTUALLY see: people count, camera angle/framing, faces/hands, clothing, and any flaw spotted",\n'
                    '  "qa_status": "pass | warn | fail",\n'
                    '  "qa_score": 1,\n'
                    '  "observed_people_count": 2,\n'
                    '  "qa_issues_th": ["ระบุปัญหาทุกจุดที่พบสั้นๆ เป็นภาษาไทย (ว่าง [] เฉพาะเมื่อ pass เท่านั้น)"],\n'
                    '  "qa_fix_suggestion": "คำสั่งแก้สั้นๆ ชัดเจน เป็นภาษาไทยสำหรับส่งเข้า Re-Prompt (ว่างถ้า pass)"\n'
                    "}\n"
                    "Scoring: 8-10 = pass (clean candid usable image with zero noticeable defects and matching angle/story/identity), 5-7 = warn (minor flaws, slight eye/finger/angle/hair mismatch, or slight camera-glancing), 1-4 = fail (cloned head/person, extra limb, distorted face/eyes, wrong face/swapped outfit, impossible car/phone physics, blatant camera staring, twisted outward intimate pose / floating hip gap, reference grid bleed, wrong camera angle, or major story/clothing mismatch)."
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "RENDERED STORYBOARD PANEL TO AUDIT:"},
                    {"type": "image_url", "image_url": {"url": data_url}},
                    *ref_content_items,
                    {
                        "type": "text",
                        "text": (
                            f"Shot #{sid:03d}: {shot.get('title', '')}\n"
                            f"Expected visible characters ({len(expected_chars)}): {', '.join(expected_chars) or 'unspecified'}\n"
                            + (f"Attached Reference Portraits for Identity QA: {', '.join(ref_notes)}\n" if ref_notes else "")
                            + f"Thai story beat: {shot.get('thai_story_beat', '')}\n"
                            f"Requested Shot type / camera angle: {shot.get('shot_type', '')} / {shot.get('camera_angle', '')}\n"
                            f"Keyframe prompt (intent): {kf_prompt_snippet or '(none)'}"
                        ),
                    },
                ],
            },
        ]
        print(f"  [QA] Inspecting Shot #{sid:03d} ({shot.get('title', '')})...", flush=True)
        qa_res = call_llm_json(
            llm_url=llm_url,
            model=llm_model,
            messages=messages,
            api_key=llm_api_key,
            temperature=0.15,
            max_tokens=900,
        )
        status = str(qa_res.get("qa_status") or "warn").strip().lower()
        if status not in ("pass", "warn", "fail"):
            status = "warn"
        try:
            score = max(1, min(10, int(qa_res.get("qa_score") or (9 if status == "pass" else 5))))
        except Exception:
            score = 9 if status == "pass" else 5
        issues = [str(x).strip() for x in (qa_res.get("qa_issues_th") or []) if str(x).strip()][:5]
        fix_hint = str(qa_res.get("qa_fix_suggestion") or "").strip()

        shot["qa_status"] = status
        shot["qa_score"] = score
        shot["qa_issues_th"] = issues
        shot["qa_fix_suggestion"] = fix_hint
        shot["qa_checked_at"] = utc_now_iso()
        checked += 1
        if status != "pass":
            flagged += 1
            print(f"    -> [{status.upper()} {score}/10] {' | '.join(issues) or 'Minor issue'}", flush=True)
        else:
            print(f"    -> [PASS {score}/10]", flush=True)

        sb["updated_at"] = utc_now_iso()
        write_json(sb_path, sb)

    print(f"[Phase 2C: Vision QA] Completed! Checked {checked} panel(s), flagged {flagged} issue(s).")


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
        assert qw_wf["5"]["inputs"]["resolution"] == 512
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
        # (a) Inline ref binding preserves prompt-driven clothing/nudity verbatim (never strips or overrides user prompt)
        p_explicit = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Intimate Scene",
                "thai_story_beat": "ดินจับสะโพกเนยและกระแทกอย่างหนักหน่วง เนยครวญครางเสียวซ่าน",
                "character_ids": ["char_din", "char_neuy"],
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
        assert "single unique individual" in p_explicit.lower()
        assert "crimson red swimsuit" in p_explicit.lower(), "Prompt clothing should be preserved verbatim without silent override"
        assert "accurate relative heights and true-to-reference natural body proportions" in p_explicit
        assert "strictly candid unposed fly-on-the-wall cinema still" in p_explicit.lower()
        assert "exactly 2 people" in p_explicit.lower()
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
        print("[PASS] Qwen-Image 2.1 inline ref binding, prompt-driven outfits & empty-prompt fallback")

        # Test 6-View Multi-Angle Turnaround Reference Resolution + Head Sheet for face_ecu + Pillow Stitcher
        from PIL import Image as _PilImg  # type: ignore
        tmp_path = Path(tmp_str)
        w_refs_dir = tmp_path / "bible" / "refs"
        w_refs_dir.mkdir(parents=True, exist_ok=True)
        head_test_path = w_refs_dir / "char_din__head.png"
        body_test_path = w_refs_dir / "char_din__body.png"
        master_test_path = w_refs_dir / "char_din.png"
        _PilImg.new("RGB", (704, 384), (170, 205, 230)).save(head_test_path, format="PNG")
        _PilImg.new("RGB", (704, 448), (170, 205, 230)).save(body_test_path, format="PNG")
        # Pad PNGs above 5KB threshold via deterministic noise-free larger size or test stitch output
        _PilImg.new("RGB", (1408, 768), (170, 205, 230)).save(head_test_path, format="PNG")
        _PilImg.new("RGB", (1408, 896), (170, 205, 230)).save(body_test_path, format="PNG")
        stitch_character_turnaround_sheet(head_test_path, body_test_path, master_test_path, target_width=1408)
        with _PilImg.open(master_test_path) as _stitched:
            assert _stitched.size == (1408, 768 + 4 + 896), f"Unexpected stitched size {_stitched.size}"
        # Ensure files > 5KB for resolve_character_ref_for_shot check (solid PNG compresses small, so test with real bytes)
        head_test_path.write_bytes(head_test_path.read_bytes() + b"\x00" * 6000)
        body_test_path.write_bytes(body_test_path.read_bytes() + b"\x00" * 6000)
        master_test_path.write_bytes(master_test_path.read_bytes() + b"\x00" * 6000)
        char_din_master = {
            **test_char_map["char_din"],
            "ref_image_rel": "bible/refs/char_din.png",
        }
        # Single-person panel crops prevent Qwen-Image-2.1 from cloning duplicate characters out of 6-view sheets
        r_path = resolve_character_ref_for_shot(tmp_path, char_din_master, framing_focus="full_scene")
        assert r_path is not None and r_path.name == "char_din__single_head.png", f"Expected single_head crop, got {r_path}"
        with _PilImg.open(r_path) as _sh:
            assert 300 <= _sh.size[0] <= 600 and _sh.size[1] == 768, f"Unexpected single_head crop size {_sh.size}"
        r_head = resolve_character_ref_for_shot(tmp_path, char_din_master, framing_focus="face_ecu")
        assert r_head is not None and r_head.name == "char_din__single_head.png"
        r_body = resolve_character_ref_for_shot(tmp_path, char_din_master, framing_focus="body_detail")
        assert r_body is not None and r_body.name == "char_din__single_body.png"
        r_back = resolve_character_ref_for_shot(tmp_path, char_din_master, framing_focus="full_scene", face_occluded=True)
        assert r_back is not None and r_back.name == "char_din__single_back.png"
        # Test Single-Person Outfit Ref + Auto Head Crop for outfit changes / undressing / face_ecu
        char_din_single = {
            **test_char_map["char_din"],
            "id": "char_din_single",
            "default_outfit_en": "light blue Oxford button-down shirt and dark navy chino trousers",
            "ref_image_rel": "bible/refs/char_din_single.png",
        }
        single_master_path = w_refs_dir / "char_din_single.png"
        _PilImg.new("RGB", (896, 1344), (170, 205, 230)).save(single_master_path, format="PNG")
        single_master_path.write_bytes(single_master_path.read_bytes() + b"\x00" * 6000)
        assert _is_shot_using_default_outfit("[char_din_single] walks down the hall in his light blue shirt.", char_din_single, "char_din_single") is True
        assert _is_shot_using_default_outfit("[char_din_single] sits quietly by the window.", char_din_single, "char_din_single") is True
        assert _is_shot_using_default_outfit("[char_din_single] stands naked in the shower.", char_din_single, "char_din_single") is False
        assert _is_shot_using_default_outfit("[char_din_single] wears black swim trunks at the beach.", char_din_single, "char_din_single") is False
        r_outfit = resolve_character_ref_for_shot(tmp_path, char_din_single, framing_focus="full_scene", use_outfit_ref=True)
        assert r_outfit is not None and r_outfit.name == "char_din_single.png"
        r_undress = resolve_character_ref_for_shot(tmp_path, char_din_single, framing_focus="full_scene", use_outfit_ref=False)
        assert r_undress is not None and r_undress.name == "char_din_single__single_head.png"
        r_ecu_single = resolve_character_ref_for_shot(tmp_path, char_din_single, framing_focus="face_ecu", use_outfit_ref=True)
        assert r_ecu_single is not None and r_ecu_single.name == "char_din_single__single_head.png"

        p_locked = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Night Bar",
                "thai_story_beat": "ดินเดินเข้าบาร์ตอนกลางคืน",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Medium shot of [char_din] facing the camera wearing a black silk button-up shirt walking into a dim jazz bar.",
            },
            char_map={"char_din": {**char_din_master, "default_outfit_en": "black silk button-up shirt and dark trousers"}},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "exact outfit/clothing design from <image1>" in p_locked.lower()
        assert "turnaround sheet" not in p_locked.lower(), "Turnaround-sheet tokens must not pollute positive Qwen21 prompts"
        assert "multi-panel" not in p_locked.lower(), "Multi-panel tokens must not pollute positive Qwen21 prompts"
        assert "facing the camera" not in p_locked.lower(), "Camera-facing phrase must be stripped to candid orientation"
        assert "black silk button-up shirt" in p_locked
        assert "bust size" not in p_locked.lower(), "Male character prompt should never contain bust size"
        # Exaggerated bust/voluptuous amplification guard when reference image is attached
        char_rada = {
            "id": "char_rada",
            "name": "รดา",
            "visual_anchor_en": "Thai woman, late 30s, heart-shaped face, long dark brown hair, voluptuous hourglass figure with large breasts",
        }
        p_tamed = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Evening Party",
                "thai_story_beat": "รดายืนคุยริมสระน้ำ",
                "character_ids": ["char_rada"],
                "keyframe_prompt_en": (
                    "Medium shot of [char_rada] (voluptuous hourglass figure with large breasts) wearing a burgundy satin dress "
                    "with large breasts prominent under satin fabric, standing beside the pool."
                ),
            },
            char_map={"char_rada": char_rada},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_rada", "char_rada.png")],
            has_loc_ref=False,
            intensity="explicit",
        )
        assert "voluptuous" not in p_tamed.lower()
        assert "large breasts" not in p_tamed.lower()
        assert "large bust" not in p_tamed.lower()
        assert "natural body proportions" in p_tamed.lower()
        # Mixed-gender shot: clean isolation WITHOUT negative bikini/dress words injected into positive prompt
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
        assert "never bleed" not in p_mixed.lower(), "Negative-word phrases should not pollute positive Qwen21 prompts"
        # Boy/girl noun accuracy + Occlusion-Aware Ref Lock + Duplicate tag deduplication
        char_todd = {
            "id": "char_todd",
            "name": "โต๊ด",
            "visual_anchor_en": "Thai boy age 14, slim lanky build, short black hair crop cut, dark brown eyes",
        }
        assert _extract_char_role_and_traits(char_todd)[0] == "boy"
        p_occ = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Hug Scene",
                "thai_story_beat": "แม่กอดลูกชายแนบอก",
                "character_ids": ["char_neuy", "char_todd"],
                "keyframe_prompt_en": (
                    "Medium close-up of [char_neuy] hugging [char_todd] whose face is buried against her shoulder "
                    "so only the back of his head is visible, wearing white school polo shirt. [char_todd] leans into her."
                ),
            },
            char_map={"char_neuy": test_char_map["char_neuy"], "char_todd": char_todd},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png"), ("char_todd", "todd.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "exactly 2 people (1 woman and 1 boy)" in p_occ.lower()
        assert "single individual seen from behind in rear three-quarter silhouette; match hair from behind, back silhouette, natural body proportions" in p_occ.lower()
        assert p_occ.count("the boy from <image2>") == 1, "Duplicate [char_id] should never inject <image2> twice in body"
        print("[PASS] Occlusion-aware ref lock, boy/girl noun accuracy, headcount lock & tag deduplication")
        # Partial undressing prompt -> preserved verbatim without forcing full nudity
        p_partial = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Partial Undress",
                "thai_story_beat": "ดึงกระโปรงขึ้นถึงเอว",
                "character_ids": ["char_din", "char_neuy"],
                "keyframe_prompt_en": (
                    "[char_din] wears his grey t-shirt with dark sweatpants pulled down below his waist, "
                    "while [char_neuy] keeps her faded grey cotton house dress on with the skirt lifted up to her waist."
                ),
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="explicit",
        )
        assert "faded grey cotton house dress" in p_partial.lower()
        assert "zero clothing worn" not in p_partial.lower()
        # Unnamed supporting extras in prompt -> do NOT force "exactly 1 person" headcount lock that would erase them
        p_extras = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Lobby Escort",
                "thai_story_beat": "พนักงานสองคนประคองเธอเดินผ่านล็อบบี้",
                "character_ids": ["char_neuy"],
                "keyframe_prompt_en": (
                    "Medium wide shot in a hotel lobby. Center-frame [char_neuy] is supported on both sides by "
                    "two male employees in dark suits holding her arms."
                ),
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "exactly 1 person" not in p_extras.lower(), "Headcount lock must not erase unnamed supporting extras"
        assert "appears strictly once as a single unique individual" in p_extras.lower(), "Crowded/extras scene must still lock main ref to 1 unique instance"
        # Ambiguous 'thong sandals' sanitizer prevents unintended thong underwear hallucinations
        assert "flip-flop sandals" in sanitize_shot_prompt_deterministic("Man wearing sweatpants and rubber thong sandals.").lower()
        assert "thong" not in sanitize_shot_prompt_deterministic("Man wearing sweatpants and rubber thong sandals.").lower()
        print("[PASS] Master-face-only ref resolution, prompt-driven clothing & thong-sandals sanitizer")

        # Test Director Persona loading & resolution
        personas = load_director_personas()
        assert any(p["id"] == "strict_faithful" for p in personas)
        p_obj, p_temp = resolve_director_persona({"director_persona_id": "strict_faithful"}, argparse.Namespace())
        assert p_obj["id"] == "strict_faithful"
        assert 0.05 <= p_temp <= 1.0
        print(f"[PASS] Director Persona resolution ({p_obj['id']}, temp={p_temp:.2f})")

        # Test 6+1 Multi-Character Ref wiring (MiniMax-H3 & Qwen-Image 2.1) + Text-Only Extra fallback
        seven_refs = [f"char_{i}.png" for i in range(1, 7)] + ["loc_hall.png"]
        mm_wf7 = build_minimax_image_workflow(
            prompt="Ensemble banquet scene with 6 characters and location.",
            width=1536,
            height=864,
            unet_name="minimax_h3_image_pruned_bf16.safetensors",
            seed=777,
            prefix="Test_MM7",
            ref_images=seven_refs,
            use_nsfw_lora=False,
        )
        for idx_i in range(1, 8):
            assert f"images.image_{idx_i}" in mm_wf7["13"]["inputs"], f"Missing MiniMax image_{idx_i}"
        qw_wf7 = build_qwen21_image_workflow(
            prompt="Ensemble banquet scene with 6 characters and location.",
            negative_prompt="",
            width=1536,
            height=864,
            clip_name="qwen3vl_8b_abliterated_int8_convrot.safetensors",
            seed=777,
            prefix="Test_QW7",
            ref_images=seven_refs,
            use_turbo_lora=True,
        )
        assert qw_wf7["5"]["inputs"]["resolution"] == 448, "Qwen21 should auto-scale edit_resolution to 448 for 4+ refs"
        for idx_i in range(1, 8):
            assert f"images.image_{idx_i}" in qw_wf7["5"]["inputs"], f"Missing Qwen21 image_{idx_i}"

        group_ids = [f"char_{i}" for i in range(1, 7)]
        group_shot = build_empty_shot(
            shot_id=99,
            chapter_index=1,
            chapter_title="Group Test",
            raw={"title": "Ensemble", "character_ids": group_ids, "location_id": "loc_bed"},
            valid_char_ids=set(group_ids),
            valid_loc_ids={"loc_bed"},
        )
        assert len(group_shot["character_ids"]) == 6, f"Expected 6 character_ids, got {len(group_shot['character_ids'])}"

        ensemble_char_map = {
            **test_char_map,
            "char_extra1": {
                "id": "char_extra1",
                "name": "บริกร",
                "role": "extra",
                "skip_ref": True,
                "visual_anchor_en": "Thai man, late 20s, neat short black hair, slim build",
                "default_outfit_en": "crisp white waiter vest and black trousers",
            },
            "char_extra2": {
                "id": "char_extra2",
                "name": "เพื่อนสาว",
                "role": "supporting",
                "skip_ref": True,
                "visual_anchor_en": "Thai woman, early 20s, shoulder-length bob haircut, cheerful smile",
                "default_outfit_en": "pastel yellow sundress",
            },
        }
        p_group = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Cafe Meetup",
                "thai_story_beat": "ดิน เนย นั่งคุยกับเพื่อนสาว โดยมีบริกรเดินเสิร์ฟกาแฟ",
                "character_ids": ["char_din", "char_neuy", "char_extra1", "char_extra2"],
                "keyframe_prompt_en": (
                    "Wide shot in a sunlit cafe. Far left [char_din] sits leaning forward, center-left [char_neuy] smiles, "
                    "center-right [char_extra2] in a pastel yellow sundress listens warmly, and far right [char_extra1] in a crisp white waiter vest pours iced coffee."
                ),
            },
            char_map=ensemble_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "<image1>" in p_group and "<image2>" in p_group
        assert "[char_extra1]" not in p_group and "[char_extra2]" not in p_group
        assert "crisp white waiter vest" in p_group and "pastel yellow sundress" in p_group
        print("[PASS] Multi-character (6+1 refs, adaptive Qwen21 640px VRAM guard & text-only extras)")

        # Test Deterministic 3D Physics & Anatomy Linter + Auto-Sanitizer (all 10 real-world failure modes)
        def _codes(shot_d: Dict[str, Any]) -> set[str]:
            return {c for c, _ in audit_shot_physics(shot_d)}

        assert "impossible_car_face_to_face" in _codes({
            "character_ids": ["char_a", "char_b"],
            "keyframe_prompt_en": "Interior of black sedan. [char_a] sits in the back seat gazing out the window with a soft expression. In foreground-left [char_b] is seen from behind in the driver's seat holding the steering wheel.",
        })
        assert "impossible_two_sided_screen" in _codes({
            "shot_type": "Close-up",
            "camera_angle": "Eye-level front",
            "character_ids": ["char_a"],
            "keyframe_prompt_en": "Front close-up of [char_a] looking down at a smartphone held in both hands. The phone screen shows a paused video frame of herself smiling.",
        })
        assert "missing_eyes_closed" in _codes({
            "character_ids": ["char_a"],
            "thai_story_beat": "ศุภวรรณนอนหลับตาน้ำตาไหลอยู่บนเตียง",
            "keyframe_prompt_en": "High-angle medium shot of [char_a] lying on white bedding in a dim hotel room illuminated by a warm amber bedside lamp.",
        })
        assert "off_frame_unseen_hands" in _codes({
            "character_ids": ["char_a"],
            "keyframe_prompt_en": "Wide shot of [char_a] standing center-frame in a hotel lobby while two unseen hands grip her arms from off-frame left and right.",
        })
        assert "anatomical_garment_misplacement" in _codes({
            "character_ids": ["char_a"],
            "keyframe_prompt_en": "Medium shot of [char_a] leaning over a wooden kitchen counter with skirt and underwear pushed down to her elbows in morning sunlight.",
        })
        assert "untagged_alias_before_second_char" in _codes({
            "character_ids": ["char_a", "char_b"],
            "keyframe_prompt_en": "Medium shot of [char_a] wrapping her arms around her son at the dining table while [char_b] leans into her shoulder.",
        })
        assert "camera_staring_or_staged_pose" in _codes({
            "character_ids": ["char_a", "char_b"],
            "keyframe_prompt_en": "Medium shot of [char_a] and [char_b] embracing on the bed, both facing forward toward the camera looking directly at the lens.",
        })
        assert "intimate_hip_gap_or_vague_contact" in _codes({
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เขากระแทกจากด้านหลังอย่างแรง",
            "keyframe_prompt_en": "Side view on a bed: [char_a] kneels behind [char_b] while she rests on her elbows.",
        })
        assert "intimate_hip_gap_or_vague_contact" not in _codes({
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เขากระแทกจากด้านหลังอย่างแรง",
            "keyframe_prompt_en": "Candid side-profile shot on a bed: [char_a] kneels tightly behind [char_b] with his waist and pelvis pressed flush directly against her buttocks and rear groin, hands gripping her hips.",
        })
        san = sanitize_shot_prompt_deterministic(
            "[char_a] with reddish-brown eyes sits at a wooden conference table wearing navy blazer, closed-toe navy pumps, and bare feet tucked beneath her.",
            thai_story_beat="ศุภวรรณหลับตาพักผ่อน",
        )
        assert "reddish-brown eyes" not in san.lower()
        assert "navy pumps" not in san.lower()
        assert "bare feet tucked beneath" not in san.lower()
        assert "closed" in san.lower()
        print("[PASS] Deterministic 3D Physics & Anatomy Linter + Auto-Sanitizer (all 10 failure modes)")

        # Test Clean Single-Color Contrasting Character Ref Backdrops (Zero God-Rays / Bokeh / Floor Props)
        sample_napa = {
            "id": "char_napa",
            "name": "นภา",
            "visual_anchor_en": "Thai woman, early 30s, oval face, long straight black hair, luminous fair ivory skin",
            "default_outfit_en": "plain charcoal-grey crew-neck t-shirt and black jeans",
            "portrait_prompt_en": (
                "Half-body portrait of a beautiful Thai woman facing camera against neutral grey background, "
                "warm golden-hour sunlight filtering through leaves, soft bokeh, long straight black hair"
            ),
        }
        p_master, bg_master = build_character_master_ref_prompt(sample_napa, "realistic", "webtoon_color")
        assert bg_master == "pale cool sky-blue", f"Master charcoal shirt should contrast with pale cool sky-blue, got {bg_master}"
        for forbidden in ("bokeh", "god-rays", "god rays", "sunbeams", "sunlight", "forest", "neutral grey background"):
            assert forbidden not in p_master.lower(), f"Master ref prompt leaked forbidden cue: {forbidden}"
        assert "solid matte pale cool sky-blue studio paper backdrop" in p_master.lower()
        assert "single-person full-body studio character reference photograph" in p_master.lower()
        assert "charcoal-grey crew-neck t-shirt" in p_master.lower()
        p_body, bg_body = build_character_body_turnaround_prompt(sample_napa, "realistic", "webtoon_color", engine="qwen21", has_head_ref=True)
        assert "90-degree side profile" in p_body.lower() and "<image1>" in p_body and "crop tank top" in p_body.lower()

        assert _select_contrasting_ref_backdrop("Washed light-blue denim shirt over white t-shirt, black chino pants") == "medium muted sage-green"
        assert _select_contrasting_ref_backdrop("Dark olive cotton t-shirt, faded indigo denim jeans") == "pale neutral off-white"
        assert _select_contrasting_ref_backdrop("White t-shirt, dark green jacket, blue denim jeans") == "medium muted mauve-taupe"
        assert _select_contrasting_ref_backdrop("White school shirt", visual_style="manga", manga_sub_style="seinen_bw") == "medium neutral grey"
        assert _select_contrasting_ref_backdrop("Black jacket", visual_style="manga", manga_sub_style="seinen_bw") == "pure solid white"
        print("[PASS] Clean single-color contrasting character ref backdrops (zero background effects or floor props)")

        # Test Story-Aware Ethnicity Inference & Thai Face-Lock Fallback Guard
        assert _infer_bible_default_ethnicity({
            "title": "ครอบครัวสุขสันต์",
            "genre": "Mature Cinematic Drama / Romance",
            "logline_th": "เรื่องราวของครอบครัวไทยในบ้านหลังใหญ่",
            "characters": [{"name": "ภาคิน (Phakin)", "description_th": "นักศึกษาแพทย์ผู้เงียบขรึม"}],
        }) == "Thai"
        assert _infer_bible_default_ethnicity({
            "title": "The clip maker",
            "genre": "Sci-Fi / Dystopian / Adventure",
            "logline_th": "ในโลกที่ล่มสลายเพราะปัญญาประดิษฐ์บ้าคลั่ง",
            "characters": [{"name": "ไคเรน (Kiren)", "description_th": "ชายหนุ่มผู้รอดชีวิต"}],
        }) == ""
        thai_missing_char = {
            "id": "char_pimdao",
            "name": "พิมพ์ดาว (Pimdao)",
            "description_th": "ลูกสาวคนโต ผิวขาวเนียนละเอียด",
            "visual_anchor_en": "A stunning young woman with a doll-like face, milky white skin, long silky hair.",
        }
        p_head_thai, _ = build_character_head_bust_ref_prompt(
            thai_missing_char, "realistic", "webtoon_color", default_ethnicity="Thai"
        )
        assert "thai ethnicity, natural thai facial features;" in p_head_thai.lower()
        jp_char = {
            "id": "char_yuki",
            "name": "ยูกิ",
            "description_th": "หญิงสาวชาวญี่ปุ่น",
            "visual_anchor_en": "Japanese woman in her mid-20s with straight black hair.",
        }
        assert "thai ethnicity" not in _ensure_character_ethnicity_anchor(jp_char["visual_anchor_en"], jp_char, "Thai").lower()
        luk_khrueng_char = {
            "id": "char_alex",
            "name": "อเล็กซ์",
            "description_th": "หนุ่มลูกครึ่งฝรั่งวัย 28 ปี",
            "visual_anchor_en": "Tall man in his late 20s with wavy brown hair.",
        }
        assert "thai ethnicity" not in _ensure_character_ethnicity_anchor(luk_khrueng_char["visual_anchor_en"], luk_khrueng_char, "Thai").lower()
        android_char = {
            "id": "char_lumina",
            "name": "ลูมิน่า (Lumina)",
            "description_th": "หุ่นยนต์แอนดรอยด์สาวอายุ 16 ปี",
            "visual_anchor_en": "Android girl with pale porcelain skin and long silver hair.",
        }
        assert "thai ethnicity" not in _ensure_character_ethnicity_anchor(android_char["visual_anchor_en"], android_char, "Thai").lower()
        print("[PASS] Story-aware ethnicity inference & Thai face-lock fallback guard")

        # Test Cinematography Styles, Framing Focus, Rhythm Auditor & Macro/ECU/Object Ref-Lock
        c_styles = load_cinema_styles()
        assert len(c_styles) == 1 and c_styles[0]["id"] == "classic_balanced", f"Expected single classic_balanced style, got {c_styles}"
        c_obj, c_ratio = resolve_cinema_style({"cinema_style_id": "wong_kar_wai", "artistic_shot_ratio": 0.9}, argparse.Namespace())
        assert c_obj["id"] == "classic_balanced" and c_ratio == 0.0, f"Expected classic_balanced with 0.0, got {c_obj['id']} / {c_ratio}"

        assert infer_framing_focus({
            "shot_type": "Macro Body Detail",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "Tight macro shot of [char_neuy]'s trembling fingers gripping the linen sheet, face cropped out of frame.",
        }) == "body_detail"
        assert infer_framing_focus({
            "shot_type": "Extreme Close-up (ECU)",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "Extreme close-up of [char_neuy]'s glistening eyes and parted lips in warm amber lamp light.",
        }) == "face_ecu"
        assert infer_framing_focus({
            "shot_type": "Symbolic Insert",
            "character_ids": [],
            "keyframe_prompt_en": "Warm sunlight beam cutting through floating dust motes above an untouched teacup on the wooden table.",
        }) == "object_atmosphere"
        assert infer_framing_focus({
            "shot_type": "Close-up",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "Front close-up of [char_neuy] looking down at a smartphone held in both hands.",
        }) == "full_scene"

        # Physics linter allows macro body_detail crops without false off_frame_unseen_hands or missing_eyes_closed
        assert audit_shot_physics({
            "framing_focus": "body_detail",
            "shot_type": "Macro Body Detail",
            "thai_story_beat": "เธอนอนหลับตาแต่นิ้วมือกำผ้าปูแน่น",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "Tight macro shot of [char_neuy]'s pale fingers clenching the wrinkled white cotton bedsheet in soft amber lamp light, face and head cropped out of frame.",
        }) == []
        assert audit_shot_physics({
            "framing_focus": "object_atmosphere",
            "shot_type": "Symbolic Insert",
            "character_ids": [],
            "keyframe_prompt_en": "Macro still life of a cracked ceramic teacup steaming quietly on the wooden windowsill under slanted golden afternoon light.",
        }) == []

        # Rhythm auditor catches consecutive duplicate shot_types & low artistic ratio
        monotone_shots = [
            {"shot_type": "Medium Shot", "framing_focus": "full_scene"},
            {"shot_type": "Medium Shot", "framing_focus": "full_scene"},
            {"shot_type": "Wide Establishing", "framing_focus": "full_scene"},
            {"shot_type": "Over-the-Shoulder", "framing_focus": "full_scene"},
        ]
        r_map = audit_storyboard_rhythm(monotone_shots, artistic_ratio=0.40, cinema_style=c_obj)
        assert any(c == "monotonous_consecutive_shot_type" for c, _ in r_map.get(2, []))
        assert not any(c == "artistic_variety_needed" for pairs in r_map.values() for c, _ in pairs)

        # Macro / ECU / Object Ref-Lock prompt checks
        p_body_detail = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Fingertips on Glass",
                "framing_focus": "body_detail",
                "shot_type": "Macro Body Detail",
                "camera_angle": "Low-angle",
                "character_ids": ["char_neuy"],
                "keyframe_prompt_en": "Tight macro detail of [char_neuy]'s slender fingers resting on the rain-streaked glass windowpane, sleeve cuff visible, face and head cropped out of frame.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png")],
            has_loc_ref=True,
            intensity="sfw",
        )
        assert "single-subject frame with exactly 1 person" not in p_body_detail.lower()
        assert "match exact face" not in p_body_detail.lower()
        assert "cropped out of frame" in p_body_detail.lower()
        assert "background bokeh & palette lock" in p_body_detail.lower()

        p_face_ecu = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Trembling Lips ECU",
                "framing_focus": "face_ecu",
                "shot_type": "Extreme Close-up (ECU)",
                "camera_angle": "Eye-level",
                "character_ids": ["char_neuy"],
                "keyframe_prompt_en": "Extreme close-up of [char_neuy]'s parted lips and lower cheek catching warm bedside lamp glow.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png")],
            has_loc_ref=True,
            intensity="sfw",
        )
        assert "extreme close-up" in p_face_ecu.lower()
        assert "single-subject frame with exactly 1 person" not in p_face_ecu.lower()

        p_obj_ins = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Rain on Sill",
                "framing_focus": "object_atmosphere",
                "shot_type": "Symbolic Insert",
                "camera_angle": "Top-down overhead",
                "character_ids": [],
                "keyframe_prompt_en": "Atmospheric insert of raindrops pooling beside a folded handwritten note on the teak table.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png")],
            has_loc_ref=True,
            intensity="sfw",
        )
        assert "zero extra people added" in p_obj_ins.lower()
        assert "<image1>" in p_obj_ins  # Location ref shifts to <image1> when char refs are stripped

        # Smart Camera-Aware Location Ref Routing: free camera for zoom, worm's-eye, bird's-eye, OTS, Dutch
        assert should_attach_location_ref({"shot_type": "Wide Establishing", "camera_angle": "Eye-level"})[0] is True
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Eye-level"})[0] is True
        assert should_attach_location_ref({"shot_type": "Close-up", "camera_angle": "Eye-level"})[0] is False
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Low-angle Worm's-eye view"})[0] is False
        assert should_attach_location_ref({"shot_type": "Wide Shot", "camera_angle": "Bird's-eye top-down overhead"})[0] is False
        assert should_attach_location_ref({"shot_type": "Over-the-Shoulder", "camera_angle": "Eye-level"})[0] is False
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Dutch angle"})[0] is False
        assert should_attach_location_ref({"shot_type": "Macro Body Detail", "camera_angle": "Eye-level"}, framing_focus="body_detail")[0] is False
        assert should_attach_location_ref({"shot_type": "Wide Shot", "camera_angle": "Rear view"})[0] is False
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Side profile"})[0] is False
        assert should_attach_location_ref({"shot_type": "Wide Shot", "camera_angle": "Reverse angle"})[0] is False
        assert should_attach_location_ref({"shot_type": "Wide Shot", "camera_angle": "Eye-level", "keyframe_prompt_en": "Shot on 24mm ultra-wide lens from behind the sofa."})[0] is False
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Eye-level", "thai_story_beat": "ถ่ายมุมเงยให้ตัวละครดูน่าเกรงขาม"})[0] is False
        assert should_attach_location_ref({"shot_type": "Medium Shot", "camera_angle": "Eye-level", "keyframe_prompt_en": "Todd stands looking down with a pained expression."})[0] is True
        p_dutch = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Dutch Corridor",
                "shot_type": "Medium Shot",
                "camera_angle": "Dutch angle",
                "location_id": "loc_bed",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Dutch angle shot of [char_din] standing in the hallway.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din.png")],
            has_loc_ref=False,
            intensity="sfw",
            loc_map={"loc_bed": {"visual_prompt_en": "Modern Thai bedroom, sofa on the left side, window on the right side, warm wood walls."}},
        )
        assert "tilted horizon" in p_dutch.lower()
        assert "on the left side" not in p_dutch.lower() and "on the right side" not in p_dutch.lower()
        p_with_loc_style = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Wide Bedroom",
                "shot_type": "Wide Shot",
                "camera_angle": "Eye-level",
                "location_id": "loc_bed",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Wide shot of [char_din] walking across the bedroom.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din.png")],
            has_loc_ref=True,
            intensity="sfw",
            loc_map=test_loc_map,
        )
        assert "do not copy the camera angle" in p_with_loc_style.lower()

        # 2-Pass Location Re-angle unit tests
        assert classify_camera_angle_key({"shot_type": "Wide Establishing", "camera_angle": "Eye-level"}) is None
        assert classify_camera_angle_key({"shot_type": "Close-up", "camera_angle": "Low-angle"}) is None
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Eye-level", "keyframe_prompt_en": "Todd stands looking down with a pained expression."}) is None
        assert classify_camera_angle_key({"shot_type": "Wide Shot", "camera_angle": "Low-angle worm's-eye view"}) == "worms_eye"
        assert classify_camera_angle_key({"shot_type": "Wide Shot", "camera_angle": "Bird's-eye top-down"}) == "birds_eye"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Low-angle"}) == "low_angle"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "High-angle"}) == "high_angle"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Dutch angle"}) == "dutch"
        assert classify_camera_angle_key({"shot_type": "Wide Shot", "camera_angle": "Reverse angle"}) == "reverse"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Over-the-Shoulder"}) == "ots"
        assert classify_camera_angle_key({"shot_type": "Wide Shot", "camera_angle": "Rear view"}) == "rear"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Side profile"}) == "side_profile"
        assert classify_camera_angle_key({"shot_type": "Medium Shot", "camera_angle": "Eye-level", "thai_story_beat": "ถ่ายมุมเงยในห้องนั่งเล่น"}) == "low_angle"

        p_reangle = build_location_reangle_prompt(
            loc_obj={"visual_prompt_en": "Warm modern Thai bedroom, bed on the left side, window on the right side.", "lighting_lock_en": "warm amber lamp light"},
            angle_key="reverse",
            style_dir="Photorealistic 35mm cinema still, sharp focus, rich textures",
            engine="qwen21",
        )
        assert "zero people" in p_reangle.lower()
        assert "<image1>" in p_reangle
        assert "reverse 180-degree" in p_reangle.lower()
        assert "on the left side" not in p_reangle.lower()

        p_pass2 = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Reverse Bedroom",
                "shot_type": "Wide Shot",
                "camera_angle": "Reverse angle",
                "location_id": "loc_bed",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Reverse angle wide shot of [char_din] standing by the bedroom door.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din.png")],
            has_loc_ref=True,
            loc_reangled=True,
            intensity="sfw",
            loc_map=test_loc_map,
        )
        assert "re-angled environment plate" in p_pass2.lower()
        assert "already framed from this shot's requested camera angle" in p_pass2.lower()
        assert "do not copy the camera angle" not in p_pass2.lower()
        p_worm = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Worm Eye Corridor",
                "shot_type": "Wide Shot",
                "camera_angle": "Low-angle worm's-eye view",
                "location_id": "loc_bed",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Low-angle worm's-eye view looking up at [char_din] standing in the doorway.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "char_din.png")],
            has_loc_ref=False,
            intensity="sfw",
            loc_map=test_loc_map,
        )
        assert p_worm.lower().startswith("candid film still, wide shot, low-angle worm's-eye view"), "Camera framing must come FIRST"
        assert "setting continuity" in p_worm.lower()
        assert "preserve the exact room layout" not in p_worm.lower()
        print("[PASS] Cinema styles, framing_focus inference, rhythm auditor, macro/ECU/object & camera-aware location ref")

        # Regression Tests: Continuity, Anti-Cloning, Camera Hijack, Body-Detail Ref, Prop Occlusion & Multi-Moment Guard
        # 1. Shot 1 "looking down" in Eye-level Medium Shot must NOT trigger Steep Bird's-eye view
        p_shot1_lookdown = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Classroom Humiliation",
                "shot_type": "Medium Shot",
                "camera_angle": "Eye-level",
                "character_ids": ["char_din", "char_todd"],
                "keyframe_prompt_en": "[char_todd] (Todd) stands in the center, looking down with a pained expression while [char_din] (Din) grabs his shoulder.",
            },
            char_map={"char_din": test_char_map["char_din"], "char_todd": char_todd},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_todd", "todd.png")],
            has_loc_ref=False,
        )
        assert "bird's-eye" not in p_shot1_lookdown.lower(), "Character 'looking down' must not trigger Bird's-eye overhead"
        assert p_shot1_lookdown.count("<image1>") <= 2 and p_shot1_lookdown.count("<image2>") <= 2, "Each <imageN> tag must appear at most twice"
        assert "(Todd)" not in p_shot1_lookdown and "(Din)" not in p_shot1_lookdown, "Redundant parenthesized nickname should be stripped"

        # 2. Plain Low-angle must NOT become Extreme Worm's-Eye 60-deg floor shot
        p_plain_low = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Bedside Low Angle",
                "shot_type": "Medium Shot",
                "camera_angle": "Low-angle",
                "character_ids": ["char_din", "char_neuy"],
                "keyframe_prompt_en": "Low-angle medium shot of [char_neuy] lying on the bed while [char_din] leans over her.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
        )
        assert "worm's-eye" not in p_plain_low.lower(), "Plain Low-angle must not be inflated to Extreme Worm's-eye view"

        # 3. body_detail on single-person portrait must return full-body master_path, NOT __single_head.png
        r_body_single = resolve_character_ref_for_shot(tmp_path, char_din_single, framing_focus="body_detail", use_outfit_ref=False)
        assert r_body_single is not None and r_body_single.name == "char_din_single.png", f"Expected full-body ref for body_detail, got {r_body_single}"

        # 4. Prop orientation ("phone's screen is facing away from the camera") must NOT trigger character occlusion
        shot9_prompt = (
            "A medium shot of [char_din] standing next to a bedside table. He is holding a smartphone, setting it up on the wooden surface "
            "to face him and the bed. The phone's screen is facing away from the camera (black back visible). "
            "He looks at the phone with a sinister, determined expression. In the background, the soft-lit bed where [char_neuy] lies is visible."
        )
        assert _is_character_face_occluded(shot9_prompt, "char_din") is False, "Phone facing away must not occlude character face"

        # 5. Empty character_ids / no attached refs must STILL strip raw [char_id] tags
        p_noref = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Close Kiss",
                "shot_type": "Close-up",
                "camera_angle": "Eye-level",
                "character_ids": [],
                "keyframe_prompt_en": "A close-up of [char_din] leaning over [char_neuy], kissing her lips.",
            },
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[],
            has_loc_ref=False,
        )
        assert "[char_din]" not in p_noref and "[char_neuy]" not in p_noref, "Raw [char_id] tags must never leak when refs are empty"

        # 6. Cross-shot sleeping state carry-over & wake transition (Shots 7 -> 11 -> 15)
        seq_sleep_shots = [
            {
                "shot_id": 7,
                "chapter_index": 2,
                "location_id": "loc_bed",
                "continuity_mode": "new_cut",
                "thai_story_beat": "ดินยืนข้างเตียงของเนยที่กำลังหลับลึกด้วยฤทธิ์ยา",
                "character_ids": ["char_din", "char_neuy"],
                "keyframe_prompt_en": "[char_neuy] lies still on the bed, her eyes completely closed in deep sleep. [char_din] stands beside the bed watching her.",
            },
            {
                "shot_id": 8,
                "chapter_index": 2,
                "location_id": "loc_bed",
                "continuity_mode": "continue_prev",
                "framing_focus": "body_detail",
                "thai_story_beat": "ดินปลดกระดุมเสื้อนอนของเนย",
                "character_ids": ["char_din"],
                "keyframe_prompt_en": "Macro body detail of [char_din]'s hands unbuttoning the woman's silk nightgown, face cropped out of frame.",
            },
            {
                "shot_id": 11,
                "chapter_index": 2,
                "location_id": "loc_bed",
                "continuity_mode": "continue_prev",
                "thai_story_beat": "ดินสอดนิ้วเข้าไปในร่างเธอ",
                "character_ids": ["char_din", "char_neuy"],
                "keyframe_prompt_en": "[char_neuy] lies on her back on the bed in white lace underwear. [char_din] kneels between her legs.",
            },
            {
                "shot_id": 15,
                "chapter_index": 3,
                "location_id": "loc_bed",
                "continuity_mode": "continue_prev",
                "thai_story_beat": "เนยเริ่มรู้สึกตัวและตกใจสุดขีด",
                "character_ids": ["char_neuy"],
                "keyframe_prompt_en": "Extreme close-up of [char_neuy]'s face. Her eyes are wide with sudden terror and shock, pupils dilated.",
            },
        ]
        s_map = infer_sleeping_chars_across_shots(seq_sleep_shots, test_char_map)
        assert s_map[7] == {"char_neuy"}, f"Expected only char_neuy sleeping in Shot 7, got {s_map[7]}"
        assert s_map[11] == {"char_neuy"}, f"Expected char_neuy sleep carry-over in Shot 11, got {s_map[11]}"
        assert s_map[15] == set(), f"Expected char_neuy to wake up in Shot 15, got {s_map[15]}"

        p_shot11 = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=seq_sleep_shots[2],
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_din", "din.png"), ("char_neuy", "neuy.png")],
            has_loc_ref=False,
            sleeping_char_ids=s_map[11],
        )
        assert "eyes completely closed" in p_shot11.lower(), "Carried-over sleeping character must get eyes-closed lock in prompt"
        assert "override open eyes from reference" in p_shot11.lower()

        # 7. New physics checks: multi_moment_action_chain, OTS foreground contradiction, unlisted_tagged_char, thai_gibberish_loop, cross-shot missing_eyes_closed
        assert "multi_moment_action_chain" in _codes({
            "character_ids": ["char_din", "char_neuy"],
            "keyframe_prompt_en": "[char_din] leans over [char_neuy] on the bed. The scene ends with him collapsing beside her holding a smartphone.",
        })
        assert "occluded_face_contradiction:char_neuy" in _codes({
            "shot_type": "Over-the-Shoulder",
            "character_ids": ["char_din", "char_neuy"],
            "keyframe_prompt_en": "Over-the-shoulder shot from behind [char_neuy]'s shoulder. [char_din] leans in close. Her face is visible in the foreground, filled with fear and tears.",
        })
        assert "unlisted_tagged_char:char_neuy" in _codes({
            "character_ids": ["char_din"],
            "keyframe_prompt_en": "Medium shot of [char_din] by the bedside table while [char_neuy] lies in the background.",
        })
        assert "thai_gibberish_loop" in _codes({
            "character_ids": ["char_din"],
            "thai_story_beat": "ก้องกระชากร่างรดา",
            "dialogue_or_narration_th": "งัฑฑมฑม... ฑมนแฑฑมฑมเฑมแฑฑมฑมเฑมแฑฑม",
            "keyframe_prompt_en": "Medium shot of [char_din] standing by the bed in dim warm bedroom lighting.",
        })
        assert "missing_eyes_closed:char_neuy" in {
            c for c, _ in audit_shot_physics(seq_sleep_shots[2], sleeping_char_ids=s_map[11], char_map=test_char_map)
        }
        # 8. Anti-camera-staring: zero pink-elephant phrases, missing_gaze_direction linter, front-loaded gaze steer & off-axis master ref
        for bad_tok in ("staring at the lens", "looking at the lens", "twisting outward to pose"):
            assert bad_tok not in p_shot1_lookdown.lower(), f"Pink-elephant phrase leaked into positive prompt: {bad_tok}"
            assert bad_tok not in p_locked.lower(), f"Pink-elephant phrase leaked into positive prompt: {bad_tok}"
            assert bad_tok not in p_explicit.lower(), f"Pink-elephant phrase leaked into positive prompt: {bad_tok}"
        no_gaze_shot = {
            "shot_type": "Medium Close-up",
            "camera_angle": "Eye-level",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "In a warm living room, [char_neuy] sits on a plush sofa holding a wrapped cookie with a gentle smile.",
        }
        assert "missing_gaze_direction" in _codes(no_gaze_shot), "Shots without explicit gaze/profile must be flagged"
        p_steered_gaze = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=no_gaze_shot,
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_neuy", "neuy.png")],
            has_loc_ref=False,
        )
        assert "captured in candid three-quarter profile with head level and eyes directed off-frame to the side" in p_steered_gaze.lower()
        assert "slightly off-axis to the side" in p_master.lower()

        # 9. Local Qwen-Image 2.1 model routing, turbo LoRA logic, low-VRAM workflow & FLUX tag sanitization
        assert is_qwen21_model_name("qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors") is True
        assert is_qwen21_model_name("rayQwen21_turboV13Int8convrot.safetensors") is True
        assert is_qwen21_model_name("flux3Klein_klein_pruned_int8.safetensors") is False
        assert needs_qwen_omni_turbo_lora("qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors") is True
        assert needs_qwen_omni_turbo_lora("rayQwen21_turboV13Int8convrot.safetensors") is False
        wf_local_ray = build_qwen21_image_workflow(
            prompt="Test local Qwen21",
            negative_prompt="",
            width=1024,
            height=576,
            clip_name="qwen3vl_8b_nvfp4_heretic.safetensors",
            seed=12345,
            prefix="Test_Local_Qwen",
            ref_images=["ref1.png", "ref2.png"],
            use_turbo_lora=False,
            unet_name="rayQwen21_turboV13Int8convrot.safetensors",
            cache_device="cpu",
            low_vram=True,
            steps=8,
        )
        assert wf_local_ray["10"]["inputs"]["unet_name"] == "rayQwen21_turboV13Int8convrot.safetensors"
        assert wf_local_ray["12"]["inputs"]["device"] == "cpu"
        assert wf_local_ray["12"]["inputs"]["model"] == ["10", 0]
        assert "11" not in wf_local_ray
        assert wf_local_ray["5"]["inputs"]["resolution"] == 448
        assert wf_local_ray["14"]["inputs"]["steps"] == 8
        p_flux_sanitized = build_panel_prompt_with_refs(
            engine="local_flux",
            shot=no_gaze_shot,
            char_map=test_char_map,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[],
            has_loc_ref=False,
        )
        assert "[char_neuy]" not in p_flux_sanitized.lower(), "Raw [char_id] must not leak into local_flux prompt"
        print("[PASS] Continuity carry-over, anti-cloning, camera angle guard, prop occlusion, gaze steer & physics regression tests")

        # 10. Wardrobe continuity with shot['wardrobe'] + scene_outfits_map
        w_chars = {
            "char_a": {
                "id": "char_a",
                "name": "Alice",
                "visual_anchor_en": "Thai woman, mid-20s, long straight black hair",
                "hair_lock_en": "long straight jet-black hair with center part",
                "default_outfit_en": "white linen blouse and beige trousers",
            },
            "char_b": {
                "id": "char_b",
                "name": "Bella",
                "visual_anchor_en": "Thai woman, mid-20s, short wavy brown bob hair",
                "hair_lock_en": "chin-length wavy dark-brown bob hair",
                "default_outfit_en": "navy blazer and white skirt",
            },
        }
        w_scene_outfits = {
            "char_a__red_dress": {
                "outfit_id": "char_a__red_dress",
                "char_id": "char_a",
                "label_th": "ชุดเดรสสีแดง",
                "outfit_prompt_en": "crimson red silk evening dress",
            },
            "char_a__pajamas": {
                "outfit_id": "char_a__pajamas",
                "char_id": "char_a",
                "label_th": "ชุดนอน",
                "outfit_prompt_en": "pastel blue cotton pajamas",
            },
        }
        w_shots = [
            {
                "location_id": "loc_hall",
                "thai_story_beat": "อลิซยืนคุยกับเบลล่าในห้อง",
                "character_ids": ["char_a"],
                "wardrobe": {"char_a": "char_a__red_dress:full"},
                "keyframe_prompt_en": "[char_a] wearing a crimson red silk evening dress standing by the window.",
            },
            {
                "location_id": "loc_hall",
                "thai_story_beat": "อลิซยังคงคุยต่อในห้องเดิม",
                "character_ids": ["char_a"],
                "wardrobe": {"char_a": "char_a__pajamas:full"},
                "keyframe_prompt_en": "[char_a] wearing pastel blue cotton pajamas standing by the window.",
            },
        ]
        w_issues, w_fixes = audit_storyboard_wardrobe_continuity(
            w_shots,
            char_lookup=w_chars,
            scene_outfits_map=w_scene_outfits,
        )
        assert any(c == "unexpected_outfit_flip:char_a" for c, _ in w_issues.get(2, [])), (
            f"Expected unexpected_outfit_flip on shot 2, got {w_issues}"
        )
        assert w_fixes.get(2, {}).get("char_a") == "char_a__red_dress", (
            f"Expected enforced fix 'char_a__red_dress', got {w_fixes}"
        )

        # 11. Context-aware cinematic framing & scale guards in audit_storyboard_rhythm
        scale_shots = [
            {
                "shot_type": "Close-up",
                "framing_focus": "full_scene",
                "character_ids": ["c1", "c2", "c3", "c4", "c5"],
                "thai_story_beat": "ทุกคนหันมามองกัน",
                "keyframe_prompt_en": "Five people gathered in the room.",
            },
            {
                "shot_type": "Close-up",
                "framing_focus": "full_scene",
                "character_ids": ["c1"],
                "thai_story_beat": "โถงใหญ่พระราชวังอันอลังการตระการตา",
                "keyframe_prompt_en": "Grand hall of a majestic palace with soaring marble columns.",
            },
            {
                "shot_type": "Wide Shot",
                "framing_focus": "full_scene",
                "character_ids": ["c1", "c2", "c3", "c4"],
                "thai_story_beat": "ทั้งสี่คนเดินคุยกัน",
                "keyframe_prompt_en": "Four people walking across the courtyard.",
            },
            {
                "shot_type": "Medium Shot",
                "framing_focus": "full_scene",
                "character_ids": ["c1"],
                "thai_story_beat": "อลิซมองออกไปนอกหน้าต่าง",
                "keyframe_prompt_en": "One woman looking out the window.",
            },
        ]
        s_map = audit_storyboard_rhythm(scale_shots, artistic_ratio=0.50, cinema_style=c_obj)
        assert any(c == "tight_shot_too_many_chars" for c, _ in s_map.get(1, [])), (
            f"Expected tight_shot_too_many_chars on shot 1, got {s_map}"
        )
        assert any(c == "grand_location_needs_wide" for c, _ in s_map.get(2, [])), (
            f"Expected grand_location_needs_wide on shot 2, got {s_map}"
        )
        assert not any(c == "artistic_variety_needed" for c, _ in s_map.get(1, [])), "Must not force 5-char group shot to artistic insert"
        assert not any(c == "artistic_variety_needed" for c, _ in s_map.get(2, [])), "Must not force grand location shot to artistic insert"
        assert not any(c == "artistic_variety_needed" for c, _ in s_map.get(3, [])), "Must not force 4-char group shot to artistic insert"

        # 12. Dual-Ref, explicit char_ref_kinds (filename without "outfit"), same-gender disambiguation & anti-swap
        p_dual = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Two Women Talking",
                "framing_focus": "full_scene",
                "shot_type": "Medium Two-Shot",
                "camera_angle": "Eye-level",
                "character_ids": ["char_a", "char_b"],
                "wardrobe": {"char_a": "char_a__red_dress:full", "char_b": "char_b__blazer:full"},
                "keyframe_prompt_en": (
                    "[char_a] stands on frame-left facing right while [char_a] gestures gently; "
                    "[char_b] stands on frame-right facing left listening."
                ),
            },
            char_map=w_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a_pajamas.png"), ("char_b", "char_b_blazer.png")],
            has_loc_ref=True,
            intensity="sfw",
            char_ref_kinds=["scene_outfit", "scene_outfit"],
            char_head_ref_indices={"char_a": 3, "char_b": 4},
            loc_ref_index=5,
        )
        assert "never swap outfits or hairstyles between characters" in p_dual.lower(), (
            f"Missing anti-swap clause: {p_dual}"
        )
        assert "<image3>" in p_dual and "<image4>" in p_dual and "<image5>" in p_dual, (
            f"Dual-Ref/Location tag indices mismatch: {p_dual}"
        )
        assert "the woman (long straight jet-black hair" in p_dual.lower(), (
            f"Expected same-gender disambiguated hair label on repeated [char_a]: {p_dual}"
        )
        assert "exact outfit/clothing design and natural body proportions from <image1>" in p_dual.lower(), (
            f"Expected explicit scene_outfit lock even without 'outfit' in filename: {p_dual}"
        )
        p_ots = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "OTS Check",
                "framing_focus": "full_scene",
                "shot_type": "Over-the-Shoulder",
                "camera_angle": "Eye-level",
                "character_ids": ["char_a", "char_b"],
                "keyframe_prompt_en": "Over-the-shoulder shot from behind [char_a] on the right looking toward [char_b] seated on the left.",
            },
            char_map=w_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a.png"), ("char_b", "char_b.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "behind one person's" not in p_ots.lower(), f"Old phantom OTS phrasing still present: {p_ots}"
        assert "two-person diagonal over-the-shoulder composition" in p_ots.lower(), f"Missing positive 2-person OTS guard: {p_ots}"
        assert "no extra unnamed foreground person" not in p_ots.lower(), f"Pink-elephant negative phrasing must not appear in positive OTS prompt: {p_ots}"
        print("[PASS] Wardrobe continuity (wardrobe+scene_outfits), framing scale guards, Dual-Ref & same-gender anti-swap")

        # 18. Local Tela MiniMax-H3-Image settings & Qwen 2.1 preservation
        assert is_minimax_h3_image_model_name("minimax_h3_image_pruned_int8_convrot.safetensors")
        assert is_minimax_h3_image_model_name("minimax-h3-image-int4.safetensors")
        assert not is_minimax_h3_image_model_name(DEFAULT_LOCAL_MODEL)
        assert not is_minimax_h3_image_model_name("rayQwen21_turboV13Int8convrot.safetensors")
        assert not is_minimax_h3_image_model_name("flux3Klein_klein_pruned_int8.safetensors")
        assert TELA_MINIMAX_ASPECT_PRESETS == {
            "16:9": (2560, 1440),
            "9:16": (1440, 2560),
            "1:1": (1920, 1920),
        }
        assert TELA_MINIMAX_HEAD_REF_SIZE == (1920, 1920)
        assert TELA_MINIMAX_PORTRAIT_REF_SIZE == (1568, 2368)
        for rw, rh in list(TELA_MINIMAX_ASPECT_PRESETS.values()) + [
            TELA_MINIMAX_HEAD_REF_SIZE,
            TELA_MINIMAX_PORTRAIT_REF_SIZE,
        ]:
            assert rw % 32 == 0 and rh % 32 == 0, f"Tela size must be multiple of 32: {rw}x{rh}"
        assert FLUX_ASPECT_PRESETS == {
            "16:9": (1024, 576),
            "9:16": (576, 1024),
            "1:1": (1024, 1024),
        }, "Qwen 2.1 / FLUX_ASPECT_PRESETS must remain unchanged"

        ref1 = tmp_dir / "ref1.png"
        ref2 = tmp_dir / "ref2.jpg"
        ref1.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 16)
        ref2.write_bytes(b"\xff\xd8\xff\xe0" + b"1" * 16)
        mm_payload = build_local_flux_generate_payload(
            full_prompt="Test scene with <Picture 1> and <Picture 2>",
            negative_prompt="blurry",
            width=2550,
            height=1445,
            steps=6,
            cfg=1.0,
            model_name="minimax_h3_image_pruned_int8_convrot.safetensors",
            ref_image_paths=[ref1, ref2],
        )
        assert mm_payload["width"] % 32 == 0 and mm_payload["height"] % 32 == 0
        assert mm_payload["width"] == 2560 and mm_payload["height"] == 1440
        assert mm_payload["steps"] == 6 and mm_payload["cfg"] == 1.0
        assert mm_payload["sampler_name"] == "euler"
        assert mm_payload["batch_size"] == 1
        assert mm_payload["method"] == "none"
        assert mm_payload["face_crop_mode"] == "full_body"
        assert "face_image_base64" not in mm_payload
        assert list(mm_payload["multi_faces"].keys()) == ["01", "02"]
        assert mm_payload["multi_faces"]["01"].startswith("data:image/png;base64,")
        assert mm_payload["multi_faces"]["02"].startswith("data:image/jpeg;base64,")

        flux_ref_payload = build_local_flux_generate_payload(
            full_prompt="Test FLUX.3 native ref scene",
            negative_prompt="blurry",
            width=1024,
            height=576,
            steps=8,
            cfg=1.0,
            model_name="flux3Klein_klein_pruned_int8.safetensors",
            ref_image_paths=[ref1, ref2],
        )
        assert flux_ref_payload["method"] == "none"
        assert flux_ref_payload["face_crop_mode"] == "full_body"
        assert flux_ref_payload["face_image_base64"].startswith("data:image/png;base64,")
        assert flux_ref_payload["face_image_2_base64"].startswith("data:image/jpeg;base64,")
        assert "multi_faces" not in flux_ref_payload

        qw_ref_payload = build_local_flux_generate_payload(
            full_prompt="Test Qwen fallback native ref",
            negative_prompt="blurry",
            width=1024,
            height=576,
            steps=8,
            cfg=1.0,
            model_name=DEFAULT_LOCAL_MODEL,
            ref_image_paths=[ref1],
        )
        assert qw_ref_payload["method"] == "none"
        assert qw_ref_payload["face_crop_mode"] == "full_body"
        assert qw_ref_payload["face_image_base64"].startswith("data:image/png;base64,")
        assert "multi_faces" not in qw_ref_payload

        qw_payload = build_local_flux_generate_payload(
            full_prompt="Test Qwen scene",
            negative_prompt="blurry",
            width=1024,
            height=576,
            steps=8,
            cfg=1.0,
            model_name=DEFAULT_LOCAL_MODEL,
        )
        assert qw_payload["width"] == 1024 and qw_payload["height"] == 576
        assert qw_payload["steps"] == 8 and qw_payload["cfg"] == 1.0
        assert "sampler_name" not in qw_payload
        assert "multi_faces" not in qw_payload
        assert "method" not in qw_payload
        print("[PASS] Local Tela MiniMax-H3-Image 2K/PDD/native-ref payload & Qwen 2.1 preservation")

        # 19. Pose Transfer & Stale Wardrobe Protection (Nude / Torn / Unbuttoned / Multi-mention / Possessive)
        pose_test_dir = tmp_dir / "pose_wardrobe_proj"
        (pose_test_dir / "bible" / "refs").mkdir(parents=True, exist_ok=True)
        (pose_test_dir / "bible" / "outfits").mkdir(parents=True, exist_ok=True)
        for rel_p in [
            "bible/refs/char_rada.png",
            "bible/refs/char_rada__head_bust.png",
            "bible/refs/char_chai.png",
            "bible/refs/char_chai__head_bust.png",
            "bible/outfits/char_rada__outfit_01.png",
            "bible/outfits/char_chai__outfit_01.png",
        ]:
            (pose_test_dir / rel_p).write_bytes(b"\x89PNG\r\n\x1a\n" + b"X" * 6000)

        pose_chars = {
            "char_rada": {
                "id": "char_rada",
                "name": "รดา",
                "visual_anchor_en": "Thai woman, slender fair skin",
                "default_outfit_en": "long crimson silk evening dress",
            },
            "char_chai": {
                "id": "char_chai",
                "name": "ชัย",
                "visual_anchor_en": "Thai man, muscular tanned skin",
                "default_outfit_en": "dark rugged work shirt and trousers",
            },
        }
        # Possessive unbuttoning: Chai unbuttons Rada's dress -> Rada is disrupted, Chai stays clothed!
        unbutton_prompt = (
            "Medium close-up of [char_chai]'s large hands quickly unbuttoning the top of [char_rada]'s crimson silk dress. "
            "The fabric parts open to reveal her bare breasts."
        )
        assert _is_char_undressed_or_disrupted(unbutton_prompt, "char_rada") is True, "Rada's dress unbuttoned must be disrupted"
        assert _is_char_undressed_or_disrupted(unbutton_prompt, "char_chai") is False, "Chai unbuttoning Rada's dress must NOT mark Chai disrupted"

        # Repeated [char_rada] mention + stale full wardrobe must STILL switch Rada to head_bust.png!
        stale_nude_shot = {
            "title": "Garden Pose",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Three-quarter side angle",
            "character_ids": ["char_chai", "char_rada"],
            "wardrobe": {
                "char_rada": "char_rada__outfit_01",
                "char_chai": "char_chai__outfit_01",
            },
            "keyframe_prompt_en": (
                "Medium shot. [char_chai] kneels in his dark rugged work shirt, gently cupping the face of [char_rada]. "
                "[char_rada] stands completely naked before him in the garden."
            ),
        }
        rada_ref = resolve_character_ref_for_shot(
            pose_test_dir,
            pose_chars["char_rada"],
            framing_focus="full_scene",
            use_outfit_ref=False,
            shot=stale_nude_shot,
            raw_prompt=stale_nude_shot["keyframe_prompt_en"],
        )
        chai_ref = resolve_character_ref_for_shot(
            pose_test_dir,
            pose_chars["char_chai"],
            framing_focus="full_scene",
            use_outfit_ref=False,
            shot=stale_nude_shot,
            raw_prompt=stale_nude_shot["keyframe_prompt_en"],
        )
        assert rada_ref is not None and rada_ref.name == "char_rada__head_bust.png", (
            f"Stale full wardrobe on naked shot must use head_bust.png, got {rada_ref}"
        )
        assert chai_ref is not None and chai_ref.name == "char_chai__outfit_01.png", (
            f"Clothed partner must still use scene outfit ref, got {chai_ref}"
        )

        # Mixed clothed + naked pose_lead must NOT blindly force "and outfit"
        p_pose_mixed = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=stale_nude_shot,
            char_map=pose_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_chai", "char_chai__outfit_01.png"), ("char_rada", "char_rada__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            pose_ref_index=3,
            pose_ref_mode="image",
            char_ref_kinds=["scene_outfit", "head_bust"],
        )
        assert "face, hair, skin tone, and outfit," not in p_pose_mixed.lower(), (
            f"Mixed nude/clothed pose_lead must not blanket-lock outfit: {p_pose_mixed}"
        )
        assert "never force intact reference outfits" in p_pose_mixed.lower(), (
            f"Expected mixed pose_lead anti-reclothe guard: {p_pose_mixed}"
        )

        # Fully nude / torn-clothed pose_lead must explicitly forbid copying intact clothing
        torn_shot = {
            "title": "Torn Dress Pose",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Side angle",
            "character_ids": ["char_rada"],
            "wardrobe": {"char_rada": "char_rada__outfit_01:partial"},
            "keyframe_prompt_en": "[char_rada] stands in her torn crimson silk dress pulled open over her shoulders.",
        }
        p_pose_torn = build_panel_prompt_with_refs(
            engine="minimax_h3",
            shot=torn_shot,
            char_map=pose_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_rada", "char_rada__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            pose_ref_index=2,
            pose_ref_mode="image",
            char_ref_kinds=["head_bust"],
        )
        assert "do not copy intact clothing from any reference image" in p_pose_torn.lower(), (
            f"Torn/partial pose_lead must forbid copying intact ref clothes: {p_pose_torn}"
        )

        # Fully clothed pose_lead still preserves "and outfit"
        clothed_pose_shot = {
            "title": "Gala Pose",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "character_ids": ["char_rada"],
            "wardrobe": {"char_rada": "char_rada__outfit_01:full"},
            "keyframe_prompt_en": "[char_rada] stands gracefully wearing her long crimson silk evening dress.",
        }
        p_pose_clothed = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=clothed_pose_shot,
            char_map=pose_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_rada", "char_rada__outfit_01.png")],
            has_loc_ref=False,
            intensity="sfw",
            pose_ref_index=2,
            pose_ref_mode="image",
            char_ref_kinds=["scene_outfit"],
        )
        assert "strictly preserving their face, hair, skin tone, and outfit," in p_pose_clothed.lower(), (
            f"Fully clothed pose_lead should still lock outfit: {p_pose_clothed}"
        )
        print("[PASS] Pose transfer clothing-state guards (nude, torn/unbuttoned, mixed & clothed)")

        # 20. Rolling wardrobe memory, inline garment binding, action_blocking, static grip check & Pass-2 trigger
        roll_chars = {
            "char_a": {
                "id": "char_a",
                "name": "อลิซ",
                "visual_anchor_en": "Thai woman, long black hair",
                "default_outfit_en": "white cotton t-shirt and jeans",
            },
            "char_b": {
                "id": "char_b",
                "name": "บอส",
                "visual_anchor_en": "Thai man, short black hair",
                "default_outfit_en": "charcoal tailored suit jacket and white dress shirt",
            },
        }
        roll_outfits = {
            "char_a__silk_blue": {
                "outfit_id": "char_a__silk_blue",
                "char_id": "char_a",
                "label_th": "ชุดผ้าไหมสีฟ้า",
                "outfit_prompt_en": "pale blue silk blouse and pleated navy midi skirt",
            },
            "char_b__navy_blazer": {
                "outfit_id": "char_b__navy_blazer",
                "char_id": "char_b",
                "label_th": "สูทกรมท่า",
                "outfit_prompt_en": "navy blazer over crisp white linen shirt",
            },
        }
        roll_shots = [
            {"shot_id": 1, "location_id": "loc_cafe", "character_ids": ["char_a"], "wardrobe": {"char_a": "char_a__silk_blue:full"}},
            {"shot_id": 2, "location_id": "loc_cafe", "character_ids": ["char_b"], "wardrobe": {"char_b": "char_b__navy_blazer:full"}},
        ]
        rolled = _compute_rolling_wardrobe_state(roll_shots, roll_chars, roll_outfits)
        assert "char_a" in rolled and rolled["char_a"]["base_outfit_id"] == "char_a__silk_blue", (
            f"Rolling wardrobe lost off-screen char_a: {rolled}"
        )
        known_block = _format_known_scene_outfits_block(roll_outfits, roll_chars)
        assert "char_a__silk_blue" in known_block and "char_b__navy_blazer" in known_block, (
            f"Known scene outfits block missing IDs: {known_block}"
        )
        p_bound = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Cafe Handoff",
                "framing_focus": "full_scene",
                "shot_type": "Medium Two-Shot",
                "camera_angle": "Eye-level",
                "character_ids": ["char_a", "char_b"],
                "wardrobe": {"char_a": "char_a__silk_blue:full", "char_b": "char_b__navy_blazer:full"},
                "keyframe_prompt_en": (
                    "[char_a] stands on frame-left facing right in three-quarter profile, right fingers wrapped around the ceramic mug handle lifted to chest height; "
                    "[char_b] stands on frame-right facing left listening attentively with left palm resting on the teak table."
                ),
            },
            char_map=roll_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a__silk_blue.png"), ("char_b", "char_b__navy_blazer.png")],
            has_loc_ref=False,
            intensity="sfw",
            char_ref_kinds=["scene_outfit", "scene_outfit"],
            scene_outfits_map=roll_outfits,
        )
        assert "<image1> (wearing pale blue silk blouse" in p_bound.lower(), (
            f"Expected inline garment binding on <image1>: {p_bound}"
        )
        assert "<image2> (wearing navy blazer" in p_bound.lower(), (
            f"Expected inline garment binding on <image2>: {p_bound}"
        )

        # Hand management rules removed: natural prop verbs should NOT be flagged
        vague_prop_issues = {
            c for c, _ in audit_shot_physics({
                "framing_focus": "full_scene",
                "shot_type": "Medium Shot",
                "character_ids": ["char_a"],
                "thai_story_beat": "อลิซถือแก้วกาแฟและยื่นให้บอส",
                "keyframe_prompt_en": "[char_a] stands in three-quarter profile looking down while holding a coffee mug near the cafe table in warm afternoon light.",
            })
        }
        assert "vague_hand_prop_interaction" not in vague_prop_issues, (
            f"Did not expect vague_hand_prop_interaction flag after removing hand rules, got {vague_prop_issues}"
        )

        # Pass-2 trigger & action_blocking schema preservation
        assert _shot_needs_pass2_expansion({"framing_focus": "full_scene", "character_ids": ["char_a", "char_b"], "keyframe_prompt_en": "word " * 180}), (
            "Expected Pass-2 trigger for multi-char shot"
        )
        built_blk = build_empty_shot(
            shot_id=99,
            chapter_index=1,
            chapter_title="Ch1",
            raw={
                "character_ids": ["char_a"],
                "location_id": "loc_cafe",
                "keyframe_prompt_en": "Test prompt.",
                "action_blocking": {
                    "char_a": {
                        "spatial_slot": "midground-left",
                        "body_facing": "45 deg right",
                        "right_hand": "right fingers around mug handle",
                        "left_hand": "left palm flat on table",
                        "prop_contact": "mug clear of saucer",
                    }
                },
                "needs_pose_ref": True,
                "pose_hint_en": "leaning over table offering mug",
            },
            valid_char_ids={"char_a"},
            valid_loc_ids={"loc_cafe"},
        )
        assert built_blk.get("action_blocking", {}).get("char_a", {}).get("spatial_slot") == "midground-left"
        assert built_blk.get("needs_pose_ref") is True
        assert built_blk.get("pose_hint_en") == "leaning over table offering mug"
        print("[PASS] Rolling wardrobe lock, inline garment binding, static grip check & action_blocking schema")

        # 21. Single-person multi-angle head refs (side/back) & automatic angle-aware selection
        ang_side_p, ang_side_bg = build_character_head_angle_ref_prompt(
            roll_chars["char_a"],
            angle="side",
            visual_style="realistic",
            engine="qwen21",
            has_head_ref=True,
            default_ethnicity="Thai",
        )
        ang_back_p, ang_back_bg = build_character_head_angle_ref_prompt(
            roll_chars["char_a"],
            angle="back",
            visual_style="realistic",
            engine="qwen21",
            has_head_ref=True,
            default_ethnicity="Thai",
        )
        assert "90-degree side profile" in ang_side_p.lower() and "<image1>" in ang_side_p, (
            f"Unexpected side head prompt: {ang_side_p}"
        )
        assert "strictly viewed from behind" in ang_back_p.lower() and "face completely hidden" in ang_back_p.lower(), (
            f"Unexpected back head prompt: {ang_back_p}"
        )
        assert ang_side_bg == "neutral light-grey" and ang_back_bg == "neutral light-grey"

        assert _detect_character_head_angle(
            "Over-the-shoulder shot from behind [char_a] looking toward [char_b].", "char_a"
        ) == "back"
        assert _detect_character_head_angle(
            "[char_a] stands in true side profile gazing out the cafe window.", "char_a"
        ) == "side"
        assert _detect_character_head_angle(
            "[char_a] stands in natural three-quarter profile speaking softly.", "char_a"
        ) == "front"

        ang_test_dir = tmp_path / "ang_refs_test"
        ang_refs_dir = ang_test_dir / "bible" / "refs"
        ang_refs_dir.mkdir(parents=True, exist_ok=True)
        for fn in ("char_a__head_bust.png", "char_a__head_side.png", "char_a__head_back.png", "char_a.png"):
            (ang_refs_dir / fn).write_bytes(b"PNGDATA" * 1000)

        assert _resolve_character_head_angle_path(ang_test_dir, "char_a", "side").name == "char_a__head_side.png"
        assert _resolve_character_head_angle_path(ang_test_dir, "char_a", "back").name == "char_a__head_back.png"
        assert _resolve_character_head_angle_path(ang_test_dir, "char_a", "front").name == "char_a__head_bust.png"

        # Occluded Dual-Ref prompt must lock rear hairstyle/head from head_tag (NOT eyes/nose/lips)
        p_occ_dual = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "title": "Rear Dual Ref",
                "framing_focus": "full_scene",
                "shot_type": "Over-the-Shoulder",
                "camera_angle": "Eye-level",
                "character_ids": ["char_a", "char_b"],
                "wardrobe": {"char_a": "char_a__silk_blue:full", "char_b": "char_b__navy_blazer:full"},
                "keyframe_prompt_en": (
                    "Over-the-shoulder shot from behind [char_a] (strictly seen from behind, back of head and shoulders only, face completely hidden away from camera) "
                    "looking toward [char_b] facing left in three-quarter profile."
                ),
            },
            char_map=roll_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a__silk_blue.png"), ("char_b", "char_b__navy_blazer.png")],
            has_loc_ref=False,
            intensity="sfw",
            char_ref_kinds=["scene_outfit", "scene_outfit"],
            char_head_ref_indices={"char_a": 3, "char_b": 4},
            scene_outfits_map=roll_outfits,
        )
        assert "match rear hairstyle, back of head, faint edge of ear, and neck silhouette strictly from <image3>" in p_occ_dual.lower(), (
            f"Expected occluded Dual-Ref rear head lock on <image3>: {p_occ_dual}"
        )
        assert "lock exact face, eyes, nose, lips, skin tone, and hairstyle strictly from <image4>" in p_occ_dual.lower(), (
            f"Expected visible Dual-Ref face lock on <image4>: {p_occ_dual}"
        )
        print("[PASS] Multi-angle single-person head refs (side/back) & automatic angle-aware selection")

        # 21B. OTS phantom 3rd-person & "from behind the blurred shoulder of [char_id]" regression tests
        ots_blurred_of_prompt = (
            "Over-the-shoulder cinematic shot from behind the blurred shoulder of [char_a]. "
            "In the sharp midground, [char_b] leans in aggressively close to her ear with a sinister smirk. "
            "[char_a] sits frozen in the foreground, her face turned toward him with wide, glistening eyes filled with unshed tears and visible terror."
        )
        assert _is_character_face_occluded(ots_blurred_of_prompt, "char_a") is True, (
            "Expected _is_character_face_occluded to detect 'from behind the blurred shoulder of [char_a]'"
        )
        assert _is_character_face_occluded(ots_blurred_of_prompt, "char_b") is False
        ots_broken_codes = {
            c for c, _ in audit_shot_physics(
                {
                    "shot_type": "Over-the-Shoulder",
                    "camera_angle": "Eye-level",
                    "character_ids": ["char_b", "char_a"],
                    "keyframe_prompt_en": ots_blurred_of_prompt,
                },
                valid_char_ids={"char_a", "char_b"},
                char_map=roll_chars,
            )
        }
        assert "occluded_face_contradiction:char_a" in ots_broken_codes, (
            f"Expected occluded_face_contradiction:char_a on duplicate-tagged OTS face, got {ots_broken_codes}"
        )
        ots_phantom_codes = {
            c for c, _ in audit_shot_physics(
                {
                    "shot_type": "Over-the-Shoulder",
                    "camera_angle": "Eye-level",
                    "character_ids": ["char_a", "char_b"],
                    "keyframe_prompt_en": (
                        "Over-the-shoulder perspective shot, foreground shoulder softly blurred. "
                        "[char_a] sits on the left turning her face toward [char_b] with wide fearful eyes. "
                        "[char_b] leans forward on the right with a cold smirk looking directly at her."
                    ),
                },
                valid_char_ids={"char_a", "char_b"},
                char_map=roll_chars,
            )
        }
        assert "ots_phantom_third_person" in ots_phantom_codes, (
            f"Expected ots_phantom_third_person when OTS has 2 visible faces and no occluded foreground char, got {ots_phantom_codes}"
        )
        ots_clean_codes = {
            c for c, _ in audit_shot_physics(
                {
                    "shot_type": "Over-the-Shoulder",
                    "camera_angle": "Eye-level",
                    "character_ids": ["char_b", "char_a"],
                    "keyframe_prompt_en": (
                        "Over-the-shoulder cinematic shot from behind the softly blurred left shoulder and back of head of [char_a] "
                        "(strictly seen from behind in foreground left, back of head and silk shoulder only, face completely hidden away from camera). "
                        "In the sharp midground right, [char_b] leans slightly forward in three-quarter profile looking directly at her with a cold calculating smirk."
                    ),
                },
                valid_char_ids={"char_a", "char_b"},
                char_map=roll_chars,
            )
        }
        assert "ots_phantom_third_person" not in ots_clean_codes and "occluded_face_contradiction:char_a" not in ots_clean_codes, (
            f"Clean 2-person OTS must not trigger OTS defects, got {ots_clean_codes}"
        )
        assert "extra unnamed foreground person" not in p_occ_dual.lower(), (
            f"Positive OTS framing_prefix must not contain pink-elephant negative wording: {p_occ_dual}"
        )
        print("[PASS] OTS 2-person geometry, 'from behind the blurred shoulder of [cid]' occlusion & phantom 3rd-person checks")

        # 21C. TV / Gaming shared-screen viewing axis & multi-char gaze override regression tests
        tv_game_shot = {
            "title": "The Chaos of the Living Room",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "thai_story_beat": "วินและกลุ่มเพื่อนกำลังนั่งดูเกมอย่างสนุกสนานบนโซฟา ท่ามกลางเสียงหัวเราะในห้องรับแขกที่วุ่นวาย",
            "character_ids": ["char_a", "char_b"],
            "keyframe_prompt_en": (
                "Medium shot in a dimly lit living room. Seated side by side on the sofa, [char_a] leans forward holding a game controller, "
                "eyes locked forward on the off-frame television screen ahead, face illuminated by the flickering blue light of the television screen. "
                "Beside him, [char_b] cheers excitedly looking in the same forward direction toward the off-frame screen."
            ),
        }
        p_tv_game = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=tv_game_shot,
            char_map=roll_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a.png"), ("char_b", "char_b.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "facing directly toward each other" not in p_tv_game.lower(), (
            f"TV/gaming shot must NOT tell characters to face each other: {p_tv_game}"
        )
        assert "looking toward each other" not in p_tv_game.lower(), (
            f"TV/gaming shot must NOT inject 'looking toward each other': {p_tv_game}"
        )
        assert "toward their conversation partner" not in p_tv_game.lower(), (
            f"TV/gaming shot must NOT inject 'toward their conversation partner': {p_tv_game}"
        )
        assert "television" not in p_tv_game.lower() and "tv screen" not in p_tv_game.lower(), (
            f"Front-reaction TV/gaming shot must sanitize literal 'television'/'tv screen' nouns so model never draws a TV behind viewers: {p_tv_game}"
        )
        assert "forward off-frame" in p_tv_game.lower(), (
            f"Front-reaction TV/gaming shot must orient all viewers in the same forward off-frame direction: {p_tv_game}"
        )
        attach_tv_loc, tv_loc_reason = should_attach_location_ref(tv_game_shot, framing_focus="full_scene")
        assert attach_tv_loc is False, (
            f"Front-reaction TV/gaming shot must auto-skip base Location Ref image so TV wall is not pasted behind viewers, got {(attach_tv_loc, tv_loc_reason)}"
        )
        p_tv_game_with_loc_map = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={**tv_game_shot, "location_id": "loc_living"},
            char_map=roll_chars,
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a.png"), ("char_b", "char_b.png")],
            has_loc_ref=False,
            loc_map={
                "loc_living": {
                    "visual_prompt_en": "A dimly lit modern Thai living room with dark green walls, plush beige sofa, and a large glowing flat-screen television mounted on the wall showing a video game.",
                    "lighting_lock_en": "Dim moody indoor evening light",
                }
            },
            intensity="sfw",
        )
        assert "television" not in p_tv_game_with_loc_map.lower() and "flat-screen" not in p_tv_game_with_loc_map.lower(), (
            f"Text-only loc_snippet must strip TV nouns on front-reaction TV shots: {p_tv_game_with_loc_map}"
        )
        tv_paradox_codes = {
            c for c, _ in audit_shot_physics(
                {
                    "shot_type": "Medium Shot",
                    "camera_angle": "Eye-level",
                    "thai_story_beat": "วินและเพื่อนเล่นเกมหน้าจอทีวีในห้องรับแขก",
                    "character_ids": ["char_a", "char_b"],
                    "keyframe_prompt_en": (
                        "Medium shot in a dimly lit living room. [char_a] leans forward with his face illuminated by the blue light of a large television screen, "
                        "while [char_b] cheers beside him."
                    ),
                },
                valid_char_ids={"char_a", "char_b"},
                char_map=roll_chars,
            )
        }
        assert "impossible_tv_behind_viewers" in tv_paradox_codes, (
            f"Expected impossible_tv_behind_viewers when front-reaction shot mentions 'television screen', got {tv_paradox_codes}"
        )
        tv_rear_clean_codes = {
            c for c, _ in audit_shot_physics(
                {
                    "shot_type": "Over-the-Shoulder",
                    "camera_angle": "Eye-level",
                    "thai_story_beat": "วินและเพื่อนเล่นเกมหน้าจอทีวีในห้องรับแขก",
                    "character_ids": ["char_a", "char_b"],
                    "keyframe_prompt_en": (
                        "Rear view from behind the sofa looking past [char_a] (strictly seen from behind, back of head and shoulders only) "
                        "and [char_b] (strictly seen from behind, back of head and shoulders only) toward a large glowing television screen on the far wall ahead."
                    ),
                },
                valid_char_ids={"char_a", "char_b"},
                char_map=roll_chars,
            )
        }
        assert "impossible_tv_behind_viewers" not in tv_rear_clean_codes, (
            f"Rear-view TV-watching shot should be allowed to show the TV screen ahead, got {tv_rear_clean_codes}"
        )
        print("[PASS] TV/gaming one-side-only sanitizer, gaze override & impossible_tv_behind_viewers validator")

        # Concealed peeking / Frame-within-Frame validation & framing prefix regression tests
        broken_peek_shot = {
            "title": "The Hidden Observer",
            "framing_focus": "full_scene",
            "shot_type": "Medium Close-up",
            "camera_angle": "Eye-level",
            "character_ids": ["char_a"],
            "thai_story_beat": "กานต์ยืนแอบดูอยู่หลังเสาปูนด้วยความรู้สึกที่ปนเปกันระหว่างอับอายและหลงใหล",
            "keyframe_prompt_en": (
                "A medium close-up of [char_a], a 16-year-old Thai boy with short black hair. "
                "He is standing partially hidden behind an old concrete pillar in a three-quarter profile facing right. "
                "His hands are clenched tightly at his sides."
            ),
        }
        peek_issues = [code for code, _ in audit_shot_physics(broken_peek_shot, valid_char_ids={"char_a"})]
        assert "peeking_missing_foreground_occlusion" in peek_issues, f"Expected peeking_missing_foreground_occlusion, got {peek_issues}"
        assert "peeking_exposes_hidden_limbs" in peek_issues, f"Expected peeking_exposes_hidden_limbs, got {peek_issues}"

        fixed_peek_shot = {
            "title": "The Hidden Observer",
            "framing_focus": "full_scene",
            "shot_type": "Frame-within-Frame",
            "camera_angle": "Eye-level",
            "character_ids": ["char_a"],
            "thai_story_beat": "กานต์ยืนแอบดูอยู่หลังเสาปูนด้วยความรู้สึกที่ปนเปกันระหว่างอับอายและหลงใหล",
            "keyframe_prompt_en": (
                "Frame-within-frame peeking shot, shallow depth of field. FOREGROUND LEFT, closest to the lens occupying the left 45% of the frame: "
                "a massive rough weathered concrete pillar, dark and heavily blurred, physically blocking the left side of the image. "
                "MIDGROUND directly behind the pillar's vertical edge: [char_a], a 16-year-old Thai boy with short black hair in a grey t-shirt, "
                "stands tucked behind the concrete pillar with his left shoulder, left half of his torso, and left side of his face physically cut off and blocked behind the edge. "
                "Only the right half of his face and his right eye lean cautiously past the pillar edge, gazing off-frame right."
            ),
        }
        fixed_peek_issues = [code for code, _ in audit_shot_physics(fixed_peek_shot, valid_char_ids={"char_a"})]
        assert not any(c.startswith("peeking_") for c in fixed_peek_issues), f"Fixed peeking shot should pass peeking checks, got {fixed_peek_issues}"

        p_peek = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=fixed_peek_shot,
            char_map={"char_a": {"name": "Karn", "visual_anchor_en": "16-year-old Thai boy with short black hair"}},
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_a", "char_a.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "frame-within-frame concealed peeking composition" in p_peek.lower(), (
            f"Expected Frame-within-Frame peeking prefix in prompt: {p_peek}"
        )
        # Multi-character foreground-observer peeking (3-char eavesdropping behind white pillar)
        broken_multi_peek = {
            "title": "The Showroom Encounter",
            "framing_focus": "full_scene",
            "shot_type": "Frame-within-Frame",
            "camera_angle": "Eye-level",
            "character_ids": ["char_rin", "char_sia", "char_karn"],
            "thai_story_beat": "รินยืนคุยกับเสี่ยทรงพลที่โชว์รูมรถยนต์ โดยมีกานต์แอบมองอยู่หลังเสา",
            "keyframe_prompt_en": (
                "Photorealistic cinematic film still, 35mm lens. A frame-within-frame composition where a massive, smooth white architectural pillar "
                "occupies the foreground-left, creating a dark blurred edge that frames the scene. "
                "In the midground-center, [char_rin] stands gesturing toward a car. "
                "Facing her from the midground-right is [char_sia] gripping her arm. "
                "In the foreground-left, tucked behind the white pillar, [char_karn] is seen from a rear view, his head and shoulders peeking out as he observes the interaction with a sincere, observant gaze."
            ),
        }
        mp_issues = {code for code, _ in audit_shot_physics(broken_multi_peek, valid_char_ids={"char_rin", "char_sia", "char_karn"})}
        assert "peeking_blocker_lighting_contradiction" in mp_issues, f"Expected peeking_blocker_lighting_contradiction, got {mp_issues}"
        assert "peeking_z_order_scrambled" in mp_issues, f"Expected peeking_z_order_scrambled, got {mp_issues}"
        assert "occluded_face_contradiction:char_karn" in mp_issues, f"Expected occluded_face_contradiction:char_karn, got {mp_issues}"

        fixed_multi_peek = {
            "title": "The Showroom Encounter",
            "framing_focus": "full_scene",
            "shot_type": "Frame-within-Frame",
            "camera_angle": "Eye-level",
            "character_ids": ["char_karn", "char_rin", "char_sia"],
            "thai_story_beat": "รินยืนคุยกับเสี่ยทรงพลที่โชว์รูมรถยนต์ โดยมีกานต์แอบมองอยู่หลังเสา",
            "keyframe_prompt_en": (
                "Photorealistic cinematic film still, 35mm lens, voyeuristic frame-within-frame depth-layered shot. "
                "Closest to the lens on the foreground-left filling the left 32% of the frame from top to bottom stands a massive, solid smooth white cylindrical architectural showroom pillar, softly out of focus with natural cool grey shading on its camera-facing side. "
                "Immediately tucked behind the pillar's right edge in the near foreground, [char_karn] is seen strictly from a rear three-quarter back view — only the back of his head, short dark hair, and right shoulder peek narrowly past the pillar edge while the left half of his torso and arm are physically blocked and cut off behind the solid white column. "
                "A wide empty span of polished showroom floor separates him across a clear distance from the background conversation. "
                "Farther back and noticeably smaller in the midground-right, completely unaware of him and facing only each other, [char_rin] stands gesturing toward a sleek display car while [char_sia] faces her with his right fingers gripping her upper arm."
            ),
        }
        mp_fixed_issues = {code for code, _ in audit_shot_physics(fixed_multi_peek, valid_char_ids={"char_rin", "char_sia", "char_karn"})}
        assert not any(c.startswith("peeking_") or c.startswith("occluded_face_") for c in mp_fixed_issues), (
            f"Fixed multi-char peeking shot should pass peeking & occlusion checks, got {mp_fixed_issues}"
        )
        p_multi_peek = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=fixed_multi_peek,
            char_map={
                "char_karn": {"name": "Karn", "visual_anchor_en": "young Thai man with short dark hair"},
                "char_rin": {"name": "Rin", "visual_anchor_en": "Thai woman"},
                "char_sia": {"name": "Sia", "visual_anchor_en": "stout Thai man"},
            },
            style_dir="Photorealistic 35mm cinema still",
            attached_char_refs=[("char_karn", "char_karn.png"), ("char_rin", "char_rin.png"), ("char_sia", "char_sia.png")],
            has_loc_ref=False,
            intensity="sfw",
        )
        assert "depth-separated voyeuristic shot" in p_multi_peek.lower(), (
            f"Expected depth-separated voyeuristic prefix in multi-char peeking prompt: {p_multi_peek}"
        )
        assert "facing directly toward each other" not in p_multi_peek.lower(), (
            f"Multi-char peeking prompt must NOT pull observer into conversation: {p_multi_peek}"
        )
        assert "tuck the hiding subject deeper in the midground" not in p_multi_peek.lower(), (
            f"Multi-char foreground-observer prompt must NOT contradict foreground placement: {p_multi_peek}"
        )
        assert "never a flat black" not in p_multi_peek.lower() and "do not turn head" not in p_multi_peek.lower(), (
            f"Qwen21 peeking prompt must stay positive-only (no pink-elephant negative phrasing): {p_multi_peek}"
        )
        # Rear-head ref routing for peeking observers + ear-edge occlusion + 'peers through' linter
        assert _is_character_face_occluded("[char_a] tucked behind the pillar, faint edge of his ear and back of his head visible.", "char_a")
        assert _is_concealed_peeking_shot({"shot_type": "Frame-within-Frame", "thai_story_beat": "กานต์แอบมองหลังเสา"}, "")
        shot_127_like = {
            "title": "Karn's Observation",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "character_ids": ["char_a"],
            "thai_story_beat": "กานต์นั่งอยู่ที่โต๊ะเขียนหนังสือและลอบมองผ่านประตูห้องครัวที่แง้มไว้",
            "keyframe_prompt_en": (
                "Medium shot. [char_a] sits at the table leaning right as he peers through a gap in a kitchen door."
            ),
        }
        s127_issues = [c for c, _ in audit_shot_physics(shot_127_like, valid_char_ids={"char_a"})]
        assert "peeking_missing_foreground_occlusion" in s127_issues, f"Expected peeking catch for 'peers through', got {s127_issues}"
        peek_ref_dir = tmp_dir / "peek_ref_test"
        (peek_ref_dir / "bible" / "refs").mkdir(parents=True, exist_ok=True)
        (peek_ref_dir / "bible" / "outfits").mkdir(parents=True, exist_ok=True)
        for p_rel in (
            "bible/outfits/char_a__outfit_01.png",
            "bible/refs/char_a__head_back.png",
            "bible/refs/char_a__head_bust.png",
            "bible/refs/char_a.png",
        ):
            (peek_ref_dir / p_rel).write_bytes(b"\x89PNG" + b"0" * 6000)
        resolved_peek_ref = resolve_character_ref_for_shot(
            peek_ref_dir,
            {"id": "char_a", "ref_image_rel": "bible/refs/char_a.png"},
            framing_focus="full_scene",
            face_occluded=True,
            use_outfit_ref=True,
            shot={"wardrobe": {"char_a": "char_a__outfit_01"}},
            prefer_head_back_only=True,
        )
        assert resolved_peek_ref is not None and resolved_peek_ref.name == "char_a__head_back.png", (
            f"Expected char_a__head_back.png for concealed observer peek, got {resolved_peek_ref}"
        )
        print("[PASS] Concealed peeking / Frame-within-Frame physics checks, positive-only prompts & __head_back.png routing")

        # Motorcycle / Pillion passenger inline tandem geometry & 2 female postures (straddle vs sidesaddle) regression tests
        broken_moto_shot = {
            "title": "Night Ride Home",
            "framing_focus": "full_scene",
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level front",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เขากำลังขี่มอเตอร์ไซค์โดยมีเธอนั่งซ้อนท้ายอยู่ข้างหลัง",
            "keyframe_prompt_en": (
                "Medium front view of a motorcycle at night. [char_a] sits on the motorcycle gripping the handlebars looking forward. "
                "[char_b] sits beside him in a white shirt and dark skirt looking straight ahead."
            ),
        }
        moto_issues = {code for code, _ in audit_shot_physics(broken_moto_shot, valid_char_ids={"char_a", "char_b"})}
        assert "motorcycle_pillion_side_by_side" in moto_issues, f"Expected motorcycle_pillion_side_by_side, got {moto_issues}"
        assert "motorcycle_pillion_missing_posture" in moto_issues, f"Expected motorcycle_pillion_missing_posture, got {moto_issues}"
        assert "motorcycle_dead_on_front_angle" in moto_issues, f"Expected motorcycle_dead_on_front_angle, got {moto_issues}"

        skirt_moto_msg = dict(audit_shot_physics(broken_moto_shot, valid_char_ids={"char_a", "char_b"})).get(
            "motorcycle_pillion_missing_posture", ""
        )
        assert "SIDESADDLE" in skirt_moto_msg and "LEFT side" in skirt_moto_msg, (
            f"Expected sidesaddle guidance for skirt beat, got: {skirt_moto_msg}"
        )

        valid_straddle_shot = {
            "title": "Highway Cruise",
            "framing_focus": "full_scene",
            "shot_type": "Medium Wide",
            "camera_angle": "90-degree side profile",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เธอใส่กางเกงยีนส์นั่งคร่อมซ้อนท้ายมอเตอร์ไซค์กอดเอวเขา",
            "keyframe_prompt_en": (
                "Lateral 90-degree side-profile shot of a motorcycle moving right along a dimly lit street. "
                "[char_a] sits at the front facing right with both hands gripping the handlebars. "
                "[char_b] in jeans sits directly behind [char_a] on the rear pillion seat facing forward, "
                "straddling the narrow seat with one leg on each side and feet resting on the left and right rear footpegs, "
                "both arms wrapped firmly around his waist."
            ),
        }
        straddle_issues = [c for c, _ in audit_shot_physics(valid_straddle_shot, valid_char_ids={"char_a", "char_b"}) if c.startswith("motorcycle_")]
        assert not straddle_issues, f"Valid straddle shot should pass motorcycle checks, got {straddle_issues}"

        valid_sidesaddle_shot = {
            "title": "Win Ride",
            "framing_focus": "full_scene",
            "shot_type": "Medium Wide",
            "camera_angle": "Front 3/4 diagonal from the left",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เธอใส่กระโปรงนั่งไพล่ข้างซ้อนท้ายมอเตอร์ไซค์กลับบ้าน",
            "keyframe_prompt_en": (
                "Front 3/4 diagonal shot from the left side of a Honda Wave motorcycle on a quiet alley at night. "
                "[char_a] sits at the front straddling the seat, leaning slightly forward gripping both handlebars facing down the road. "
                "[char_b] wearing a white blouse and black skirt sits directly behind [char_a] on the rear pillion seat staggered behind his back along the single-file centerline, "
                "sitting sidesaddle with her torso rotated 90 degrees to the left away from the right-side exhaust pipe, "
                "both knees pressed neatly together and both legs draped off the left side with both feet resting on the left rear footpeg; "
                "her right hand grips his waist and her left hand holds the rear grab rail."
            ),
        }
        sidesaddle_issues = [c for c, _ in audit_shot_physics(valid_sidesaddle_shot, valid_char_ids={"char_a", "char_b"}) if c.startswith("motorcycle_")]
        assert not sidesaddle_issues, f"Valid sidesaddle shot should pass motorcycle checks, got {sidesaddle_issues}"

        conflicting_moto_shot = {
            "title": "Mixed Posture",
            "framing_focus": "full_scene",
            "shot_type": "Medium Wide",
            "camera_angle": "90-degree side profile",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เธอนั่งซ้อนท้ายมอเตอร์ไซค์",
            "keyframe_prompt_en": (
                "Side-profile shot of a scooter. [char_a] sits at the front holding the handlebars. "
                "[char_b] sits directly behind him on the rear pillion seat straddling the seat while sitting sidesaddle with both legs draped off the left side."
            ),
        }
        conflict_issues = {c for c, _ in audit_shot_physics(conflicting_moto_shot, valid_char_ids={"char_a", "char_b"})}
        assert "motorcycle_pillion_conflicting_posture" in conflict_issues, f"Expected conflict error, got {conflict_issues}"

        parked_talk_shot = {
            "title": "Handing Helmet",
            "framing_focus": "full_scene",
            "shot_type": "Medium Two-Shot",
            "camera_angle": "Eye-level 3/4",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "ทั้งสองยืนคุยกันข้างรถมอเตอร์ไซค์ที่จอดอยู่",
            "keyframe_prompt_en": (
                "Medium two-shot outside a shophouse. [char_a] stands beside a parked motorcycle on frame-left facing right. "
                "[char_b] stands on frame-right facing left listening to him."
            ),
        }
        parked_issues = [c for c, _ in audit_shot_physics(parked_talk_shot, valid_char_ids={"char_a", "char_b"}) if c.startswith("motorcycle_")]
        assert not parked_issues, f"Standing beside parked motorcycle must not trigger pillion defects, got {parked_issues}"
        print("[PASS] Motorcycle / pillion tandem inline geometry & 2 female postures (straddle vs sidesaddle)")

        # 25. Nudity/partial-undress wardrobe continuity & sleeping insertion placement (story_my63s6kg regression)
        shot82_san = sanitize_shot_prompt_deterministic(
            "A high-angle close-up shot of [char_5230a8] (Rin) as her professional blouse is being pulled back by a [char_db377e] (pub staff).",
            sleeping_char_ids={"char_5230a8"},
            char_map={"char_5230a8": {"visual_anchor_en": "Thai woman", "description_th": "หญิงม่าย"}},
        )
        assert "by a, her eyes completely closed" not in shot82_san, f"Sleep phrase broke phrase before [char_db377e]: {shot82_san}"
        assert "[char_5230a8] (Rin), with her eyes completely closed," in shot82_san, f"Expected clean clause insertion: {shot82_san}"
        assert "by a [char_db377e] (pub staff)." in shot82_san, f"Next character phrase must stay intact: {shot82_san}"

        undress_chars = {
            "char_rin": {"id": "char_rin", "name": "ริน", "default_outfit_en": "car showroom sales uniform, professional blouse and skirt"},
            "char_staff": {"id": "char_staff", "name": "พนักงาน", "default_outfit_en": "dark pub staff uniform"},
        }
        undress_outfits = {
            "char_rin__outfit_01": {"outfit_id": "char_rin__outfit_01", "char_id": "char_rin", "label_th": "ชุดทำงาน", "outfit_prompt_en": "car showroom sales uniform, professional blouse and skirt"},
            "char_rin__red_gown": {"outfit_id": "char_rin__red_gown", "char_id": "char_rin", "label_th": "ชุดราตรีสีแดง", "outfit_prompt_en": "fiery red evening gown"},
        }
        undress_shots = [
            {
                "shot_id": 1,
                "location_id": "loc_vip",
                "thai_story_beat": "พนักงานชายกระชากเสื้อผ้าของรินออกจนหมด",
                "character_ids": ["char_rin", "char_staff"],
                "wardrobe": {"char_rin": "char_rin__outfit_01", "char_staff": "char_staff__outfit_01"},
                "keyframe_prompt_en": "[char_rin] lies completely naked on the leather sofa. [char_staff] leans over her in a dark pub staff uniform.",
            },
            {
                "shot_id": 2,
                "location_id": "loc_vip",
                "thai_story_beat": "รินนอนหมดสภาพ",
                "character_ids": ["char_rin"],
                "wardrobe": {"char_rin": "char_rin__outfit_01"},
                "keyframe_prompt_en": "[char_rin] lies exhausted with her clothes completely discarded.",
            },
        ]
        u_issues, u_fixes = audit_storyboard_wardrobe_continuity(undress_shots, char_lookup=undress_chars, scene_outfits_map=undress_outfits)
        assert any(c == "wardrobe_state_mismatch:char_rin" for c, _ in u_issues.get(1, [])), f"Expected wardrobe_state_mismatch on shot 1, got {u_issues}"
        assert u_fixes.get(1, {}).get("char_rin") == "nude", f"Expected promoted fix 'nude' on shot 1, got {u_fixes}"
        rolling_u = _compute_rolling_wardrobe_state(undress_shots[:1], undress_chars, undress_outfits)
        assert rolling_u["char_rin"]["wear_state"] == "nude", f"Expected rolling wear_state='nude', got {rolling_u['char_rin']}"
        r_oid, r_st, r_desc = _resolve_outfit_desc_for_shot_char("char_rin", undress_shots[0], undress_chars, undress_outfits)
        assert r_st == "nude" and "COMPLETELY NUDE" in r_desc, f"Pass-2 must receive nude lock, got {(r_oid, r_st, r_desc)}"
        assert "never soften" in get_intensity_directive("explicit", "realistic").lower()
        print("[PASS] Explicit nudity/partial wardrobe continuity & sleep insertion regression tests")

        # 26. Dynamic rule injection keeps base system prompt lean & triggers conditional packs accurately
        p_plain, packs_plain = _build_storyboard_sys_prompt(
            seg_text="กานต์เดินเข้ามาในห้องเงียบๆ แล้วถอนหายใจเบาๆ ก่อนจะยืนเหม่อมองออกไปนอกหน้าต่าง",
            seg_shot_count=6,
            persona_directive="Stay faithful to the novel excerpt.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="sensual tone",
            intensity="sensual",
            total_characters=2,
        )
        assert not packs_plain, f"Plain indoor scene should not trigger heavy packs, got {packs_plain}"
        assert "MOTORCYCLES/PILLION" not in p_plain and "VEHICLES" not in p_plain and "PEEKING/HIDING" not in p_plain
        p_plain_tok = _estimate_text_tokens(p_plain)
        assert p_plain_tok < 3000, f"Lean base sys_prompt should be <3000 est tok, got {p_plain_tok}"

        p_full, packs_full = _build_storyboard_sys_prompt(
            seg_text="รินนั่งซ้อนท้ายมอเตอร์ไซค์จากตลาด ผ่านแท็กซี่ แล้วแอบมองหลังเสาเห็นมือถือบนโต๊ะในผับ ก่อนถูกกระชากเสื้อผ้าจนเปลือยบนเตียง",
            seg_shot_count=8,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="explicit tone",
            intensity="explicit",
            total_characters=5,
        )
        for expected_pack in ("peeking", "phones", "vehicles", "motorcycle", "table", "crowd", "group4+", "intimate"):
            assert expected_pack in packs_full, f"Expected conditional pack '{expected_pack}' in {packs_full}"
        assert "SIDESADDLE" in p_full and "FOREGROUND obstacle" in p_full and "FLUSH" in p_full
        assert "STRICT CAR vs MOTORCYCLE SEPARATION" in p_full, "Mixed car+moto segment must include mutual-exclusion note"
        print(f"[PASS] Dynamic rule injection (plain={p_plain_tok} est tok, all-packs={_estimate_text_tokens(p_full)} est tok)")

        # 26B. Strict Car vs Motorcycle Rule Separation & Cross-Contamination Linter Tests
        p_moto_only, packs_moto_only = _build_storyboard_sys_prompt(
            seg_text="เขาขับรถมอเตอร์ไซค์พาเธอนั่งซ้อนท้ายเบาะหลังมอเตอร์ไซค์ไปตามซอยเปลี่ยว คนขับมอเตอร์ไซค์เร่งเครื่องเบาๆ",
            seg_shot_count=4,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="sensual tone",
            intensity="sensual",
            total_characters=2,
        )
        assert "motorcycle" in packs_moto_only and "vehicles" not in packs_moto_only, (
            f"Motorcycle-only beat must NOT trigger car ('vehicles') pack, got {packs_moto_only}"
        )
        assert "CAR INTERIOR / 4-WHEEL ENCLOSED VEHICLES" not in p_moto_only
        assert "STRICT CAR vs MOTORCYCLE SEPARATION" not in p_moto_only

        p_car_only, packs_car_only = _build_storyboard_sys_prompt(
            seg_text="เธอนั่งอยู่ในรถยนต์เบาะหลังข้างเขา ขณะคนขับรถเก๋งเลี้ยวเข้าซอยมืด",
            seg_shot_count=4,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="sensual tone",
            intensity="sensual",
            total_characters=2,
        )
        assert "vehicles" in packs_car_only and "motorcycle" not in packs_car_only, (
            f"Car-only beat must NOT trigger 'motorcycle' pack, got {packs_car_only}"
        )
        assert "CAR INTERIOR / 4-WHEEL ENCLOSED VEHICLES" in p_car_only
        assert "MOTORCYCLES / SCOOTERS / 2-WHEEL OPEN VEHICLES" not in p_car_only

        assert _classify_shot_vehicle_mode({"thai_story_beat": "นั่งคุยกันในรถยนต์", "keyframe_prompt_en": "Inside a dark sedan cabin."}) == "car"
        assert _classify_shot_vehicle_mode({"thai_story_beat": "ขับรถมอเตอร์ไซค์ซ้อนท้าย", "keyframe_prompt_en": "Riding a scooter along the road."}) == "motorcycle"
        assert _classify_shot_vehicle_mode({"thai_story_beat": "นั่งคุยกันในห้องนอน", "keyframe_prompt_en": "Two people sitting on a bed."}) == "none"

        car_with_moto_mix = {
            "shot_id": 901,
            "shot_type": "Medium Shot",
            "camera_angle": "Front 3/4",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เสี่ยขับรถยนต์เก๋งพาเธอนั่งมาด้วยกันในรถ",
            "keyframe_prompt_en": (
                "Inside a black sedan cabin. [char_a] sits in front gripping both handlebars facing forward, "
                "while [char_b] sits sidesaddle on the rear pillion seat behind him."
            ),
        }
        car_mix_codes = [c for c, _ in audit_shot_physics(car_with_moto_mix, valid_char_ids={"char_a", "char_b"})]
        assert "car_motorcycle_mix_in_car_shot" in car_mix_codes, f"Expected car_motorcycle_mix_in_car_shot, got {car_mix_codes}"

        moto_with_car_mix = {
            "shot_id": 902,
            "shot_type": "Medium Shot",
            "camera_angle": "Side Profile",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เขาขี่มอเตอร์ไซค์พาเธอนั่งซ้อนท้ายกลับบ้าน",
            "keyframe_prompt_en": (
                "Lateral 90-degree side profile of a Honda Wave motorcycle. [char_a] holds the steering wheel behind the dashboard and windshield, "
                "while [char_b] sits directly behind him on the rear pillion seat straddling the seat."
            ),
        }
        moto_mix_codes = [c for c, _ in audit_shot_physics(moto_with_car_mix, valid_char_ids={"char_a", "char_b"})]
        assert "car_motorcycle_mix_in_moto_shot" in moto_mix_codes, f"Expected car_motorcycle_mix_in_moto_shot, got {moto_mix_codes}"

        # 26C. Moving Car Ghost-Driving, Capacity Overflow, Parked Exception & Cross-Shot Driver/Rider Swap Guards
        ghost_car_shot = {
            "shot_id": 903,
            "shot_type": "Medium Shot",
            "camera_angle": "Front 3/4",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "รถเก๋งกำลังวิ่งไปตามถนนยามค่ำคืน ทั้งสองคุยกัน",
            "keyframe_prompt_en": (
                "Inside a moving black sedan cruising past streetlights. The empty driver's seat is in front, "
                "while [char_a] and [char_b] are both sitting together in the back seat talking."
            ),
        }
        ghost_codes = [c for c, _ in audit_shot_physics(ghost_car_shot, valid_char_ids={"char_a", "char_b"})]
        assert "car_moving_missing_driver" in ghost_codes, f"Expected car_moving_missing_driver, got {ghost_codes}"

        parked_backseat_shot = {
            "shot_id": 904,
            "shot_type": "Medium Shot",
            "camera_angle": "Side Window",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "เขาจอดรถดับเครื่องข้างทางแล้วย้ายมานั่งคุยกับเธอที่เบาะหลัง",
            "keyframe_prompt_en": (
                "Exterior side-window view of a parked black sedan with engine off. The empty front seat is ahead, "
                "while [char_a] and [char_b] are both seated together in the back seat talking quietly."
            ),
        }
        parked_codes = [c for c, _ in audit_shot_physics(parked_backseat_shot, valid_char_ids={"char_a", "char_b"})]
        assert "car_moving_missing_driver" not in parked_codes, f"Parked car back-seat shot must be allowed, got {parked_codes}"

        overcrowded_car_shot = {
            "shot_id": 905,
            "shot_type": "Wide Shot",
            "camera_angle": "Front 3/4",
            "framing_focus": "full_scene",
            "character_ids": ["char_1", "char_2", "char_3", "char_4", "char_5", "char_6"],
            "thai_story_beat": "ทุกคนทั้งหกคนนั่งเบียดกันในรถเก๋ง",
            "keyframe_prompt_en": "Inside the sedan cabin, [char_1] drives while [char_2], [char_3], [char_4], [char_5], and [char_6] sit inside.",
        }
        cap_codes = [c for c, _ in audit_shot_physics(overcrowded_car_shot, valid_char_ids={"char_1", "char_2", "char_3", "char_4", "char_5", "char_6"})]
        assert "car_seat_capacity_overflow" in cap_codes, f"Expected car_seat_capacity_overflow, got {cap_codes}"

        car_swap_seq = [
            {
                "shot_id": 910,
                "shot_type": "Medium Wide",
                "character_ids": ["char_a", "char_b"],
                "thai_story_beat": "เสี่ยขับรถยนต์คุยกับเธอขณะรถวิ่ง",
                "keyframe_prompt_en": "Exterior through-windshield shot of a moving sedan. [char_a] sits in the front-right driver's seat gripping the steering wheel, while [char_b] sits in the front-left passenger seat.",
            },
            {
                "shot_id": 911,
                "shot_type": "Medium Shot",
                "character_ids": ["char_a", "char_b"],
                "thai_story_beat": "ทั้งสองยังคงคุยกันต่อในรถ",
                "keyframe_prompt_en": "Exterior side-window shot of the moving sedan. [char_b] sits in the driver's seat behind the steering wheel, while [char_a] sits in the passenger seat.",
            },
        ]
        car_swap_issues = audit_storyboard_rhythm(car_swap_seq, 0.25, DEFAULT_CINEMA_STYLES[0])
        assert any(c == "car_driver_swapped" for c, _ in car_swap_issues.get(2, [])), f"Expected car_driver_swapped on shot 2, got {car_swap_issues}"

        moto_swap_seq = [
            {
                "shot_id": 912,
                "shot_type": "Medium Wide",
                "character_ids": ["char_a", "char_b"],
                "thai_story_beat": "เขาขี่มอเตอร์ไซค์โดยมีเธอนั่งซ้อนท้าย",
                "keyframe_prompt_en": "Lateral side profile of a motorcycle. [char_a] sits at the front gripping both handlebars, [char_b] sits directly behind on the rear pillion seat.",
            },
            {
                "shot_id": 913,
                "shot_type": "Medium Shot",
                "character_ids": ["char_a", "char_b"],
                "thai_story_beat": "ทั้งสองขี่มอเตอร์ไซค์เลี้ยวเข้าซอย",
                "keyframe_prompt_en": "Front 3/4 diagonal of the motorcycle. [char_b] sits at the front holding both handlebars, [char_a] sits behind on the rear pillion seat.",
            },
        ]
        moto_swap_issues = audit_storyboard_rhythm(moto_swap_seq, 0.25, DEFAULT_CINEMA_STYLES[0])
        assert any(c == "motorcycle_rider_swapped" for c, _ in moto_swap_issues.get(2, [])), f"Expected motorcycle_rider_swapped on shot 2, got {moto_swap_issues}"

        print("[PASS] Strict Car vs Motorcycle rule separation, seat blocking, ghost-driving & driver-swap linter tests")

        # 27. Regression: awake+eyes-closed != unconscious, nude/partial/full-face_ecu wardrobe injection, motorcycle guard
        awake_closed_shots = [
            {
                "shot_id": 131,
                "chapter_index": 2,
                "location_id": "loc_living",
                "continuity_mode": "continue_prev",
                "thai_story_beat": "เสี่ยทรงพลกระซิบข้างหูแม่ ขณะที่แม่หลับตาพริ้มรับสัมผัส",
                "character_ids": ["char_sia", "char_rin"],
                "character_states": {
                    "char_sia": {"consciousness": "awake", "eyes": "open", "posture": "standing"},
                    "char_rin": {"consciousness": "awake", "eyes": "closed", "posture": "standing"},
                },
                "keyframe_prompt_en": "[char_sia] leans close to [char_rin], whispering softly as she closes her eyes.",
            },
            {
                "shot_id": 132,
                "chapter_index": 2,
                "location_id": "loc_living",
                "continuity_mode": "continue_prev",
                "thai_story_beat": "เสี่ยทรงพลซุกไซ้ซอกคอของเธอ",
                "character_ids": ["char_sia", "char_rin"],
                "character_states": {
                    "char_sia": {"consciousness": "awake", "eyes": "open", "posture": "standing"},
                    "char_rin": {"consciousness": "awake", "eyes": "closed", "posture": "standing"},
                },
                "keyframe_prompt_en": "Close-up of [char_sia] whispering near [char_rin]'s neck.",
            },
        ]
        reg_chars = {
            "char_sia": {"id": "char_sia", "name": "เสี่ย", "visual_anchor_en": "Thai man, 52", "default_outfit_en": "deep silk shirt with gold necklace"},
            "char_rin": {"id": "char_rin", "name": "ริน", "visual_anchor_en": "Thai woman, 38", "default_outfit_en": "form-fitting red dress"},
        }
        reg_sleep_map = infer_sleeping_chars_across_shots(awake_closed_shots, reg_chars)
        assert not reg_sleep_map.get(131), f"Awake char closing eyes must NOT be marked unconscious: {reg_sleep_map}"
        assert not reg_sleep_map.get(132), f"Must NOT carry over fake unconscious state to shot 132: {reg_sleep_map}"

        nude_stub_prompt = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "shot_id": 165,
                "shot_type": "Medium Shot",
                "camera_angle": "Eye-level",
                "framing_focus": "full_scene",
                "character_ids": ["char_rin"],
                "wardrobe": {"char_rin": "nude"},
                "thai_story_beat": "รินนอนบนโซฟา",
                "keyframe_prompt_en": "Medium shot of [char_rin] lying on a dark leather sofa under neon lights.",
            },
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_rin", "char_rin__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_kinds=["head_bust"],
        )
        assert "COMPLETELY NUDE" in nude_stub_prompt, f"Expected explicit nude directive on nude stub: {nude_stub_prompt}"

        ecu_clothed_prompt = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "shot_id": 132,
                "shot_type": "Close-up",
                "camera_angle": "Eye-level",
                "framing_focus": "face_ecu",
                "character_ids": ["char_sia"],
                "wardrobe": {"char_sia": "char_sia__outfit_01:full"},
                "thai_story_beat": "เสี่ยทรงพลกระซิบ",
                "keyframe_prompt_en": "Close-up of [char_sia] leaning down.",
            },
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_sia", "char_sia__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_kinds=["head_bust"],
        )
        assert "CLOTHED in [deep silk shirt" in ecu_clothed_prompt, f"Expected clothed guard on face_ecu head_bust ref: {ecu_clothed_prompt}"

        moto_prompt_out = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "shot_id": 143,
                "shot_type": "Medium Wide",
                "camera_angle": "90-degree side profile",
                "framing_focus": "full_scene",
                "character_ids": ["char_sia", "char_rin"],
                "wardrobe": {"char_sia": "char_sia__outfit_01:full", "char_rin": "char_rin__outfit_01:partial"},
                "thai_story_beat": "เธอนั่งซ้อนท้ายมอเตอร์ไซค์",
                "keyframe_prompt_en": "[char_sia] rides a motorcycle with [char_rin] sitting sidesaddle behind him.",
            },
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_sia", "char_sia.png"), ("char_rin", "char_rin__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_kinds=["full_body", "head_bust"],
        )
        assert "Motorcycle Geometry Lock (ONLY 2 people on the motorcycle" in moto_prompt_out, f"Expected moto sidesaddle guard: {moto_prompt_out}"
        assert "lateral 90-degree side profile moving LEFT-TO-RIGHT" in moto_prompt_out, f"Expected left-to-right order: {moto_prompt_out}"
        for bad_cfg1_word in ("fuel tank", "lap", "facing each other", "never "):
            assert bad_cfg1_word not in moto_prompt_out.lower(), f"cfg=1.0 moto_guard must avoid '{bad_cfg1_word}': {moto_prompt_out}"

        # Regression: bedroom/intimate 'straddling' or Thai 'นั่งคร่อม'/'ไพล่ข้าง' without a motorcycle MUST NOT trigger moto_guard or motorcycle pack
        bedroom_straddle_prompt_out = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "shot_id": 36,
                "shot_type": "Medium Shot",
                "camera_angle": "Eye-level",
                "framing_focus": "full_scene",
                "character_ids": ["char_rin", "char_sia"],
                "wardrobe": {"char_rin": "char_rin__outfit_01:partial", "char_sia": "nude"},
                "thai_story_beat": "เช้าวุ่นวายในห้องนอน เธอนั่งคร่อมอยู่บนตัวเขาบนเตียงยับยู่ยี่",
                "keyframe_prompt_en": "A wide shot of a luxury villa bedroom, messy large bed. [char_rin] is sitting on top of [char_sia], straddling him with her knees spread wide.",
            },
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_rin", "char_rin.png"), ("char_sia", "char_sia.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_kinds=["full_body", "full_body"],
        )
        assert "Motorcycle Geometry Lock" not in bedroom_straddle_prompt_out, (
            f"Bedroom straddling shot must NEVER inject Motorcycle Geometry Lock: {bedroom_straddle_prompt_out}"
        )
        assert "motorcycle" not in bedroom_straddle_prompt_out.lower(), (
            f"Bedroom straddling shot must NEVER mention motorcycle: {bedroom_straddle_prompt_out}"
        )
        _, packs_bedroom_straddle = _build_storyboard_sys_prompt(
            seg_text="เช้าวุ่นวายในห้องนอน เธอนั่งคร่อมอยู่บนตัวเขาบนเตียงยับยู่ยี่ แล้วนั่งไพล่ข้างขอบเตียง",
            seg_shot_count=4,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="explicit tone",
            intensity="explicit",
            total_characters=2,
        )
        assert "motorcycle" not in packs_bedroom_straddle, (
            f"Non-motorcycle 'นั่งคร่อม'/'ไพล่ข้าง' beat must NOT activate motorcycle pack: {packs_bedroom_straddle}"
        )
        bedroom_after_moto_beat_out = build_panel_prompt_with_refs(
            engine="qwen21",
            shot={
                "shot_id": 37,
                "shot_type": "Medium Shot",
                "camera_angle": "Eye-level",
                "framing_focus": "full_scene",
                "character_ids": ["char_rin", "char_sia"],
                "wardrobe": {"char_rin": "char_rin__outfit_01:full", "char_sia": "char_sia__outfit_01:full"},
                "thai_story_beat": "หลังจากลงจากมอเตอร์ไซค์ ทั้งคู่เดินเข้ามาคุยกันในห้องนอน",
                "keyframe_prompt_en": "Medium two-shot inside a quiet bedroom. [char_rin] sits on the edge of the bed facing [char_sia] who stands near the window.",
            },
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_rin", "char_rin.png"), ("char_sia", "char_sia.png")],
            has_loc_ref=False,
            intensity="sensual",
            char_ref_kinds=["full_body", "full_body"],
        )
        assert "Motorcycle Geometry Lock" not in bedroom_after_moto_beat_out, (
            f"Indoor shot with passing motorcycle mention in Thai beat must NOT inject Motorcycle Geometry Lock: {bedroom_after_moto_beat_out}"
        )
        assert _is_character_face_occluded(
            "[char_karn] is tucked directly behind the pillar's edge with his right shoulder and half-torso physically blocked by the stone",
            "char_karn",
        ), "Expected concealed-pillar observer to be treated as occluded for __head_back.png routing"
        assert "PARTIALLY UNDRESSED / DISHEVELED [form-fitting red dress]" in moto_prompt_out, f"Expected partial garment color lock: {moto_prompt_out}"
        assert "torn" not in moto_prompt_out.lower(), f"Non-torn disheveled shot must not inject 'torn': {moto_prompt_out}"

        # Regression: disheveled Thai ('หลุดลุ่ย') ≠ torn fabric, and red/finger marks ≠ blood smears
        disheveled_shot = {
            "shot_id": 144,
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_rin"],
            "wardrobe": {"char_rin": "char_rin__outfit_01:partial"},
            "thai_story_beat": "ภาพซูมไปที่เธอในสภาพเสื้อผ้าหลุดลุ่ยและรอยนิ้วมือจากการบีบเค้น",
            "dialogue_or_narration_th": "เสื้อผ้าหลุดลุ่ย มีรอยนิ้วมือสีแดงคล้ำจางๆ บนผิว",
            "keyframe_prompt_en": "[char_rin] wears a PARTIALLY UNDRESSED / DISRUPTED red dress that is torn and unbuttoned. Her fair skin is adorned with distinct, dark red finger marks.",
        }
        disheveled_out = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=disheveled_shot,
            char_map=reg_chars,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_rin", "char_rin__head_bust.png")],
            has_loc_ref=False,
            intensity="explicit",
            char_ref_kinds=["head_bust"],
        )
        assert "PARTIALLY UNDRESSED / DISRUPTED" not in disheveled_out, f"Leaked header must be cleaned: {disheveled_out}"
        assert "torn" not in disheveled_out.lower(), f"Disheveled Thai shot must not contain 'torn': {disheveled_out}"
        assert "dark red finger marks" not in disheveled_out.lower(), f"Blood-like phrasing must be softened: {disheveled_out}"
        assert "pinkish-red flushed finger-shaped grip impressions" in disheveled_out.lower(), f"Expected bloodless grip flush: {disheveled_out}"

        # Explicit blood & torn scenes must remain untouched
        blood_torn_txt = _sanitize_disheveled_and_skin_marks_prompt(
            "Her torn dress is stained with dark red marks near a bleeding wound.",
            "ชุดฉีกขาดและมีเลือดออกที่บาดแผล",
        )
        assert "torn dress" in blood_torn_txt and "dark red marks" in blood_torn_txt
        print("[PASS] Awake eyes-closed, nude/partial/clothed face_ecu guards, disheveled≠torn, non-blood marks & motorcycle lock")

        # 28. Gossip / whispering / social scrutiny conditional pack, validator, fake-tag cleanup & crowd lock
        p_intimate_whisper, packs_intimate_whisper = _build_storyboard_sys_prompt(
            seg_text="เขากระซิบข้างหูเธอเบาๆ ด้วยความรักในห้องนอนเงียบสงบ",
            seg_shot_count=2,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="sensual tone",
            intensity="sensual",
            total_characters=2,
        )
        assert "gossip" not in packs_intimate_whisper, f"Private ear whisper must NOT trigger gossip pack: {packs_intimate_whisper}"

        p_gossip, packs_gossip = _build_storyboard_sys_prompt(
            seg_text="กานต์เดินกลับบ้านและได้ยินเสียงซุบซิบของชาวบ้านที่หน้าปากซอย",
            seg_shot_count=4,
            persona_directive="Stay faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="photorealistic cinema",
            intensity_dir="sfw tone",
            intensity="sfw",
            total_characters=1,
        )
        assert "gossip" in packs_gossip and "Foreground-Blur Gossip" in p_gossip and "[villager_1]" in p_gossip, (
            f"Expected gossip pack rules, got packs={packs_gossip}"
        )

        bad_gossip_shot = {
            "shot_id": 142,
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_karn"],
            "thai_story_beat": "กานต์เดินกลับบ้านและได้ยินเสียงซุบซิบของชาวบ้านที่หน้าปากซอย",
            "keyframe_prompt_en": (
                "Photorealistic cinematic film still, 35mm lens. [Camera & Composition] Eye-level medium shot of a village entrance at night. "
                "[Foreground] [char_karn] stands in three-quarter profile looking down toward the street. "
                "[Midground] A row of villagers sit on wooden stools; [villager_1] leans in while [villager_2] gestures toward the house."
            ),
        }
        bad_gossip_codes = {c for c, _ in audit_shot_physics(bad_gossip_shot, valid_char_ids={"char_karn"})}
        assert "invalid_placeholder_tag" in bad_gossip_codes, f"Expected invalid_placeholder_tag, got {bad_gossip_codes}"
        assert "gossip_missing_cinematic_staging" in bad_gossip_codes, f"Expected gossip_missing_cinematic_staging, got {bad_gossip_codes}"

        good_gossip_front_blur = {
            "shot_id": 142,
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_karn"],
            "thai_story_beat": "กานต์เดินกลับบ้านและได้ยินเสียงซุบซิบของชาวบ้านที่หน้าปากซอย",
            "keyframe_prompt_en": (
                "Photorealistic cinematic film still, 35mm lens, shallow depth of field. "
                "Closest to the lens on the left edge, a heavily out-of-focus shadowed huddle of three anonymous villagers lean heads close together in whispered conversation with unidentifiable obscured faces, one raised hand cupped loosely beside a cheek. "
                "Deeper in the midground center-right in crisp focus, [char_karn], a 16-year-old Thai boy in a clean white button-down shirt and dark trousers, pauses in three-quarter profile gazing down toward the dim lane with a quiet, pained expression."
            ),
        }
        good_gossip_codes = {c for c, _ in audit_shot_physics(good_gossip_front_blur, valid_char_ids={"char_karn"})}
        assert "invalid_placeholder_tag" not in good_gossip_codes and "gossip_missing_cinematic_staging" not in good_gossip_codes, (
            f"Clean front-blur gossip shot should pass gossip checks, got {good_gossip_codes}"
        )

        # Ensure Qwen21 compiler treats villagers as crowded extras (not "Single-subject frame with exactly 1 person") and strips [villager_1]
        gossip_char_map = {
            "char_karn": {
                "id": "char_karn",
                "name": "Karn",
                "visual_anchor_en": "16-year-old Thai teenage boy with short neat black hair",
                "default_outfit_en": "white button-down shirt and dark trousers",
            }
        }
        gossip_compiled = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=bad_gossip_shot,
            char_map=gossip_char_map,
            style_dir="photorealistic cinema",
            attached_char_refs=[("char_karn", "char_karn__head_bust.png")],
            has_loc_ref=False,
            intensity="sfw",
            char_ref_kinds=["head_bust"],
        )
        assert "Single-subject frame with exactly 1 person" not in gossip_compiled, (
            f"Villagers gossip shot must NOT lock headcount to 1 person: {gossip_compiled}"
        )
        assert "[villager_1]" not in gossip_compiled and "[villager_2]" not in gossip_compiled, (
            f"Fake [villager_N] tags must be stripped: {gossip_compiled}"
        )
        assert "[Camera & Composition]" in gossip_compiled and "organic, asymmetric, heavily out-of-focus" in gossip_compiled, (
            f"Expected structural header preserved & gossip silhouette guidance appended: {gossip_compiled}"
        )
        print("[PASS] Gossip/whispering staging pack, validator, fake-tag cleanup & villager crowd lock")

        # 21. Hand-under-clothing occlusion & fabric tenting trigger + linter
        assert HAND_UNDER_CLOTHING_BEAT_RE.search("ก้องล้วงมือเข้าไปใต้เสื้อบีบคลึงหน้าอกเธอ"), (
            "Expected HAND_UNDER_CLOTHING_BEAT_RE to match Thai reaching-under-shirt beat"
        )
        assert HAND_UNDER_CLOTHING_BEAT_RE.search("เอื้อมมือมาลูบไล้ต้นขาใต้กระโปรง"), (
            "Expected HAND_UNDER_CLOTHING_BEAT_RE to match Thai under-skirt beat"
        )
        assert not HAND_UNDER_CLOTHING_BEAT_RE.search("ยืนถือแก้วน้ำอยู่ริมหน้าต่าง"), (
            "Did not expect unrelated beat to trigger HAND_UNDER_CLOTHING_BEAT_RE"
        )
        bad_under_shot_20 = {
            "shot_id": 20,
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "ก้องล้วงมือเข้าไปใต้เสื้อบีบคลึงหน้าอกเธอ",
            "keyframe_prompt_en": (
                "Medium shot. [char_a] stands beside [char_b], his right hand disappeared beneath the hem of her damp top to squeeze her breast."
            ),
        }
        bad_under_shot_21 = {
            "shot_id": 21,
            "shot_type": "Medium Close-Up",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "ก้องบีบคลึงหน้าอกพิม",
            "keyframe_prompt_en": (
                "Medium close-up. [char_a]'s right hand is buried deep inside the collar of [char_b]'s top, his fingers squeezing her breast firmly through the unbuttoned fabric."
            ),
        }
        good_under_shot = {
            "shot_id": 20,
            "shot_type": "Medium Close-Up",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_a", "char_b"],
            "thai_story_beat": "ก้องล้วงมือเข้าไปใต้เสื้อบีบคลึงหน้าอกเธอ",
            "keyframe_prompt_en": (
                "Medium close-up. [char_a] stands close to [char_b]'s right side, his forearm pressed along her waist and his wrist disappearing behind the slightly lifted bottom hem of her intact opaque shirt, casting a narrow shadowed gap over the entry edge; his right hand and fingers are completely hidden underneath the fabric with no bare fingers visible outside, creating a distinct raised hand-shaped bulge and taut radiating tension creases pushing outward across the chest fabric."
            ),
        }
        assert "hand_under_clothing_occlusion" in {
            c for c, _ in audit_shot_physics(bad_under_shot_20, valid_char_ids={"char_a", "char_b"})
        }, "Expected missing tenting/edge occlusion warning on shot 20"
        assert "hand_under_clothing_occlusion" in {
            c for c, _ in audit_shot_physics(bad_under_shot_21, valid_char_ids={"char_a", "char_b"})
        }, "Expected contradiction warning on shot 21"
        assert "hand_under_clothing_occlusion" not in {
            c for c, _ in audit_shot_physics(good_under_shot, valid_char_ids={"char_a", "char_b"})
        }, "Clean hand-under-clothing occlusion prompt must pass"
        print("[PASS] Hand-under-clothing occlusion trigger & fabric tenting validator")

        # 22. Monotonic clothing wear_state, per-layer regression, interior-drift guard & corrupted tag repair
        m_chars = {
            "char_2f59f3": {"id": "char_2f59f3", "name": "พิม", "visual_anchor_en": "Thai woman, mid-20s", "default_outfit_en": "terracotta ribbed knit top, charcoal stretch shorts"},
            "char_cd3356": {"id": "char_cd3356", "name": "วิน", "visual_anchor_en": "Thai man, early 30s, glasses", "default_outfit_en": "hiking shirt, dark pants"},
            "char_11665f": {"id": "char_11665f", "name": "ก้อง", "visual_anchor_en": "Thai man, early 30s", "default_outfit_en": "dirty hiking shirt, dark trousers"},
        }
        assert _repair_corrupted_char_tags("[char_2int_2f59f3] and [char_cd3l56] and [char_2f5ym3]", m_chars) == "[char_2f59f3] and [char_cd3356] and [char_2f59f3]"
        seq_shots = [
            {
                "shot_id": 1, "chapter_index": 1, "location_id": "loc_jungle", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3", "char_11665f"],
                "wardrobe": {"char_2f59f3": "default:partial", "char_11665f": "default"},
                "thai_story_beat": "ก้องกระชากเสื้อพิมจนขาด เผยให้เห็นทรวงอก",
                "keyframe_prompt_en": "[char_11665f] leans over [char_2f59f3] whose terracotta top is torn open revealing her breasts.",
            },
            {
                "shot_id": 2, "chapter_index": 1, "location_id": "loc_jungle", "continuity_mode": "continue_prev",
                "character_ids": ["char_2f59f3", "char_11665f"],
                "wardrobe": {"char_2f59f3": "default", "char_11665f": "default"},
                "thai_story_beat": "พิมนอนหอบหายใจอยู่บนพื้นหญ้า",
                "keyframe_prompt_en": "[char_2f59f3] lies breathless on the grass beside [char_11665f].",
            },
            {
                "shot_id": 3, "chapter_index": 1, "location_id": "loc_tent", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3", "char_cd3356"],
                "wardrobe": {"char_2f59f3": "default:partial", "char_cd3356": "default"},
                "thai_story_beat": "วินถอดกางเกงชั้นในของพิมออกในเต็นท์",
                "keyframe_prompt_en": "Inside a dimly lit canvas tent, [char_cd3356] pulls [char_2f59f3]'s panties off completely, shorts around her ankles.",
            },
            {
                "shot_id": 4, "chapter_index": 1, "location_id": "loc_jungle", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3", "char_cd3356"],
                "wardrobe": {"char_2f59f3": "default", "char_cd3356": "default"},
                "thai_story_beat": "พิมครางเบาๆ ขณะอยู่ในเต็นท์",
                "keyframe_prompt_en": "Inside a dim canvas tent, [char_2f59f3] lies still with her shorts hiked up while [char_cd3356] watches.",
            },
            {
                "shot_id": 5, "chapter_index": 1, "location_id": "loc_tent", "continuity_mode": "continue_prev",
                "character_ids": ["char_2f59f3"],
                "wardrobe": {"char_2f59f3": "default"},
                "thai_story_beat": "พิมใส่เสื้อผ้ากลับเรียบร้อยแล้ว",
                "keyframe_prompt_en": "Inside the canvas tent, [char_2f59f3] gets dressed again neatly in her full outfit.",
            },
        ]
        m_issues, m_fixes = audit_storyboard_wardrobe_continuity(seq_shots, char_lookup=m_chars)
        assert any(c == "unexpected_redress:char_2f59f3" for c, _ in m_issues.get(2, [])), f"Expected unexpected_redress on shot 2, got {m_issues}"
        assert m_fixes.get(2, {}).get("char_2f59f3") == "default:partial", f"Expected deterministic partial lock on shot 2, got {m_fixes}"
        assert any(c in ("unexpected_redress:char_2f59f3", "wardrobe_state_mismatch:char_2f59f3") for c, _ in m_issues.get(4, [])), f"Expected wardrobe catch on shot 4, got {m_issues}"
        assert any(c == "clothing_layer_regression:char_2f59f3" for c, _ in m_issues.get(4, [])), f"Expected interior-matched layer regression on shot 4, got {m_issues}"
        assert m_fixes.get(4, {}).get("char_2f59f3") == "default:partial", f"Expected partial lock on drifted-loc tent shot 4, got {m_fixes}"
        assert not any(c == "unexpected_redress:char_2f59f3" for c, _ in m_issues.get(5, [])), f"Explicit redress on shot 5 must be allowed, got {m_issues}"
        roll_after_3 = _compute_rolling_wardrobe_state(seq_shots[:3], m_chars)
        l3 = roll_after_3["char_2f59f3"]["clothing_layers"]
        assert l3["top"] == "torn" and l3["panties"] == "removed" and l3["bottom"] == "lowered_ankles", f"Unexpected rolled layers after shot 3: {l3}"
        # 5-stage gift-unwrapping progression check (0 full -> 1 disheveled -> 2 underwear -> 3 half_nude -> 4 nude)
        assert _compute_unwrap_stage({"top": "wet", "bra": "on", "bottom": "intact", "panties": "on"}, "full", True)[0] == 0
        assert _compute_unwrap_stage({"top": "undone", "bra": "on", "bottom": "intact", "panties": "on"}, "partial", True)[0] == 1
        assert _compute_unwrap_stage({"top": "removed", "bra": "on", "bottom": "intact", "panties": "on"}, "partial", True)[0] == 2
        assert _compute_unwrap_stage({"top": "removed", "bra": "removed", "bottom": "intact", "panties": "on"}, "partial", True) == (3, "half_nude", "topless")
        assert _compute_unwrap_stage({"top": "intact", "bra": "on", "bottom": "removed", "panties": "removed"}, "partial", True) == (3, "half_nude", "bottomless")
        assert _compute_unwrap_stage({"top": "removed", "bra": "removed", "bottom": "removed", "panties": "removed"}, "nude", True)[0] == 4
        # Catch stage 3 (half_nude) regressing back down to stage 1 (disheveled) in same scene
        reg_shots = [
            {
                "shot_id": 10, "chapter_index": 2, "location_id": "loc_bed", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"],
                "wardrobe": {"char_2f59f3": "default:partial"},
                "thai_story_beat": "พิมถอดเสื้อและบราออกจนเปลือยอก",
                "keyframe_prompt_en": "[char_2f59f3] is topless with her top and bra removed, bare breasts exposed.",
            },
            {
                "shot_id": 11, "chapter_index": 2, "location_id": "loc_bed", "continuity_mode": "continue_prev",
                "character_ids": ["char_2f59f3"],
                "wardrobe": {"char_2f59f3": "default:partial"},
                "thai_story_beat": "พิมนั่งหอบหายใจ",
                "keyframe_prompt_en": "[char_2f59f3] sits breathless with her shirt unbuttoned.",
            },
        ]
        r_issues, _r_fixes = audit_storyboard_wardrobe_continuity(reg_shots, char_lookup=m_chars)
        assert any(c == "unwrap_stage_regression:char_2f59f3" for c, _ in r_issues.get(2, [])), f"Expected stage 3->1 regression catch, got {r_issues}"
        # Nested micro-container vs distinct zone check:
        # 1) mall -> mall_restroom -> parking_lot (distinct zones -> RESET allowed!)
        # 2) parking_lot -> inside_car (nested sub-space -> KEEP clothing state!)
        nested_locs = {
            "loc_mall": {"id": "loc_mall", "name": "ห้างสรรพสินค้า"},
            "loc_wc": {"id": "loc_wc", "name": "ห้องน้ำในห้าง"},
            "loc_lot": {"id": "loc_lot", "name": "ลานจอดรถ"},
            "loc_car": {"id": "loc_car", "name": "ในรถ"},
        }
        zone_shots = [
            {
                "shot_id": 1, "chapter_index": 3, "location_id": "loc_wc", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default:partial"},
                "thai_story_beat": "พิมเสื้อหลุดลุ่ยอยู่ในห้องน้ำในห้าง",
                "keyframe_prompt_en": "[char_2f59f3] inside the mall restroom with her shirt unbuttoned.",
            },
            {
                "shot_id": 2, "chapter_index": 3, "location_id": "loc_lot", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default"},
                "thai_story_beat": "พิมเดินออกมาที่ลานจอดรถ",
                "keyframe_prompt_en": "[char_2f59f3] walks across the parking lot.",
            },
        ]
        z_issues, z_fixes = audit_storyboard_wardrobe_continuity(zone_shots, char_lookup=m_chars, loc_lookup=nested_locs)
        assert not z_fixes, f"Mall restroom -> parking lot is a real zone change and must allow reset, got {z_fixes} / {z_issues}"
        subspace_shots = [
            {
                "shot_id": 1, "chapter_index": 3, "location_id": "loc_lot", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default:partial"},
                "thai_story_beat": "พิมเสื้อหลุดลุ่ยที่ลานจอดรถ",
                "keyframe_prompt_en": "[char_2f59f3] stands in the parking lot with her shirt unbuttoned.",
            },
            {
                "shot_id": 2, "chapter_index": 3, "location_id": "loc_car", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default"},
                "thai_story_beat": "พิมเข้าไปนั่งในรถที่จอดอยู่",
                "keyframe_prompt_en": "[char_2f59f3] sits inside the car in the parking lot.",
            },
        ]
        s_issues, s_fixes = audit_storyboard_wardrobe_continuity(subspace_shots, char_lookup=m_chars, loc_lookup=nested_locs)
        assert s_fixes.get(2, {}).get("char_2f59f3") == "default:partial", f"Parking lot -> inside car MUST keep clothing state, got {s_fixes} / {s_issues}"
        # Explicit scene_transition='sub_space' overrides differing location_ids
        tr_sub_shots = [
            {
                "shot_id": 1, "chapter_index": 3, "location_id": "loc_a", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "nude"},
                "thai_story_beat": "พิมเปลือยกาย", "keyframe_prompt_en": "[char_2f59f3] is completely nude.",
            },
            {
                "shot_id": 2, "chapter_index": 3, "location_id": "loc_b", "continuity_mode": "new_cut",
                "scene_transition": "sub_space",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default"},
                "thai_story_beat": "ขยับเข้าไปด้านใน", "keyframe_prompt_en": "[char_2f59f3] moves further inside.",
            },
        ]
        _, tr_fixes = audit_storyboard_wardrobe_continuity(tr_sub_shots, char_lookup=m_chars)
        assert tr_fixes.get(2, {}).get("char_2f59f3") == "nude", f"sub_space transition must keep nude state, got {tr_fixes}"
        print("[PASS] 5-stage gift-unwrapping ladder, nested sub-space vs zone change, scene_transition & tag repair")

        # 25. Set A + B regression guards: gender detection, Thai 'ไม่มีทั้ง' underwear regex,
        #     wet-only partial demotion, tag deduplication/header/fake-tag stripping & gaze wide skip
        assert _is_female_char_obj({
            "visual_anchor_en": "Thai female, 38 years old, curvy build.",
            "description_th": "หญิงม่ายผู้ยอมเป็นของเล่นทางเพศของเสี่ยและสามีเก่า",
        }) is True
        assert _is_female_char_obj({
            "visual_anchor_en": "Thai, 14 years old, petite build, very fair skin.",
            "description_th": "เด็กสาววัย 14 ปี",
        }) is True
        assert _is_female_char_obj({
            "visual_anchor_en": "Thai male, 18 years old, tall lean build.",
            "description_th": "ชายหนุ่มสุภาพที่คอยดูแลเนย",
        }) is False

        no_und_layers = _extract_clothing_layers_from_text(
            clause_en="[char_b42d97] stands in the hallway.",
            beat_th="ความรู้สึกเสียวซ่านเมื่อไม่มีทั้งยกทรงและกางเกงใน ทำให้เธอครางแผ่วเบา",
            is_female=True,
            wear_state="partial",
            thai_applies=True,
        )
        assert no_und_layers["bra"] == "removed" and no_und_layers["panties"] == "removed", f"Got {no_und_layers}"
        assert _compute_unwrap_stage(no_und_layers, "partial", True)[0] == 3

        wet_shots = [
            {
                "shot_id": 1, "chapter_index": 1, "location_id": "loc_j", "continuity_mode": "new_cut",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default:partial"},
                "thai_story_beat": "พิมเดินป่า เสื้อผ้าเปียกโชกแนบเนื้อ",
                "keyframe_prompt_en": "[char_2f59f3] walks forward, her top damp and darkened from sweat.",
            },
            {
                "shot_id": 2, "chapter_index": 1, "location_id": "loc_j", "continuity_mode": "continue_prev",
                "character_ids": ["char_2f59f3"], "wardrobe": {"char_2f59f3": "default"},
                "thai_story_beat": "พิมเดินต่ออย่างเหน็ดเหนื่อย",
                "keyframe_prompt_en": "[char_2f59f3] keeps walking steadily down the trail.",
            },
        ]
        wet_iss, wet_fixes = audit_storyboard_wardrobe_continuity(wet_shots, char_lookup=m_chars)
        assert not any(c.startswith("unexpected_redress") for pairs in wet_iss.values() for c, _ in pairs), f"Wet-only shot must not cascade unexpected_redress: {wet_iss}"
        assert wet_fixes.get(1, {}).get("char_2f59f3") == "default", f"Expected wet-only shot 1 demoted to default, got {wet_fixes}"

        san_dedup_chars = {
            "char_b42d97": {"id": "char_b42d97", "name": "เนย", "visual_anchor_en": "Thai, 14 years old", "description_th": "เด็กสาววัย 14 ปี"},
            "char_6309de": {"id": "char_6309de", "name": "กานต์", "visual_anchor_en": "Thai male, 18 years old", "description_th": "ชายหนุ่ม"},
        }
        raw_dup_kp = (
            "[Camera & Composition] Over-the-shoulder shot from behind [char_b42d97]. "
            "[Foreground Left/Right] The back of [char_b42d97] is visible while [char_b42d97]'s hair sways. "
            "[char_b42d97] woman watches [char_6309de] talking to [villager_1] and [char_6309de] nods."
        )
        cleaned_kp = sanitize_shot_prompt_deterministic(raw_dup_kp, char_map=san_dedup_chars)
        assert "[Camera & Composition]" not in cleaned_kp and "[Foreground Left/Right]" not in cleaned_kp, cleaned_kp
        assert "[villager_1]" not in cleaned_kp, cleaned_kp
        assert cleaned_kp.lower().count("[char_b42d97]") == 1, cleaned_kp
        assert cleaned_kp.lower().count("[char_6309de]") == 1, cleaned_kp
        assert "The woman" in cleaned_kp and "of her" in cleaned_kp and "her hair" in cleaned_kp, cleaned_kp
        dedup_issues = {c for c, _ in audit_shot_physics({
            "shot_type": "Over-the-Shoulder",
            "camera_angle": "Eye-level",
            "character_ids": ["char_b42d97", "char_6309de"],
            "keyframe_prompt_en": cleaned_kp,
        }, valid_char_ids=set(san_dedup_chars.keys()), char_map=san_dedup_chars)}
        assert not any(c.startswith("duplicate_tag") or c == "invalid_placeholder_tag" for c in dedup_issues), dedup_issues

        wide_gaze_iss = {c for c, _ in audit_shot_physics({
            "shot_type": "Wide Establishing",
            "camera_angle": "High-angle",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "A vast university library filled with towering wooden shelves and warm skylights, where [char_neuy] walks quietly down the distant aisle between rows of books.",
        })}
        assert "missing_gaze_direction" not in wide_gaze_iss, wide_gaze_iss
        partial_eyes_iss = {c for c, _ in audit_shot_physics({
            "shot_type": "Medium Close-up",
            "camera_angle": "Eye-level",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "In a sunlit hallway, [char_neuy] stands quietly near the window, her eyes are partially closed with a soft blush.",
        })}
        assert "missing_gaze_direction" not in partial_eyes_iss, partial_eyes_iss
        gaze_fixed_iss = {c for c, _ in audit_shot_physics({
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "character_ids": ["char_neuy"],
            "keyframe_prompt_en": "In a warm cafe, [char_neuy] sits calmly by the window, gaze fixed on the rainy street outside.",
        })}
        assert "missing_gaze_direction" not in gaze_fixed_iss, gaze_fixed_iss
        print("[PASS] Set A+B guards: gender detection, Thai 'ไม่มีทั้ง', wet-only partial, tag dedup/headers/placeholders & wide gaze")

        # 24. Hand management rules removed: eating/drinking hand-to-mouth pack & linter disabled
        _, eat_packs_on = _build_storyboard_sys_prompt(
            seg_text="รดาเปิดห่อคุกกี้และทานอย่างมีความสุขในห้องนั่งเล่น",
            seg_shot_count=4,
            persona_directive="",
            cinema_style={"id": "classic_balanced", "name": "Classic"},
            style_dir="photoreal",
            intensity_dir="sfw",
            intensity="sfw",
            total_characters=1,
        )
        assert "eating_drinking" not in eat_packs_on, f"Did not expect eating_drinking pack, got {eat_packs_on}"
        free_cookie_shot = {
            "shot_id": 326,
            "shot_type": "Medium Close-up",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "character_ids": ["char_1d658f"],
            "thai_story_beat": "รดาเปิดห่อคุกกี้และทานอย่างมีความสุขในห้องนั่งเล่น โดยไม่รู้ว่ามีบางอย่างซ่อนอยู่",
            "keyframe_prompt_en": (
                "Medium close-up, eye-level shot. In a dimly lit, moody living room, [char_1d658f] sits on a large sofa, "
                "her head tilted down with a gentle, blissful smile as she eats a cookie. "
                "On her lap, an opened cookie package rests against the smooth fabric."
            ),
        }
        free_cookie_codes = {c for c, _ in audit_shot_physics(free_cookie_shot, valid_char_ids={"char_1d658f"})}
        assert "eating_floating_or_vague_contact" not in free_cookie_codes, (
            f"Did not expect eating_floating_or_vague_contact after removing hand rules, got {free_cookie_codes}"
        )
        print("[PASS] Hand management rules removed (free prop & eating/drinking phrasing allowed)")

        # 25. Natural Lying, Sitting & Sleeping Dead-Weight Gravity Physics (anti-lifted-head / tense-neck bleed)
        assert _RULE_TRIG_LYING_SITTING_RE.search("รดาหมดสตินอนนิ่งอยู่บนเตียง"), (
            "Expected _RULE_TRIG_LYING_SITTING_RE to match Thai unconscious-on-bed beat"
        )
        assert _RULE_TRIG_LYING_SITTING_RE.search("เขานั่งพิงพนักเก้าอี้อย่างเหนื่อยล้า"), (
            "Expected _RULE_TRIG_LYING_SITTING_RE to match Thai sitting-on-chair beat"
        )
        assert not _RULE_TRIG_LYING_SITTING_RE.search("ทั้งคู่เดินคุยกันไปตามทางเดิน"), (
            "Did not expect walking beat to trigger _RULE_TRIG_LYING_SITTING_RE"
        )
        _, grav_packs_on = _build_storyboard_sys_prompt(
            seg_text="รดาหมดสตินอนนิ่งอยู่บนเตียงกว้าง",
            seg_shot_count=4,
            persona_directive="",
            cinema_style={"id": "classic_balanced", "name": "Classic"},
            style_dir="photoreal",
            intensity_dir="sfw",
            intensity="sfw",
            total_characters=1,
        )
        assert "lying_sitting_gravity" in grav_packs_on, f"Expected lying_sitting_gravity pack, got {grav_packs_on}"

        bad_unanchored_sleep_shot = {
            "shot_id": 401,
            "shot_type": "Medium Shot",
            "camera_angle": "High-angle",
            "framing_focus": "full_scene",
            "character_ids": ["char_1d658f"],
            "thai_story_beat": "รดาหมดสตินอนนิ่งอยู่บนเตียง",
            "keyframe_prompt_en": (
                "High-angle medium shot. [char_1d658f] lies unconscious on the satin bed sheets, "
                "her eyes completely closed, her silk nightgown slightly disheveled."
            ),
        }
        good_grounded_sleep_shot = {
            "shot_id": 401,
            "shot_type": "Medium Shot",
            "camera_angle": "High-angle",
            "framing_focus": "full_scene",
            "character_ids": ["char_1d658f"],
            "thai_story_beat": "รดาหมดสตินอนนิ่งอยู่บนเตียง",
            "keyframe_prompt_en": (
                "Elevated 3/4 high-angle medium shot looking down onto the bed. [char_1d658f] lies deeply unconscious stretched horizontally across the center of the top surface of the mattress, "
                "her eyes completely closed and eyelids shut, the back of her head resting heavily and flat on the pillows near the headboard "
                "with her dark hair splayed flat across the satin pillow, completely limp relaxed neck and shoulders flat against the bed, "
                "and her limp arms resting heavily beside her."
            ),
        }
        bad_sleep_codes = {
            c for c, _ in audit_shot_physics(bad_unanchored_sleep_shot, valid_char_ids={"char_1d658f"}, sleeping_char_ids={"char_1d658f"})
        }
        good_sleep_codes = {
            c for c, _ in audit_shot_physics(good_grounded_sleep_shot, valid_char_ids={"char_1d658f"}, sleeping_char_ids={"char_1d658f"})
        }
        assert "sleeping_lifted_or_unanchored_head" in bad_sleep_codes, (
            f"Expected sleeping_lifted_or_unanchored_head on unanchored sleeping shot, got {bad_sleep_codes}"
        )
        assert "lying_bed_uncentered_placement" in bad_sleep_codes, (
            f"Expected lying_bed_uncentered_placement on vague 'lies on the bed' shot, got {bad_sleep_codes}"
        )
        assert "sleeping_lifted_or_unanchored_head" not in good_sleep_codes, (
            f"Did not expect sleeping_lifted_or_unanchored_head on grounded sleeping shot, got {good_sleep_codes}"
        )
        assert "lying_bed_uncentered_placement" not in good_sleep_codes, (
            f"Did not expect lying_bed_uncentered_placement on centered bed-top shot, got {good_sleep_codes}"
        )
        print("[PASS] Sleeping dead-weight gravity & centered bed-top lying/sitting physics trigger, pack & validator")

        # 33. Mobile phone call Split-Screen rule, physics validator, loc-ref skip & negative prompt handling
        p_phone_call, packs_phone_call = _build_storyboard_sys_prompt(
            seg_text="ก้องโทรศัพท์มาข่มขู่รดาด้วยน้ำเสียงนุ่มนวลแต่แฝงไปด้วยอำนาจ รดายืนตัวสั่นถือมือถือแนบหู",
            seg_shot_count=2,
            persona_directive="",
            cinema_style={"id": "classic_balanced", "name": "Cinema", "director_ref": "Test", "shot_grammar_prompt": ""},
            style_dir="Photorealistic cinema still",
            intensity_dir="SFW",
            intensity="sfw",
            total_characters=2,
        )
        assert "phones" in packs_phone_call and "Split-Screen" in p_phone_call and "LEFT PANEL" in p_phone_call, (
            f"Expected phones pack with Split-Screen rule, got packs={packs_phone_call}"
        )
        bad_phone_call_shot = {
            "shot_id": 355,
            "shot_type": "Close-up",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "thai_story_beat": "ก้องโทรศัพท์มาข่มขู่รดาด้วยน้ำเสียงนุ่มนวลแต่แฝงไปด้วยอำนาจ",
            "character_ids": ["char_1a838f", "char_11665f"],
            "keyframe_prompt_en": (
                "Close-up. [char_1a838f] holds a smartphone to her ear in side profile. "
                "In the background, the blurred silhouette of [char_11665f] is visible through the doorway."
            ),
        }
        good_split_phone_shot = {
            "shot_id": 355,
            "shot_type": "Split-Screen",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "thai_story_beat": "ก้องโทรศัพท์มาข่มขู่รดาด้วยน้ำเสียงนุ่มนวลแต่แฝงไปด้วยอำนาจ",
            "character_ids": ["char_1a838f", "char_11665f"],
            "keyframe_prompt_en": (
                "Vertical split-screen (diptych) divided cleanly down the exact center by a crisp thin vertical line into two separate side-by-side locations. "
                "LEFT PANEL: [char_1a838f] in her dimly lit bedroom holds a dark smartphone pressed to her right ear in three-quarter profile facing slightly right toward the center divider, pale with anxiety. "
                "RIGHT PANEL: [char_11665f] in a shadowed school hallway holds a smartphone pressed to his left ear in three-quarter profile facing slightly left toward the center divider, wearing a calm calculating smirk."
            ),
        }
        bad_phone_codes = {c for c, _ in audit_shot_physics(bad_phone_call_shot, valid_char_ids={"char_1a838f", "char_11665f"})}
        good_phone_codes = {c for c, _ in audit_shot_physics(good_split_phone_shot, valid_char_ids={"char_1a838f", "char_11665f"})}
        assert "phone_call_needs_split_screen" in bad_phone_codes, (
            f"Expected phone_call_needs_split_screen on single-room 2-person phone call, got {bad_phone_codes}"
        )
        assert "phone_call_needs_split_screen" not in good_phone_codes, (
            f"Did not expect phone_call_needs_split_screen on Split-Screen phone call, got {good_phone_codes}"
        )
        assert should_attach_location_ref(good_split_phone_shot)[0] is False, (
            "Split-Screen shot must skip single-room Location Ref image"
        )
        cleaned_split_neg = _strip_split_screen_from_negative("blurry, split screen, multi-panel, watermark")
        assert "split screen" not in cleaned_split_neg.lower() and "multi-panel" not in cleaned_split_neg.lower() and "blurry" in cleaned_split_neg.lower(), (
            f"Unexpected cleaned split negative prompt: {cleaned_split_neg}"
        )
        # 33B. Same-room phone call with bystander + off-screen 3rd caller MUST NOT trigger Split-Screen!
        same_room_phone_chars = {
            "char_rin": {"id": "char_rin", "name": "ริน (Rin)", "visual_anchor_en": "Thai woman, 38", "default_outfit_en": "white office blouse, black pencil skirt"},
            "char_karn": {"id": "char_karn", "name": "กานต์ (Karn)", "visual_anchor_en": "Thai male teenager, 16", "default_outfit_en": "white button-down shirt, dark trousers"},
            "char_sia": {"id": "char_sia", "name": "เสี่ยทรงพล (Sia Songpol)", "visual_anchor_en": "Thai man, 52", "default_outfit_en": "silk shirt"},
        }
        same_room_phone_shot = {
            "shot_id": 251,
            "shot_type": "Medium Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "thai_story_beat": "รินรับโทรศัพท์จากเสี่ยทรงพลด้วยท่าทีตื่นเต้นและหวาดหวั่น ขณะที่กานต์ยืนมองดูอยู่ด้วยความใส่ใจ",
            "character_ids": ["char_rin", "char_karn"],
            "keyframe_prompt_en": (
                "Medium shot inside a dimly lit living room. [char_rin] stands near the center holding a smartphone to her ear in three-quarter profile, looking anxious. "
                "[char_karn] stands nearby watching [char_rin] attentively with a concerned expression."
            ),
        }
        same_room_codes = {
            c for c, _ in audit_shot_physics(
                same_room_phone_shot,
                valid_char_ids={"char_rin", "char_karn", "char_sia"},
                char_map=same_room_phone_chars,
            )
        }
        assert "phone_call_needs_split_screen" not in same_room_codes, (
            f"Same-room phone call with bystander & off-screen 3rd caller must NOT trigger Split-Screen, got {same_room_codes}"
        )
        # 33C. Unmotivated phantom `:partial` / hallucinated dishevelment guard
        phantom_partial_shots = [
            {
                "shot_id": 249,
                "chapter_index": 1,
                "location_id": "loc_kitchen",
                "continuity_mode": "new_cut",
                "scene_transition": "time_skip",
                "character_ids": ["char_rin"],
                "wardrobe": {"char_rin": "default:partial"},
                "thai_story_beat": "รินนั่งอยู่ที่โต๊ะอาหารคนเดียวในตอนกลางคืน ก้มหน้าดูสมุดบัญชีและใบแจ้งหนี้ด้วยความกังวล",
                "keyframe_prompt_en": "High-angle medium shot in a dim kitchen. [char_rin] sits alone at a wooden dining table looking down at account books and debt notices.",
            },
            {
                "shot_id": 251,
                "chapter_index": 1,
                "location_id": "loc_living_room",
                "continuity_mode": "new_cut",
                "scene_transition": "location_change",
                "character_ids": ["char_rin", "char_karn"],
                "wardrobe": {"char_rin": "default:partial", "char_karn": "default"},
                "thai_story_beat": "รินรับโทรศัพท์จากเสี่ยทรงพลด้วยท่าทีตื่นเต้นและหวาดหวั่น ขณะที่กานต์ยืนมองดูอยู่ด้วยความใส่ใจ",
                "keyframe_prompt_en": (
                    "Medium shot in a dim living room. [char_rin] holds a smartphone to her ear, her white button-up office blouse is partially undone and slightly slipped off one shoulder, revealing her bra underneath. "
                    "[char_karn] stands nearby watching her attentively."
                ),
            },
        ]
        ph_issues, ph_fixes = audit_storyboard_wardrobe_continuity(phantom_partial_shots, char_lookup=same_room_phone_chars)
        assert ph_fixes.get(1, {}).get("char_rin") == "default", f"Expected deterministic reset to default on shot 249, got {ph_fixes}"
        assert ph_fixes.get(2, {}).get("char_rin") == "default", f"Expected reset to default on shot 251, got {ph_fixes}"
        assert any(c == "unmotivated_partial_wardrobe:char_rin" for c, _ in ph_issues.get(2, [])), (
            f"Expected unmotivated_partial_wardrobe on hallucinated slipped-shoulder shot 251, got {ph_issues}"
        )
        roll_ph = _compute_rolling_wardrobe_state(phantom_partial_shots[:1], same_room_phone_chars)
        assert roll_ph["char_rin"]["wear_state"] == "full" and roll_ph["char_rin"]["unwrap_stage"] == 0, (
            f"Rolling state must demote phantom :partial on shot 249 to full/stage 0, got {roll_ph['char_rin']}"
        )
        # 33D. Connected arm-chain anti-floating-hand linter + downward chest/body gaze override
        floating_hand_shot = {
            "shot_id": 250,
            "shot_type": "Medium Long Shot",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "thai_story_beat": "เสี่ยทรงพลยืนคุยกับรินที่โชว์รูมรถยนต์ สายตาของเขาจดจ้องไปที่ทรวงอกของเธออย่างหื่นกระหาย",
            "character_ids": ["char_rin", "char_sia"],
            "keyframe_prompt_en": (
                "Medium long shot in a car showroom. [char_rin] stands in three-quarter profile. "
                "[char_sia] stands close to her, his eyes fixed intensely on her bust. "
                "His thick, weathered hand rests firmly on her upper arm."
            ),
        }
        fh_codes = {
            c for c, _ in audit_shot_physics(
                floating_hand_shot,
                valid_char_ids={"char_rin", "char_sia"},
                char_map=same_room_phone_chars,
            )
        }
        assert "unconnected_touch_arm_chain" in fh_codes, f"Expected unconnected_touch_arm_chain, got {fh_codes}"
        connected_hand_shot = dict(
            floating_hand_shot,
            keyframe_prompt_en=(
                "Medium shot in a car showroom. [char_rin] stands in three-quarter profile. "
                "[char_sia] steps close within arm's reach, his head and chin tilted downward with eyes fixed intensely on her bust, "
                "his right arm extended forward from his shoulder with forearm reaching across so his thick hand grips her upper arm."
            ),
        )
        ch_codes = {
            c for c, _ in audit_shot_physics(
                connected_hand_shot,
                valid_char_ids={"char_rin", "char_sia"},
                char_map=same_room_phone_chars,
            )
        }
        assert "unconnected_touch_arm_chain" not in ch_codes, f"Did not expect unconnected_touch_arm_chain when arm is traced, got {ch_codes}"
        q_down_gaze = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=connected_hand_shot,
            char_map=same_room_phone_chars,
            style_dir="Photorealistic cinema still",
            attached_char_refs=[("char_rin", "rin.png"), ("char_sia", "sia.png")],
            has_loc_ref=False,
            intensity="explicit",
        )
        assert "NOT making horizontal eye-to-eye contact" in q_down_gaze and "facing directly toward each other" not in q_down_gaze, (
            f"Expected downward body gaze override in build_qwen_prompt, got: {q_down_gaze[:600]}"
        )
        print("[PASS] Mobile phone call Split-Screen, phantom :partial guard, connected arm-chain & downward chest/body gaze override")

        # 36. Regression: Thai lace/cloak outfit change detection + stale partial wardrobe auto-reconcile & render guard
        assert EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search("รดาสวมชุดลูกไม้สีขาวด้วยความอับอาย"), (
            "Expected EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE to match 'สวมชุดลูกไม้'"
        )
        assert not EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search("ก้องสั่งให้ใส่ชุดลูกไม้สีขาวไปเดินห้าง"), (
            "Prospective command 'สั่งให้ใส่ชุดลูกไม้' must NOT match EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE"
        )
        lace_chars = {
            "char_rada": {
                "id": "char_rada",
                "name": "รดา",
                "visual_anchor_en": "Thai 36-year-old woman, long dark hair",
                "default_outfit_en": "High-class silk blouse, elegant skirt",
            }
        }
        lace_outfits = {
            "char_rada__outfit_01": {
                "outfit_id": "char_rada__outfit_01",
                "char_id": "char_rada",
                "label_th": "ชุดนอนผ้าไหมหรูหรา",
                "outfit_prompt_en": "Elegant silk loungewear, high-quality fabric, tasteful jewelry",
            },
            "char_rada__underwear_01": {
                "outfit_id": "char_rada__underwear_01",
                "char_id": "char_rada",
                "label_th": "ชุดชั้นในลูกไม้สีขาว",
                "outfit_prompt_en": "White lace lingerie, delicate embroidery, intricate patterns",
            },
        }
        lace_shots = [
            {
                "shot_id": 356,
                "chapter_index": 5,
                "location_id": "loc_bed",
                "title": "The Lace Trap",
                "thai_story_beat": "รดาเปิดกล่องพัสดุและพบกับชุดลูกไม้สีขาว",
                "character_ids": ["char_rada"],
                "wardrobe": {"char_rada": "char_rada__outfit_01:partial"},
                "keyframe_prompt_en": "Medium close-up. [char_rada] wears disheveled silk loungewear, holding a white lace mini-dress.",
            },
            {
                "shot_id": 357,
                "chapter_index": 5,
                "location_id": "loc_bed",
                "title": "The Weight of the Command",
                "thai_story_beat": "รดาสวมชุดลูกไม้สีขาวด้วยความรู้สึกสั่นสะท้านและอับอายในห้องนอน",
                "character_ids": ["char_rada"],
                "wardrobe": {"char_rada": "char_rada__outfit_01:partial"},
                "keyframe_prompt_en": "Medium close-up. [char_rada] stands in the dim bedroom. She wears an unbuttoned, disheveled white lace garment slipping off her shoulder.",
            },
            {
                "shot_id": 358,
                "chapter_index": 5,
                "location_id": "loc_bed",
                "title": "The Disguise of Shame",
                "thai_story_beat": "รดาพยายามปกปิดความอับอายด้วยเสื้อคลุมและแว่นกันแดดขณะขับรถไปยังห้างสรรพสินค้า",
                "character_ids": ["char_rada"],
                "wardrobe": {"char_rada": "char_rada__outfit_01:partial"},
                "keyframe_prompt_en": "Inside a dim car, [char_rada] sits in the driver seat. She wears a heavy oversized dark cloak draped over her shoulders, partially obscuring the white lace fabric peeking from beneath the collar.",
            },
        ]
        _lace_issues, lace_fixes = audit_storyboard_wardrobe_continuity(
            lace_shots, char_lookup=lace_chars, scene_outfits_map=lace_outfits
        )
        assert lace_fixes.get(2, {}).get("char_rada", "").startswith("char_rada__underwear_01"), (
            f"Expected shot 357 stale pajamas wardrobe to auto-reconcile to char_rada__underwear_01, got {lace_fixes}"
        )
        built_358_prompt = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=lace_shots[2],
            char_map=lace_chars,
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[("char_rada", "char_rada__head_bust.png")],
            has_loc_ref=False,
            char_ref_kinds=["head_bust"],
            scene_outfits_map=lace_outfits,
        )
        assert "silk loungewear" not in built_358_prompt.lower(), (
            f"Stale silk loungewear leaked into render prompt: {built_358_prompt}"
        )
        assert "white lace" in built_358_prompt.lower(), (
            f"Expected white lace outfit description in render prompt: {built_358_prompt}"
        )
        print("[PASS] Lace/cloak outfit change detection, stale partial wardrobe reconciliation & render anti-mismatch guard")

        # 37. Regression: Unified-focus / crowd-gaze sightline lock + group character headcount/ref handling
        crowd_gaze_chars = {
            "char_rada": {
                "id": "char_rada",
                "name": "รดา",
                "visual_anchor_en": "Thai 36-year-old woman, long dark hair",
                "default_outfit_en": "White lace mini-dress",
            },
            "char_boys": {
                "id": "char_boys",
                "name": "กลุ่มเพื่อนของวิน",
                "description_th": "กลุ่มวัยรุ่นชายที่ชอบกลั่นแกล้ง",
                "visual_anchor_en": "Group of Thai teenage boys, various builds, wearing messy school uniforms",
                "default_outfit_en": "Thai student uniforms, untucked shirts",
            },
        }
        crowd_gaze_shot = {
            "shot_id": 367,
            "title": "The Voyeuristic Gaze",
            "thai_story_beat": "รดาขึ้นบันไดเลื่อนไปท่ามกลางสายตาหิวกระหายของกลุ่มวัยรุ่นชายที่จ้องมองเธอจากด้านล่าง",
            "character_ids": ["char_rada", "char_boys"],
            "shot_type": "Low-angle",
            "camera_angle": "Low-angle",
            "framing_focus": "full_scene",
            "keyframe_prompt_en": (
                "A low-angle three-quarter side shot from the lower-left base of an escalator. "
                "[char_rada] is seen from behind in the upper-right midground ascending the steps. "
                "Clustered in the lower-left foreground, [char_boys] tilt their heads upward-right, staring up at her with mocking smirks."
            ),
        }
        p_crowd_gaze = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=crowd_gaze_shot,
            char_map=crowd_gaze_chars,
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[("char_rada", "char_rada__head_bust.png"), ("char_boys", "char_boys.png")],
            has_loc_ref=False,
            char_ref_kinds=["head_bust", "default_outfit"],
        )
        assert "facing directly toward each other" not in p_crowd_gaze.lower(), (
            f"Unified crowd-gaze shot must NOT inject 'facing directly toward each other': {p_crowd_gaze}"
        )
        assert "toward their conversation partner" not in p_crowd_gaze.lower(), (
            f"Unified crowd-gaze shot must NOT inject 'toward their conversation partner': {p_crowd_gaze}"
        )
        assert "unified one-way sightline" in p_crowd_gaze.lower(), (
            f"Unified crowd-gaze shot should enforce unified one-way sightline: {p_crowd_gaze}"
        )
        assert "scene with exactly 2 people" not in p_crowd_gaze.lower(), (
            f"Group character shot must NOT lock 'Scene with exactly 2 people': {p_crowd_gaze}"
        )
        assert "group of distinct individuals" in p_crowd_gaze.lower(), (
            f"Group character ref should use 'group of distinct individuals': {p_crowd_gaze}"
        )
        bad_gaze_shot = {
            "shot_id": 367,
            "thai_story_beat": "รดาขึ้นบันไดเลื่อนไปท่ามกลางสายตาหิวกระหายของกลุ่มวัยรุ่นชายที่จ้องมองเธอจากด้านล่าง",
            "character_ids": ["char_rada", "char_boys"],
            "keyframe_prompt_en": (
                "In the foreground, blurred silhouettes of [char_boys] create a sense of enclosure; "
                "their faces are sharply focused in the lower frame, eyes wide with hungry gazes directed upward at [char_rada]."
            ),
        }
        bad_gaze_codes = {c for c, _ in audit_shot_physics(bad_gaze_shot, valid_char_ids={"char_rada", "char_boys"})}
        assert "contradictory_focus_depth" in bad_gaze_codes and "scattered_enclosure_gaze" in bad_gaze_codes, (
            f"Expected contradictory_focus_depth & scattered_enclosure_gaze, got {bad_gaze_codes}"
        )
        print("[PASS] Unified one-way sightline lock, crowd-gaze linter & group-character headcount/ref handling")

        # 38. Regression: Anti-sinking / solid-surface bed & furniture contact physics
        bed_sink_shot = {
            "shot_id": 999,
            "title": "Deep Sleep on Bed",
            "thai_story_beat": "รดานอนหลับสนิทอยู่กลางเตียง",
            "character_ids": ["char_rada"],
            "shot_type": "Medium Shot",
            "camera_angle": "High-angle",
            "framing_focus": "full_scene",
            "keyframe_prompt_en": (
                "Elevated 3/4 high-angle shot. [char_rada] lies asleep centered on the bed, "
                "her body sinking deeply into the mattress and her head sinking gently into the pillow."
            ),
        }
        p_bed_solid = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=bed_sink_shot,
            char_map={"char_rada": crowd_gaze_chars["char_rada"]},
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[("char_rada", "char_rada__head_bust.png")],
            has_loc_ref=False,
            sleeping_char_ids={"char_rada"},
            char_ref_kinds=["head_bust"],
        )
        assert "sinking deeply into the mattress" not in p_bed_solid.lower() and "sinking naturally into the bed" not in p_bed_solid.lower(), (
            f"Prompt must NOT contain literal 'sinking into bed/mattress' phrasing: {p_bed_solid}"
        )
        assert "resting solidly on top of the firm mattress" in p_bed_solid.lower() and "on top of the firm pillow" in p_bed_solid.lower(), (
            f"Expected solid-surface 'on top of the firm mattress/pillow' phrasing: {p_bed_solid}"
        )
        print("[PASS] Solid-surface bed/furniture physics & anti-sinking prompt sanitizer")

        # 39. Regression: Default ethnicity enforcement for unnamed extras & crowds (Pass 1C + Stage 2B)
        eth_shot_crowd = {
            "shot_id": 1001,
            "title": "Cafe Scene",
            "thai_story_beat": "รดานั่งจิบกาแฟท่ามกลางลูกค้าและคนเดินผ่านไปมาในร้าน",
            "character_ids": ["char_rada"],
            "shot_type": "Wide Establishing",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "keyframe_prompt_en": (
                "Wide establishing shot inside a Bangkok cafe. [char_rada] sits near the window while "
                "patrons and bystanders chat in soft focus in the background."
            ),
        }
        p_eth_crowd = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=eth_shot_crowd,
            char_map={"char_rada": crowd_gaze_chars["char_rada"]},
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[("char_rada", "char_rada.png")],
            has_loc_ref=False,
            default_ethnicity="Thai",
        )
        assert "everyday local thai people" in p_eth_crowd.lower(), (
            f"Expected Thai extras ethnicity lock in crowded prompt: {p_eth_crowd}"
        )
        assert "completely different varied faces" not in p_eth_crowd.lower(), (
            f"Legacy ethnicity-neutral anti-clone phrase should be replaced when default_ethnicity is active: {p_eth_crowd}"
        )

        eth_shot_no_ref = {
            "shot_id": 1002,
            "title": "Busy Cafe Empty of Mains",
            "thai_story_beat": "บรรยากาศร้านกาแฟที่มีลูกค้านั่งคุยกัน",
            "character_ids": [],
            "shot_type": "Wide Establishing",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "keyframe_prompt_en": "Wide shot of cafe patrons sitting at wooden tables by the window.",
        }
        p_eth_no_ref = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=eth_shot_no_ref,
            char_map={},
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[],
            has_loc_ref=False,
            default_ethnicity="Thai",
        )
        assert "everyday local thai people" in p_eth_no_ref.lower(), (
            f"Expected Thai extras ethnicity lock even with 0 attached refs: {p_eth_no_ref}"
        )

        eth_shot_foreign = {
            "shot_id": 1003,
            "title": "Tourists at Pier",
            "thai_story_beat": "รดามองนักท่องเที่ยวฝรั่งเดินผ่านท่าเรือ",
            "character_ids": ["char_rada"],
            "shot_type": "Wide Establishing",
            "camera_angle": "Eye-level",
            "framing_focus": "full_scene",
            "keyframe_prompt_en": (
                "Wide shot at the pier. [char_rada] watches Western tourists walk past along the dock."
            ),
        }
        p_eth_foreign = build_panel_prompt_with_refs(
            engine="qwen21",
            shot=eth_shot_foreign,
            char_map={"char_rada": crowd_gaze_chars["char_rada"]},
            style_dir="Photorealistic Cinematic Film Style",
            attached_char_refs=[("char_rada", "char_rada.png")],
            has_loc_ref=False,
            default_ethnicity="Thai",
        )
        assert "everyday local thai people" not in p_eth_foreign.lower(), (
            f"Must NOT force Thai ethnicity lock when shot explicitly mentions Western tourists: {p_eth_foreign}"
        )

        sys_p_thai, _ = _build_storyboard_sys_prompt(
            seg_text="รดานั่งในร้านกาแฟกับลูกค้าคนอื่น",
            seg_shot_count=2,
            persona_directive="Strict faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="Photorealistic Cinematic Film Style",
            intensity_dir="SFW",
            intensity="sfw",
            total_characters=1,
            default_ethnicity="Thai",
        )
        assert "BACKGROUND PEOPLE & UNNAMED EXTRAS ETHNICITY LOCK" in sys_p_thai and "local Thai" in sys_p_thai
        sys_p_none, _ = _build_storyboard_sys_prompt(
            seg_text="รดานั่งในร้านกาแฟกับลูกค้าคนอื่น",
            seg_shot_count=2,
            persona_directive="Strict faithful.",
            cinema_style=DEFAULT_CINEMA_STYLES[0],
            style_dir="Photorealistic Cinematic Film Style",
            intensity_dir="SFW",
            intensity="sfw",
            total_characters=1,
            default_ethnicity="",
        )
        assert "BACKGROUND PEOPLE & UNNAMED EXTRAS ETHNICITY LOCK" not in sys_p_none
        print("[PASS] Default ethnicity lock for unnamed extras, crowds & Pass 1C system prompt")

    print("=== ALL NOVEL DIRECTOR SELF-TESTS PASSED ===")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="AI Novel Storyboard Studio Pipeline")
    parser.add_argument(
        "--stage",
        choices=["parse", "analyze", "storyboard", "gen-refs", "vision-sync", "gen-panels", "vision-qa"],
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
    parser.add_argument("--local-model", help="Local diffusion model filename for local_flux / Local PC mode")

    parser.add_argument("--chunk-chars", type=int, default=2400)
    parser.add_argument("--overlap-chars", type=int, default=180)
    parser.add_argument("--chapter", type=int, help="Target chapter index")
    parser.add_argument("--shots-per-chapter", type=int, default=6)
    parser.add_argument("--no-expand-prompts", action="store_true", help="Skip Pass-2 single-shot prompt & action-blocking expander for faster draft generation")
    parser.add_argument("--force-expand-prompts", action="store_true", help="Force Pass-2 expansion on every matching shot even on local Ollama")
    parser.add_argument("--shot-id", type=int, help="Render specific shot ID only")
    parser.add_argument("--char-id", help="Target specific character ID")
    parser.add_argument("--location-id", help="Target specific location ID")
    parser.add_argument("--include-locations", action="store_true")
    parser.add_argument("--include-angle-heads", action="store_true", help="Also generate separate single-person side & back head refs (__head_side.png, __head_back.png)")
    parser.add_argument("--keep-head-ref", action="store_true", help="Preserve existing __head_bust.png (e.g. user-uploaded face) even when --force is passed")
    parser.add_argument("--overwrite-uploaded", action="store_true", help="Allow --force to overwrite user-uploaded custom reference slots")
    parser.add_argument("--outfits-only", action="store_true", help="Generate only scene/bible outfit refs without regenerating head/master portraits")
    parser.add_argument("--use-location-ref", action="store_true")
    parser.add_argument("--two-pass-location-reangle", action="store_true", help="Pass 1: re-render empty location from shot's new camera angle and cache before Pass 2")
    parser.add_argument("--max-panels", type=int, help="Max panels to render in this batch")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--auto-disconnect", action="store_true")

    parser.add_argument("--llm-url", help="OpenAI-compatible LLM base URL (Qwen4 / OpenRouter)")
    parser.add_argument("--llm-model", help="LLM model name/id")
    parser.add_argument("--llm-api-key", help="Optional LLM API key")
    parser.add_argument("--director-persona-id", help="Saved Qwen4 Director Persona ID (from _qwen_personas.json)")
    parser.add_argument("--director-persona-prompt", help="Optional inline override for Qwen4 Director Persona prompt")
    parser.add_argument("--llm-temperature", type=float, help="Optional LLM temperature override (0.05-1.0)")
    parser.add_argument("--cinema-style-id", help="Saved Cinematography Style ID (from _cinema_styles.json)")
    parser.add_argument("--artistic-shot-ratio", type=float, help="Optional artistic/macro/ECU shot ratio override (0.0-0.70)")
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
    elif args.stage == "vision-qa":
        stage_vision_qa(project_dir, args)
    else:
        print(f"Unknown stage: {args.stage}", file=sys.stderr)
        return 2

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
