"""Persistencia privada, atómica y fail-closed del registry de proveedores."""

import json
import os
import socket
import stat

import pytest

import provider_store as store
from provider_registry import build_snapshot
from provider_store import (
    ProviderConfigError,
    ProviderInUse,
    ProviderStore,
    VersionConflict,
    _validate_url,
)
from provider_store import (
    public_config as store_public_config,
)


def _store(tmp_path):
    return ProviderStore(tmp_path / "ai_providers.json")


def test_legacy_configuration_keeps_every_primary_cascade(monkeypatch):
    monkeypatch.setattr(store, "GROQ_API_KEY", "g")
    monkeypatch.setattr(store, "OPENROUTER_API_KEY", "o")
    monkeypatch.setattr(store, "GEMINI_API_KEY", "m")
    for primary, expected in (
        ("gemini", ["gemini", "groq", "openrouter"]),
        ("groq", ["groq", "gemini", "openrouter"]),
        ("openrouter", ["openrouter", "gemini", "groq"]),
    ):
        monkeypatch.setattr(store, "BRAIN_PRIMARY_MODEL", primary)
        cascade = [entry["providerId"] for entry in store.legacy_data()["cascade"]]
        assert cascade == expected


def test_private_file_is_atomic_restartable_and_sanitized(tmp_path):
    active = _store(tmp_path)
    result = active.create_provider({
        "kind": "openai_compatible", "name": "Omni fake", "baseUrl": "http://127.0.0.1:9/v1",
        "auth": "bearer", "modelIds": ["model-a"], "allowPrivateNetwork": True,
        "secret": {"action": "set", "value": "super-secret"},
    }, "admin", "req-1")
    assert result["configVersion"] == 2
    path = active.path
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    raw = path.read_text(encoding="utf-8")
    assert "super-secret" in raw  # secreto en disco privado, nunca en DTO
    public = json.dumps(result)
    assert "super-secret" not in public
    assert "apiKeyRef" not in public
    provider = result["providers"][-1]
    assert provider["secretConfigured"] is True
    assert provider["source"] == "runtime"

    restarted = _store(tmp_path)
    assert restarted.config()["configVersion"] == 2
    assert restarted.config()["providers"][-1]["id"] == provider["id"]
    snapshot = build_snapshot(restarted)
    assert snapshot.source == "runtime"
    assert snapshot.provider(provider["id"])["modelIds"] == ["model-a"]


def test_idempotency_conflict_and_provider_in_use(tmp_path):
    active = _store(tmp_path)
    created = active.create_provider({
        "kind": "openai_compatible", "name": "Fake", "baseUrl": "https://93.184.216.34/v1",
        "modelIds": ["m1"], "auth": "none",
    }, "admin", "req-1")
    provider_id = created["providers"][-1]["id"]
    version = created["configVersion"]
    assert active.set_routing([{"providerId": provider_id, "modelId": "m1"}], version, "admin", "req-2")["configVersion"] == version + 1
    with pytest.raises(ProviderInUse):
        active.delete_provider(provider_id, version + 1, "admin", "req-3")
    with pytest.raises(VersionConflict):
        active.delete_provider(provider_id, version, "admin", "req-4")
    unchanged = active.update_provider(provider_id, {
        "name": "Fake", "baseUrl": "https://93.184.216.34/v1", "modelIds": ["m1"], "auth": "none",
    }, version + 1, "admin", "req-5")
    assert unchanged["configVersion"] == version + 1  # idempotente

    active.set_routing([], version + 1, "admin", "req-6")
    deleted = active.delete_provider(provider_id, version + 2, "admin", "req-7")
    assert all(item["id"] != provider_id for item in deleted["providers"])


def test_audit_is_bounded_and_never_contains_secret_values(tmp_path):
    active = _store(tmp_path)
    created = active.create_provider({
        "kind": "openai_compatible", "name": "Fake", "baseUrl": "https://93.184.216.34/v1",
        "modelIds": ["m"], "secret": {"action": "set", "value": "secret-value"},
    }, "admin", "req-1")
    provider_id = created["providers"][-1]["id"]
    version = created["configVersion"]
    for index in range(store.MAX_AUDIT + 5):
        cascade = [{"providerId": provider_id, "modelId": "m"}] if index % 2 == 0 else []
        result = active.set_routing(cascade, version, "admin", f"req-{index}")
        version = result["configVersion"]
    audit = active.audit()
    assert len(audit) == store.MAX_AUDIT
    assert "secret-value" not in json.dumps(audit)


def test_corrupt_file_fails_closed(tmp_path):
    active = _store(tmp_path)
    active.path.write_text('{"schemaVersion": 1,', encoding="utf-8")
    with pytest.raises(ProviderConfigError, match="CONFIG_CORRUPT"):
        active.data()
    with pytest.raises(ProviderConfigError, match="CONFIG_CORRUPT"):
        build_snapshot(active)
    with pytest.raises(ProviderConfigError, match="CONFIG_CORRUPT"):
        _store(tmp_path).config()


def test_network_target_policy():
    with pytest.raises(ProviderConfigError, match="PRIVATE_TARGET_NOT_ALLOWED"):
        _validate_url("http://169.254.169.254/latest/meta-data", False)
    with pytest.raises(ProviderConfigError, match="PRIVATE_TARGET_NOT_ALLOWED"):
        _validate_url("http://127.0.0.1:8080/v1", False)
    with pytest.raises(ProviderConfigError, match="INVALID_URL"):
        _validate_url("https://user:pass@example.invalid/v1", True)
    with pytest.raises(ProviderConfigError, match="INVALID_URL"):
        _validate_url("ftp://example.invalid/v1", True)
    assert _validate_url("http://127.0.0.1:8080/v1", True) == "http://127.0.0.1:8080/v1"
    assert "source" in store_public_config(store.legacy_data())


def test_special_targets_are_blocked_even_with_allow_private():
    for url in (
        "http://169.254.169.254/latest/meta-data",
        "http://metadata.google.internal/computeMetadata/v1",
        "http://[fd00:ec2::254]/latest",
        "http://224.0.0.1/v1",
        "http://0.0.0.0/v1",
        "http://240.0.0.1/v1",
        "http://::ffff:169.254.169.254/v1",
    ):
        with pytest.raises(ProviderConfigError):
            _validate_url(url, True)
    assert _validate_url("http://10.0.0.5/v1", True) == "http://10.0.0.5/v1"
    with pytest.raises(ProviderConfigError, match="PRIVATE_TARGET_NOT_ALLOWED"):
        _validate_url("http://10.0.0.5/v1", False)


def test_dns_resolution_is_checked_and_rechecked_before_connect(monkeypatch):
    def forbidden_dns(*_args, **_kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 0))]

    monkeypatch.setattr(store.socket, "getaddrinfo", forbidden_dns)
    with pytest.raises(ProviderConfigError, match="PRIVATE_TARGET_NOT_ALLOWED"):
        _validate_url("https://evil.example/v1", True)

    public_first = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]
    monkeypatch.setattr(store.socket, "getaddrinfo", lambda *_a, **_k: public_first)
    assert _validate_url("https://public.example/v1", False) == "https://public.example/v1"

    # Un rebinding entre validación y conexión vuelve a detectarse.
    state = {"calls": 0}

    def rebinding(*_a, **_k):
        state["calls"] += 1
        if state["calls"] == 1:
            return public_first
        return forbidden_dns()

    monkeypatch.setattr(store.socket, "getaddrinfo", rebinding)
    _validate_url("https://public.example/v1", False)
    with pytest.raises(ProviderConfigError, match="PRIVATE_TARGET_NOT_ALLOWED"):
        store.assert_safe_target("https://public.example/v1", False)


def test_config_path_environment_override(monkeypatch, tmp_path):
    monkeypatch.setenv("BRAIN_PROVIDERS_CONFIG_PATH", str(tmp_path / "custom.json"))
    assert ProviderStore().path == tmp_path / "custom.json"
    monkeypatch.delenv("BRAIN_PROVIDERS_CONFIG_PATH")
    assert ProviderStore().path.name == "ai_providers.json"


def test_no_environment_secret_leaks_into_public_dto(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "env-secret")
    monkeypatch.setattr(store, "GROQ_API_KEY", "env-secret")
    dto = store_public_config(store.legacy_data())
    assert dto["providers"][0]["source"] == "env"
    assert "env-secret" not in json.dumps(dto)


def test_mutations_return_the_same_contract_shape_as_reads(tmp_path):
    """Regresión: las mutaciones devolvían un DTO sin deadlineMs.

    El contrato AIConfigResponse exige deadlineMs; sin él el Gateway rechazaba
    la respuesta (503) aunque la mutación sí se aplicara en disco.
    """
    active = _store(tmp_path)
    created = active.create_provider({
        "id": "custom-1", "kind": "openai_compatible", "name": "Custom",
        "baseUrl": "https://openrouter.ai/api/v1", "auth": "none",
        "modelIds": ["model-a"], "timeoutMs": 25000, "enabled": True,
        "allowPrivateNetwork": False,
    }, "actor", "req-1")

    for payload in (created, active.config()):
        assert payload["deadlineMs"] == store.deadline_ms()
        assert set(payload) == {
            "schemaVersion", "configVersion", "source", "deadlineMs", "providers", "cascade",
        }
