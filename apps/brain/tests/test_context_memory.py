"""Aislamiento y epoch de la memoria contextual por contacto (F11.1).

Cada prueba usa su propia base temporal: nada toca el estado real del Brain.
"""
import json
import uuid

import pytest

import context_memory
import memory
from models import (
    MemoryFact,
    MemoryFactMutation,
    MemoryLiveSummary,
    MemorySourceMessage,
)

BOT = "bot-alpha"
OTHER_BOT = "bot-beta"
CONTACT = "11111111-1111-4111-8111-111111111111"
OTHER_CONTACT = "22222222-2222-4222-8222-222222222222"
CONVERSATION = "33333333-3333-4333-8333-333333333333"
SOURCE_ID = "55555555-5555-4555-8555-555555555555"
OTHER_SOURCE_ID = "99999999-9999-4999-8999-999999999999"
FIRST_FACT = "66666666-6666-4666-8666-666666666666"
SECOND_FACT = "88888888-8888-4888-8888-888888888888"

LANGUAGE_CONTENT = "hablo español"
LANGUAGE_CORRECTION_CONTENT = "hablo inglés"
CITY_CONTENT = "vivo en madrid y hablo español"


@pytest.fixture
def database(tmp_path, monkeypatch):
    if memory._conn is not None:
        memory._conn.close()
    memory._conn = None
    monkeypatch.setattr(memory, "DB_PATH", str(tmp_path / "memory.db"))
    monkeypatch.setattr(memory, "_writes_since_global_sweep", 0)
    monkeypatch.setattr(memory, "_generation_checkpoint_pending", False)
    monkeypatch.setattr(memory, "_last_generation_compaction_at", 0.0)
    yield tmp_path
    if memory._conn is not None:
        memory._conn.close()
    memory._conn = None


def _message(message_id: str, content: str = LANGUAGE_CONTENT, conversation_id: str = CONVERSATION):
    return MemorySourceMessage.model_validate({
        "messageId": message_id,
        "conversationId": conversation_id,
        "occurredAt": "2026-12-07T10:00:00.000Z",
        "authorKind": "customer",
        "content": content,
    })


def _summary(state: str = "estado inicial"):
    return MemoryLiveSummary.model_validate({
        "state": state,
        "goals": [],
        "openTopics": [],
        "agreements": [],
        "nextSteps": [],
        "pendingQuestions": [],
        "preferences": [],
    })


def _fact(fact_id: str, *, key: str = "preference.language", value: str = "es",
          contact_id: str = CONTACT, bot_id: str = BOT, epoch: int = 1,
          source_id: str = SOURCE_ID, content: str = LANGUAGE_CONTENT):
    return MemoryFact.model_validate({
        "factId": fact_id,
        "botId": bot_id,
        "contactId": contact_id,
        "memoryEpoch": epoch,
        "category": "preference" if key.startswith("preference") else "identity",
        "key": key,
        "value": {"value": value},
        "status": "active",
        "validFrom": None,
        "validUntil": None,
        "confirmedAt": "2026-12-07T10:00:00.000Z",
        "origin": "stated",
        "conversationId": CONVERSATION,
        "evidenceStatus": "available",
        "sources": [{
            "messageId": source_id,
            "conversationId": CONVERSATION,
            "occurredAt": "2026-12-07T10:00:00.000Z",
            "authorKind": "customer",
            "content": content,
        }],
    })


def _mutation(action: str, fact: MemoryFact, target: str | None = None):
    return MemoryFactMutation.model_validate({
        "action": action,
        "fact": fact.model_dump(by_alias=True),
        "targetFactId": target,
    })


def _maintenance(**overrides):
    payload = {
        "bot_id": BOT,
        "contact_id": CONTACT,
        "memory_epoch": 1,
        "base_revision": 0,
        "idempotency_key": "idem-" + uuid.uuid4().hex,
        "messages": [_message(SOURCE_ID)],
        "through_message_id": SOURCE_ID,
        "through_archive_seq": "12",
        "summary": _summary(),
        "fact_mutations": [],
    }
    payload.update(overrides)
    return payload


def test_maintenance_writes_live_summary_and_fact(database):
    result = memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    assert result.applied is True
    assert result.idempotent is False
    assert result.revision == 1
    snapshot = memory.context_snapshot(BOT, CONTACT, 1)
    assert snapshot is not None
    assert snapshot.revision == 1
    assert snapshot.summary.state == "estado inicial"
    assert snapshot.anchor.through_archive_seq == "12"
    found = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert len(found.hits) == 1
    assert found.hits[0].key == "preference.language"
    assert found.hits[0].sources[0].message_id == SOURCE_ID


def test_repeated_delta_is_idempotent(database):
    payload = _maintenance()
    first = memory.context_apply_maintenance(**payload)
    second = memory.context_apply_maintenance(**payload)
    assert first.revision == second.revision == 1
    assert second.applied is False
    assert second.idempotent is True
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0] == 1


def test_idempotency_key_does_not_leak_between_contacts(database):
    """La misma clave en otro contacto es otro delta, no el mismo resultado."""
    shared_key = "idem-" + uuid.uuid4().hex
    memory.context_apply_maintenance(**_maintenance(
        idempotency_key=shared_key,
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    other = memory.context_apply_maintenance(**_maintenance(
        contact_id=OTHER_CONTACT,
        idempotency_key=shared_key,
        fact_mutations=[_mutation("upsert", _fact(
            FIRST_FACT, contact_id=OTHER_CONTACT,
        ))],
    ))
    assert other.applied is True
    assert other.idempotent is False
    assert other.contact_id == OTHER_CONTACT
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 2
    assert conn.execute("SELECT count(*) FROM memory_maintenance_receipts").fetchone()[0] == 2


def test_stale_base_revision_is_rejected(database):
    memory.context_apply_maintenance(**_maintenance())
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_BASE_REVISION_STALE"):
        memory.context_apply_maintenance(**_maintenance(base_revision=0))


def test_memory_does_not_leak_between_contacts(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    other = memory.context_search_facts(
        bot_id=BOT, contact_id=OTHER_CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert other.hits == []
    assert memory.context_snapshot(BOT, OTHER_CONTACT, 1) is None


def test_memory_does_not_leak_between_bots(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    other = memory.context_search_facts(
        bot_id=OTHER_BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert other.hits == []
    assert memory.context_snapshot(OTHER_BOT, CONTACT, 1) is None


def test_fact_of_another_contact_cannot_be_written(database):
    foreign = _fact(FIRST_FACT, contact_id=OTHER_CONTACT)
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_FACT_SCOPE_MISMATCH"):
        memory.context_apply_maintenance(**_maintenance(
            fact_mutations=[_mutation("upsert", foreign)],
        ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0


def test_invented_source_is_rejected(database):
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_SOURCE_NOT_IN_REQUEST"):
        memory.context_apply_maintenance(**_maintenance(
            messages=[_message("77777777-7777-4777-8777-777777777777")],
            fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
        ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0


def test_rewritten_source_content_is_rejected(database):
    """La fuente debe ser la del delta, no una copia reescrita del mensaje."""
    tampered = _fact(FIRST_FACT, content="hablo japones")
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_SOURCE_CONTENT_MISMATCH"):
        memory.context_apply_maintenance(**_maintenance(
            fact_mutations=[_mutation("upsert", tampered)],
        ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0


def test_correction_supersedes_previous_fact_without_losing_it(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    memory.context_apply_maintenance(**_maintenance(
        base_revision=1,
        messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, LANGUAGE_CORRECTION_CONTENT)],
        fact_mutations=[_mutation(
            "supersede",
            _fact(SECOND_FACT, value="en", source_id=OTHER_SOURCE_ID,
                  content=LANGUAGE_CORRECTION_CONTENT),
            target=FIRST_FACT,
        )],
    ))
    conn = memory._connect()
    rows = conn.execute("SELECT fact_id, status FROM memory_facts ORDER BY fact_id").fetchall()
    assert [(row["fact_id"], row["status"]) for row in rows] == [
        (FIRST_FACT, "superseded"), (SECOND_FACT, "active"),
    ]
    active = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="hablo", limit=5,
    )
    assert [hit.fact_id for hit in active.hits] == [SECOND_FACT]
    # El hecho superado conserva valor: nada se sobrescribe en silencio.
    superseded = conn.execute(
        "SELECT value_json FROM memory_facts WHERE fact_id=?", (FIRST_FACT,)
    ).fetchone()[0]
    assert '"es"' in superseded


def test_upsert_cannot_silently_overwrite_an_existing_fact(database):
    """Un upsert solo crea: corregir un hecho exige `supersede`.

    Sobrescribir el valor en silencio perdería el anterior y su evidencia, que
    es justo lo que la spec §6.2 prohíbe.
    """
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    with pytest.raises(context_memory.ContextMemoryError) as error:
        memory.context_apply_maintenance(**_maintenance(
            base_revision=1,
            messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, LANGUAGE_CORRECTION_CONTENT)],
            fact_mutations=[_mutation("upsert", _fact(
                FIRST_FACT, value="ingles", source_id=OTHER_SOURCE_ID,
                content=LANGUAGE_CORRECTION_CONTENT,
            ))],
        ))
    assert str(error.value) == "MEMORY_FACT_ALREADY_EXISTS"
    conn = memory._connect()
    row = conn.execute(
        "SELECT value_json, status FROM memory_facts WHERE fact_id=?", (FIRST_FACT,)
    ).fetchone()
    assert json.loads(row["value_json"])["value"] == "es"
    assert row["status"] == "active"


def test_retraction_marks_fact_and_hides_it_from_search(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    memory.context_apply_maintenance(**_maintenance(
        base_revision=1,
        fact_mutations=[_mutation("retract", _fact(FIRST_FACT), target=FIRST_FACT)],
    ))
    conn = memory._connect()
    assert conn.execute(
        "SELECT status FROM memory_facts WHERE fact_id=?", (FIRST_FACT,)
    ).fetchone()[0] == "retracted"
    assert memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="hablo", limit=5,
    ).hits == []


def test_retraction_keeps_the_evidence_of_the_retracted_fact(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    memory.context_apply_maintenance(**_maintenance(
        base_revision=1,
        fact_mutations=[_mutation("retract", _fact(FIRST_FACT), target=FIRST_FACT)],
    ))
    conn = memory._connect()
    assert conn.execute(
        "SELECT count(*) FROM memory_fact_sources WHERE fact_id=?", (FIRST_FACT,)
    ).fetchone()[0] == 1


def test_clear_bumps_epoch_and_drops_derived_memory(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    assert memory.context_current_epoch(BOT, CONTACT) == 1
    epoch = memory.context_bump_epoch(bot_id=BOT, contact_id=CONTACT)
    assert epoch == 2
    assert memory.context_current_epoch(BOT, CONTACT) == 2
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0] == 0
    assert memory.context_snapshot(BOT, CONTACT, 2) is None
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_EPOCH_STALE"):
        memory.context_apply_maintenance(**_maintenance())


def test_forget_contact_removes_every_derived_trace(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    result = memory.context_forget(bot_id=BOT, contact_id=CONTACT, memory_epoch=1)
    assert result.cleared_facts == 1
    assert result.cleared_revisions == 1
    assert result.cleared_sources == 1
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0] == 0


def test_forget_contact_bumps_epoch_so_late_work_cannot_resurrect_it(database):
    """Olvidar es definitivo: un trabajo tardío con el epoch viejo no escribe."""
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    memory.context_forget(bot_id=BOT, contact_id=CONTACT, memory_epoch=1)
    assert memory.context_current_epoch(BOT, CONTACT) == 2
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_EPOCH_STALE"):
        memory.context_apply_maintenance(**_maintenance(
            fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
        ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0


def test_forget_contact_without_epoch_uses_the_current_one(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    result = memory.context_forget(bot_id=BOT, contact_id=CONTACT)
    assert result.cleared_facts == 1
    assert result.memory_epoch == 1
    assert memory.context_current_epoch(BOT, CONTACT) == 2


def test_forget_single_fact_keeps_the_rest(database):
    memory.context_apply_maintenance(**_maintenance(
        messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, CITY_CONTENT)],
        fact_mutations=[
            _mutation("upsert", _fact(FIRST_FACT)),
            _mutation("upsert", _fact(
                SECOND_FACT, key="identity.city", value="madrid", source_id=OTHER_SOURCE_ID,
                content=CITY_CONTENT,
            )),
        ],
    ))
    result = memory.context_forget(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, fact_id=SECOND_FACT,
    )
    assert result.cleared_facts == 1
    conn = memory._connect()
    assert [row[0] for row in conn.execute("SELECT fact_id FROM memory_facts")] == [FIRST_FACT]


def test_the_same_fact_id_in_two_contacts_stays_separate(database):
    """El fact_id identifica el hecho, no la fila: dos contactos pueden usarlo.

    La clave real es (bot, contacto, epoch, fact_id). Si el fact_id fuera la
    clave primaria global, el segundo contacto pisaría el hecho del primero.
    """
    shared_fact_id = "77777777-7777-4777-8777-777777777777"
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(shared_fact_id, value="es"))],
    ))
    memory.context_apply_maintenance(**_maintenance(
        contact_id=OTHER_CONTACT,
        fact_mutations=[_mutation("upsert", _fact(
            shared_fact_id, value="ingles", contact_id=OTHER_CONTACT,
        ))],
    ))
    conn = memory._connect()
    rows = conn.execute(
        "SELECT contact_id,value_json FROM memory_facts WHERE fact_id=? ORDER BY contact_id",
        (shared_fact_id,),
    ).fetchall()
    assert len(rows) == 2
    assert json.loads(rows[0]["value_json"])["value"] == "es"
    assert json.loads(rows[1]["value_json"])["value"] == "ingles"


def test_forgetting_a_fact_in_one_contact_keeps_the_other_contact_copy(database):
    """Olvidar en un contacto no borra el hecho homónimo de otro contacto."""
    shared_fact_id = "77777777-7777-4777-8777-777777777777"
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(shared_fact_id, value="es"))],
    ))
    memory.context_apply_maintenance(**_maintenance(
        contact_id=OTHER_CONTACT,
        fact_mutations=[_mutation("upsert", _fact(
            shared_fact_id, value="ingles", contact_id=OTHER_CONTACT,
        ))],
    ))
    memory.context_forget(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, fact_id=shared_fact_id,
    )
    conn = memory._connect()
    rows = conn.execute(
        "SELECT contact_id FROM memory_facts WHERE fact_id=?", (shared_fact_id,)
    ).fetchall()
    assert [row["contact_id"] for row in rows] == [OTHER_CONTACT]


def test_a_contact_cannot_read_or_erase_another_contact_fact(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    with pytest.raises(context_memory.ContextMemoryError) as error:
        memory.context_forget(
            bot_id=BOT, contact_id=OTHER_CONTACT, memory_epoch=1, fact_id=FIRST_FACT,
        )
    assert str(error.value) == "MEMORY_FACT_UNKNOWN"
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 1


def test_evidence_rows_do_not_outlive_their_fact(database):
    """La evidencia no sobrevive a su hecho: la cascada FK limpia las fuentes.

    Aunque `forget` borre las fuentes explícitamente, la clave foránea es la
    red de seguridad: si una fila de hecho desaparece, sus fuentes no pueden
    quedar huérfanas apuntando a nada.
    """
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0] == 1
    # Borrado directo del hecho, sin pasar por `forget`: solo la cascada acts.
    conn.execute(
        "DELETE FROM memory_facts WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
        (BOT, CONTACT, 1, FIRST_FACT),
    )
    conn.commit()
    assert conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0] == 0


def test_factory_reset_purges_context_memory_in_the_same_transaction(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    receipt = memory.reset_state("reset-1")
    assert receipt["cleared"] == {"messages": 0, "generations": 0}
    assert receipt["clearedContext"]["facts"] == 1
    assert receipt["clearedContext"]["sources"] == 1
    assert receipt["clearedContext"]["revisions"] == 1
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0] == 0
    replay = memory.reset_state("reset-1")
    assert replay["epoch"] == receipt["epoch"]
    assert replay["clearedContext"] == receipt["clearedContext"]


def test_search_filters_by_category_and_reports_truncation(database):
    memory.context_apply_maintenance(**_maintenance(
        messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, CITY_CONTENT)],
        fact_mutations=[
            _mutation("upsert", _fact(FIRST_FACT)),
            _mutation("upsert", _fact(
                SECOND_FACT, key="identity.city", value="madrid", source_id=OTHER_SOURCE_ID,
                content=CITY_CONTENT,
            )),
        ],
    ))
    scoped = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
        categories=["identity"],
    )
    assert [hit.key for hit in scoped.hits] == ["identity.city"]
    assert memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=1,
    ).truncated is True


def test_search_rejects_an_out_of_bounds_request(database):
    """La frontera valida la consulta antes de tocar la memoria derivada."""
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_SEARCH_REQUEST_INVALID"):
        memory.context_search_facts(
            bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=99,
        )
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_SEARCH_REQUEST_INVALID"):
        memory.context_search_facts(
            bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
            categories=["Identidad"],
        )


def test_search_after_clear_returns_nothing_for_the_old_epoch(database):
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    memory.context_bump_epoch(bot_id=BOT, contact_id=CONTACT)
    stale = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert stale.hits == []


def test_fts_bm25_ranks_repeated_term_above_fact_id_order(database):
    """F11.3: con igual coincidencia exacta, manda BM25/Frecuencia, no el fact_id."""
    memory.context_apply_maintenance(**_maintenance(
        messages=[_message(SOURCE_ID, "vivo en madrid"),
                  _message(OTHER_SOURCE_ID, "madrid madrid madrid madrid madrid")],
        fact_mutations=[
            _mutation("upsert", _fact(
                FIRST_FACT, key="identity.city", value="madrid",
                content="vivo en madrid",
            )),
            _mutation("upsert", _fact(
                SECOND_FACT, key="identity.city2", value="madrid",
                source_id=OTHER_SOURCE_ID,
                content="madrid madrid madrid madrid madrid",
            )),
        ],
    ))
    found = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="madrid", limit=5,
    )
    assert [hit.fact_id for hit in found.hits] == [SECOND_FACT, FIRST_FACT]


def test_fts_exact_key_match_wins_over_body_frequency(database):
    memory.context_apply_maintenance(**_maintenance(
        messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, "preference language preference language")],
        fact_mutations=[
            _mutation("upsert", _fact("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")),
            _mutation("upsert", _fact(
                SECOND_FACT, key="identity.note", value="preference",
                source_id=OTHER_SOURCE_ID,
                content="preference language preference language",
            )),
        ],
    ))
    found = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="preference.language", limit=5,
    )
    assert found.hits[0].key == "preference.language"


def _fact_with_two_sources():
    fact = _fact(FIRST_FACT)
    payload = fact.model_dump(by_alias=True)
    payload["sources"].append({
        "messageId": OTHER_SOURCE_ID,
        "conversationId": CONVERSATION,
        "occurredAt": "2026-12-07T10:00:00.000Z",
        "authorKind": "customer",
        "content": "también hablo español",
    })
    return MemoryFact.model_validate(payload)


def _apply_two_source_fact():
    memory.context_apply_maintenance(**_maintenance(
        messages=[_message(SOURCE_ID), _message(OTHER_SOURCE_ID, "también hablo español")],
        fact_mutations=[_mutation("upsert", _fact_with_two_sources())],
    ))


def test_expire_evidence_requires_all_sources_expired(database):
    _apply_two_source_fact()
    conn = memory._connect()
    with memory._lock:
        newly = context_memory.expire_fact_evidence(
            conn, bot_id=BOT, contact_id=CONTACT, memory_epoch=1,
            expired_source_message_ids=[SOURCE_ID],
        )
    assert newly == 0
    found = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert found.hits[0].evidence_status == "available"
    with memory._lock:
        newly = context_memory.expire_fact_evidence(
            conn, bot_id=BOT, contact_id=CONTACT, memory_epoch=1,
            expired_source_message_ids=[SOURCE_ID, OTHER_SOURCE_ID],
        )
    assert newly == 1
    found = memory.context_search_facts(
        bot_id=BOT, contact_id=CONTACT, memory_epoch=1, query="espanol", limit=5,
    )
    assert [hit.evidence_status for hit in found.hits] == ["expired"]
    with memory._lock:
        again = context_memory.expire_fact_evidence(
            conn, bot_id=BOT, contact_id=CONTACT, memory_epoch=1,
            expired_source_message_ids=[SOURCE_ID, OTHER_SOURCE_ID],
        )
    assert again == 0


def test_expire_evidence_with_stale_epoch_is_rejected(database):
    _apply_two_source_fact()
    conn = memory._connect()
    with memory._lock, pytest.raises(context_memory.ContextMemoryError, match="MEMORY_EPOCH_STALE"):
        context_memory.expire_fact_evidence(
            conn, bot_id=BOT, contact_id=CONTACT, memory_epoch=99,
            expired_source_message_ids=[SOURCE_ID, OTHER_SOURCE_ID],
        )


def test_contact_quota_boundary_rejects_without_partial_write(database, monkeypatch):
    monkeypatch.setattr(context_memory, "BRAIN_CONTEXT_MAX_FACTS_PER_CONTACT", 1)
    memory.context_apply_maintenance(**_maintenance(
        fact_mutations=[_mutation("upsert", _fact(FIRST_FACT))],
    ))
    with pytest.raises(context_memory.ContextMemoryError, match="MEMORY_FACT_QUOTA_EXCEEDED"):
        memory.context_apply_maintenance(**_maintenance(
            base_revision=1,
            messages=[_message(OTHER_SOURCE_ID, CITY_CONTENT)],
            through_message_id=OTHER_SOURCE_ID,
            fact_mutations=[_mutation("upsert", _fact(
                SECOND_FACT, key="identity.city", value="madrid",
                source_id=OTHER_SOURCE_ID, content=CITY_CONTENT,
            ))],
        ))
    conn = memory._connect()
    assert conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0] == 1
    assert memory.context_snapshot(BOT, CONTACT, 1).revision == 1
