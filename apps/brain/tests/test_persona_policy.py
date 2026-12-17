"""P1: política runtime de persona, auditoría y aplicación en el turno."""

import os
import stat
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main as brain_main
import memory as M
import persona
from persona import PersonaPolicyStore


@pytest.fixture
def policy_store(tmp_path, monkeypatch):
    store = PersonaPolicyStore(tmp_path / "persona_policy.json")
    monkeypatch.setattr(persona, "_default_store", store)
    return store


@pytest.fixture
def client(policy_store):
    return TestClient(brain_main.app)


def _items(response):
    return {item["key"]: item for item in response.json()["items"]}


def _patch(client, expected_version, *, updates=None, reset_keys=None, headers=None):
    body = {"expectedVersion": expected_version}
    if updates is not None:
        body["updates"] = updates
    if reset_keys is not None:
        body["resetKeys"] = reset_keys
    return client.patch("/persona/policy", json=body, headers=headers or {})


def test_policy_defaults_expose_ui_metadata_and_hot_activation(client):
    response = client.get("/persona/policy")
    assert response.status_code == 200
    body = response.json()
    assert body["schemaVersion"] == 1
    assert body["policyVersion"] == 1
    items = _items(response)
    assert items["persona.enabled"]["value"] is False
    assert items["persona.enabled"]["kind"] == "boolean"
    assert items["persona.enabled"]["label"] == "Activar persona virtual"
    assert items["persona.mode"]["value"] == "assistant"
    assert "double" in items["persona.mode"]["enum"]
    assert items["persona.disclosure"]["value"] == "always"
    assert items["persona.memory.enabled"]["value"] is False
    assert items["persona.guard.enabled"]["value"] is False
    assert items["persona.context.max_tokens"]["value"] == 5000
    assert items["persona.context.max_tokens"]["max"] == 64000
    assert items["persona.guard.events_retention_days"]["value"] == 90
    assert items["persona.context.max_messages"]["min"] == 20
    assert all(item["restartRequired"] is False for item in body["items"])
    presets = client.get("/persona/presets")
    assert presets.status_code == 200
    ids = [preset["id"] for preset in presets.json()["items"]]
    assert ids == ["recepcionista", "conversacional", "doble_virtual"]
    for preset in presets.json()["items"]:
        for entry in preset["values"]:
            assert entry["key"] in items


def test_patch_activations_mode_and_limits_persists_atomically(client, policy_store):
    headers = {"x-admin-actor": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "x-request-id": "req-policy-1"}
    response = _patch(client, 1, updates=[
        {"key": "persona.enabled", "value": True},
        {"key": "persona.mode", "value": "persona"},
        {"key": "persona.guard.enabled", "value": True},
        {"key": "persona.memory.enabled", "value": True},
        {"key": "persona.context.max_tokens", "value": 12000},
        {"key": "persona.context.max_messages", "value": 600},
        {"key": "persona.guard.events_retention_days", "value": 120},
    ], headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["policyVersion"] == 2
    items = _items(response)
    assert items["persona.enabled"]["value"] is True
    assert items["persona.enabled"]["source"] == "runtime"
    assert items["persona.mode"]["value"] == "persona"
    assert items["persona.disclosure"]["value"] == "never_except_safety"
    assert items["persona.disclosure"]["source"] == "derived"
    assert items["persona.memory.enabled"]["value"] is True
    assert items["persona.context.max_tokens"]["value"] == 12000
    assert items["persona.context.max_messages"]["value"] == 600
    assert policy_store.path.exists()
    assert stat.S_IMODE(policy_store.path.stat().st_mode) == 0o600

    audit = client.get("/persona/audit")
    assert audit.status_code == 200
    entries = audit.json()["items"]
    assert len(entries) == 7
    assert {entry["actorId"] for entry in entries} == {"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}
    assert {entry["requestId"] for entry in entries} == {"req-policy-1"}
    assert {entry["action"] for entry in entries} == {"update"}
    assert all(entry["version"] == 2 for entry in entries)

    # Reset returns to the seed/default and removes only the runtime override.
    reset = _patch(client, 2, reset_keys=["persona.enabled", "persona.context.max_tokens"])
    assert reset.status_code == 200
    reset_items = _items(reset)
    assert reset.json()["policyVersion"] == 3
    assert reset_items["persona.enabled"]["value"] is False
    assert reset_items["persona.enabled"]["source"] == "default"
    assert reset_items["persona.context.max_tokens"]["value"] == 5000
    assert reset_items["persona.context.max_tokens"]["source"] != "runtime"
    audit_after = client.get("/persona/audit").json()["items"]
    assert [entry["action"] for entry in audit_after[-2:]] == ["reset", "reset"]


def test_patch_is_atomic_and_reports_validation_fields(client):
    stale = _patch(client, 99, updates=[{"key": "persona.enabled", "value": True}])
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "VERSION_CONFLICT"
    assert stale.json()["detail"]["currentVersion"] == 1

    invalid = _patch(client, 1, updates=[
        {"key": "persona.enabled", "value": True},
        {"key": "persona.context.max_tokens", "value": 999999},
    ])
    assert invalid.status_code == 422
    detail = invalid.json()["detail"]
    assert detail["code"] == "VALUE_TOO_HIGH"
    assert detail["fields"][0]["field"] == "persona.context.max_tokens"
    assert client.get("/persona/policy").json()["policyVersion"] == 1
    assert _items(client.get("/persona/policy"))["persona.enabled"]["value"] is False

    unknown = _patch(client, 1, updates=[{"key": "persona.unknown", "value": True}])
    assert unknown.status_code == 422
    duplicate = _patch(client, 1, updates=[
        {"key": "persona.enabled", "value": True},
        {"key": "persona.enabled", "value": False},
    ])
    assert duplicate.status_code == 422
    missing = client.patch("/persona/policy", json={"expectedVersion": 1})
    assert missing.status_code == 422
    assert client.get("/persona/policy").json()["policyVersion"] == 1


def test_double_requires_consent_and_legal_review_for_stronger_disclosure(client):
    missing_consent = _patch(client, 1, updates=[{"key": "persona.mode", "value": "double"}])
    assert missing_consent.status_code == 422
    assert missing_consent.json()["detail"]["code"] == "DOUBLE_CONSENT_REQUIRED"
    assert _items(client.get("/persona/policy"))["persona.mode"]["value"] == "assistant"

    accepted = _patch(client, 1, updates=[
        {"key": "persona.mode", "value": "double"},
        {"key": "persona.double.consent", "value": True},
    ])
    assert accepted.status_code == 200, accepted.text
    items = _items(accepted)
    assert items["persona.disclosure"]["value"] == "on_direct_question"
    assert items["persona.disclosure"]["source"] == "derived"

    missing_review = _patch(client, 2, updates=[
        {"key": "persona.disclosure", "value": "never_except_safety"},
    ])
    assert missing_review.status_code == 422
    assert missing_review.json()["detail"]["code"] == "DOUBLE_LEGAL_REVIEW_REQUIRED"

    reviewed = _patch(client, 2, updates=[
        {"key": "persona.disclosure", "value": "never_except_safety"},
        {"key": "persona.double.legal_review", "value": True},
    ])
    assert reviewed.status_code == 200
    items = _items(reviewed)
    assert items["persona.disclosure"]["value"] == "never_except_safety"
    assert items["persona.disclosure"]["source"] == "runtime"

    revoke = _patch(client, 3, reset_keys=["persona.double.consent"])
    assert revoke.status_code == 422
    assert revoke.json()["detail"]["code"] == "DOUBLE_CONSENT_REQUIRED"


def test_memory_quota_pair_is_validated_projectively(client):
    response = _patch(client, 1, updates=[
        {"key": "persona.memory.facts_per_contact", "value": 100},
        {"key": "persona.memory.facts_per_category", "value": 120},
    ])
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "INVALID_RANGE"
    assert {item["field"] for item in detail["fields"]} == {
        "persona.memory.facts_per_category", "persona.memory.facts_per_contact"
    }
    ok = _patch(client, 1, updates=[
        {"key": "persona.memory.facts_per_contact", "value": 100},
        {"key": "persona.memory.facts_per_category", "value": 80},
    ])
    assert ok.status_code == 200


def test_runtime_policy_changes_memory_prompt_and_limits_without_restart(client, policy_store, monkeypatch, tmp_path):
    monkeypatch.setattr(M, "DB_PATH", str(tmp_path / "memory.db"))
    if M._conn is not None:
        M._conn.close()
        M._conn = None
    try:
        assert client.get("/memory/stats").json()["enabled"] is False
        patch = _patch(client, 1, updates=[
            {"key": "persona.enabled", "value": True},
            {"key": "persona.mode", "value": "persona"},
            {"key": "persona.memory.enabled", "value": True},
            {"key": "persona.context.max_tokens", "value": 1000},
        ])
        assert patch.status_code == 200

        assert client.get("/memory/stats").json()["enabled"] is True
        assert client.get("/persona/policy/context").json()["context"]["maxTokens"] == 1000
        assert M.effective_history_limits()[1] == 1000
        assert M.get_db_stats()["max_tokens"] == 1000

        request = brain_main.ChatRequest(user_id="whatsapp:1", message="hola", bot_profile="default")
        prompt = brain_main._system_instruction(request)
        assert "[Política de persona]" in prompt
        assert "Modo personaje ficticio" in prompt
        assert "Divulgación: mantén el personaje" in prompt

        context = [
            brain_main.ContextMessage(role="user", author_kind="customer", content="x" * 900)
            for _ in range(6)
        ]
        trimmed = brain_main._explicit_history(context)
        assert len(trimmed) < len(context)
        assert sum(len(item["content"]) for item in trimmed) <= 1000 * M.CHARS_PER_TOKEN

        # Sin persona activa no se añade bloque de identidad al prompt.
        _patch(client, 2, updates=[{"key": "persona.enabled", "value": False}])
        assert "[Política de persona]" not in brain_main._system_instruction(request)
    finally:
        if M._conn is not None:
            M._conn.close()
            M._conn = None


def test_corrupt_policy_file_fails_closed(tmp_path, monkeypatch):
    path = tmp_path / "persona_policy.json"
    path.write_text("{corrupt", encoding="utf-8")
    monkeypatch.setattr(persona, "_default_store", PersonaPolicyStore(path))
    client = TestClient(brain_main.app)
    response = client.get("/persona/policy")
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "PERSONA_CONFIG_UNAVAILABLE"


def test_generation_sampling_and_style_are_hot_policy_keys(client, monkeypatch):
    # Semilla de entorno solo inicial (P10): sin override manda el entorno.
    monkeypatch.setenv("BRAIN_TEMPERATURE", "1.5")
    monkeypatch.setenv("BRAIN_STYLE_GLOBAL", "Estilo semilla de entorno")
    items = _items(client.get("/persona/policy"))
    temp = items["persona.generation.temperature"]
    assert temp["value"] == 1.5
    assert temp["source"] == "env"
    assert temp["kind"] == "number"
    assert temp["group"] == "generation"
    assert items["persona.generation.style_global"]["value"] == "Estilo semilla de entorno"
    assert items["persona.generation.top_p"]["value"] == 0.9
    assert items["persona.generation.max_output_tokens"]["value"] == 0

    # El override runtime gana y aplica en caliente (siguiente generación).
    patched = _patch(client, 1, updates=[
        {"key": "persona.generation.temperature", "value": 0.2},
        {"key": "persona.generation.style_global", "value": "Estilo nuevo en caliente"},
    ])
    assert patched.status_code == 200, patched.text
    items = _items(patched)
    assert items["persona.generation.temperature"]["value"] == 0.2
    assert items["persona.generation.temperature"]["source"] == "runtime"
    assert items["persona.generation.style_global"]["value"] == "Estilo nuevo en caliente"

    # Validación por tipo: fuera de rango, no numérico y texto demasiado largo.
    version = patched.json()["policyVersion"]
    out_of_range = _patch(client, version, updates=[
        {"key": "persona.generation.temperature", "value": 3},
    ])
    assert out_of_range.status_code == 422
    not_number = _patch(client, version, updates=[
        {"key": "persona.generation.top_p", "value": "mucho"},
    ])
    assert not_number.status_code == 422
    too_long = _patch(client, version, updates=[
        {"key": "persona.generation.style_global", "value": "x" * 513},
    ])
    assert too_long.status_code == 422

    # Restaurar devuelve a la semilla de entorno vigente.
    reset = _patch(client, version, reset_keys=["persona.generation.temperature"])
    assert reset.status_code == 200, reset.text
    items = _items(reset)
    assert items["persona.generation.temperature"]["value"] == 1.5
    assert items["persona.generation.temperature"]["source"] == "env"
