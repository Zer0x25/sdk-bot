"""Provider registry: immutable snapshots, shared deadline and adapters.

A snapshot is taken once per generation. Editing providers or the cascade never
changes the URL, model or secret of an in-flight cascade.
"""

from __future__ import annotations

import asyncio
import functools
import hashlib
import json
import os
import socket
import ssl
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote, urlsplit

try:
    import httpx2 as _httpx
except ImportError:  # openai < 3.x instala httpx en lugar de httpx2
    import httpx as _httpx


from config import (
    BRAIN_MAX_OUTPUT_TOKENS,
    BRAIN_TEMPERATURE,
    BRAIN_TOP_P,
)
from logging_setup import make_logger
from provider_store import (
    FIXED_BASE_URLS,
    ProviderConfigError,
    ProviderStore,
    _validate_url,
    assert_safe_target,
    resolve_secret,
    resolve_validated_ips,
)
from provider_store import (
    public_config as store_public_config,
)

log = make_logger("brain.providers")


def _generation_sampling() -> tuple[float, float, int]:
    """Muestreo efectivo (P10): política de persona en caliente.

    Lee la política efectiva al generar (import perezoso para no acoplar el
    registry al store al importar); cualquier fallo cae a las constantes
    sembradas desde el entorno (config.py), comportamiento previo intacto.
    """
    try:
        from persona import default_store

        values = default_store().effective_values()
        return (
            float(values.get("persona.generation.temperature", BRAIN_TEMPERATURE)),
            float(values.get("persona.generation.top_p", BRAIN_TOP_P)),
            int(values.get("persona.generation.max_output_tokens", BRAIN_MAX_OUTPUT_TOKENS)),
        )
    except Exception:
        return BRAIN_TEMPERATURE, BRAIN_TOP_P, BRAIN_MAX_OUTPUT_TOKENS

DEFAULT_DEADLINE_MS = 85_000
MAX_DEADLINE_MS = 85_000  # Gateway cuts the job at 90 s.
MAX_TEST_TEXT_LENGTH = 2000
MAX_MODELS_RESPONSE_BYTES = 1024 * 1024
MODELS_CACHE_TTL_SECONDS = 300
DISCOVERY_TOTAL_TIMEOUT_SECONDS = 9
DISCOVERY_REQUEST_TIMEOUT_SECONDS = 5
MAX_DISCOVERY_PAGES = 10
MAX_DISCOVERED_MODELS = 1000

_REAL_GETADDRINFO = socket.getaddrinfo
_PIN_LOCK = threading.Lock()


def _http_error_code(status_code: int) -> str:
    """Build a bounded diagnostic without including upstream response text."""
    if status_code in (401, 403):
        category = "AUTH_REJECTED"
    elif status_code == 404:
        category = "NOT_FOUND"
    elif status_code in (408, 504):
        category = "TIMEOUT"
    elif status_code == 429:
        category = "RATE_LIMITED"
    elif 400 <= status_code < 500:
        category = "REQUEST_REJECTED"
    elif 500 <= status_code < 600:
        category = "UPSTREAM_ERROR"
    elif 300 <= status_code < 400:
        category = "REDIRECT_REJECTED"
    else:
        category = "HTTP_ERROR"
    return f"HTTP_{status_code}_{category}"


def provider_error_code(error: BaseException) -> str:
    """Return a safe, stable provider failure code, never an exception message."""
    current: BaseException | None = error
    seen: set[int] = set()
    network_fallback: str | None = None
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, _httpx.HTTPStatusError):
            status = getattr(getattr(current, "response", None), "status_code", None)
            if isinstance(status, int) and not isinstance(status, bool):
                return _http_error_code(status)
            return "PROVIDER_HTTP_ERROR"
        if isinstance(current, ProviderConfigError):
            code = str(current)
            if code and len(code) <= 64 and all(char.isupper() or char.isdigit() or char == "_" for char in code):
                return code
            return "PROVIDER_CONFIGURATION_ERROR"
        if isinstance(current, (TimeoutError, _httpx.TimeoutException)):
            return "PROVIDER_TIMEOUT"
        if isinstance(current, socket.gaierror):
            return "DNS_UNAVAILABLE"
        if isinstance(current, ssl.SSLError):
            return "TLS_ERROR"
        if isinstance(current, _httpx.ConnectError):
            network_fallback = network_fallback or "CONNECTION_FAILED"
        elif isinstance(current, (_httpx.NetworkError, _httpx.RequestError)):
            network_fallback = network_fallback or "NETWORK_ERROR"
        if isinstance(current, (KeyError, IndexError, TypeError, ValueError)):
            return "INVALID_PROVIDER_RESPONSE"
        current = current.__cause__ or current.__context__
    return network_fallback or "PROVIDER_REQUEST_FAILED"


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


def _provider_base_url(provider: dict) -> str:
    return provider.get("baseUrl") or FIXED_BASE_URLS.get(provider["kind"], "")


def _pinned_client(provider: dict, timeout: float) -> _httpx.Client:
    base = assert_safe_target(_provider_base_url(provider), provider.get("allowPrivateNetwork", False))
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
    # Keep the snapshot parameter for existing callers. Diagnostics are formed
    # only from exception types/status and trusted internal codes, never bodies,
    # URLs, headers, or provider messages.
    del snapshot
    return provider_error_code(error)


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
            # Validate URL structure and fixed blocked names here. DNS is checked
            # only when this provider is actually attempted, so an unavailable
            # fallback cannot prevent earlier entries from running.
            _validate_url(provider["baseUrl"], provider["allowPrivateNetwork"], resolve=False)
    return ProviderSnapshot(providers, cascade, deadline_ms(), "runtime")


def public_config(store: ProviderStore | None = None) -> dict:
    active = store or ProviderStore()
    data = active.data()
    result = public_config_data(data)
    result["source"] = "runtime"
    result["deadlineMs"] = deadline_ms()
    return result


def public_config_data(data: dict) -> dict:
    result = store_public_config(data)
    result["source"] = "runtime"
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


def _openai_completion(provider: dict, model: str, messages: list[dict], timeout: float,
                       audio: dict | None = None, max_output_tokens: int | None = None) -> str:
    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "stream": False,
    }
    temperature, top_p, persona_max_tokens = _generation_sampling()
    max_tokens = persona_max_tokens if max_output_tokens is None else max_output_tokens
    if audio is not None:
        # OpenAI-compatible audio input: fold the audio (input_audio) and the
        # real user text into a single user turn. When the trailing turn is
        # already the user's text (generate_with_snapshot appends it), reuse it
        # instead of adding a generic "transcribe" prompt that would ignore the
        # text of a mixed text+audio batch. An empty trailing user turn is
        # folded away so audio-only messages do not carry a blank turn.
        base = list(messages)
        trailing = base[-1] if base and base[-1].get("role") == "user" else None
        text = trailing.get("content") if isinstance(trailing, dict) else None
        if isinstance(text, str) and text.strip():
            fold = True
        else:
            text = "Transcribe o describe brevemente este audio."
            fold = trailing is not None
        if fold:
            base = base[:-1]
        base.append({"role": "user", "content": [
            {"type": "text", "text": text},
            {"type": "input_audio",
             "input_audio": {"data": audio["data"], "format": audio["format"]}},
        ]})
        payload["messages"] = base
    if provider["kind"] == "openai":
        # OpenAI's Chat Completions API marks max_tokens deprecated and does not
        # accept sampling parameters for every model family.
        if max_tokens > 0:
            payload["max_completion_tokens"] = max_tokens
    else:
        payload["temperature"] = temperature
        payload["top_p"] = top_p
        if max_tokens > 0:
            payload["max_tokens"] = max_tokens
    headers = {"content-type": "application/json"}
    secret = resolve_secret(provider)
    if provider.get("auth", "bearer") == "bearer" and secret:
        headers["authorization"] = f"Bearer {secret}"
    base = assert_safe_target(_provider_base_url(provider), provider.get("allowPrivateNetwork", False))
    with _pinned_client(provider, timeout) as client:
        response = client.post(f"{base}/chat/completions", json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
    return data["choices"][0]["message"]["content"] or ""


def _anthropic_completion(provider: dict, model: str, system_instruction: str, message: str,
                          memory_history: list[dict], timeout: float,
                          max_output_tokens: int | None = None) -> str:
    messages = [
        {"role": "user" if item["role"] == "user" else "assistant", "content": item["content"]}
        for item in memory_history if item.get("role") in ("user", "assistant")
    ]
    messages.append({"role": "user", "content": message})
    _, _, persona_max_tokens = _generation_sampling()
    max_tokens = persona_max_tokens if max_output_tokens is None else max_output_tokens
    payload: dict[str, Any] = {
        "model": model,
        "max_tokens": max_tokens if max_tokens > 0 else 4096,
        "system": system_instruction,
        "messages": messages,
    }
    base, headers = _base_and_headers(provider)
    headers["content-type"] = "application/json"
    with _pinned_client(provider, timeout) as client:
        response = client.post(f"{base}/messages", json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
    content = data.get("content")
    if not isinstance(content, list):
        raise ProviderConfigError("INVALID_PROVIDER_RESPONSE")
    return "".join(
        block["text"] for block in content
        if isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str)
    )


def _gemini_completion(provider: dict, model: str, system_instruction: str, message: str,
                       memory_history: list[dict], timeout: float, audio: dict | None = None,
                       max_output_tokens: int | None = None) -> str:
    contents = []
    for item in memory_history:
        if item.get("role") in ("user", "assistant"):
            role = "user" if item["role"] == "user" else "model"
            contents.append({"role": role, "parts": [{"text": item["content"]}]})
    user_parts: list[dict[str, Any]] = []
    if audio is not None:
        # Gemini native audio: an inline_data part with the mime type and base64.
        user_parts.append({"inline_data": {"mime_type": audio["mime"], "data": audio["data"]}})
    user_parts.append({"text": message})
    contents.append({"role": "user", "parts": user_parts})
    temperature, top_p, persona_max_tokens = _generation_sampling()
    generation_config: dict[str, Any] = {
        "temperature": temperature,
        "topP": top_p,
    }
    max_tokens = persona_max_tokens if max_output_tokens is None else max_output_tokens
    if max_tokens > 0:
        generation_config["maxOutputTokens"] = max_tokens
    base, headers = _base_and_headers(provider)
    headers["content-type"] = "application/json"
    model_id = model.removeprefix("models/")
    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": contents,
        "generationConfig": generation_config,
    }
    with _pinned_client(provider, timeout) as client:
        response = client.post(f"{base}/models/{quote(model_id, safe='-._~')}:generateContent",
                               json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
    candidates = data.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        raise ProviderConfigError("EMPTY_PROVIDER_RESPONSE")
    parts = candidates[0].get("content", {}).get("parts", [])
    if not isinstance(parts, list):
        raise ProviderConfigError("INVALID_PROVIDER_RESPONSE")
    return "".join(part["text"] for part in parts
                   if isinstance(part, dict) and part.get("thought") is not True
                   and isinstance(part.get("text"), str))


def _invoke(provider: dict, model: str, messages: list[dict], timeout: float,
            system_instruction: str, message: str, memory_history: list[dict],
            audio: dict | None = None, max_output_tokens: int | None = None) -> str:
    if provider["kind"] == "anthropic":
        # Anthropic audio is not part of this probe's scope; text-only path.
        return _anthropic_completion(provider, model, system_instruction, message, memory_history,
                                     timeout, max_output_tokens=max_output_tokens)
    if provider["kind"] == "gemini":
        return _gemini_completion(provider, model, system_instruction, message, memory_history,
                                  timeout, audio, max_output_tokens=max_output_tokens)
    return _openai_completion(provider, model, messages, timeout, audio, max_output_tokens=max_output_tokens)


def _reference_audio() -> dict:
    """Build a short, valid mono WAV clip used as the native-audio probe.

    The probe's contract is "accepts audio and returns text": a model that
    rejects the audio modality answers with a 4xx (surfaced as ``unsupported``),
    while a model that accepts it answers 2xx with text (``verified``). The clip
    is a short enveloped tone so no external asset or network fetch is needed.
    """
    import base64
    import math
    import struct

    sample_rate = 16000
    duration = 0.4
    frames = int(sample_rate * duration)
    samples = bytearray()
    for index in range(frames):
        # 0.4 s, 440 Hz, with a linear fade in/out to avoid clicks.
        envelope = min(1.0, index / (sample_rate * 0.05), (frames - index) / (sample_rate * 0.05))
        value = int(32767 * 0.3 * envelope * math.sin(2 * math.pi * 440 * index / sample_rate))
        samples += struct.pack("<h", value)
    header = b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
    header += b"data" + struct.pack("<I", len(samples))
    wav = header + bytes(samples)
    return {
        "data": base64.b64encode(wav).decode("ascii"),
        "mime": "audio/wav",
        "format": "wav",
    }


async def call_provider(snapshot: ProviderSnapshot, provider: dict, model: str, messages: list[dict],
                        system_instruction: str, message: str, memory_history: list[dict],
                        started: float, audio: dict | None = None,
                        max_output_tokens: int | None = None) -> str:
    remaining = snapshot.deadline_ms / 1000 - (time.monotonic() - started)
    if remaining <= 0:
        raise TimeoutError("DEADLINE_EXCEEDED")
    timeout = min(provider["timeoutMs"] / 1000, remaining)
    invoke_args = (provider, model, messages, timeout,
                   system_instruction, message, memory_history, audio)
    if max_output_tokens is not None:
        invoke_args = (*invoke_args, max_output_tokens)
    task = asyncio.to_thread(functools.partial(_invoke, *invoke_args))
    result = await asyncio.wait_for(task, timeout=timeout + 0.5)
    if not isinstance(result, str) or not result.strip():
        raise ProviderConfigError("EMPTY_PROVIDER_RESPONSE")
    return result


async def probe_audio(provider: dict, model: str) -> dict:
    """Send the reference clip natively and classify the outcome.

    Returns ``{"status": "verified"|"unsupported"|"error", "code": str|None}``.
    ``unsupported`` means the provider rejected the audio modality (4xx);
    ``error`` covers transport/timeout/5xx and is treated as inconclusive.
    """
    snapshot = ProviderSnapshot((provider,), (), deadline_ms(), "runtime")
    audio = _reference_audio()
    messages = [{"role": "system", "content": "Eres un transcriptor de audio."}]
    try:
        text = await call_provider(snapshot, provider, model, messages,
                                   "Transcribe o describe brevemente el audio.",
                                   "Describe brevemente este audio.", [], time.monotonic(), audio)
        return {"status": "verified", "code": None, "text": text[:MAX_TEST_TEXT_LENGTH]}
    except Exception as error:
        code = sanitize_error(error, snapshot)
        status = "unsupported" if code.startswith("HTTP_4") else "error"
        return {"status": status, "code": code}


async def generate_ai_response(system_instruction: str, message: str, memory_history: list,
                               user_id: str, store: ProviderStore | None = None,
                               audio: dict | None = None, *, max_output_tokens: int | None = None,
                               deadline_ms_override: int | None = None) -> tuple[str, str, list]:
    snapshot = build_snapshot(store)
    if deadline_ms_override is not None:
        if isinstance(deadline_ms_override, bool) or not isinstance(deadline_ms_override, (int, float)):
            raise ValueError("INVALID_DEADLINE")
        limited = max(500, min(snapshot.deadline_ms, int(deadline_ms_override)))
        snapshot = ProviderSnapshot(snapshot.providers, snapshot.cascade, limited, snapshot.source)
    return await generate_with_snapshot(snapshot, system_instruction, message, memory_history, audio,
                                        max_output_tokens=max_output_tokens)


async def generate_with_snapshot(snapshot: ProviderSnapshot, system_instruction: str, message: str,
                                 memory_history: list, audio: dict | None = None, *,
                                 max_output_tokens: int | None = None) -> tuple[str, str, list]:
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
                                       system_instruction, message, memory_history, started, audio,
                                       max_output_tokens=max_output_tokens)
            label = f"{provider['name']} ({entry['modelId']})"
            history = [*memory_history,
                       {"role": "user", "content": message},
                       {"role": "assistant", "content": text}]
            return text, label, history
        except Exception as error:
            diagnostic = sanitize_error(error, snapshot)
            errors.append(f"{provider['name']}: {diagnostic}")
            log.info(f"⚠️ {provider['name']} falló ({diagnostic}); probando siguiente proveedor.")
    raise RuntimeError("Todos los proveedores fallaron en la cascada. " + " | ".join(errors)) from None


# --- Descubrimiento paginado de modelos ---------------------------------------

_MODELS_CACHE: dict[str, tuple[float, list[str]]] = {}
_MODELS_CACHE_KEYS_BY_PROVIDER: dict[str, set[str]] = {}
_MODELS_CACHE_LOCK = threading.Lock()
_CACHE_SECRET_SALT = os.urandom(32)


def _base_and_headers(provider: dict) -> tuple[str, dict[str, str]]:
    base = assert_safe_target(_provider_base_url(provider), provider.get("allowPrivateNetwork", False))
    headers = {"accept": "application/json"}
    secret = resolve_secret(provider)
    if provider["kind"] == "anthropic":
        headers["anthropic-version"] = "2023-06-01"
        if secret:
            headers["x-api-key"] = secret
    elif provider["kind"] == "gemini":
        if secret:
            headers["x-goog-api-key"] = secret
    elif provider.get("auth", "bearer") == "bearer" and secret:
        headers["authorization"] = f"Bearer {secret}"
    return base, headers


def _models_cache_key(provider: dict, base: str) -> str:
    secret = resolve_secret(provider) or ""
    secret_digest = hashlib.sha256(_CACHE_SECRET_SALT + secret.encode("utf-8")).hexdigest()
    return "|".join((provider["kind"], base, provider.get("auth", "bearer"), secret_digest))


def _read_models_payload(provider: dict, base: str, headers: dict[str, str],
                         params: dict[str, Any], deadline: float) -> dict | None:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ProviderConfigError("DISCOVERY_TIMEOUT")
    timeout = min(DISCOVERY_REQUEST_TIMEOUT_SECONDS, remaining)
    try:
        with _pinned_client(provider, timeout) as client:
            with client.stream("GET", f"{base}/models", headers=headers, params=params) as response:
                if response.status_code != 200:
                    raise ProviderConfigError(_http_error_code(response.status_code))
                chunks = []
                size = 0
                for chunk in response.iter_bytes():
                    if time.monotonic() >= deadline:
                        raise ProviderConfigError("DISCOVERY_TIMEOUT")
                    size += len(chunk)
                    if size > MAX_MODELS_RESPONSE_BYTES:
                        raise ProviderConfigError("DISCOVERY_TOO_LARGE")
                    chunks.append(chunk)
                raw = b"".join(chunks)
    except ProviderConfigError:
        raise
    except Exception as error:
        raise ProviderConfigError(provider_error_code(error)) from None
    if len(raw) > MAX_MODELS_RESPONSE_BYTES:
        raise ProviderConfigError("DISCOVERY_TOO_LARGE")
    try:
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("object")
        return payload
    except (ValueError, UnicodeDecodeError) as error:
        raise ProviderConfigError("DISCOVERY_INVALID") from error


def _model_ids(provider: dict, payload: dict) -> list[str]:
    kind = provider["kind"]
    entries = payload.get("models") if kind == "gemini" else payload.get("data")
    if not isinstance(entries, list):
        raise ProviderConfigError("DISCOVERY_INVALID")
    ids = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        if kind == "gemini":
            methods = entry.get("supportedGenerationMethods")
            if not isinstance(methods, list) or "generateContent" not in methods:
                continue
            model_id = entry.get("name")
            if isinstance(model_id, str) and model_id.startswith("models/"):
                model_id = model_id.removeprefix("models/")
            if not isinstance(model_id, str) or not model_id:
                model_id = entry.get("baseModelId")
        else:
            model_id = entry.get("id")
        secret = resolve_secret(provider)
        if (isinstance(model_id, str) and model_id and len(model_id) <= 256
                and not (secret and secret in model_id) and model_id not in ids):
            ids.append(model_id)
    return ids


def _load_model_catalog(provider: dict, base: str, headers: dict[str, str]) -> list[str] | None:
    deadline = time.monotonic() + DISCOVERY_TOTAL_TIMEOUT_SECONDS
    kind = provider["kind"]
    ids: list[str] = []
    if kind == "openrouter":
        upstream_offset = 0
        page_size = 200
        for _ in range(MAX_DISCOVERY_PAGES):
            payload = _read_models_payload(provider, base, headers, {
                "limit": page_size,
                "offset": upstream_offset,
                "output_modalities": "text",
                "endpoints": "/api/v1/chat/completions",
            }, deadline)
            if payload is None:
                return None
            entries = payload.get("data")
            if not isinstance(entries, list):
                raise ProviderConfigError("DISCOVERY_INVALID")
            ids.extend(item for item in _model_ids(provider, payload) if item not in ids)
            upstream_offset += len(entries)
            if len(entries) < page_size or len(ids) >= MAX_DISCOVERED_MODELS:
                break
        return ids[:MAX_DISCOVERED_MODELS]

    if kind == "anthropic":
        cursor = None
        for _ in range(MAX_DISCOVERY_PAGES):
            params: dict[str, Any] = {"limit": 1000}
            if cursor:
                params["after_id"] = cursor
            payload = _read_models_payload(provider, base, headers, params, deadline)
            if payload is None:
                return None
            ids.extend(item for item in _model_ids(provider, payload) if item not in ids)
            if not payload.get("has_more") or len(ids) >= MAX_DISCOVERED_MODELS:
                break
            next_cursor = payload.get("last_id")
            if not isinstance(next_cursor, str) or not next_cursor or next_cursor == cursor:
                raise ProviderConfigError("DISCOVERY_INVALID")
            cursor = next_cursor
        return ids[:MAX_DISCOVERED_MODELS]

    if kind == "gemini":
        page_token = None
        for _ in range(MAX_DISCOVERY_PAGES):
            params: dict[str, Any] = {"pageSize": 1000}
            if page_token:
                params["pageToken"] = page_token
            payload = _read_models_payload(provider, base, headers, params, deadline)
            if payload is None:
                return None
            ids.extend(item for item in _model_ids(provider, payload) if item not in ids)
            page_token = payload.get("nextPageToken")
            if not page_token or len(ids) >= MAX_DISCOVERED_MODELS:
                break
            if not isinstance(page_token, str):
                raise ProviderConfigError("DISCOVERY_INVALID")
        return ids[:MAX_DISCOVERED_MODELS]

    payload = _read_models_payload(provider, base, headers, {}, deadline)
    if payload is None:
        return None
    return _model_ids(provider, payload)[:MAX_DISCOVERED_MODELS]


def _expire_models_cache(now: float) -> None:
    expired = [key for key, (cached_at, _) in _MODELS_CACHE.items()
               if now - cached_at >= MODELS_CACHE_TTL_SECONDS]
    for key in expired:
        _MODELS_CACHE.pop(key, None)
        for provider_id in list(_MODELS_CACHE_KEYS_BY_PROVIDER):
            _MODELS_CACHE_KEYS_BY_PROVIDER[provider_id].discard(key)
            if not _MODELS_CACHE_KEYS_BY_PROVIDER[provider_id]:
                _MODELS_CACHE_KEYS_BY_PROVIDER.pop(provider_id, None)


def _fetch_models(provider: dict) -> dict:
    base, headers = _base_and_headers(provider)
    key = _models_cache_key(provider, base)
    now = time.monotonic()
    with _MODELS_CACHE_LOCK:
        _expire_models_cache(now)
        cached = _MODELS_CACHE.get(key)
        if cached:
            if provider.get("id"):
                _MODELS_CACHE_KEYS_BY_PROVIDER.setdefault(provider["id"], set()).add(key)
            return {"items": list(cached[1]), "cached": True, "available": True, "code": None}
    try:
        ids = _load_model_catalog(provider, base, headers)
    except ProviderConfigError:
        raise
    except Exception as error:
        raise ProviderConfigError(provider_error_code(error)) from None
    if ids is None:
        return {"items": [], "cached": False, "available": False, "code": "DISCOVERY_UNAVAILABLE"}
    with _MODELS_CACHE_LOCK:
        _MODELS_CACHE[key] = (time.monotonic(), ids)
        if provider.get("id"):
            _MODELS_CACHE_KEYS_BY_PROVIDER.setdefault(provider["id"], set()).add(key)
    return {"items": list(ids), "cached": False, "available": True, "code": None}


_DISCOVERY_FAILURE_CODES = frozenset({
    "DISCOVERY_UNAVAILABLE", "DISCOVERY_INVALID", "DISCOVERY_TOO_LARGE", "DISCOVERY_TIMEOUT",
    "DNS_UNAVAILABLE", "PRIVATE_TARGET_NOT_ALLOWED", "PROVIDER_TIMEOUT", "TLS_ERROR",
    "CONNECTION_FAILED", "NETWORK_ERROR", "PROVIDER_REQUEST_FAILED",
})


def discover_models(provider: dict, query: str = "", offset: int = 0, limit: int = 50) -> dict:
    if not isinstance(offset, int) or isinstance(offset, bool) or offset < 0 \
            or not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 50:
        raise ProviderConfigError("INVALID_PAGE")
    if not isinstance(query, str) or len(query) > 128:
        raise ProviderConfigError("INVALID_PAGE")
    try:
        result = _fetch_models(provider)
    except ProviderConfigError as error:
        code = str(error)
        if code not in _DISCOVERY_FAILURE_CODES and not code.startswith("HTTP_"):
            raise
        return {
            "items": [], "total": 0, "offset": offset, "nextOffset": None,
            "cachedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "cached": False, "available": False, "code": code,
        }
    ids = result["items"]
    if query:
        ids = [item for item in ids if query.lower() in item.lower()]
    page = ids[offset:offset + limit]
    next_offset = offset + len(page) if offset + len(page) < len(ids) else None
    return {
        "items": page, "total": len(ids), "offset": offset, "nextOffset": next_offset,
        "cachedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "cached": result["cached"], "available": result["available"], "code": result["code"],
    }


def clear_models_cache(provider_id: str | None = None) -> None:
    with _MODELS_CACHE_LOCK:
        if provider_id is None:
            _MODELS_CACHE.clear()
            _MODELS_CACHE_KEYS_BY_PROVIDER.clear()
            return
        for key in _MODELS_CACHE_KEYS_BY_PROVIDER.pop(provider_id, set()):
            _MODELS_CACHE.pop(key, None)


async def test_provider(provider: dict, mode: str, store: ProviderStore | None = None,
                        query: str = "", offset: int = 0, limit: int = 50) -> dict:
    if mode not in ("models", "generation"):
        raise ProviderConfigError("INVALID_TEST_MODE")
    if mode == "models":
        result = await asyncio.to_thread(discover_models, provider, query, offset, limit)
        response = {
            "ok": result["available"], "code": result["code"], "models": result["items"],
            "total": result["total"], "offset": result["offset"],
            "nextOffset": result["nextOffset"], "cached": result["cached"],
            "available": result["available"],
        }
        if result["code"]:
            response["message"] = sanitize_error(ProviderConfigError(result["code"]),
                                                   ProviderSnapshot((provider,), (), deadline_ms(), "runtime"))
        return response
    snapshot = ProviderSnapshot((provider,), (), deadline_ms(), "runtime")
    synthetic = [{"role": "user", "content": "Responde exactamente: OK"}]
    try:
        text = await call_provider(snapshot, provider, provider["modelIds"][0], synthetic,
                                   "Responde con una sola palabra.", "OK", [], time.monotonic())
        return {"ok": True, "code": None, "text": text[:MAX_TEST_TEXT_LENGTH]}
    except Exception as error:
        code = sanitize_error(error, snapshot)
        return {"ok": False, "code": code, "message": code}
