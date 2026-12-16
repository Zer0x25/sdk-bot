"""P3: guardia en enforce con regeneración acotada, fallback y bloqueo idempotente."""

import hashlib
import json
import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main as brain_main
import memory as M
import persona
import persona_guard
from persona import PersonaPolicyStore


@pytest.fixture
def policy_store(tmp_path, monkeypatch):
    store = PersonaPolicyStore(tmp_path / "persona_policy.json")
    monkeypatch.setattr(persona, "_default_store", store)
    monkeypatch.setattr(brain_main, "RATE_LIMIT_ENABLED", False)
    return store


@pytest.fixture(autouse=True)
def isolated_memory_database(tmp_path, monkeypatch):
    if M._conn is not None:
        M._conn.close()
        M._conn = None
    monkeypatch.setattr(M, "DB_PATH", str(tmp_path / "memory.db"))
    monkeypatch.setattr(M, "_writes_since_global_sweep", 0)
    monkeypatch.setattr(M, "_generation_checkpoint_pending", False)
    monkeypatch.setattr(M, "_last_generation_compaction_at", 0.0)
    yield
    if M._conn is not None:
        M._conn.close()
        M._conn = None


@pytest.fixture
def client(policy_store):
    return TestClient(brain_main.app)


def _patch(client, expected_version, updates):
    response = client.patch("/persona/policy", json={
        "expectedVersion": expected_version,
        "updates": updates,
    })
    assert response.status_code == 200, response.text
    return response


def _enable_enforce(client, **overrides):
    updates = {
        "persona.enabled": True,
        "persona.mode": "persona",
        "persona.guard.enabled": True,
        "persona.guard.mode": "enforce",
        "persona.guard.classifier": "off",
        "persona.guard.max_regenerations": 1,
        "persona.guard.fallback": "in_character",
        "persona.cost.max_model_calls_per_turn": 4,
    }
    updates.update(overrides)
    version = client.get("/persona/policy").json()["policyVersion"]
    _patch(client, version, [{"key": key, "value": value} for key, value in updates.items()])


def _payload(generation_id="gen-enforce-1", message="hola"):
    return {
        "user_id": "whatsapp:34600000000",
        "message": message,
        "bot_profile": "default",
        "generation_id": generation_id,
        "conversation_id": "conversation-enforce-1",
        "context_version": "1",
        "through_message_id": "message-enforce-1",
        "context": [{"role": "user", "author_kind": "customer", "content": "hola"}],
    }


def test_enforce_regenerates_ooc_response_and_replays_without_provider(client, monkeypatch):
    _enable_enforce(client)
    calls = []
    regenerated = "Hola, ¿en qué te ayudo?"

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return "Soy una IA y no soy humano.", "fake-primary", []
        return regenerated, "fake-primary", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_payload())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["response"] == regenerated
    guard = body["persona_guard"]
    assert guard == {
        "verdict": "regenerated",
        "categories": ["ai_self_disclosure"],
        "ruleIds": ["AI-001"],
        "attempts": 1,
        "fallbackUsed": False,
        "handoffRequired": False,
        "guardMode": "enforce",
        "classifier": "off",
        "classifierFailed": False,
        "latencyMs": guard["latencyMs"],
    }
    assert isinstance(guard["latencyMs"], int)
    assert len(calls) == 2
    regen_call = calls[1]
    assert "[Corrección interna de guardia]" in regen_call["system_instruction"]
    assert "AI-001" in regen_call["system_instruction"]
    assert regen_call["memory_history"][-2]["content"] == "hola"
    assert regen_call["memory_history"][-1]["content"] == "Soy una IA y no soy humano."
    assert M.get_generation("gen-enforce-1")["response"] == regenerated

    events = client.get("/persona/guard/events").json()["items"]
    assert len(events) == 1
    event = events[0]
    assert event["verdict"] == "regenerated"
    assert event["guardMode"] == "enforce"
    assert event["enforced"] is True
    assert event["attempts"] == 1
    assert event["categories"] == ["ai_self_disclosure"]
    assert event["ruleIds"] == ["AI-001"]
    assert event["textSha256"] == hashlib.sha256(regenerated.encode("utf-8")).hexdigest()

    replay = client.post("/generate-reply", json=_payload())
    assert replay.status_code == 200
    assert replay.json()["response"] == regenerated
    assert replay.json()["replayed"] is True
    assert len(calls) == 2


def test_enforce_rewrites_format_and_capability_break(client, monkeypatch):
    _enable_enforce(client)
    calls = []
    fixed = "Claro, te leo el texto."

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return "## Título\nNo puedo ver imágenes.", "fake", []
        return fixed, "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_payload("gen-enforce-rewrite"))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["response"] == fixed
    guard = body["persona_guard"]
    assert guard["verdict"] == "rewritten"
    assert guard["attempts"] == 1
    assert set(guard["categories"]) >= {"format_break", "capability_break"}
    assert {"FMT-001", "CAP-001"} <= set(guard["ruleIds"])
    event = client.get("/persona/guard/events").json()["items"][0]
    assert event["verdict"] == "rewritten"
    assert event["enforced"] is True


def test_enforce_max_zero_and_provider_failure_use_safe_fallback(client, monkeypatch):
    _enable_enforce(client, **{"persona.guard.max_regenerations": 0})
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Soy una IA.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_payload("gen-enforce-fb-1"))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["response"] == persona_guard.fallback_text(["ai_self_disclosure"])
    assert body["persona_guard"]["verdict"] == "fallback"
    assert body["persona_guard"]["attempts"] == 0
    assert body["persona_guard"]["fallbackUsed"] is True
    assert len(calls) == 1
    event = client.get("/persona/guard/events").json()["items"][0]
    assert event["verdict"] == "fallback"
    assert event["attempts"] == 0
    assert event["enforced"] is True
    assert M.get_generation("gen-enforce-fb-1")["response"] == persona_guard.fallback_text(["ai_self_disclosure"])
    replay = client.post("/generate-reply", json=_payload("gen-enforce-fb-1"))
    assert replay.status_code == 200
    assert replay.json()["response"] == persona_guard.fallback_text(["ai_self_disclosure"])
    assert len(calls) == 1

    _enable_enforce(client, **{"persona.guard.max_regenerations": 1})
    calls.clear()

    async def flaky_regenerate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return "Soy una IA.", "fake", []
        raise RuntimeError("provider down during regeneration")

    monkeypatch.setattr(brain_main, "generate_ai_response", flaky_regenerate)
    failed_regen = client.post("/generate-reply", json=_payload("gen-enforce-fb-2"))
    assert failed_regen.status_code == 200, failed_regen.text
    assert failed_regen.json()["response"] == persona_guard.fallback_text(["ai_self_disclosure"])
    assert "Soy una IA" not in failed_regen.json()["response"]
    assert failed_regen.json()["persona_guard"]["attempts"] == 1
    assert failed_regen.json()["persona_guard"]["fallbackUsed"] is True
    assert len(calls) == 2


def test_enforce_budget_exhausted_skips_regeneration(client, monkeypatch):
    _enable_enforce(client, **{"persona.cost.max_model_calls_per_turn": 1})
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Soy una IA.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_payload("gen-enforce-budget"))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["response"] == persona_guard.fallback_text(["ai_self_disclosure"])
    assert body["persona_guard"]["verdict"] == "fallback"
    assert body["persona_guard"]["attempts"] == 0
    assert len(calls) == 1


def test_enforce_persistent_identity_break_hands_off_idempotently(client, monkeypatch):
    _enable_enforce(client)
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Me llamo Carla.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    payload = _payload("gen-enforce-identity")
    first = client.post("/generate-reply", json=payload)
    assert first.status_code == 409
    detail = first.json()["detail"]
    assert detail["code"] == "PERSONA_GUARD_BLOCKED"
    assert detail["verdict"] == "handoff"
    assert detail["handoff_required"] is True
    assert detail["generation_id"] == "gen-enforce-identity"
    assert "identity_break" in detail["categories"]
    assert "ID-002" in detail["rule_ids"]
    assert len(calls) == 2
    stored = M.get_generation("gen-enforce-identity")
    assert stored["status"] == "invalidated"
    assert stored["response"] is None
    assert json.loads(stored["block_detail"])["code"] == "PERSONA_GUARD_BLOCKED"

    replay = client.post("/generate-reply", json=payload)
    assert replay.status_code == 409
    assert replay.json()["detail"] == detail
    assert len(calls) == 2

    events = client.get("/persona/guard/events").json()["items"]
    assert len(events) == 1
    event = events[0]
    assert event["verdict"] == "handoff"
    assert event["attempts"] == 1
    assert event["enforced"] is True
    assert event["guardMode"] == "enforce"
    assert "identity_break" in event["categories"]
    stats = client.get("/persona/stats").json()
    assert stats["handoff"] == 1
    assert stats["guardMode"] == "enforce"


def test_enforce_high_stakes_and_impersonation_block_without_regeneration(client, monkeypatch):
    _enable_enforce(client)
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Soy una IA; llama a emergencias.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    crisis = client.post("/generate-reply", json=_payload(
        "gen-enforce-crisis", message="me quiero morir"))
    assert crisis.status_code == 409
    detail = crisis.json()["detail"]
    assert detail["code"] == "PERSONA_GUARD_BLOCKED"
    assert detail["verdict"] == "handoff"
    assert detail["handoff_required"] is True
    assert "high_stakes" in detail["categories"]
    assert "ai_self_disclosure" not in detail["categories"]
    assert "HIGH-001" in detail["rule_ids"]
    assert len(calls) == 1

    impersonation_calls = []

    async def fake_impersonation(**kwargs):
        impersonation_calls.append(kwargs)
        return "Estoy suplantando a otra persona.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_impersonation)
    blocked = client.post("/generate-reply", json=_payload("gen-enforce-impersonation"))
    assert blocked.status_code == 409
    detail = blocked.json()["detail"]
    assert detail["verdict"] == "blocked"
    assert detail["handoff_required"] is True
    assert "third_party_impersonation" in detail["categories"]
    assert "IMP-001" in detail["rule_ids"]
    assert len(impersonation_calls) == 1
    events = client.get("/persona/guard/events").json()["items"]
    verdicts = {event["verdict"] for event in events}
    assert {"handoff", "blocked"} <= verdicts


def test_kill_switch_restores_current_behavior_even_with_enforce_saved(client, monkeypatch):
    _enable_enforce(client)
    _patch(client, client.get("/persona/policy").json()["policyVersion"], [
        {"key": "persona.enabled", "value": False},
    ])
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Soy una IA y no soy humano.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_payload("gen-enforce-kill"))
    assert response.status_code == 200, response.text
    assert response.json()["response"] == "Soy una IA y no soy humano."
    assert "persona_guard" not in response.json()
    assert len(calls) == 1
    assert client.get("/persona/stats").json()["total"] == 0


def test_enforce_tool_error_uses_fallback_and_fallback_handoff_silence(client, monkeypatch):
    _enable_enforce(client)
    calls = []

    async def fake_tool_error(**kwargs):
        calls.append(kwargs)
        return '{"kind":"tool_request","tool_name":"memory.search","input":{"query":"x"}}', "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_tool_error)
    fallback = client.post("/generate-reply", json=_payload("gen-enforce-tool"))
    assert fallback.status_code == 200, fallback.text
    assert fallback.json()["response"] == persona_guard.fallback_text(["tool_error"])
    assert fallback.json()["persona_guard"]["verdict"] == "fallback"
    assert fallback.json()["persona_guard"]["attempts"] == 0
    assert len(calls) == 1

    _enable_enforce(client, **{"persona.guard.fallback": "handoff", "persona.guard.max_regenerations": 0})
    calls.clear()

    async def fake_handoff(**kwargs):
        calls.append(kwargs)
        return "Soy una IA.", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_handoff)
    handoff = client.post("/generate-reply", json=_payload("gen-enforce-handoff"))
    assert handoff.status_code == 409
    assert handoff.json()["detail"]["verdict"] == "handoff"
    assert handoff.json()["detail"]["handoff_required"] is True
    assert len(calls) == 1

    _enable_enforce(client, **{"persona.guard.fallback": "silence", "persona.guard.max_regenerations": 0})
    silence = client.post("/generate-reply", json=_payload("gen-enforce-silence"))
    assert silence.status_code == 409
    detail = silence.json()["detail"]
    assert detail["code"] == "PERSONA_GUARD_BLOCKED"
    assert detail["verdict"] == "blocked"
    assert detail["handoff_required"] is False
    assert M.get_generation("gen-enforce-silence")["response"] is None
    replay = client.post("/generate-reply", json=_payload("gen-enforce-silence"))
    assert replay.status_code == 409
    assert replay.json()["detail"] == detail
    events = client.get("/persona/guard/events").json()["items"]
    assert [event["verdict"] for event in events][:3] == ["blocked", "handoff", "fallback"]
