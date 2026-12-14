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
DEFAULT_LOCAL_FLUX_URL = "http://127.0.0.1:8210"
DEFAULT_LOCAL_FLUX_OUTPUTS = Path(r"C:\Users\Administrator\comfyui-flux2-dashboard\outputs")
DEFAULT_LLM_URL = "https://sidecar.ayaigaldie.site/llm"
DEFAULT_LLM_MODEL = "qwen4-35b-a3b-uncensored"
DEFAULT_DIRECTOR_PERSONA_ID = "strict_faithful"
DEFAULT_CINEMA_STYLE_ID = "classic_balanced"
VALID_FRAMING_FOCUSES = ("full_scene", "face_ecu", "body_detail", "object_atmosphere")

MAX_SHOT_CHARACTERS = 8
MAX_CHARACTER_REFS = 6
MAX_TOTAL_REFS = 7  # Up to 6 character refs + optional 1 location ref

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
        "id": "wong_kar_wai",
        "name": "🎞️ หว่องกาไว / ศิลปะอารมณ์ลึก",
        "director_ref": "Wong Kar-wai • Christopher Doyle",
        "description_th": "มุมมองแอบมองผ่านกรอบประตู ม่าน กระจกเงา และเงาสะท้อน เน้นซูมปลายนิ้ว ริมฝีปาก แววตา พื้นที่ว่าง (Negative Space) แสงโคมไฟอุ่นหรือนีออน และระยะชัดตื้นจัด",
        "default_artistic_ratio": 0.45,
        "preferred_inserts": [
            "Macro Body Detail of fingers or fingertips brushing fabric/glass",
            "Extreme Close-up (ECU) of parted lips or glistening eyes",
            "Frame-within-Frame through doorway, curtain, or corridor",
            "Reflection Shot in mirror, windowpane, or wet surface",
            "Negative-space wide shot with character off-center",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Poetic Intimacy (Wong Kar-wai / Christopher Doyle).\n"
            "- Use visual restraint and longing: communicate emotion through lingering Extreme Close-ups (ECU) on parted lips, glistening eyes, fingertips brushing fabric/glass, or subtle neck/shoulder tension rather than repetitive full-body wide shots.\n"
            "- Actively compose Frame-within-Frame shots (peering past doorframes, parted curtains, stair railings, frosted glass) and Reflection Shots (mirrors, dark windowpanes, polished tabletops).\n"
            "- Embrace asymmetric off-center framing with generous negative space, warm practical lamps, amber/jade/neon color spill, and razor-thin shallow depth of field."
        ),
        "is_builtin": True,
    },
    {
        "id": "a24_arthouse",
        "name": "🌿 อาร์ตเฮาส์ / ประสาทสัมผัส",
        "director_ref": "A24 Sensory Cinema",
        "description_th": "เงียบ ลึก ชวนตีความ เน้นช็อตแทรกประสาทสัมผัส (มือกำผ้าปู เท้าเปลือยบนพื้นเย็น หยดน้ำ ฝุ่นในลำแสง) และมุมกล้องแปลกตาแบบ Overhead / Low-floor",
        "default_artistic_ratio": 0.45,
        "preferred_inserts": [
            "Macro Body Detail of clenched knuckles, trembling hands, or bare feet on floor",
            "Symbolic Insert of tea steam, dust motes in window light, or wrinkled fabric",
            "Top-Down Overhead geometric perspective",
            "Low-Floor / Worm's-Eye angle along ground or furniture edge",
            "Extreme Close-up (ECU) of eyelashes, breath, or subtle tremor",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Tactile Arthouse Sensory (A24).\n"
            "- Prioritize sensory subtext over literal plot exposition: break up dialogue/action beats with intimate Macro Body Details (clenched fingers, knuckles, bare feet on cold floors, trembling wrists, collarbones) and quiet Symbolic Inserts (rising steam, window shadow patterns, creased bedsheets).\n"
            "- Favor unconventional camera placements: Top-Down Overhead compositions, Low-Floor / Worm's-Eye angles, off-center stillness, and unpolished natural window light.\n"
            "- Keep acting understated and raw with rich tactile surface textures."
        ),
        "is_builtin": True,
    },
    {
        "id": "fincher_noir",
        "name": "🕯️ นีโอนัวร์ / จิตวิทยากดดัน",
        "director_ref": "David Fincher • Neo-Noir",
        "description_th": "คอนทราสต์แสงเงาจัด (Chiaroscuro) มุมมองแอบสังเกตผ่านช่องประตู/ราวบันได สลับ ECU รูม่านตา นิ้วเคาะโต๊ะ และวัตถุเบาะแสสำคัญ",
        "default_artistic_ratio": 0.35,
        "preferred_inserts": [
            "Extreme Close-up (ECU) of watchful eyes or tense jaw",
            "Macro Body Detail of fingers tapping, gripping an object, or resting on wrist",
            "Symbolic Insert of clue object under directional shadow",
            "Frame-within-Frame voyeuristic view through doorway crack or stair balusters",
            "Silhouette / Shadow cast across wall or floor",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Neo-Noir Psychological Tension (David Fincher).\n"
            "- Alternate razor-sharp clinical wide/medium compositions with tense voyeuristic Frame-within-Frame angles and stark Silhouette / Shadow cuts.\n"
            "- Use surgical Extreme Close-ups (ECU) on watchful pupils, tight jaws, tapping fingers, gripping knuckles, and crucial story props bathed in directional chiaroscuro lighting.\n"
            "- Maintain cool amber/emerald/slate shadow contrast and deliberate, suspenseful visual precision."
        ),
        "is_builtin": True,
    },
    {
        "id": "korean_prestige",
        "name": "🎬 หนังโรงเกาหลี / จังหวะคมจัด",
        "director_ref": "Park Chan-wook • Bong Joon-ho",
        "description_th": "ตัดสลับเฉียบคมระหว่างช็อต Wide จัดวางสมมาตร กับ ECU อวัยวะ/การสัมผัส/สิ่งของแบบคาดไม่ถึง พร้อมมุม Top-down, Worm's-eye และเงาสะท้อน",
        "default_artistic_ratio": 0.40,
        "preferred_inserts": [
            "Macro Body Detail of hands, fingers, or limbs in sudden dramatic focus",
            "Extreme Close-up (ECU) of eyes or lips revealing hidden intent",
            "Top-Down Overhead symmetrical staging",
            "Reflection Shot or Dutch-angle tension beat",
            "Symbolic Insert connecting two story beats",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Korean Prestige Cinema (Park Chan-wook / Bong Joon-ho).\n"
            "- Create electric visual rhythm by juxtaposing meticulously blocked Wide/Symmetrical shots with sudden, tactile Macro Body Details (hands reaching, fingers sliding across surfaces, limbs, heels/ankles) and razor-sharp ECUs on eyes or lips.\n"
            "- Use bold, unexpected perspectives: Top-Down Overhead reveals, Low-Floor / Worm's-Eye dominance angles, Dutch tilts for psychological shift, and reflective surfaces.\n"
            "- Every cut must feel intentional, rhythmic, and visually striking."
        ),
        "is_builtin": True,
    },
    {
        "id": "tactile_sensual",
        "name": "🔥 ศิลปะอีโรติก / สัมผัสใกล้ชิด",
        "director_ref": "Sensual Arthouse • Tactile Intimacy",
        "description_th": "ถ่ายทอดความใกล้ชิดแบบหนังอาร์ต สลับซูมซอกคอ ไหล่ ปลายนิ้วไล้ผิว ผ้าที่ค่อยๆ ร่น ริมฝีปาก เงาพาดผ่านเรือนร่าง และมุมมองผ่านม่าน/Overhead",
        "default_artistic_ratio": 0.45,
        "preferred_inserts": [
            "Macro Body Detail of fingers tracing skin, gripping sheets, or waist/collarbone",
            "Extreme Close-up (ECU) of parted lips, flushed cheek, or closed eyelids",
            "Silhouette / Shadow across bare shoulders or bedsheets",
            "Top-Down Overhead or side-profile macro skin texture",
            "Frame-within-Frame through sheer curtain or warm bedside lamp glow",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Tactile Sensual Art-Film.\n"
            "- Express intimacy and desire cinematically rather than shooting every beat as a static medium two-shot: interleave Macro Body Details (fingertips tracing skin or collarbone, hands clutching fabric/bedsheets, curve of shoulder, waist, or legs under warm rim light) with Extreme Close-ups (ECU) on parted lips, breath, and half-closed eyes.\n"
            "- Use Silhouette / Shadow play, soft sheer-curtain framing, and warm amber/candlelight rim lighting with shallow macro depth of field.\n"
            "- Strictly respect the exact clothing, partial-undressing, or nudity state written in the novel excerpt."
        ),
        "is_builtin": True,
    },
    {
        "id": "anime_cinema",
        "name": "🎌 อนิเมะภาพยนตร์",
        "director_ref": "Makoto Shinkai • Satoshi Kon",
        "description_th": "ช็อตแทรกบรรยากาศเชิงสัญลักษณ์ (แสงกระทบแก้ว ฝีเท้าบนพื้น ผมปลิว ดวงตาสะท้อนแสง) มุมกล้อง Perspective ลึก และจังหวะ Match-cut สละสลวย",
        "default_artistic_ratio": 0.40,
        "preferred_inserts": [
            "Extreme Close-up (ECU) of luminous eyes reflecting light or scenery",
            "Macro Body Detail of fingertips reaching, footsteps, or hair catching breeze",
            "Symbolic Insert of sunlight through glass, rain ripples, or sky/window light",
            "Low-Floor / Worm's-Eye foreshortened perspective",
            "Silhouette / Shadow against glowing sky or corridor light",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Anime Feature Cinema (Makoto Shinkai / Satoshi Kon).\n"
            "- Pair expressive character framing with lyrical Symbolic Inserts (sunbeams refracting through glass/water, raindrops, fluttering curtains, footsteps on floor) and luminous Extreme Close-ups (ECU) on eyes catching ambient light.\n"
            "- Use Macro Body Details (outstretched fingertips, hands holding a keepsake, wind-blown hair strands) and dynamic foreshortened Low-angle / Top-Down perspectives.\n"
            "- Build poetic visual continuity across cuts."
        ),
        "is_builtin": True,
    },
    {
        "id": "classic_balanced",
        "name": "🎥 มาตรฐานหนังโรงสมดุล",
        "director_ref": "Classic Cinema Balanced",
        "description_th": "เดินเรื่องชัดเจนตามลำดับภาพยนตร์ (Wide → Medium → OTS → Close-up) สอดแทรกช็อตซูมมือ ดวงตา ริมฝีปาก และวัตถุสำคัญในจังหวะพอเหมาะ",
        "default_artistic_ratio": 0.25,
        "preferred_inserts": [
            "Macro Body Detail of hands or key physical gesture",
            "Extreme Close-up (ECU) of eyes or lips at emotional peak",
            "Symbolic Insert of important story object",
            "Over-the-Shoulder (OTS) conversational rhythm",
        ],
        "shot_grammar_prompt": (
            "Directing Style: Classic Balanced Cinema.\n"
            "- Maintain crystal-clear spatial storytelling (Wide Establishing -> Medium -> OTS -> Close-up) while breaking monotony with purposeful Macro Body Details (hands, fingers, posture details), Extreme Close-ups (eyes, lips) at emotional turns, and Symbolic Inserts of key objects mentioned in the text.\n"
            "- Vary camera height and lens distance naturally between consecutive cuts."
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


def load_cinema_styles() -> List[Dict[str, Any]]:
    """Load saved Cinematography Styles from disk, seeding missing built-ins."""
    raw = read_json(NOVEL_CINEMA_STYLES_PATH)
    saved_list: List[Dict[str, Any]] = []
    if isinstance(raw, dict) and isinstance(raw.get("styles"), list):
        saved_list = [s for s in raw["styles"] if isinstance(s, dict) and s.get("id")]
    elif isinstance(raw, list):
        saved_list = [s for s in raw if isinstance(s, dict) and s.get("id")]

    if not saved_list:
        return [dict(s) for s in DEFAULT_CINEMA_STYLES]

    by_id = {str(s["id"]): s for s in saved_list}
    merged = list(saved_list)
    for bs in DEFAULT_CINEMA_STYLES:
        if bs["id"] not in by_id:
            merged.append(dict(bs))
    return merged


def resolve_cinema_style(proj: Dict[str, Any], args: argparse.Namespace) -> Tuple[Dict[str, Any], float]:
    """Resolve the active Cinematography Style & clamped artistic shot ratio (0.0-0.70)."""
    styles = load_cinema_styles()
    by_id = {str(s["id"]): s for s in styles}
    wanted_id = (
        getattr(args, "cinema_style_id", None)
        or proj.get("cinema_style_id")
        or DEFAULT_CINEMA_STYLE_ID
    )
    style = dict(
        by_id.get(str(wanted_id))
        or by_id.get(DEFAULT_CINEMA_STYLE_ID)
        or DEFAULT_CINEMA_STYLES[-1]
    )

    raw_ratio = getattr(args, "artistic_shot_ratio", None)
    if raw_ratio is None:
        raw_ratio = proj.get("artistic_shot_ratio")
    if raw_ratio is None:
        raw_ratio = style.get("default_artistic_ratio", 0.25)
    try:
        eff_ratio = max(0.0, min(0.70, float(raw_ratio)))
    except Exception:
        eff_ratio = 0.25

    return style, eff_ratio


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
                    for raw_line in res.iter_lines(decode_unicode=True):
                        if not raw_line:
                            continue
                        line = raw_line.strip()
                        if not line:
                            continue
                        try:
                            chunk_obj = json.loads(line)
                            delta = (chunk_obj.get("message") or {}).get("content")
                            if isinstance(delta, str) and delta:
                                parts.append(delta)
                                total_chars += len(delta)
                                now = time.time()
                                if now - last_beat >= 12.0:
                                    last_beat = now
                                    print(f"    ...streaming Ollama output ({total_chars} chars received)", flush=True)
                            if chunk_obj.get("done"):
                                break
                        except Exception:
                            continue
                    content = "".join(parts)
                    if not content.strip():
                        raise RuntimeError("Ollama /api/chat stream ended with empty content.")
                    return content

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
        for c in existing_note.get("characters_seen") or []:
            nm = (c.get("name") or "").strip()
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
            note["chunk_id"] = ck_id
            note["chapter_index"] = ch_idx
            note["chapter_title"] = ch_title
            chunk_map[ck_id] = note
            if str(note.get("summary_th") or "").strip():
                prev_chunk_summary = str(note.get("summary_th")).strip()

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

    bible_sys = (
        "You are an elite Visual Director & Character Designer.\n"
        "Merge the extracted chapter notes into a single unified Master Character & Location Bible.\n"
        "STRICT GROUNDING: Keep character traits, outfits, and locations strictly faithful to the provided author character sheets and extracted notes; do NOT invent contradictory appearances or unmentioned characters.\n"
        "IMPORTANT RULES:\n"
        f"{writer_sheet_rule}"
        f"1. Merge duplicate character entries/aliases/nicknames into ONE canonical character entry. Include at most the TOP {max_bible_chars} most important characters and TOP 10 recurring locations so the JSON stays concise and never truncates.\n"
        "2. All visual prompts (`visual_anchor_en`, `portrait_prompt_en`, `default_outfit_en`, `visual_prompt_en`, `lighting_lock_en`) MUST be concise, concrete English ready for image generation (max 1-2 sentences per field).\n"
        "   - `default_outfit_en`: Describe the character's primary everyday outfit concisely (top, bottom, colors, fabric, footwear — use 'flip-flop sandals' instead of 'thong sandals', NEVER include floor/ground surfaces or exaggerated anatomy words). Outfits/undressing per shot are written directly in each shot's `keyframe_prompt_en`.\n"
        "3. `portrait_prompt_en` must describe ONLY the character's clean head-and-shoulders facial features, hair, skin tone, and expression facing camera (NEVER describe background scenery, sunbeams, god-rays, bokeh, rim lights, or background colors — the pipeline automatically assigns a clean flat single-color contrasting studio backdrop).\n"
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
                "content": f"Novel Title: {proj.get('title', project_dir.name)}\n\nExtracted Notes:\n" + "\n".join(condensed_lines),
            },
        ],
        api_key=llm_api_key,
        temperature=max(0.15, min(persona_temp + 0.05, 0.55)),
        max_tokens=5200,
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
        default_outfit_en = str(c.get("default_outfit_en") or "").strip() or "casual modern everyday attire"
        default_outfit_en = re.sub(r"\b(?:rubber\s+)?thong\s+sandals\b", "flip-flop sandals", default_outfit_en, flags=re.IGNORECASE)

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
                "voice_profile_hint": str(c.get("voice_profile_hint") or ""),
                "ref_image_rel": ref_rel,
                "skip_ref": bool(prev.get("skip_ref")) if prev else False,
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
# Phase 1C: Deterministic 3D Physics, Wardrobe Continuity & Anatomy Linter
# ---------------------------------------------------------------------------
EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE = re.compile(
    r"เปลี่ยนชุดเสร็จ|เปลี่ยนเป็นชุด|เปลี่ยนมาใส่|เปลี่ยนมาสวม|"
    r"เดิน(?:กลับ)?ออกมา(?:จากห้องแต่งตัว)?ในชุด|ออกมาในชุด|สวมชุดใหม่|ใส่ชุดใหม่|"
    r"สวมใส่(?:ชุด|เดรส|เสื้อ)[^.]{0,20}(?:เรียบร้อย|เสร็จ|แล้ว)|"
    r"อยู่ในชุด(?:ใหม่|ลูกไม้|ราตรี|สูท|นอน|ทำงาน|นักเรียน)|"
    r"\b(?:changed?\s+into|emerges?\s+(?:wearing|in)|walks?\s+out\s+(?:wearing|in)|"
    r"comes?\s+out\s+(?:wearing|in)|dressed\s+in\s+(?:a\s+|the\s+)?new|now\s+wearing)\b",
    re.IGNORECASE,
)
PROSPECTIVE_OUTFIT_CHANGE_RE = re.compile(
    r"สั่งให้(?:ใส่|สวม|เปลี่ยน)|บอกให้(?:ใส่|สวม|เปลี่ยน)|บังคับให้(?:ใส่|สวม|เปลี่ยน)|"
    r"ก่อน(?:จะ)?เดินเข้า[^.]{0,25}เปลี่ยน|เตรียม(?:ตัว)?(?:ไป)?เปลี่ยน|"
    r"\borders?\s+\w+\s+to\s+(?:wear|put\s+on|change)\b",
    re.IGNORECASE,
)
SCENE_JUMP_RE = re.compile(
    r"วันรุ่งขึ้น|เช้าวันใหม่|เช้าวันถัดมา|เย็นวันนั้น|คืนวันนั้น|ค่ำวันนั้น|ต่อมา|หลังจากนั้น|"
    r"เดินทางมาถึง|เดินมาถึง|มาถึง|ถึงตลาด|ถึงห้าง|ถึงโรงเรียน|เดินผ่าน|ริมทาง|ตลาดสด|"
    r"ห้างสรรพสินค้า|ห้องประชุม|โรงเรียน|ที่ทำงาน|ร้านอาหาร|บาร์|คลับ|ชายหาด|"
    r"\b(?:next\s+(?:day|morning|afternoon|evening|night)|later\s+that|the\s+following\s+day|"
    r"arrived?\s+at|walking\s+(?:through|past|along)|at\s+the\s+(?:market|mall|school|office|restaurant|bar|club|beach|hotel|street|roadside))\b",
    re.IGNORECASE,
)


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


SLEEPING_BEAT_RE = re.compile(r"หลับตา|นอนหลับ|สลบ|หมดสติ|หลับใหล|ผล็อยหลับ|ยังหลับ", re.IGNORECASE)
WAKING_BEAT_RE = re.compile(r"ตื่นขึ้น|ตื่นมา|ตื่นก่อน|ตื่นแล้ว|ลืมตา", re.IGNORECASE)
EYES_CLOSED_PROMPT_RE = re.compile(
    r"\b(?:eyes?\s+(?:are\s+|remain\s+)?(?:tightly\s+|gently\s+|peacefully\s+|completely\s+|shut\s+)?closed|"
    r"eyelids?\s+(?:are\s+)?closed|eyes?\s+shut|fast\s+asleep|deeply\s+asleep|unconscious)\b",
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


def sanitize_shot_prompt_deterministic(
    keyframe_prompt_en: str,
    thai_story_beat: str = "",
    dialogue_th: str = "",
) -> str:
    """Apply safe, zero-cost deterministic fixes to prevent recurring diffusion & Qwen-Image defects."""
    kp = (keyframe_prompt_en or "").strip()
    if not kp:
        return ""

    # 1. Strip unclosed trailing bracket tags, leaked Thai characters & ambiguous footwear words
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

    # 5. Sleeping / Eyes-Closed Lock: if Thai beat says sleeping/eyes closed (not waking), ensure prompt locks eyes closed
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

    # 2. Exact 1-to-1 [char_id] tag hygiene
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

    # 3. Sleeping / Unconscious Eyes-Closed Lock (skip when eyes are out of frame)
    beat_all = f"{bt} {dl}"
    if framing_focus not in ("body_detail", "object_atmosphere"):
        if SLEEPING_BEAT_RE.search(beat_all) and not WAKING_BEAT_RE.search(beat_all):
            if not EYES_CLOSED_PROMPT_RE.search(kp):
                issues.append(
                    (
                        "missing_eyes_closed",
                        "The Thai beat says the character is sleeping/unconscious/eyes closed — explicitly write 'eyes completely closed' for that character.",
                    )
                )

    # 4. Impossible 3D Car / Vehicle Geometry
    is_vehicle = bool(
        re.search(
            r"\b(?:sedan|car\s+interior|car\s+cabin|driver'?s\s+seat|back\s+seat|rear\s+seat|steering\s+wheel)\b",
            kp,
            re.IGNORECASE,
        )
    )
    if is_vehicle:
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

    # 6. Occluded Face Contradiction (describing eyes/expression of someone seen from behind or face buried)
    for cid in cids:
        if _is_character_face_occluded(kp, cid):
            m_tag = re.search(rf"\[{re.escape(cid)}\]", kp, re.IGNORECASE)
            if m_tag:
                clause = kp[m_tag.end() : m_tag.end() + 260]
                nxt = re.search(r"\[char_[a-z0-9_]+\]", clause, re.IGNORECASE)
                if nxt:
                    clause = clause[: nxt.start()]
                if re.search(
                    r"\b(?:eyes?\s+(?:wide|half-closed|open|alert|observant|glistening)|expression\s+is\s+(?:calm|happy|sad|angry|serene)|lips?\s+parted|gentle\s+smile)\b",
                    clause,
                    re.IGNORECASE,
                ):
                    issues.append(
                        (
                            f"occluded_face_contradiction:{cid}",
                            f"[{cid}] is occluded/seen from behind — remove ALL eye/mouth/facial-expression descriptions for [{cid}] and describe only back of head, hair, and shoulders.",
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
    if re.search(
        r"\b(?:looking\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"staring\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"eye\s+contact\s+with\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"glancing\s+(?:at|toward)\s+(?:the\s+)?(?:camera|lens)|"
        r"facing\s+(?:directly\s+)?(?:toward\s+)?(?:the\s+)?(?:camera|viewer|lens)|"
        r"both\s+(?:characters?\s+|partners?\s+)?(?:facing|turned)\s+(?:forward|outward)\s+(?:toward\s+)?(?:the\s+)?(?:camera|viewer))\b",
        kp,
        re.IGNORECASE,
    ):
        issues.append(
            (
                "camera_staring_or_staged_pose",
                "Strictly candid cinema ONLY — remove ALL 'facing camera / looking at camera / turned toward viewer' phrasing. Orient characters naturally toward EACH OTHER or into the scene (side profile, 3/4 profile, over-the-shoulder, rear view) with explicit off-camera gaze targets.",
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


def audit_storyboard_rhythm(
    shots_list: List[Dict[str, Any]],
    artistic_ratio: float,
    cinema_style: Dict[str, Any],
) -> Dict[int, List[Tuple[str, str]]]:
    """Check consecutive shot-type monotony and artistic/macro/ECU shot variety."""
    rhythm_issues: Dict[int, List[Tuple[str, str]]] = {}
    if not shots_list:
        return rhythm_issues

    prev_key = ""
    for idx_s, item in enumerate(shots_list, start=1):
        cur_key = _normalize_shot_type_key(str(item.get("shot_type") or ""))
        if idx_s > 1 and cur_key and cur_key == prev_key:
            rhythm_issues.setdefault(idx_s, []).append(
                (
                    "monotonous_consecutive_shot_type",
                    f"Change shot_type away from '{item.get('shot_type')}' so it does not repeat the previous shot back-to-back; use a contrasting angle, Macro Body Detail, ECU, or Frame-within-Frame.",
                )
            )
        prev_key = cur_key

    n_total = len(shots_list)
    if n_total >= 3 and artistic_ratio > 0:
        min_artistic = max(1, round(n_total * artistic_ratio))
        artistic_flags = [_is_artistic_shot(s) for s in shots_list]
        cur_artistic = sum(1 for f in artistic_flags if f)
        if cur_artistic < min_artistic:
            needed = min(2, min_artistic - cur_artistic)
            inserts_list = [str(x) for x in (cinema_style.get("preferred_inserts") or []) if x]
            insert_hint = "; ".join(inserts_list[:3]) or (
                "Macro Body Detail (fingers/hands/limbs/feet), Extreme Close-up (eyes/lips), Frame-within-Frame, or Symbolic Insert"
            )
            candidates = [i for i in range(1, n_total) if not artistic_flags[i]]
            if not candidates:
                candidates = [i for i in range(n_total) if not artistic_flags[i]]
            for cand_idx in candidates[:needed]:
                shot_num = cand_idx + 1
                rhythm_issues.setdefault(shot_num, []).append(
                    (
                        "artistic_variety_needed",
                        f"Transform this beat into an artistic/sensory shot matching '{cinema_style.get('name', 'Cinema')}' "
                        f"(pick one grounded in the existing beat: {insert_hint}) with explicit framing_focus "
                        "('body_detail' for fingers/hands/limbs/feet with face cropped out, 'face_ecu' for eyes/lips, "
                        "'object_atmosphere' with character_ids=[] for symbolic props/light, or Frame-within-Frame / Reflection / Top-Down).",
                    )
                )

    return rhythm_issues


_GARMENT_TOKEN_RE = re.compile(
    r"\b(?:black|white|red|crimson|burgundy|navy|blue|grey|gray|charcoal|cream|beige|pink|green|yellow|orange|brown|purple|gold|"
    r"silk|lace|satin|denim|leather|wool|cotton|sheer|"
    r"dress|mini|gown|nightgown|camisole|skirt|t-shirt|tee|polo|shirt|blouse|suit|blazer|jacket|tie|"
    r"trousers|pants|slacks|joggers?|jeans|shorts|apron|uniform|bikini|swimsuit|lingerie|robe|pajamas|sweater|hoodie)\b",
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


def _extract_char_prompt_clause(kp: str, cid: str) -> str:
    """Extract the keyframe_prompt_en slice belonging to [cid] up to the next [char_id] tag."""
    if not kp or not cid:
        return ""
    m = re.search(rf"\[{re.escape(cid)}\]", kp, re.IGNORECASE)
    if not m:
        return ""
    rest = kp[m.end() : m.end() + 360]
    nxt = re.search(r"\[char_[a-z0-9_]+\]", rest, re.IGNORECASE)
    if nxt:
        rest = rest[: nxt.start()]
    return rest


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
) -> Tuple[Dict[int, List[Tuple[str, str]]], Dict[int, Dict[str, str]]]:
    """Detect mid-scene random wardrobe flips and prompt-vs-wardrobe_map mismatches.

    Returns (issues_by_shot, enforced_wardrobe_fixes).
    """
    issues_by_shot: Dict[int, List[Tuple[str, str]]] = {}
    enforced_fixes: Dict[int, Dict[str, str]] = {}

    rolling_state: Dict[str, Dict[str, str]] = {
        k: dict(v) for k, v in (initial_wardrobe_state or {}).items() if isinstance(v, dict)
    }
    prev_meta = dict(prev_shot_meta) if prev_shot_meta else None

    for idx_s, shot in enumerate(shots_list, start=1):
        beat_title = f"{shot.get('title') or ''} {shot.get('thai_story_beat') or ''}".strip()
        cur_loc = str(shot.get("location_id") or "").strip()
        cur_lighting = str(shot.get("lighting_lock_en") or "").strip()
        cont_mode = str(shot.get("continuity_mode") or "new_cut").strip()
        kp = str(shot.get("keyframe_prompt_en") or "").strip()
        framing_focus = infer_framing_focus(shot)
        wardrobe_map = shot.get("wardrobe_map") if isinstance(shot.get("wardrobe_map"), dict) else {}
        cids = [str(c) for c in (shot.get("character_ids") or []) if str(c) in char_lookup]

        is_same_scene = False
        if prev_meta is not None:
            prev_loc = str(prev_meta.get("location_id") or "").strip()
            has_jump = bool(SCENE_JUMP_RE.search(beat_title))
            if cur_loc and prev_loc:
                is_same_scene = (cur_loc == prev_loc) and not has_jump
            else:
                is_same_scene = (not has_jump) and (
                    cont_mode == "continue_prev" or _lighting_similar(cur_lighting, str(prev_meta.get("lighting_lock_en") or ""))
                )

        for cid in cids:
            c_obj = char_lookup[cid]
            variants = [w for w in (c_obj.get("wardrobes") or c_obj.get("wardrobe_variants") or []) if isinstance(w, dict)]
            cur_base, cur_state = parse_wardrobe_entry(str(wardrobe_map.get(cid) or ""))
            prev_entry = rolling_state.get(cid) or {}
            prev_base = str(prev_entry.get("base_outfit_id") or "").strip()

            flipped_invalid = False
            if is_same_scene and prev_base and cur_base and cur_base != prev_base and cur_state != "nude":
                has_completed_change = bool(EXPLICIT_OUTFIT_CHANGE_COMPLETED_RE.search(beat_title))
                is_only_prospective = bool(PROSPECTIVE_OUTFIT_CHANGE_RE.search(beat_title)) and not has_completed_change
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
                            f"keep wardrobe_map['{cid}']='{expected_entry}' and describe ONLY '{prev_outfit_desc}' in keyframe_prompt_en.",
                        )
                    )

            # Prompt-vs-wardrobe_map mismatch check (ignore held-prop garments)
            effective_base = prev_base if flipped_invalid else (cur_base or prev_base)
            if framing_focus == "full_scene" and cur_state == "full" and len(variants) >= 2 and not flipped_invalid:
                sel_w = _lookup_variant(variants, effective_base) or variants[0]
                clause = _strip_held_prop_garments(_extract_char_prompt_clause(kp, cid))
                if clause and sel_w:
                    clause_tokens = _extract_garment_tokens(clause)
                    sel_tokens = _extract_garment_tokens(str(sel_w.get("outfit_en") or ""))
                    for other_w in variants:
                        if str(other_w.get("id") or "") == str(sel_w.get("id") or ""):
                            continue
                        other_tokens = _extract_garment_tokens(str(other_w.get("outfit_en") or ""))
                        diff_other = other_tokens - sel_tokens
                        diff_sel = sel_tokens - other_tokens
                        if len(clause_tokens & diff_other) >= 2 and len(clause_tokens & diff_sel) == 0:
                            issues_by_shot.setdefault(idx_s, []).append(
                                (
                                    f"wardrobe_prompt_mismatch:{cid}",
                                    f"keyframe_prompt_en describes [{cid}] wearing '{other_w.get('id')}' instead of wardrobe_map['{cid}']='{sel_w.get('id')}' — "
                                    f"rewrite [{cid}]'s worn outfit strictly to: {sel_w.get('outfit_en')}.",
                                )
                            )
                            break

            # Advance rolling state (never commit an invalid flip)
            next_base = prev_base if flipped_invalid else (cur_base or prev_base)
            if not next_base and variants:
                next_base = str(variants[0].get("id") or "")
            rolling_state[cid] = {
                "base_outfit_id": next_base,
                "wear_state": cur_state,
            }

        prev_meta = {
            "location_id": cur_loc,
            "lighting_lock_en": cur_lighting,
            "continuity_mode": cont_mode,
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

    return {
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


def _estimate_text_tokens(text: str) -> int:
    """Conservative token estimator for mixed English/JSON + Thai text (Qwen BPE)."""
    if not text:
        return 0
    thai_chars = sum(1 for ch in text if "\u0e00" <= ch <= "\u0e7f")
    other_chars = len(text) - thai_chars
    return int(thai_chars / 1.85 + other_chars / 3.5) + 8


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
        char_lookup[c["id"]] = entry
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

    chapters = parsed["chapters"]
    if target_chapter is not None:
        chapters_to_run = [c for c in chapters if int(c["chapter_index"]) == int(target_chapter)]
        if not chapters_to_run:
            raise ValueError(f"Chapter {target_chapter} not found in parsed_chapters.json")
    else:
        chapters_to_run = chapters

    # Seed Cross-Chapter Location Continuity Memory & Canonical Hairstyles from existing shots / bible
    location_stage_memory: Dict[str, str] = {}
    for es in sorted(existing_shots, key=lambda x: int(x.get("shot_id", 0))):
        lid_e = str(es.get("location_id") or "").strip()
        if lid_e and lid_e not in location_stage_memory and len(str(es.get("keyframe_prompt_en") or "")) > 60:
            location_stage_memory[lid_e] = _extract_location_stage_summary(es)

    canonical_hair_lines: List[str] = []
    for c in characters[:16]:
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
        single_pass_char_cap = 11000 if is_large_ctx_llm else 4500
        single_pass_token_cap = 13500 if is_large_ctx_llm else 7300
        seg_max_char_cap = 4200 if is_large_ctx_llm else 2000
        seg_ctx_budget = 12000 if is_large_ctx_llm else 6200
        seg_overlap_chars = 280 if is_large_ctx_llm else 140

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
            for _ci in sorted(by_prev_ch.keys())[-4:]:
                joined = " ".join(by_prev_ch[_ci])[:320]
                prior_chapter_recap_lines.append(f"- Chapter {_ci}: {joined}")

        def _format_recent_continuity(shots_so_far: List[Dict[str, Any]]) -> str:
            parts_c: List[str] = []
            if prior_chapter_recap_lines:
                parts_c.append("Story So Far (Previous Chapters Recap):\n" + "\n".join(prior_chapter_recap_lines))
            if not shots_so_far:
                parts_c.append("Recent Shots: Opening of the story.")
                return "\n\n".join(parts_c)
            recent = shots_so_far[-3:]
            recent_lines: List[str] = []
            for rs_i in recent:
                recent_lines.append(
                    f"- [Ch{rs_i.get('chapter_index', ch_idx)} Shot #{rs_i.get('shot_id')}] "
                    f"Beat: {rs_i.get('thai_story_beat', '')} | "
                    f"Loc: {rs_i.get('location_id', '')} | "
                    f"Chars: {rs_i.get('character_ids', [])} | "
                    f"Shot: {rs_i.get('shot_type', '')} | "
                    f"Mood: {rs_i.get('mood', '')}"
                )
            last_s = recent[-1]
            last_kp = str(last_s.get("keyframe_prompt_en") or "").strip()[:300]
            last_light = str(last_s.get("lighting_lock_en") or "").strip()
            parts_c.append("Recent Shots Timeline (Maintain seamless narrative, wardrobe, pose & lighting continuity):\n" + "\n".join(recent_lines))
            parts_c.append(
                f"IMMEDIATE PREVIOUS FRAME STATE (Continue directly from this exact state unless the excerpt explicitly changes scene/time/outfit):\n"
                f"- Location: {last_s.get('location_id', '')}\n"
                f"- Lighting Lock: {last_light}\n"
                f"- Last Visual/Wardrobe/Pose Snapshot: {last_kp}"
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
            cinema_grammar = str(cinema_style.get("shot_grammar_prompt") or "").strip()
            cinema_inserts = ", ".join(str(x) for x in (cinema_style.get("preferred_inserts") or [])[:5] if x)
            target_artistic = (
                max(1, round(seg_shot_count * artistic_ratio))
                if (artistic_ratio > 0 and seg_shot_count >= 2)
                else 0
            )
            cinema_block = (
                "=== CINEMATOGRAPHY & FILM DIRECTING STYLE ===\n"
                f"Style: {cinema_style.get('name', 'Classic Cinema')} ({cinema_style.get('director_ref', '')})\n"
                f"{cinema_grammar}\n"
                + (f"Preferred Artistic Framings: {cinema_inserts}\n" if cinema_inserts else "")
                + (
                    f"ARTISTIC SHOT QUOTA: In this {seg_shot_count}-shot batch, make at least {target_artistic} shot(s) "
                    "non-standard artistic/sensory shots (`body_detail` zooming on fingers/hands/arms/legs/feet/collarbone, "
                    "`face_ecu` zooming on eyes/lips, `object_atmosphere` symbolic inserts, or Frame-within-Frame / Reflection / Top-Down / Low-Floor / Silhouette) "
                    "while staying 100% faithful to the novel excerpt.\n"
                    if target_artistic > 0
                    else ""
                )
                + "==============================================\n\n"
            )
            sys_prompt = (
                "=== DIRECTOR PERSONA & STORY FAITHFULNESS DIRECTIVE ===\n"
                f"{persona_directive}\n"
                "=======================================================\n\n"
                f"{cinema_block}"
                f"Break the provided novel excerpt into EXACTLY {seg_shot_count} cohesive visual storyboard shots.\n"
                "CRITICAL RULES:\n"
                "0. STRICT NOVEL GROUNDING (NO HALLUCINATION): Every shot's `thai_story_beat`, `dialogue_or_narration_th`, `keyframe_prompt_en`, and `motion_prompt_en` MUST directly reflect what actually happens in the provided Novel Excerpt in chronological order. NEVER invent new plot events, extra characters, unmentioned props, or off-script twists.\n"
                "1. EXACT VISIBLE CHARACTERS ONLY: Put ONLY characters who are physically visible inside this single frame into `character_ids` (0 to 8 characters; order foreground/main characters FIRST). Use `[]` ONLY for pure `object_atmosphere` symbolic/environment insert shots with zero people visible. NEVER add an off-screen character to `character_ids` because their face reference would be attached to the image generator.\n"
                "2. SINGLE FROZEN MOMENT + STRICT 3D CAMERA LINE-OF-SIGHT & OCCLUSION PHYSICS (CRITICAL — PREVENTS CLONED HEADS & IMPOSSIBLE GEOMETRY):\n"
                "   - SINGLE FROZEN MOMENT: Each shot captures ONE single physical instant — NEVER pack 3-4 sequential actions into one still frame.\n"
                "   - ONE `[char_id]` PER CHARACTER & NO ANONYMOUS DUPLICATES: Tag each visible character with their exact `[char_id]` ONCE at introduction (`[char_id]` + gender/age + frame position + outfit + pose). NEVER refer to the same character using a separate generic noun (`her son`, `the boy`, `the woman`) BEFORE introducing their `[char_id]`, or the image model will spawn a duplicate person! Do NOT write `<Picture 1>` or `<image1>` yourself.\n"
                "   - OCCLUDED / REAR-VIEW / BURIED FACES: Whenever a character is seen from behind, in Over-the-Shoulder foreground, or has their face buried against someone's chest/shoulder, NEVER describe their eyes, facial expression, mouth, or gaze! Describe ONLY the back of their head, hair, neck, shoulders, and clothing — describing an occluded face causes image models to clone a second head or twist their neck backwards.\n"
                "   - PHONES, SCREENS, BOOKS & PHOTO FRAMES (ONE SIDE ONLY): A single camera CANNOT see both the holder's face from the front AND the contents of a screen/page/photo they are looking at! Choose ONE:\n"
                "     (a) Front reaction shot: show the character's face and ONLY the plain solid matte dark back casing/backing of the phone/laptop/photo frame facing the camera (explicitly zero image/text on the back) — NEVER describe what video/photo/text is displayed on the front screen/photo!\n"
                "     (b) Screen/photo-content shot: use Over-the-Shoulder (OTS) from behind the character (only back of head/shoulder/hands visible) OR a tight POV insert of hands holding the object so its front faces the camera naturally.\n"
                "   - VEHICLES (CARS / TAXIS / VANS — STRICT SAFE CINEMA ANGLES ONLY): All standard car seats face FORWARD in the same direction! NEVER describe a driver seen from behind holding the steering wheel AND a back-seat passenger seen from the front; NEVER describe a rearview mirror behind a back-seat passenger; NEVER describe the driver BOTH inside a rearview mirror reflection AND in their seat (causes driver cloning & 3-people-on-back-bench glitches); NEVER shoot from inside the back seat outward through an open rear door (causes backwards doors/seats). Use ONLY these proven physically coherent cinema angles:\n"
                "     (a) Front dashboard/windshield angle looking straight back into cabin (BEST for 1-3 people across front & rear rows): driver and front passenger sit in foreground seats facing forward toward the windshield/camera with steering wheel at frame edge; rear passengers sit cleanly behind them in the second row facing the SAME forward direction.\n"
                "     (b) Tight chest-up side-window profile or exterior shot from outside the car looking toward the window/open door (clean normal car exterior, zero inverted doors).\n"
                "     (c) SEATED AT TABLES / DESKS / COUNTERS (LOWER-BODY OCCLUSION): Whenever a character sits behind a solid table, desk, or counter, NEVER describe their shoes, pumps, sneakers, socks, stockings, or lower legs! Describing hidden footwear forces image models to clip/embed the person through the table or twist them sideways out of their chair to show the shoes.\n"
                "     (d) ZERO OFF-FRAME / UNSEEN HANDS (PHYSICAL CONTACT = FULL VISIBLE PERSON): NEVER write 'unseen hands from off-frame', 'off-frame arms gripping', or disembodied limbs holding/supporting a character in a Medium or Wide shot! Anyone touching, escorting, or supporting a character MUST be explicitly placed inside the frame with their full visible body, left/right position, clothing, and arms connected naturally to their own shoulders.\n"
                "3. CONCISE SPATIAL BLOCKING & ACCURATE WARDROBE/NUDITY: Write `keyframe_prompt_en` in crisp, concrete English (`95-155 words` for 1-char `full_scene`; `115-175 words` for 2-3 char `full_scene`; `150-220 words` for 4+ char `full_scene`; or `70-130 words` tight macro/poetic detail for `face_ecu` / `body_detail` / `object_atmosphere`) with ZERO Thai text:\n"
                "   - GROUP SCENE BLOCKING (4+ CHARACTERS): Use wider framing (Wide Shot / Medium Wide / Ensemble) and lay non-intimate characters out left-to-right and foreground-to-background (`far left`, `center-left`, `center-right`, `far right`) with clear spacing so bodies/faces never merge (NOTE: NEVER apply spacing gaps between actively intimate partners!).\n"
                "   - CLEAR SPATIAL PLACEMENT & GROUNDED POSE: For every visible character, state (a) frame position & depth, (b) grounded posture/torso orientation, (c) clear arm/hand placement without tangled overlapping limbs, and (d) relative height matching perspective.\n"
                "   - NATURAL PROPORTIONS & NO ANATOMY AMPLIFICATION: NEVER use exaggerated bust/curve hype words (`voluptuous`, `large breasts`, `large bust`, `prominent breasts`, `huge`, `massive`, `busty`, `oversized`). Describe natural realistic proportions.\n"
                "   - STRICT CHARACTER/GENDER/OUTFIT ISOLATION (PROMPT-DRIVEN): Write EACH character in their OWN clearly separated sentence (`[char_id]` + gender/age + position + their exact clothing/undressing/nudity state + pose) so clothing never bleeds between characters. Use `default_outfit_en` as the baseline outfit when a character is normally clothed, and keep outfits consistent within the same continuous scene unless the novel excerpt describes changing clothes, partial undressing, or nudity.\n"
                "   - ACCURATE CLOTHING vs PARTIAL UNDRESSING vs FULL NUDITY IN `keyframe_prompt_en`:\n"
                "     (a) Fully clothed / normal scenes: describe their exact clothing clearly (use 'flip-flop sandals' instead of 'thong sandals').\n"
                "     (b) Partially undressed scenes (e.g., skirt/dress hiked up, shirt still on while pants are lowered): describe BOTH what stays on and what is lifted/lowered/exposed (NEVER force completely naked when clothes stay partially on, and NEVER leave a man's pants pulled up during sexual penetration).\n"
                "     (c) Fully nude scenes: ONLY when the novel says all clothes are off — describe them as completely naked with ZERO conflicting 'wearing shirt/pants/dress' clauses.\n"
                "     (d) ANATOMICAL GARMENT PLACEMENT: Skirts, pants, and underwear can ONLY rest at the waist, hips, thighs, knees, ankles, or on the floor — NEVER write skirts/underwear on 'elbows' or 'arms'!\n"
                "   - CROWDED PUBLIC PLACES: Whenever a scene happens in a public/crowded place (club, bar, street, restaurant, campus, party), explicitly describe surrounding patrons/bystanders in the midground/background.\n"
                "4. 180-DEGREE RULE, HAIRSTYLE & SET GEOGRAPHY CONTINUITY (CRITICAL ACROSS CONSECUTIVE SHOTS): Across consecutive shots in the same `location_id`, keep `lighting_lock_en`, room geography (which side the window, door, and kitchen counter are on), exact furniture shape/size (e.g., 'four-seat rectangular warm teak wooden dining table' — NEVER shrink it into a cafe table in the next cut), consistent left-to-right seating/blocking (obeying the 180-degree axis), AND each character's exact hairstyle and hair color (NEVER flip between loose hair and ponytail mid-scene unless the novel explicitly says they tied or untied their hair).\n"
                "5. Populate Phase 3 Long-Video fields (`motion_prompt_en`, `audio_prompt_en`, `camera_movement`, `continuity_mode`, `estimated_duration_sec`, `dialogue_or_narration_th`) for every shot.\n"
                f"6. Visual Style: {style_dir}\n"
                f"7. Content Tone: {intensity_dir}\n"
                "8. STRICT 100% CANDID CINEMA & NATURAL 3D INTERACTION / INTIMATE BLOCKING (ZERO CAMERA STARING — NEVER CHEAT FACES OUTWARD):\n"
                "   - FLY-ON-THE-WALL CANDID ONLY: Every single shot is observed by an invisible cinema camera. Characters are 100% unaware of the lens — NEVER write 'facing camera', 'looking at camera', 'eye contact with viewer', or staged photoshoot poses. ALWAYS specify concrete off-camera gaze targets (at each other, downward, eyes squeezed shut, out a window, buried in partner's shoulder).\n"
                "   - NATURAL 3D BODY ORIENTATION DURING CONVERSATION, EMBRACE & INTIMATE/SEX SCENES (CRITICAL): When two or more people stand close, talk, hug, struggle, or engage in sexual/intimate acts, orient their torsos, hips, and faces naturally TOWARD EACH OTHER in real 3D physical space! NEVER twist both partners' faces or chests outward toward the camera lens just so the viewer can see both faces — cheating both faces outward breaks pelvis/hip alignment and produces grotesque distorted anatomy.\n"
                "   - EMBRACE PROFILE, 3/4 & REAR ANGLES FREELY: Place the camera at authentic cinema vantage points (true side-profile two-shot along the bed/sofa/room, 3/4 diagonal angle, over-the-shoulder, or behind one partner) so bodies connect naturally — it is 100% desirable for one or both characters to be in true side profile, three-quarter view, head tilted back, or partially seen from behind while their identity stays locked via our multi-angle character turnaround sheet.\n"
                "   - EXACT PELVIS-TO-GROIN / WAIST-TO-BUTTOCKS FLUSH CONTACT IN SEXUAL POSITIONS (CRITICAL — ZERO FLOATING AIR GAP!): Never leave an awkward gap or 'standing/kneeling a short distance away' during active intercourse/penetration! Explicitly specify exact physical hip/pelvis alignment in `keyframe_prompt_en`:\n"
                "     (a) Between-the-Legs / Front-Facing (Missionary, Reclining, Seated, Table-Edge): The man's hips and waist are positioned deeply BETWEEN her parted thighs with his pelvis pressed FLUSH directly against her groin/vulva (ZERO air gap between hips), her legs wrapped around his waist or open along his flanks.\n"
                "     (b) From-Behind / Rear-Entry (Doggy-Style, Bent Over Bed/Table/Sofa, Standing From Behind, Spooning): The man's waist, lower abdomen, and pelvis are pressed FLUSH and tightly sealed directly against her buttocks and rear groin (ZERO floating gap between his waist and her hips/buttocks), his hands firmly gripping her hips/waist pulling her tightly against him, both bodies aligned along the same 3D axis.\n"
                "     (c) Riding / On-Top (Cowgirl / Reverse Cowgirl): Her pelvis and hips sit FLUSH down directly onto his pelvis/groin with zero air gap, thighs straddling his waist tightly.\n"
                "9. PROFESSIONAL CINEMA RHYTHM & VISUAL SUBTEXT (NO BORING REPETITION):\n"
                "   - NEVER repeat the exact same `shot_type` in two consecutive shots! Vary scale, camera height, and perspective dramatically.\n"
                "   - DO NOT reduce every shot to literal 'who does what where' medium/wide coverage. Express emotion and tension cinematically by interleaving:\n"
                "     (a) `framing_focus: \"body_detail\"` (`Macro Body Detail`): tight macro crop on trembling fingers, intertwined hands, wrists, bare feet on the floor, collarbone, neck, or limbs — explicitly state that the face and head are cropped out of frame (still tag `[char_id]` once for skin/sleeve consistency).\n"
                "     (b) `framing_focus: \"face_ecu\"` (`Extreme Close-up (ECU)`): razor-thin shallow-DOF crop on glistening eyes, eyelashes, parted lips, or cheek tear.\n"
                "     (c) `framing_focus: \"object_atmosphere\"` (`Symbolic Insert`, `character_ids: []`): meaningful prop, light beam, shadow, rain, tea steam, or creased fabric already present in the novel excerpt.\n"
                "     (d) Unconventional full-scene angles (`Frame-within-Frame` through doorway/curtain, `Reflection Shot` in mirror/window, `Silhouette / Shadow`, `Top-Down Overhead`, `Low-Floor / Worm's-Eye`, `POV Subjective`) while strictly obeying 3D Line-of-Sight Physics above.\n\n"
                "Return ONLY valid JSON matching:\n"
                "{\n"
                '  "shots": [\n'
                "    {\n"
                '      "scene_index": 1,\n'
                '      "title": "Short shot title",\n'
                '      "thai_story_beat": "สรุปเหตุการณ์ในช่องนี้เป็นภาษาไทย 1-2 ประโยค",\n'
                '      "character_ids": ["char_id_1"],\n'
                '      "location_id": "loc_id_1",\n'
                '      "shot_type": "Wide Establishing | Medium Shot | Medium Close-up | Close-up | Extreme Close-up (ECU) | Macro Body Detail | Symbolic Insert | Over-the-Shoulder | Frame-within-Frame | Reflection Shot | Silhouette / Shadow | Top-Down Overhead | Low-Floor / Worm\'s-Eye | POV Subjective",\n'
                '      "camera_angle": "Eye-level | Low-angle | High-angle | Top-down overhead | Worm\'s-eye | Dutch angle",\n'
                '      "camera_movement": "static | slow push-in | pan left | tracking shot | subtle orbit",\n'
                '      "mood": "Tense | Romantic | Dramatic | Melancholic",\n'
                '      "framing_focus": "full_scene | face_ecu | body_detail | object_atmosphere",\n'
                '      "continuity_mode": "new_cut | continue_prev",\n'
                '      "estimated_duration_sec": 5,\n'
                '      "lighting_lock_en": "consistent scene lighting description",\n'
                '      "keyframe_prompt_en": "95-155 words crisp English still-frame prompt (or 70-130 words for face_ecu/body_detail/object_atmosphere; 115-175 words for 2-3 chars; 150-220 words for 4+ chars; ZERO Thai text) capturing ONE single frozen moment obeying strict 3D camera line-of-sight & occlusion physics: for full_scene tag each visible character ONCE with [char_id], state frame position/depth, grounded stance, clear limbs, accurate outfit/nudity; for body_detail crop tightly on fingers/hands/limbs/feet with face cropped out; for face_ecu crop tightly on eyes/lips; for object_atmosphere describe zero-person symbolic prop/light, lighting, lens & style",\n'
                '      "negative_prompt_en": "blurry, deformed anatomy, bad proportions, disproportionate body scale, mismatched character heights, fused limbs, extra limbs, extra fingers, watermark, low quality",\n'
                '      "motion_prompt_en": "English video motion choreography starting from keyframe",\n'
                '      "audio_prompt_en": "English ambient sound, foley, and subtle score",\n'
                '      "dialogue_or_narration_th": "บทพูดหรือเสียงบรรยายภาษาไทยสั้นๆ ประจำช็อต (ถ้ามี)"\n'
                "    }\n"
                "  ]\n"
                "}"
            )
            loc_memory_block = ""
            if location_stage_memory:
                mem_lines = [f"- {lid_k}: {desc_v}" for lid_k, desc_v in list(location_stage_memory.items())[:10]]
                loc_memory_block = (
                    "Established Location Stage Continuity (MUST obey 180-degree axis, window side, furniture size & seating):\n"
                    + "\n".join(mem_lines)
                    + "\n\n"
                )
            user_prompt = (
                f"Novel Title: {bible.get('title')}\n"
                f"Chapter {ch_idx}: {ch_title} (Part {seg_idx}/{len(segments)})\n"
                f"Continuity from before: {prev_continuity}\n\n"
                f"{canonical_hair_block}"
                f"{loc_memory_block}"
                f"Master Characters:\n{compact_chars}\n\n"
                f"Master Locations:\n{compact_locs}\n\n"
                f"Novel Excerpt:\n{seg_text}"
            )
            seg_max_tokens = min(12000, 1600 + seg_shot_count * 950)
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

            # Run Deterministic 3D Physics, Line-of-Sight & Cinema Rhythm Linter
            def _collect_shot_issues_map(shots_list: List[Dict[str, Any]]) -> Dict[int, List[Tuple[str, str]]]:
                by_idx: Dict[int, List[Tuple[str, str]]] = {}
                sliced = shots_list[:seg_shot_count]
                for idx_s, item in enumerate(sliced, start=1):
                    item_issues = audit_shot_physics(item, valid_char_ids=valid_char_ids)
                    if item_issues:
                        by_idx[idx_s] = list(item_issues)
                rhythm_map = audit_storyboard_rhythm(sliced, artistic_ratio=artistic_ratio, cinema_style=cinema_style)
                for idx_s, r_issues in rhythm_map.items():
                    by_idx.setdefault(idx_s, []).extend(r_issues)
                return by_idx

            issues_by_shot = _collect_shot_issues_map(raw_shots)
            total_issues = sum(len(v) for v in issues_by_shot.values())
            if issues_by_shot:
                flat_summary = [
                    f"shot#{idx_s} [{code}]: {msg}"
                    for idx_s, pairs in issues_by_shot.items()
                    for code, msg in pairs
                ]
                print(
                    f"  [Physics/Rhythm Linter] Chapter {ch_idx} part {seg_idx} caught {total_issues} issue(s) "
                    f"across {len(issues_by_shot)} shot(s) ({'; '.join(flat_summary[:3])}) "
                    "-> running Qwen 4 Surgical Self-Critic Auto-Repair..."
                )
                repair_sys_prompt = (
                    "You are a precision 3D Cinematography, Occlusion Physics, Shot Rhythm & Prompt QA Repair Editor.\n"
                    f"Active Cinematography Style: {cinema_style.get('name', 'Classic Cinema')} ({cinema_style.get('director_ref', '')})\n"
                    f"{cinema_style.get('shot_grammar_prompt', '')}\n\n"
                    "You will receive ONLY the storyboard shot(s) that failed deterministic physics/tag or shot-rhythm checks, "
                    "along with each shot's exact defect list.\n"
                    "RULES:\n"
                    "1. Fix EVERY listed defect on each broken shot while preserving its story beat, setting, mood, and character consistency.\n"
                    "2. Each visible character in `character_ids` MUST appear ONCE as `[char_id]` in `keyframe_prompt_en` "
                    "(remove off-screen characters from `character_ids`, never repeat `[char_id]`; for `object_atmosphere` inserts, set `character_ids: []`).\n"
                    "3. Obey strict 3D camera line-of-sight & occlusion physics (no rear-view eyes/expressions, no two-sided phone screens, "
                    "no impossible car seating/mirrors, no disembodied off-frame hands in `full_scene`, no lower garments on elbows/arms, "
                    "explicitly 'eyes completely closed' when sleeping in `full_scene`/`face_ecu`).\n"
                    "4. For `monotonous_consecutive_shot_type` or `artistic_variety_needed`: transform the shot into an expressive cinematic framing "
                    "grounded strictly in its existing beat — e.g. `framing_focus: \"body_detail\"` (Macro Body Detail of fingers/hands/limbs/feet with face cropped out), "
                    "`framing_focus: \"face_ecu\"` (ECU eyes/lips), `framing_focus: \"object_atmosphere\"` (Symbolic Insert, `character_ids: []`), "
                    "or `Frame-within-Frame` / `Reflection Shot` / `Top-Down Overhead` / `Low-Floor / Worm's-Eye`.\n"
                    "5. End `keyframe_prompt_en` cleanly with a complete sentence and period; ZERO Thai text in English fields.\n"
                    'Return ONLY valid JSON: {"fixes": [{"shot_index": 2, "shot": { ...complete repaired shot object... }}]}'
                )
                broken_indices = sorted(issues_by_shot.keys())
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
                                "defects": [f"[{code}]: {msg}" for code, msg in issues_by_shot[idx_s]],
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
                                if target_idx not in issues_by_shot or not (1 <= target_idx <= len(raw_shots)):
                                    continue
                                merged = dict(raw_shots[target_idx - 1])
                                merged.update({k: v for k, v in candidate.items() if v is not None})
                                before_phys_cnt = len(
                                    audit_shot_physics(raw_shots[target_idx - 1], valid_char_ids=valid_char_ids)
                                )
                                after_phys_cnt = len(audit_shot_physics(merged, valid_char_ids=valid_char_ids))
                                if after_phys_cnt <= before_phys_cnt and (
                                    before_phys_cnt > 0 or after_phys_cnt == 0
                                ):
                                    raw_shots[target_idx - 1] = merged
                                    repaired_any = True
                    except Exception as repair_exc:
                        print(
                            f"  [Physics Linter] Self-Critic Repair batch {batch_idxs} skipped "
                            f"({repair_exc}) -> keeping original shot(s) + deterministic sanitizer."
                        )

                if repaired_any:
                    rem_total = sum(len(v) for v in _collect_shot_issues_map(raw_shots).values())
                    print(f"  [Physics Linter] Surgical Self-Critic Repair reduced issues: {total_issues} -> {rem_total}")

            for rs in raw_shots[:seg_shot_count]:
                # Scrub any residual repetition loop in thai_story_beat
                if isinstance(rs.get("thai_story_beat"), str):
                    rs["thai_story_beat"] = re.sub(
                        r"(\b\w+\b)(?:\s+\1){4,}", r"\1", rs["thai_story_beat"], flags=re.IGNORECASE
                    ).strip()
                # Apply zero-cost deterministic physics & anatomy sanitizers
                if isinstance(rs.get("keyframe_prompt_en"), str):
                    rs["keyframe_prompt_en"] = sanitize_shot_prompt_deterministic(
                        rs["keyframe_prompt_en"],
                        thai_story_beat=str(rs.get("thai_story_beat") or ""),
                        dialogue_th=str(rs.get("dialogue_or_narration_th") or ""),
                    )
                # If prompt explicitly uses [char_id] tags, prune off-screen character_ids that never appear in keyframe_prompt_en
                kp_check = str(rs.get("keyframe_prompt_en") or "")
                present_tags = set(re.findall(r"\[(char_[a-z0-9_]+)\]", kp_check, re.IGNORECASE))
                if present_tags and isinstance(rs.get("character_ids"), list):
                    filtered_cids = [c for c in rs["character_ids"] if str(c) in present_tags]
                    if filtered_cids:
                        rs["character_ids"] = filtered_cids
                shot_obj = build_empty_shot(
                    shot_id=next_shot_id,
                    chapter_index=ch_idx,
                    chapter_title=ch_title,
                    raw=rs,
                    valid_char_ids=valid_char_ids,
                    valid_loc_ids=valid_loc_ids,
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
) -> Dict[str, Any]:
    safe_w = max(512, min(2048, (width // 32) * 32))
    safe_h = max(512, min(2048, (height // 32) * 32))
    valid_refs = [r for r in (ref_images or [])[:MAX_TOTAL_REFS] if r]
    has_refs = len(valid_refs) > 0
    # Keep 768px for 1-4 refs; trim to 640px for 5-7 refs to keep Qwen3-VL multi-image VRAM safe
    edit_resolution = 640 if len(valid_refs) >= 5 else (768 if has_refs else 1024)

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


def build_character_master_ref_prompt(
    char: Dict[str, Any],
    visual_style: str = "realistic",
    manga_sub_style: str = "webtoon_color",
) -> Tuple[str, str]:
    """Build a SINGLE-PERSON full-body studio character reference prompt wearing default_outfit_en.

    Using a single person wearing their primary outfit solves two problems at once for Qwen-Image-2.1:
    1. Zero multi-instance character cloning (only 1 person exists in the reference image).
    2. Consistent outfit design across panels (exact collar, buttons, fabric, colors, and cut stay locked).
    """
    ref_style_dir = get_character_ref_style_directive(visual_style, manga_sub_style)
    g_noun, brief, _ = _extract_char_role_and_traits(char)
    raw_base = char.get("visual_anchor_en") or char.get("portrait_prompt_en") or brief or char.get("name", "character")
    base_prompt = (_sanitize_character_ref_text(str(raw_base)) or str(char.get("name") or "character")).rstrip(" .")
    base_prompt = re.sub(r"\bfacing\s+(?:the\s+)?camera\b", "", base_prompt, flags=re.IGNORECASE).strip(" ,.")

    raw_outfit = str(char.get("default_outfit_en") or "").strip()
    # Strip hidden/invisible undergarment notes (e.g., "; no bra or underwear beneath...") from studio outfit ref
    raw_outfit = re.sub(r"[;,]?\s*\bno\s+(?:bra|underwear|panties)(?:\s+or\s+(?:bra|underwear|panties))?[^.;]*", "", raw_outfit, flags=re.IGNORECASE)
    clean_outfit = _sanitize_character_ref_text(_strip_outfit_anatomy_hype(raw_outfit)).strip(" ,.;")
    if not clean_outfit:
        clean_outfit = "plain casual everyday attire"

    backdrop_color = _select_contrasting_ref_backdrop(clean_outfit, visual_style, manga_sub_style)

    full_prompt = (
        f"{ref_style_dir}. Single-person full-body studio character reference photograph of ONE {g_noun} ({base_prompt}), "
        "standing naturally in a relaxed slight three-quarter standing pose head-to-toe with arms relaxed at sides, "
        "clearly showing exact facial features, hairstyle, natural body proportions, and full outfit details, calm natural expression. "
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

    engine, caps = resolve_image_engine(req_engine, visual_style, comfy_url, flux_url)
    print(f"[Phase 2A: GenRefs] Engine={engine}, Style={visual_style}")

    style_dir = bible.get("visual_style_prompt") or get_novel_style_directive(visual_style, manga_sub)
    unet_name = select_minimax_unet(caps["unets"])
    clip_name = select_qwen_clip(caps["clips"])
    has_turbo = "chatrlabs-omni-turbo-8step-fp32.safetensors" in caps["loras"] or not caps["loras"]

    flux_session = _open_local_flux_session(flux_url, flux_password) if engine == "local_flux" else None

    # Single-Person Character Master Reference Portraits (wearing default_outfit_en):
    # - {cid}.png: ONE crisp full-body studio portrait wearing default_outfit_en (locks face + build + consistent outfit, zero cloning!)
    # - {cid}__single_head.png: Automatic tight head-only crop for face_ecu, outfit changes, and undressed scenes
    if not target_loc_id:
        for char in bible.get("characters") or []:
            cid = char["id"]
            if target_char_id and cid != target_char_id:
                continue
            if not target_char_id and char.get("skip_ref"):
                print(f"  [Skip] {cid} ({char.get('name')}) marked as text-only extra (skip_ref=true)")
                continue
            refs_dir = project_dir / "bible" / "refs"
            refs_dir.mkdir(parents=True, exist_ok=True)
            master_path = refs_dir / f"{cid}.png"
            single_head_path = refs_dir / f"{cid}__single_head.png"
            char["ref_image_rel"] = f"bible/refs/{cid}.png"

            if not force and master_path.is_file() and master_path.stat().st_size > 5000:
                print(f"  [Skip] Character ref exists: {master_path.name}")
                continue

            neg_ref = (
                "multiple people, duplicate person, twin, collage, split screen, character sheet, turnaround sheet, "
                "blurry, deformed face, deformed anatomy, extra limbs, extra fingers, text, labels, watermark, borders, "
                "bokeh, sunbeams, god rays, lens flare, background objects, gradient background, vignette, dramatic shadows"
            )

            ref_prompt, ref_bg = build_character_master_ref_prompt(char, visual_style, manga_sub)
            seed_ref = int(time.time() * 1000) % 2147483647
            print(f"  [CharRef] Generating single-person outfit ref {cid} ({char.get('name')}) [backdrop: {ref_bg}]...")
            if engine == "local_flux":
                generate_image_with_local_flux(
                    flux_url=flux_url,
                    full_prompt=ref_prompt,
                    negative_prompt=neg_ref,
                    width=768,
                    height=1152,
                    out_path=master_path,
                    flux_password=flux_password,
                    session=flux_session,
                    label=f"char {cid} portrait",
                )
            elif engine == "qwen21":
                wf = build_qwen21_image_workflow(
                    prompt=ref_prompt,
                    negative_prompt=neg_ref,
                    width=896,
                    height=1344,
                    clip_name=clip_name,
                    seed=seed_ref,
                    prefix=f"Novel_RefChar_{cid}",
                    use_turbo_lora=has_turbo,
                )
                comfy_submit_and_download(comfy_url, sidecar_url, wf, master_path, timeout_sec=360)
            else:
                wf = build_minimax_image_workflow(
                    prompt=ref_prompt,
                    width=896,
                    height=1344,
                    unet_name=unet_name,
                    seed=seed_ref,
                    prefix=f"Novel_RefChar_{cid}",
                    use_nsfw_lora=False,
                )
                comfy_submit_and_download(comfy_url, sidecar_url, wf, master_path, timeout_sec=360)

            # Remove any stale legacy 3-view / 6-view sub-sheets so panel rendering uses the new outfit portrait
            for stale_suffix in ("__head.png", "__body.png", "__single_body.png", "__single_back.png"):
                stale_file = refs_dir / f"{cid}{stale_suffix}"
                if stale_file.is_file():
                    try:
                        stale_file.unlink()
                    except Exception:
                        pass

            # Auto-generate tight head-only crop for face_ecu & outfit-change/undressed scenes
            if master_path.is_file() and master_path.stat().st_size > 5000:
                crop_head_ref_from_portrait(master_path, single_head_path)
                print(f"  [CharRef:Done] Saved {master_path.name} + head crop {single_head_path.name}")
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
        data_url = image_to_resized_data_url(ref_path, max_dim=1024)
        messages = [
            {
                "role": "system",
                "content": (
                    "Inspect the character reference turnaround sheet (front/3-4/side head and front/side/back full-body views) carefully and write a tight, exact 45-65 word English "
                    "`visual_anchor_en` describing ONLY what is actually visible across all angles: exact facial structure, nose/jaw side profile, skin tone, eye shape/color, "
                    "hair length/style/color from front and back, and exact natural body proportions (height impression, shoulder width, chest/bust silhouette, waist, hips, limb build) so every future storyboard shot locks the exact same face and body proportions. "
                    "CRITICAL: Ignore the neutral grey studio activewear/t-shirt worn in the reference sheet and NEVER invent exaggerated bust/curve hype words ('voluptuous', 'huge bust', 'massive breasts').\n"
                    'Return ONLY valid JSON: {"visual_anchor_en": "..."}'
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
        updated += 1
        write_json(bible_path, bible)
        print(f"  [Updated] {cid} visual_anchor_en synced to actual multi-angle turnaround sheet.")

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
    r"(?:over-the-shoulder\s+(?:shot\s+)?from\s+behind|shot\s+from\s+behind|camera\s+(?:placed\s+)?behind|"
    r"viewed\s+from\s+behind|seen\s+from\s+behind|from\s+behind)\s*$",
    re.IGNORECASE,
)
_OCCLUDED_AFTER_RE = re.compile(
    r"\b(?:seen\s+from\s+behind|viewed\s+from\s+behind|back\s+turned(?:\s+to\s+(?:the\s+)?camera)?|"
    r"facing\s+away\s+from\s+(?:the\s+)?camera|face\s+(?:is\s+)?(?:pressed|buried|hidden)\s+(?:against|into|in)|"
    r"head\s+(?:is\s+)?(?:buried|pressed)\s+(?:against|into|in)|only\s+the\s+back\s+of\s+(?:his|her|their)\s+head|"
    r"three-quarter\s+rear\s+view|rear\s+view)\b",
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
    before = raw_prompt[max(0, m.start() - 60) : m.start()]
    if _OCCLUDED_BEFORE_RE.search(before):
        return True
    after_slice = raw_prompt[m.end() : m.end() + 280]
    next_tag = re.search(r"[\[\{]\s*char_[a-z0-9_]+\s*[\]\}]", after_slice, re.IGNORECASE)
    if next_tag:
        after_slice = after_slice[: next_tag.start()]
    return bool(_OCCLUDED_AFTER_RE.search(after_slice))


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
    # Replace ONLY the first occurrence with `<imageN>` and any duplicate occurrence with `the {g_noun}`
    # so the same ref tag is never injected twice in the scene body (which triggers character cloning).
    for cid, (idx, g_noun, _, _) in char_meta.items():
        tag = make_tag(idx)
        placeholder_re = re.compile(rf"[\[\{{]\s*{re.escape(cid)}\s*[\]\}}]", re.IGNORECASE)
        if placeholder_re.search(text):
            text = placeholder_re.sub(f"the {g_noun} from {tag}", text, count=1)
            if placeholder_re.search(text):
                text = placeholder_re.sub(f"the {g_noun}", text)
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


_UNDRESS_OR_SPECIAL_WEAR_RE = re.compile(
    r"\b(?:naked|nude|unclothed|undressed|topless|bottomless|no\s+clothes|without\s+clothes|"
    r"lingerie|bikini|swimsuit|swim\s+trunks|pajamas|pyjamas|nightgown|bathrobe|towel|"
    r"pulled\s+down|lifted\s+up|skirt\s+lifted|shirt\s+lifted|unbuttoned|unfastened|unzipped|"
    r"bare\s+(?:chest|breasts?|torso|buttocks?|hips?|thighs?|body|skin)|"
    r"(?:her|his)\s+(?:bra|panties|underwear|boxers|briefs))\b",
    re.IGNORECASE,
)


def _is_shot_using_default_outfit(
    raw_prompt: str,
    char_obj: Dict[str, Any],
    cid: str,
    shot: Optional[Dict[str, Any]] = None,
) -> bool:
    """Return True when the character should visually lock their default_outfit_en from the full-body ref.

    Returns False (switching to the tight head-only crop) when the shot involves nudity, partial undressing,
    or an explicit outfit change that does not overlap with default_outfit_en.
    """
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


def resolve_character_ref_for_shot(
    project_dir: Path,
    char_obj: Dict[str, Any],
    framing_focus: str = "full_scene",
    face_occluded: bool = False,
    use_outfit_ref: bool = True,
) -> Optional[Path]:
    """Resolve a clean SINGLE-PERSON character reference for storyboard panel rendering.

    - New single-person outfit portraits ({cid}.png, no legacy __head.png):
      * Default-outfit clothed shots -> {cid}.png (locks face, build, AND exact outfit design!)
      * face_ecu OR outfit-change/undressed shots -> {cid}__single_head.png (tight head crop, no outfit bleed!)
    - Legacy 6-view turnaround projects (where {cid}__head.png still exists):
      * Auto-crops a single-person view from __head.png / __body.png to prevent Qwen-Image-2.1 character cloning.
    """
    cid = str(char_obj.get("id") or "").strip()
    refs_dir = project_dir / "bible" / "refs"
    head_sheet = refs_dir / f"{cid}__head.png" if cid else None
    body_sheet = refs_dir / f"{cid}__body.png" if cid else None
    master_rel = char_obj.get("ref_image_rel") or f"bible/refs/{cid}.png"
    master_path = project_dir / master_rel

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

    # Standard single-person outfit portrait ({cid}.png)
    if master_path.is_file() and master_path.stat().st_size > 5000:
        if framing_focus == "face_ecu" or not use_outfit_ref:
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
        return master_path
    return None


_TIGHT_OR_ZOOM_SHOT_RE = re.compile(
    r"\b(?:close[\s-]?up|closeup|ecu|extreme\s+close|medium\s+close|mcu|macro|tight\s+(?:shot|crop|frame|framing)|"
    r"detail\s+shot|body\s+detail|symbolic\s+insert|insert\s+shot|zoom(?:ed)?[\s-]?in|choker\s+shot)\b",
    re.IGNORECASE,
)

_DYNAMIC_CAMERA_ANGLE_RE = re.compile(
    r"\b(?:worm['’]?s?[\s-]?eye|low[\s-]?angle|ground[\s-]?level|floor[\s-]?level|looking\s+up|from\s+below|underneath|upward\s+angle|"
    r"bird['’]?s?[\s-]?eye|top[\s-]?down|overhead|high[\s-]?angle|looking\s+down|from\s+above|aerial|drone|ceiling\s+angle|"
    r"over[\s-]?the[\s-]?shoulder|\bots\b|dutch\s+angle|tilted\s+(?:camera|angle|horizon)|\bpov\b|first[\s-]?person|"
    r"reverse\s+angle|side\s+profile|profile\s+shot|extreme\s+angle)\b",
    re.IGNORECASE,
)


def should_attach_location_ref(
    shot: Dict[str, Any],
    framing_focus: str = "full_scene",
) -> Tuple[bool, str]:
    """Decide whether attaching the wide eye-level Location Ref image helps or hijacks this shot's camera angle.

    Attaching a wide eye-level room photo to Qwen-Image-2.1 (cfg=1.0) locks perspective, focal length, and horizon line.
    - Keep Location Ref image ONLY for eye-level wide/medium/establishing shots.
    - Auto-skip Location Ref image (falling back to text-only environment & lighting lock) for tight/zoom shots
      (Close-up, ECU, Macro) and dynamic camera angles (Worm's-eye, Low-angle, Bird's-eye, Top-down, High-angle, OTS, POV, Dutch).
    """
    if framing_focus in ("body_detail", "face_ecu"):
        return False, f"focus={framing_focus}"

    shot_type = str(shot.get("shot_type") or "")
    camera_angle = str(shot.get("camera_angle") or "")
    raw_prompt_head = str(shot.get("keyframe_prompt_en") or "")[:180]
    framing_meta = f"{shot_type} {camera_angle} {raw_prompt_head}"

    if _TIGHT_OR_ZOOM_SHOT_RE.search(framing_meta):
        return False, "tight/zoom framing"

    if _DYNAMIC_CAMERA_ANGLE_RE.search(framing_meta):
        return False, "dynamic camera angle"

    return True, "eye-level wide/medium"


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
) -> str:
    raw_prompt = (shot.get("keyframe_prompt_en") or "").strip()
    beat_th = (shot.get("thai_story_beat") or "").strip()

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

    # Pre-render deterministic physics & anatomy safety net (catches sleeping eyes-closed, hidden footwear at tables,
    # twisted-ankle triggers, reddish-brown hair color bleed, thong->flip-flop sandals, and leaked Thai text)
    raw_prompt = sanitize_shot_prompt_deterministic(
        raw_prompt,
        thai_story_beat=beat_th,
        dialogue_th=str(shot.get("dialogue_or_narration_th") or ""),
    )

    # Preserve original prompt before tag substitution for occlusion detection
    orig_raw_prompt = raw_prompt

    # Strip accidental camera-staring / outward-facing phrases cleanly so every shot stays 100% candid
    raw_prompt = re.sub(
        r"\b(?:looking\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"staring\s+(?:directly\s+)?(?:at|into)\s+(?:the\s+)?(?:camera|viewer|lens)|"
        r"glancing\s+(?:at|toward)\s+(?:the\s+)?(?:camera|lens))\b",
        "gazing candidly within the scene, completely unaware of the camera",
        raw_prompt,
        flags=re.IGNORECASE,
    )
    raw_prompt = re.sub(
        r"\bfacing\s+(?:directly\s+)?(?:toward\s+)?(?:the\s+)?(?:camera|viewer|lens)\b",
        "oriented candidly within the scene in natural profile or three-quarter view, unaware of the camera",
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
    angle_probe = f"{camera_angle} {shot_type} {raw_prompt[:220]}"
    is_worms_eye = bool(re.search(r"\b(?:worm['’]?s?[\s-]?eye|low[\s-]?angle|ground[\s-]?level|floor[\s-]?level|looking\s+(?:sharply\s+)?up(?:ward)?|from\s+below)\b", angle_probe, re.IGNORECASE))
    is_birds_eye = bool(re.search(r"\b(?:bird['’]?s?[\s-]?eye|top[\s-]?down|overhead|high[\s-]?angle|looking\s+(?:sharply\s+)?down(?:ward)?|from\s+above)\b", angle_probe, re.IGNORECASE))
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
    elif is_worms_eye:
        framing_prefix = (
            f"Candid film still, {', '.join(framing_parts)} camera perspective — EXTREME LOW-ANGLE WORM'S-EYE VIEW: "
            "camera resting flat on the floor/ground tilted steeply 60 degrees upward toward the ceiling/sky, "
            "strong upward wide-angle perspective foreshortening with subject towering tall above the lens and ceiling/overhead lights visible far above. "
            if framing_parts
            else "Candid film still — EXTREME LOW-ANGLE WORM'S-EYE VIEW: camera resting flat on the floor/ground tilted steeply 60 degrees upward toward the ceiling/sky, strong upward perspective foreshortening. "
        )
    elif is_birds_eye:
        framing_prefix = (
            f"Candid film still, {', '.join(framing_parts)} camera perspective — STEEP HIGH-ANGLE BIRD'S-EYE VIEW: "
            "camera mounted high overhead near the ceiling tilted steeply 60 degrees downward toward the floor, "
            "strong downward perspective foreshortening with top of head and shoulders closest to lens and floor surface filling the background. "
            if framing_parts
            else "Candid film still — STEEP HIGH-ANGLE BIRD'S-EYE VIEW: camera mounted high overhead tilted steeply 60 degrees downward toward the floor, strong downward perspective foreshortening. "
        )
    else:
        framing_prefix = (
            f"Candid film still, {', '.join(framing_parts)} camera perspective. "
            if framing_parts
            else "Candid film still, cinematic camera angle. "
        )

    # When reference images are attached, de-amplify exaggerated bust/curve hype phrases in raw_prompt
    # so uncensored models (Qwen21 cfg=1.0 / MiniMax) follow the real reference body proportions instead of inflating them.
    if attached_char_refs:
        raw_prompt = _tame_exaggerated_anatomy_for_refs(raw_prompt)

    active_cids = list(shot.get("character_ids") or [])
    n_visible_chars = max(len(attached_char_refs), len(active_cids))
    is_multi_char = n_visible_chars >= 2
    is_crowded_scene = bool(
        re.search(
            r"\b(?:crowd|patrons|bystanders|audience|students|pedestrians|packed\s+room|busy\s+street|onlookers|guests|"
            r"(?:two|three|four|five|several|multiple|unnamed|other)\s+(?:[a-z-]+\s+){0,2}(?:men|women|people|employees|workers|staff|guards|colleagues|officers|waiters|friends|tourists)|"
            r"supporting\s+character|a\s+(?:[a-z-]+\s+){0,2}(?:waiter|guard|doctor|nurse|driver|stranger|colleague|employee|worker|tourist))\b",
            raw_prompt,
            re.IGNORECASE,
        )
    )

    # Explicit headcount & anti-cloning lock for full_scene shots to stop diffusion/Qwen21 from cloning duplicate people
    headcount_prefix = ""
    if framing_focus == "full_scene" and 1 <= n_visible_chars <= 3 and not is_crowded_scene:
        role_counts: Dict[str, int] = {}
        role_order: List[str] = []
        source_ids = [cid for cid, _ in attached_char_refs] or active_cids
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
        else:
            headcount_prefix = f"Scene with exactly {n_visible_chars} people ({breakdown}); each character appears strictly once. "
    elif framing_focus == "full_scene" and is_crowded_scene and attached_char_refs:
        if len(attached_char_refs) == 1:
            first_tag = "<image1>" if engine == "qwen21" else "<Picture 1>"
            headcount_prefix = (
                f"The referenced character from {first_tag} appears strictly once as a single unique individual; "
                "all other background people and extras have completely different faces, hair, and outfits. "
            )
        else:
            ref_tags_str = ", ".join(
                f"<image{i}>" if engine == "qwen21" else f"<Picture {i}>"
                for i in range(1, len(attached_char_refs) + 1)
            )
            headcount_prefix = (
                f"Each referenced character ({ref_tags_str}) appears strictly once as a single unique individual; "
                "all other background people and extras have completely different faces, hair, and outfits. "
            )

    if framing_focus == "body_detail":
        candid_tail = (
            "Artistic macro cinema still, razor-thin shallow depth of field, tactile skin and fabric micro-texture, natural unposed detail."
        )
    elif framing_focus == "face_ecu":
        candid_tail = (
            "Intimate 35mm macro cinema still, razor-thin depth of field, natural skin pores and eye catchlights, candid unposed micro-expression."
        )
    elif framing_focus == "object_atmosphere":
        candid_tail = (
            "Artistic cinema insert frame, zero extra people added, tactile surface detail, atmospheric depth of field."
        )
    elif is_multi_char:
        candid_tail = (
            "Strictly candid unposed fly-on-the-wall cinema still; subjects are completely unaware of the camera and face naturally toward each other or into the scene "
            "(never staring at the lens or twisting outward to pose), accurate relative heights and true-to-reference natural body proportions matching perspective depth, clearly separated limbs, coherent 3D perspective."
        )
    elif attached_char_refs:
        candid_tail = (
            "Strictly candid unposed fly-on-the-wall cinema still; subject is completely unaware of the camera with natural off-camera gaze "
            "(never looking at the lens), true-to-reference natural body proportions, coherent 3D perspective."
        )
    else:
        candid_tail = "Strictly candid unposed fly-on-the-wall cinema still, natural off-camera gaze unaware of the camera, coherent 3D perspective."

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
        raw_prompt, _bound_cids = _inject_inline_ref_tags(raw_prompt, attached_char_refs, char_map, engine)
        ref_parts: List[str] = []
        any_outfit_locked = False
        for idx, (cid, up_name) in enumerate(attached_char_refs, start=1):
            c_obj = char_map.get(cid, {})
            g_noun, _brief, _ = _extract_char_role_and_traits(c_obj)
            tag = f"<image{idx}>" if engine == "qwen21" else f"<Picture {idx}>"
            is_occluded = _is_character_face_occluded(orig_raw_prompt, cid)
            is_head_only_ref = "__single_head" in str(up_name or "")
            lock_outfit = (
                framing_focus == "full_scene"
                and not is_head_only_ref
                and _is_shot_using_default_outfit(orig_raw_prompt, c_obj, cid, shot=shot)
            )
            if lock_outfit:
                any_outfit_locked = True

            if framing_focus == "body_detail":
                ref_parts.append(
                    f"{tag} = {g_noun} (MACRO BODY DETAIL ONLY — match natural skin tone and exact limb/body proportions of {tag}; face and head cropped out of frame)"
                )
            elif framing_focus == "face_ecu":
                ref_parts.append(
                    f"{tag} = {g_noun} (EXTREME CLOSE-UP — match exact eye shape/color, nose profile, lips, and skin texture of {tag}; candid off-camera gaze)"
                )
            elif is_occluded:
                # Occlusion-aware ref lock: do NOT ask for face/eyes so model won't twist heads or spawn a clone
                outfit_clause = " and exact outfit" if lock_outfit else ""
                ref_parts.append(
                    f"{tag} = {g_noun} (single individual seen from behind / face occluded; match hair, back silhouette, natural body proportions{outfit_clause} of {tag})"
                )
            elif lock_outfit:
                ref_parts.append(
                    f"{tag} = {g_noun} (single unique individual; keep exact face, hair, skin tone, natural body proportions, AND exact outfit/clothing design from {tag}; posed candidly in natural 3D angle within the scene)"
                )
            else:
                ref_parts.append(
                    f"{tag} = {g_noun} (single unique individual; match exact face, hair, and skin tone of {tag}; render the exact clothing or undressing state described in the scene prompt)"
                )

        loc_tag_idx = len(attached_char_refs) + 1
        loc_tag = f"<image{loc_tag_idx}>" if engine == "qwen21" else f"<Picture {loc_tag_idx}>"

        prefix = ""
        if ref_parts:
            if framing_focus == "body_detail":
                prefix += (
                    f"Reference Mapping (tight macro body-detail crop only; face and head cropped out of frame): "
                    f"{'; '.join(ref_parts)}. "
                )
            elif framing_focus == "face_ecu":
                prefix += (
                    f"Reference Mapping (extreme close-up facial-feature crop of a single individual; candid off-camera gaze): "
                    f"{'; '.join(ref_parts)}. "
                )
            elif any_outfit_locked:
                prefix += (
                    f"Reference Mapping (single-subject character reference for exact face, hair, skin tone, natural build, and consistent outfit design; render ONE continuous candid cinema photograph): "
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
            else:
                prefix += (
                    f"Environment & Palette Reference: match the architectural style, materials, color palette, "
                    f"and ambient lighting from {loc_tag} while strictly obeying this shot's requested camera framing and perspective angle. "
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
                    loc_snippet = loc_vis.split(".")[0].strip() if loc_vis else ""
                    if loc_snippet and loc_snippet.lower()[:28] not in raw_prompt.lower():
                        prefix += f"Setting Continuity (adapt freely to this shot's camera angle): {loc_snippet}. "
        # Place framing_prefix FIRST so Qwen-Image-2.1 prioritizes exact camera angle / zoom over reference framing
        combined = f"{framing_prefix}{headcount_prefix}{prefix}{extra_chars_note}{style_snippet}{raw_prompt} {candid_tail}"
    else:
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

        # Collect up to 6 character Master Face refs + optional 1 location ref (max 7 total)
        # Characters marked skip_ref=True, missing portrait files, or beyond 6 refs gracefully render via text anchors.
        attached_char_refs: List[Tuple[str, str]] = []
        ref_names_for_graph: List[str] = []
        text_only_char_names: List[str] = []

        framing_focus = infer_framing_focus(shot)
        if engine != "local_flux":
            if framing_focus != "object_atmosphere":
                for cid in (shot.get("character_ids") or [])[:MAX_SHOT_CHARACTERS]:
                    c_obj = char_map.get(cid)
                    if not c_obj:
                        continue
                    if c_obj.get("skip_ref") or len(attached_char_refs) >= MAX_CHARACTER_REFS:
                        text_only_char_names.append(str(c_obj.get("name") or cid))
                        continue
                    raw_kp = str(shot.get("keyframe_prompt_en") or "")
                    is_occ = _is_character_face_occluded(raw_kp, cid)
                    use_outfit_ref = _is_shot_using_default_outfit(raw_kp, c_obj, cid, shot=shot)
                    ref_file = resolve_character_ref_for_shot(
                        project_dir,
                        c_obj,
                        framing_focus=framing_focus,
                        face_occluded=is_occ,
                        use_outfit_ref=use_outfit_ref,
                    )
                    if ref_file and ref_file.is_file():
                        cache_key = f"char_file:{ref_file.name}"
                        if cache_key not in uploaded_cache:
                            uploaded_cache[cache_key] = upload_image_to_comfy(comfy_url, ref_file)
                        up_name = uploaded_cache[cache_key]
                        attached_char_refs.append((cid, up_name))
                        ref_names_for_graph.append(up_name)
                    else:
                        text_only_char_names.append(str(c_obj.get("name") or cid))

            has_loc_ref = False
            loc_skip_reason = ""
            if use_loc_ref and len(ref_names_for_graph) < MAX_TOTAL_REFS:
                attach_loc, loc_reason = should_attach_location_ref(shot, framing_focus=framing_focus)
                if attach_loc:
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
                    loc_skip_reason = loc_reason
        else:
            has_loc_ref = False
            loc_skip_reason = ""

        if len((shot.get("keyframe_prompt_en") or "").strip()) < 35:
            print(f"  [Warn] Shot #{sid:03d} had empty/short keyframe_prompt_en -> synthesizing fallback scene prompt")
        else:
            pre_issues = audit_shot_physics(shot, valid_char_ids=set(char_map.keys()))
            if pre_issues:
                codes = ", ".join(code for code, _ in pre_issues[:4])
                print(f"  [Physics Warn] Shot #{sid:03d} flagged before render: {codes}")

        prompt = build_panel_prompt_with_refs(
            engine=engine,
            shot=shot,
            char_map=char_map,
            style_dir=style_dir,
            attached_char_refs=attached_char_refs,
            has_loc_ref=has_loc_ref,
            intensity=intensity,
            loc_map=loc_map,
            visual_style=visual_style,
        )
        neg = (
            shot.get("negative_prompt_en")
            or "blurry, deformed anatomy, bad proportions, disproportionate body scale, fused limbs, extra limbs, extra fingers, watermark, text"
        )
        anti_candid_and_sheet_terms = [
            t
            for t in (
                "looking at camera",
                "eye contact with viewer",
                "staring at lens",
                "posing for camera",
                "character sheet",
                "turnaround sheet",
                "split screen",
                "multi-panel",
                "collage",
            )
            if t not in neg.lower()
        ]
        if anti_candid_and_sheet_terms:
            neg = f"{neg.rstrip(', ')}, {', '.join(anti_candid_and_sheet_terms)}"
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
        seed = int(time.time() * 1000 + sid * 97) % 2147483647

        def _fmt_ref_log(idx_i: int, cid_k: str, up_name: str) -> str:
            cname = char_map.get(cid_k, {}).get("name", cid_k)
            if "__single_back" in up_name:
                kind_tag = "single-back"
            elif "__single_body" in up_name:
                kind_tag = "single-body"
            elif "__single_head" in up_name:
                kind_tag = "head-only"
            else:
                kind_tag = "outfit+face"
            return f"<image{idx_i}>={cname} [{kind_tag}]"

        ref_map_log = ", ".join(
            _fmt_ref_log(i, cid, up_name)
            for i, (cid, up_name) in enumerate(attached_char_refs, start=1)
        )
        if has_loc_ref:
            ref_map_log = (ref_map_log + ", " if ref_map_log else "") + f"<image{len(attached_char_refs) + 1}>=Location"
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
        data_url = image_to_resized_data_url(out_path, max_dim=896)
        messages = [
            {
                "role": "system",
                "content": (
                    "You are a strict Film Continuity & Visual Defect QA Inspector.\n"
                    "Inspect the rendered storyboard image carefully against the expected character list and Thai story beat.\n"
                    "Check specifically for:\n"
                    "1. DUPLICATE / WRONG HEADCOUNT: cloned person, extra/two heads, fused bodies, or missing main character.\n"
                    "2. ANATOMY DEFECTS: extra hands/arms (e.g. 3 hands), mutated limbs, broken fingers, twisted necks.\n"
                    "3. IMPOSSIBLE 3D GEOMETRY / PHYSICS: car seats facing backwards toward the driver, phone/laptop screen facing the camera while the user looks at the back of the device, impossible reflections, floating props.\n"
                    "4. STORY / CLOTHING MISMATCH: image clearly contradicts the Thai story beat (e.g. supposed to be sleeping on bed but standing awake, wrong clothing/nudity state, or wrong location).\n"
                    "5. CAMERA-STARING / NON-CANDID POSE: character stares directly into the camera lens or poses awkwardly for the camera instead of natural candid cinema acting.\n"
                    "6. INTIMATE / INTERACTION BODY ALIGNMENT & HIP GAP: in hugging, kissing, or sexual/penetration scenes, flag if both partners unnaturally twist their faces/chests outward toward the camera instead of facing each other, OR if there is a visible floating air gap between the man's waist/pelvis and the woman's groin (between-the-legs) or buttocks/rear groin (from-behind) during active penetration, OR if a multi-panel reference sheet grid bled into the frame.\n\n"
                    "Return ONLY valid JSON (no markdown fences):\n"
                    "{\n"
                    '  "qa_status": "pass | warn | fail",\n'
                    '  "qa_score": 1,\n'
                    '  "observed_people_count": 2,\n'
                    '  "qa_issues_th": ["ระบุปัญหาสั้นๆ เป็นภาษาไทย (ว่าง [] ถ้าผ่าน)"],\n'
                    '  "qa_fix_suggestion": "คำสั่งแก้สั้นๆ ภาษาไทยสำหรับส่งเข้า Re-Prompt (ว่างถ้า pass)"\n'
                    "}\n"
                    "Scoring: 8-10 = pass (clean candid usable image), 5-7 = warn (minor flaws or slight camera-glancing), 1-4 = fail (cloned head/person, extra limb, impossible car/phone physics, blatant camera staring, twisted outward intimate pose / floating hip gap, reference grid bleed, or major story mismatch)."
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": data_url}},
                    {
                        "type": "text",
                        "text": (
                            f"Shot #{sid:03d}: {shot.get('title', '')}\n"
                            f"Expected visible characters ({len(expected_chars)}): {', '.join(expected_chars) or 'unspecified'}\n"
                            f"Thai story beat: {shot.get('thai_story_beat', '')}\n"
                            f"Shot type / angle: {shot.get('shot_type', '')} / {shot.get('camera_angle', '')}"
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
            temperature=0.2,
            max_tokens=700,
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
        assert "single individual seen from behind / face occluded; match hair, back silhouette, natural body proportions" in p_occ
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
        assert qw_wf7["5"]["inputs"]["resolution"] == 640, "Qwen21 should auto-scale edit_resolution to 640 for 5+ refs"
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

        # Test Cinematography Styles, Framing Focus, Rhythm Auditor & Macro/ECU/Object Ref-Lock
        c_styles = load_cinema_styles()
        assert len(c_styles) >= 7
        for req_id in ("wong_kar_wai", "a24_arthouse", "fincher_noir", "korean_prestige", "tactile_sensual", "anime_cinema", "classic_balanced"):
            assert any(s["id"] == req_id for s in c_styles), f"Missing cinema style {req_id}"
        c_obj, c_ratio = resolve_cinema_style({"cinema_style_id": "wong_kar_wai", "artistic_shot_ratio": 0.9}, argparse.Namespace())
        assert c_obj["id"] == "wong_kar_wai" and c_ratio == 0.70, f"Expected clamped 0.70, got {c_ratio}"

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
        assert any(c == "artistic_variety_needed" for pairs in r_map.values() for c, _ in pairs)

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

    parser.add_argument("--chunk-chars", type=int, default=2400)
    parser.add_argument("--overlap-chars", type=int, default=180)
    parser.add_argument("--chapter", type=int, help="Target chapter index")
    parser.add_argument("--shots-per-chapter", type=int, default=6)
    parser.add_argument("--shot-id", type=int, help="Render specific shot ID only")
    parser.add_argument("--char-id", help="Target specific character ID")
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
