"""Memoria contextual por contacto: capa 2 (resumen vivo) y capa 3 (wiki).

F11.1 — tablas derivadas, epoch y repositorios (ADR-010,
SPEC-MEMORIA-CONTEXTUAL-V1.md).

Esta memoria es DERIVADA y reconstruible: la autoridad sobre lo que se dijo,
quién lo dijo y qué se entregó sigue siendo el archivo SQLite del Gateway.
El Brain nunca lee ese archivo (ADR-002); recibe deltas canónicos explícitos.

Clave lógica: `(bot_id, contact_id, memory_epoch)`. Cada lectura, escritura,
búsqueda y borrado valida bot, contacto y epoch, de modo que un trabajo tardío
con epoch anterior no puede escribir ni leer memoria ajena.

El módulo no abre su propia conexión: opera sobre la conexión que `memory.py`
ya posee (`brain/memory.db`). Así el factory reset purga mensajes, generaciones
y memoria contextual en una sola transacción, con una sola prueba de epoch.

La recuperación de F11.1 era de claves estructuradas (categoría, clave y
tokens del valor), con orden determinista. F11.3 añade el índice FTS5/BM25
(`memory_facts_fts`, sincronizado por triggers sobre hechos y fuentes) con
el impulso de coincidencia exacta de clave por delante del ranking BM25; si
ningún término coincide en el índice, se conserva el scoring por tokens.
La expiración de evidencia la marca el Gateway (único que sabe qué mensajes
siguen resolubles): un hecho pasa a `expired` solo cuando todas sus fuentes
expiraron, y sigue siendo usable y buscable.
"""
import json
import re
import unicodedata

from pydantic import ValidationError

from config import (
    BRAIN_CONTEXT_LIVE_REVISIONS_KEPT,
    BRAIN_CONTEXT_MAX_FACTS_PER_CATEGORY,
    BRAIN_CONTEXT_MAX_FACTS_PER_CONTACT,
)
from models import (
    MemoryFact,
    MemoryFactMutation,
    MemoryForgetResult,
    MemoryLiveAnchor,
    MemoryLiveSummary,
    MemoryMaintenanceResult,
    MemoryScopeState,
    MemorySearchRequest,
    MemorySearchResult,
    MemorySnapshot,
    MemorySourceMessage,
    utc_timestamp,
)

CONTEXT_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS memory_epochs (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS memory_scopes (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        frontier_message_id TEXT,
        frontier_archive_seq TEXT NOT NULL DEFAULT '0',
        frontier_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id, memory_epoch)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS memory_live_revisions (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        through_message_id TEXT NOT NULL,
        through_archive_seq TEXT NOT NULL,
        summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id, memory_epoch, revision)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS memory_facts (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        fact_id TEXT NOT NULL,
        category TEXT NOT NULL,
        fact_key TEXT NOT NULL,
        value_json TEXT NOT NULL CHECK (json_valid(value_json)),
        status TEXT NOT NULL CHECK (status IN ('active', 'superseded', 'retracted')),
        valid_from TEXT,
        valid_until TEXT,
        confirmed_at TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('stated', 'derived')),
        conversation_id TEXT NOT NULL,
        evidence_status TEXT NOT NULL CHECK (evidence_status IN ('available', 'expired')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id, memory_epoch, fact_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS memory_fact_sources (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        fact_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        author_kind TEXT NOT NULL CHECK (author_kind IN ('customer', 'ai', 'operator')),
        content TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id, memory_epoch, fact_id, message_id),
        FOREIGN KEY (bot_id, contact_id, memory_epoch, fact_id)
            REFERENCES memory_facts(bot_id, contact_id, memory_epoch, fact_id) ON DELETE CASCADE
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS memory_maintenance_receipts (
        bot_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        memory_epoch INTEGER NOT NULL CHECK (memory_epoch >= 1),
        idempotency_key TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        result_json TEXT NOT NULL CHECK (json_valid(result_json)),
        created_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, contact_id, memory_epoch, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reset_context_receipts (
        reset_id TEXT PRIMARY KEY NOT NULL,
        facts INTEGER NOT NULL,
        sources INTEGER NOT NULL,
        revisions INTEGER NOT NULL,
        scopes INTEGER NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_memory_facts_scope ON memory_facts(bot_id, contact_id, memory_epoch, status)",
    "CREATE INDEX IF NOT EXISTS idx_memory_facts_key ON memory_facts(bot_id, contact_id, category, fact_key)",
    "CREATE INDEX IF NOT EXISTS idx_memory_fact_sources_fact ON memory_fact_sources(bot_id, contact_id, memory_epoch, fact_id)",
    "CREATE INDEX IF NOT EXISTS idx_memory_receipts_scope ON memory_maintenance_receipts(bot_id, contact_id, memory_epoch)",
    "CREATE INDEX IF NOT EXISTS idx_memory_live_rev_scope ON memory_live_revisions(bot_id, contact_id, memory_epoch, revision)",
    """
    CREATE TABLE IF NOT EXISTS memory_search_plans (
        generation_id TEXT PRIMARY KEY NOT NULL,
        fingerprint TEXT NOT NULL,
        query TEXT NOT NULL,
        limit_n INTEGER NOT NULL CHECK (limit_n BETWEEN 1 AND 5),
        categories_json TEXT NOT NULL CHECK (json_valid(categories_json)),
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_facts_fts USING fts5(
        bot_id UNINDEXED, contact_id UNINDEXED, memory_epoch UNINDEXED, fact_id UNINDEXED,
        category, fact_key, body,
        tokenize='unicode61 remove_diacritics 2'
    )
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_memory_facts_fts_insert AFTER INSERT ON memory_facts BEGIN
        INSERT INTO memory_facts_fts(bot_id,contact_id,memory_epoch,fact_id,category,fact_key,body)
        VALUES(NEW.bot_id,NEW.contact_id,NEW.memory_epoch,NEW.fact_id,NEW.category,NEW.fact_key,
               NEW.category || ' ' || NEW.fact_key || ' ' || NEW.value_json);
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_memory_facts_fts_update AFTER UPDATE ON memory_facts BEGIN
        DELETE FROM memory_facts_fts WHERE bot_id=OLD.bot_id AND contact_id=OLD.contact_id
            AND memory_epoch=OLD.memory_epoch AND fact_id=OLD.fact_id;
        INSERT INTO memory_facts_fts(bot_id,contact_id,memory_epoch,fact_id,category,fact_key,body)
        VALUES(NEW.bot_id,NEW.contact_id,NEW.memory_epoch,NEW.fact_id,NEW.category,NEW.fact_key,
               NEW.category || ' ' || NEW.fact_key || ' ' || NEW.value_json);
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_memory_facts_fts_delete AFTER DELETE ON memory_facts BEGIN
        DELETE FROM memory_facts_fts WHERE bot_id=OLD.bot_id AND contact_id=OLD.contact_id
            AND memory_epoch=OLD.memory_epoch AND fact_id=OLD.fact_id;
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_memory_sources_fts_insert AFTER INSERT ON memory_fact_sources BEGIN
        UPDATE memory_facts_fts SET body = body || ' ' || NEW.content
        WHERE bot_id=NEW.bot_id AND contact_id=NEW.contact_id AND memory_epoch=NEW.memory_epoch
            AND fact_id=NEW.fact_id;
    END
    """,
    """
    CREATE TRIGGER IF NOT EXISTS trg_memory_sources_fts_delete AFTER DELETE ON memory_fact_sources BEGIN
        UPDATE memory_facts_fts SET body = (
            SELECT f.category || ' ' || f.fact_key || ' ' || f.value_json || ' ' || COALESCE(
                (SELECT group_concat(content, ' ') FROM memory_fact_sources s
                 WHERE s.bot_id=OLD.bot_id AND s.contact_id=OLD.contact_id
                   AND s.memory_epoch=OLD.memory_epoch AND s.fact_id=OLD.fact_id), '')
            FROM memory_facts f
            WHERE f.bot_id=OLD.bot_id AND f.contact_id=OLD.contact_id
              AND f.memory_epoch=OLD.memory_epoch AND f.fact_id=OLD.fact_id)
        WHERE bot_id=OLD.bot_id AND contact_id=OLD.contact_id AND memory_epoch=OLD.memory_epoch
            AND fact_id=OLD.fact_id;
    END
    """,
    """
    INSERT INTO memory_facts_fts(bot_id,contact_id,memory_epoch,fact_id,category,fact_key,body)
    SELECT f.bot_id,f.contact_id,f.memory_epoch,f.fact_id,f.category,f.fact_key,
           f.category || ' ' || f.fact_key || ' ' || f.value_json || ' ' || COALESCE(
               (SELECT group_concat(content, ' ') FROM memory_fact_sources s
                WHERE s.bot_id=f.bot_id AND s.contact_id=f.contact_id
                  AND s.memory_epoch=f.memory_epoch AND s.fact_id=f.fact_id), '')
    FROM memory_facts f
    WHERE NOT EXISTS (
        SELECT 1 FROM memory_facts_fts x WHERE x.bot_id=f.bot_id AND x.contact_id=f.contact_id
            AND x.memory_epoch=f.memory_epoch AND x.fact_id=f.fact_id)
    """,
]

# El valor de un hecho puede traer términos; se normalizan para comparar.
_TOKEN_PATTERN = re.compile(r"[0-9a-zá-ÿ]+", re.IGNORECASE)


class ContextMemoryError(ValueError):
    """Fallo de validación de la memoria contextual; siempre fail-closed."""


class ContextScopeUnknown(ContextMemoryError):
    """La clave (bot, contacto, epoch) no existe todavía."""


def _scope_key(bot_id: str, contact_id: str, memory_epoch: int):
    return (bot_id, contact_id, int(memory_epoch))


def _now() -> str:
    return utc_timestamp()


def current_contact_epoch(conn, bot_id: str, contact_id: str) -> int:
    """Epoch vigente del contacto; 1 mientras no se limpie su memoria."""
    row = conn.execute(
        "SELECT memory_epoch FROM memory_epochs WHERE bot_id=? AND contact_id=?",
        (bot_id, contact_id),
    ).fetchone()
    if row is None:
        return 1
    return int(row["memory_epoch"])


def bump_contact_epoch(conn, bot_id: str, contact_id: str, *, now: str | None = None) -> int:
    """Limpieza explícita del contacto: invalida capas 2 y 3 y sube el epoch.

    Los datos derivados de ese contacto se borran: son memoria derivada, no
    autoridad, y la limpieza tiene que ser efectiva, no solo un cambio de
    etiqueta. El archivo operativo del Gateway no se toca aquí.
    """
    stamp = now or _now()
    epoch = current_contact_epoch(conn, bot_id, contact_id)
    conn.execute(
        "INSERT INTO memory_epochs(bot_id,contact_id,memory_epoch,updated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(bot_id,contact_id) DO UPDATE SET memory_epoch=excluded.memory_epoch, updated_at=excluded.updated_at",
        (bot_id, contact_id, epoch + 1, stamp),
    )
    _delete_contact_rows(conn, bot_id, contact_id)
    return epoch + 1


def _delete_contact_rows(conn, bot_id: str, contact_id: str) -> None:
    conn.execute(
        "DELETE FROM memory_fact_sources WHERE bot_id=? AND contact_id=?",
        (bot_id, contact_id),
    )
    conn.execute("DELETE FROM memory_facts WHERE bot_id=? AND contact_id=?", (bot_id, contact_id))
    conn.execute(
        "DELETE FROM memory_live_revisions WHERE bot_id=? AND contact_id=?", (bot_id, contact_id)
    )
    conn.execute(
        "DELETE FROM memory_maintenance_receipts WHERE bot_id=? AND contact_id=?",
        (bot_id, contact_id),
    )
    conn.execute("DELETE FROM memory_scopes WHERE bot_id=? AND contact_id=?", (bot_id, contact_id))


def _ensure_scope(conn, bot_id: str, contact_id: str, memory_epoch: int, *, now: str):
    conn.execute(
        "INSERT INTO memory_scopes(bot_id,contact_id,memory_epoch,frontier_message_id,frontier_archive_seq,frontier_at,updated_at) "
        "VALUES(?,?,?,NULL,'0',NULL,?) ON CONFLICT(bot_id,contact_id,memory_epoch) DO NOTHING",
        (bot_id, contact_id, int(memory_epoch), now),
    )
    return _require_scope(conn, bot_id, contact_id, memory_epoch)


def _require_scope(conn, bot_id: str, contact_id: str, memory_epoch: int):
    row = conn.execute(
        "SELECT * FROM memory_scopes WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
        _scope_key(bot_id, contact_id, memory_epoch),
    ).fetchone()
    if row is None:
        raise ContextScopeUnknown("MEMORY_SCOPE_UNKNOWN")
    return row


def _require_current_epoch(conn, bot_id: str, contact_id: str, memory_epoch: int) -> None:
    """Una escritura con epoch anterior no puede alterar la memoria vigente."""
    if int(memory_epoch) != current_contact_epoch(conn, bot_id, contact_id):
        raise ContextMemoryError("MEMORY_EPOCH_STALE")


def _value_text(value: dict) -> str:
    return " ".join(f"{key} {item}" for key, item in sorted(value.items()))


def _tokens(text: str) -> set[str]:
    """Tokens normalizados: minúsculas y sin tildes, para que "espanol" y
    "español" sean la misma consulta."""
    folded = unicodedata.normalize("NFKD", text.lower())
    stripped = "".join(char for char in folded if not unicodedata.combining(char))
    return set(_TOKEN_PATTERN.findall(stripped))


def _token_list(text: str) -> list[str]:
    """Tokens en orden de aparición, normalizados como en `_tokens`."""
    folded = unicodedata.normalize("NFKD", text.lower())
    stripped = "".join(char for char in folded if not unicodedata.combining(char))
    seen: list[str] = []
    for token in _TOKEN_PATTERN.findall(stripped):
        if token not in seen:
            seen.append(token)
    return seen


def _normalize_text(text: str) -> str:
    """Texto comparable: espacios colapsados y sin distinguir mayúsculas."""
    return " ".join(text.split()).casefold()


def _store_fact(conn, fact: MemoryFact, *, now: str, status: str) -> None:
    """Guarda el hecho con el estado que decide el Brain, no el del candidato."""
    conn.execute(
        "INSERT INTO memory_facts(bot_id,contact_id,memory_epoch,fact_id,category,fact_key,value_json,status,"
        "valid_from,valid_until,confirmed_at,origin,conversation_id,evidence_status,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT(bot_id,contact_id,memory_epoch,fact_id) DO UPDATE SET category=excluded.category, "
        "fact_key=excluded.fact_key, value_json=excluded.value_json, status=excluded.status, "
        "valid_from=excluded.valid_from, valid_until=excluded.valid_until, "
        "confirmed_at=excluded.confirmed_at, origin=excluded.origin, "
        "conversation_id=excluded.conversation_id, evidence_status=excluded.evidence_status, "
        "updated_at=excluded.updated_at",
        (
            fact.bot_id,
            fact.contact_id,
            fact.memory_epoch,
            fact.fact_id,
            fact.category,
            fact.key,
            json.dumps(fact.value, ensure_ascii=False, sort_keys=True),
            status,
            fact.valid_from,
            fact.valid_until,
            fact.confirmed_at,
            fact.origin,
            fact.conversation_id,
            fact.evidence_status,
            now,
            now,
        ),
    )
    conn.execute(
        "DELETE FROM memory_fact_sources WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
        (fact.bot_id, fact.contact_id, fact.memory_epoch, fact.fact_id),
    )
    conn.executemany(
        "INSERT INTO memory_fact_sources(bot_id,contact_id,memory_epoch,fact_id,message_id,conversation_id,"
        "occurred_at,author_kind,content) VALUES(?,?,?,?,?,?,?,?,?)",
        [
            (fact.bot_id, fact.contact_id, fact.memory_epoch, fact.fact_id,
             source.message_id, source.conversation_id, source.occurred_at,
             source.author_kind, source.content)
            for source in fact.sources
        ],
    )


def _load_fact_sources(
    conn, bot_id: str, contact_id: str, memory_epoch: int, fact_id: str
) -> list[MemorySourceMessage]:
    rows = conn.execute(
        "SELECT message_id,conversation_id,occurred_at,author_kind,content FROM memory_fact_sources "
        "WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=? ORDER BY occurred_at,message_id",
        (bot_id, contact_id, int(memory_epoch), fact_id),
    ).fetchall()
    return [
        MemorySourceMessage.model_validate({
            "messageId": row["message_id"],
            "conversationId": row["conversation_id"],
            "occurredAt": row["occurred_at"],
            "authorKind": row["author_kind"],
            "content": row["content"],
        })
        for row in rows
    ]


def _fact_from_row(row, sources: list[MemorySourceMessage]) -> MemoryFact:
    return MemoryFact.model_validate({
        "factId": row["fact_id"],
        "botId": row["bot_id"],
        "contactId": row["contact_id"],
        "memoryEpoch": row["memory_epoch"],
        "category": row["category"],
        "key": row["fact_key"],
        "value": json.loads(row["value_json"]),
        "status": row["status"],
        "validFrom": row["valid_from"],
        "validUntil": row["valid_until"],
        "confirmedAt": row["confirmed_at"],
        "origin": row["origin"],
        "conversationId": row["conversation_id"],
        "evidenceStatus": row["evidence_status"],
        "sources": [
            {
                "messageId": source.message_id,
                "conversationId": source.conversation_id,
                "occurredAt": source.occurred_at,
                "authorKind": source.author_kind,
                "content": source.content,
            }
            for source in sources
        ],
    })


def _validate_source_belongs(fact: MemoryFact, allowed_messages: dict[str, MemorySourceMessage]) -> None:
    """Una fuente inventada o ajena al delta se rechaza (escenario M-08).

    La pertenencia no basta: la copia de la fuente debe coincidir con la del
    delta en conversación, fecha y autoría. Si no, alguien podría colar un
    texto reescrito como si fuera el mensaje original.
    """
    for source in fact.sources:
        known = allowed_messages.get(source.message_id)
        if known is None:
            raise ContextMemoryError("MEMORY_SOURCE_NOT_IN_REQUEST")
        if known.conversation_id != source.conversation_id:
            raise ContextMemoryError("MEMORY_SOURCE_CONVERSATION_MISMATCH")
        if known.occurred_at != source.occurred_at:
            raise ContextMemoryError("MEMORY_SOURCE_TIMESTAMP_MISMATCH")
        if known.author_kind != source.author_kind:
            raise ContextMemoryError("MEMORY_SOURCE_AUTHOR_MISMATCH")
        if _normalize_text(known.content) != _normalize_text(source.content):
            raise ContextMemoryError("MEMORY_SOURCE_CONTENT_MISMATCH")


def _validate_mutation_scope(
    mutation: MemoryFactMutation, bot_id: str, contact_id: str, memory_epoch: int
) -> None:
    fact = mutation.fact
    if fact.bot_id != bot_id or fact.contact_id != contact_id:
        raise ContextMemoryError("MEMORY_FACT_SCOPE_MISMATCH")
    if fact.memory_epoch != int(memory_epoch):
        raise ContextMemoryError("MEMORY_FACT_EPOCH_MISMATCH")


def _policy_override(key: str, fallback: int) -> int:
    try:
        from persona import runtime_int

        override = runtime_int(key)
    except Exception:
        override = None
    return fallback if override is None else override


def _enforce_quotas(
    conn,
    bot_id: str,
    contact_id: str,
    memory_epoch: int,
    mutations: list[MemoryFactMutation],
    *,
    now: str | None = None,
) -> None:
    """Techo duro de hechos: sin crecimiento ilimitado (escenario M-15).

    Las supersesiones y retracciones no crean hechos nuevos, así que solo
    cuentan los `upsert`. Si la cuota se alcanza, la operación falla y el
    llamador puede consolidar antes de reintentar. Con la curación activada,
    el umbral de cuota dispara una poda determinista de históricos vencidos
    antes de aplicar el techo.
    """
    try:
        from persona_memory import prune_contact_history_for_threshold

        prune_contact_history_for_threshold(
            conn, bot_id=bot_id, contact_id=contact_id,
            memory_epoch=int(memory_epoch), now=now,
        )
    except Exception:
        pass
    total = conn.execute(
        "SELECT count(*) FROM memory_facts WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
        _scope_key(bot_id, contact_id, memory_epoch),
    ).fetchone()[0]
    incoming = [mutation for mutation in mutations if mutation.action in ("upsert", "supersede")]
    max_per_contact = _policy_override(
        "persona.memory.facts_per_contact", BRAIN_CONTEXT_MAX_FACTS_PER_CONTACT
    )
    max_per_category = _policy_override(
        "persona.memory.facts_per_category", BRAIN_CONTEXT_MAX_FACTS_PER_CATEGORY
    )
    if total + len(incoming) > max_per_contact:
        raise ContextMemoryError("MEMORY_FACT_QUOTA_EXCEEDED")
    per_category: dict[str, int] = {
        row["category"]: row["total"]
        for row in conn.execute(
            "SELECT category, count(*) AS total FROM memory_facts "
            "WHERE bot_id=? AND contact_id=? AND memory_epoch=? GROUP BY category",
            _scope_key(bot_id, contact_id, memory_epoch),
        ).fetchall()
    }
    for mutation in incoming:
        category = mutation.fact.category
        per_category[category] = per_category.get(category, 0) + 1
        if per_category[category] > max_per_category:
            raise ContextMemoryError("MEMORY_CATEGORY_QUOTA_EXCEEDED")


def _prune_live_revisions(conn, bot_id: str, contact_id: str, memory_epoch: int) -> None:
    """Solo se conserva la revisión vigente y las fijadas por generaciones."""
    keep = _policy_override(
        "persona.memory.revisions_kept", BRAIN_CONTEXT_LIVE_REVISIONS_KEPT
    )
    revisions = [
        row["revision"]
        for row in conn.execute(
            "SELECT revision FROM memory_live_revisions WHERE bot_id=? AND contact_id=? AND memory_epoch=? "
            "ORDER BY revision DESC",
            _scope_key(bot_id, contact_id, memory_epoch),
        ).fetchall()
    ]
    for revision in revisions[keep:]:
        conn.execute(
            "DELETE FROM memory_live_revisions WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND revision=?",
            (bot_id, contact_id, int(memory_epoch), revision),
        )


def apply_maintenance(
    conn,
    *,
    bot_id: str,
    contact_id: str,
    memory_epoch: int,
    base_revision: int,
    idempotency_key: str,
    messages: list[MemorySourceMessage],
    through_message_id: str,
    through_archive_seq: str,
    summary: MemoryLiveSummary,
    fact_mutations: list[MemoryFactMutation],
    now: str | None = None,
) -> MemoryMaintenanceResult:
    """Aplica resumen y hechos en una sola transacción (idempotente).

    La idempotencia la fija `idempotency_key`: repetir el mismo delta devuelve
    el mismo resultado sin duplicar resumen ni hechos (escenario M-18).
    """
    stamp = now or _now()
    allowed = {message.message_id: message for message in messages}
    receipt = conn.execute(
        "SELECT result_json FROM memory_maintenance_receipts "
        "WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND idempotency_key=?",
        (bot_id, contact_id, int(memory_epoch), idempotency_key),
    ).fetchone()
    if receipt is not None:
        previous = MemoryMaintenanceResult.model_validate(json.loads(receipt["result_json"]))
        return previous.model_copy(update={"applied": False, "idempotent": True})

    _require_current_epoch(conn, bot_id, contact_id, memory_epoch)
    _ensure_scope(conn, bot_id, contact_id, memory_epoch, now=stamp)
    current_revision = conn.execute(
        "SELECT max(revision) AS revision FROM memory_live_revisions "
        "WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
        _scope_key(bot_id, contact_id, memory_epoch),
    ).fetchone()["revision"] or 0
    if int(base_revision) != int(current_revision):
        raise ContextMemoryError("MEMORY_BASE_REVISION_STALE")

    revision = int(current_revision) + 1
    conn.execute(
        "INSERT INTO memory_live_revisions(bot_id,contact_id,memory_epoch,revision,through_message_id,"
        "through_archive_seq,summary_json,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        (
            bot_id,
            contact_id,
            int(memory_epoch),
            revision,
            through_message_id,
            through_archive_seq,
            summary.model_dump_json(by_alias=True),
            stamp,
        ),
    )

    _enforce_quotas(conn, bot_id, contact_id, memory_epoch, fact_mutations, now=stamp)

    for mutation in fact_mutations:
        _validate_mutation_scope(mutation, bot_id, contact_id, memory_epoch)
        _validate_source_belongs(mutation.fact, allowed)
        if mutation.action == "upsert":
            # Un upsert solo crea. Si el hecho ya existe, la corrección debe
            # pasar por `supersede`: sobrescribir el valor en silencio perdería
            # el anterior y su evidencia (spec §6.2).
            existing = conn.execute(
                "SELECT status FROM memory_facts WHERE fact_id=? AND bot_id=? AND contact_id=? AND memory_epoch=?",
                (mutation.fact.fact_id, bot_id, contact_id, int(memory_epoch)),
            ).fetchone()
            if existing is not None:
                raise ContextMemoryError("MEMORY_FACT_ALREADY_EXISTS")
            _store_fact(conn, mutation.fact, now=stamp, status="active")
            continue
        target = conn.execute(
            "SELECT fact_id,status FROM memory_facts WHERE fact_id=? AND bot_id=? AND contact_id=? AND memory_epoch=?",
            (mutation.target_fact_id, bot_id, contact_id, int(memory_epoch)),
        ).fetchone()
        if target is None:
            raise ContextMemoryError("MEMORY_TARGET_FACT_UNKNOWN")
        if target["status"] != "active":
            raise ContextMemoryError("MEMORY_TARGET_FACT_NOT_ACTIVE")
        if mutation.action == "supersede":
            if mutation.fact.fact_id == mutation.target_fact_id:
                raise ContextMemoryError("MEMORY_TARGET_FACT_MISMATCH")
            # El hecho anterior no se borra: queda superseded con su valor.
            conn.execute(
                "UPDATE memory_facts SET status='superseded', updated_at=? "
                "WHERE fact_id=? AND bot_id=? AND contact_id=? AND memory_epoch=?",
                (stamp, mutation.target_fact_id, bot_id, contact_id, int(memory_epoch)),
            )
            _store_fact(conn, mutation.fact, now=stamp, status="active")
        else:
            # Retractar no reescribe el registro: conserva valor y evidencia
            # para que la trazabilidad sobreviva al desmentido.
            if mutation.fact.fact_id != mutation.target_fact_id:
                raise ContextMemoryError("MEMORY_TARGET_FACT_MISMATCH")
            conn.execute(
                "UPDATE memory_facts SET status='retracted', updated_at=? "
                "WHERE fact_id=? AND bot_id=? AND contact_id=? AND memory_epoch=?",
                (stamp, mutation.target_fact_id, bot_id, contact_id, int(memory_epoch)),
            )

    _prune_live_revisions(conn, bot_id, contact_id, memory_epoch)

    conn.execute(
        "UPDATE memory_scopes SET frontier_message_id=?, frontier_archive_seq=?, frontier_at=?, updated_at=? "
        "WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
        (through_message_id, through_archive_seq, stamp, stamp, *_scope_key(bot_id, contact_id, memory_epoch)),
    )

    snapshot = MemorySnapshot(
        botId=bot_id,
        contactId=contact_id,
        memoryEpoch=int(memory_epoch),
        revision=revision,
        anchor=MemoryLiveAnchor(
            throughMessageId=through_message_id,
            throughArchiveSeq=through_archive_seq,
            revision=revision,
        ),
        summary=summary,
        updatedAt=stamp,
    )
    result = MemoryMaintenanceResult(
        botId=bot_id,
        contactId=contact_id,
        memoryEpoch=int(memory_epoch),
        revision=revision,
        summary=summary,
        snapshot=snapshot,
        factMutations=fact_mutations,
        applied=True,
        idempotent=False,
    )
    conn.execute(
        "INSERT INTO memory_maintenance_receipts(bot_id,contact_id,memory_epoch,idempotency_key,revision,result_json,created_at) "
        "VALUES(?,?,?,?,?,?,?)",
        (
            bot_id,
            contact_id,
            int(memory_epoch),
            idempotency_key,
            revision,
            result.model_dump_json(by_alias=True),
            stamp,
        ),
    )
    return result


def get_snapshot(
    conn, bot_id: str, contact_id: str, memory_epoch: int, revision: int | None = None
) -> MemorySnapshot | None:
    """Capa 2 vigente (o la revisión fijada) del contacto.

    Una generación en curso conserva su revisión: si el mantenimiento escribe
    mientras corre, la generación no mezcla estados (escenario M-10).
    """
    if revision is None:
        row = conn.execute(
            "SELECT * FROM memory_live_revisions WHERE bot_id=? AND contact_id=? AND memory_epoch=? "
            "ORDER BY revision DESC LIMIT 1",
            _scope_key(bot_id, contact_id, memory_epoch),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT * FROM memory_live_revisions WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND revision=?",
            (*_scope_key(bot_id, contact_id, memory_epoch), int(revision)),
        ).fetchone()
    if row is None:
        return None
    return MemorySnapshot(
        botId=row["bot_id"],
        contactId=row["contact_id"],
        memoryEpoch=row["memory_epoch"],
        revision=row["revision"],
        anchor=MemoryLiveAnchor(
            throughMessageId=row["through_message_id"],
            throughArchiveSeq=row["through_archive_seq"],
            revision=row["revision"],
        ),
        summary=MemoryLiveSummary.model_validate(json.loads(row["summary_json"])),
        updatedAt=row["updated_at"],
    )


def get_scope_state(conn, bot_id: str, contact_id: str, memory_epoch: int) -> MemoryScopeState | None:
    """Frontera del contacto: impide reimportar el pasado ya limpiado."""
    row = conn.execute(
        "SELECT * FROM memory_scopes WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
        _scope_key(bot_id, contact_id, memory_epoch),
    ).fetchone()
    if row is None:
        return None
    return MemoryScopeState(
        botId=row["bot_id"],
        contactId=row["contact_id"],
        memoryEpoch=row["memory_epoch"],
        frontierMessageId=row["frontier_message_id"],
        frontierArchiveSeq=row["frontier_archive_seq"],
        frontierAt=row["frontier_at"],
        updatedAt=row["updated_at"],
    )


def search_facts(
    conn,
    *,
    bot_id: str,
    contact_id: str,
    memory_epoch: int,
    query: str,
    limit: int,
    categories: list[str] | None = None,
) -> MemorySearchResult:
    """Recuperación bajo demanda sobre la memoria derivada del Brain.

    Recuperación por claves estructuradas: categoría, clave, valor y el texto
    de la evidencia. Los términos se tratan como literales y un hecho entra si
    comparte al menos un término con la consulta. El modelo nunca genera SQL
    ni elige rutas, contactos o conexiones (Frontera ADR-010 §8.2): el Brain
    valida la consulta y la ejecuta aquí.

    Solo se devuelven hechos `active`: lo retractado o superado no aparece en
    la respuesta (escenarios M-04 y M-05).
    """
    try:
        request = MemorySearchRequest(
            query=query, limit=limit, categories=list(categories or [])
        )
    except ValidationError as error:
        raise ContextMemoryError("MEMORY_SEARCH_REQUEST_INVALID") from error
    limit = request.limit
    query = request.query
    categories = list(request.categories)
    if int(memory_epoch) != current_contact_epoch(conn, bot_id, contact_id):
        return MemorySearchResult(hits=[], truncated=False)
    wanted = list(categories or [])
    needle = _tokens(query)
    terms = _token_list(query)
    scope_where = "f.bot_id=? AND f.contact_id=? AND f.memory_epoch=? AND f.status='active'"
    scope_params: list = [bot_id, contact_id, int(memory_epoch)]
    if wanted:
        placeholders = ",".join("?" for _ in wanted)
        scope_where += f" AND f.category IN ({placeholders})"
        scope_params.extend(wanted)

    def _score(row, sources):
        haystack = _tokens(
            f"{row['category']} {row['fact_key']} {_value_text(json.loads(row['value_json']))} "
            f"{' '.join(source.content for source in sources)}"
        )
        matched = len(needle & haystack)
        exact = 1 if _normalize_text(row["fact_key"]) in _normalize_text(query) else 0
        return exact, matched, _fact_from_row(row, sources)

    scored: dict[str, tuple] = {}
    if terms:
        match_expr = " OR ".join(f'"{term}"' for term in terms)
        try:
            fts_rows = conn.execute(
                f"SELECT f.*, bm25(memory_facts_fts) AS rank FROM memory_facts f"
                f" JOIN memory_facts_fts x ON x.bot_id=f.bot_id AND x.contact_id=f.contact_id"
                f" AND x.memory_epoch=f.memory_epoch AND x.fact_id=f.fact_id"
                f" WHERE {scope_where} AND memory_facts_fts MATCH ?",
                [*scope_params, match_expr],
            ).fetchall()
        except Exception:  # índice ausente/legacy: manda el scoring de tokens
            fts_rows = []
        for row in fts_rows:
            sources = _load_fact_sources(conn, bot_id, contact_id, memory_epoch, row["fact_id"])
            exact, matched, fact = _score(row, sources)
            if matched == 0:
                continue
            scored[row["fact_id"]] = (exact, float(row["rank"]), matched, row["fact_id"], fact)
    if not scored:
        rows = conn.execute(
            f"SELECT * FROM memory_facts f WHERE {scope_where} ORDER BY f.confirmed_at DESC, f.fact_id ASC",
            scope_params,
        ).fetchall()
        for row in rows:
            sources = _load_fact_sources(conn, bot_id, contact_id, memory_epoch, row["fact_id"])
            exact, matched, fact = _score(row, sources)
            if needle and matched == 0:
                continue
            scored[row["fact_id"]] = (exact, 0.0, matched, row["fact_id"], fact)
    ordered = sorted(scored.values(), key=lambda item: (-item[0], item[1], -item[2], item[3]))
    hits = [item[4] for item in ordered]
    truncated = len(hits) > int(limit)
    return MemorySearchResult(hits=hits[: int(limit)], truncated=truncated)


def expire_fact_evidence(
    conn,
    *,
    bot_id: str,
    contact_id: str,
    memory_epoch: int,
    expired_source_message_ids,
) -> int:
    """Marca `evidence_status='expired'` cuando ninguna fuente sigue resoluble.

    El Gateway es la única autoridad que sabe qué mensajes ya no se pueden
    resolver en el archivo (retención/purga); el Brain no lee ese archivo.
    Un hecho con al menos una fuente fuera del conjunto expirado conserva
    `available`. El hecho no se borra ni deja de buscarse: sigue usable con
    su evidencia marcada (sección 6.3, escenario M-12). Devuelve cuántos
    hechos pasaron a `expired` en esta llamada.
    """
    _require_current_epoch(conn, bot_id, contact_id, memory_epoch)
    expired = {str(item) for item in expired_source_message_ids}
    if not expired:
        return 0
    rows = conn.execute(
        "SELECT fact_id FROM memory_facts WHERE bot_id=? AND contact_id=? AND memory_epoch=? "
        "AND evidence_status='available'",
        _scope_key(bot_id, contact_id, memory_epoch),
    ).fetchall()
    newly = 0
    stamp = _now()
    for row in rows:
        sources = conn.execute(
            "SELECT message_id FROM memory_fact_sources WHERE bot_id=? AND contact_id=? "
            "AND memory_epoch=? AND fact_id=?",
            (bot_id, contact_id, int(memory_epoch), row["fact_id"]),
        ).fetchall()
        if sources and all(source["message_id"] in expired for source in sources):
            conn.execute(
                "UPDATE memory_facts SET evidence_status='expired', updated_at=? "
                "WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
                (stamp, bot_id, contact_id, int(memory_epoch), row["fact_id"]),
            )
            newly += 1
    return newly


def forget(
    conn,
    *,
    bot_id: str,
    contact_id: str,
    memory_epoch: int | None = None,
    fact_id: str | None = None,
) -> MemoryForgetResult:
    """Olvido explícito: contacto completo o hecho individual (auditable).

    Olvidar el contacto completo borra toda su memoria derivada **y sube su
    epoch**: un trabajo tardío con el epoch anterior ya no puede resucitar lo
    olvidado. Olvidar un hecho suelto no cambia el epoch, porque el resto de
    la memoria del contacto sigue vigente.

    Con `memory_epoch` nulo se olvida el contacto en su epoch vigente, tal como
    admite `MemoryForgetRequest` con `scope = contact`.
    """
    if fact_id is None:
        epoch = int(memory_epoch) if memory_epoch is not None else current_contact_epoch(
            conn, bot_id, contact_id
        )
        facts = conn.execute(
            "SELECT fact_id FROM memory_facts WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
            _scope_key(bot_id, contact_id, epoch),
        ).fetchall()
        cleared_facts = len(facts)
        cleared_sources = conn.execute(
            "SELECT count(*) FROM memory_fact_sources WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
            _scope_key(bot_id, contact_id, epoch),
        ).fetchone()[0]
        cleared_revisions = conn.execute(
            "SELECT count(*) FROM memory_live_revisions WHERE bot_id=? AND contact_id=? AND memory_epoch=?",
            _scope_key(bot_id, contact_id, epoch),
        ).fetchone()[0]
        bump_contact_epoch(conn, bot_id, contact_id)
        return MemoryForgetResult(
            botId=bot_id,
            contactId=contact_id,
            memoryEpoch=epoch,
            clearedFacts=cleared_facts,
            clearedRevisions=cleared_revisions,
            clearedSources=cleared_sources,
        )

    if memory_epoch is None:
        raise ContextMemoryError("MEMORY_EPOCH_REQUIRED")
    row = conn.execute(
        "SELECT fact_id FROM memory_facts WHERE fact_id=? AND bot_id=? AND contact_id=? AND memory_epoch=?",
        (fact_id, bot_id, contact_id, int(memory_epoch)),
    ).fetchone()
    if row is None:
        raise ContextMemoryError("MEMORY_FACT_UNKNOWN")
    cleared_sources = conn.execute(
        "SELECT count(*) FROM memory_fact_sources WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
        (bot_id, contact_id, int(memory_epoch), fact_id),
    ).fetchone()[0]
    conn.execute(
        "DELETE FROM memory_fact_sources WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
        (bot_id, contact_id, int(memory_epoch), fact_id),
    )
    conn.execute(
        "DELETE FROM memory_facts WHERE bot_id=? AND contact_id=? AND memory_epoch=? AND fact_id=?",
        (bot_id, contact_id, int(memory_epoch), fact_id),
    )
    return MemoryForgetResult(
        botId=bot_id,
        contactId=contact_id,
        memoryEpoch=int(memory_epoch),
        clearedFacts=1,
        clearedRevisions=0,
        clearedSources=cleared_sources,
    )


def purge_context_memory(conn) -> dict:
    """Purga total de la memoria contextual (parte del factory reset)."""
    counts = {
        "facts": conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0],
        "sources": conn.execute("SELECT count(*) FROM memory_fact_sources").fetchone()[0],
        "revisions": conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0],
        "scopes": conn.execute("SELECT count(*) FROM memory_scopes").fetchone()[0],
    }
    conn.execute("DELETE FROM memory_fact_sources")
    conn.execute("DELETE FROM memory_facts")
    conn.execute("DELETE FROM memory_live_revisions")
    conn.execute("DELETE FROM memory_maintenance_receipts")
    conn.execute("DELETE FROM memory_search_plans")
    conn.execute("DELETE FROM memory_scopes")
    conn.execute("DELETE FROM memory_epochs")
    return counts


def context_stats(conn) -> dict:
    """Métricas mínimas de la memoria contextual para inspección."""
    return {
        "scopes": conn.execute("SELECT count(*) FROM memory_scopes").fetchone()[0],
        "facts": conn.execute("SELECT count(*) FROM memory_facts").fetchone()[0],
        "activeFacts": conn.execute(
            "SELECT count(*) FROM memory_facts WHERE status='active'"
        ).fetchone()[0],
        "revisions": conn.execute("SELECT count(*) FROM memory_live_revisions").fetchone()[0],
        "expiredFacts": conn.execute(
            "SELECT count(*) FROM memory_facts WHERE evidence_status='expired'"
        ).fetchone()[0],
    }


def save_search_plan(conn, *, generation_id: str, fingerprint: str, query: str, limit: int, categories) -> None:
    """Persiste el plan de `memory.search` de una generación (F11.4, M-11).

    Si el proceso muere entre el plan y la llamada final, el reintento con el
    mismo generationId+fingerprint reanuda desde la búsqueda local sin
    repetir la llamada al proveedor de la etapa plan.
    """
    conn.execute(
        "INSERT INTO memory_search_plans(generation_id,fingerprint,query,limit_n,categories_json,created_at) "
        "VALUES(?,?,?,?,?,?) ON CONFLICT(generation_id) DO NOTHING",
        (generation_id, fingerprint, query, int(limit), json.dumps(list(categories or [])), _now()),
    )


def get_search_plan(conn, generation_id: str, fingerprint: str):
    row = conn.execute(
        "SELECT query,limit_n,categories_json FROM memory_search_plans "
        "WHERE generation_id=? AND fingerprint=?",
        (generation_id, fingerprint),
    ).fetchone()
    if row is None:
        return None
    return {
        "query": row["query"],
        "limit": int(row["limit_n"]),
        "categories": json.loads(row["categories_json"]),
    }
