# Memoria de conversación PERSISTENTE en SQLite (F4-P1/P2).
# Antes era RAM (dict) y se perdía al reiniciar el brain. Ahora:
#   - Persistencia en disco (brain/memory.db, gitignored).
#   - Aislamiento multi-bot desde el diseño: cada mensaje lleva bot_id + user_id
#     (P2). Hoy el gateway envía bot_id = su propio número; con multitenant
#     (F4-P6) cada bot usará el suyo sin migrar nada.
#   - Ventana temporal de 24h: lo más viejo se barre solo.
#   - Truncado por tokens aproximados (chars/4) al armar el contexto.
import base64
import json
import math
import os
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime

from config import (
    BRAIN_GENERATION_MAX_RESPONSE_BYTES,
    BRAIN_GENERATION_MAX_RESPONSES,
    BRAIN_GENERATION_RESPONSE_TTL_SECONDS,
    BRAIN_GENERATION_RETENTION_SWEEP_SECONDS,
    BRAIN_GENERATION_TOMBSTONE_TTL_SECONDS,
    BRAIN_MEMORY_GLOBAL_SWEEP_EVERY,
    BRAIN_MEMORY_MAX_MESSAGES,
    BRAIN_MEMORY_MAX_TOKENS,
    BRAIN_MEMORY_WINDOW_SECONDS,
)
from runtime_paths import BRAIN_STATE_DIR

DB_PATH = os.environ.get("BRAIN_MEMORY_DB") or os.path.join(
    str(BRAIN_STATE_DIR), "memory.db"
)

GUARD_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS persona_guard_events (
        id TEXT PRIMARY KEY NOT NULL,
        generation_id TEXT,
        profile_key TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('assistant', 'persona', 'double', 'hybrid')),
        guard_mode TEXT NOT NULL CHECK (guard_mode IN ('shadow', 'enforce')),
        verdict TEXT NOT NULL CHECK (verdict IN ('allow', 'rewritten', 'regenerated', 'fallback', 'handoff', 'blocked')),
        categories TEXT NOT NULL,
        rule_ids TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        classifier TEXT NOT NULL CHECK (classifier IN ('off', 'deterministic', 'model')),
        classifier_failed INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL,
        text_sha256 TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        enforced INTEGER NOT NULL DEFAULT 0,
        false_positive INTEGER NOT NULL DEFAULT 0,
        created_at REAL NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_persona_guard_events_created_at "
    "ON persona_guard_events(created_at DESC, id DESC)",
    """
    CREATE TABLE IF NOT EXISTS reset_guard_receipts (
        reset_id TEXT PRIMARY KEY NOT NULL,
        events INTEGER NOT NULL
    )
    """,
]
GUARD_VERDICTS = ("allow", "rewritten", "regenerated", "fallback", "handoff", "blocked")
GUARD_MODES = ("shadow", "enforce")
GUARD_PERSONA_MODES = ("assistant", "persona", "double", "hybrid")
GUARD_CLASSIFIERS = ("off", "deterministic", "model")

# Constantes de memoria ahora TUNEABLES vía .env.tuning (ver apps/brain/config.py).
# Valores activos por defecto: ventana 24h, 15 mensajes, 2000 tokens, sweep 50.
MAX_HISTORY_MESSAGES = BRAIN_MEMORY_MAX_MESSAGES
MAX_HISTORY_TOKENS = BRAIN_MEMORY_MAX_TOKENS
CHARS_PER_TOKEN = 4             # aproximación chars -> tokens
WINDOW_SECONDS = BRAIN_MEMORY_WINDOW_SECONDS
_GLOBAL_SWEEP_EVERY = BRAIN_MEMORY_GLOBAL_SWEEP_EVERY

_conn = None
_lock = threading.Lock()
_writes_since_global_sweep = 0
_last_generation_compaction_at = 0.0
_generation_checkpoint_pending = False


def effective_history_limits():
    """Límites efectivos de capa 1: override runtime de persona o legacy."""
    from persona import runtime_int

    max_messages = runtime_int("persona.context.max_messages")
    max_tokens = runtime_int("persona.context.max_tokens")
    window_hours = runtime_int("persona.context.window_hours")
    return (
        MAX_HISTORY_MESSAGES if max_messages is None else max_messages,
        MAX_HISTORY_TOKENS if max_tokens is None else max_tokens,
        WINDOW_SECONDS if window_hours is None else window_hours * 3600,
    )

GENERATION_RESPONSE_TTL_SECONDS = BRAIN_GENERATION_RESPONSE_TTL_SECONDS
GENERATION_TOMBSTONE_TTL_SECONDS = BRAIN_GENERATION_TOMBSTONE_TTL_SECONDS
GENERATION_MAX_RESPONSE_BYTES = BRAIN_GENERATION_MAX_RESPONSE_BYTES
GENERATION_MAX_RESPONSES = BRAIN_GENERATION_MAX_RESPONSES
GENERATION_RETENTION_SWEEP_SECONDS = BRAIN_GENERATION_RETENTION_SWEEP_SECONDS


class ResetEpochChanged(ValueError):
    def __init__(self):
        super().__init__("RESET_EPOCH_CHANGED")


def _connect():
    global _conn
    with _lock:
        if _conn is None:
            conn = sqlite3.connect(DB_PATH, check_same_thread=False)
            try:
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA journal_mode = WAL")
                conn.execute("PRAGMA synchronous = NORMAL")
                conn.execute("PRAGMA secure_delete = ON")
                # Las claves foráneas de la memoria contextual dependen de esta
                # pragma; sin ella SQLite ignora los ON DELETE CASCADE.
                conn.execute("PRAGMA foreign_keys = ON")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS messages (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        bot_id TEXT NOT NULL,
                        user_id TEXT NOT NULL,
                        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                        content TEXT NOT NULL,
                        created_at REAL NOT NULL
                    )
                    """
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_bot_user_time ON messages(bot_id, user_id, created_at)"
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS generations (
                        generation_id TEXT PRIMARY KEY,
                        fingerprint TEXT NOT NULL,
                        context_version TEXT NOT NULL,
                        status TEXT NOT NULL CHECK (status IN ('generated', 'invalidated')),
                        response TEXT,
                        provider TEXT,
                        block_detail TEXT,
                        created_at REAL NOT NULL
                    )
                    """
                )
                generation_columns = {
                    row[1] for row in conn.execute("PRAGMA table_info(generations)").fetchall()
                }
                if "block_detail" not in generation_columns:
                    conn.execute("ALTER TABLE generations ADD COLUMN block_detail TEXT")
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_generations_status_created_at "
                    "ON generations(status, created_at)"
                )
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS reset_epoch "
                    "(id INTEGER PRIMARY KEY CHECK (id = 1), epoch INTEGER NOT NULL)"
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS reset_receipts (
                        reset_id TEXT PRIMARY KEY NOT NULL,
                        epoch INTEGER NOT NULL,
                        messages INTEGER NOT NULL,
                        generations INTEGER NOT NULL
                    )
                    """
                )
                conn.execute("INSERT OR IGNORE INTO reset_epoch VALUES (1, 0)")
                # La memoria contextual derivada comparte esta conexión y este
                # archivo: el reset de fábrica la purga en la misma transacción
                # y la misma prueba de checkpoint. Import local para no crear
                # un ciclo con el módulo que la consume.
                from context_memory import CONTEXT_SCHEMA_STATEMENTS
                from persona_memory import PERSONA_MEMORY_SCHEMA_STATEMENTS

                for statement in CONTEXT_SCHEMA_STATEMENTS:
                    conn.execute(statement)
                for statement in PERSONA_MEMORY_SCHEMA_STATEMENTS:
                    conn.execute(statement)
                for statement in GUARD_SCHEMA_STATEMENTS:
                    conn.execute(statement)
                conn.commit()
            except BaseException:
                conn.close()
                raise
            _conn = conn
        return _conn


def _checkpoint_wal(conn):
    global _generation_checkpoint_pending
    busy, frames, checkpointed = conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
    _generation_checkpoint_pending = bool(busy)
    return {"mode": "TRUNCATE", "busy": bool(busy), "walFrames": frames, "checkpointedFrames": checkpointed}


def _checkpoint_generation_store(conn):
    _checkpoint_wal(conn)
    return not _generation_checkpoint_pending


def _compact_generation_store(conn, now):
    """Reclaim pages periodically after expired response bodies were cleared."""
    global _last_generation_compaction_at
    if now - _last_generation_compaction_at < GENERATION_RETENTION_SWEEP_SECONDS:
        return
    free_pages = conn.execute("PRAGMA freelist_count").fetchone()[0]
    if not free_pages:
        _last_generation_compaction_at = now
        return
    if not _checkpoint_generation_store(conn):
        return
    conn.execute("VACUUM")
    _checkpoint_generation_store(conn)
    _last_generation_compaction_at = now


def _sweep_generations(conn, now=None, *, epoch=None):
    """Expire response bodies, retain tombstones, then compact SQLite as needed.

    Caller holds _lock. A response expiry becomes a fresh tombstone so a stale
    replay cannot trigger a second provider call during the tombstone window.
    """
    current = time.time() if now is None else now
    response_cutoff = current - GENERATION_RESPONSE_TTL_SECONDS
    tombstone_cutoff = current - GENERATION_TOMBSTONE_TTL_SECONDS
    with _memory_transaction(conn, epoch):
        expired = conn.execute(
            "UPDATE generations SET status='invalidated', response=NULL, provider=NULL, created_at=? "
            "WHERE status='generated' AND created_at < ?",
            (current, response_cutoff),
        ).rowcount
        purged = conn.execute(
            "DELETE FROM generations WHERE status='invalidated' AND created_at < ?",
            (tombstone_cutoff,),
        ).rowcount
    if expired or purged:
        _checkpoint_generation_store(conn)
    elif _generation_checkpoint_pending:
        _checkpoint_generation_store(conn)
    _compact_generation_store(conn, current)
    return {"expired": expired, "purged": purged}


def sweep_generation_retention(now=None):
    """Run the durable generation ledger retention sweep."""
    conn = _connect()
    with _lock:
        return _sweep_generations(conn, now)


def _sweep_chat(conn, bot_id, user_id):
    # Limpiar mensajes de este chat fuera de la ventana temporal
    _max_messages, _max_tokens, window_seconds = effective_history_limits()
    cutoff = time.time() - window_seconds
    conn.execute(
        "DELETE FROM messages WHERE bot_id = ? AND user_id = ? AND created_at < ?",
        (bot_id, user_id, cutoff),
    )


def _sweep_global(conn):
    # Barrido global (todos los bots/usuarios): evita que la DB crezca sin límite
    # con chats abandonados. Va throttled por contador de escrituras.
    _max_messages, _max_tokens, window_seconds = effective_history_limits()
    cutoff = time.time() - window_seconds
    conn.execute("DELETE FROM messages WHERE created_at < ?", (cutoff,))


def _epoch(conn):
    return conn.execute("SELECT epoch FROM reset_epoch WHERE id = 1").fetchone()[0]


def current_reset_epoch():
    conn = _connect()
    with _lock:
        return _epoch(conn)


@contextmanager
def _memory_transaction(conn, epoch=None, *, read_only=False):
    conn.execute("BEGIN" if read_only else "BEGIN IMMEDIATE")
    with conn:
        if epoch is not None and _epoch(conn) != epoch:
            raise ResetEpochChanged()
        yield


def reset_state(reset_id: str):
    """Commit the epoch fence, purge and idempotency receipt together."""
    conn = _connect()
    with _lock:
        # FULL synchronizes the reset's WAL commit before reporting success.
        conn.execute("PRAGMA synchronous = FULL")
        try:
            with _memory_transaction(conn):
                receipt = conn.execute(
                    "SELECT epoch, messages, generations FROM reset_receipts WHERE reset_id = ?", (reset_id,)
                ).fetchone()
                if receipt is None:
                    conn.execute("UPDATE reset_epoch SET epoch = epoch + 1 WHERE id = 1")
                    epoch = _epoch(conn)
                    messages = conn.execute("DELETE FROM messages").rowcount
                    generations = conn.execute("DELETE FROM generations").rowcount
                    # La memoria contextual derivada se purga en la MISMA
                    # transacción: si el reset fallara a medias, la memoria
                    # derivada tampoco puede quedar a medias.
                    from context_memory import purge_context_memory

                    context = purge_context_memory(conn)
                    guard_events = conn.execute("DELETE FROM persona_guard_events").rowcount
                    conn.execute(
                        "INSERT INTO reset_receipts (reset_id, epoch, messages, generations) VALUES (?, ?, ?, ?)",
                        (reset_id, epoch, messages, generations),
                    )
                    conn.execute(
                        "INSERT INTO reset_context_receipts (reset_id, facts, sources, revisions, scopes) "
                        "VALUES (?, ?, ?, ?, ?)",
                        (
                            reset_id,
                            context["facts"],
                            context["sources"],
                            context["revisions"],
                            context["scopes"],
                        ),
                    )
                    conn.execute(
                        "INSERT INTO reset_guard_receipts (reset_id, events) VALUES (?, ?)",
                        (reset_id, guard_events),
                    )
                else:
                    epoch, messages, generations = receipt
                    context_row = conn.execute(
                        "SELECT facts, sources, revisions, scopes FROM reset_context_receipts WHERE reset_id = ?",
                        (reset_id,),
                    ).fetchone()
                    if context_row is not None:
                        context = {
                            "facts": context_row["facts"],
                            "sources": context_row["sources"],
                            "revisions": context_row["revisions"],
                            "scopes": context_row["scopes"],
                        }
                    else:
                        context = {"facts": 0, "sources": 0, "revisions": 0, "scopes": 0}
                    guard_row = conn.execute(
                        "SELECT events FROM reset_guard_receipts WHERE reset_id = ?",
                        (reset_id,),
                    ).fetchone()
                    guard_events = guard_row["events"] if guard_row is not None else 0
            checkpoint = _checkpoint_wal(conn)
        finally:
            conn.execute("PRAGMA synchronous = NORMAL")
    return {
        "status": "ok", "resetId": reset_id, "epoch": epoch,
        "cleared": {"messages": messages, "generations": generations},
        # La memoria contextual derivada se reporta aparte: el recibo que
        # consume el Gateway conserva su forma estable y no persiste este
        # detalle en su journal.
        "clearedContext": context,
        "clearedGuard": {"events": guard_events},
        "providers": {"policy": "preserve", "reset": False},
        "checkpoint": checkpoint,
    }


def get_history(bot_id: str, user_id: str, max_messages: int = 0, max_tokens: int = 0, *, epoch=None):
    """Contexto del chat: mensajes de la ventana temporal, más recientes al final.

    max_messages / max_tokens (opcionales) acotan el resultado para la PRECARGA
    en presencia (comportamiento "primera página" web-like). Si valen 0 se usan
    los límites globales (BRAIN_MEMORY_MAX_MESSAGES / BRAIN_MEMORY_MAX_TOKENS),
    que es lo que usa /chat al generar la respuesta.
    """
    conn = _connect()
    max_messages_effective, max_tokens_effective, window_seconds = effective_history_limits()
    cutoff = time.time() - window_seconds
    with _lock, _memory_transaction(conn, epoch, read_only=True):
        rows = conn.execute(
            "SELECT role, content FROM messages WHERE bot_id = ? AND user_id = ? AND created_at >= ? "
            "ORDER BY id ASC",  # id = orden de inserción (los timestamps float pueden colisionar en un mismo tick)
            (bot_id, user_id, cutoff),
        ).fetchall()
    msgs = [{"role": r["role"], "content": r["content"]} for r in rows]

    # 1) Truncado por cantidad de mensajes (0 = sin límite)
    cap_messages = max_messages if max_messages and max_messages > 0 else max_messages_effective
    if cap_messages > 0 and len(msgs) > cap_messages:
        msgs = msgs[-cap_messages:]

    # 2) Truncado por tokens aproximados (chars/4), conservando el último intercambio
    cap_tokens = max_tokens if max_tokens and max_tokens > 0 else max_tokens_effective
    max_chars = cap_tokens * CHARS_PER_TOKEN
    total_chars = sum(len(m["content"]) for m in msgs)
    while total_chars > max_chars and len(msgs) > 2:
        total_chars -= len(msgs.pop(0)["content"])

    return msgs


def append_exchange(bot_id: str, user_id: str, user_msg: str, assistant_msg: str, *, epoch=None):
    """Guarda un intercambio user/assistant del chat (incremental, sin reescritura)."""
    global _writes_since_global_sweep
    conn = _connect()
    with _lock, _memory_transaction(conn, epoch):
        now = time.time()
        conn.executemany(
            "INSERT INTO messages (bot_id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
            [
                (bot_id, user_id, "user", user_msg, now),
                (bot_id, user_id, "assistant", assistant_msg, now),
            ],
        )
        _sweep_chat(conn, bot_id, user_id)
        _writes_since_global_sweep += 1
        if _writes_since_global_sweep >= _GLOBAL_SWEEP_EVERY:
            _sweep_global(conn)
            _writes_since_global_sweep = 0


def clear_history(bot_id: str, user_id: str, *, epoch=None):
    """Borra la memoria del chat (comando /limpiar)."""
    conn = _connect()
    with _lock, _memory_transaction(conn, epoch):
        cur = conn.execute(
            "DELETE FROM messages WHERE bot_id = ? AND user_id = ?", (bot_id, user_id)
        )
        return cur.rowcount > 0


@contextmanager
def _generation_operation(epoch, *, read_only=False, invalidating=False):
    conn = _connect()
    with _lock:
        # Preserve retention even when a subsequent operation rejects the request.
        _sweep_generations(conn, epoch=epoch)
        with _memory_transaction(conn, epoch, read_only=read_only):
            yield conn
        if invalidating:
            _checkpoint_generation_store(conn)
            _compact_generation_store(conn, time.time())


def get_generation(generation_id: str, *, epoch=None):
    """Return a durable generated reply for idempotent resume, if present."""
    with _generation_operation(epoch, read_only=True) as conn:
        row = conn.execute(
            "SELECT generation_id, fingerprint, context_version, status, response, provider, block_detail "
            "FROM generations WHERE generation_id = ?",
            (generation_id,),
        ).fetchone()
    return dict(row) if row else None


def ensure_generation_capacity(*, epoch=None):
    """Fail before a provider call when no active response slot is available."""
    with _generation_operation(epoch, read_only=True) as conn:
        response_count = conn.execute(
            "SELECT count(*) FROM generations WHERE status='generated'"
        ).fetchone()[0]
        if response_count >= GENERATION_MAX_RESPONSES:
            raise ValueError("GENERATION_STORE_FULL")


def save_generation(generation_id: str, fingerprint: str, context_version: str,
                    response: str, provider: str, *, epoch=None):
    """Persist an AI draft without adding it to conversational memory."""
    with _generation_operation(epoch) as conn:
        row = conn.execute(
            "SELECT fingerprint, context_version, status, response, provider "
            "FROM generations WHERE generation_id = ?",
            (generation_id,),
        ).fetchone()
        if row:
            if row["status"] == "invalidated":
                raise ValueError("GENERATION_INVALIDATED")
            if row["fingerprint"] != fingerprint or row["context_version"] != context_version:
                raise ValueError("GENERATION_ID_CONFLICT")
            return {"status": "existing", "response": row["response"], "provider": row["provider"]}
        if len(response.encode("utf-8")) > GENERATION_MAX_RESPONSE_BYTES:
            raise ValueError("GENERATION_RESPONSE_TOO_LARGE")
        response_count = conn.execute(
            "SELECT count(*) FROM generations WHERE status='generated'"
        ).fetchone()[0]
        if response_count >= GENERATION_MAX_RESPONSES:
            raise ValueError("GENERATION_STORE_FULL")
        conn.execute(
            "INSERT INTO generations(generation_id,fingerprint,context_version,status,response,provider,created_at) "
            "VALUES(?,?,?,'generated',?,?,?)",
            (generation_id, fingerprint, context_version, response, provider, time.time()),
        )
    return {"status": "generated", "response": response, "provider": provider}


def invalidate_generation(generation_id: str, context_version: str, *, epoch=None):
    """Tombstone a generation, including one whose provider call is still running."""
    with _generation_operation(epoch, invalidating=True) as conn:
        conn.execute(
            "INSERT INTO generations(generation_id,fingerprint,context_version,status,response,provider,created_at) "
            "VALUES(?,'',?,'invalidated',NULL,NULL,?) "
            "ON CONFLICT(generation_id) DO UPDATE SET status='invalidated',response=NULL,provider=NULL,created_at=excluded.created_at",
            (generation_id, context_version, time.time()),
        )


def block_generation(generation_id: str, fingerprint: str, context_version: str,
                     detail: dict, *, epoch=None):
    """Persist an idempotent guard block with its bounded error detail."""
    if not isinstance(detail, dict):
        raise ValueError("INVALID_BLOCK_DETAIL")
    payload = json.dumps(detail, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    if len(payload.encode("utf-8")) > 8192:
        raise ValueError("INVALID_BLOCK_DETAIL")
    with _generation_operation(epoch, invalidating=True) as conn:
        row = conn.execute(
            "SELECT fingerprint, context_version, status, block_detail FROM generations WHERE generation_id = ?",
            (generation_id,),
        ).fetchone()
        if row:
            if row["fingerprint"] and (
                row["fingerprint"] != fingerprint or row["context_version"] != context_version
            ):
                raise ValueError("GENERATION_ID_CONFLICT")
            if row["status"] == "invalidated" and row["block_detail"]:
                try:
                    existing = json.loads(row["block_detail"])
                except ValueError:
                    existing = detail
                return {"status": "existing", "detail": existing}
        conn.execute(
            "INSERT INTO generations(generation_id,fingerprint,context_version,status,response,"
            "provider,block_detail,created_at) VALUES(?,?,?,'invalidated',NULL,NULL,?,?) "
            "ON CONFLICT(generation_id) DO UPDATE SET fingerprint=excluded.fingerprint,"
            "context_version=excluded.context_version,status='invalidated',response=NULL,"
            "provider=NULL,block_detail=excluded.block_detail,created_at=excluded.created_at",
            (generation_id, fingerprint, context_version, payload, time.time()),
        )
    return {"status": "blocked", "detail": detail}


def get_db_stats():
    """Métricas de la DB para GET /health (F4-P3)."""
    conn = _connect()
    with _lock:
        _sweep_generations(conn)
        message_count = conn.execute("SELECT count(*) FROM messages").fetchone()[0]
        user_count = conn.execute(
            "SELECT count(*) FROM (SELECT 1 FROM messages GROUP BY bot_id, user_id)"
        ).fetchone()[0]
    try:
        size_bytes = os.path.getsize(DB_PATH)
    except OSError:
        size_bytes = 0
    max_messages_effective, max_tokens_effective, window_seconds = effective_history_limits()
    return {
        "db_path": DB_PATH,
        "size_bytes": size_bytes,
        "messages": message_count,
        "chats": user_count,
        "window_hours": window_seconds // 3600,
        "max_messages": max_messages_effective,
        "max_tokens": max_tokens_effective,
    }


# ---------------------------------------------------------------------------
# Memoria contextual por contacto (F11.1)
#
# `memory.py` es el dueño de la conexión, del lock y de las transacciones;
# `context_memory.py` solo opera sobre los datos. Estos envoltorios son la
# única vía desde el resto del Brain hacia la memoria contextual.
# ---------------------------------------------------------------------------


def context_current_epoch(bot_id: str, contact_id: str) -> int:
    from context_memory import current_contact_epoch

    conn = _connect()
    with _lock:
        return current_contact_epoch(conn, bot_id, contact_id)


def context_apply_maintenance(*, epoch=None, **kwargs):
    """Aplica un delta canónico: reescribe la capa 2 y admite hechos."""
    from context_memory import apply_maintenance

    conn = _connect()
    with _lock, _memory_transaction(conn, epoch):
        return apply_maintenance(conn, **kwargs)


def context_snapshot(bot_id: str, contact_id: str, memory_epoch: int, revision=None):
    from context_memory import get_snapshot

    conn = _connect()
    with _lock:
        return get_snapshot(conn, bot_id, contact_id, memory_epoch, revision)


def context_scope_state(bot_id: str, contact_id: str, memory_epoch: int):
    from context_memory import get_scope_state

    conn = _connect()
    with _lock:
        return get_scope_state(conn, bot_id, contact_id, memory_epoch)


def context_search_facts(*, bot_id, contact_id, memory_epoch, query, limit, categories=None):
    from context_memory import search_facts

    conn = _connect()
    with _lock:
        return search_facts(
            conn,
            bot_id=bot_id,
            contact_id=contact_id,
            memory_epoch=memory_epoch,
            query=query,
            limit=limit,
            categories=categories,
        )


def context_expire_evidence(*, bot_id, contact_id, memory_epoch, expired_source_message_ids):
    from context_memory import expire_fact_evidence

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return expire_fact_evidence(
            conn,
            bot_id=bot_id,
            contact_id=contact_id,
            memory_epoch=memory_epoch,
            expired_source_message_ids=expired_source_message_ids,
        )


def context_forget(*, bot_id, contact_id, memory_epoch=None, fact_id=None):
    from context_memory import forget

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return forget(
            conn,
            bot_id=bot_id,
            contact_id=contact_id,
            memory_epoch=memory_epoch,
            fact_id=fact_id,
        )


def context_bump_epoch(*, bot_id, contact_id):
    """Limpieza de memoria del contacto: sube su epoch y borra sus derivadas."""
    from context_memory import bump_contact_epoch

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return bump_contact_epoch(conn, bot_id, contact_id)


def context_save_search_plan(*, generation_id, fingerprint, query, limit, categories):
    from context_memory import save_search_plan

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return save_search_plan(
            conn, generation_id=generation_id, fingerprint=fingerprint,
            query=query, limit=limit, categories=categories,
        )


def context_get_search_plan(generation_id, fingerprint):
    from context_memory import get_search_plan

    conn = _connect()
    with _lock:
        return get_search_plan(conn, generation_id, fingerprint)


def context_stats():
    from context_memory import context_stats as stats

    conn = _connect()
    with _lock:
        return stats(conn)


# ---------------------------------------------------------------------------
# Eventos de guardia de persona (P2)
#
# Datos derivados para auditoría y métricas: no guardan el texto completo,
# solo hash SHA-256 + extracto redactado de hasta 200 caracteres. La retención
# por defecto es 90 días y se configura con persona.guard.events_retention_days.
# ---------------------------------------------------------------------------

_GUARD_EVENT_COLUMNS = (
    "id, generation_id, profile_key, mode, guard_mode, verdict, categories, "
    "rule_ids, attempts, classifier, classifier_failed, latency_ms, text_sha256, "
    "excerpt, enforced, false_positive, created_at"
)


def _guard_iso_timestamp(created_at: float) -> str:
    return datetime.fromtimestamp(created_at, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _guard_event_dict(row) -> dict:
    return {
        "id": row["id"],
        "generationId": row["generation_id"],
        "profileKey": row["profile_key"],
        "mode": row["mode"],
        "verdict": row["verdict"],
        "categories": json.loads(row["categories"]),
        "ruleIds": json.loads(row["rule_ids"]),
        "attempts": int(row["attempts"]),
        "classifier": row["classifier"],
        "classifierFailed": bool(row["classifier_failed"]),
        "latencyMs": int(row["latency_ms"]),
        "textSha256": row["text_sha256"],
        "excerpt": row["excerpt"],
        "guardMode": row["guard_mode"],
        "enforced": bool(row["enforced"]),
        "falsePositive": bool(row["false_positive"]),
        "createdAt": _guard_iso_timestamp(row["created_at"]),
    }


def _encode_guard_cursor(created_at: float, event_id: str) -> str:
    raw = json.dumps({"t": created_at, "id": event_id}, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_guard_cursor(cursor: str) -> tuple[float, str]:
    if not isinstance(cursor, str) or not cursor or len(cursor) > 512:
        raise ValueError("INVALID_CURSOR")
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except Exception as error:
        raise ValueError("INVALID_CURSOR") from error
    if not isinstance(data, dict) or set(data) != {"t", "id"}:
        raise ValueError("INVALID_CURSOR")
    created_at = data["t"]
    event_id = data["id"]
    if isinstance(created_at, bool) or not isinstance(created_at, (int, float)) \
            or not math.isfinite(created_at):
        raise ValueError("INVALID_CURSOR")
    if not isinstance(event_id, str) or len(event_id) != 36:
        raise ValueError("INVALID_CURSOR")
    return float(created_at), event_id


def guard_record_event(*, generation_id, profile_key, mode, guard_mode, verdict, categories,
                       rule_ids, attempts, classifier, classifier_failed, latency_ms,
                       text_sha256, excerpt, enforced=False) -> dict:
    if mode not in GUARD_PERSONA_MODES:
        raise ValueError("INVALID_GUARD_MODE")
    if guard_mode not in GUARD_MODES:
        raise ValueError("INVALID_GUARD_MODE")
    if verdict not in GUARD_VERDICTS:
        raise ValueError("INVALID_GUARD_VERDICT")
    if classifier not in GUARD_CLASSIFIERS:
        raise ValueError("INVALID_GUARD_CLASSIFIER")
    if isinstance(attempts, bool) or not isinstance(attempts, int) or not 0 <= attempts <= 2:
        raise ValueError("INVALID_GUARD_ATTEMPTS")
    if isinstance(latency_ms, bool) or not isinstance(latency_ms, int) or latency_ms < 0:
        raise ValueError("INVALID_GUARD_LATENCY")
    event_id = str(uuid.uuid4())
    created_at = time.time()
    categories_json = json.dumps(list(categories), ensure_ascii=False, separators=(",", ":"))
    rules_json = json.dumps(list(rule_ids), ensure_ascii=False, separators=(",", ":"))
    excerpt_text = str(excerpt or "")[:200]
    sha = str(text_sha256 or "")
    if len(sha) != 64 or any(char not in "0123456789abcdef" for char in sha):
        raise ValueError("INVALID_GUARD_HASH")
    conn = _connect()
    with _lock, _memory_transaction(conn):
        conn.execute(
            "INSERT INTO persona_guard_events(id,generation_id,profile_key,mode,guard_mode,verdict,"
            "categories,rule_ids,attempts,classifier,classifier_failed,latency_ms,text_sha256,"
            "excerpt,enforced,false_positive,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                event_id,
                generation_id,
                str(profile_key or "default")[:80],
                mode,
                guard_mode,
                verdict,
                categories_json,
                rules_json,
                attempts,
                classifier,
                1 if classifier_failed else 0,
                latency_ms,
                sha,
                excerpt_text,
                1 if enforced else 0,
                0,
                created_at,
            ),
        )
    return {
        "id": event_id,
        "generationId": generation_id,
        "profileKey": str(profile_key or "default")[:80],
        "mode": mode,
        "verdict": verdict,
        "categories": list(categories),
        "ruleIds": list(rule_ids),
        "attempts": attempts,
        "classifier": classifier,
        "classifierFailed": bool(classifier_failed),
        "latencyMs": latency_ms,
        "textSha256": sha,
        "excerpt": excerpt_text,
        "guardMode": guard_mode,
        "enforced": bool(enforced),
        "falsePositive": False,
        "createdAt": _guard_iso_timestamp(created_at),
    }


def guard_list_events(limit: int = 20, cursor: str | None = None) -> dict:
    limit = max(1, min(100, int(limit)))
    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        if cursor:
            created_at, event_id = _decode_guard_cursor(cursor)
            rows = conn.execute(
                f"SELECT {_GUARD_EVENT_COLUMNS} FROM persona_guard_events "
                "WHERE created_at < ? OR (created_at = ? AND id < ?) "
                "ORDER BY created_at DESC, id DESC LIMIT ?",
                (created_at, created_at, event_id, limit + 1),
            ).fetchall()
        else:
            rows = conn.execute(
                f"SELECT {_GUARD_EVENT_COLUMNS} FROM persona_guard_events "
                "ORDER BY created_at DESC, id DESC LIMIT ?",
                (limit + 1,),
            ).fetchall()
    has_more = len(rows) > limit
    page = rows[:limit]
    next_cursor = None
    if has_more and page:
        last = page[-1]
        next_cursor = _encode_guard_cursor(last["created_at"], last["id"])
    return {"items": [_guard_event_dict(row) for row in page], "nextCursor": next_cursor}


def guard_set_false_positive(event_id: str, false_positive: bool) -> dict | None:
    conn = _connect()
    with _lock, _memory_transaction(conn):
        updated = conn.execute(
            "UPDATE persona_guard_events SET false_positive = ? WHERE id = ?",
            (1 if false_positive else 0, event_id),
        ).rowcount
        if updated == 0:
            return None
        row = conn.execute(
            f"SELECT {_GUARD_EVENT_COLUMNS} FROM persona_guard_events WHERE id = ?",
            (event_id,),
        ).fetchone()
    return _guard_event_dict(row) if row is not None else None


def guard_stats() -> dict:
    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        verdict_rows = conn.execute(
            "SELECT verdict, count(*) AS total FROM persona_guard_events GROUP BY verdict"
        ).fetchall()
        false_positive = conn.execute(
            "SELECT count(*) FROM persona_guard_events WHERE false_positive = 1"
        ).fetchone()[0]
        latencies = [
            int(row[0]) for row in conn.execute(
                "SELECT latency_ms FROM persona_guard_events ORDER BY latency_ms ASC"
            ).fetchall()
        ]
    counts = {verdict: 0 for verdict in GUARD_VERDICTS}
    for row in verdict_rows:
        if row["verdict"] in counts:
            counts[row["verdict"]] = int(row["total"])
    total = sum(counts.values())

    def percentile(values: list[int], fraction: float) -> int | None:
        if not values:
            return None
        index = max(0, min(len(values) - 1, math.ceil(fraction * len(values)) - 1))
        return int(values[index])

    return {
        "total": total,
        **counts,
        "falsePositiveReported": int(false_positive),
        "falsePositiveRate": round(false_positive / total, 4) if total else 0.0,
        "latencyP50Ms": percentile(latencies, 0.5),
        "latencyP95Ms": percentile(latencies, 0.95),
    }


def _analytics_percentile(values: list[int], fraction: float) -> int | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, math.ceil(fraction * len(ordered)) - 1))
    return int(ordered[index])


def guard_analytics(days: int = 30, now: float | None = None) -> dict:
    """Analítica avanzada de guardia por periodo, perfil, día y categoría."""
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= 90:
        raise ValueError("INVALID_DAYS")
    end_ts = time.time() if now is None else float(now)
    cutoff_ts = end_ts - days * 86400
    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        rows = conn.execute(
            "SELECT verdict, categories, classifier, classifier_failed, latency_ms, "
            "enforced, false_positive, profile_key, created_at FROM persona_guard_events "
            "WHERE created_at >= ? ORDER BY created_at DESC LIMIT 50000",
            (cutoff_ts,),
        ).fetchall()

    counts = {verdict: 0 for verdict in GUARD_VERDICTS}
    latencies: list[int] = []
    false_positive = 0
    classifier_counts = {"model": 0, "deterministic": 0, "off": 0}
    classifier_failed = 0
    enforced = 0
    by_day: dict[str, dict] = {}
    by_profile: dict[str, dict] = {}
    category_counts: dict[str, int] = {}

    for row in rows:
        verdict = row["verdict"] if row["verdict"] in counts else None
        if verdict is not None:
            counts[verdict] += 1
        latency = int(row["latency_ms"] or 0)
        latencies.append(latency)
        is_fp = 1 if row["false_positive"] else 0
        false_positive += is_fp
        classifier = row["classifier"] if row["classifier"] in classifier_counts else "off"
        classifier_counts[classifier] += 1
        if row["classifier_failed"]:
            classifier_failed += 1
        is_enforced = 1 if row["enforced"] else 0
        enforced += is_enforced
        created = datetime.fromtimestamp(float(row["created_at"]), UTC)
        day_key = created.strftime("%Y-%m-%d")
        profile_key = str(row["profile_key"] or "default")[:80]
        for bucket in (by_day.setdefault(day_key, _analytics_bucket()), by_profile.setdefault(profile_key, _analytics_profile_bucket(profile_key))):
            bucket["total"] += 1
            if verdict is not None:
                bucket[verdict] += 1
            bucket["_falsePositive"] += is_fp
            bucket["_latencies"].append(latency)
        try:
            categories = json.loads(row["categories"] or "[]")
        except ValueError:
            categories = []
        if isinstance(categories, list):
            for category in {item for item in categories if isinstance(item, str)}:
                category_counts[category] = category_counts.get(category, 0) + 1

    total = sum(counts.values())
    day_items = []
    for day_key in sorted(by_day, reverse=True):
        bucket = by_day[day_key]
        day_items.append({
            "date": day_key,
            "total": bucket["total"],
            "allow": bucket["allow"],
            "rewritten": bucket["rewritten"],
            "regenerated": bucket["regenerated"],
            "fallback": bucket["fallback"],
            "handoff": bucket["handoff"],
            "blocked": bucket["blocked"],
            "falsePositive": bucket["_falsePositive"],
        })
    profile_items = []
    for profile_key, bucket in sorted(by_profile.items(), key=lambda item: (-item[1]["total"], item[0])):
        bucket_total = bucket["total"]
        profile_items.append({
            "profileKey": profile_key,
            "total": bucket_total,
            "allow": bucket["allow"],
            "rewritten": bucket["rewritten"],
            "regenerated": bucket["regenerated"],
            "fallback": bucket["fallback"],
            "handoff": bucket["handoff"],
            "blocked": bucket["blocked"],
            "falsePositiveReported": bucket["_falsePositive"],
            "falsePositiveRate": round(bucket["_falsePositive"] / bucket_total, 4) if bucket_total else 0.0,
            "latencyP95Ms": _analytics_percentile(bucket["_latencies"], 0.95),
        })
    top_categories = [
        {"category": category, "count": count}
        for category, count in sorted(category_counts.items(), key=lambda item: (-item[1], item[0]))[:20]
    ]

    def iso(ts: float) -> str:
        return datetime.fromtimestamp(ts, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")

    return {
        "days": days,
        "from": iso(cutoff_ts),
        "to": iso(end_ts),
        "total": total,
        **counts,
        "falsePositiveReported": int(false_positive),
        "falsePositiveRate": round(false_positive / total, 4) if total else 0.0,
        "latencyP50Ms": _analytics_percentile(latencies, 0.5),
        "latencyP95Ms": _analytics_percentile(latencies, 0.95),
        "classifierModel": classifier_counts["model"],
        "classifierDeterministic": classifier_counts["deterministic"],
        "classifierOff": classifier_counts["off"],
        "classifierFailed": classifier_failed,
        "enforced": enforced,
        "shadow": total - enforced,
        "byDay": day_items,
        "byProfile": profile_items,
        "topCategories": top_categories,
    }


def _analytics_bucket() -> dict:
    return {
        "total": 0, "allow": 0, "rewritten": 0, "regenerated": 0,
        "fallback": 0, "handoff": 0, "blocked": 0,
        "_falsePositive": 0, "_latencies": [],
    }


def _analytics_profile_bucket(profile_key: str) -> dict:
    bucket = _analytics_bucket()
    bucket["profileKey"] = profile_key
    return bucket


# ---------------------------------------------------------------------------
# Wiki general de la cuenta y curación de memoria (P4)
# ---------------------------------------------------------------------------


def wiki_general_list(account_id: str, status_filter: str = "all") -> dict:
    from persona_memory import list_general_facts

    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        return list_general_facts(conn, account_id, status_filter)


def wiki_general_create(**kwargs) -> dict:
    from persona_memory import create_general_fact

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return create_general_fact(conn, **kwargs)


def wiki_general_retract(**kwargs) -> dict:
    from persona_memory import retract_general_fact

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return retract_general_fact(conn, **kwargs)


def wiki_proposals_list(account_id: str, status_filter: str = "pending_review") -> dict:
    from persona_memory import list_proposals

    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        return list_proposals(conn, account_id, status_filter)


def wiki_proposal_create(**kwargs) -> dict:
    from persona_memory import create_proposal

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return create_proposal(conn, **kwargs)


def wiki_proposal_approve(**kwargs) -> dict:
    from persona_memory import approve_proposal

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return approve_proposal(conn, **kwargs)


def wiki_proposal_reject(**kwargs) -> dict:
    from persona_memory import reject_proposal

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return reject_proposal(conn, **kwargs)


def wiki_general_prompt_block(account_id: str, values=None) -> str:
    from persona_memory import general_wiki_prompt_block

    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        return general_wiki_prompt_block(conn, account_id, values)


def curation_run(*, trigger: str = "manual", dry_run: bool = False,
                 actor_id: str | None = None, now: str | None = None) -> dict:
    from persona_memory import run_curation

    conn = _connect()
    with _lock, _memory_transaction(conn):
        return run_curation(conn, trigger=trigger, dry_run=dry_run, actor_id=actor_id, now=now)


def curation_list_runs(limit: int = 20) -> dict:
    from persona_memory import list_curation_runs

    conn = _connect()
    with _lock, _memory_transaction(conn, read_only=True):
        return list_curation_runs(conn, limit)


def curation_run_exists_on(day: str) -> bool:
    from persona_memory import curation_run_exists_on as exists

    conn = _connect()
    with _lock:
        return exists(conn, day)


def sweep_persona_guard_retention(now=None, retention_days=None) -> int:
    if retention_days is None:
        from persona_guard import effective_retention_days

        retention_days = effective_retention_days()
    if isinstance(retention_days, bool) or not isinstance(retention_days, int):
        retention_days = 90
    retention_days = max(7, min(180, retention_days))
    current = time.time() if now is None else now
    cutoff = current - retention_days * 86_400
    conn = _connect()
    with _lock, _memory_transaction(conn):
        return conn.execute(
            "DELETE FROM persona_guard_events WHERE created_at < ?",
            (cutoff,),
        ).rowcount
