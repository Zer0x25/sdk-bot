// @ts-check
'use strict';

// Contexto de IA de un hilo (dominio extraído de worker.js).
//
// Solo lectura; recibe helpers SQL y validación por inyección para no acoplarse
// a la variable `db` del worker.

function createAiContext(deps) {
    const { assertValid, one, all, fail } = deps;

    function aiContext(input) {
        assertValid('Id', input?.conversationId);
        if (input.expectedContextVersion !== undefined) assertValid('Version', input.expectedContextVersion);
        const conversation = one(`SELECT context_version,context_through_seq,contact_id,account_id
            FROM conversations WHERE id=?`, input.conversationId);
        if (!conversation) return null;
        if (input.expectedContextVersion && input.expectedContextVersion !== conversation.context_version) fail('AI_CONTEXT_VERSION_STALE');
        const limit = input.limit ?? 300;
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
        const exclusions = input.excludeMessageIds ?? [];
        if (!Array.isArray(exclusions) || exclusions.length > 200) fail('INVALID_AI_CONTEXT_EXCLUSIONS');
        exclusions.forEach(id => assertValid('Id', id));
        let through;
        if (input.throughMessageId !== undefined && input.throughMessageId !== null) {
            assertValid('Id', input.throughMessageId);
            through = one('SELECT id,archive_seq FROM messages WHERE id=? AND conversation_id=?',
                input.throughMessageId, input.conversationId);
            if (!through) fail('AI_CONTEXT_ANCHOR_MISSING');
        } else {
            through = one(`SELECT id,archive_seq FROM messages WHERE conversation_id=?
                ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT 1`, input.conversationId);
        }
        if (!through) return { conversationId: input.conversationId, contextVersion: conversation.context_version,
            throughMessageId: null, throughArchiveSeq: conversation.context_through_seq,
            contactId: conversation.contact_id, accountId: conversation.account_id, messages: [] };
        const boundary = conversation.context_through_seq;
        const rows = all(`SELECT id,payload,archive_seq FROM messages WHERE conversation_id=?
            AND (length(archive_seq)>length(?) OR (length(archive_seq)=length(?) AND archive_seq>?))
            AND (length(archive_seq)<length(?) OR (length(archive_seq)=length(?) AND archive_seq<=?))
            ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT ?`,
        input.conversationId, boundary, boundary, boundary, through.archive_seq, through.archive_seq, through.archive_seq, limit).reverse();
        const messages = rows.map(row => ({ ...JSON.parse(row.payload), archiveSeq: row.archive_seq }));
        const providerIds = [...new Set(messages.map(message => message.providerMessageId).filter(Boolean))];
        const outbound = new Map();
        if (providerIds.length) {
            const placeholders = providerIds.map(() => '?').join(',');
            for (const intent of all(`SELECT provider_message_id,source,state,control_snapshot,policy FROM outbound_intents
                WHERE conversation_id=? AND provider_message_id IN (${placeholders})`, input.conversationId, ...providerIds)) {
                outbound.set(intent.provider_message_id, { source: intent.source, state: intent.state,
                    controlSnapshot: intent.control_snapshot ? JSON.parse(intent.control_snapshot) : null,
                    policy: intent.policy ? JSON.parse(intent.policy) : null });
            }
        }
        const excluded = new Set(exclusions);
        const contextual = [];
        for (const message of messages) {
            if (excluded.has(message.id)) continue;
            if (message.direction === 'outbound' && message.authorKind === 'external_self') {
                const intent = outbound.get(message.providerMessageId);
                // Only durable provider acceptance proves an outbound author. An
                // ambiguous echo stays in the archive but cannot become AI context.
                if (!intent || intent.state !== 'accepted') continue;
                if (input.excludeGenerationId && intent.policy?.generationId === input.excludeGenerationId) continue;
                if (intent.source === 'ai') {
                    if (intent.controlSnapshot?.contextVersion !== conversation.context_version) continue;
                    message.authorKind = 'ai';
                } else if (intent.source === 'human') message.authorKind = 'operator';
            }
            contextual.push(message);
        }
        return { conversationId: input.conversationId, contactId: conversation.contact_id,
            accountId: conversation.account_id, contextVersion: conversation.context_version,
            throughMessageId: through.id, throughArchiveSeq: through.archive_seq, messages: contextual };
    }

    return { aiContext };
}

module.exports = { createAiContext };