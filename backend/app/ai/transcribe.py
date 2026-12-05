"""Voice note -> text with faster-whisper, running on the VPS CPU (private, free).
The model loads once per worker process."""

import tempfile
from functools import lru_cache

from app.config import get_settings


@lru_cache
def _model():
    from faster_whisper import WhisperModel  # heavy import: worker only

    return WhisperModel(get_settings().whisper_model, device="cpu", compute_type="int8")


def transcribe(audio: bytes, suffix: str = ".webm") -> str:
    if get_settings().ai_provider == "fake":
        return "[transcript unavailable in fake mode]"
    with tempfile.NamedTemporaryFile(suffix=suffix) as f:
        f.write(audio)
        f.flush()
        segments, _info = _model().transcribe(f.name, vad_filter=True)
        return " ".join(s.text.strip() for s in segments).strip()
