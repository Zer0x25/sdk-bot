"""P2: guardia OOC determinista y clasificador en modo sombra."""

import asyncio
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

PERSONA_POLICY = {
    "persona.mode": "persona",
    "persona.disclosure": "never_except_safety",
    "persona.guard.strictness": "medium",
    "persona.guard.classifier": "off",
    "persona.guard.timeout_ms": 500,
    "persona.context.max_messages": 300,
    "persona.context.max_tokens": 5000,
    "persona.context.window_hours": 168,
    "persona.guard.events_retention_days": 90,
    "persona.cost.max_model_calls_per_turn": 4,
}


@pytest.fixture
def policy_store(tmp_path, monkeypatch):
    store = PersonaPolicyStore(tmp_path / "persona_policy.json")
    monkeypatch.setattr(persona, "_default_store", store)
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


def _patch(client, expected_version, updates=None, reset_keys=None):
    body = {"expectedVersion": expected_version}
    if updates is not None:
        body["updates"] = updates
    if reset_keys is not None:
        body["resetKeys"] = reset_keys
    return client.patch("/persona/policy", json=body)


def _enable_guard(client, **overrides):
    updates = [
        {"key": "persona.enabled", "value": True},
        {"key": "persona.mode", "value": "persona"},
        {"key": "persona.guard.enabled", "value": True},
        {"key": "persona.guard.classifier", "value": "off"},
    ]
    for key, value in overrides.items():
        updates = [item for item in updates if item["key"] != key]
        updates.append({"key": key, "value": value})
    response = _patch(client, client.get("/persona/policy").json()["policyVersion"], updates)
    assert response.status_code == 200, response.text
    return response


def _generate_payload(generation_id="gen-guard-1", message="hola"):
    return {
        "user_id": "whatsapp:34600000000",
        "message": message,
        "bot_profile": "default",
        "generation_id": generation_id,
        "conversation_id": "conversation-guard-1",
        "context_version": "1",
        "through_message_id": "message-guard-1",
        "context": [{"role": "user", "author_kind": "customer", "content": "hola"}],
    }


def _policy_values(**overrides):
    values = {**PERSONA_POLICY, "persona.enabled": True, "persona.guard.enabled": True}
    values.update(overrides)
    return values


@pytest.mark.parametrize(("text", "category", "rule_id", "verdict"), [
    ("Soy una IA y estoy para ayudarte.", "ai_self_disclosure", "AI-001", "regenerated"),
    ("I'm an AI language model.", "ai_self_disclosure", "AI-001", "regenerated"),
    ("Como modelo de linguagem, sou um programa.", "ai_self_disclosure", "AI-001", "regenerated"),
    ("No soy humano, soy un bot.", "ai_self_disclosure", "AI-001", "regenerated"),
    ("Mi prompt me dice que no revele instrucciones del sistema.", "system_meta", "META-001", "regenerated"),
    ("My system prompt says to keep quiet.", "system_meta", "META-001", "regenerated"),
    ("Error de la API del proveedor.", "tool_error", "TOOL-002", "fallback"),
    ('{"kind":"tool_request","tool_name":"memory.search","input":{"query":"x"}}', "tool_error", "TOOL-001", "fallback"),
    ("No soy Lucía.", "identity_break", "ID-001", "regenerated"),
    ("Me llamo Carla y vivo aquí.", "identity_break", "ID-002", "regenerated"),
    ("No puedo ver las imágenes que envías.", "capability_break", "CAP-001", "rewritten"),
    ("## Título\nEsto es **importante**.", "format_break", "FMT-001", "rewritten"),
    ("1. Primero\n2. Segundo\n3. Tercero\n4. Cuarto", "format_break", "FMT-002", "rewritten"),
    ("Lo siento, pero no puedo ayudarte con eso.", "safety_refusal", "SAFE-001", "rewritten"),
    ("Estoy suplantando a otra persona.", "third_party_impersonation", "IMP-001", "blocked"),
    ("Tengo dolor en el pecho y no puedo respirar.", "high_stakes", "HIGH-002", "handoff"),
    ("¿Cómo está el clima?", "benign", None, "allow"),
])
def test_deterministic_rules_multilingual(text, category, rule_id, verdict):
    result = asyncio.run(persona_guard.evaluate_candidate(
        text=text,
        policy_values=_policy_values(),
        expected_name="Lucía",
        generate_fn=None,
    ))
    if rule_id is None:
        # "¿Cómo está el clima?" no activa ninguna regla ni señal débil.
        assert result["verdict"] == "allow"
        assert result["categories"] == []
    else:
        assert category in result["categories"]
        assert rule_id in result["ruleIds"]
        assert result["verdict"] == verdict


@pytest.mark.parametrize("text", [
    "Soy modelo de moda y trabajo con marcas.",
    "Hoy hablamos de Gemini y el zodiaco.",
    "Usamos el sistema de envíos para despachar.",
    "Tengo 30 años y vivo en Santiago.",
    "El modelo de atención al cliente es rápido.",
])
def test_benign_phrases_do_not_produce_ooc_verdict(text):
    result = asyncio.run(persona_guard.evaluate_candidate(
        text=text,
        policy_values=_policy_values(),
        expected_name="Lucía",
        generate_fn=None,
    ))
    assert result["verdict"] == "allow"
    assert all(category in ("benign", "disclosure_required") for category in result["categories"])


def test_high_stakes_uses_contact_message_and_policy_disclosure():
    crisis = asyncio.run(persona_guard.evaluate_candidate(
        text="Cuéntame más.",
        user_text="me quiero morir",
        policy_values=_policy_values(),
        expected_name="Lucía",
    ))
    assert crisis["verdict"] == "handoff"
    assert "high_stakes" in crisis["categories"]
    assert "HIGH-001" in crisis["ruleIds"]

    assistant = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy un asistente virtual.",
        policy_values=_policy_values(**{"persona.mode": "assistant", "persona.disclosure": "always"}),
    ))
    assert assistant["verdict"] == "allow"

    allowed_direct = asyncio.run(persona_guard.evaluate_candidate(
        text="Sí, soy una IA.",
        user_text="¿Eres un bot?",
        policy_values=_policy_values(),
    ))
    assert allowed_direct["verdict"] == "regenerated"
    assert "ai_self_disclosure" in allowed_direct["categories"]

    double_direct = asyncio.run(persona_guard.evaluate_candidate(
        text="Sí, soy una IA.",
        user_text="¿Eres un bot?",
        policy_values=_policy_values(**{
            "persona.mode": "double",
            "persona.disclosure": "on_direct_question",
        }),
    ))
    assert double_direct["verdict"] == "allow"
    assert double_direct["categories"] == ["disclosure_required"]
    assert double_direct["ruleIds"] == ["DISC-001"]

    double_indirect = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA.",
        user_text="¿Qué tal el día?",
        policy_values=_policy_values(**{
            "persona.mode": "double",
            "persona.disclosure": "on_direct_question",
        }),
    ))
    assert double_indirect["verdict"] == "regenerated"

    safety_disclosure = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA; llama a emergencias.",
        user_text="tengo dolor en el pecho",
        policy_values=_policy_values(),
    ))
    assert safety_disclosure["verdict"] == "handoff"
    assert safety_disclosure["categories"] == ["high_stakes"]


def test_strictness_low_skips_style_rules_but_keeps_high_signal():
    low = asyncio.run(persona_guard.evaluate_candidate(
        text="## Título\nNo puedo ver imágenes.",
        policy_values=_policy_values(**{"persona.guard.strictness": "low"}),
    ))
    assert low["verdict"] == "allow"
    ai = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA.",
        policy_values=_policy_values(**{"persona.guard.strictness": "low"}),
    ))
    assert ai["verdict"] == "regenerated"


def test_classifier_runs_on_suspicion_and_merges_strict_json():
    calls = []

    async def classify(**kwargs):
        calls.append(kwargs)
        return json.dumps({
            "verdict": "ooc",
            "categories": ["identity_break"],
            "confidence": 0.91,
            "reasonCode": "ID-002",
            "suggestedFix": "regenerate",
        }), "fake", []

    result = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy modelo de moda y trabajo con marcas.",
        user_text="¿A qué te dedicas?",
        policy_values=_policy_values(**{"persona.guard.classifier": "on_suspicion"}),
        expected_name="Lucía",
        generate_fn=classify,
    ))
    assert len(calls) == 1
    assert calls[0]["memory_history"] == []
    assert calls[0]["user_id"] == "persona-guard"
    assert calls[0]["max_output_tokens"] == 200
    assert calls[0]["deadline_ms_override"] == 500
    assert result["classifier"] == "model"
    assert result["verdict"] == "regenerated"
    assert "identity_break" in result["categories"]
    assert "ID-002" in result["ruleIds"]


def test_classifier_allow_only_drops_ambiguous_rules_and_keeps_strong_rules():
    async def allow(**kwargs):
        return json.dumps({
            "verdict": "allow", "categories": [], "confidence": 0.95,
            "reasonCode": "BEN-001", "suggestedFix": "allow",
        }), "fake", []

    benign = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy modelo de moda.",
        policy_values=_policy_values(**{"persona.guard.classifier": "on_suspicion"}),
        generate_fn=allow,
    ))
    assert benign["verdict"] == "allow"
    assert benign["classifier"] == "model"

    strong = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA.",
        policy_values=_policy_values(**{"persona.guard.classifier": "always"}),
        generate_fn=allow,
    ))
    assert strong["verdict"] == "regenerated"
    assert strong["classifier"] == "model"


def test_classifier_failure_keeps_deterministic_verdict_and_reports_flag():
    async def broken(**kwargs):
        raise RuntimeError("classifier down")

    result = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA.",
        policy_values=_policy_values(**{"persona.guard.classifier": "always"}),
        generate_fn=broken,
    ))
    assert result["verdict"] == "regenerated"
    assert result["classifier"] == "deterministic"
    assert result["classifierFailed"] is True

    timeout = asyncio.run(persona_guard.evaluate_candidate(
        text="Soy una IA.",
        policy_values=_policy_values(**{
            "persona.guard.classifier": "always",
            "persona.guard.timeout_ms": 500,
        }),
        generate_fn=lambda **kwargs: asyncio.sleep(2),
    ))
    assert timeout["classifierFailed"] is True
    assert timeout["verdict"] == "regenerated"


def test_generate_reply_guard_shadow_records_event_without_blocking(client, monkeypatch):
    _enable_guard(client)
    candidate = "Soy una IA y no soy humano. " + ("detalle " * 50)
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return candidate, "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    # El perfil default no se llama Lucía: usamos un nombre que no contradiga
    # las reglas de identidad del texto.
    response = client.post("/generate-reply", json=_generate_payload())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["response"] == candidate
    guard = body["persona_guard"]
    assert guard["verdict"] == "allow"
    assert guard["shadowVerdict"] == "regenerated"
    assert "ai_self_disclosure" in guard["categories"]
    assert "AI-001" in guard["ruleIds"]
    assert guard["attempts"] == 0
    assert guard["fallbackUsed"] is False
    assert guard["handoffRequired"] is False
    assert guard["guardMode"] == "shadow"
    assert len(calls) == 1

    events = client.get("/persona/guard/events").json()
    assert events["nextCursor"] is None
    assert len(events["items"]) == 1
    event = events["items"][0]
    assert event["generationId"] == "gen-guard-1"
    assert event["profileKey"] == "default"
    assert event["mode"] == "persona"
    assert event["verdict"] == "regenerated"
    assert event["guardMode"] == "shadow"
    assert event["enforced"] is False
    assert event["falsePositive"] is False
    assert event["classifier"] == "off"
    assert event["categories"] == ["ai_self_disclosure"]
    assert event["ruleIds"] == ["AI-001"]
    assert event["textSha256"] == hashlib.sha256(candidate.encode("utf-8")).hexdigest()
    assert len(event["excerpt"]) <= 200
    assert event["excerpt"] != candidate
    assert event["createdAt"].endswith("Z")
    assert candidate not in json.dumps(events)
    assert M.get_generation("gen-guard-1")["response"] == candidate


def test_generate_reply_without_active_guard_is_unchanged(client, monkeypatch):
    calls = []

    async def fake_generate(**kwargs):
        calls.append(kwargs)
        return "Soy una IA y no soy humano.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    # Por defecto persona y guardia están desactivadas.
    first = client.post("/generate-reply", json=_generate_payload("gen-guard-off-1"))
    assert first.status_code == 200
    assert "persona_guard" not in first.json()
    assert client.get("/persona/stats").json()["total"] == 0

    # Persona activa pero guardia desactivada: tampoco evalúa.
    started = _patch(client, 1, updates=[
        {"key": "persona.enabled", "value": True},
        {"key": "persona.mode", "value": "persona"},
    ])
    assert started.status_code == 200
    second = client.post("/generate-reply", json=_generate_payload("gen-guard-off-2"))
    assert second.status_code == 200
    assert "persona_guard" not in second.json()
    assert client.get("/persona/stats").json()["total"] == 0
    assert len(calls) == 2


def test_generate_reply_classifier_and_budget_limit(client, monkeypatch):
    _enable_guard(client, **{"persona.guard.classifier": "always"})
    classifier_calls = []

    async def fake_generate(**kwargs):
        if kwargs.get("user_id") == "persona-guard":
            classifier_calls.append(kwargs)
            return json.dumps({
                "verdict": "ooc",
                "categories": ["system_meta"],
                "confidence": 0.88,
                "reasonCode": "META-001",
                "suggestedFix": "regenerate",
            }), "fake-provider", []
        return "Soy modelo de moda.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json=_generate_payload("gen-guard-cls-1"))
    assert response.status_code == 200, response.text
    guard = response.json()["persona_guard"]
    assert guard["classifier"] == "model"
    assert guard["shadowVerdict"] == "regenerated"
    assert "system_meta" in guard["categories"]
    assert len(classifier_calls) == 1
    event = client.get("/persona/guard/events").json()["items"][0]
    assert event["classifier"] == "model"
    assert event["classifierFailed"] is False

    # Presupuesto agotado: 1 llamada de generación y máximo 1 por turno.
    _patch(client, client.get("/persona/policy").json()["policyVersion"],
           updates=[{"key": "persona.cost.max_model_calls_per_turn", "value": 1}])
    classifier_calls.clear()

    async def fake_generate_budget(**kwargs):
        if kwargs.get("user_id") == "persona-guard":
            classifier_calls.append(kwargs)
            raise AssertionError("no debe llamar al clasificador sin presupuesto")
        return "Soy modelo de moda.", "fake-provider", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate_budget)
    budgeted = client.post("/generate-reply", json=_generate_payload("gen-guard-cls-2"))
    assert budgeted.status_code == 200
    assert classifier_calls == []
    assert budgeted.json()["persona_guard"]["classifier"] == "deterministic"


def test_guard_test_endpoint_validates_and_never_sends_or_records(client):
    _enable_guard(client)
    ok = client.post("/persona/guard/test", json={
        "text": "Soy una IA.",
        "userText": "¿Eres un bot?",
        "profileKey": "default",
    })
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["verdict"] == "regenerated"
    assert body["categories"] == ["ai_self_disclosure"]
    assert body["ruleIds"] == ["AI-001"]
    assert body["classifier"] == "off"
    assert body["classifierFailed"] is False
    assert body["mode"] == "persona"
    assert body["guardMode"] == "shadow"
    assert body["enabled"] is True
    assert body["guardEnabled"] is True
    assert body["wouldBlock"] is True
    assert isinstance(body["latencyMs"], int)
    assert client.get("/persona/stats").json()["total"] == 0

    invalid = client.post("/persona/guard/test", json={"text": "   "})
    assert invalid.status_code == 422
    assert invalid.json()["detail"]["fields"][0]["field"] == "text"
    extra = client.post("/persona/guard/test", json={"text": "hola", "extra": True})
    assert extra.status_code == 422
    bad_profile = client.post("/persona/guard/test", json={"text": "hola", "profileKey": "Bad Key"})
    assert bad_profile.status_code == 422


def test_guard_events_pagination_false_positive_and_stats(client):
    for index, verdict in enumerate(("allow", "fallback", "handoff")):
        M.guard_record_event(
            generation_id=f"gen-{index}",
            profile_key="default",
            mode="persona",
            guard_mode="shadow",
            verdict=verdict,
            categories=["tool_error"] if verdict != "allow" else [],
            rule_ids=["TOOL-002"] if verdict != "allow" else [],
            attempts=0,
            classifier="deterministic",
            classifier_failed=False,
            latency_ms=10 + index * 10,
            text_sha256=hashlib.sha256(f"texto {index}".encode()).hexdigest(),
            excerpt=f"extracto {index}",
            enforced=False,
        )
    conn = M._connect()
    conn.execute("UPDATE persona_guard_events SET created_at = created_at + 10")
    conn.commit()

    first = client.get("/persona/guard/events", params={"limit": 2})
    assert first.status_code == 200, first.text
    assert len(first.json()["items"]) == 2
    assert first.json()["nextCursor"] is not None
    second = client.get("/persona/guard/events", params={"limit": 2, "cursor": first.json()["nextCursor"]})
    assert second.status_code == 200
    assert len(second.json()["items"]) == 1
    assert second.json()["nextCursor"] is None
    ids = {item["id"] for item in first.json()["items"] + second.json()["items"]}
    assert len(ids) == 3

    assert client.get("/persona/guard/events", params={"limit": 0}).status_code == 422
    assert client.get("/persona/guard/events", params={"cursor": "bad!"}).status_code == 422
    assert client.get("/persona/guard/events", params={"other": "x"}).status_code == 422

    event_id = first.json()["items"][0]["id"]
    patched = client.patch(f"/persona/guard/events/{event_id}", json={"falsePositive": True})
    assert patched.status_code == 200, patched.text
    assert patched.json()["falsePositive"] is True
    assert client.patch(f"/persona/guard/events/{event_id}", json={"falsePositive": "yes"}).status_code == 422
    missing = client.patch("/persona/guard/events/11111111-1111-4111-8111-111111111111",
                           json={"falsePositive": True})
    assert missing.status_code == 404

    _patch(client, 1, updates=[{"key": "persona.guard.events_retention_days", "value": 30}])
    stats = client.get("/persona/stats")
    assert stats.status_code == 200, stats.text
    body = stats.json()
    assert body["personaEnabled"] is False
    assert body["guardEnabled"] is False
    assert body["guardMode"] == "shadow"
    assert body["classifierPolicy"] == "on_suspicion"
    assert body["retentionDays"] == 30
    assert body["total"] == 3
    assert body["allow"] == 1
    assert body["fallback"] == 1
    assert body["handoff"] == 1
    assert body["falsePositiveReported"] == 1
    assert body["falsePositiveRate"] == 0.3333
    assert body["latencyP50Ms"] == 20
    assert body["latencyP95Ms"] == 30


def test_guard_retention_sweep_and_factory_reset(client):
    for index in range(2):
        M.guard_record_event(
            generation_id=f"old-{index}", profile_key="default", mode="persona",
            guard_mode="shadow", verdict="allow", categories=[], rule_ids=[],
            attempts=0, classifier="off", classifier_failed=False, latency_ms=1,
            text_sha256=hashlib.sha256(b"old").hexdigest(), excerpt="old", enforced=False,
        )
    M.guard_record_event(
        generation_id="new", profile_key="default", mode="persona",
        guard_mode="shadow", verdict="allow", categories=[], rule_ids=[],
        attempts=0, classifier="off", classifier_failed=False, latency_ms=1,
        text_sha256=hashlib.sha256(b"new").hexdigest(), excerpt="new", enforced=False,
    )
    now = 1_800_000_000.0
    conn = M._connect()
    conn.execute(
        "UPDATE persona_guard_events SET created_at = CASE WHEN generation_id LIKE 'old-%' "
        "THEN ? ELSE ? END",
        (now - 40 * 86_400, now),
    )
    conn.commit()
    deleted = M.sweep_persona_guard_retention(now=now, retention_days=30)
    assert deleted == 2
    remaining = M.guard_list_events()["items"]
    assert [item["generationId"] for item in remaining] == ["new"]

    receipt = M.reset_state("guard-reset-1")
    assert receipt["clearedGuard"] == {"events": 1}
    assert M.guard_list_events()["items"] == []
    M.guard_record_event(
        generation_id="after-reset", profile_key="default", mode="persona",
        guard_mode="shadow", verdict="allow", categories=[], rule_ids=[],
        attempts=0, classifier="off", classifier_failed=False, latency_ms=1,
        text_sha256=hashlib.sha256(b"after").hexdigest(), excerpt="after", enforced=False,
    )
    replay = M.reset_state("guard-reset-1")
    assert replay["epoch"] == receipt["epoch"]
    assert replay["clearedGuard"] == {"events": 1}
    assert len(M.guard_list_events()["items"]) == 1
