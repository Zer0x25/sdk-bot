"""Private, atomic persistence for per-model native-audio capability.

A model's ability to accept audio natively cannot be inferred from the model
catalog: Gemini's ``supportedGenerationMethods`` only advertises
``generateContent`` and OpenRouter is queried with ``output_modalities=text``.
The only trustworthy signal is a real probe that sends a short reference clip
to the model and checks that it accepts audio and returns text.

This store keeps that probe outcome keyed by ``providerId`` + ``modelId``. It is
not a secret but is treated like runtime state: mode 0600, atomic replace, never
served raw. An absent entry means "unproven" and callers must assume text-only.
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
from contextlib import suppress
from datetime import UTC, datetime
from pathlib import Path

from runtime_paths import BRAIN_STATE_DIR

SCHEMA_VERSION = 1
MAX_ENTRIES = 2000
STATUSES = ("unproven", "verified", "unsupported", "error")


class AudioCapabilityError(Exception):
    """Safe, close-failed error for invalid audio-capability state."""


def capabilities_path() -> Path:
    configured = os.getenv("BRAIN_AUDIO_CAPABILITIES_PATH")
    return Path(configured).expanduser() if configured else BRAIN_STATE_DIR / "ai_audio_capabilities.json"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _entry(provider_id: str, model_id: str, status: str, code: str | None) -> dict:
    return {
        "providerId": provider_id,
        "modelId": model_id,
        "status": status,
        "checkedAt": _now(),
        "code": code,
    }


class AudioCapabilityStore:
    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else capabilities_path()
        self._lock = threading.Lock()
        self._cache: dict | None = None

    def _read_unlocked(self) -> dict:
        if self._cache is not None:
            return self._cache
        if not self.path.exists():
            empty = {"schemaVersion": SCHEMA_VERSION, "entries": []}
            self._cache = empty
            return empty
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or data.get("schemaVersion") != SCHEMA_VERSION:
                raise ValueError("schema")
            if not isinstance(data.get("entries"), list):
                raise ValueError("entries")
            for item in data["entries"]:
                if (not isinstance(item, dict)
                        or not isinstance(item.get("providerId"), str)
                        or not isinstance(item.get("modelId"), str)
                        or item.get("status") not in STATUSES):
                    raise ValueError("entry")
        except (OSError, ValueError, TypeError) as error:
            raise AudioCapabilityError("AUDIO_CAPABILITIES_CORRUPT") from error
        self._cache = data
        return data

    def _write_unlocked(self, data: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=".ai_audio_capabilities-", dir=str(self.path.parent))
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False, sort_keys=True, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.path)
            self._cache = data
        except BaseException:
            with suppress(OSError):
                os.unlink(temporary)
            raise

    def all(self) -> list[dict]:
        with self._lock:
            return [dict(item) for item in self._read_unlocked()["entries"]]

    def get(self, provider_id: str, model_id: str) -> dict | None:
        with self._lock:
            for item in self._read_unlocked()["entries"]:
                if item["providerId"] == provider_id and item["modelId"] == model_id:
                    return dict(item)
        return None

    def record(self, provider_id: str, model_id: str, status: str, code: str | None = None) -> dict:
        if status not in STATUSES:
            raise AudioCapabilityError("INVALID_AUDIO_STATUS")
        with self._lock:
            data = self._read_unlocked()
            entry = _entry(provider_id, model_id, status, code)
            entries = [item for item in data["entries"]
                       if not (item["providerId"] == provider_id and item["modelId"] == model_id)]
            entries.append(entry)
            if len(entries) > MAX_ENTRIES:
                entries = entries[-MAX_ENTRIES:]
            updated = {"schemaVersion": SCHEMA_VERSION, "entries": entries}
            self._write_unlocked(updated)
            return dict(entry)