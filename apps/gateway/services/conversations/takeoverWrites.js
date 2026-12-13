// @ts-check
'use strict';

// Escritura de takeover/control y borrado de contexto IA (dominio extraído de
// worker.js). Recibe helpers SQL, `snapshot`, `createHash`, `randomUUID`, las
// consultas de control ya extraídas, el subdominio `resume` y `pruneRetainedEvents`
// por inyección.

function createTakeoverWrites(deps) {
    const {
        assertValid, one, run, all, fail, snapshot, createHash, randomUUID,
        controlStateFromRow, controlState, controlOperationFromRow, controlOperation,
        pendingResumeSnapshot, legacyResumeRouting, pruneRetainedEvents
    } = deps;

    function releaseControl(input) {
        assertValid('Id', input?.conversationId); assertValid('Id', input?.actorId);
        assertValid('Version', input?.expectedVersion);
        const resumePolicy = input.resumePolicy ?? 'future_only';
        if (!['future_only','process_pending'].includes(resumePolicy) || typeof input.overrideOwner !== 'boolean') fail('INVALID_RELEASE_REQUEST');
        const selectedIds = input.pendingInboundIds ?? [];
        if (!Array.isArray(selectedIds) || selectedIds.length > 100 || new Set(selectedIds).size !== selectedIds.length
            || selectedIds.some(id => typeof id !== 'string')) fail('INVALID_PENDING_RESUME_SELECTION');
        if (resumePolicy === 'process_pending') {
            if (!selectedIds.length || typeof input.selectionVersion !== 'string' || !/^[0-9a-f]{64}$/.test(input.selectionVersion)) {
                fail('INVALID_PENDING_RESUME_SELECTION');
            }
        } else if (selectedIds.length || input.selectionVersion != null) fail('INVALID_PENDING_RESUME_SELECTION');

        const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
        if (!row) return { status: 'missing' };
        const current = controlStateFromRow(row);
        if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
        if (current.ownerId && current.ownerId !== input.actorId && !input.overrideOwner) return { status: 'owner_conflict', control: current };
        if (current.automationMode !== 'human' || current.status !== 'confirmed'
            || (resumePolicy === 'process_pending' && current.lifecycle !== 'open')) {
            return { status: 'resume_unavailable', control: current };
        }
        if (resumePolicy === 'process_pending') {
            const selection = pendingResumeSnapshot(input.conversationId);
            if (selection.selectionVersion !== input.selectionVersion) return { status: 'selection_stale', control: current };
            if (selection.uncertainOutboundCount) return { status: 'resume_unavailable', control: current };
            const allowed = new Set(selection.candidates.map(item => item.messageId));
            if (selectedIds.some(id => !allowed.has(id))) return { status: 'message_not_eligible', control: current };
        }
        const changed = writeControlState({ conversationId: input.conversationId, actorId: input.actorId,
            expectedVersion: input.expectedVersion, state: { ...current, automationMode: 'ai', ownerId: null,
                status: 'confirmed', takenAt: null, handoffReason: null } });
        if (changed.status !== 'updated') return changed;
        const inboundSeq = row.inbound_seq;
        run('UPDATE conversations SET resume_after_inbound_seq=? WHERE id=?', inboundSeq, input.conversationId);
        run(`UPDATE legacy_dispatch SET status='skipped',payload='{}',resume_metadata=NULL
            WHERE status IN ('pending','waiting') AND message_id IN (
                SELECT id FROM messages WHERE conversation_id=? AND inbound_seq IS NOT NULL
                    AND (length(inbound_seq)<length(?) OR (length(inbound_seq)=length(?) AND inbound_seq<=?)))`,
        input.conversationId, inboundSeq, inboundSeq, inboundSeq);
        const resumedMessageIds = [];
        for (const messageId of selectedIds) {
            const messageRow = one(`SELECT m.payload,d.resume_metadata FROM messages m
                JOIN legacy_dispatch d ON d.message_id=m.id WHERE m.id=? AND m.conversation_id=?`,
            messageId, input.conversationId);
            if (!messageRow) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
            const payload = legacyResumeRouting(JSON.parse(messageRow.payload), input.conversationId, messageRow.resume_metadata);
            const scheduled = run(`UPDATE legacy_dispatch SET status='pending',payload=?,attempts=0,last_error=NULL,dispatched_at=NULL
                WHERE message_id=? AND status='dispatched'`, payload, messageId);
            if (scheduled.changes !== 1) fail('PENDING_RESUME_MESSAGE_NOT_ELIGIBLE');
            resumedMessageIds.push(messageId);
        }
        return { status: 'updated', control: changed.control, event: changed.event, resumedMessageIds };
    }
    function clearAIContext(input) {
        assertValid('Id', input?.conversationId);
        assertValid('Id', input?.actorId);
        assertValid('Version', input?.expectedContextVersion);
        const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
        if (!row) return { status: 'missing' };
        const current = controlStateFromRow(row);
        if (input.expectedContextVersion !== current.contextVersion) return { status: 'conflict', control: current };
        const boundary = one(`SELECT archive_seq,id FROM messages WHERE conversation_id=?
            ORDER BY length(archive_seq) DESC,archive_seq DESC LIMIT 1`, input.conversationId);
        const contextVersion = String(BigInt(current.contextVersion) + 1n);
        const aggregateVersion = String(BigInt(row.aggregate_version) + 1n);
        const now = new Date().toISOString();
        run(`UPDATE conversations SET context_version=?,context_through_seq=?,aggregate_version=?
            WHERE id=? AND context_version=?`, contextVersion, boundary?.archive_seq ?? one('SELECT value FROM message_sequence WHERE id=1').value,
        aggregateVersion, input.conversationId, current.contextVersion);
        const cursor = snapshot();
        cursor.seq = String(BigInt(cursor.seq) + 1n);
        const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'conversation.updated', occurredAt: now,
            data: { conversationId: input.conversationId, aggregateVersion } });
        run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,?,?)',
            cursor.seq, input.conversationId, null, now, input.actorId, JSON.stringify(event));
        run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
        pruneRetainedEvents();
        return { status: 'updated', contextVersion, throughMessageId: boundary?.id ?? null, event };
    }
    function writeControlState(input) {
        assertValid('Id', input?.conversationId);
        assertValid('Id', input?.actorId);
        assertValid('Version', input?.expectedVersion);
        if (!input.state || typeof input.state !== 'object' || Array.isArray(input.state)) fail('INVALID_CONTROL_STATE');
        const row = one('SELECT * FROM conversations WHERE id=?', input.conversationId);
        if (!row) return { status: 'missing' };
        const current = controlStateFromRow(row);
        if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
        const nextState = input.state;
        if (current.automationMode === 'human'
            && (nextState.automationMode !== 'human' || nextState.lifecycle !== 'open' || nextState.ownerId !== current.ownerId)
            && one("SELECT id FROM outbound_intents WHERE conversation_id=? AND source='human' AND state='sending' LIMIT 1", input.conversationId)) {
            return { status: 'human_send_in_flight', control: current };
        }
        const nextVersion = String(BigInt(current.controlVersion) + 1n);
        const state = { ...input.state };
        for (const key of ['profileKey','requiresReview','reviewReasons']) {
            if (state[key] === undefined) state[key] = current[key];
        }
        const profileChanged = state.profileKey !== current.profileKey;
        const next = { ...state, controlVersion: nextVersion,
            contextVersion: profileChanged ? String(BigInt(current.contextVersion) + 1n) : current.contextVersion };
        assertValid('ConversationControl', next);
        const keys = ['accessPolicy','automationMode','lifecycle','ownerId','status','takenAt','handoffReason',
            'profileKey','requiresReview','reviewReasons'];
        if (keys.every(key => Array.isArray(next[key]) && Array.isArray(current[key])
            ? next[key].length === current[key].length && next[key].every((value, index) => value === current[key][index])
            : next[key] === current[key])) return { status: 'unchanged', control: current };
        const aggregate = String(BigInt(row.aggregate_version) + 1n);
        const now = new Date().toISOString();
        run(`UPDATE conversations SET access_policy=?,automation_mode=?,lifecycle=?,owner_id=?,control_version=?,context_version=?,
            control_status=?,taken_at=?,handoff_reason=?,profile_key=?,requires_review=?,control_review_reason=?,aggregate_version=? WHERE id=? AND control_version=?`,
        next.accessPolicy, next.automationMode, next.lifecycle, next.ownerId, next.controlVersion,
        next.contextVersion, next.status, next.takenAt, next.handoffReason, next.profileKey,
        next.requiresReview ? 1 : 0, next.reviewReasons.length ? [...new Set(next.reviewReasons)].sort().join(',') : null,
        aggregate, input.conversationId, current.controlVersion);
        const cursor = snapshot();
        cursor.seq = String(BigInt(cursor.seq) + 1n);
        const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'control.changed', occurredAt: now,
            data: { conversationId: input.conversationId, aggregateVersion: aggregate, controlVersion: nextVersion } });
        run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,?,?,?,?)',
            cursor.seq, input.conversationId, null, now, input.actorId, JSON.stringify(event));
        run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
        pruneRetainedEvents();
        return { status: 'updated', control: next, event };
    }
    function appendOperationEvent(operation, aggregateVersion, now) {
        const cursor = snapshot();
        cursor.seq = String(BigInt(cursor.seq) + 1n);
        const event = assertValid('Event', { schemaVersion: 1, cursor, type: 'operation.updated', occurredAt: now,
            data: { conversationId: operation.conversationId, operationId: operation.id, aggregateVersion } });
        run('INSERT INTO events(seq,conversation_id,message_id,created_at,actor_id,payload) VALUES(?,?,NULL,?,?,?)',
            cursor.seq, operation.conversationId, now, operation.actorId, JSON.stringify(event));
        run('UPDATE archive_meta SET seq=? WHERE id=1', cursor.seq);
        return event;
    }
    function beginControlTakeover(input) {
        assertValid('Id', input?.conversationId); assertValid('Id', input?.actorId); assertValid('Version', input?.expectedVersion);
        if (typeof input?.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) fail('INVALID_IDEMPOTENCY_KEY');
        if (typeof input?.overrideOwner !== 'boolean') fail('INVALID_OVERRIDE_OWNER');
        const fingerprint = createHash('sha256').update(JSON.stringify({ actorId: input.actorId,
            conversationId: input.conversationId, expectedVersion: input.expectedVersion,
            overrideOwner: input.overrideOwner })).digest('hex');
        const prior = one('SELECT * FROM control_operations WHERE idempotency_key=?', input.idempotencyKey);
        if (prior) {
            if (prior.request_fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED');
            return { status: 'existing', operation: controlOperationFromRow(prior), control: controlState(input.conversationId) };
        }
        const current = controlState(input.conversationId);
        if (!current) return { status: 'missing' };
        if (input.expectedVersion !== current.controlVersion) return { status: 'conflict', control: current };
        if (current.ownerId && current.ownerId !== input.actorId && !input.overrideOwner) return { status: 'owner_conflict', control: current };
        const now = new Date().toISOString();
        const opId = randomUUID();
        const result = writeControlState({ conversationId: input.conversationId, actorId: input.actorId,
            expectedVersion: input.expectedVersion, state: { ...current, automationMode: 'human', ownerId: input.actorId,
                status: 'taking_control', takenAt: current.takenAt || now, handoffReason: 'operator' } });
        if (result.status === 'human_send_in_flight') return { status: 'send_in_flight', control: current };
        if (result.status !== 'updated') return result;
        run(`INSERT INTO control_operations(id,conversation_id,actor_id,type,status,control_version,uncertain_message_ids,
            idempotency_key,request_fingerprint,created_at,completed_at) VALUES(?,?,?,'takeover','taking_control',?,'[]',?,?,?,NULL)`,
            opId, input.conversationId, input.actorId, result.control.controlVersion, input.idempotencyKey, fingerprint, now);
        const operation = controlOperation(opId);
        const operationEvent = appendOperationEvent(operation, String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', input.conversationId).aggregate_version)), now);
        return { status: 'started', operation, control: result.control, events: [result.event, operationEvent] };
    }
    function completeControlTakeover(input) {
        assertValid('Id', input?.operationId);
        const ids = input.uncertainMessageIds ?? [];
        if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) fail('INVALID_OPERATION_MESSAGES');
        const row = one('SELECT * FROM control_operations WHERE id=?', input.operationId);
        if (!row) return { status: 'missing' };
        const before = controlOperationFromRow(row);
        if (before.status === 'completed') return { status: 'unchanged', operation: before, control: controlState(row.conversation_id) };
        const control = controlState(row.conversation_id);
        if (!control || control.status !== 'taking_control' || control.controlVersion !== row.control_version) fail('CONTROL_OPERATION_CONFLICT');
        const changed = writeControlState({ conversationId: row.conversation_id, actorId: row.actor_id,
            expectedVersion: control.controlVersion, state: { ...control, status: 'confirmed' } });
        if (changed.status !== 'updated') fail('CONTROL_OPERATION_CONFLICT');
        const now = new Date().toISOString();
        const inFlightOutbounds = all("SELECT id FROM outbound_intents WHERE conversation_id=? AND state IN ('sending','delivery_unknown')",
            row.conversation_id).map(item => item.id);
        run("UPDATE control_operations SET status='completed',control_version=?,uncertain_message_ids=?,completed_at=? WHERE id=? AND status='taking_control'",
            changed.control.controlVersion, JSON.stringify([...new Set([...ids, ...inFlightOutbounds])]), now, row.id);
        const operation = controlOperation(row.id);
        const operationEvent = appendOperationEvent(operation,
            String(BigInt(one('SELECT aggregate_version FROM conversations WHERE id=?', row.conversation_id).aggregate_version)), now);
        return { status: 'completed', operation, control: changed.control, events: [changed.event, operationEvent] };
    }

    return { releaseControl, clearAIContext, writeControlState, beginControlTakeover, completeControlTakeover };
}

module.exports = { createTakeoverWrites };