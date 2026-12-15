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


def test_one_time_environment_import_keeps_every_primary_cascade(monkeypatch, tmp_path):
    for primary, expected in (
        ("gemini", ["gemini", "groq", "openrouter"]),
        ("groq", ["groq", "gemini", "openrouter"]),
        ("openrouter", ["openrouter", "gemini", "groq"]),
    ):
        monkeypatch.setenv("GROQ_API_KEY", "groq-migration-secret")
        monkeypatch.setenv("OPENROUTER_API_KEY", "openrouter-migration-secret")
        monkeypatch.setenv("GEMINI_API_KEY", "gemini-migration-secret")
        monkeypatch.setenv("BRAIN_PRIMARY_MODEL", primary)
        active = ProviderStore(tmp_path / primary / "ai_providers.json")
        public = active.config()
        cascade = [entry["providerId"] for entry in public["cascade"]]
        assert cascade == expected
        assert public["source"] == "runtime"
        assert all(provider["secretSource"] == "runtime" for provider in public["providers"])
        raw = json.loads(active.path.read_text(encoding="utf-8"))
        secrets = {provider["id"]: provider["apiKeyRef"] for provider in raw["providers"]}
        assert secrets == {
            "groq": "groq-migration-secret",
            "openrouter": "openrouter-migration-secret",
            "gemini": "gemini-migration-secret",
        }
        assert stat.S_IMODE(active.path.stat().st_mode) == 0o600
        assert all(name not in os.environ for name in store.LEGACY_PROVIDER_ENV_NAMES)


def test_one_time_import_without_any_legacy_key_seeds_nothing(monkeypatch, tmp_path):
    for name in ("GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    active = ProviderStore(tmp_path / "ai_providers.json")
    public = active.config()
    assert public["providers"] == []
    assert public["cascade"] == []
    raw = json.loads(active.path.read_text(encoding="utf-8"))
    assert raw["providers"] == []
    assert raw["cascade"] == []


def test_one_time_import_seeds_only_providers_with_a_legacy_key(monkeypatch, tmp_path):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("OPENROUTER_API_KEY", "openrouter-only-secret")
    monkeypatch.setenv("BRAIN_PRIMARY_MODEL", "gemini")
    active = ProviderStore(tmp_path / "ai_providers.json")
    public = active.config()
    assert [provider["id"] for provider in public["providers"]] == ["openrouter"]
    assert [entry["providerId"] for entry in public["cascade"]] == ["openrouter"]


def test_runtime_file_stays_authoritative_after_legacy_import(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENROUTER_API_KEY", "first-secret")
    monkeypatch.setenv("OPENROUTER_MODEL", "first-model")
    active = ProviderStore(tmp_path / "ai_providers.json")
    first = active.config()
    original = active.path.read_bytes()
    assert next(p for p in first["providers"] if p["kind"] == "openrouter")["modelIds"] == ["first-model"]

    monkeypatch.setenv("OPENROUTER_API_KEY", "later-secret")
    monkeypatch.setenv("OPENROUTER_MODEL", "later-model")
    restarted = ProviderStore(active.path)
    second = restarted.config()
    openrouter = next(p for p in second["providers"] if p["kind"] == "openrouter")
    assert openrouter["modelIds"] == ["first-model"]
    assert openrouter["secretConfigured"] is True
    assert active.path.read_bytes() == original
    assert "later-secret" not in active.path.read_text(encoding="utf-8")


def test_existing_env_secret_reference_is_promoted_atomically(monkeypatch, tmp_path):
    path = tmp_path / "ai_providers.json"
    data = {
        "schemaVersion": 1,
        "configVersion": 7,
        "providers": [{
            "id": "openrouter-old", "kind": "openrouter", "name": "OpenRouter",
            "baseUrl": "https://openrouter.ai/api/v1", "auth": "bearer",
            "apiKeyRef": "env:OPENROUTER_API_KEY", "modelIds": ["user/model"],
            "timeoutMs": 27000, "enabled": True, "allowPrivateNetwork": False,
        }],
        "cascade": [{"providerId": "openrouter-old", "modelId": "user/model"}],
        "audit": [],
    }
    path.write_text(json.dumps(data), encoding="utf-8")
    path.chmod(0o600)
    monkeypatch.setenv("OPENROUTER_API_KEY", "preserve-this-key")

    result = ProviderStore(path).config()

    migrated = json.loads(path.read_text(encoding="utf-8"))
    assert result["configVersion"] == 8
    assert result["source"] == "runtime"
    assert result["cascade"] == data["cascade"]
    assert migrated["providers"][0]["modelIds"] == ["user/model"]
    assert migrated["providers"][0]["timeoutMs"] == 27000
    assert migrated["providers"][0]["apiKeyRef"] == "preserve-this-key"
    assert migrated["audit"][-1]["action"] == "provider.env-secret-import"
    assert "preserve-this-key" not in json.dumps(result)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert "OPENROUTER_API_KEY" not in os.environ


def test_missing_env_secret_for_existing_reference_fails_without_changing_file(monkeypatch, tmp_path):
    path = tmp_path / "ai_providers.json"
    data = {
        "schemaVersion": 1,
        "configVersion": 3,
        "providers": [{
            "id": "openrouter-old", "kind": "openrouter", "name": "OpenRouter",
            "baseUrl": "https://openrouter.ai/api/v1", "auth": "bearer",
            "apiKeyRef": "env:OPENROUTER_API_KEY", "modelIds": ["user/model"],
            "timeoutMs": 25000, "enabled": True, "allowPrivateNetwork": False,
        }],
        "cascade": [{"providerId": "openrouter-old", "modelId": "user/model"}],
        "audit": [],
    }
    path.write_text(json.dumps(data), encoding="utf-8")
    before = path.read_bytes()
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    with pytest.raises(ProviderConfigError, match="MIGRATION_SECRET_MISSING") as caught:
        ProviderStore(path).config()

    assert "OPENROUTER_API_KEY" not in str(caught.value)
    assert path.read_bytes() == before


@pytest.mark.parametrize("env_name", ["AWS_SECRET_ACCESS_KEY", "BRAIN_API_KEY"])
def test_unapproved_env_secret_reference_fails_without_reading_or_writing(env_name, monkeypatch, tmp_path):
    path = tmp_path / "ai_providers.json"
    data = {
        "schemaVersion": 1,
        "configVersion": 3,
        "providers": [{
            "id": "openrouter-old", "kind": "openrouter", "name": "OpenRouter",
            "baseUrl": "https://openrouter.ai/api/v1", "auth": "bearer",
            "apiKeyRef": f"env:{env_name}", "modelIds": ["user/model"],
            "timeoutMs": 25000, "enabled": True, "allowPrivateNetwork": False,
        }],
        "cascade": [{"providerId": "openrouter-old", "modelId": "user/model"}],
        "audit": [],
    }
    path.write_text(json.dumps(data), encoding="utf-8")
    before = path.read_bytes()
    monkeypatch.setenv(env_name, "unrelated-secret-canary")

    with pytest.raises(ProviderConfigError, match="UNSUPPORTED_SECRET_REFERENCE") as caught:
        ProviderStore(path).config()

    assert "unrelated-secret-canary" not in str(caught.value)
    assert path.read_bytes() == before


def test_initial_import_never_overwrites_a_concurrent_runtime_file(monkeypatch, tmp_path):
    path = tmp_path / "ai_providers.json"
    active = ProviderStore(path)
    existing = {
        "schemaVersion": 1,
        "configVersion": 12,
        "providers": [{
            "id": "user-provider", "kind": "openai", "name": "User provider",
            "baseUrl": "https://api.openai.com/v1", "auth": "bearer",
            "apiKeyRef": "runtime-key", "modelIds": ["user-model"],
            "timeoutMs": 41000, "enabled": True, "allowPrivateNetwork": False,
        }],
        "cascade": [{"providerId": "user-provider", "modelId": "user-model"}],
        "audit": [],
    }

    def concurrent_link(_source, destination):
        path.write_text(json.dumps(existing), encoding="utf-8")
        path.chmod(0o600)
        raise FileExistsError(destination)

    monkeypatch.setattr(store.os, "link", concurrent_link, raising=False)
    result = active.config()

    assert result["configVersion"] == 12
    assert result["providers"][0]["id"] == "user-provider"
    assert result["cascade"] == existing["cascade"]
    assert json.loads(path.read_text(encoding="utf-8")) == existing


def test_initial_import_works_without_os_link(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENROUTER_API_KEY", "termux-secret")
    monkeypatch.setattr(store.os, "link", None, raising=False)
    active = ProviderStore(tmp_path / "ai_providers.json")

    result = active.config()

    assert result["source"] == "runtime"
    assert stat.S_IMODE(active.path.stat().st_mode) == 0o600


def test_initial_import_without_os_link_never_overwrites_a_concurrent_file(monkeypatch, tmp_path):
    path = tmp_path / "ai_providers.json"
    active = ProviderStore(path)
    existing = {
        "schemaVersion": 1,
        "configVersion": 12,
        "providers": [{
            "id": "user-provider", "kind": "openai", "name": "User provider",
            "baseUrl": "https://api.openai.com/v1", "auth": "bearer",
            "apiKeyRef": "runtime-key", "modelIds": ["user-model"],
            "timeoutMs": 41000, "enabled": True, "allowPrivateNetwork": False,
        }],
        "cascade": [{"providerId": "user-provider", "modelId": "user-model"}],
        "audit": [],
    }
    monkeypatch.setattr(store.os, "link", None, raising=False)
    real_open = store.os.open

    def concurrent_open(target, flags, mode=0o777):
        if target == path and flags & store.os.O_CREAT:
            path.write_text(json.dumps(existing), encoding="utf-8")
            path.chmod(0o600)
            raise FileExistsError(target)
        return real_open(target, flags, mode)

    monkeypatch.setattr(store.os, "open", concurrent_open)
    result = active.config()

    assert result["configVersion"] == 12
    assert json.loads(path.read_text(encoding="utf-8")) == existing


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
    assert store_public_config({
        "schemaVersion": 1, "configVersion": 1, "providers": [], "cascade": [], "audit": [],
    })["source"] == "runtime"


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


def test_migrated_environment_secret_never_leaks_into_public_dto(monkeypatch, tmp_path):
    monkeypatch.setenv("GROQ_API_KEY", "env-secret")
    dto = ProviderStore(tmp_path / "ai_providers.json").config()
    groq = next(provider for provider in dto["providers"] if provider["kind"] == "groq")
    assert groq["source"] == "runtime"
    assert groq["secretSource"] == "runtime"
    assert groq["secretConfigured"] is True
    assert "env-secret" not in json.dumps(dto)


def test_generation_verification_is_durable_and_does_not_bump_version(tmp_path):
    active = _store(tmp_path)
    created = active.create_provider({
        "id": "custom-1", "kind": "openai_compatible", "name": "Custom",
        "baseUrl": "https://93.184.216.34/v1", "auth": "none",
        "modelIds": ["m1", "m2"], "timeoutMs": 25000, "enabled": True,
        "allowPrivateNetwork": False,
    }, "admin", "req-1")
    version = created["configVersion"]

    tested = active.record_verification("custom-1", "m1", True, None)
    assert tested["configVersion"] == version
    provider = next(item for item in tested["providers"] if item["id"] == "custom-1")
    assert provider["models"][0]["state"] == "tested"
    assert provider["models"][0]["lastTest"]
    assert provider["models"][1] == {
        "modelId": "m2", "state": "configured", "lastTest": None, "code": None,
    }

    restarted = _store(tmp_path)
    persisted = next(item for item in restarted.config()["providers"] if item["id"] == "custom-1")
    assert persisted["models"][0]["state"] == "tested"

    failed = active.record_verification("custom-1", "m1", False, "HTTP_401_AUTH_REJECTED")
    provider = next(item for item in failed["providers"] if item["id"] == "custom-1")
    assert provider["models"][0]["state"] == "failed"
    assert provider["models"][0]["code"] == "HTTP_401_AUTH_REJECTED"
    assert failed["configVersion"] == version

    with pytest.raises(ProviderConfigError, match="UNKNOWN_MODEL"):
        active.record_verification("custom-1", "missing", True, None)

    updated = active.update_provider("custom-1", {
        "name": "Custom", "baseUrl": "https://93.184.216.34/v1", "auth": "none",
        "modelIds": ["m2"],
    }, version, "admin", "req-2")
    provider = next(item for item in updated["providers"] if item["id"] == "custom-1")
    assert [item["modelId"] for item in provider["models"]] == ["m2"]

    deleted = active.delete_provider("custom-1", updated["configVersion"], "admin", "req-3")
    assert all(item["id"] != "custom-1" for item in deleted["providers"])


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
