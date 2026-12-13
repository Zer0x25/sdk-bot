// @ts-check
'use strict';

// Lectura de estado/operaciones de control (dominio extraído de worker.js).
//
// Recibe helpers SQL, validación, el mapper `controlStateFromRow` y `lookup` por
// inyección para no acoplarse a la variable `db` ni a la identidad del worker.

function createControlQuery(deps) {
    const { assertValid, one, all, fail, controlStateFromRow, lookup } = deps;

    function controlState(conversationId) {
        assertValid('Id', conversationId);
        const row = one('SELECT * FROM conversations WHERE id=?', conversationId);
        return row ? controlStateFromRow(row) : null;
    }
    function controlOperationFromRow(row) {
        if (!row) return null;
        return { id: row.id, conversationId: row.conversation_id, actorId: row.actor_id, type: row.type,
            status: row.status, controlVersion: row.control_version,
            uncertainMessageIds: JSON.parse(row.uncertain_message_ids), createdAt: row.created_at,
            completedAt: row.completed_at };
    }
    function controlOperation(operationId) {
        assertValid('Id', operationId);
        return controlOperationFromRow(one('SELECT * FROM control_operations WHERE id=?', operationId));
    }
    function pendingControlOperations() {
        return all("SELECT * FROM control_operations WHERE status='taking_control' ORDER BY created_at,id")
            .map(controlOperationFromRow);
    }
    function controlTargets(input) {
        if (!input || !['whatsapp','telegram'].includes(input.channel) || !Array.isArray(input.candidates)
            || !input.candidates.length || input.candidates.length > 512) fail('INVALID_CONTROL_TARGET');
        if (input.accountId !== undefined && input.accountId !== null) assertValid('Id', input.accountId);
        const ids = new Set();
        for (const candidate of input.candidates) {
            assertValid('IdentityKey', candidate);
            if (candidate.channel !== input.channel || (input.accountId && candidate.accountId !== input.accountId)) fail('INVALID_CONTROL_TARGET');
            const row = lookup(candidate);
            if (row) ids.add(row.conversation_id);
        }
        return [...ids].sort().map(conversationId => {
            const row = one('SELECT c.id AS conversation_id,c.account_id,a.channel,c.* FROM conversations c JOIN accounts a ON a.id=c.account_id WHERE c.id=?', conversationId);
            const identities = all('SELECT kind,exact_value FROM identities WHERE conversation_id=? ORDER BY kind,exact_value', conversationId)
                .map(identity => ({ kind: identity.kind, exactValue: identity.exact_value }));
            return { conversationId, accountId: row.account_id, channel: row.channel, identities, control: controlStateFromRow(row) };
        });
    }
    function controlByIdentity(identity) {
        assertValid('IdentityKey', identity);
        const found = lookup(identity);
        if (!found) return null;
        const row = one('SELECT c.id AS conversation_id,c.account_id,a.channel,c.* FROM conversations c JOIN accounts a ON a.id=c.account_id WHERE c.id=?', found.conversation_id);
        return { conversationId: found.conversation_id, accountId: row.account_id, channel: row.channel,
            control: controlStateFromRow(row) };
    }

    return {
        controlState, controlOperationFromRow, controlOperation,
        pendingControlOperations, controlTargets, controlByIdentity
    };
}

module.exports = { createControlQuery };