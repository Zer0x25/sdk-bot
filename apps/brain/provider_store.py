"""Private, atomic persistence for AI providers, cascade and audit.

The file is equivalent in sensitivity to brain/.env: mode 0600, never served to
the browser and never returned through a DTO. Environment settings are imported
once only when the runtime file is absent or still contains old env references.
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import tempfile
import threading
import uuid
from contextlib import suppress
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

from config import legacy_provider_settings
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
MAX_VERIFICATIONS = 2000
MAX_SECRET_LENGTH = 4096
LEGACY_PROVIDER_ENV_NAMES = (
    "BRAIN_PRIMARY_MODEL", "GROQ_MODEL", "OPENROUTER_MODEL", "GEMINI_MODEL",
    "BRAIN_TIMEOUT_GROQ", "BRAIN_TIMEOUT_OPENROUTER", "BRAIN_TIMEOUT_GEMINI",
    "GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY",
)
LEGACY_PROVIDER_SECRET_ENV_NAMES = frozenset({
    "GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY",
})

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


def _legacy_timeout_ms(value: str) -> int:
    try:
        timeout = int(float(value) * 1000)
    except (TypeError, ValueError, OverflowError) as error:
        raise ProviderConfigError("INVALID_TIMEOUT") from error
    if not 1000 <= timeout <= 300_000:
        raise ProviderConfigError("INVALID_TIMEOUT")
    return timeout


def build_legacy_migration_data() -> dict:
    """Build the one-time import snapshot; never use this as a runtime fallback.

    Only providers with a legacy credential configured are seeded. A fresh
    zero-data deployment (no provider keys in the environment) starts with
    no providers and no cascade instead of keyless placeholder entries.
    """
    settings = legacy_provider_settings()
    primary = str(settings.get("primary") or "gemini").lower()
    if primary not in ("groq", "openrouter", "gemini"):
        primary = "gemini"
    specs = (
        ("groq", "Groq", "llama-3.3-70b-versatile", "25"),
        ("openrouter", "OpenRouter", "openrouter/free", "25"),
        ("gemini", "Gemini", "gemini-3.1-flash-lite", "40"),
    )
    providers = []
    models = settings.get("models", {})
    timeouts = settings.get("timeouts", {})
    api_keys = settings.get("api_keys", {})
    for kind, name, default_model, default_timeout in specs:
        api_key = api_keys.get(kind)
        if isinstance(api_key, str) and api_key.startswith("env:"):
            raise ProviderConfigError("INVALID_SECRET")
        if not isinstance(api_key, str) or not api_key.strip():
            continue
        raw = {
            "id": kind,
            "kind": kind,
            "name": name,
            "modelIds": [models.get(kind) or default_model],
            "timeoutMs": _legacy_timeout_ms(timeouts.get(kind, default_timeout)),
            "enabled": True,
            "allowPrivateNetwork": False,
            "apiKeyRef": api_key,
        }
        providers.append(_normalize_provider(raw, require_models=True, resolve_url=False))
    included = [provider["id"] for provider in providers]
    order = ([primary] if primary in included else []) + [
        kind for kind in ("gemini", "groq", "openrouter")
        if kind in included and kind != primary
    ]
    timestamp = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return {
        "schemaVersion": SCHEMA_VERSION,
        "configVersion": 1,
        "providers": providers,
        "cascade": [{"providerId": kind, "modelId": providers[[p["id"] for p in providers].index(kind)]["modelIds"][0]} for kind in order],
        "audit": [{
            "actor": "system",
            "action": "provider.legacy-env-import",
            "providerId": None,
            "fields": ["cascade", "providers"],
            "version": 1,
            "requestId": "provider-legacy-import-v1",
            "timestamp": timestamp,
        }],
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
        raise ProviderConfigError("UNMIGRATED_SECRET_REFERENCE")
    return reference


def public_provider(provider: dict, verifications: list[dict] | None = None) -> dict:
    reference = provider.get("apiKeyRef")
    source = "runtime" if reference else "none"
    configured = bool(resolve_secret(provider))
    models = []
    for model_id in provider["modelIds"]:
        match = next((item for item in (verifications or [])
                      if item["providerId"] == provider["id"] and item["modelId"] == model_id), None)
        if match is None:
            models.append({"modelId": model_id, "state": "configured", "lastTest": None, "code": None})
        else:
            models.append({
                "modelId": model_id,
                "state": "tested" if match["ok"] else "failed",
                "lastTest": match["checkedAt"],
                "code": match.get("code"),
            })
    return {
        "id": provider["id"], "kind": provider["kind"], "name": provider["name"],
        "baseUrl": provider.get("baseUrl"), "auth": provider.get("auth", "bearer"),
        "enabled": provider["enabled"], "source": source,
        "secretConfigured": configured, "secretSource": source,
        "modelIds": list(provider["modelIds"]), "models": models,
        "timeoutMs": provider["timeoutMs"],
        "allowPrivateNetwork": provider.get("allowPrivateNetwork", False),
    }


def deadline_ms() -> int:
    try:
        configured = int(os.getenv("BRAIN_PROVIDER_DEADLINE_MS", str(DEFAULT_DEADLINE_MS)))
    except ValueError:
        configured = DEFAULT_DEADLINE_MS
    return max(1000, min(configured, MAX_DEADLINE_MS))


def public_config(data: dict) -> dict:
    verifications = data.get("verifications", [])
    return {
        "schemaVersion": data["schemaVersion"],
        "configVersion": data["configVersion"],
        "source": "runtime",
        "deadlineMs": deadline_ms(),
        "providers": [public_provider(provider, verifications) for provider in data["providers"]],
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
            verifications = data.get("verifications", [])
            if not isinstance(verifications, list):
                raise ValueError("verifications")
            for item in verifications:
                if (not isinstance(item, dict)
                        or not isinstance(item.get("providerId"), str)
                        or not isinstance(item.get("modelId"), str)
                        or not isinstance(item.get("ok"), bool)
                        or not isinstance(item.get("checkedAt"), str)):
                    raise ValueError("verification")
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
            with suppress(OSError):
                os.unlink(temporary)
            raise

    def _write_new_unlocked(self, data: dict) -> bool:
        """Install a migrated first config without ever replacing a concurrent file."""
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, temporary = tempfile.mkstemp(prefix=".ai_providers-migrate-", dir=str(self.path.parent))
        except OSError as error:
            raise ProviderConfigError("CONFIG_MIGRATION_WRITE_FAILED") from error
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False, sort_keys=True, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            try:
                # A hard link atomically installs only if the destination is
                # still absent; this path never overwrites a concurrent edit.
                # Android/Termux can omit os.link, so fall back to an exclusive
                # create that also fails instead of replacing a concurrent file.
                link = getattr(os, "link", None)
                if link is not None:
                    link(temporary, self.path)
                else:
                    try:
                        fdst = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    except FileExistsError:
                        self._cache = None
                        return False
                    with os.fdopen(fdst, "wb") as destination, open(temporary, "rb") as source:
                        while chunk := source.read(1024 * 1024):
                            destination.write(chunk)
                        destination.flush()
                        os.fsync(destination.fileno())
            except FileExistsError:
                self._cache = None
                return False
            self._cache = data
            return True
        except ProviderConfigError:
            raise
        except OSError as error:
            raise ProviderConfigError("CONFIG_MIGRATION_WRITE_FAILED") from error
        finally:
            try:
                os.unlink(temporary)
            except OSError:
                pass

    def _promote_env_secrets(self, data: dict) -> tuple[dict, list[str]]:
        updated = deepcopy(data)
        consumed: list[str] = []
        changed = False
        for provider in updated["providers"]:
            if not isinstance(provider, dict):
                raise ProviderConfigError("CONFIG_CORRUPT")
            reference = provider.get("apiKeyRef")
            if not isinstance(reference, str) or not reference.startswith("env:"):
                continue
            env_name = reference[4:]
            if env_name not in LEGACY_PROVIDER_SECRET_ENV_NAMES:
                raise ProviderConfigError("UNSUPPORTED_SECRET_REFERENCE")
            secret = os.getenv(env_name) if env_name else None
            if not secret:
                raise ProviderConfigError("MIGRATION_SECRET_MISSING")
            if len(secret) > MAX_SECRET_LENGTH or secret.startswith("env:"):
                raise ProviderConfigError("INVALID_SECRET")
            provider["apiKeyRef"] = secret
            consumed.append(env_name)
            changed = True
        if not changed:
            return updated, consumed

        updated["configVersion"] += 1
        updated["audit"] = [
            *updated["audit"],
            {
                "actor": "system",
                "action": "provider.env-secret-import",
                "providerId": None,
                "fields": ["apiKeyRef"],
                "version": updated["configVersion"],
                "requestId": "provider-env-secret-import-v1",
                "timestamp": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            },
        ][-MAX_AUDIT:]
        return updated, consumed

    @staticmethod
    def _scrub_legacy_environment(extra_names: list[str] | None = None) -> None:
        for name in (*LEGACY_PROVIDER_ENV_NAMES, *(extra_names or [])):
            os.environ.pop(name, None)

    def _load_runtime_unlocked(self) -> dict:
        data = self._read_unlocked()
        if data is None:
            imported = build_legacy_migration_data()
            if self._write_new_unlocked(imported):
                data = imported
            else:
                # Another process won the no-clobber install race. Read its
                # runtime file and preserve it as the source of truth.
                self._cache = None
                data = self._read_unlocked()
                if data is None:
                    raise ProviderConfigError("CONFIG_MIGRATION_RACE")

        data, consumed = self._promote_env_secrets(data)
        if consumed:
            self._write_unlocked(data)
        self._scrub_legacy_environment(consumed)
        return deepcopy(data)

    def data(self) -> dict:
        with self._lock:
            return self._load_runtime_unlocked()

    def config(self) -> dict:
        with self._lock:
            return public_config(self._load_runtime_unlocked())

    def audit(self) -> list[dict]:
        with self._lock:
            data = self._load_runtime_unlocked()
            return deepcopy(data.get("audit", [])[-MAX_AUDIT:])

    def ensure_runtime(self) -> None:
        """Complete one-time provider migration before the Brain starts serving."""
        with self._lock:
            self._load_runtime_unlocked()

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
            data = self._load_runtime_unlocked()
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
            data = self._load_runtime_unlocked()
            self._check_version(data, expected)
            index = next((i for i, item in enumerate(data["providers"]) if item["id"] == provider_id), None)
            if index is None:
                raise ProviderConfigError("UNKNOWN_PROVIDER")
            current = data["providers"][index]
            updated = normalize_provider_input(raw, current)
            if updated == current:
                return public_config(data)
            data["providers"][index] = updated
            data["verifications"] = [
                item for item in data.get("verifications", [])
                if not (item["providerId"] == provider_id and item["modelId"] not in updated["modelIds"])
            ]
            fields = [key for key in updated if updated[key] != current.get(key)]
            return self._commit(data, "provider.update", provider_id, fields, actor, request_id)

    def delete_provider(self, provider_id: str, expected: int, actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_runtime_unlocked()
            self._check_version(data, expected)
            if not any(item["id"] == provider_id for item in data["providers"]):
                raise ProviderConfigError("UNKNOWN_PROVIDER")
            if any(entry["providerId"] == provider_id for entry in data["cascade"]):
                raise ProviderInUse("PROVIDER_IN_USE")
            data["providers"] = [item for item in data["providers"] if item["id"] != provider_id]
            data["verifications"] = [item for item in data.get("verifications", [])
                                     if item["providerId"] != provider_id]
            return self._commit(data, "provider.delete", provider_id, ["id"], actor, request_id)

    def record_verification(self, provider_id: str, model_id: str, ok: bool,
                            code: str | None = None) -> dict:
        """Persist a generation-test outcome without bumping the config version.

        The result is durable per provider/model so the UI keeps its badge after a
        reload. It never contains a secret and never changes the cascade.
        """
        if not isinstance(ok, bool):
            raise ProviderConfigError("INVALID_VERIFICATION")
        if not isinstance(model_id, str) or not model_id or len(model_id) > 256:
            raise ProviderConfigError("INVALID_MODEL")
        if code is not None and (not isinstance(code, str) or len(code) > 64):
            raise ProviderConfigError("INVALID_VERIFICATION")
        with self._lock:
            data = self._load_runtime_unlocked()
            provider = next((item for item in data["providers"] if item["id"] == provider_id), None)
            if provider is None:
                raise ProviderConfigError("UNKNOWN_PROVIDER")
            if model_id not in provider["modelIds"]:
                raise ProviderConfigError("UNKNOWN_MODEL")
            entry = {
                "providerId": provider_id, "modelId": model_id, "ok": ok,
                "code": code,
                "checkedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            }
            entries = [item for item in data.get("verifications", [])
                       if not (item["providerId"] == provider_id and item["modelId"] == model_id)]
            entries.append(entry)
            if len(entries) > MAX_VERIFICATIONS:
                entries = entries[-MAX_VERIFICATIONS:]
            data["verifications"] = entries
            self._write_unlocked(data)
            return public_config(data)

    def set_routing(self, cascade: object, expected: int, actor: str, request_id: str) -> dict:
        with self._lock:
            data = self._load_runtime_unlocked()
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
