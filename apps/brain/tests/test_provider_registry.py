"""Registry, cascade deadline y adapter OpenAI-compatible con servidor falso."""

import asyncio
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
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
            return self._json(200, {"data": [{"id": "fake-model"}, {"id": "otro-modelo"}]})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("content-length", "0"))
        body = self.rfile.read(length)
        self.calls.append((self.path, dict(self.headers), body))
        self._json(200, {
            "id": "chatcmpl-test", "object": "chat.completion", "created": 0, "model": "fake-model",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}],
        })


@pytest.fixture
def fake_provider_server():
    FakeProviderHandler.calls = []
    FakeProviderHandler.models_available = True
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


def test_legacy_cascade_falls_back_and_keeps_history(monkeypatch):
    monkeypatch.setattr(store, "GROQ_API_KEY", "g")
    monkeypatch.setattr(store, "OPENROUTER_API_KEY", "o")
    monkeypatch.setattr(store, "GEMINI_API_KEY", "m")
    monkeypatch.setattr(store, "BRAIN_PRIMARY_MODEL", "gemini")
    snapshot = build_snapshot(ProviderStore(Path("/nonexistent")))
    assert snapshot.source == "legacy"
    assert [entry["providerId"] for entry in snapshot.cascade] == ["gemini", "groq", "openrouter"]

    def fake_invoke(provider, _model, _messages, _timeout, _system, _message, _history):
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


def test_health_reflects_effective_cascade(monkeypatch):
    monkeypatch.setattr(store, "GROQ_API_KEY", "g")
    monkeypatch.setattr(store, "BRAIN_PRIMARY_MODEL", "groq")
    data = store.legacy_data()
    snapshot = build_snapshot(ProviderStore(Path("/nonexistent")))
    from provider_registry import health_providers
    health = health_providers(snapshot)
    assert health["primary"].startswith("Groq (")
    assert len(health["fallbacks"]) == 2
    assert data["cascade"][0]["providerId"] == "groq"
