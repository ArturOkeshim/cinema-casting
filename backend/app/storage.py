"""Where rehearsal audio files live on disk."""

from pathlib import Path
import re

from app.config import settings

# Only these clip key shapes are allowed (same as the browser / ZIP export).
SAFE_CLIP_KEY = re.compile(r"^(partner|actor)_\d+$")
SAFE_FILE_NAME = re.compile(r"^(partner|actor)_\d+\.[A-Za-z0-9]+$")


def data_root() -> Path:
    # Absolute path from .env, or <project>/data next to the frontend files.
    configured = (settings.rehearsal_data_dir or "").strip()
    if configured:
        root = Path(configured)
    else:
        # backend/app/storage.py -> parents[2] = project root
        root = Path(__file__).resolve().parents[2] / "data"
    root.mkdir(parents=True, exist_ok=True)
    return root


def rehearsal_dir(user_id: int, rehearsal_id: int) -> Path:
    path = data_root() / "rehearsals" / str(user_id) / str(rehearsal_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def relpath_for(user_id: int, rehearsal_id: int) -> str:
    return f"rehearsals/{user_id}/{rehearsal_id}"


def ext_from_mime(mime: str) -> str:
    low = (mime or "").lower()
    if "webm" in low:
        return ".webm"
    if "mp4" in low or "m4a" in low:
        return ".m4a"
    if "mpeg" in low or "mp3" in low:
        return ".mp3"
    if "ogg" in low:
        return ".ogg"
    if "wav" in low:
        return ".wav"
    return ".bin"


def safe_clip_key(raw: str) -> str | None:
    key = (raw or "").strip()
    if SAFE_CLIP_KEY.fullmatch(key):
        return key
    return None


def safe_file_name(raw: str) -> str | None:
    name = (raw or "").strip().replace("\\", "/").split("/")[-1]
    if SAFE_FILE_NAME.fullmatch(name):
        return name
    return None
