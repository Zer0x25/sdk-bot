process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const ChannelAdapter = require('../core/ChannelAdapter');
const { createArchive } = require('../services/conversations');
const { state } = require('../config');

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-outbound-'));
    const dbPath = path.join(dir, 'archive.db');
    let archive = createArchive({ path: dbPath });
    await archive.ready;
    const account = await archive.registerAccount({ channel: 'telegram', providerKey: 'outbound-fixture' });
    t.after(async () => { await archive.close().catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); });
    return { dbPath, account, get archive() { return archive; }, reopen: async () => {
        await archive.close(); archive = createArchive({ path: dbPath }); await archive.ready; return archive;
    } };
}

class FakeAdapter extends ChannelAdapter {
    constructor(archive, accountId, rawSend) {
        super('telegram'); this.archive = archive; this.accountId = accountId;
        this.rawSend = rawSend; this.calls = 0;
    }
    async sendMessageRaw(jid, text) {
        this.calls += 1;
        return this.rawSend ? this.rawSend(jid, text) : { ok: true, result: { message_id: 42 } };
    }
}

test('SendMessage persists intent first, replays accepted output locally, and rejects key reuse with another payload', async t => {
    const f = await fixture(t); let observedState;
    const adapter = new FakeAdapter(f.archive, f.account.id, async () => {
        observedState = (await f.archive.outboundIntent('notify:stable-1')).state;
        return { ok: true, result: { message_id: 42 } };
    });
    const options = { source: 'notice', idempotencyKey: 'notify:stable-1' };
    const first = await adapter.sendMessage('telegram:99', 'aviso', options);
    assert.equal(observedState, 'sending');
    assert.equal(first._outbox.state, 'accepted');
    assert.equal(first._outbox.replayed, false);

    const replay = await adapter.sendMessage('telegram:99', 'aviso', options);
    assert.equal(replay._outbox.state, 'accepted');
    assert.equal(replay._outbox.replayed, true);
    assert.equal(replay.result.message_id, 42);
    assert.equal(adapter.calls, 1);
    await assert.rejects(adapter.sendMessage('telegram:99', 'otro aviso', options), { code: 'OUTBOUND_IDEMPOTENCY_CONFLICT' });
    assert.equal(adapter.calls, 1);
});

test('terminal outbox content expires at 90 days while its idempotency tombstone lasts 180 days', async t => {
    const f = await fixture(t);
    const adapter = new FakeAdapter(f.archive, f.account.id);
    const options = { source: 'notice', idempotencyKey: 'notify:retention-accepted' };
    await adapter.sendMessage('telegram:99', 'aviso retenido', options);
    const intent = await f.archive.outboundIntent(options.idempotencyKey);
    const before = await f.archive.recoveryCheckpoint();
    const day90 = new Date(Date.parse(intent.createdAt) + 90 * 86400000 + 1).toISOString();
    const redaction = await f.archive.purge({ now: day90, limit: 500 });
    assert.equal(redaction.outboundRedacted, 1);
    assert.equal(redaction.outboundDeleted, 0);
    const retained = await f.archive.outboundIntent(options.idempotencyKey);
    assert.equal(retained.resultExpired, true);
    assert.deepEqual(retained.payload, {});
    assert.equal(retained.destination, '[redacted]');
    assert.equal(retained.providerResult, null);
    assert.equal(await f.archive.outboundIntentMatchesPayload({ idempotencyKey: options.idempotencyKey,
        payload: { text: 'aviso retenido', options: {} } }), true);
    assert.equal(await f.archive.outboundIntentMatchesPayload({ idempotencyKey: options.idempotencyKey,
        payload: { text: 'otro aviso', options: {} } }), false);
    const after = await f.archive.recoveryCheckpoint();
    assert.equal(after.outboundIntentCount, before.outboundIntentCount);
    assert.notEqual(after.outboundIntentSha256, before.outboundIntentSha256);
    await assert.rejects(adapter.sendMessage('telegram:99', 'aviso retenido', options), { code: 'IDEMPOTENCY_RESULT_EXPIRED' });
    await assert.rejects(adapter.sendMessage('telegram:99', 'otro aviso', options), { code: 'OUTBOUND_IDEMPOTENCY_CONFLICT' });
    assert.equal(adapter.calls, 1);

    const day180 = new Date(Date.parse(intent.createdAt) + 180 * 86400000).toISOString();
    assert.equal((await f.archive.purge({ now: day180, limit: 500 })).outboundDeleted, 0);
    const expired = await f.archive.purge({ now: new Date(Date.parse(day180) + 1).toISOString(), limit: 500 });
    assert.equal(expired.outboundDeleted, 1);
    assert.equal(await f.archive.outboundIntent(options.idempotencyKey), null);
});

test('delivery_unknown keeps a non-redeliverable tombstone until reconciliation', async t => {
    const f = await fixture(t);
    const adapter = new FakeAdapter(f.archive, f.account.id, async () => {
        throw Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });
    });
    const options = { source: 'notice', idempotencyKey: 'notify:retention-unknown' };
    await assert.rejects(adapter.sendMessage('telegram:88', 'posible salida', options), error => error.outboundState === 'delivery_unknown');
    const intent = await f.archive.outboundIntent(options.idempotencyKey);
    const day181 = new Date(Date.parse(intent.createdAt) + 181 * 86400000).toISOString();
    const purge = await f.archive.purge({ now: day181, limit: 500 });
    assert.equal(purge.outboundRedacted, 1);
    assert.equal(purge.outboundDeleted, 0);
    const retained = await f.archive.outboundIntent(options.idempotencyKey);
    assert.equal(retained.state, 'delivery_unknown');
    assert.equal(retained.resultExpired, true);
    assert.deepEqual(retained.payload, {});
    assert.equal(retained.destination, '[redacted]');
    await assert.rejects(adapter.sendMessage('telegram:88', 'posible salida', options), { code: 'OUTBOUND_DELIVERY_UNKNOWN' });
    assert.equal(adapter.calls, 1);
    await f.archive.reconcileOutboundIntent({ idempotencyKey: options.idempotencyKey,
        actorId: randomUUID(), state: 'rejected', note: 'Se confirmó que el canal no lo recibió.' });
    assert.equal((await f.archive.outboundIntent(options.idempotencyKey)).state, 'rejected');
    assert.equal((await f.archive.purge({ now: new Date(Date.parse(day181) + 1).toISOString(), limit: 500 })).outboundDeleted, 1);
    assert.equal(await f.archive.outboundIntent(options.idempotencyKey), null);
});

test('unsent intents expire after 24 hours and cannot be claimed or sent after an outage', async t => {
    const f = await fixture(t);
    const actorId = '00000000-0000-4000-8000-000000000002';
    const claimKey = 'notify:retention-claim-expired';
    await f.archive.beginOutboundIntent({ idempotencyKey: claimKey, accountId: f.account.id,
        channel: 'telegram', destination: '77', actorId, source: 'notice', payload: { text: 'en cola', options: {} } });
    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.prepare('UPDATE outbound_intents SET created_at=? WHERE idempotency_key=?')
        .run(new Date(Date.now() - 24 * 60 * 60 * 1000 - 1).toISOString(), claimKey);
    db.close();
    await f.reopen();
    const claim = await f.archive.claimOutboundIntent({ idempotencyKey: claimKey });
    assert.equal(claim.status, 'rejected');
    assert.equal(claim.errorCode, 'OUTBOUND_INTENT_EXPIRED');
    const adapter = new FakeAdapter(f.archive, f.account.id);
    await assert.rejects(adapter.sendMessage('telegram:77', 'en cola', { source: 'notice', idempotencyKey: claimKey }),
        { code: 'OUTBOUND_INTENT_EXPIRED' });
    assert.equal(adapter.calls, 0);

    const sweepKey = 'notify:retention-sweep-expired';
    const queued = await f.archive.beginOutboundIntent({ idempotencyKey: sweepKey, accountId: f.account.id,
        channel: 'telegram', destination: '77', actorId, source: 'notice', payload: { text: 'sin enviar', options: {} } });
    const expiredAt = new Date(Date.parse(queued.intent.createdAt) + 24 * 60 * 60 * 1000 + 1).toISOString();
    const purge = await f.archive.purge({ now: expiredAt, limit: 500 });
    assert.equal(purge.outboundExpired, 1);
    assert.equal((await f.archive.outboundIntent(sweepKey)).errorCode, 'OUTBOUND_INTENT_EXPIRED');
});

test('concurrent duplicate sends claim one provider call and report the other as in progress', async t => {
    const f = await fixture(t); let release;
    const waiting = new Promise(resolve => { release = resolve; });
    const adapter = new FakeAdapter(f.archive, f.account.id, async () => {
        await waiting;
        return { ok: true, result: { message_id: 55 } };
    });
    const options = { source: 'notice', idempotencyKey: 'notify:concurrent-1' };
    const first = adapter.sendMessage('telegram:88', 'duplicado', options);
    while (adapter.calls === 0) await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(adapter.sendMessage('telegram:88', 'duplicado', options), { code: 'OUTBOUND_IN_PROGRESS' });
    release();
    assert.equal((await first)._outbox.state, 'accepted');
    assert.equal(adapter.calls, 1);
});

test('AI intent is rejected before provider I/O when a job became stale after claiming', async t => {
    const f = await fixture(t);
    const [observed] = await f.archive.ingestBatch([{ identity: { accountId: f.account.id, channel: 'telegram',
        kind: 'telegram_chat_id', exactValue: '77' }, providerMessageId: 'stale-control-input', source: 'live',
        direction: 'inbound', authorKind: 'customer', occurredAt: '2026-10-20T12:00:00.000Z',
        content: { type: 'text', text: 'entrada' } }]);
    const adapter = new FakeAdapter(f.archive, f.account.id);
    await assert.rejects(adapter.sendMessage('telegram:77', 'respuesta', {
        source: 'ai', generationId: 'gen-stale', bubbleIndex: 0,
        idempotencyKey: 'gen-stale:bubble:0',
        controlSnapshot: { conversationId: observed.message.conversationId,
            controlVersion: '1', contextVersion: '1', policyVersion: '1' },
        isCurrent: async () => false
    }), { code: 'OUTBOUND_CONTROL_STALE' });
    assert.equal(adapter.calls, 0);
    const intent = await f.archive.outboundIntent('gen-stale:bubble:0');
    assert.equal(intent.state, 'rejected');
    assert.equal(intent.errorCode, 'OUTBOUND_CONTROL_STALE');
    assert.equal(intent.policy.generationId, 'gen-stale');
});

test('global pause leaves the authorized human outbox path available', async t => {
    const f = await fixture(t);
    const input = { identity: { accountId: f.account.id, channel: 'telegram', kind: 'telegram_chat_id', exactValue: '77' },
        source: 'live', direction: 'inbound', authorKind: 'customer', occurredAt: '2026-10-20T12:00:00.000Z',
        content: { type: 'text', text: 'consulta' } };
    const [captured] = await f.archive.ingestBatch([input]);
    const control = await f.archive.controlState(captured.message.conversationId);
    const actorId = randomUUID();
    const enabled = await f.archive.writeControlState({ conversationId: captured.message.conversationId, actorId,
        expectedVersion: control.controlVersion, state: { ...control, accessPolicy: 'allowed', automationMode: 'human', ownerId: actorId } });
    assert.equal(enabled.status, 'updated');
    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.exec("UPDATE control_authority SET mode='sqlite',service_ready=1 WHERE id=1;");
    db.close();
    const archive = await f.reopen();
    const policy = await archive.controlPolicy();
    const adapter = new FakeAdapter(archive, f.account.id);
    const previous = state.IS_BOT_PAUSED;
    state.IS_BOT_PAUSED = true;
    try {
        const sent = await adapter.sendMessage('telegram:77', 'respuesta humana', {
            source: 'human', actorId, conversationId: captured.message.conversationId,
            controlSnapshot: { conversationId: captured.message.conversationId,
                controlVersion: enabled.control.controlVersion, contextVersion: enabled.control.contextVersion,
                policyVersion: policy.policyVersion }, idempotencyKey: 'human-during-global-pause',
            policy: { clientMessageId: randomUUID() }
        });
        assert.equal(sent._outbox.state, 'accepted');
        assert.equal(adapter.calls, 1);
    } finally {
        state.IS_BOT_PAUSED = previous;
    }
});

test('human outbox requires explicit ownership even when caller has overrideOwner', async t => {
    const f = await fixture(t);
    const [captured] = await f.archive.ingestBatch([{ identity: { accountId: f.account.id, channel: 'telegram',
        kind: 'telegram_chat_id', exactValue: '77' }, providerMessageId: 'unclaimed-human-handoff', source: 'live',
        direction: 'inbound', authorKind: 'customer', occurredAt: '2026-10-20T12:00:00.000Z',
        content: { type: 'text', text: 'quiero hablar con una persona' } }]);
    const actorId = randomUUID();
    const before = await f.archive.controlState(captured.message.conversationId);
    const handoff = await f.archive.writeControlState({ conversationId: captured.message.conversationId,
        actorId: randomUUID(), expectedVersion: before.controlVersion,
        state: { ...before, accessPolicy: 'allowed', automationMode: 'human', ownerId: null } });
    assert.equal(handoff.status, 'updated');

    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.exec("UPDATE control_authority SET mode='sqlite',service_ready=1 WHERE id=1;");
    db.close();
    const archive = await f.reopen();
    const control = await archive.controlState(captured.message.conversationId);
    const policy = await archive.controlPolicy();
    const adapter = new FakeAdapter(archive, f.account.id);

    await assert.rejects(adapter.sendMessage('telegram:77', 'respuesta sin asignación', {
        source: 'human', actorId, conversationId: captured.message.conversationId,
        controlSnapshot: { conversationId: captured.message.conversationId,
            controlVersion: control.controlVersion, contextVersion: control.contextVersion,
            policyVersion: policy.policyVersion },
        idempotencyKey: 'human-unclaimed-owner-001', policy: { clientMessageId: randomUUID(), overrideOwner: true }
    }), error => error.code === 'OUTBOUND_CONTROL_OWNER_CONFLICT' && error.outboundState === 'rejected');
    assert.equal(adapter.calls, 0);
    const rejected = await archive.outboundIntent('human-unclaimed-owner-001');
    assert.equal(rejected.state, 'rejected');
    assert.equal(rejected.errorCode, 'OUTBOUND_CONTROL_OWNER_CONFLICT');

    const unclaimedControl = await archive.controlState(captured.message.conversationId);
    const foreignOwnerId = randomUUID();
    const assigned = await archive.writeControlState({ conversationId: captured.message.conversationId,
        actorId: foreignOwnerId, expectedVersion: unclaimedControl.controlVersion,
        state: { ...unclaimedControl, ownerId: foreignOwnerId } });
    assert.equal(assigned.status, 'updated');
    const foreignOwnerControl = await archive.controlState(captured.message.conversationId);
    await assert.rejects(adapter.sendMessage('telegram:77', 'respuesta sobre otro operador', {
        source: 'human', actorId, conversationId: captured.message.conversationId,
        controlSnapshot: { conversationId: captured.message.conversationId,
            controlVersion: foreignOwnerControl.controlVersion, contextVersion: foreignOwnerControl.contextVersion,
            policyVersion: policy.policyVersion },
        idempotencyKey: 'human-foreign-owner-001',
        policy: { clientMessageId: randomUUID(), overrideOwner: true }
    }), error => error.code === 'OUTBOUND_CONTROL_OWNER_CONFLICT' && error.outboundState === 'rejected');
    assert.equal(adapter.calls, 0);
    const foreignRejected = await archive.outboundIntent('human-foreign-owner-001');
    assert.equal(foreignRejected.state, 'rejected');
    assert.equal(foreignRejected.errorCode, 'OUTBOUND_CONTROL_OWNER_CONFLICT');
});

test('provider timeout and process restart stay delivery_unknown until explicit reconciliation', async t => {
    const f = await fixture(t);
    const timedOut = new FakeAdapter(f.archive, f.account.id, async () => {
        throw Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' });
    });
    await assert.rejects(timedOut.sendMessage('telegram:77', 'puede haberse enviado', {
        source: 'notice', idempotencyKey: 'notify:ambiguous-1'
    }), error => error.outboundState === 'delivery_unknown');
    assert.equal((await f.archive.outboundIntent('notify:ambiguous-1')).state, 'delivery_unknown');
    await assert.rejects(timedOut.sendMessage('telegram:77', 'puede haberse enviado', {
        source: 'notice', idempotencyKey: 'notify:ambiguous-1'
    }), { code: 'OUTBOUND_DELIVERY_UNKNOWN' });
    assert.equal(timedOut.calls, 1);

    const req = { idempotencyKey: 'notify:crash-1', accountId: f.account.id, channel: 'telegram', destination: '66',
        actorId: '00000000-0000-4000-8000-000000000002', source: 'notice', payload: { text: 'crash' } };
    await f.archive.beginOutboundIntent(req);
    assert.equal((await f.archive.claimOutboundIntent({ idempotencyKey: req.idempotencyKey })).status, 'claimed');
    await f.reopen();
    assert.equal((await f.archive.outboundIntent(req.idempotencyKey)).state, 'delivery_unknown');
    const reconciled = await f.archive.reconcileOutboundIntent({ idempotencyKey: req.idempotencyKey,
        actorId: randomUUID(), state: 'accepted', providerMessageId: '66', note: 'Verificado con el proveedor.' });
    assert.equal(reconciled.status, 'reconciled');
    assert.equal(reconciled.intent.state, 'accepted');
});

test('definite provider rejection is recorded and is not retried with the same key', async t => {
    const f = await fixture(t);
    const adapter = new FakeAdapter(f.archive, f.account.id, async () => {
        throw Object.assign(new Error('rejected'), { code: 'TG_SEND_REJECTED', outboundOutcome: 'rejected' });
    });
    const options = { source: 'notice', idempotencyKey: 'notify:rejected-1' };
    await assert.rejects(adapter.sendMessage('telegram:55', 'rechazado', options), { code: 'TG_SEND_REJECTED' });
    assert.equal((await f.archive.outboundIntent(options.idempotencyKey)).state, 'rejected');
    await assert.rejects(adapter.sendMessage('telegram:55', 'rechazado', options), { code: 'TG_SEND_REJECTED' });
    assert.equal(adapter.calls, 1);
});

test('v7 archives migrate to the current schema without altering control authority', async t => {
    const f = await fixture(t);
    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.exec(`DROP TRIGGER IF EXISTS messages_search_insert; DROP TRIGGER IF EXISTS messages_search_update;
        DROP TRIGGER IF EXISTS messages_search_delete; DROP TABLE IF EXISTS message_search;
        DROP TABLE attachments; DROP INDEX messages_summary_period; DROP TABLE outbound_intents; DROP INDEX messages_ai_context; DROP TABLE message_sequence;
        ALTER TABLE messages DROP COLUMN archive_seq; ALTER TABLE conversations DROP COLUMN context_through_seq;
        ALTER TABLE conversations DROP COLUMN handled_inbound_seq; ALTER TABLE conversations DROP COLUMN resume_after_inbound_seq;
        DROP TABLE telegram_admin_inbox;
        DROP TABLE assistant_tool_invocations;
        DROP INDEX legacy_dispatch_resume_metadata; ALTER TABLE legacy_dispatch DROP COLUMN resume_metadata;
        PRAGMA user_version=7;`);
    db.close();
    const archive = await f.reopen();
    assert.equal((await archive.ready).schemaVersion, 17);
    assert.deepEqual(await archive.controlAuthority(), { mode: 'legacy', migrationId: null, serviceReady: false, changedAt: null });
    assert.deepEqual(await archive.outboundIntents(), []);
});

test('v16 migration backfills payload fingerprints before outbox redaction is enabled', async t => {
    const f = await fixture(t);
    const input = { idempotencyKey: 'notify:v16-payload', accountId: f.account.id, channel: 'telegram',
        destination: '55', actorId: '00000000-0000-4000-8000-000000000002', source: 'notice',
        payload: { text: 'historial previo', options: {} } };
    await f.archive.beginOutboundIntent(input);
    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.exec(`DROP INDEX outbound_intents_retention;
        ALTER TABLE outbound_intents DROP COLUMN redacted_at;
        ALTER TABLE outbound_intents DROP COLUMN payload_fingerprint;
        PRAGMA user_version=16;`);
    db.close();
    const archive = await f.reopen();
    assert.equal((await archive.ready).schemaVersion, 17);
    assert.equal(await archive.outboundIntentMatchesPayload({ idempotencyKey: input.idempotencyKey, payload: input.payload }), true);
    assert.equal(await archive.outboundIntentMatchesPayload({ idempotencyKey: input.idempotencyKey,
        payload: { text: 'contenido distinto', options: {} } }), false);
    const intent = await archive.outboundIntent(input.idempotencyKey);
    assert.equal(intent.resultExpired, false);
    assert.deepEqual(intent.payload, input.payload);
});

test('SQLite control gates customer AI sends while preserving the admin self-chat assistant', async t => {
    const f = await fixture(t);
    await f.archive.close();
    const db = new DatabaseSync(f.dbPath);
    db.exec("UPDATE control_authority SET mode='sqlite',service_ready=1 WHERE id=1;");
    db.close();
    const archive = await f.reopen();
    const adapter = new FakeAdapter(archive, f.account.id);
    adapter.adminChatId = '99';

    const reply = await adapter.sendMessage('telegram:99', 'asistente personal', {
        source: 'ai', idempotencyKey: 'ai:self-chat-1'
    });
    assert.equal(reply._outbox.state, 'accepted');
    assert.equal((await archive.outboundIntent('ai:self-chat-1')).policy.scope, 'admin_self_chat');
    await assert.rejects(adapter.sendMessage('telegram:77', 'respuesta cliente', {
        source: 'ai', idempotencyKey: 'ai:missing-snapshot-1'
    }), { code: 'OUTBOUND_CONTROL_REQUIRED' });
    assert.equal(adapter.calls, 1);
});
