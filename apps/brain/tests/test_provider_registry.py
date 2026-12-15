"""Registry, cascade deadline y adapter OpenAI-compatible con servidor falso."""

import asyncio
import json
import socket
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar

import pytest

import provider_registry as registry
import provider_store as store
from provider_registry import (
    ProviderSnapshot,
    build_snapshot,
    call_provider,
    discover_models,
    generate_with_snapshot,
)
from provider_registry import (
    test_provider as run_provider_test,
)
from provider_store import (
    ProviderConfigError,
    ProviderStore,
    _apply_secret,
    _normalize_provider,
)


class FakeProviderHandler(BaseHTTPRequestHandler):
    calls: ClassVar[list] = []
    models_available: ClassVar[bool] = True
    models_status: ClassVar[int] = 200
    models_error_body: ClassVar[str] = ""
    chat_status: ClassVar[int] = 200
    chat_error_body: ClassVar[str] = ""
    chat_content: ClassVar[str] = "OK"

    def log_message(self, *_args):
        pass

    def _json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/v1/models"):
            if not self.models_available:
                return self._json(404, {"error": "not found"})
            if self.models_status != 200:
                return self._json(self.models_status, {"error": self.models_error_body})
            return self._json(200, {"data": [{"id": "fake-model"}, {"id": "otro-modelo"}]})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("content-length", "0"))
        body = self.rfile.read(length)
        self.calls.append((self.path, dict(self.headers), body))
        if self.chat_status != 200:
            return self._json(self.chat_status, {"error": self.chat_error_body})
        self._json(200, {
            "id": "chatcmpl-test", "object": "chat.completion", "created": 0, "model": "fake-model",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": self.chat_content}, "finish_reason": "stop"}],
        })


@pytest.fixture
def fake_provider_server():
    FakeProviderHandler.calls = []
    FakeProviderHandler.models_available = True
    FakeProviderHandler.models_status = 200
    FakeProviderHandler.models_error_body = ""
    FakeProviderHandler.chat_status = 200
    FakeProviderHandler.chat_error_body = ""
    FakeProviderHandler.chat_content = "OK"
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeProviderHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def _custom_provider(base_url, secret="test-key", models=None):
    raw = {
        "kind": "openai_compatible", "name": "Fake OpenAI", "baseUrl": base_url,
        "auth": "bearer", "modelIds": models or ["fake-model"],
        "allowPrivateNetwork": True, "secret": {"action": "set", "value": secret},
    }
    return _normalize_provider(_apply_secret(raw, None), None)


def test_migrated_cascade_falls_back_and_keeps_history(monkeypatch, tmp_path):
    monkeypatch.setenv("GROQ_API_KEY", "g")
    monkeypatch.setenv("OPENROUTER_API_KEY", "o")
    monkeypatch.setenv("GEMINI_API_KEY", "m")
    monkeypatch.setenv("BRAIN_PRIMARY_MODEL", "gemini")
    snapshot = build_snapshot(ProviderStore(tmp_path / "ai_providers.json"))
    assert snapshot.source == "runtime"
    assert [entry["providerId"] for entry in snapshot.cascade] == ["gemini", "groq", "openrouter"]

    def fake_invoke(provider, _model, _messages, _timeout, _system, _message, _history, _audio=None):
        if provider["kind"] == "gemini":
            raise RuntimeError("sin clave")
        return "respuesta"

    monkeypatch.setattr(registry, "_invoke", fake_invoke)
    text, label, history = asyncio.run(generate_with_snapshot(snapshot, "sys", "hola", []))
    assert text == "respuesta"
    assert label.startswith("Groq")
    assert history[-1] == {"role": "assistant", "content": "respuesta"}


def test_deadline_caps_each_attempt(monkeypatch):
    monkeypatch.setenv("BRAIN_PROVIDER_DEADLINE_MS", "1000")
    provider = _custom_provider("http://127.0.0.1:9/v1")
    snapshot = ProviderSnapshot((provider,), ({"providerId": provider["id"], "modelId": "fake-model"},),
                                registry.deadline_ms(), "runtime")
    assert snapshot.deadline_ms == 1000
    started = time.monotonic()

    def slow(*_args, **_kwargs):
        time.sleep(2)
        return "tarde"

    monkeypatch.setattr(registry, "_invoke", slow)
    with pytest.raises((TimeoutError, asyncio.TimeoutError)):
        asyncio.run(call_provider(snapshot, provider, "fake-model", [], "sys", "hola", [], started))
    assert time.monotonic() - started < 2.5


def test_secret_never_appears_in_errors(monkeypatch):
    provider = _custom_provider("https://93.184.216.34/v1", secret="super-secret")
    snapshot = ProviderSnapshot((provider,), ({"providerId": provider["id"], "modelId": "fake-model"},),
                                5000, "runtime")

    def leak(*_args, **_kwargs):
        raise RuntimeError("fallo con super-secret")

    monkeypatch.setattr(registry, "_invoke", leak)
    with pytest.raises(RuntimeError) as caught:
        asyncio.run(generate_with_snapshot(snapshot, "sys", "hola", []))
    assert "super-secret" not in str(caught.value)


@pytest.mark.parametrize(("status", "expected"), [
    (401, "HTTP_401_AUTH_REJECTED"),
    (403, "HTTP_403_AUTH_REJECTED"),
    (404, "HTTP_404_NOT_FOUND"),
    (408, "HTTP_408_TIMEOUT"),
    (429, "HTTP_429_RATE_LIMITED"),
    (500, "HTTP_500_UPSTREAM_ERROR"),
])
def test_http_error_diagnostics_use_status_category_only(status, expected):
    request = registry._httpx.Request("POST", "https://provider.test/v1/chat/completions?token=secret-value")
    response = registry._httpx.Response(status, request=request, text="upstream body with secret-value and customer text")
    error = registry._httpx.HTTPStatusError("secret-value in exception text", request=request, response=response)

    diagnostic = registry.sanitize_error(error)

    assert diagnostic == expected
    assert "secret-value" not in diagnostic
    assert "customer text" not in diagnostic
    assert "provider.test" not in diagnostic


def test_non_http_provider_errors_have_safe_categories_only():
    assert registry.sanitize_error(TimeoutError("private timeout detail")) == "PROVIDER_TIMEOUT"
    assert registry.sanitize_error(socket.gaierror("private resolver detail")) == "DNS_UNAVAILABLE"
    assert registry.sanitize_error(registry._httpx.ConnectError("private connection detail")) == "CONNECTION_FAILED"
    assert registry.sanitize_error(RuntimeError("private provider response")) == "PROVIDER_REQUEST_FAILED"


def test_wrapped_tls_provider_error_keeps_tls_category_without_details():
    error = registry._httpx.ConnectError("private connection detail")
    error.__cause__ = ssl.SSLError("private certificate detail")

    diagnostic = registry.sanitize_error(error)

    assert diagnostic == "TLS_ERROR"
    assert "private" not in diagnostic


def test_generation_provider_test_returns_http_status_without_body_or_secret(fake_provider_server):
    FakeProviderHandler.chat_status = 429
    FakeProviderHandler.chat_error_body = "upstream-private-body super-secret-key"
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base, secret="super-secret-key")

    result = asyncio.run(run_provider_test(provider, "generation", None))

    assert result == {
        "ok": False,
        "code": "HTTP_429_RATE_LIMITED",
        "message": "HTTP_429_RATE_LIMITED",
    }
    assert "upstream-private-body" not in json.dumps(result)
    assert "super-secret-key" not in json.dumps(result)


def test_generation_failure_logs_and_returns_safe_http_status(fake_provider_server, monkeypatch):
    FakeProviderHandler.chat_status = 429
    FakeProviderHandler.chat_error_body = "upstream-private-body super-secret-key"
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base, secret="super-secret-key")
    snapshot = ProviderSnapshot((provider,), ({"providerId": provider["id"], "modelId": "fake-model"},),
                                5000, "runtime")
    logged = []
    monkeypatch.setattr(registry.log, "info", logged.append)

    with pytest.raises(RuntimeError) as caught:
        asyncio.run(generate_with_snapshot(snapshot, "sys", "hola", []))

    assert "HTTP_429_RATE_LIMITED" in str(caught.value)
    assert "upstream-private-body" not in str(caught.value)
    assert "super-secret-key" not in str(caught.value)
    assert len(logged) == 1
    assert "HTTP_429_RATE_LIMITED" in logged[0]
    assert "upstream-private-body" not in logged[0]
    assert "super-secret-key" not in logged[0]


def test_models_provider_test_returns_http_status_without_body_or_secret(fake_provider_server):
    FakeProviderHandler.models_status = 401
    FakeProviderHandler.models_error_body = "upstream-private-body super-secret-key"
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base, secret="super-secret-key")

    result = asyncio.run(run_provider_test(provider, "models", None))

    assert result["ok"] is False
    assert result["available"] is False
    assert result["code"] == "HTTP_401_AUTH_REJECTED"
    assert result["message"] == "HTTP_401_AUTH_REJECTED"
    assert "upstream-private-body" not in json.dumps(result)
    assert "super-secret-key" not in json.dumps(result)


def test_models_discovery_and_manual_chat_with_fake_server(fake_provider_server):
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    page = discover_models(provider, query="fake", offset=0, limit=10)
    assert page["items"] == ["fake-model"]
    assert page["total"] == 1
    assert page["available"] is True
    assert page["cached"] is False
    assert discover_models(provider)["cached"] is True

    result = asyncio.run(run_provider_test(provider, "generation", None))
    assert result["ok"] is True
    assert result["text"] == "OK"
    path, headers, body = FakeProviderHandler.calls[-1]
    assert path == "/v1/chat/completions"
    assert headers.get("authorization") == "Bearer test-key"
    payload = json.loads(body)
    assert payload["model"] == "fake-model"
    assert "OK" in payload["messages"][-1]["content"]
    assert payload.get("stream", False) is False


def test_missing_models_endpoint_does_not_block_manual_models(fake_provider_server):
    FakeProviderHandler.models_available = False
    provider = _custom_provider(f"http://127.0.0.1:{fake_provider_server.server_port}/v1",
                                models=["manual-id"])
    page = discover_models(provider)
    assert page["available"] is False
    assert page["items"] == []
    assert provider["modelIds"] == ["manual-id"]


def test_discovery_rejects_oversized_page():
    provider = _custom_provider("http://127.0.0.1:9/v1")
    with pytest.raises(ProviderConfigError, match="INVALID_PAGE"):
        discover_models(provider, limit=500)


def test_validated_ip_is_pinned_to_the_real_connection(monkeypatch, fake_provider_server):
    """Si DNS cambia a metadata después de validar, la conexión sigue en la IP validada."""
    port = fake_provider_server.server_port
    calls = {"count": 0}

    def rotating_dns(*_args, **_kwargs):
        calls["count"] += 1
        ip = "127.0.0.1" if calls["count"] <= 4 else "169.254.169.254"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]

    monkeypatch.setattr(store.socket, "getaddrinfo", rotating_dns)
    provider = _normalize_provider({
        "kind": "openai_compatible", "name": "Rebinding", "baseUrl": f"http://rebind.test:{port}/v1",
        "auth": "none", "modelIds": ["fake-model"], "allowPrivateNetwork": True,
    })
    result = asyncio.run(run_provider_test(provider, "generation", None))
    assert result["ok"] is True, (result, calls["count"])
    assert result["text"] == "OK"
    assert FakeProviderHandler.calls[-1][0] == "/v1/chat/completions"
    assert calls["count"] == 4  # validaciones; la conexión usó la IP fijada sin resolver de nuevo


def test_auth_none_does_not_send_authorization(fake_provider_server):
    provider = _normalize_provider({
        "kind": "openai_compatible", "name": "Sin auth", "baseUrl": f"http://127.0.0.1:{fake_provider_server.server_port}/v1",
        "auth": "none", "modelIds": ["fake-model"], "allowPrivateNetwork": True,
    })
    result = asyncio.run(run_provider_test(provider, "generation", None))
    assert result["ok"] is True
    headers = FakeProviderHandler.calls[-1][1]
    assert not any(key.lower() == "authorization" for key in headers)


def test_proxy_environment_is_ignored(monkeypatch, fake_provider_server):
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:9")
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:9")
    registry.clear_models_cache()
    provider = _custom_provider(f"http://127.0.0.1:{fake_provider_server.server_port}/v1")
    page = discover_models(provider)
    assert page["cached"] is False
    assert "fake-model" in page["items"]
    assert page["available"] is True  # el proxy del entorno (127.0.0.1:9) no se usó


def test_health_reflects_effective_cascade(monkeypatch, tmp_path):
    monkeypatch.setenv("GROQ_API_KEY", "g")
    monkeypatch.setenv("OPENROUTER_API_KEY", "o")
    monkeypatch.setenv("GEMINI_API_KEY", "e")
    monkeypatch.setenv("BRAIN_PRIMARY_MODEL", "groq")
    active = ProviderStore(tmp_path / "ai_providers.json")
    data = active.data()
    snapshot = build_snapshot(active)
    from provider_registry import health_providers
    health = health_providers(snapshot)
    assert health["primary"].startswith("Groq (")
    assert len(health["fallbacks"]) == 2
    assert data["cascade"][0]["providerId"] == "groq"


def test_reference_audio_is_a_valid_wav():
    import base64

    audio = registry._reference_audio()
    assert audio["mime"] == "audio/wav"
    assert audio["format"] == "wav"
    raw = base64.b64decode(audio["data"])
    assert raw[:4] == b"RIFF"
    assert raw[8:12] == b"WAVE"


def test_openai_probe_sends_native_audio_part(fake_provider_server):
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    result = asyncio.run(registry.probe_audio(provider, "fake-model"))
    assert result["status"] == "verified"
    path, _headers, body = FakeProviderHandler.calls[-1]
    assert path == "/v1/chat/completions"
    payload = json.loads(body)
    parts = payload["messages"][-1]["content"]
    audio_parts = [part for part in parts if part.get("type") == "input_audio"]
    assert len(audio_parts) == 1
    assert audio_parts[0]["input_audio"]["format"] == "wav"
    assert audio_parts[0]["input_audio"]["data"]


def test_probe_marks_unsupported_on_4xx(fake_provider_server):
    FakeProviderHandler.chat_status = 400
    FakeProviderHandler.chat_error_body = "audio not supported"
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base, secret="super-secret-key")
    result = asyncio.run(registry.probe_audio(provider, "fake-model"))
    assert result["status"] == "unsupported"
    assert result["code"].startswith("HTTP_400")
    assert "super-secret-key" not in json.dumps(result)
    assert "audio not supported" not in json.dumps(result)


def test_probe_marks_error_on_empty_text(fake_provider_server):
    # 200 OK pero sin texto: el modelo aceptó audio pero no devolvió nada.
    # No debe marcarse verified (inconcluyente -> error).
    FakeProviderHandler.chat_content = ""
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    result = asyncio.run(registry.probe_audio(provider, "fake-model"))
    assert result["status"] == "error"
    assert result["code"] == "EMPTY_PROVIDER_RESPONSE"


def test_probe_marks_error_on_transient(fake_provider_server):
    FakeProviderHandler.chat_status = 503
    FakeProviderHandler.chat_error_body = "upstream down"
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    result = asyncio.run(registry.probe_audio(provider, "fake-model"))
    assert result["status"] == "error"
    assert result["code"].startswith("HTTP_503")


def test_openai_audio_only_folds_empty_turn_and_keeps_generic_prompt(fake_provider_server):
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    snapshot = ProviderSnapshot((provider,),
                                ({"providerId": provider["id"], "modelId": "fake-model"},),
                                5000, "runtime")
    audio = {"data": "AAAA", "mime": "audio/wav", "format": "wav"}
    text, _label, _history = asyncio.run(
        generate_with_snapshot(snapshot, "sys", "", [], audio))
    assert text == "OK"
    _path, _headers, body = FakeProviderHandler.calls[-1]
    payload = json.loads(body)
    # No blank user turn left behind by the folded message.
    assert all(msg.get("content") != "" for msg in payload["messages"])
    parts = payload["messages"][-1]["content"]
    text_parts = [part for part in parts if part.get("type") == "text"]
    audio_parts = [part for part in parts if part.get("type") == "input_audio"]
    assert len(audio_parts) == 1
    assert text_parts and "Transcribe" in text_parts[0]["text"]


def test_openai_mixed_text_and_audio_keeps_user_text(fake_provider_server):
    base = f"http://127.0.0.1:{fake_provider_server.server_port}/v1"
    provider = _custom_provider(base)
    snapshot = ProviderSnapshot((provider,),
                                ({"providerId": provider["id"], "modelId": "fake-model"},),
                                5000, "runtime")
    audio = {"data": "AAAA", "mime": "audio/wav", "format": "wav"}
    text, _label, _history = asyncio.run(
        generate_with_snapshot(snapshot, "sys", "mira esto", [], audio))
    assert text == "OK"
    _path, _headers, body = FakeProviderHandler.calls[-1]
    payload = json.loads(body)
    last = payload["messages"][-1]
    assert last["role"] == "user"
    parts = last["content"]
    text_parts = [part for part in parts if part.get("type") == "text"]
    audio_parts = [part for part in parts if part.get("type") == "input_audio"]
    assert len(audio_parts) == 1
    assert text_parts and text_parts[0]["text"] == "mira esto"
    # The real text replaces the generic transcribe prompt ...
    assert all("Transcribe" not in part.get("text", "") for part in text_parts)
    # ... and is not duplicated as a separate plain user turn.
    assert all(msg.get("content") != "mira esto" for msg in payload["messages"])


def test_generate_forwards_native_audio_to_the_provider(monkeypatch):
    provider = _custom_provider("https://93.184.216.34/v1")
    snapshot = ProviderSnapshot((provider,),
                                ({"providerId": provider["id"], "modelId": "fake-model"},),
                                5000, "runtime")
    seen = {}

    def fake_invoke(provider, model, messages, timeout, system, message, history, audio=None):
        seen["audio"] = audio
        return "ok"

    monkeypatch.setattr(registry, "_invoke", fake_invoke)
    audio = {"data": "AAAA", "mime": "audio/wav", "format": "wav"}
    text, _label, _history = asyncio.run(
        generate_with_snapshot(snapshot, "sys", "hola", [], audio))
    assert text == "ok"
    assert seen["audio"] == audio
