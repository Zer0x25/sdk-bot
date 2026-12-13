// @ts-check
'use strict';

// Consultas de mensajes del archive (dominio extraído de worker.js).
//
// Recibe helpers SQL, `snapshot`, validación y `normalizeSearchQuery` por
// inyección para no acoplarse a la variable `db` del worker.

function createMessageQuery(deps) {
    const { assertValid, snapshot, one, all, run, fail, normalizeSearchQuery } = deps;

    // Historial simple (sin paginación por cursor) de un hilo.
    function page(input) {
        assertValid('Id', input.conversationId);
        const limit = input.limit ?? 50;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
        let rows;
        if (input.before) {
            assertValid('Timestamp', input.before.occurredAt); assertValid('Id', input.before.id);
            const beforeTime = new Date(input.before.occurredAt).toISOString();
            rows = all('SELECT payload FROM messages WHERE conversation_id=? AND (occurred_at<? OR (occurred_at=? AND id<?)) ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, beforeTime, beforeTime, input.before.id, limit);
        } else rows = all('SELECT payload FROM messages WHERE conversation_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, limit);
        return rows.reverse().map(row => JSON.parse(row.payload));
    }
    // Página con `hasMore` y orden ascendente.
    function messagePage(input) {
        assertValid('Id', input.conversationId);
        const limit = input.limit ?? 50;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
        let rows;
        if (input.before) {
            assertValid('Timestamp', input.before.occurredAt); assertValid('Id', input.before.id);
            const beforeTime = new Date(input.before.occurredAt).toISOString();
            rows = all('SELECT payload FROM messages WHERE conversation_id=? AND (occurred_at<? OR (occurred_at=? AND id<?)) ORDER BY occurred_at DESC,id DESC LIMIT ?',
                input.conversationId, beforeTime, beforeTime, input.before.id, limit + 1);
        } else rows = all('SELECT payload FROM messages WHERE conversation_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?', input.conversationId, limit + 1);
        const hasMore = rows.length > limit;
        const items = rows.slice(0, limit).reverse().map(row => JSON.parse(row.payload));
        return { items, hasMore };
    }
    // Búsqueda full-text acotada a un hilo, con cursor y snapshot esperado.
    function searchMessages(input) {
        assertValid('Id', input?.conversationId);
        const limit = input.limit ?? 20;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('INVALID_LIMIT');
        const { match } = normalizeSearchQuery(input.query);
        const current = snapshot();
        if (input.expectedSnapshot) {
            assertValid('EventCursor', input.expectedSnapshot);
            if (input.expectedSnapshot.dataEpoch !== current.dataEpoch) fail('DATA_EPOCH_MISMATCH');
            if (input.expectedSnapshot.seq !== current.seq) fail('CURSOR_EXPIRED');
        }
        let rows;
        if (input.after) {
            assertValid('Timestamp', input.after.occurredAt);
            assertValid('Id', input.after.id);
            const afterTime = new Date(input.after.occurredAt).toISOString();
            rows = all(`SELECT m.payload,snippet(message_search,2,'','',' … ',12) AS snippet
                FROM message_search JOIN messages m ON m.rowid=message_search.rowid
                WHERE message_search MATCH ? AND message_search.conversation_id=?
                    AND (m.occurred_at<? OR (m.occurred_at=? AND m.id<?))
                ORDER BY m.occurred_at DESC,m.id DESC LIMIT ?`,
            match, input.conversationId, afterTime, afterTime, input.after.id, limit + 1);
        } else {
            rows = all(`SELECT m.payload,snippet(message_search,2,'','',' … ',12) AS snippet
                FROM message_search JOIN messages m ON m.rowid=message_search.rowid
                WHERE message_search MATCH ? AND message_search.conversation_id=?
                ORDER BY m.occurred_at DESC,m.id DESC LIMIT ?`, match, input.conversationId, limit + 1);
        }
        const hasMore = rows.length > limit;
        const pageRows = rows.slice(0, limit);
        const items = pageRows.map(row => ({ message: JSON.parse(row.payload), snippet: row.snippet.slice(0, 1024) }));
        const last = items.at(-1)?.message;
        return { items, hasMore, snapshot: current,
            nextPosition: hasMore && last ? { occurredAt: last.occurredAt, id: last.id } : null };
    }
    function messageByProviderId(input) {
        assertValid('Id', input?.conversationId);
        assertValid('ProviderMessageId', input?.providerMessageId);
        const row = one(`SELECT m.payload FROM messages m JOIN fingerprints f ON f.message_id=m.id
            WHERE m.conversation_id=? AND f.provider_id=? LIMIT 1`, input.conversationId, input.providerMessageId);
        return row ? JSON.parse(row.payload) : null;
    }
    function markRead(input) {
        assertValid('Id', input.conversationId); assertValid('Id', input.actorId);
        assertValid('Sequence', input.throughInboundSeq);
        const conversation = one('SELECT inbound_seq FROM conversations WHERE id=?', input.conversationId);
        if (!conversation) return null;
        const requested = BigInt(input.throughInboundSeq), latest = BigInt(conversation.inbound_seq);
        if (requested > latest) fail('INVALID_READ_CURSOR');
        const existing = one('SELECT through_inbound_seq FROM read_cursors WHERE actor_id=? AND conversation_id=?', input.actorId, input.conversationId);
        const next = requested > BigInt(existing?.through_inbound_seq ?? '0') ? requested : BigInt(existing?.through_inbound_seq ?? '0');
        if (!existing || next > BigInt(existing.through_inbound_seq)) {
            run(`INSERT INTO read_cursors(actor_id,conversation_id,through_inbound_seq,updated_at) VALUES(?,?,?,?)
                ON CONFLICT(actor_id,conversation_id) DO UPDATE SET through_inbound_seq=excluded.through_inbound_seq,updated_at=excluded.updated_at`,
            input.actorId, input.conversationId, String(next), new Date().toISOString());
        }
        return { throughInboundSeq: String(next) };
    }

    return { page, messagePage, searchMessages, messageByProviderId, markRead };
}

module.exports = { createMessageQuery };