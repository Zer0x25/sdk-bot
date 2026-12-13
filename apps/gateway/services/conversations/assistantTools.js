// @ts-check
'use strict';

// Auditoría idempotente de herramientas IA (dominio extraído de worker.js).
//
// Recibe helpers SQL y validación por inyección para no acoplarse a la variable
// `db` del worker.

function createAssistantToolStore(deps) {
    const { assertValid, one, all, run, fail } = deps;

    function assistantToolInvocationFromRow(row) {
        if (!row) return null;
        return { invocationKey: row.invocation_key, requestFingerprint: row.request_fingerprint,
            resultFingerprint: row.result_fingerprint, actorId: row.actor_id, conversationId: row.conversation_id,
            toolName: row.tool_name, effect: row.effect, status: row.status, attemptCount: row.attempt_count,
            createdAt: row.created_at, updatedAt: row.updated_at };
    }
    function assistantToolInvocation(invocationKey) {
        if (typeof invocationKey !== 'string' || !/^[a-f0-9]{64}$/.test(invocationKey)) fail('INVALID_TOOL_INVOCATION_KEY');
        return assistantToolInvocationFromRow(one('SELECT * FROM assistant_tool_invocations WHERE invocation_key=?', invocationKey));
    }
    function assistantToolInvocations(input = {}) {
        if (input.conversationId != null) assertValid('Id', input.conversationId);
        const limit = input.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('INVALID_LIMIT');
        return all(`SELECT * FROM assistant_tool_invocations ${input.conversationId ? 'WHERE conversation_id=?' : ''}
            ORDER BY created_at,invocation_key LIMIT ?`, ...(input.conversationId ? [input.conversationId, limit] : [limit]))
            .map(assistantToolInvocationFromRow);
    }
    function recordAssistantToolInvocation(input) {
        assertValid('AssistantToolAuditRecord', input);
        if (input.attemptCount !== 1) fail('INVALID_TOOL_ATTEMPT_COUNT');
        const prior = one('SELECT * FROM assistant_tool_invocations WHERE invocation_key=?', input.invocationKey);
        if (prior) {
            if (prior.request_fingerprint !== input.requestFingerprint || prior.actor_id !== input.actorId
                || prior.conversation_id !== input.conversationId || prior.tool_name !== input.toolName
                || prior.effect !== input.effect) fail('TOOL_IDEMPOTENCY_KEY_REUSED');
            run(`UPDATE assistant_tool_invocations SET result_fingerprint=?,status=?,attempt_count=attempt_count+1,updated_at=?
                WHERE invocation_key=?`, input.resultFingerprint, input.status, input.updatedAt, input.invocationKey);
            return { status: 'existing', invocation: assistantToolInvocation(input.invocationKey) };
        }
        run(`INSERT INTO assistant_tool_invocations(invocation_key,request_fingerprint,result_fingerprint,actor_id,
            conversation_id,tool_name,effect,status,attempt_count,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        input.invocationKey, input.requestFingerprint, input.resultFingerprint, input.actorId, input.conversationId,
        input.toolName, input.effect, input.status, input.attemptCount, input.createdAt, input.updatedAt);
        return { status: 'created', invocation: assistantToolInvocation(input.invocationKey) };
    }

    return { assistantToolInvocation, assistantToolInvocations, recordAssistantToolInvocation };
}

module.exports = { createAssistantToolStore };