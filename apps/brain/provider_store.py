"""Private, atomic persistence for AI providers, cascade and audit.

The file is equivalent in sensitivity to brain/.env: mode 0600, never served to
the browser and never returned through a DTO. Legacy configuration remains the
source of truth only while the file does not exist.
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import tempfile
import threading
import uuid
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

from config import (
    BRAIN_PRIMARY_MODEL,
    BRAIN_TIMEOUT_GEMINI,
    BRAIN_TIMEOUT_GROQ,
    BRAIN_TIMEOUT_OPENROUTER,
    GEMINI_API_KEY,
    GEMINI_MODEL,
    GROQ_API_KEY,
    GROQ_MODEL,
    OPENROUTER_API_KEY,
    OPENROUTER_MODEL,
)
from runtime_paths import BRAIN_STATE_DIR

# Deadline total de una cascada. El registro (provider_registry) lo usa para
# construir snapshots; aquí se replica para que TODA respuesta de la API de
# configuración (lecturas y mutaciones) cumpla el mismo contrato AIConfigResponse.
DEFAULT_DEADLINE_MS = 85_000
MAX_DEADLINE_MS = 85_000  # El Gateway corta el trabajo a los 90 s.

SCHEMA_VERSION = 1
MAX_PROVIDERS = 20
MAX_CASCADE = 10
MAX_AUDIT = 500
MAX_MODELS = 200
MAX_SECRET_LENGTH = 4096

KINDS = ("groq", "openrouter", "gemini", "openai", "anthropic", "openai_compatible")
FIXED_BASE_URLS = {
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}


class ProviderConfigError(Exception):
    """Safe, close-failed error for invalid or conflicting provider config."""


class VersionConflict(ProviderConfigError):
    def __init__(self, current: int):
        super().__init__("VERSION_CONFLICT")
        self.current = current


class ProviderInUse(ProviderConfigError):
    pass


def provider_config_path() -> Path:
    configured = os.getenv("BRAIN_PROVIDERS_CONFIG_PATH")
    return Path(configured).expanduser() if configured else BRAIN_STATE_DIR / "ai_providers.json"


def legacy_data() -> dict:
    """Import the current env/tuning configuration without duplicating secrets."""
    primary = (BRAIN_PRIMARY_MODEL or "gemini").lower()
    if primary not in ("groq", "openrouter", "gemini"):
        primary = "gemini"
    providers = [
        {
            "id": "groq", "kind": "groq", "name": "Groq",
            "baseUrl": FIXED_BASE_URLS["groq"], "auth": "bearer",
            "apiKeyRef": "env:GROQ_API_KEY" if GROQ_API_KEY else None,
            "modelIds": [GROQ_MODEL], "timeoutMs": int(BRAIN_TIMEOUT_GROQ * 1000),
            "enabled": True, "allowPrivateNetwork": False,
        },
        {
            "id": "openrouter", "kind": "openrouter", "name": "OpenRouter",
            "baseUrl": FIXED_BASE_URLS["openrouter"], "auth": "bearer",
            "apiKeyRef": "env:OPENROUTER_API_KEY" if OPENROUTER_API_KEY else None,
            "modelIds": [OPENROUTER_MODEL], "timeoutMs": int(BRAIN_TIMEOUT_OPENROUTER * 1000),
            "enabled": True, "allowPrivateNetwork": False,
        },
        {
            "id": "gemini", "kind": "gemini", "name": "Gemini",
            "baseUrl": None, "auth": "bearer",
            "apiKeyRef": "env:GEMINI_API_KEY" if GEMINI_API_KEY else None,
            "modelIds": [GEMINI_MODEL], "timeoutMs": int(BRAIN_TIMEOUT_GEMINI * 1000),
            "enabled": True, "allowPrivateNetwork": False,
        },
    ]
    order = [primary] + [kind for kind in ("gemini", "groq", "openrouter") if kind != primary]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "configVersion": 1,
        "providers": providers,
        "cascade": [{"providerId": kind, "modelId": providers[[p["id"] for p in providers].index(kind)]["modelIds"][0]} for kind in order],
        "audit": [],
    }


_ALWAYS_BLOCKED_NAMES = frozenset({
    "metadata", "metadata.google.internal", "metadata.goog", "instance-data",
})
_ALWAYS_BLOCKED_IPS = frozenset(
    ipaddress.ip_address(value) for value in (
        "169.254.169.254", "169.254.170.2", "100.100.100.200", "fd00:ec2::254",
    )
)


def _ip_forbidden(address: object, allow_private: bool) -> bool:
    """Metadata, link-local and special-use ranges are never reachable."""
    if address in _ALWAYS_BLOCKED_IPS:
        return True
    if (address.is_link_local or address.is_multicast or address.is_unspecified
            or address.is_reserved):
        return True
    mapped = getattr(address, "ipv4_mapped", None)
    if mapped is not None and _ip_forbidden(mapped, allow_private):
        return True
    return not allow_private and (address.is_private or address.is_loopback)


def _hostname_forbidden(host: str, allow_private: bool) -> bool:
    normalized = host.rstrip(".").lower()
    if normalized in _ALWAYS_BLOCKED_NAMES or normalized.endswith(".metadata.google.internal"):
        return True
    if normalized == "localhost" or normalized.endswith(".localhost") or normalized.endswith(".local"):
        return not allow_private
    return False


def resolve_validated_ips(host: str, allow_private: bool) -> tuple[str, ...]:
    """Resolve and validate every address; the caller pins one for the socket."""
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except socket.gaierror as error:
        raise ProviderConfigError("DNS_UNAVAILABLE") from error
    addresses = []
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if _ip_forbidden(address, allow_private):
            raise ProviderConfigError("PRIVATE_TARGET_NOT_ALLOWED")
        addresses.append(str(address))
    return tuple(addresses)


def _resolve_check(host: str, allow_private: bool) -> None:
    resolve_validated_ips(host, allow_private)


def _validate_url(base_url: str, allow_private: bool, resolve: bool = True) -> str:
    if not isinstance(base_url, str) or not base_url:
        raise ProviderConfigError("INVALID_URL")
    parts = urlsplit(base_url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ProviderConfigError("INVALID_URL")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ProviderConfigError("INVALID_URL")
    host = (parts.hostname or "").lower()
    if not host or ".." in parts.path:
        raise ProviderConfigError("INVALID_URL")
    if _hostname_forbidden(host, allow_private):
        raise ProviderConfigError("PRIVATE_TARGET_NOT_ALLOWED")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        if resolve:
            _resolve_check(host, allow_private)
        return base_url.rstrip("/")
    if _ip_forbidden(address, allow_private):
        raise ProviderConfigError("PRIVATE_TARGET_NOT_ALLOWED")
    return base_url.rstrip("/")


def assert_safe_target(base_url: str, allow_private: bool) -> str:
    """Called again immediately before any outbound request (DNS rebinding guard)."""
    return _validate_url(base_url, allow_private, resolve=True)


def _validate_models(model_ids: object) -> list[str]:
    if not isinstance(model_ids, list) or not model_ids or len(model_ids) > MAX_MODELS:
        raise ProviderConfigError("INVALID_MODELS")
    result = []
    for value in model_ids:
        if not isinstance(value, str) or not value.strip() or len(value) > 256 or value in result:
            raise ProviderConfigError("INVALID_MODELS")
        result.append(value.strip())
    return result


def _normalize_provider(raw: object, existing: dict | None = None, *, require_models: bool = True,
                       resolve_url: bool = True) -> dict:
    if not isinstance(raw, dict):
        raise ProviderConfigError("INVALID_PROVIDER")
    base = existing or {}
    kind = raw.get("kind", base.get("kind"))
    if kind not in KINDS:
        raise ProviderConfigError("INVALID_KIND")
    provider_id = base.get("id") or raw.get("id")
    if provider_id is None:
        provider_id = uuid.uuid4().hex[:12]
    if not isinstance(provider_id, str) or len(provider_id) > 64 or not provider_id.replace("-", "").isalnum():
        raise ProviderConfigError("INVALID_ID")
    name = raw.get("name", base.get("name", kind.title()))
    if not isinstance(name, str) or not name.strip() or len(name) > 80:
        raise ProviderConfigError("INVALID_NAME")
    timeout = raw.get("timeoutMs", base.get("timeoutMs", 25000))
    if isinstance(timeout, bool) or not isinstance(timeout, int) or not 1000 <= timeout <= 300_000:
        raise ProviderConfigError("INVALID_TIMEOUT")
    allow_private = raw.get("allowPrivateNetwork", base.get("allowPrivateNetwork", False))
    if not isinstance(allow_private, bool):
        raise ProviderConfigError("INVALID_PROVIDER")
    if kind == "openai_compatible":
        base_url = _validate_url(raw.get("baseUrl", base.get("baseUrl")), allow_private, resolve=resolve_url)
        auth = raw.get("auth", base.get("auth", "bearer"))
        if auth not in ("none", "bearer"):
            raise ProviderConfigError("INVALID_AUTH")
    else:
        base_url = FIXED_BASE_URLS.get(kind)
        auth = "bearer"
    raw_models = raw.get("modelIds", base.get("modelIds"))
    if require_models or raw_models not in (None, []):
        models = _validate_models(raw_models)
    else:
        models = []
    enabled = raw.get("enabled", base.get("enabled", True))
    if not isinstance(enabled, bool):
        raise ProviderConfigError("INVALID_PROVIDER")
    secret = base.get("apiKeyRef")
    if "apiKeyRef" in raw:
        secret = raw["apiKeyRef"]
    if secret is not None:
        if not isinstance(secret, str) or len(secret) > MAX_SECRET_LENGTH:
            raise ProviderConfigError("INVALID_SECRET")
    return {
        "id": provider_id, "kind": kind, "name": name.strip(), "baseUrl": base_url,
        "auth": auth, "apiKeyRef": secret or None, "modelIds": models,
        "timeoutMs": timeout, "enabled": enabled, "allowPrivateNetwork": allow_private,
    }


def resolve_secret(provider: dict) -> str | None:
    reference = provider.get("apiKeyRef")
    if not reference:
        return None
    if reference.startswith("env:"):
        return os.getenv(reference[4:])
    return reference


def public_provider(provider: dict) -> dict:
    reference = provider.get("apiKeyRef")
    source = "env" if reference and reference.startswith("env:") else "runtime" if reference else "none"
    configured = bool(resolve_secret(provider))
    return {
        "id": provider["id"], "kind": provider["kind"], "name": provider["name"],
        "baseUrl": provider.get("baseUrl"), "auth": provider.get("auth", "bearer"),
        "enabled": provider["enabled"], "source": source,
        "secretConfigured": configured, "secretSource": source,
        "modelIds": list(provider["modelIds"]), "timeoutMs": provider["timeoutMs"],
        "allowPrivateNetwork": provider.get("allowPrivateNetwork", False),
    }


def deadline_ms() -> int:
    try:
        configured = int(os.getenv("BRAIN_PROVIDER_DEADLINE_MS", str(DEFAULT_DEADLINE_MS)))
    except ValueError:
        configured = DEFAULT_DEADLINE_MS
    return max(1000, min(configured, MAX_DEADLINE_MS))


def public_config(data: dict) -> dict:
    return {
        "schemaVersion": data["schemaVersion"],
        "configVersion": data["configVersion"],
        "source": "runtime",
        "deadlineMs": deadline_ms(),
        "providers": [public_provider(provider) for provider in data["providers"]],
        "cascade": [dict(entry) for entry in data["cascade"]],
    }


def _apply_secret(raw: dict, existing: dict | None) -> dict:
    result = dict(raw)
    if "apiKeyRef" in result:
        # Runtime API keys are write-only and cannot refer to process env vars.
        # env: references are only produced by the legacy importer.
        raise ProviderConfigError("INVALID_SECRET")
    secret = raw.get("secret")
    if secret is None:
        return result
    if not isinstance(secret, dict) or secret.get("action") not in ("set", "clear"):
        raise ProviderConfigError("INVALID_SECRET")
    if secret["action"] == "clear":
        result["apiKeyRef"] = None
    else:
        value = secret.get("value")
        if (not isinstance(value, str) or not value or len(value) > MAX_SECRET_LENGTH
                or value.startswith("env:")):
            raise ProviderConfigError("INVALID_SECRET")
        result["apiKeyRef"] = value
    return result


def normalize_provider_input(raw: dict, existing: dict | None = None, *, require_models: bool = True,
                             resolve_url: bool = True) -> dict:
    """Normalize an API draft without allowing a saved key to cross custom hosts."""
    if not isinstance(raw, dict):
        raise ProviderConfigError("INVALID_PROVIDER")
    if existing and raw.get("kind", existing.get("kind")) != existing.get("kind"):
        raise ProviderConfigError("PROVIDER_KIND_IMMUTABLE")
    explicit_secret_change = isinstance(raw.get("secret"), dict)
    prepared = _apply_secret(raw, existing)
    updated = _normalize_provider(prepared, existing, require_models=require_models,
                                  resolve_url=resolve_url)
    if (existing and existing.get("kind") == "openai_compatible"
            and updated["baseUrl"] != existing.get("baseUrl")
            and existing.get("apiKeyRef") is not None and not explicit_secret_change):
        raise ProviderConfigError("SECRET_REQUIRED_FOR_URL_CHANGE")
    return updated


class ProviderStore:
    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else provider_config_path()
        self._lock = threading.Lock()
        self._cache: dict | None = None

    def _read_unlocked(self) -> dict | None:
        if not self.path.exists():
            return None
        if self._cache is not None:
            return self._cache
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or data.get("schemaVersion") != SCHEMA_VERSION:
                raise ValueError("schema")
            if not isinstance(data.get("configVersion"), int) or data["configVersion"] < 1:
                raise ValueError("version")
            if not isinstance(data.get("providers"), list) or not isinstance(data.get("cascade"), list):
                raise ValueError("collections")
            if not isinstance(data.get("audit"), list):
                raise ValueError("audit")
        except (OSError, ValueError, TypeError) as error:
            raise ProviderConfigError("CONFIG_CORRUPT") from error
        self._cache = data
        return data

    def _write_unlocked(self, data: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=".ai_providers-", dir=str(self.path.parent))
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False, sort_keys=True, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.path)
            self._cache = data
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise

    def _load_or_legacy(self) -> dict:
        data = self._read_unlocked()
        return deepcopy(data) if data is not None else legacy_data()

    def data(self) -> dict:
        with self._lock:
            return self._load_or_legacy()

    def config(self) -> dict:
        with self._lock:
            return public_config(self._load_or_legacy())

    def audit(self) -> list[dict]:
        with self._lock:
            data = self._load_or_legacy()
            return deepcopy(data.get("audit", [])[-MAX_AUDIT:])

    def _commit(self, data: dict, action: str, provider_id: str | None, fields: list[str],
                actor: str, request_id: str) -> dict:
        data["configVersion"] += 1
        entry = {
            "actor": actor, "action": action, "providerId": provider_id,
            "fields": sorted(fields), "version": data["configVersion"],
            "requestId": request_id,
            "timestamp": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        }
        data["audit"] = [*data.get("audit", []), entry][-MAX_AUDIT:]
        self._write_unlocked(data)
        return public_config(data)

    def _check_version(self, data: dict, expected: int) -> None:
        if expected != data["configVersion"]:
            raise VersionConflict(data["configVersion"])

    def create_provider(self, raw: dict, actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_or_legacy()
            if len(data["providers"]) >= MAX_PROVIDERS:
                raise ProviderConfigError("TOO_MANY_PROVIDERS")
            provider = normalize_provider_input(raw)
            if any(item["id"] == provider["id"] for item in data["providers"]):
                raise ProviderConfigError("DUPLICATE_ID")
            data["providers"].append(provider)
            return self._commit(data, "provider.create", provider["id"], sorted(provider), actor, request_id)

    def update_provider(self, provider_id: str, raw: dict, expected: int,
                        actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_or_legacy()
            self._check_version(data, expected)
            index = next((i for i, item in enumerate(data["providers"]) if item["id"] == provider_id), None)
            if index is None:
                raise ProviderConfigError("UNKNOWN_PROVIDER")
            current = data["providers"][index]
            updated = normalize_provider_input(raw, current)
            if updated == current:
                return public_config(data)
            data["providers"][index] = updated
            fields = [key for key in updated if updated[key] != current.get(key)]
            return self._commit(data, "provider.update", provider_id, fields, actor, request_id)

    def delete_provider(self, provider_id: str, expected: int, actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_or_legacy()
            self._check_version(data, expected)
            if not any(item["id"] == provider_id for item in data["providers"]):
                raise ProviderConfigError("UNKNOWN_PROVIDER")
            if any(entry["providerId"] == provider_id for entry in data["cascade"]):
                raise ProviderInUse("PROVIDER_IN_USE")
            data["providers"] = [item for item in data["providers"] if item["id"] != provider_id]
            return self._commit(data, "provider.delete", provider_id, ["id"], actor, request_id)

    def set_routing(self, cascade: object, expected: int, actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_or_legacy()
            self._check_version(data, expected)
            if not isinstance(cascade, list) or len(cascade) > MAX_CASCADE:
                raise ProviderConfigError("INVALID_CASCADE")
            normalized = []
            for entry in cascade:
                if not isinstance(entry, dict) or not isinstance(entry.get("providerId"), str) \
                        or not isinstance(entry.get("modelId"), str):
                    raise ProviderConfigError("INVALID_CASCADE")
                provider = next((p for p in data["providers"] if p["id"] == entry["providerId"]), None)
                if not provider or not provider["enabled"] or entry["modelId"] not in provider["modelIds"]:
                    raise ProviderConfigError("INVALID_CASCADE")
                item = {"providerId": entry["providerId"], "modelId": entry["modelId"]}
                if item in normalized:
                    raise ProviderConfigError("INVALID_CASCADE")
                normalized.append(item)
            if normalized == data["cascade"]:
                return public_config(data)
            data["cascade"] = normalized
            return self._commit(data, "routing.update", None, ["cascade"], actor, request_id)

    def reimport_legacy(self, actor: str, request_id: str) -> dict:
        with self._lock:
            current = self._load_or_legacy()
            data = legacy_data()
            data["configVersion"] = current["configVersion"]
            data["audit"] = deepcopy(current.get("audit", []))
            return self._commit(data, "routing.reimport", None, ["legacy"], actor, request_id)

    def has_file(self) -> bool:
        return self.path.exists()
