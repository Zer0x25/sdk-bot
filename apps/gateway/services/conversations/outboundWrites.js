// @ts-check
'use strict';

// Escritura de intents de salida (dominio extraído de worker.js).
//
// Recibe helpers SQL, `stable`, `createHash`, `randomUUID`, las consultas ya
// extraídas (outboundIntentFromRow/outboundIntent), el estado de control
// (controlAuthority/controlState/controlPolicy) y los efectos del core
// (lookup/ingest/appendMessageEvent) por inyección.

function createOutboundWrites(deps) {
    const {
        assertValid, one, run, fail, stable, createHash, randomUUID,
        outboundIntentFromRow, outboundIntent, controlAuthority, controlState, controlPolicy,
        lookup, ingest, appendMessageEvent, maxIntentAgeMs
    } = deps;

    function normalizeOutboundPolicy(input) {
        if (input.policy == null) return null;
        if (!input.policy || typeof input.policy !== 'object' || Array.isArray(input.policy)) fail('INVALID_OUTBOUND_POLICY');
        const policy = JSON.parse(stable(input.policy));
        if (policy.handledMessageIds !== undefined) {
            if (input.source !== 'ai' || !Array.isArray(policy.handledMessageIds)
                || !policy.handledMessageIds.length || policy.handledMessageIds.length > 200
                || !input.conversationId) fail('INVALID_HANDLED_MESSAGE_IDS');
            let through = 0n;
            for (const messageId of new Set(policy.handledMessageIds)) {
                assertValid('Id', messageId);
                const message = one(`SELECT inbound_seq,source,payload FROM messages WHERE id=? AND conversation_id=?`,
                    messageId, input.conversationId);
                if (!message || message.source !== 'live' || message.inbound_seq == null
                    || JSON.parse(message.payload).direction !== 'inbound') fail('INVALID_HANDLED_MESSAGE_IDS');
                if (BigInt(message.inbound_seq) > through) through = BigInt(message.inbound_seq);
            }
            if (new Set(policy.handledMessageIds).size !== policy.handledMessageIds.length) fail('INVALID_HANDLED_MESSAGE_IDS');
            delete policy.handledMessageIds;
            policy.handledThroughInboundSeq = String(through);
        }
        if (policy.handledThroughInboundSeq !== undefined) {
            if (!['ai','human'].includes(input.source) || !input.conversationId) fail('INVALID_HANDLED_SEQUENCE');
            assertValid('Sequence', policy.handledThroughInboundSeq);
            const conversation = one('SELECT inbound_seq FROM conversations WHERE id=?', input.conversationId);
            if (!conversation || BigInt(policy.handledThroughInboundSeq) > BigInt(conversation.inbound_seq)) fail('INVALID_HANDLED_SEQUENCE');
        }
        return policy;
    }
    function markInboundHandled(intent) {
        const through = intent.policy?.handledThroughInboundSeq;
        if (through === undefined || !intent.conversationId) return;
        const row = one('SELECT inbound_seq,handled_inbound_seq FROM conversations WHERE id=?', intent.conversationId);
        if (!row || BigInt(through) > BigInt(row.inbound_seq)) fail('INVALID_HANDLED_SEQUENCE');
        if (BigInt(through) > BigInt(row.handled_inbound_seq)) {
            run('UPDATE conversations SET handled_inbound_seq=? WHERE id=?', through, intent.conversationId);
        }
    }
    function beginOutboundIntent(input) {
        if (!input || !['whatsapp','telegram'].includes(input.channel)) fail('INVALID_OUTBOUND_CHANNEL');
        if (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey.length || input.idempotencyKey.length > 256) fail('INVALID_IDEMPOTENCY_KEY');
        if (typeof input.destination !== 'string' || !input.destination.length || input.destination.length > 512) fail('INVALID_OUTBOUND_DESTINATION');
        if (!['human','ai','notice','campaign','command','system'].includes(input.source)) fail('INVALID_OUTBOUND_SOURCE');
        assertValid('Id', input.actorId);
        if (input.accountId != null) {
            assertValid('Id', input.accountId);
            if (!one('SELECT id FROM accounts WHERE id=? AND channel=?', input.accountId, input.channel)) fail('OUTBOUND_ACCOUNT_MISMATCH');
        }
        if (input.conversationId != null) {
            assertValid('Id', input.conversationId);
            if (!one('SELECT id FROM conversations WHERE id=?', input.conversationId)) fail('OUTBOUND_CONVERSATION_MISSING');
        }
        if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) fail('INVALID_OUTBOUND_PAYLOAD');
        const payload = stable(input.payload);
        const controlSnapshot = input.controlSnapshot == null ? null : stable(input.controlSnapshot);
        const normalizedPolicy = normalizeOutboundPolicy(input);
        const policy = normalizedPolicy == null ? null : stable(normalizedPolicy);
        if (Buffer.byteLength(payload) > 8 * 1024 * 1024 || (controlSnapshot && Buffer.byteLength(controlSnapshot) > 4096)
            || (policy && Buffer.byteLength(policy) > 4096)) fail('OUTBOUND_PAYLOAD_TOO_LARGE');
        if (input.controlSnapshot != null) {
            if (!input.controlSnapshot || typeof input.controlSnapshot !== 'object' || Array.isArray(input.controlSnapshot)) fail('INVALID_CONTROL_SNAPSHOT');
            assertValid('Id', input.controlSnapshot.conversationId); assertValid('Version', input.controlSnapshot.controlVersion);
            assertValid('Version', input.controlSnapshot.contextVersion); assertValid('Version', input.controlSnapshot.policyVersion);
            if (input.conversationId && input.conversationId !== input.controlSnapshot.conversationId) fail('OUTBOUND_CONVERSATION_MISMATCH');
        }
        const fingerprint = createHash('sha256').update(stable({ accountId: input.accountId ?? null,
            actorId: input.actorId, channel: input.channel, controlSnapshot: input.controlSnapshot ?? null,
            conversationId: input.conversationId ?? null, destination: input.destination, payload: input.payload,
            policy: normalizedPolicy ?? null, source: input.source })).digest('hex');
        const payloadFingerprint = createHash('sha256').update(payload).digest('hex');
        const prior = one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
        if (prior) {
            if (prior.request_fingerprint !== fingerprint) fail('OUTBOUND_IDEMPOTENCY_CONFLICT');
            return { status: 'existing', intent: outboundIntentFromRow(prior) };
        }
        const now = new Date().toISOString(), id = randomUUID();
        run(`INSERT INTO outbound_intents(id,idempotency_key,request_fingerprint,account_id,conversation_id,channel,destination,
            actor_id,source,payload,payload_fingerprint,control_snapshot,policy,state,provider_message_id,provider_result,error_code,
            reconciliation_note,reconciled_by,reconciled_at,created_at,updated_at,sending_at,completed_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'intent',NULL,NULL,NULL,NULL,NULL,NULL,?,?,NULL,NULL)`,
        id, input.idempotencyKey, fingerprint, input.accountId ?? null, input.conversationId ?? input.controlSnapshot?.conversationId ?? null,
        input.channel, input.destination, input.actorId, input.source, payload, payloadFingerprint, controlSnapshot, policy, now, now);
        return { status: 'created', intent: outboundIntent(input.idempotencyKey) };
    }
    function claimOutboundIntent(input) {
        const current = outboundIntent(input?.idempotencyKey);
        if (!current) fail('OUTBOUND_INTENT_MISSING');
        if (current.state !== 'intent') return { status: current.state, intent: current };
        if (Date.parse(current.createdAt) < Date.now() - maxIntentAgeMs) {
            const now = new Date().toISOString();
            run(`UPDATE outbound_intents SET state='rejected',error_code='OUTBOUND_INTENT_EXPIRED',updated_at=?,completed_at=?
                WHERE idempotency_key=? AND state='intent'`, now, now, input.idempotencyKey);
            const expired = outboundIntent(input.idempotencyKey);
            return { status: 'rejected', errorCode: 'OUTBOUND_INTENT_EXPIRED', intent: expired };
        }
        if (current.source === 'ai') {
            const authority = controlAuthority();
            const adminSelfIntent = current.policy?.scope === 'admin_self_chat' && !current.controlSnapshot;
            if (authority.mode === 'sqlite' && !adminSelfIntent) {
                const expected = current.controlSnapshot;
                const control = current.conversationId ? controlState(current.conversationId) : null;
                const policy = controlPolicy();
                const eligible = control && !control.requiresReview && !policy.requiresReview && control.lifecycle === 'open'
                    && control.status === 'confirmed' && control.automationMode === 'ai'
                    && (control.accessPolicy === 'allowed' || (control.accessPolicy === 'neutral' && policy.globalMode === 'allowed_all'));
                if (!authority.serviceReady || !expected || expected.conversationId !== current.conversationId
                    || expected.controlVersion !== control?.controlVersion || expected.contextVersion !== control?.contextVersion
                    || expected.policyVersion !== policy.policyVersion || !eligible) {
                    const now = new Date().toISOString();
                    run("UPDATE outbound_intents SET state='rejected',error_code='OUTBOUND_CONTROL_STALE',updated_at=?,completed_at=? WHERE idempotency_key=? AND state='intent'",
                        now, now, input.idempotencyKey);
                    return { status: 'rejected', errorCode: 'OUTBOUND_CONTROL_STALE', intent: outboundIntent(input.idempotencyKey) };
                }
            }
        }
        if (current.source === 'human') {
            const authority = controlAuthority();
            const expected = current.controlSnapshot;
            const control = current.conversationId ? controlState(current.conversationId) : null;
            const policy = controlPolicy();
            const ownerAllowed = Boolean(control?.ownerId && control.ownerId === current.actorId);
            const eligible = control && !control.requiresReview && !policy.requiresReview && control.lifecycle === 'open'
                && control.status === 'confirmed' && control.automationMode === 'human' && control.accessPolicy !== 'ignored'
                && ownerAllowed;
            /** @type {any} */
            let rejection = null;
            if (control && !ownerAllowed) rejection = 'OUTBOUND_CONTROL_OWNER_CONFLICT';
            else if (!authority.serviceReady || authority.mode !== 'sqlite' || !expected
                || expected.conversationId !== current.conversationId || expected.controlVersion !== control?.controlVersion
                || expected.contextVersion !== control?.contextVersion || expected.policyVersion !== policy.policyVersion || !eligible) {
                rejection = 'OUTBOUND_CONTROL_STALE';
            }
            if (rejection) {
                const now = new Date().toISOString();
                run("UPDATE outbound_intents SET state='rejected',error_code=?,updated_at=?,completed_at=? WHERE idempotency_key=? AND state='intent'",
                    rejection, now, now, input.idempotencyKey);
                return { status: 'rejected', errorCode: rejection, intent: outboundIntent(input.idempotencyKey) };
            }
        }
        const now = new Date().toISOString();
        const changed = run("UPDATE outbound_intents SET state='sending',updated_at=?,sending_at=? WHERE idempotency_key=? AND state='intent'",
            now, now, input.idempotencyKey).changes;
        return changed ? { status: 'claimed', intent: outboundIntent(input.idempotencyKey) }
            : { status: outboundIntent(input.idempotencyKey)?.state || 'missing', intent: outboundIntent(input.idempotencyKey) };
    }
    function finishOutboundIntent(input) {
        if (!input || typeof input.idempotencyKey !== 'string') fail('INVALID_IDEMPOTENCY_KEY');
        if (!['accepted','rejected','delivery_unknown'].includes(input.state)) fail('INVALID_OUTBOUND_STATE');
        const row = one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey);
        if (!row) fail('OUTBOUND_INTENT_MISSING');
        if (row.state !== 'sending') {
            if (row.state === input.state) return outboundIntentFromRow(row);
            fail('OUTBOUND_STATE_CONFLICT');
        }
        const providerResult = input.providerResult == null ? null : stable(input.providerResult);
        if (providerResult && Buffer.byteLength(providerResult) > 64 * 1024) fail('OUTBOUND_RESULT_TOO_LARGE');
        const providerMessageId = input.providerMessageId == null ? null : String(input.providerMessageId);
        if (providerMessageId && providerMessageId.length > 256) fail('INVALID_PROVIDER_MESSAGE_ID');
        const errorCode = input.errorCode == null ? null : String(input.errorCode).slice(0, 80);
        const now = new Date().toISOString();
        run(`UPDATE outbound_intents SET state=?,provider_message_id=?,provider_result=?,error_code=?,updated_at=?,completed_at=? WHERE id=? AND state='sending'`,
            input.state, providerMessageId, providerResult, errorCode, now, now, row.id);
        const updated = outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE id=?', row.id));
        if (input.state === 'accepted' && updated.source === 'human') materializeHumanOutbound(updated, providerMessageId, now);
        if (input.state === 'accepted' && ['human','ai'].includes(updated.source)) markInboundHandled(updated);
        return updated;
    }
    function materializeHumanOutbound(intent, providerMessageId, now) {
        const clientMessageId = intent.policy?.clientMessageId;
        if (!providerMessageId || typeof clientMessageId !== 'string') fail('OUTBOUND_MESSAGE_CORRELATION_REQUIRED');
        assertValid('Id', clientMessageId);
        materializeConversationOutbound(intent, providerMessageId, now, 'operator', 'panel', clientMessageId);
    }
    function materializeAutomationOutbound(intent, providerMessageId, now) {
        materializeConversationOutbound(intent, providerMessageId, now, 'ai', 'automation', null);
    }
    function materializeConversationOutbound(intent, providerMessageId, now, authorKind, source, clientMessageId) {
        assertValid('ProviderMessageId', providerMessageId);
        const kind = intent.channel === 'telegram' ? 'telegram_chat_id'
            : intent.destination.endsWith('@lid') ? 'whatsapp_lid' : 'whatsapp_jid';
        const identityKey = { accountId: intent.accountId, channel: intent.channel, kind, exactValue: intent.destination };
        const identity = lookup(identityKey);
        if (!identity || identity.conversation_id !== intent.conversationId) fail('OUTBOUND_IDENTITY_MISMATCH');
        const fingerprint = one('SELECT message_id FROM fingerprints WHERE account_id=? AND canonical_id=? AND provider_id=?',
            intent.accountId, identity.canonical_id, providerMessageId);
        if (fingerprint) {
            const stored = one('SELECT payload FROM messages WHERE id=? AND conversation_id=?', fingerprint.message_id, intent.conversationId);
            if (!stored) fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
            const message = JSON.parse(stored.payload);
            const text = intent.payload?.text;
            if (message.direction !== 'outbound' || message.content?.type !== 'text' || message.content.text !== text) {
                fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
            }
            const next = { ...message, clientMessageId, authorKind, actorId: intent.actorId, source };
            assertValid('Message', next);
            if (JSON.stringify(next) !== JSON.stringify(message)) {
                const conversation = one('SELECT aggregate_version FROM conversations WHERE id=?', intent.conversationId);
                const aggregate = String(BigInt(conversation.aggregate_version) + 1n);
                run('UPDATE messages SET source=?,payload=? WHERE id=?', next.source, JSON.stringify(next), next.id);
                run('UPDATE conversations SET aggregate_version=? WHERE id=?', aggregate, intent.conversationId);
                appendMessageEvent(next, aggregate, 'message.updated', now);
            }
            return;
        }
        if (typeof intent.payload?.text !== 'string') fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
        const result = ingest({ identity: identityKey, providerMessageId, source, direction: 'outbound',
            authorKind, actorId: intent.actorId, clientMessageId, occurredAt: now,
            content: { type: 'text', text: intent.payload.text } });
        if (result.status === 'quarantined') fail('OUTBOUND_ARCHIVE_RECONCILIATION_FAILED');
    }
    function reconcileOutboundIntent(input) {
        if (!input || typeof input.idempotencyKey !== 'string') fail('INVALID_IDEMPOTENCY_KEY');
        return reconcileOutboundIntentRow(one('SELECT * FROM outbound_intents WHERE idempotency_key=?', input.idempotencyKey), input);
    }
    function reconcileConversationOutboundIntent(input) {
        assertValid('Id', input?.conversationId); assertValid('Id', input?.intentId);
        const row = one('SELECT * FROM outbound_intents WHERE id=? AND conversation_id=?', input.intentId, input.conversationId);
        if (row && !['human','ai'].includes(row.source)) fail('OUTBOUND_INTENT_NOT_RECONCILABLE');
        return reconcileOutboundIntentRow(row, { ...input, idempotencyKey: row?.idempotency_key }, true);
    }
    function reconcileOutboundIntentRow(row, input, requireConversation = false) {
        assertValid('Id', input.actorId);
        if (!['accepted','rejected'].includes(input.state)) fail('INVALID_RECONCILIATION_STATE');
        if (typeof input.note !== 'string' || !input.note.trim() || input.note.length > 500) fail('RECONCILIATION_NOTE_REQUIRED');
        if (!row) fail('OUTBOUND_INTENT_MISSING');
        if (row.state !== 'delivery_unknown') {
            if (row.state === input.state) {
                if (requireConversation && !row.reconciled_at) fail('OUTBOUND_RECONCILIATION_CONFLICT');
                if (input.state === 'accepted' && input.providerMessageId != null
                    && row.provider_message_id !== input.providerMessageId) fail('OUTBOUND_RECONCILIATION_CONFLICT');
                return { status: 'existing', intent: outboundIntentFromRow(row) };
            }
            fail('OUTBOUND_RECONCILIATION_CONFLICT');
        }
        if (requireConversation && (!row.conversation_id || !['human','ai'].includes(row.source))) {
            fail('OUTBOUND_INTENT_NOT_RECONCILABLE');
        }
        if (requireConversation && input.state === 'rejected' && input.providerMessageId != null) {
            fail('INVALID_RECONCILIATION_PROVIDER_ID');
        }
        const now = new Date().toISOString();
        const original = outboundIntentFromRow(row);
        const providerMessageId = input.providerMessageId ?? null;
        if (input.state === 'accepted' && original.conversationId && ['human','ai'].includes(original.source)) {
            if (!providerMessageId) fail('OUTBOUND_MESSAGE_CORRELATION_REQUIRED');
            assertValid('ProviderMessageId', providerMessageId);
            if (!original.resultExpired) {
                if (original.source === 'human') materializeHumanOutbound(original, providerMessageId, now);
                else materializeAutomationOutbound(original, providerMessageId, now);
            }
        }
        run(`UPDATE outbound_intents SET state=?,provider_message_id=?,error_code=NULL,reconciliation_note=?,reconciled_by=?,
            reconciled_at=?,updated_at=?,completed_at=? WHERE id=? AND state='delivery_unknown'`,
            input.state, providerMessageId,
            input.note.trim(), input.actorId, now, now, now, row.id);
        const intent = outboundIntentFromRow(one('SELECT * FROM outbound_intents WHERE id=?', row.id));
        if (input.state === 'accepted' && ['human','ai'].includes(intent.source)) markInboundHandled(intent);
        return { status: 'reconciled', intent };
    }

    return { beginOutboundIntent, claimOutboundIntent, finishOutboundIntent, reconcileOutboundIntent, reconcileConversationOutboundIntent };
}

module.exports = { createOutboundWrites };