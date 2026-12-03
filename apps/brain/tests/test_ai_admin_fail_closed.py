"""Todas las rutas administrativas AI fallan cerrado con configuración corrupta."""

import pytest
from fastapi.testclient import TestClient

import main
import provider_store as store
from provider_store import ProviderStore


def test_every_ai_admin_endpoint_returns_503_without_network(tmp_path, monkeypatch):
    corrupt = tmp_path / "ai_providers.json"
    corrupt.write_text("{corrupt", encoding="utf-8")
    monkeypatch.setattr(main, "AI_STORE", ProviderStore(corrupt))

    def no_network(*_args, **_kwargs):
        raise AssertionError("se intentó salida de red con configuración corrupta")

    monkeypatch.setattr(store.socket, "getaddrinfo", no_network)
    client = TestClient(main.app)
    requests = [
        ("GET", "/ai/config", None),
        ("GET", "/ai/audit", None),
        ("GET", "/ai/providers/groq/models", None),
        ("POST", "/ai/providers/groq/models/refresh", {}),
        ("POST", "/ai/providers", {"kind": "openai_compatible", "name": "X", "modelIds": ["m"]}),
        ("PATCH", "/ai/providers/groq", {"expectedVersion": 1, "provider": {"name": "X"}}),
        ("DELETE", "/ai/providers/groq?expectedVersion=1", None),
        ("PUT", "/ai/routing", {"expectedVersion": 1, "cascade": []}),
        ("POST", "/ai/provider-test", {"mode": "models", "providerId": "groq"}),
    ]
    for method, path, body in requests:
        response = client.request(method, path, json=body) if body is not None else client.request(method, path)
        assert response.status_code == 503, f"{method} {path}: {response.status_code}"
        assert response.json()["detail"]["code"] == "AI_CONFIG_UNAVAILABLE", (method, path, response.text)


def test_legacy_routing_reimport_endpoint_is_removed():
    response = TestClient(main.app).post("/ai/routing/reimport", json={})
    assert response.status_code == 404
