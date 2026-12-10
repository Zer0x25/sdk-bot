"""F11.2-F11.5: endpoints de memoria y memory.search en /generate-reply."""
import json
import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main as brain_main
import memory as M
from tests.test_context_memory import (
    BOT,
    CONTACT,
    FIRST_FACT,
    SOURCE_ID,
    _fact,
    _maintenance,
    _message,
    _mutation,
)


@pytest.fixture(autouse=True)
def enabled(monkeypatch):
    monkeypatch.setattr(brain_main, "BRAIN_CONTEXT_ENABLED", True)




@pytest.fixture(autouse=True)
def isolated_memory_database(tmp_path, monkeypatch):
    """DB temporal por test (mismo patrón que test_main): nunca estado real."""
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
def client():
    return TestClient(brain_main.app)


def _maintenance_payload(**overrides):
    payload = {
        "botId": BOT,
        "contactId": CONTACT,
        "memoryEpoch": 1,
        "baseRevision": 0,
        "idempotencyKey": "idem-endpoint-0001",
        "messages": [{
            "messageId": SOURCE_ID,
            "conversationId": "33333333-3333-4333-8333-333333333333",
            "occurredAt": "2026-12-07T10:00:00.000Z",
            "authorKind": "customer",
            "content": "hablo español",
        }],
        "throughMessageId": SOURCE_ID,
        "throughArchiveSeq": "12",
    }
    payload.update(overrides)
    return payload


def _fake_model_output():
    fact = _fact(FIRST_FACT).model_dump(by_alias=True)
    return json.dumps({
        "summary": {
            "state": "habla español",
            "goals": [],
            "openTopics": [],
            "agreements": [],
            "nextSteps": [],
            "pendingQuestions": [],
            "preferences": ["español"],
        },
        "fact_mutations": [{"action": "upsert", "fact": fact, "targetFactId": None}],
    })


def test_maintenance_endpoint_applies_one_model_call(client, monkeypatch):
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return _fake_model_output(), "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    res = client.post("/memory/maintenance", json=_maintenance_payload())
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["applied"] is True
    assert body["revision"] == 1
    assert len(calls) == 1
    snapshot = M.context_snapshot(BOT, CONTACT, 1)
    assert snapshot.summary.state == "habla español"
    # Idempotente: repetir el mismo delta no duplica ni re-aplica.
    again = client.post("/memory/maintenance", json=_maintenance_payload())
    assert again.json()["idempotent"] is True
    assert M.context_snapshot(BOT, CONTACT, 1).revision == 1


def test_maintenance_endpoint_rejects_invalid_model_output(client, monkeypatch):
    async def fake_generate(**kwargs):
        return "esto no es json", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    res = client.post("/memory/maintenance", json=_maintenance_payload())
    assert res.status_code == 502
    assert M.context_snapshot(BOT, CONTACT, 1) is None


def test_maintenance_disabled_returns_503(client, monkeypatch):
    monkeypatch.setattr(brain_main, "BRAIN_CONTEXT_ENABLED", False)

    async def fake_generate(**kwargs):
        raise AssertionError("no debe llamar al proveedor")

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    res = client.post("/memory/maintenance", json=_maintenance_payload())
    assert res.status_code == 503
    assert res.json()["detail"] == "CONTEXT_MEMORY_DISABLED"


def test_search_and_stats_endpoints(client):
    M.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    res = client.post("/memory/search", json={
        "botId": BOT, "contactId": CONTACT, "query": "espanol", "limit": 5,
    })
    assert res.status_code == 200, res.text
    assert [hit["key"] for hit in res.json()["hits"]] == ["preference.language"]
    stats = client.get("/memory/stats")
    assert stats.status_code == 200
    assert stats.json()["enabled"] is True
    assert stats.json()["counts"]["facts"] == 1
    scope = client.get("/memory/scope", params={"botId": BOT, "contactId": CONTACT})
    assert scope.json()["memoryEpoch"] == 1


def _generate_payload(generation_id="gen-mem-1"):
    return {
        "user_id": "whatsapp:34600000000",
        "message": "¿en qué idioma te escribo?",
        "bot_profile": "default",
        "generation_id": generation_id,
        "conversation_id": "33333333-3333-4333-8333-333333333333",
        "context_version": "1",
        "through_message_id": SOURCE_ID,
        "context": [{
            "role": "user", "author_kind": "customer", "content": "hola",
        }],
        "memory_bot_id": BOT,
        "memory_contact_id": CONTACT,
    }


def _seed_fact():
    M.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))


def test_generate_reply_memory_search_plan_final_two_calls(client, monkeypatch):
    _seed_fact()
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return json.dumps({
                "kind": "tool_request", "tool_name": "memory.search", "effect": "read",
                "input": {"query": "espanol", "limit": 5},
            }), "fake-provider", []
        return "Te escribo en español.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    res = client.post("/generate-reply", json=_generate_payload())
    assert res.status_code == 200, res.text
    assert res.json()["response"] == "Te escribo en español."
    assert len(calls) == 2
    evidence = calls[1]["memory_history"]
    assert any("memory.search" in item["content"] for item in evidence)
    assert any("Memoria viva del contacto" in calls[0]["system_instruction"] for _ in [0])


def test_generate_reply_resumes_saved_plan_without_plan_call(client, monkeypatch):
    _seed_fact()
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return json.dumps({
                "kind": "tool_request", "tool_name": "memory.search", "effect": "read",
                "input": {"query": "espanol", "limit": 5},
            }), "fake-provider", []
        if len(calls) == 2:
            raise RuntimeError("caída simulada entre plan y final")
        return "Respuesta tras reanudar.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    payload = _generate_payload("gen-mem-resume")
    first = client.post("/generate-reply", json=payload)
    assert first.status_code == 200  # el endpoint reporta error en body, sin guardar generación
    assert "error" in first.json()
    assert len(calls) == 2
    resumed = client.post("/generate-reply", json=payload)
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["response"] == "Respuesta tras reanudar."
    # Reanudación: una sola llamada nueva (final), sin repetir el plan.
    assert len(calls) == 3


def test_generate_reply_without_memory_scope_is_one_call(client, monkeypatch):
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Respuesta normal.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    payload = _generate_payload("gen-mem-off")
    payload["memory_contact_id"] = None
    payload["memory_bot_id"] = None
    res = client.post("/generate-reply", json=payload)
    assert res.status_code == 200, res.text
    assert res.json()["response"] == "Respuesta normal."
    assert len(calls) == 1
