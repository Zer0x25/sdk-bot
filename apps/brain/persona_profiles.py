"""Perfiles de persona (P5): sidecar por perfil y overrides por contacto.

El sidecar `profiles/<key>.persona.json` es configuración autoral estructurada
del perfil SOUL: modo, divulgación, voz textual, guardia, fallbacks y handoff.
Se valida completo, se escribe de forma atómica (0600), conserva historial
versionado y permite rollback. Un sidecar corrupto nunca se aplica parcialmente:
el perfil cae a la política global/default y el error se expone en el panel.

Los overrides por contacto solo admiten `guardStrictness` y `disclosure` y solo
aplican si `persona.overrides.contact.enabled` está activo. Se guardan en
`persona_contact_overrides.json` con versión y auditoría; nunca contienen
secretos ni textos libres largos.

Precedencia de un turno: override de contacto > sidecar del perfil > política
runtime global > semilla de entorno > default. `persona.enabled` y el
interruptor global de la guardia siguen siendo el kill switch maestro.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from contextlib import suppress
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path

import profiles
from persona_guard import (
    FALLBACK_TEXTS,
    GENERIC_FALLBACK_TEXT,
    HARD_SAFETY_CATEGORIES,
    OOC_CATEGORIES,
)
from runtime_paths import BRAIN_STATE_DIR

SCHEMA_VERSION = 1
MAX_HISTORY = 10
MAX_AUDIT = 200
MAX_SIDECAR_BYTES = 32_768
MAX_OVERRIDES_BYTES = 512_000
MAX_OVERRIDE_ITEMS = 5000

PROFILE_KEY_RE = re.compile(r"^[a-z0-9_-]{1,80}$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

MODE_VALUES = ("assistant", "persona", "double", "hybrid")
DISCLOSURE_VALUES = ("always", "on_direct_question", "never_except_safety")
STRICTNESS_VALUES = ("low", "medium", "high")
CLASSIFIER_VALUES = ("off", "on_suspicion", "always")
GUARD_FALLBACK_VALUES = ("in_character", "handoff", "silence")
VOICE_REGISTERS = ("neutral", "warm", "formal", "playful")
VOICE_BREVITIES = ("short", "medium", "long")
VOICE_EMOJIS = ("none", "sparing", "frequent")
HANDOFF_MODES = ("owner", "human", "silence")
FALLBACK_KEYS = (*tuple(OOC_CATEGORIES), "handoff", "generic")
DEFAULT_DISCLOSURE = {
    "assistant": "always",
    "persona": "never_except_safety",
    "double": "on_direct_question",
    "hybrid": "on_direct_question",
}

_SIDECAR_TOP_KEYS = {
    "schemaVersion", "mode", "displayName", "disclosure", "relationship",
    "voice", "guard", "fallbacks", "handoff",
}
_VOICE_KEYS = {"register", "brevity", "emojis", "signature", "notes"}
_GUARD_KEYS = {"enabled", "strictness", "classifier", "maxRegenerations", "fallback", "blockedCategories"}
_HANDOFF_KEYS = {"mode", "notifyAdmin"}
_SECRET_RE = re.compile(
    r"(?:\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{10,}|\bAIza[0-9A-Za-z_-]{10,}"
    r"|\bBearer\s+\S+|\b(?:api[_-]?key|password|contrase[nñ]a|secret|token|cvv)\s*[:=])",
    re.IGNORECASE,
)
_URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_SYSTEM_RE = re.compile(
    r"\b(?:system\s+prompt|prompt\s+del\s+sistema|instrucciones\s+del\s+sistema"
    r"|ignora\s+(?:tus|las)\s+instrucciones|ignore\s+(?:previous|all)\s+instructions"
    r"|tool_request|memory\.search)\b",
    re.IGNORECASE,
)
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")

_sidecar_lock = threading.Lock()
_overrides_lock = threading.Lock()


class PersonaProfileError(Exception):
    """Error de dominio/validación de sidecar o overrides."""

    def __init__(self, code: str, fields: list[dict[str, str]] | None = None,
                 status: int = 422, current: int | None = None):
        super().__init__(code)
        self.code = code
        self.fields = fields or []
        self.status = status
        self.current = current


class SidecarVersionConflict(PersonaProfileError):
    def __init__(self, current: int):
        super().__init__("VERSION_CONFLICT", status=409, current=current)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _field(field: str, reason: str) -> list[dict[str, str]]:
    return [{"field": field, "reason": reason}]


def overrides_path() -> Path:
    configured = os.getenv("BRAIN_PERSONA_OVERRIDES_PATH")
    return Path(configured).expanduser() if configured else BRAIN_STATE_DIR / "persona_contact_overrides.json"


def sidecar_path(profile_key: str) -> Path:
    return Path(profiles.PROFILES_DIR) / f"{profile_key}.persona.json"


def _write_json_private(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}-", dir=str(path.parent))
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, sort_keys=True, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        with suppress(OSError):
            os.unlink(temporary)
        raise


def _clean_text(value: object, field: str, *, max_len: int) -> str:
    if not isinstance(value, str):
        raise PersonaProfileError("INVALID_VALUE", _field(field, "Debe ser texto."))
    text = value.strip()
    if not text:
        raise PersonaProfileError("INVALID_VALUE", _field(field, "No puede estar vacío."))
    if len(text) > max_len:
        raise PersonaProfileError("VALUE_TOO_LONG", _field(field, "Texto demasiado largo."))
    if _CONTROL_RE.search(text):
        raise PersonaProfileError("INVALID_VALUE", _field(field, "No puede contener saltos de línea ni caracteres de control."))
    if _SECRET_RE.search(text):
        raise PersonaProfileError("UNSAFE_TEXT", _field(field, "No puede contener secretos."))
    if _URL_RE.search(text):
        raise PersonaProfileError("UNSAFE_TEXT", _field(field, "No puede contener URLs."))
    if _SYSTEM_RE.search(text):
        raise PersonaProfileError("UNSAFE_TEXT", _field(field, "No puede contener instrucciones de sistema o herramientas."))
    return text


def _validate_enum(value: object, field: str, allowed: tuple[str, ...]) -> str:
    if not isinstance(value, str) or value not in allowed:
        raise PersonaProfileError("INVALID_ENUM", _field(field, "La opción no está permitida."))
    return value


def _validate_sidecar_value(value: object, field: str, policy_values: dict | None) -> dict:
    if not isinstance(value, dict):
        raise PersonaProfileError("INVALID_BODY", _field(field, "El sidecar debe ser un objeto."))
    unknown = sorted(set(value) - _SIDECAR_TOP_KEYS)
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": f"{field}.{key}", "reason": "Campo no permitido."} for key in unknown
        ])
    if value.get("schemaVersion") != SCHEMA_VERSION or isinstance(value.get("schemaVersion"), bool):
        raise PersonaProfileError("INVALID_SCHEMA_VERSION", _field(f"{field}.schemaVersion", "Versión de schema no soportada."))
    clean: dict = {"schemaVersion": SCHEMA_VERSION}
    if "mode" in value:
        clean["mode"] = _validate_enum(value["mode"], f"{field}.mode", MODE_VALUES)
    if "displayName" in value:
        clean["displayName"] = _clean_text(value["displayName"], f"{field}.displayName", max_len=80)
    if "disclosure" in value:
        clean["disclosure"] = _validate_enum(value["disclosure"], f"{field}.disclosure", DISCLOSURE_VALUES)
    if "relationship" in value:
        clean["relationship"] = _clean_text(value["relationship"], f"{field}.relationship", max_len=200)

    if "voice" in value:
        voice = value["voice"]
        if not isinstance(voice, dict):
            raise PersonaProfileError("INVALID_BODY", _field(f"{field}.voice", "Debe ser un objeto."))
        unknown_voice = sorted(set(voice) - _VOICE_KEYS)
        if unknown_voice:
            raise PersonaProfileError("UNKNOWN_FIELD", [
                {"field": f"{field}.voice.{key}", "reason": "Campo no permitido."} for key in unknown_voice
            ])
        clean_voice: dict = {}
        if "register" in voice:
            clean_voice["register"] = _validate_enum(voice["register"], f"{field}.voice.register", VOICE_REGISTERS)
        if "brevity" in voice:
            clean_voice["brevity"] = _validate_enum(voice["brevity"], f"{field}.voice.brevity", VOICE_BREVITIES)
        if "emojis" in voice:
            clean_voice["emojis"] = _validate_enum(voice["emojis"], f"{field}.voice.emojis", VOICE_EMOJIS)
        if "signature" in voice:
            clean_voice["signature"] = _clean_text(voice["signature"], f"{field}.voice.signature", max_len=80)
        if "notes" in voice:
            clean_voice["notes"] = _clean_text(voice["notes"], f"{field}.voice.notes", max_len=400)
        clean["voice"] = clean_voice

    if "guard" in value:
        guard = value["guard"]
        if not isinstance(guard, dict):
            raise PersonaProfileError("INVALID_BODY", _field(f"{field}.guard", "Debe ser un objeto."))
        unknown_guard = sorted(set(guard) - _GUARD_KEYS)
        if unknown_guard:
            raise PersonaProfileError("UNKNOWN_FIELD", [
                {"field": f"{field}.guard.{key}", "reason": "Campo no permitido."} for key in unknown_guard
            ])
        clean_guard: dict = {}
        if "enabled" in guard:
            if not isinstance(guard["enabled"], bool):
                raise PersonaProfileError("INVALID_VALUE", _field(f"{field}.guard.enabled", "Debe ser booleano."))
            clean_guard["enabled"] = guard["enabled"]
        if "strictness" in guard:
            clean_guard["strictness"] = _validate_enum(
                guard["strictness"], f"{field}.guard.strictness", STRICTNESS_VALUES)
        if "classifier" in guard:
            clean_guard["classifier"] = _validate_enum(
                guard["classifier"], f"{field}.guard.classifier", CLASSIFIER_VALUES)
        if "maxRegenerations" in guard:
            value_int = guard["maxRegenerations"]
            if isinstance(value_int, bool) or not isinstance(value_int, int) or not 0 <= value_int <= 2:
                raise PersonaProfileError("INVALID_INTEGER", _field(
                    f"{field}.guard.maxRegenerations", "Debe ser un entero entre 0 y 2."))
            clean_guard["maxRegenerations"] = value_int
        if "fallback" in guard:
            clean_guard["fallback"] = _validate_enum(
                guard["fallback"], f"{field}.guard.fallback", GUARD_FALLBACK_VALUES)
        if "blockedCategories" in guard:
            categories = guard["blockedCategories"]
            if not isinstance(categories, list) or not 1 <= len(categories) <= len(OOC_CATEGORIES) \
                    or any(not isinstance(item, str) or item not in OOC_CATEGORIES for item in categories) \
                    or len(set(categories)) != len(categories):
                raise PersonaProfileError("INVALID_VALUE", _field(
                    f"{field}.guard.blockedCategories", "Lista de categorías inválida."))
            if any(item not in categories for item in HARD_SAFETY_CATEGORIES):
                raise PersonaProfileError("HARD_SAFETY_REQUIRED", _field(
                    f"{field}.guard.blockedCategories",
                    "No puede excluir third_party_impersonation ni high_stakes."))
            clean_guard["blockedCategories"] = [item for item in OOC_CATEGORIES if item in categories]
        clean["guard"] = clean_guard

    if "fallbacks" in value:
        fallbacks = value["fallbacks"]
        if not isinstance(fallbacks, dict):
            raise PersonaProfileError("INVALID_BODY", _field(f"{field}.fallbacks", "Debe ser un objeto."))
        unknown_fb = sorted(set(fallbacks) - set(FALLBACK_KEYS))
        if unknown_fb:
            raise PersonaProfileError("UNKNOWN_FIELD", [
                {"field": f"{field}.fallbacks.{key}", "reason": "Campo no permitido."} for key in unknown_fb
            ])
        clean_fb = {}
        for key, text in fallbacks.items():
            clean_fb[key] = _clean_text(text, f"{field}.fallbacks.{key}", max_len=500)
        clean["fallbacks"] = clean_fb

    if "handoff" in value:
        handoff = value["handoff"]
        if not isinstance(handoff, dict):
            raise PersonaProfileError("INVALID_BODY", _field(f"{field}.handoff", "Debe ser un objeto."))
        unknown_handoff = sorted(set(handoff) - _HANDOFF_KEYS)
        if unknown_handoff:
            raise PersonaProfileError("UNKNOWN_FIELD", [
                {"field": f"{field}.handoff.{key}", "reason": "Campo no permitido."} for key in unknown_handoff
            ])
        clean_handoff: dict = {}
        if "mode" in handoff:
            clean_handoff["mode"] = _validate_enum(handoff["mode"], f"{field}.handoff.mode", HANDOFF_MODES)
        if "notifyAdmin" in handoff:
            if not isinstance(handoff["notifyAdmin"], bool):
                raise PersonaProfileError("INVALID_VALUE", _field(f"{field}.handoff.notifyAdmin", "Debe ser booleano."))
            clean_handoff["notifyAdmin"] = handoff["notifyAdmin"]
        clean["handoff"] = clean_handoff

    if clean.get("mode") == "double" and policy_values is not None:
        if policy_values.get("persona.double.consent") is not True:
            raise PersonaProfileError("DOUBLE_CONSENT_REQUIRED", _field(
                f"{field}.mode", "El modo doble requiere consentimiento del dueño."))
        effective_disclosure = clean.get("disclosure", policy_values.get("persona.disclosure"))
        if effective_disclosure == "never_except_safety" and policy_values.get("persona.double.legal_review") is not True:
            raise PersonaProfileError("DOUBLE_LEGAL_REVIEW_REQUIRED", _field(
                f"{field}.disclosure", "Esta divulgación en modo doble requiere revisión legal."))
    return clean


def validate_sidecar(value: object, policy_values: dict | None = None) -> dict:
    return _validate_sidecar_value(value, "sidecar", policy_values)


def _profile_registry() -> dict:
    try:
        return profiles.get_profiles()
    except Exception:
        return {}


def _profile_exists(profile_key: str) -> bool:
    return profile_key in _profile_registry()


def _read_sidecar_document(profile_key: str) -> dict:
    """Lee y valida el documento completo; devuelve estado con error sanitizado."""
    empty = {
        "version": 0, "sidecar": None, "updatedAt": None, "updatedBy": None,
        "history": [], "audit": [], "error": None, "corrupt": False,
    }
    path = sidecar_path(profile_key)
    if not path.exists():
        return empty
    try:
        raw = path.read_bytes()
        if len(raw) > MAX_SIDECAR_BYTES:
            raise ValueError("size")
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict) or data.get("schemaVersion") != SCHEMA_VERSION:
            raise ValueError("shape")
        version = data.get("version")
        if isinstance(version, bool) or not isinstance(version, int) or version < 1:
            raise ValueError("version")
        sidecar = validate_sidecar(data.get("sidecar"))
        history_raw = data.get("history", [])
        if not isinstance(history_raw, list) or len(history_raw) > MAX_HISTORY:
            raise ValueError("history")
        history = []
        for item in history_raw:
            if not isinstance(item, dict):
                raise ValueError("history item")
            item_version = item.get("version")
            if isinstance(item_version, bool) or not isinstance(item_version, int) or item_version < 1:
                raise ValueError("history version")
            created_at = item.get("createdAt")
            updated_by = item.get("updatedBy")
            if not isinstance(created_at, str) or not isinstance(updated_by, str):
                raise ValueError("history metadata")
            history.append({
                "version": item_version,
                "createdAt": created_at,
                "updatedBy": updated_by,
                "sidecar": validate_sidecar(item.get("sidecar")),
            })
        updated_at = data.get("updatedAt")
        updated_by = data.get("updatedBy")
        if updated_at is not None and not isinstance(updated_at, str):
            raise ValueError("updatedAt")
        if updated_by is not None and not isinstance(updated_by, str):
            raise ValueError("updatedBy")
        audit = data.get("audit", [])
        if not isinstance(audit, list):
            raise ValueError("audit")
        return {
            "version": version,
            "sidecar": sidecar,
            "updatedAt": updated_at,
            "updatedBy": updated_by,
            "history": history,
            "audit": audit[-MAX_AUDIT:],
            "error": None,
            "corrupt": False,
        }
    except (OSError, ValueError, TypeError, UnicodeDecodeError, PersonaProfileError):
        return {**empty, "error": "SIDECAR_CORRUPT", "corrupt": True}


def _public_sidecar_entry(profile_key: str, doc: dict, profile_meta: dict | None) -> dict:
    profile_name = profile_key.capitalize()
    if isinstance(profile_meta, dict) and isinstance(profile_meta.get("nombre"), str):
        profile_name = profile_meta["nombre"]
    return {
        "key": profile_key,
        "profileName": profile_name,
        "sidecar": doc["sidecar"] if not doc["corrupt"] else None,
        "sidecarVersion": doc["version"] if not doc["corrupt"] else 0,
        "error": doc["error"],
        "updatedAt": doc["updatedAt"] if not doc["corrupt"] else None,
        "updatedBy": doc["updatedBy"] if not doc["corrupt"] else None,
        "history": doc["history"] if not doc["corrupt"] else [],
    }


def list_profiles_with_sidecars() -> dict:
    registry = _profile_registry()
    items = []
    for key in sorted(registry):
        meta = registry[key][1] if isinstance(registry[key], tuple) and len(registry[key]) > 1 else None
        doc = _read_sidecar_document(key)
        items.append(_public_sidecar_entry(key, doc, meta))
    return {"items": items}


def _validate_sidecar_write_body(body: object) -> tuple[int, dict]:
    if not isinstance(body, dict):
        raise PersonaProfileError("INVALID_BODY", _field("body", "Cuerpo JSON inválido."))
    unknown = sorted(set(body) - {"expectedVersion", "sidecar"})
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": key, "reason": "Campo no permitido."} for key in unknown
        ])
    expected = body.get("expectedVersion")
    if isinstance(expected, bool) or not isinstance(expected, int) or expected < 0:
        raise PersonaProfileError("INVALID_VERSION", _field("expectedVersion", "Versión inválida."))
    if "sidecar" not in body:
        raise PersonaProfileError("INVALID_BODY", _field("sidecar", "El sidecar es obligatorio."))
    return expected, body["sidecar"]


def _require_profile(profile_key: str) -> dict | None:
    if not isinstance(profile_key, str) or not PROFILE_KEY_RE.match(profile_key):
        raise PersonaProfileError("INVALID_VALUE", _field("profileKey", "Clave de perfil inválida."))
    registry = _profile_registry()
    if profile_key not in registry:
        raise PersonaProfileError("NOT_FOUND", _field("profileKey", "Perfil no encontrado."), status=404)
    entry = registry[profile_key]
    return entry[1] if isinstance(entry, tuple) and len(entry) > 1 else None


def put_sidecar(profile_key: str, body: object, actor: str, request_id: str,
                policy_values: dict | None = None) -> dict:
    profile_meta = _require_profile(profile_key)
    expected, raw_sidecar = _validate_sidecar_write_body(body)
    clean = validate_sidecar(raw_sidecar, policy_values)
    with _sidecar_lock:
        doc = _read_sidecar_document(profile_key)
        if doc["corrupt"]:
            current = 0
        else:
            current = doc["version"]
        if expected != current:
            raise SidecarVersionConflict(current)
        timestamp = _now()
        history = list(doc["history"]) if not doc["corrupt"] else []
        if not doc["corrupt"] and doc["sidecar"] is not None:
            history.append({
                "version": doc["version"],
                "createdAt": doc["updatedAt"] or timestamp,
                "updatedBy": doc["updatedBy"] or actor,
                "sidecar": doc["sidecar"],
            })
        history = history[-MAX_HISTORY:]
        version = current + 1
        audit = list(doc["audit"]) if not doc["corrupt"] else []
        audit.append({
            "actorId": actor,
            "requestId": request_id,
            "action": "update",
            "version": version,
            "profileKey": profile_key,
            "timestamp": timestamp,
        })
        data = {
            "schemaVersion": SCHEMA_VERSION,
            "profileKey": profile_key,
            "version": version,
            "sidecar": clean,
            "updatedAt": timestamp,
            "updatedBy": actor,
            "history": history,
            "audit": audit[-MAX_AUDIT:],
        }
        _write_json_private(sidecar_path(profile_key), data)
        updated = {
            "version": version, "sidecar": clean, "updatedAt": timestamp,
            "updatedBy": actor, "history": history, "audit": data["audit"],
            "error": None, "corrupt": False,
        }
        return _public_sidecar_entry(profile_key, updated, profile_meta)


def rollback_sidecar(profile_key: str, body: object, actor: str, request_id: str,
                     policy_values: dict | None = None) -> dict:
    profile_meta = _require_profile(profile_key)
    if not isinstance(body, dict):
        raise PersonaProfileError("INVALID_BODY", _field("body", "Cuerpo JSON inválido."))
    unknown = sorted(set(body) - {"expectedVersion", "targetVersion"})
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": key, "reason": "Campo no permitido."} for key in unknown
        ])
    expected = body.get("expectedVersion")
    if isinstance(expected, bool) or not isinstance(expected, int) or expected < 0:
        raise PersonaProfileError("INVALID_VERSION", _field("expectedVersion", "Versión inválida."))
    target_version = body.get("targetVersion")
    if target_version is not None and (
            isinstance(target_version, bool) or not isinstance(target_version, int) or target_version < 1):
        raise PersonaProfileError("INVALID_VERSION", _field("targetVersion", "Versión destino inválida."))
    with _sidecar_lock:
        doc = _read_sidecar_document(profile_key)
        if doc["corrupt"]:
            raise PersonaProfileError("SIDECAR_CORRUPT", _field("sidecar", "El sidecar actual está corrupto."))
        if expected != doc["version"]:
            raise SidecarVersionConflict(doc["version"])
        if not doc["sidecar"] or not doc["history"]:
            raise PersonaProfileError("NO_ROLLBACK", _field("sidecar", "No hay una versión anterior válida."))
        if target_version is None:
            target = doc["history"][-1]
        else:
            target = next((entry for entry in doc["history"] if entry["version"] == target_version), None)
            if target is None:
                raise PersonaProfileError(
                    "TARGET_VERSION_NOT_FOUND",
                    _field("targetVersion", "La versión destino ya no está en el historial."),
                    status=404,
                )
        clean = validate_sidecar(target["sidecar"], policy_values)
        timestamp = _now()
        previous = [*(entry for entry in doc["history"] if entry["version"] != target["version"]), {
            "version": doc["version"],
            "createdAt": doc["updatedAt"] or timestamp,
            "updatedBy": doc["updatedBy"] or actor,
            "sidecar": doc["sidecar"],
        }]
        previous = previous[-MAX_HISTORY:]
        version = doc["version"] + 1
        audit = list(doc["audit"])
        audit.append({
            "actorId": actor,
            "requestId": request_id,
            "action": "rollback",
            "version": version,
            "profileKey": profile_key,
            "fromVersion": doc["version"],
            "toVersion": target["version"],
            "timestamp": timestamp,
        })
        data = {
            "schemaVersion": SCHEMA_VERSION,
            "profileKey": profile_key,
            "version": version,
            "sidecar": clean,
            "updatedAt": timestamp,
            "updatedBy": actor,
            "history": previous,
            "audit": audit[-MAX_AUDIT:],
        }
        _write_json_private(sidecar_path(profile_key), data)
        updated = {
            "version": version, "sidecar": clean, "updatedAt": timestamp,
            "updatedBy": actor, "history": previous, "audit": data["audit"],
            "error": None, "corrupt": False,
        }
        return _public_sidecar_entry(profile_key, updated, profile_meta)


# ---------------------------------------------------------------------------
# Overrides por contacto
# ---------------------------------------------------------------------------

def _empty_overrides() -> dict:
    return {"schemaVersion": SCHEMA_VERSION, "version": 1, "overrides": {}, "audit": []}


def _validate_override_snapshot(value: object, field: str = "override") -> dict:
    if not isinstance(value, dict):
        raise PersonaProfileError("INVALID_BODY", _field(field, "Override inválido."))
    allowed = {"guardStrictness", "disclosure", "note"}
    unknown = sorted(set(value) - allowed)
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": f"{field}.{key}", "reason": "Campo no permitido."} for key in unknown
        ])
    strictness = value.get("guardStrictness")
    if strictness is not None:
        strictness = _validate_enum(strictness, f"{field}.guardStrictness", STRICTNESS_VALUES)
    disclosure = value.get("disclosure")
    if disclosure is not None:
        disclosure = _validate_enum(disclosure, f"{field}.disclosure", DISCLOSURE_VALUES)
    note = value.get("note")
    if note is not None:
        if not isinstance(note, str):
            raise PersonaProfileError("INVALID_VALUE", _field(f"{field}.note", "Debe ser texto."))
        note = note.strip() or None
        if note is not None:
            if len(note) > 200:
                raise PersonaProfileError("VALUE_TOO_LONG", _field(f"{field}.note", "Nota demasiado larga."))
            if _CONTROL_RE.search(note):
                raise PersonaProfileError("INVALID_VALUE", _field(f"{field}.note", "No puede contener caracteres de control."))
            if _SECRET_RE.search(note):
                raise PersonaProfileError("UNSAFE_TEXT", _field(f"{field}.note", "No puede contener secretos."))
    return {"guardStrictness": strictness, "disclosure": disclosure, "note": note}


def _read_overrides_unlocked() -> dict:
    path = overrides_path()
    if not path.exists():
        return _empty_overrides()
    try:
        raw = path.read_bytes()
        if len(raw) > MAX_OVERRIDES_BYTES:
            raise ValueError("size")
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict) or data.get("schemaVersion") != SCHEMA_VERSION:
            raise ValueError("shape")
        version = data.get("version")
        if isinstance(version, bool) or not isinstance(version, int) or version < 1:
            raise ValueError("version")
        overrides = data.get("overrides")
        audit = data.get("audit")
        if not isinstance(overrides, dict) or not isinstance(audit, list):
            raise ValueError("shape")
        clean_overrides: dict = {}
        for contact_id, record in overrides.items():
            if not isinstance(contact_id, str) or not UUID_RE.match(contact_id) or not isinstance(record, dict):
                raise ValueError("override key")
            if set(record) - {"contactId", "guardStrictness", "disclosure", "note", "updatedBy", "updatedAt"}:
                raise ValueError("override fields")
            snapshot = _validate_override_snapshot({
                "guardStrictness": record.get("guardStrictness"),
                "disclosure": record.get("disclosure"),
                "note": record.get("note"),
            })
            if snapshot["guardStrictness"] is None and snapshot["disclosure"] is None:
                raise ValueError("empty override")
            updated_by = record.get("updatedBy")
            updated_at = record.get("updatedAt")
            if not isinstance(updated_by, str) or not isinstance(updated_at, str):
                raise ValueError("override metadata")
            clean_overrides[contact_id] = {
                "contactId": contact_id,
                **snapshot,
                "updatedBy": updated_by,
                "updatedAt": updated_at,
            }
        if len(clean_overrides) > MAX_OVERRIDE_ITEMS:
            raise ValueError("too many")
        return {
            "schemaVersion": SCHEMA_VERSION,
            "version": version,
            "overrides": clean_overrides,
            "audit": audit[-MAX_AUDIT:],
        }
    except (OSError, ValueError, TypeError, UnicodeDecodeError, PersonaProfileError) as error:
        raise PersonaProfileError("OVERRIDES_CORRUPT", status=503) from error


def _overrides_enabled(policy_values: dict | None = None) -> bool:
    if policy_values is not None:
        return policy_values.get("persona.overrides.contact.enabled") is True
    try:
        from persona import default_store

        return default_store().effective_values().get("persona.overrides.contact.enabled") is True
    except Exception:
        return False


def _overrides_public(data: dict, enabled: bool) -> dict:
    items = sorted(data["overrides"].values(), key=lambda item: (item["updatedAt"], item["contactId"]), reverse=True)
    return {
        "version": data["version"],
        "enabled": bool(enabled),
        "items": [
            {
                "contactId": item["contactId"],
                "guardStrictness": item["guardStrictness"],
                "disclosure": item["disclosure"],
                "note": item["note"],
                "updatedBy": item["updatedBy"],
                "updatedAt": item["updatedAt"],
            }
            for item in items
        ],
    }


def list_contact_overrides(policy_values: dict | None = None) -> dict:
    with _overrides_lock:
        data = _read_overrides_unlocked()
    return _overrides_public(data, _overrides_enabled(policy_values))


def _validate_contact_id(contact_id: str) -> str:
    if not isinstance(contact_id, str) or not UUID_RE.match(contact_id):
        raise PersonaProfileError("INVALID_VALUE", _field("contactId", "Identificador de contacto inválido."))
    return contact_id


def _validate_expected_version(value: object, minimum: int = 1) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise PersonaProfileError("INVALID_VERSION", _field("expectedVersion", "Versión inválida."))
    return value


def put_contact_override(contact_id: str, body: object, actor: str, request_id: str,
                         policy_values: dict | None = None) -> dict:
    _validate_contact_id(contact_id)
    if not isinstance(body, dict):
        raise PersonaProfileError("INVALID_BODY", _field("body", "Cuerpo JSON inválido."))
    allowed = {"expectedVersion", "guardStrictness", "disclosure", "note"}
    unknown = sorted(set(body) - allowed)
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": key, "reason": "Campo no permitido."} for key in unknown
        ])
    expected = _validate_expected_version(body.get("expectedVersion"))
    snapshot = _validate_override_snapshot({
        "guardStrictness": body.get("guardStrictness"),
        "disclosure": body.get("disclosure"),
        "note": body.get("note"),
    })
    if snapshot["guardStrictness"] is None and snapshot["disclosure"] is None:
        raise PersonaProfileError("EMPTY_OVERRIDE", [
            {"field": "guardStrictness", "reason": "Indica al menos estrictez o divulgación."},
            {"field": "disclosure", "reason": "Indica al menos estrictez o divulgación."},
        ])
    with _overrides_lock:
        data = _read_overrides_unlocked()
        if expected != data["version"]:
            raise SidecarVersionConflict(data["version"])
        old = data["overrides"].get(contact_id)
        timestamp = _now()
        record = {
            "contactId": contact_id,
            **snapshot,
            "updatedBy": actor,
            "updatedAt": timestamp,
        }
        overrides = dict(data["overrides"])
        overrides[contact_id] = record
        if len(overrides) > MAX_OVERRIDE_ITEMS:
            raise PersonaProfileError("OVERRIDE_LIMIT", _field("items", "Demasiados overrides."))
        version = data["version"] + 1
        audit = list(data["audit"])
        audit.append({
            "actorId": actor,
            "requestId": request_id,
            "action": "update",
            "contactId": contact_id,
            "oldValue": _snapshot_public(old) if old else None,
            "newValue": snapshot,
            "timestamp": timestamp,
            "version": version,
        })
        updated = {
            "schemaVersion": SCHEMA_VERSION,
            "version": version,
            "overrides": overrides,
            "audit": audit[-MAX_AUDIT:],
        }
        _write_json_private(overrides_path(), updated)
        return _overrides_public(updated, _overrides_enabled(policy_values))


def delete_contact_override(contact_id: str, body: object, actor: str, request_id: str,
                            policy_values: dict | None = None) -> dict:
    _validate_contact_id(contact_id)
    if not isinstance(body, dict):
        raise PersonaProfileError("INVALID_BODY", _field("body", "Cuerpo JSON inválido."))
    unknown = sorted(set(body) - {"expectedVersion"})
    if unknown:
        raise PersonaProfileError("UNKNOWN_FIELD", [
            {"field": key, "reason": "Campo no permitido."} for key in unknown
        ])
    expected = _validate_expected_version(body.get("expectedVersion"))
    with _overrides_lock:
        data = _read_overrides_unlocked()
        if expected != data["version"]:
            raise SidecarVersionConflict(data["version"])
        old = data["overrides"].get(contact_id)
        if old is None:
            raise PersonaProfileError("NOT_FOUND", _field("contactId", "Override no encontrado."), status=404)
        timestamp = _now()
        overrides = dict(data["overrides"])
        del overrides[contact_id]
        version = data["version"] + 1
        audit = list(data["audit"])
        audit.append({
            "actorId": actor,
            "requestId": request_id,
            "action": "remove",
            "contactId": contact_id,
            "oldValue": _snapshot_public(old),
            "newValue": None,
            "timestamp": timestamp,
            "version": version,
        })
        updated = {
            "schemaVersion": SCHEMA_VERSION,
            "version": version,
            "overrides": overrides,
            "audit": audit[-MAX_AUDIT:],
        }
        _write_json_private(overrides_path(), updated)
        return _overrides_public(updated, _overrides_enabled(policy_values))


def _snapshot_public(record: dict) -> dict:
    return {
        "guardStrictness": record.get("guardStrictness"),
        "disclosure": record.get("disclosure"),
        "note": record.get("note"),
    }


def contact_overrides_audit() -> dict:
    with _overrides_lock:
        data = _read_overrides_unlocked()
    return {"items": deepcopy(data["audit"][-MAX_AUDIT:])}


def contact_override_for(contact_id: str | None) -> dict | None:
    if not isinstance(contact_id, str) or not UUID_RE.match(contact_id):
        return None
    try:
        with _overrides_lock:
            data = _read_overrides_unlocked()
        return deepcopy(data["overrides"].get(contact_id))
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Resolución de política efectiva del turno
# ---------------------------------------------------------------------------

def _profile_name(profile_key: str) -> str:
    registry = _profile_registry()
    entry = registry.get(profile_key) or registry.get("default")
    if entry and len(entry) > 1 and isinstance(entry[1], dict):
        name = entry[1].get("nombre")
        if isinstance(name, str):
            return name.strip()
    return profile_key or "default"


def resolve_turn_policy(profile_key: str, contact_id: str | None = None) -> dict:
    """Política efectiva de un turno y metadatos de perfil/voz/fallbacks."""
    from persona import default_store

    global_values = default_store().effective_values()
    values = dict(global_values)
    meta = {
        "profileKey": profile_key or "default",
        "displayName": _profile_name(profile_key or "default"),
        "relationship": None,
        "voice": None,
        "fallbacks": {},
        "handoff": None,
        "sidecarApplied": False,
        "sidecarVersion": None,
        "sidecarError": None,
        "contactOverrideApplied": False,
        "contactOverride": None,
    }
    doc = _read_sidecar_document(profile_key or "default")
    if doc["corrupt"]:
        meta["sidecarError"] = doc["error"]
    elif doc["sidecar"] is not None:
        sidecar = doc["sidecar"]
        meta["sidecarApplied"] = True
        meta["sidecarVersion"] = doc["version"]
        if "mode" in sidecar:
            values["persona.mode"] = sidecar["mode"]
            if "disclosure" not in sidecar:
                values["persona.disclosure"] = DEFAULT_DISCLOSURE.get(sidecar["mode"], "on_direct_question")
        if "disclosure" in sidecar:
            values["persona.disclosure"] = sidecar["disclosure"]
        if "displayName" in sidecar:
            meta["displayName"] = sidecar["displayName"]
        if "relationship" in sidecar:
            meta["relationship"] = sidecar["relationship"]
        if "voice" in sidecar:
            meta["voice"] = sidecar["voice"]
        if "fallbacks" in sidecar:
            meta["fallbacks"] = dict(sidecar["fallbacks"])
        if "handoff" in sidecar:
            meta["handoff"] = dict(sidecar["handoff"])
        guard = sidecar.get("guard") or {}
        if "enabled" in guard:
            values["persona.guard.enabled"] = bool(global_values.get("persona.guard.enabled")) and guard["enabled"]
        if "strictness" in guard:
            values["persona.guard.strictness"] = guard["strictness"]
        if "classifier" in guard:
            values["persona.guard.classifier"] = guard["classifier"]
        if "maxRegenerations" in guard:
            values["persona.guard.max_regenerations"] = guard["maxRegenerations"]
        if "fallback" in guard:
            values["persona.guard.fallback"] = guard["fallback"]
        if "blockedCategories" in guard:
            values["persona.guard.blocked_categories"] = list(guard["blockedCategories"])

    if global_values.get("persona.overrides.contact.enabled") is True and contact_id:
        override = contact_override_for(contact_id)
        if override:
            meta["contactOverrideApplied"] = True
            meta["contactOverride"] = _snapshot_public(override)
            if override.get("guardStrictness"):
                values["persona.guard.strictness"] = override["guardStrictness"]
            if override.get("disclosure"):
                values["persona.disclosure"] = override["disclosure"]
    return {"values": values, "meta": meta}


def profile_prompt_block(meta: dict | None) -> str:
    if not isinstance(meta, dict) or not meta:
        return ""
    lines = []
    if meta.get("displayName"):
        lines.append(f"Tu nombre en este perfil es {meta['displayName']}.")
    if meta.get("relationship"):
        lines.append(f"Relación declarada: {meta['relationship']}.")
    voice = meta.get("voice")
    if isinstance(voice, dict) and voice:
        register_lines = {
            "neutral": "Registro neutro y natural.",
            "warm": "Registro cálido y cercano, sin exagerar.",
            "formal": "Registro formal y respetuoso.",
            "playful": "Registro juguetón y relajado, sin perder claridad.",
        }
        brevity_lines = {
            "short": "Respuestas breves: una o dos frases.",
            "medium": "Respuestas de longitud media, sin párrafos largos.",
            "long": "Puedes extenderte algo más cuando aporte valor, sin listas largas.",
        }
        emoji_lines = {
            "none": "No uses emojis.",
            "sparing": "Usa emojis con moderación.",
            "frequent": "Puedes usar emojis con naturalidad.",
        }
        voice_lines = []
        if voice.get("register") in register_lines:
            voice_lines.append(register_lines[voice["register"]])
        if voice.get("brevity") in brevity_lines:
            voice_lines.append(brevity_lines[voice["brevity"]])
        if voice.get("emojis") in emoji_lines:
            voice_lines.append(emoji_lines[voice["emojis"]])
        if voice.get("notes"):
            voice_lines.append(f"Indicaciones de voz: {voice['notes']}")
        if voice.get("signature"):
            voice_lines.append(f"Firma habitual (solo si encaja): {voice['signature']}")
        if voice_lines:
            lines.append("Voz textual del perfil: " + " ".join(voice_lines))
    if not lines:
        return ""
    return "[Perfil de persona]\n" + "\n".join(lines)


def custom_fallback_text(categories: list[str] | tuple[str, ...], fallbacks: dict | None) -> str | None:
    """Busca un texto de respaldo del perfil para las categorías dadas."""
    if not isinstance(fallbacks, dict):
        return None
    for category in categories:
        text = fallbacks.get(category)
        if isinstance(text, str) and text.strip():
            return text.strip()
    text = fallbacks.get("generic")
    if isinstance(text, str) and text.strip():
        return text.strip()
    return None


def fallback_text_for(categories: list[str] | tuple[str, ...], fallbacks: dict | None = None) -> str:
    custom = custom_fallback_text(categories, fallbacks)
    if custom:
        return custom
    for category in categories:
        text = FALLBACK_TEXTS.get(category)
        if text:
            return text
    return GENERIC_FALLBACK_TEXT
