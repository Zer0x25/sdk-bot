"""Provider registry: immutable snapshots, shared deadline and adapters.

A snapshot is taken once per generation. Editing providers or the cascade never
changes the URL, model or secret of an in-flight cascade.
"""

from __future__ import annotations

import asyncio
import functools
import json
import os
import socket
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

try:
    import httpx2 as _httpx
except ImportError:  # openai < 3.x instala httpx en lugar de httpx2
    import httpx as _httpx


from config import (
    BRAIN_MAX_OUTPUT_TOKENS,
    BRAIN_TEMPERATURE,
    BRAIN_TOP_P,
    GEMINI_MODEL,
    GROQ_MODEL,
    OPENROUTER_MODEL,
)
from logging_setup import make_logger
from provider_store import (
    MAX_AUDIT,
    ProviderConfigError,
    ProviderStore,
    assert_safe_target,
    resolve_secret,
    resolve_validated_ips,
)
from provider_store import (
    public_config as store_public_config,
)

try:
    from google import genai
    from google.genai import types
except ImportError:
    genai = None
    types = None

log = make_logger("brain.providers")

DEFAULT_DEADLINE_MS = 85_000
MAX_DEADLINE_MS = 85_000  # Gateway cuts the job at 90 s.
MAX_TEST_TEXT_LENGTH = 2000
MAX_MODELS_RESPONSE_BYTES = 1024 * 1024
MODELS_CACHE_TTL_SECONDS = 300

_REAL_GETADDRINFO = socket.getaddrinfo
_PIN_LOCK = threading.Lock()


class _PinnedTransport(_httpx.HTTPTransport):
    """Fuerza la IP validada en el socket, conservando hostname para SNI/TLS."""

    def __init__(self, host: str, ip: str, **kwargs: Any):
        self._pin_host = host.lower().rstrip(".")
        self._pin_ip = ip
        kwargs.setdefault("trust_env", False)  # sin proxies implícitos del entorno
        super().__init__(**kwargs)

    def handle_request(self, request):
        def pinned_getaddrinfo(host, port, *args, **kwargs):
            if isinstance(host, str) and host.lower().rstrip(".") == self._pin_host:
                family = socket.AF_INET6 if ":" in self._pin_ip else socket.AF_INET
                return [(family, socket.SOCK_STREAM, 6, "", (self._pin_ip, port))]
            return _REAL_GETADDRINFO(host, port, *args, **kwargs)

        with _PIN_LOCK:
            socket.getaddrinfo = pinned_getaddrinfo
            try:
                return super().handle_request(request)
            finally:
                socket.getaddrinfo = _REAL_GETADDRINFO


def _pinned_client(provider: dict, timeout: float) -> _httpx.Client:
    base = assert_safe_target(provider["baseUrl"], provider.get("allowPrivateNetwork", False))
    host = (urlsplit(base).hostname or "").lower()
    ips = resolve_validated_ips(host, provider.get("allowPrivateNetwork", False))
    transport = _PinnedTransport(host, ips[0])
    return _httpx.Client(transport=transport, timeout=max(0.1, timeout),
                         follow_redirects=False, trust_env=False)


def deadline_ms() -> int:
    try:
        configured = int(os.getenv("BRAIN_PROVIDER_DEADLINE_MS", str(DEFAULT_DEADLINE_MS)))
    except ValueError:
        configured = DEFAULT_DEADLINE_MS
    return max(1000, min(configured, MAX_DEADLINE_MS))


@dataclass(frozen=True)
class ProviderSnapshot:
    providers: tuple[dict, ...]
    cascade: tuple[dict, ...]
    deadline_ms: int
    source: str

    def provider(self, provider_id: str) -> dict | None:
        return next((item for item in self.providers if item["id"] == provider_id), None)


def sanitize_error(error: BaseException, snapshot: ProviderSnapshot | None = None) -> str:
    text = f"{type(error).__name__}: {error}"[:300]
    if snapshot:
        for provider in snapshot.providers:
            secret = resolve_secret(provider)
            if secret:
                text = text.replace(secret, "[redacted]")
    return text


def build_snapshot(store: ProviderStore | None = None) -> ProviderSnapshot:
    active = store or ProviderStore()
    data = active.data()
    providers = tuple(data["providers"])
    cascade = tuple(data["cascade"])
    for entry in cascade:
        provider = next((item for item in providers if item["id"] == entry["providerId"]), None)
        if not provider:
            raise ProviderConfigError("INVALID_CASCADE")
        if provider["kind"] == "openai_compatible":
            assert_safe_target(provider["baseUrl"], provider["allowPrivateNetwork"])
    return ProviderSnapshot(providers, cascade, deadline_ms(), "runtime" if active.has_file() else "legacy")


def public_config(store: ProviderStore | None = None) -> dict:
    active = store or ProviderStore()
    data = active.data()
    result = public_config_data(data)
    result["source"] = "runtime" if active.has_file() else "legacy"
    result["deadlineMs"] = deadline_ms()
    return result


def public_config_data(data: dict) -> dict:
    result = store_public_config(data)
    result["source"] = "legacy"
    result["deadlineMs"] = deadline_ms()
    return result


def health_providers(snapshot: ProviderSnapshot | None = None) -> dict:
    active = snapshot or build_snapshot()
    labels = []
    for entry in active.cascade:
        provider = active.provider(entry["providerId"])
        if provider:
            labels.append(f"{provider['name']} ({entry['modelId']})")
    return {"primary": labels[0] if labels else "—", "fallbacks": labels[1:]}


def _openai_completion(provider: dict, model: str, messages: list[dict], timeout: float) -> str:
    client = _pinned_client(provider, timeout)
    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": BRAIN_TEMPERATURE,
        "top_p": BRAIN_TOP_P,
        "stream": False,
    }
    if BRAIN_MAX_OUTPUT_TOKENS > 0:
        payload["max_tokens"] = BRAIN_MAX_OUTPUT_TOKENS
    headers = {"content-type": "application/json"}
    secret = resolve_secret(provider)
    if provider.get("auth", "bearer") == "bearer" and secret:
        headers["authorization"] = f"Bearer {secret}"
    base = assert_safe_target(provider["baseUrl"], provider.get("allowPrivateNetwork", False))
    response = client.post(f"{base}/chat/completions", json=payload, headers=headers)
    response.raise_for_status()
    data = response.json()
    return data["choices"][0]["message"]["content"] or ""


def _gemini_completion(provider: dict, model: str, system_instruction: str, message: str,
                       memory_history: list[dict], timeout: float) -> str:
    if genai is None:
        raise RuntimeError("Gemini no disponible en este entorno")
    client = genai.Client(api_key=resolve_secret(provider) or "unused")
    history = []
    for item in memory_history:
        role = "user" if item["role"] == "user" else "model"
        history.append({"role": role, "parts": [{"text": item["content"]}]})
    config: dict[str, Any] = {
        "system_instruction": system_instruction,
        "temperature": BRAIN_TEMPERATURE,
        "top_p": BRAIN_TOP_P,
    }
    if BRAIN_MAX_OUTPUT_TOKENS > 0:
        config["max_output_tokens"] = BRAIN_MAX_OUTPUT_TOKENS
    chat = client.chats.create(
        model=model,
        config=types.GenerateContentConfig(**config, http_options=types.HttpOptions(timeout=int(timeout * 1000))),
        history=history,
    )
    response = chat.send_message(message)
    return response.text or ""


def _invoke(provider: dict, model: str, messages: list[dict], timeout: float,
            system_instruction: str, message: str, memory_history: list[dict]) -> str:
    if provider["kind"] == "gemini":
        return _gemini_completion(provider, model, system_instruction, message, memory_history, timeout)
    return _openai_completion(provider, model, messages, timeout)


async def call_provider(snapshot: ProviderSnapshot, provider: dict, model: str, messages: list[dict],
                        system_instruction: str, message: str, memory_history: list[dict],
                        started: float) -> str:
    remaining = snapshot.deadline_ms / 1000 - (time.monotonic() - started)
    if remaining <= 0:
        raise TimeoutError("DEADLINE_EXCEEDED")
    timeout = min(provider["timeoutMs"] / 1000, remaining)
    task = asyncio.to_thread(
        functools.partial(_invoke, provider, model, messages, timeout,
                          system_instruction, message, memory_history)
    )
    return await asyncio.wait_for(task, timeout=timeout + 0.5)


async def generate_ai_response(system_instruction: str, message: str, memory_history: list,
                               user_id: str, store: ProviderStore | None = None) -> tuple[str, str, list]:
    snapshot = build_snapshot(store)
    return await generate_with_snapshot(snapshot, system_instruction, message, memory_history)


async def generate_with_snapshot(snapshot: ProviderSnapshot, system_instruction: str, message: str,
                                 memory_history: list) -> tuple[str, str, list]:
    messages = [{"role": "system", "content": system_instruction}]
    messages.extend(memory_history)
    messages.append({"role": "user", "content": message})
    errors = []
    started = time.monotonic()
    for entry in snapshot.cascade:
        provider = snapshot.provider(entry["providerId"])
        if not provider or not provider["enabled"]:
            errors.append(f"{entry['providerId']}: PROVIDER_DISABLED")
            continue
        try:
            text = await call_provider(snapshot, provider, entry["modelId"], messages,
                                       system_instruction, message, memory_history, started)
            label = f"{provider['name']} ({entry['modelId']})"
            history = [*memory_history,
                       {"role": "user", "content": message},
                       {"role": "assistant", "content": text}]
            return text, label, history
        except Exception as error:
            errors.append(f"{provider['name']}: {sanitize_error(error, snapshot)}")
            log.info(f"⚠️ {provider['name']} falló; probando siguiente proveedor.")
    raise RuntimeError("Todos los proveedores fallaron en la cascada. " + " | ".join(errors)) from None


# --- Descubrimiento opcional de modelos (custom OpenAI-compatible) -------------

_MODELS_CACHE: dict[str, tuple[float, list[str]]] = {}


def _base_and_headers(provider: dict) -> tuple[str, dict[str, str]]:
    base = assert_safe_target(provider["baseUrl"], provider["allowPrivateNetwork"])
    headers = {"accept": "application/json"}
    secret = resolve_secret(provider)
    if provider.get("auth", "bearer") == "bearer" and secret:
        headers["authorization"] = f"Bearer {secret}"
    return base, headers


def _fetch_models(provider: dict) -> dict:
    base, headers = _base_and_headers(provider)
    key = f"{provider['id']}|{base}"
    cached = _MODELS_CACHE.get(key)
    now = time.monotonic()
    if cached and now - cached[0] < MODELS_CACHE_TTL_SECONDS:
        return {"items": list(cached[1]), "cached": True, "available": True}
    client = _pinned_client(provider, 5)
    try:
        response = client.get(f"{base}/models", headers=headers)
        if response.status_code in (404, 405):
            return {"items": [], "cached": False, "available": False}
        if response.status_code != 200:
            raise ProviderConfigError("DISCOVERY_UNAVAILABLE")
        raw = response.content
    except ProviderConfigError:
        raise
    except Exception as error:
        raise ProviderConfigError("DISCOVERY_UNAVAILABLE") from error
    if len(raw) > MAX_MODELS_RESPONSE_BYTES:
        raise ProviderConfigError("DISCOVERY_TOO_LARGE")
    try:
        payload = json.loads(raw.decode("utf-8"))
        entries = payload["data"]
        if not isinstance(entries, list):
            raise ValueError("data")
        ids = [entry["id"] for entry in entries
               if isinstance(entry, dict) and isinstance(entry.get("id"), str) and entry["id"]][:MAX_AUDIT]
    except (ValueError, KeyError, TypeError, UnicodeDecodeError) as error:
        raise ProviderConfigError("DISCOVERY_INVALID") from error
    _MODELS_CACHE[key] = (now, ids)
    return {"items": list(ids), "cached": False, "available": True}


def discover_models(provider: dict, query: str = "", offset: int = 0, limit: int = 50) -> dict:
    if provider["kind"] != "openai_compatible":
        raise ProviderConfigError("DISCOVERY_NOT_SUPPORTED")
    if not isinstance(offset, int) or offset < 0 or not isinstance(limit, int) or not 1 <= limit <= 50:
        raise ProviderConfigError("INVALID_PAGE")
    result = _fetch_models(provider)
    ids = result["items"]
    if query:
        ids = [item for item in ids if query.lower() in item.lower()]
    page = ids[offset:offset + limit]
    next_offset = offset + len(page) if offset + len(page) < len(ids) else None
    return {
        "items": page, "total": len(ids), "offset": offset, "nextOffset": next_offset,
        "cachedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "cached": result["cached"], "available": result["available"],
    }


def clear_models_cache(provider_id: str | None = None) -> None:
    if provider_id is None:
        _MODELS_CACHE.clear()
    else:
        for key in [key for key in _MODELS_CACHE if key.startswith(f"{provider_id}|")]:
            _MODELS_CACHE.pop(key, None)


async def test_provider(provider: dict, mode: str, store: ProviderStore | None = None) -> dict:
    if mode not in ("models", "generation"):
        raise ProviderConfigError("INVALID_TEST_MODE")
    if mode == "models":
        try:
            result = discover_models(provider)
            return {"ok": result["available"], "code": None if result["available"] else "DISCOVERY_UNAVAILABLE",
                    "models": result["items"][:10]}
        except ProviderConfigError as error:
            snapshot = build_snapshot(store)
            return {"ok": False, "code": str(error), "models": [],
                    "message": sanitize_error(error, snapshot)}
    snapshot = build_snapshot(store)
    synthetic = [{"role": "user", "content": "Responde exactamente: OK"}]
    try:
        text = await call_provider(snapshot, provider, provider["modelIds"][0], synthetic,
                                   "Responde con una sola palabra.", "OK", [], time.monotonic())
        return {"ok": True, "code": None, "text": text[:MAX_TEST_TEXT_LENGTH]}
    except Exception as error:
        return {"ok": False, "code": type(error).__name__, "message": sanitize_error(error, snapshot)}


def legacy_models() -> dict[str, str]:
    return {"groq": GROQ_MODEL, "openrouter": OPENROUTER_MODEL, "gemini": GEMINI_MODEL}
