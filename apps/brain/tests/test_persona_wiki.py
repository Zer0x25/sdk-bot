"""P4: wiki general de la cuenta, propuestas revisadas y curación determinista."""

import json
import os
import sys
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import context_memory
import main as brain_main
import memory as M
import persona
import persona_memory
from persona import PersonaPolicyStore

ACCOUNT = "11111111-1111-4111-8111-111111111111"
OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222"
CONTACT = "33333333-3333-4333-8333-333333333333"
FACT_ONE = "44444444-4444-4444-8444-444444444444"
FACT_TWO = "55555555-5555-4555-8555-555555555555"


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


def _patch(client, updates):
    version = client.get("/persona/policy").json()["policyVersion"]
    response = client.patch("/persona/policy", json={"expectedVersion": version, "updates": updates})
    assert response.status_code == 200, response.text
    return response


def test_manual_wiki_fact_create_list_retract_supersede_and_validation(client):
    created = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "hours",
        "value": {"text": "Atendemos de 9 a 18"},
    }, headers={"x-admin-actor": "actor-1"})
    assert created.status_code == 200, created.text
    fact = created.json()
    assert fact["status"] == "active"
    assert fact["sourceKind"] == "manual"
    assert fact["createdBy"] == "actor-1"
    assert fact["sanitized"] is True

    listed = client.get("/persona/wiki/general", params={"accountId": ACCOUNT})
    assert listed.status_code == 200
    body = listed.json()
    assert len(body["items"]) == 1
    assert body["usage"] == {"total": 1, "active": 1, "historical": 0, "quota": 200}

    conflict = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "hours",
        "value": {"text": "Otro horario"},
    })
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["code"] == "WIKI_FACT_ACTIVE_EXISTS"
    assert conflict.json()["detail"]["activeFactId"] == fact["factId"]

    replaced = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "hours",
        "value": {"text": "Atendemos de 10 a 19"},
        "supersedeFactId": fact["factId"],
    })
    assert replaced.status_code == 200, replaced.text
    new_fact = replaced.json()
    assert new_fact["factId"] != fact["factId"]
    listed_all = client.get("/persona/wiki/general", params={"accountId": ACCOUNT}).json()
    statuses = {(item["factId"], item["status"]) for item in listed_all["items"]}
    assert (fact["factId"], "superseded") in statuses
    assert (new_fact["factId"], "active") in statuses
    assert listed_all["usage"]["historical"] == 1

    retracted = client.post(f"/persona/wiki/general/{new_fact['factId']}/retract",
                            json={"accountId": ACCOUNT})
    assert retracted.status_code == 200
    assert retracted.json()["status"] == "retracted"
    again = client.post(f"/persona/wiki/general/{new_fact['factId']}/retract",
                        json={"accountId": ACCOUNT})
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "WIKI_FACT_NOT_ACTIVE"

    secret = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "secret",
        "value": {"text": "sk-supersecretkey123"},
    })
    assert secret.status_code == 422
    assert secret.json()["detail"]["code"] == "WIKI_FACT_UNSAFE"
    bad_value = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "empty", "value": {},
    })
    assert bad_value.status_code == 422
    unknown = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "hours",
        "value": {"text": "x"}, "extra": True,
    })
    assert unknown.status_code == 422
    assert client.get("/persona/wiki/general").status_code == 422
    assert client.get("/persona/wiki/general", params={"accountId": ACCOUNT, "other": "1"}).status_code == 422


def test_general_quota_is_separate_and_rejects_excess(client):
    _patch(client, [{"key": "persona.memory.general_facts", "value": 20}])
    for index in range(20):
        response = client.post("/persona/wiki/general", json={
            "accountId": ACCOUNT, "category": "business", "key": f"fact-{index}",
            "value": {"text": f"valor {index}"},
        })
        assert response.status_code == 200, response.text
    over = client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "fact-over",
        "value": {"text": "no cabe"},
    })
    assert over.status_code == 422
    assert over.json()["detail"]["code"] == "WIKI_GENERAL_QUOTA_EXCEEDED"
    # Otra cuenta tiene su propia cuota.
    other = client.post("/persona/wiki/general", json={
        "accountId": OTHER_ACCOUNT, "category": "business", "key": "fact-0",
        "value": {"text": "otra cuenta"},
    })
    assert other.status_code == 200


def test_proposals_are_never_injected_until_approved_with_explicit_sanitization(client):
    proposal = client.post("/persona/wiki/general/proposals", json={
        "accountId": ACCOUNT, "category": "business", "key": "delivery",
        "value": {"text": "Enviamos en 24h"},
        "origin": "owner_content",
        "sourceExcerpt": "Nuestro envío tarda 24h",
    })
    assert proposal.status_code == 200, proposal.text
    pending = proposal.json()
    assert pending["status"] == "pending_review"
    assert pending["sanitizationClean"] is True

    # Pendiente: no se inyecta aunque la wiki general esté activa.
    _patch(client, [{"key": "persona.memory.general.enabled", "value": True}])
    prompt = brain_main._system_instruction(brain_main.ChatRequest(
        user_id="whatsapp:1", message="hola", bot_profile="default", bot_id=ACCOUNT,
    ))
    assert "Enviamos en 24h" not in prompt

    missing_confirm = client.post(
        f"/persona/wiki/general/proposals/{pending['proposalId']}/approve",
        json={"accountId": ACCOUNT},
    )
    assert missing_confirm.status_code == 422
    assert missing_confirm.json()["detail"]["code"] == "WIKI_SANITIZATION_CONFIRMATION_REQUIRED"

    approved = client.post(
        f"/persona/wiki/general/proposals/{pending['proposalId']}/approve",
        json={"accountId": ACCOUNT, "confirmSanitized": True},
        headers={"x-admin-actor": "reviewer-1"},
    )
    assert approved.status_code == 200, approved.text
    result = approved.json()
    assert result["proposal"]["status"] == "approved"
    assert result["proposal"]["reviewedBy"] == "reviewer-1"
    assert result["proposal"]["approvedFactId"] == result["fact"]["factId"]
    assert result["fact"]["status"] == "active"
    assert result["fact"]["sourceKind"] == "owner_content"

    approved_twice = client.post(
        f"/persona/wiki/general/proposals/{pending['proposalId']}/approve",
        json={"accountId": ACCOUNT, "confirmSanitized": True},
    )
    assert approved_twice.status_code == 409
    assert approved_twice.json()["detail"]["code"] == "WIKI_PROPOSAL_CONFLICT"

    prompt = brain_main._system_instruction(brain_main.ChatRequest(
        user_id="whatsapp:1", message="hola", bot_profile="default", bot_id=ACCOUNT,
    ))
    assert "[Wiki general de la cuenta" in prompt
    assert "Enviamos en 24h" in prompt
    other_prompt = brain_main._system_instruction(brain_main.ChatRequest(
        user_id="whatsapp:2", message="hola", bot_profile="default", bot_id=OTHER_ACCOUNT,
    ))
    assert "Enviamos en 24h" not in other_prompt

    second = client.post("/persona/wiki/general/proposals", json={
        "accountId": ACCOUNT, "category": "business", "key": "returns",
        "value": {"text": "Devoluciones en 30 días"}, "origin": "conversation",
        "sourceContactRef": CONTACT, "sourceExcerpt": "correo privado cliente@example.com",
    })
    assert second.status_code == 200
    second_body = second.json()
    assert second_body["sanitizationIssues"] == ["email"]
    assert second_body["sanitizationClean"] is False
    assert "cliente@example.com" not in second_body["sourceExcerpt"]
    rejected = client.post(
        f"/persona/wiki/general/proposals/{second_body['proposalId']}/reject",
        json={"accountId": ACCOUNT, "reason": "Dato privado de contacto"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["reviewNote"] == "Dato privado de contacto"
    listed = client.get("/persona/wiki/general/proposals", params={"accountId": ACCOUNT}).json()
    assert len(listed["items"]) == 0  # default pending_review; aprobada y rechazada ya no aparecen
    history = client.get("/persona/wiki/general/proposals", params={"accountId": ACCOUNT, "status": "all"}).json()
    assert len(history["items"]) == 2

    unsafe = client.post("/persona/wiki/general/proposals", json={
        "accountId": ACCOUNT, "category": "business", "key": "leak",
        "value": {"text": "password: hunter2"}, "origin": "owner_content",
    })
    assert unsafe.status_code == 422
    assert unsafe.json()["detail"]["code"] == "WIKI_PROPOSAL_UNSAFE"
    promotion_without_contact = client.post("/persona/wiki/general/proposals", json={
        "accountId": ACCOUNT, "category": "business", "key": "promo",
        "value": {"text": "Promoción"}, "origin": "contact_promotion",
    })
    assert promotion_without_contact.status_code == 422


def test_general_wiki_injected_in_generate_reply_with_budget(client, monkeypatch):
    _patch(client, [
        {"key": "persona.memory.general.enabled", "value": True},
        {"key": "persona.enabled", "value": True},
        {"key": "persona.mode", "value": "persona"},
    ])
    client.post("/persona/wiki/general", json={
        "accountId": ACCOUNT, "category": "business", "key": "a-name",
        "value": {"text": "Acme Studio"},
    })
    for index in range(10):
        created = client.post("/persona/wiki/general", json={
            "accountId": ACCOUNT, "category": "business", "key": f"z-{index}",
            "value": {"text": "dato " * 40},
        })
        assert created.status_code == 200, created.text
    captured = []

    async def fake_generate(**kwargs):
        captured.append(kwargs)
        return "Respuesta", "fake", []

    monkeypatch.setattr(brain_main, "generate_ai_response", fake_generate)
    response = client.post("/generate-reply", json={
        "user_id": "whatsapp:34600000000",
        "message": "hola",
        "bot_profile": "default",
        "generation_id": "gen-wiki-1",
        "conversation_id": "conversation-wiki-1",
        "context_version": "1",
        "through_message_id": "message-wiki-1",
        "context": [{"role": "user", "author_kind": "customer", "content": "hola"}],
        "memory_bot_id": ACCOUNT,
    })
    assert response.status_code == 200, response.text
    system_instruction = captured[0]["system_instruction"]
    assert "[Wiki general de la cuenta" in system_instruction
    assert "Acme Studio" in system_instruction
    assert len(system_instruction.split("[Wiki general de la cuenta", 1)[1]) < 1600

    # /chat legado también recibe la wiki del bot_id.
    captured.clear()
    chat = client.post("/chat", json={
        "user_id": "whatsapp:34600000000", "message": "hola", "bot_profile": "default",
        "bot_id": ACCOUNT,
    })
    assert chat.status_code == 200
    assert "[Wiki general de la cuenta" in captured[0]["system_instruction"]


def _seed_contact_fact(conn, fact_id: str, *, status: str, updated_at: str,
                       key: str = "preference.language") -> None:
    conn.execute(
        "INSERT INTO memory_scopes(bot_id,contact_id,memory_epoch,frontier_message_id,frontier_archive_seq,"
        "frontier_at,updated_at) VALUES(?,?,1,NULL,'0',NULL,?) ON CONFLICT DO NOTHING",
        (ACCOUNT, CONTACT, updated_at),
    )
    conn.execute(
        "INSERT INTO memory_facts(bot_id,contact_id,memory_epoch,fact_id,category,fact_key,value_json,status,"
        "valid_from,valid_until,confirmed_at,origin,conversation_id,evidence_status,created_at,updated_at) "
        "VALUES(?,?,1,?,?,?,?,?,NULL,NULL,?,'stated',?,'available',?,?)",
        (ACCOUNT, CONTACT, fact_id, "preference", key, json.dumps({"value": "es"}), status,
         updated_at, "33333333-3333-4333-8333-333333333333", updated_at, updated_at),
    )
    conn.execute(
        "INSERT INTO memory_fact_sources(bot_id,contact_id,memory_epoch,fact_id,message_id,conversation_id,"
        "occurred_at,author_kind,content) VALUES(?,?,1,?,?,?,?,'customer',?)",
        (ACCOUNT, CONTACT, fact_id, "55555555-5555-4555-8555-555555555555",
         "33333333-3333-4333-8333-333333333333", updated_at, "hablo español"),
    )


def test_curation_dry_run_apply_idempotent_and_audited(client):
    disabled = client.post("/persona/curation/run", json={"dryRun": True})
    assert disabled.status_code == 422
    assert disabled.json()["detail"]["code"] == "CURATION_DISABLED"

    _patch(client, [
        {"key": "persona.memory.curation.enabled", "value": True},
        {"key": "persona.memory.curation.retention_days", "value": 30},
    ])
    conn = M._connect()
    old = "2020-01-01T00:00:00.000Z"
    recent = "2099-01-01T00:00:00.000Z"
    _seed_contact_fact(conn, FACT_ONE, status="superseded", updated_at=old, key="preference.language")
    _seed_contact_fact(conn, FACT_TWO, status="retracted", updated_at=recent, key="preference.city")
    conn.execute(
        "INSERT INTO persona_wiki_facts(fact_id,account_id,category,fact_key,value_json,status,source_kind,"
        "source_ref,created_by,updated_by,approved_by,approved_at,sanitized,created_at,updated_at) "
        "VALUES('66666666-6666-4666-8666-666666666666',?,'business','old','{\"text\":\"viejo\"}','superseded',"
        "'manual',NULL,'a','a','a',?,1,?,?)",
        (ACCOUNT, old, old, old),
    )
    conn.execute(
        "INSERT INTO persona_wiki_proposals(proposal_id,account_id,category,fact_key,value_json,status,origin,"
        "source_excerpt,sanitization_clean,sanitization_issues,proposed_by,created_at,reviewed_by,reviewed_at) "
        "VALUES('77777777-7777-4777-8777-777777777777',?,'business','rejected','{\"text\":\"no\"}','rejected',"
        "'owner_content','',1,'[]','a',?, 'b', ?)",
        (ACCOUNT, old, old),
    )
    conn.commit()

    dry = client.post("/persona/curation/run", json={"dryRun": True}, headers={"x-admin-actor": "actor-1"})
    assert dry.status_code == 200, dry.text
    dry_body = dry.json()
    assert dry_body["mode"] == "dry_run"
    assert dry_body["applied"] is False
    assert dry_body["trigger"] == "manual"
    assert dry_body["retentionDays"] == 30
    assert dry_body["contactFactsPruned"] == 1
    assert dry_body["contactSourcesPruned"] == 1
    assert dry_body["generalFactsPruned"] == 1
    assert dry_body["rejectedProposalsPruned"] == 1
    assert len(dry_body["scopes"]) == 1
    # Dry-run no borra nada.
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 2
    assert conn.execute("SELECT count(*) FROM persona_wiki_facts").fetchone()[0] == 1
    assert conn.execute("SELECT count(*) FROM persona_wiki_proposals").fetchone()[0] == 1

    applied = client.post("/persona/curation/run", json={"dryRun": False}, headers={"x-admin-actor": "actor-1"})
    assert applied.status_code == 200, applied.text
    applied_body = applied.json()
    assert applied_body["mode"] == "apply"
    assert applied_body["applied"] is True
    assert applied_body["contactFactsPruned"] == 1
    assert applied_body["generalFactsPruned"] == 1
    assert applied_body["rejectedProposalsPruned"] == 1
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 1
    assert conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0] == 1
    assert conn.execute("SELECT count(*) FROM persona_wiki_facts").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM persona_wiki_proposals").fetchone()[0] == 0

    second = client.post("/persona/curation/run", json={"dryRun": False})
    assert second.status_code == 200
    assert second.json()["contactFactsPruned"] == 0
    assert second.json()["generalFactsPruned"] == 0
    assert second.json()["rejectedProposalsPruned"] == 0

    runs = client.get("/persona/curation/runs", params={"limit": 10})
    assert runs.status_code == 200
    items = runs.json()["items"]
    assert len(items) == 3
    assert [item["mode"] for item in items] == ["apply", "apply", "dry_run"]
    assert items[2]["actorId"] == "actor-1"
    assert client.get("/persona/curation/runs", params={"limit": 0}).status_code == 422
    assert client.get("/persona/curation/runs", params={"other": "1"}).status_code == 422


def test_curation_threshold_prunes_historical_and_frees_quota(client, monkeypatch):
    _patch(client, [
        {"key": "persona.memory.curation.enabled", "value": True},
        {"key": "persona.memory.curation.retention_days", "value": 30},
        {"key": "persona.memory.facts_per_contact", "value": 50},
        {"key": "persona.memory.facts_per_category", "value": 20},
        {"key": "persona.memory.curation.quota_threshold", "value": 50},
    ])
    # La cuota real mínima del catálogo es 50; el umbral 50% se dispara a 25
    # filas. Forzamos un techo pequeño en el módulo para probar el umbral sin
    # crear decenas de hechos.
    values = {
        "persona.memory.curation.enabled": True,
        "persona.memory.curation.retention_days": 30,
        "persona.memory.curation.quota_threshold": 50,
        "persona.memory.facts_per_contact": 4,
        "persona.memory.facts_per_category": 4,
        "persona.memory.general_facts": 200,
        "persona.memory.curation.hour": 3,
    }
    monkeypatch.setattr(persona_memory, "_policy_values", lambda: values)
    conn = M._connect()
    old = "2020-01-01T00:00:00.000Z"
    _seed_contact_fact(conn, FACT_ONE, status="superseded", updated_at=old, key="preference.language")
    _seed_contact_fact(conn, FACT_TWO, status="active", updated_at=old, key="preference.city")
    conn.commit()
    # 2/4 = 50% del umbral: la poda elimina el histórico vencido y deja el activo.
    pruned = persona_memory.prune_contact_history_for_threshold(
        conn, bot_id=ACCOUNT, contact_id=CONTACT, memory_epoch=1,
        now="2026-12-17T12:00:00.000Z",
    )
    assert pruned == 1
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 1
    assert conn.execute("SELECT status FROM memory_facts").fetchone()[0] == "active"
    runs = conn.execute("SELECT trigger, applied FROM persona_curation_runs").fetchall()
    assert len(runs) == 1
    assert (runs[0]["trigger"], runs[0]["applied"]) == ("threshold", 1)


def test_scheduled_curation_tick_runs_once_per_day_when_due(client, monkeypatch):
    _patch(client, [
        {"key": "persona.memory.curation.enabled", "value": True},
        {"key": "persona.memory.curation.hour", "value": 3},
    ])
    calls = []

    def fake_run(**kwargs):
        calls.append(kwargs)
        return {"contactFactsPruned": 0}

    monkeypatch.setattr(brain_main, "curation_run", fake_run)
    before = datetime(2026, 12, 17, 2, 59, tzinfo=UTC)
    assert brain_main._run_persona_curation_tick(before) is None
    due = datetime(2026, 12, 17, 3, 1, tzinfo=UTC)
    assert brain_main._run_persona_curation_tick(due) is not None
    assert calls == [{"trigger": "schedule", "dry_run": False, "actor_id": None}]
    conn = M._connect()
    conn.execute(
        "INSERT INTO persona_curation_runs(run_id,trigger,mode,applied,actor_id,created_at,finished_at,result_json) "
        "VALUES('88888888-8888-4888-8888-888888888888','schedule','apply',1,NULL,?,?, '{}')",
        ("2026-12-17T03:01:00.000Z", "2026-12-17T03:01:00.000Z"),
    )
    conn.commit()
    # Mismo día: ya no repite.
    assert brain_main._run_persona_curation_tick(datetime(2026, 12, 17, 4, 0, tzinfo=UTC)) is None
    # Otro día con el mismo hueco aún no ejecutado sí corre.
    assert brain_main._run_persona_curation_tick(datetime(2026, 12, 18, 3, 30, tzinfo=UTC)) is not None
    assert len(calls) == 2
    conn.execute(
        "INSERT INTO persona_curation_runs(run_id,trigger,mode,applied,actor_id,created_at,finished_at,result_json) "
        "VALUES('99999999-9999-4999-8999-999999999999','schedule','apply',1,NULL,?,?, '{}')",
        ("2026-12-18T03:31:00.000Z", "2026-12-18T03:31:00.000Z"),
    )
    conn.commit()
    assert brain_main._run_persona_curation_tick(datetime(2026, 12, 18, 4, 0, tzinfo=UTC)) is None
    assert len(calls) == 2
