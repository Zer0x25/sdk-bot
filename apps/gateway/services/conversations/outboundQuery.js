// @ts-check
'use strict';

// Consultas de intents de salida (dominio extraído de worker.js).
//
// Solo lectura; recibe helpers SQL, `stable`, `createHash` y validación por
// inyección para no acoplarse a la variable `db` del worker. Se desestructura en
// worker.js para que los writes (begin/claim/finish/reconcile) sigan usándolo.

function createOutboundQuery(deps) {
    const { assertValid, one, all, fail, stable, createHash } = deps;

    function outboundIntentFromRow(row) {
        if (!row) return null;
        return { id: row.id, idempotencyKey: row.idempotency_key, requestFingerprint: row.request_fingerprint,
            accountId: row.account_id, conversationId: row.conversation_id, channel: row.channel,
            destination: row.destination, actorId: row.actor_id, source: row.source, payload: JSON.parse(row.payload),
            resultExpired: row.redacted_at != null, redactedAt: row.redacted_at,
            controlSnapshot: row.control_snapshot ? JSON.parse(row.control_snapshot) : null,
            policy: row.policy ? JSON.parse(row.policy) : null, state: row.state,
            providerMessageId: row.provider_message_id, providerResult: row.provider_result ? JSON.parse(row.provider_result) : null,
            errorCode: row.error_code, reconciliationNote: row.reconciliation_note, reconciledBy: row.reconciled_by,
            reconciledAt: row.reconciled_at, createdAt: row.created_at, updatedAt: row.updated_at,
            sendingAt: row.sending_at, completedAt: row.completed_at };
    }
    function outboundIntent(idempotencyKey) {
        if (typeof idempotencyKey !== 'string' || !idempotencyKey.length || idempotencyKey.length > 256) fail('INVALID_IDEMPOTENCY_KEY');
        return outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE idempotency_key=?', idempotencyKey));
    }
    function outboundIntentMatchesPayload(input) {
        if (!input || typeof input.idempotencyKey !== 'string' || !input.idempotencyKey.length || input.idempotencyKey.length > 256) {
            fail('INVALID_IDEMPOTENCY_KEY');
        }
        if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) fail('INVALID_OUTBOUND_PAYLOAD');
        const row = one('SELECT payload_fingerprint FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
        if (!row) return null;
        const fingerprint = createHash('sha256').update(stable(input.payload)).digest('hex');
        return row.payload_fingerprint === fingerprint;
    }
    function outboundIntents(input = {}) {
        if (input.conversationId != null) assertValid('Id', input.conversationId);
        if (input.state != null && !['intent','sending','accepted','rejected','delivery_unknown'].includes(input.state)) fail('INVALID_OUTBOUND_STATE');
        const sources = input.sources == null ? null : [...new Set(input.sources)];
        if (sources && (!sources.length || sources.length > 6
            || sources.some(source => !['human','ai','notice','campaign','command','system'].includes(source)))) {
            fail('INVALID_OUTBOUND_SOURCE');
        }
        const limit = input.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
        const clauses = [], params = [];
        if (input.conversationId) { clauses.push('conversation_id=?'); params.push(input.conversationId); }
        if (input.state) { clauses.push('state=?'); params.push(input.state); }
        if (sources) { clauses.push(`source IN (${sources.map(() => '?').join(',')})`); params.push(...sources); }
        if (input.after) {
            assertValid('Timestamp', input.after.createdAt); assertValid('Id', input.after.id);
            clauses.push('(created_at>? OR (created_at=? AND id>?))');
            params.push(input.after.createdAt, input.after.createdAt, input.after.id);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        return all(`SELECT * FROM outbound_intents ${where} ORDER BY created_at,id LIMIT ?`, ...params, limit).map(outboundIntentFromRow);
    }

    return { outboundIntentFromRow, outboundIntent, outboundIntentMatchesPayload, outboundIntents };
}

module.exports = { createOutboundQuery };