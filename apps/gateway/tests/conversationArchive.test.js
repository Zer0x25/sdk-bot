process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { assertValid } = require('@sdk-bot/contracts');
const { createArchive } = require('../services/conversations');
const { retentionCutoff } = require('../services/conversations/eventRetention');
const { signContext, actorId } = require('../lib/panelContext');
const { saveContactsDB } = require('../services/db');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const temporary = withTempDbPaths();
require('node:test').after(() => temporary.restore());
const { startInternalBus } = require('../services/internalBus');
const account = randomUUID();
const key = (exactValue = '12345@s.whatsapp.net', accountId = account) => ({ accountId, channel: 'whatsapp', kind: 'whatsapp_jid', exactValue });
const telegram = (exactValue, accountId) => ({ accountId, channel: 'telegram', kind: 'telegram_chat_id', exactValue });
const message = (identity = key(), providerMessageId = '1', extra = {}) => ({ identity, providerMessageId,
    source: 'live', direction: 'inbound', authorKind: 'customer', occurredAt: '2026-01-01T00:00:00.000Z',
    content: { type: 'text', text: "private '); DROP TABLE messages; --" }, ...extra });
async function fixture(t, options = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-archive-'));
    const dbPath = path.join(dir, 'archive.db');
    const archive = createArchive({ path: dbPath, ...options });
    t.after(async () => { await archive.close(); await fs.rm(dir, { recursive: true, force: true }); });
    await archive.ready;
    await archive.registerAccount({ id: account, channel: 'whatsapp', providerKey: 'test-wa-account' });
    return { archive, dir, dbPath };
}

test('conversation page uses a stable timestamp/id cursor and bounds page size', async t => {
    const { archive } = await fixture(t);
    for (const [providerId, jid, occurredAt] of [
        ['page-a', '100@s.whatsapp.net', '2026-01-01T00:00:00.000Z'],
        ['page-b', '101@s.whatsapp.net', '2026-01-02T00:00:00.000Z'],
        ['page-c', '102@s.whatsapp.net', '2026-01-02T00:00:00.000Z'],
    ]) await archive.ingestBatch([message(key(jid), providerId, { occurredAt })]);
    const full = await archive.conversations({ limit: 100 });
    const paged = [];
    let before;
    do {
        const [row] = await archive.conversations({ limit: 1, before });
        if (!row) break;
        paged.push(row);
        before = { lastActivityAt: row.last_activity_at, id: row.id };
    } while (paged.length < 4);
    assert.deepEqual(paged.map(row => row.id), full.map(row => row.id));
    assert.deepEqual(full.map(row => row.last_activity_at), [
        '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
    ]);
    await assert.rejects(archive.conversations({ limit: 101 }), { code: 'INVALID_LIMIT' });
});

test('event retention computes an exact 50,000-event replay window after each commit', () => {
    assert.equal(retentionCutoff('50000'), null);
    assert.equal(retentionCutoff('50001'), '1');
    assert.equal(retentionCutoff('51000'), '1000');
    assert.equal(retentionCutoff('1000000'), '950000');
    assert.equal(retentionCutoff('1000001'), '950001');
});

test('worker: migration, WAL FULL, transaction, minimal event and durable session watermark after reopen', async t => {
    const { archive, dbPath } = await fixture(t);
    const info = await archive.ready;
    assert.equal(info.schemaVersion, 17); assert.equal(info.journalMode, 'wal'); assert.equal(info.synchronous, 2);
    assert.ok(info.threadId > 0);
    const [created] = await archive.ingestBatch([message()]);
    assertValid('Message', created.message); assertValid('Event', created.event);
    assert.equal(created.message.content.text, message().content.text);
    assert.ok(!JSON.stringify(created.event).includes('private'));
    const before = await archive.snapshot();
    assert.equal(before.seq, '1');
    await archive.close();
    const reopened = createArchive({ path: dbPath }); t.after(() => reopened.close());
    assert.deepEqual(await reopened.snapshot(), before);
    assert.equal((await reopened.registerAccount({ channel: 'whatsapp', providerKey: 'test-wa-account' })).id, account);
    const other = await reopened.registerAccount({ channel: 'whatsapp', providerKey: 'different-remote-account' });
    assert.notEqual(other.id, account);
    assert.equal((await reopened.messages({ conversationId: created.message.conversationId }))[0].id, created.message.id);
    assert.equal((await reopened.diagnostics()).foreignKeys, 0);
    assert.deepEqual(await reopened.ingestBatch([message()]), [{ status: 'duplicate', messageId: created.message.id, conversationId: created.message.conversationId }]);
    await reopened.close();
    await assert.rejects(reopened.snapshot());
});

test('summary aggregates a half-open period by channel and counts only accepted conversation replies', async t => {
    const { archive, dbPath } = await fixture(t);
    const telegramAccount = await archive.registerAccount({ channel: 'telegram', providerKey: 'summary-tg-account' });
    const from = '2026-01-01T00:00:00.000Z', to = '2026-01-08T00:00:00.000Z';
    const captured = await archive.ingestBatch([
        message(key('500@s.whatsapp.net'), 'summary-wa-first', { occurredAt: from }),
        message(key('500@s.whatsapp.net'), 'summary-wa-second', { occurredAt: '2026-01-02T12:00:00.000Z' }),
        message(key('501@s.whatsapp.net'), 'summary-wa-boundary', { occurredAt: to }),
        message(telegram('700', telegramAccount.id), 'summary-tg-first', { occurredAt: '2026-01-03T12:00:00.000Z' })
    ]);
    const whatsappConversation = captured[0].message.conversationId;
    const telegramConversation = captured[3].message.conversationId;

    await archive.close();
    const db = new DatabaseSync(dbPath);
    const insertIntent = db.prepare(`INSERT INTO outbound_intents(
        id,idempotency_key,request_fingerprint,account_id,conversation_id,channel,destination,actor_id,source,payload,state,created_at,updated_at,completed_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?, ?, ?, ?)`);
    const addIntent = (channel, accountId, conversationId, source, state, createdAt, completedAt, keyValue) => insertIntent.run(
        randomUUID(), keyValue, 'a'.repeat(64), accountId, conversationId, channel, 'private-destination', randomUUID(), source,
        JSON.stringify({ text: 'fixture' }), state, createdAt, createdAt, completedAt
    );
    addIntent('whatsapp', account, whatsappConversation, 'ai', 'accepted', '2025-12-31T23:00:00.000Z',
        '2026-01-04T12:00:00.000Z', 'summary-ai-accepted');
    addIntent('telegram', telegramAccount.id, telegramConversation, 'human', 'accepted', '2026-01-05T11:00:00.000Z',
        '2026-01-05T12:00:00.000Z', 'summary-human-accepted');
    addIntent('whatsapp', account, whatsappConversation, 'ai', 'accepted', '2026-01-06T12:00:00.000Z',
        to, 'summary-ai-boundary');
    addIntent('whatsapp', account, whatsappConversation, 'human', 'rejected', '2026-01-06T12:00:00.000Z',
        '2026-01-06T12:00:00.000Z', 'summary-human-rejected');
    db.close();

    const reopened = createArchive({ path: dbPath });
    t.after(() => reopened.close());
    const result = await reopened.summary({ from, to });
    assert.deepEqual(result.period, { from, to, interval: '[from,to)' });
    assert.deepEqual(result.metrics, { inboundMessages: 3, activeConversations: 2,
        acceptedAiReplies: 1, acceptedHumanReplies: 1 });
    assert.deepEqual(result.byChannel, [
        { channel: 'telegram', inboundMessages: 1, activeConversations: 1, acceptedAiReplies: 0, acceptedHumanReplies: 1 },
        { channel: 'whatsapp', inboundMessages: 2, activeConversations: 1, acceptedAiReplies: 1, acceptedHumanReplies: 0 }
    ]);
    assert.equal(result.coverageStartAt, from);
    await assert.rejects(reopened.summary({ from: to, to: from }), { code: 'INVALID_SUMMARY_PERIOD' });
    await assert.rejects(reopened.summary({ from: '2025-10-01T00:00:00.000Z', to }), { code: 'INVALID_SUMMARY_PERIOD' });
});

test('F5.1: control state uses CAS, increments its own version and commits audit event atomically', async t => {
    const { archive, dbPath } = await fixture(t);
    const [created] = await archive.ingestBatch([message()]);
    const conversationId = created.message.conversationId;
    const actorId = randomUUID();
    const initial = await archive.controlState(conversationId);
    assert.deepEqual(initial, {
        accessPolicy: 'neutral', automationMode: 'off', lifecycle: 'open', ownerId: null,
        controlVersion: '1', contextVersion: '1', status: 'confirmed', takenAt: null, handoffReason: null,
        profileKey: null, requiresReview: false, reviewReasons: []
    });

    const before = await archive.snapshot();
    const state = { accessPolicy: 'neutral', automationMode: 'human', lifecycle: 'open', ownerId: actorId,
        status: 'confirmed', takenAt: '2026-10-20T12:00:00.000Z', handoffReason: 'operator' };
    const changed = await archive.writeControlState({ conversationId, actorId, expectedVersion: '1', state });
    assert.equal(changed.status, 'updated');
    assert.equal(changed.control.controlVersion, '2');
    assert.equal(changed.control.contextVersion, '1');
    assert.equal(changed.control.ownerId, actorId);
    assert.equal(changed.event.type, 'control.changed');
    assert.deepEqual(changed.event.data, { conversationId, aggregateVersion: '3', controlVersion: '2' });
    assert.equal((await archive.snapshot()).seq, String(BigInt(before.seq) + 1n));
    assert.deepEqual(await archive.events({ after: before.seq }), [changed.event]);

    const stale = await archive.writeControlState({ conversationId, actorId: randomUUID(), expectedVersion: '1', state: {
        accessPolicy: 'allowed', automationMode: 'ai', lifecycle: 'open', ownerId: null,
        status: 'confirmed', takenAt: null, handoffReason: null
    } });
    assert.equal(stale.status, 'conflict');
    assert.equal(stale.control.controlVersion, '2');
    assert.equal((await archive.snapshot()).seq, String(BigInt(before.seq) + 1n));

    await archive.close();
    const db = new DatabaseSync(dbPath);
    try {
        assert.equal(db.prepare("SELECT actor_id FROM events WHERE payload LIKE '%control.changed%'").get().actor_id, actorId);
    } finally { db.close(); }
    const reopened = require('../services/conversations').createArchive({ path: dbPath });
    t.after(() => reopened.close());
    await reopened.ready;
    assert.deepEqual(await reopened.controlState(conversationId), changed.control);
    assert.deepEqual(await reopened.events({ after: before.seq }), [changed.event]);
});

test('F5.1: v4 migration keeps conversations and stages conservative control defaults', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-control-v4-'));
    const dbPath = path.join(dir, 'archive.db');
    const conversationId = randomUUID();
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE archive_meta (id INTEGER PRIMARY KEY, epoch TEXT NOT NULL, seq TEXT NOT NULL);
        CREATE TABLE conversations (id TEXT PRIMARY KEY, aggregate_version TEXT NOT NULL DEFAULT '1', inbound_seq TEXT NOT NULL DEFAULT '0');
        CREATE TABLE events (seq TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, message_id TEXT, created_at TEXT NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, occurred_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
            ingested_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z', inbound_seq TEXT, payload TEXT NOT NULL);
        CREATE TABLE legacy_dispatch (message_id TEXT PRIMARY KEY, status TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
        INSERT INTO archive_meta VALUES(1,'v4-epoch','0');
        PRAGMA user_version=4;`);
    db.prepare('INSERT INTO conversations(id,aggregate_version) VALUES(?,?)').run(conversationId, '7');
    db.close();
    const archive = createArchive({ path: dbPath });
    t.after(() => archive.close());
    const ready = await archive.ready;
    assert.equal(ready.schemaVersion, 17);
    assert.deepEqual(await archive.controlState(conversationId), {
        accessPolicy: 'neutral', automationMode: 'off', lifecycle: 'open', ownerId: null,
        controlVersion: '1', contextVersion: '1', status: 'confirmed', takenAt: null, handoffReason: null,
        profileKey: null, requiresReview: false, reviewReasons: []
    });
    assert.equal((await archive.conversation(conversationId)).aggregate_version, '7');
    assert.deepEqual(await archive.snapshot(), { dataEpoch: 'v4-epoch', seq: '0' });
});

test('full batch rollback also removes new identities, events, fingerprints and sequence changes', async t => {
    const { archive } = await fixture(t);
    const before = await archive.snapshot();
    await assert.rejects(archive.ingestBatch([message(), message(key('999@s.whatsapp.net'), '2', { content: { type: 'bad' } })]));
    assert.deepEqual(await archive.snapshot(), before);
    const d = await archive.diagnostics(); assert.equal(d.messages, 0); assert.equal(d.events, 0);
    const [result] = await archive.ingestBatch([message()]); assert.equal(result.status, 'created');
    assert.equal(result.message.inboundSeq, '1');
});

test('DEDUP-01/BUG-016: verified JID/LID alias deduplicates old keys, preserves provenance and reimport is inert', async t => {
    const { archive } = await fixture(t);
    const [first] = await archive.ingestBatch([message()]);
    const lid = { ...key(), kind: 'whatsapp_lid', exactValue: '777@lid' };
    await assert.rejects(archive.bindAlias({ canonical: key(), alias: lid }));
    assert.equal((await archive.bindAlias({ canonical: key(), alias: lid, evidence: { kind: 'adapter', reference: 'fixture-proof' } })).status, 'linked');
    assert.equal((await archive.resolve(lid)).conversation_id, first.message.conversationId);
    const [duplicate] = await archive.ingestBatch([message(lid, '1', { source: 'history' })]);
    assert.equal(duplicate.messageId, first.message.id); assert.equal(duplicate.status, 'duplicate');
    assert.equal((await archive.snapshot()).seq, '1');
    const d = await archive.diagnostics(); assert.equal(d.provenance, 2); assert.equal(d.aliases, 1);
    const conversation = await archive.conversation(first.message.conversationId);
    assert.equal(conversation.inbound_seq, '1');
    assert.equal(conversation.history_observed, 0); // duplicate does not rewrite projection
});

test('alias collision and conflicting content quarantine both histories without merging; review flag gates future dispatch', async t => {
    const { archive } = await fixture(t);
    const alias = { ...key(), kind: 'whatsapp_lid', exactValue: '777@lid' };
    const [a, b] = await archive.ingestBatch([message(), message(alias)]);
    const result = await archive.bindAlias({ canonical: key(), alias, evidence: { kind: 'admin', reference: 'review' } });
    assert.equal(result.status, 'quarantined');
    for (const row of [a,b]) {
        assert.equal((await archive.conversation(row.message.conversationId)).requires_review, 1);
        assert.equal((await archive.messages({ conversationId: row.message.conversationId })).length, 1);
    }
    const [conflict] = await archive.ingestBatch([message(key(), '1', { content: { type: 'text', text: 'different' } })]);
    assert.equal(conflict.status, 'quarantined'); assert.equal((await archive.diagnostics()).messages, 2);
    assert.equal((await archive.diagnostics()).quarantine, 2);
    assert.equal((await archive.snapshot()).seq, '2');
});

test('exact namespace: Telegram signed >2^53 text, other account/channel/chat, and unknown deduplication', async t => {
    const { archive } = await fixture(t);
    const tg = randomUUID(), wa2 = randomUUID();
    await archive.registerAccount({ id: tg, channel: 'telegram', providerKey: 'test-bot' });
    await archive.registerAccount({ id: wa2, channel: 'whatsapp', providerKey: 'test-other-phone' });
    await assert.rejects(archive.registerAccount({ id: account, channel: 'telegram', providerKey: 'replacement' }));
    await assert.rejects(archive.registerAccount({ id: randomUUID(), channel: 'whatsapp', providerKey: 'test-wa-account' }));
    const identities = [key(), key('999@s.whatsapp.net'), key(undefined, wa2), telegram('-9007199254740993', tg), telegram('9007199254740993', tg)];
    const results = await archive.ingestBatch(identities.map(k => message(k)));
    assert.equal(new Set(results.map(r => r.message.id)).size, 5);
    assert.equal(new Set(results.map(r => r.message.conversationId)).size, 5);
    assert.equal((await archive.resolve(identities[3])).exact_value, '-9007199254740993');
    for (const invalid of [telegram(Number('-9007199254740993'), tg), telegram('-01', tg), { ...key(), accountId: tg }]) {
        await assert.rejects(archive.resolve(invalid));
    }
    const noId = await archive.ingestBatch([message(key(), null), message(key(), null)]);
    assert.notEqual(noId[0].message.id, noId[1].message.id);
    assert.equal(noId[0].message.deduplicationQuality, 'unknown');
});

test('history coverage, pagination ties, literal Unicode, audio and oversized marker survive without automation', async t => {
    const { archive } = await fixture(t);
    const content = { type: 'audio', availability: 'not_stored', transcript: null, transcriptionStatus: 'failed' };
    const results = await archive.ingestBatch([
        message(key(), '1', { source: 'history', direction: 'outbound', authorKind: 'external_self' }),
        message(key(), '2', { source: 'history', content }),
        message(key(), '3', { source: 'history', content: { type: 'text', text: '😀'.repeat(16385) } })
    ]);
    const id = results[0].message.conversationId;
    const c = await archive.conversation(id);
    assert.equal(c.inbound_seq, '0'); assert.equal(c.capturing_since, null); assert.equal(c.history_observed, 1);
    assert.equal(results[0].message.authorKind, 'unknown');
    assert.equal(results[2].message.content.type, 'oversized');
    const page = await archive.messages({ conversationId: id, limit: 2 });
    const previous = await archive.messages({ conversationId: id, before: page[0], limit: 2 });
    assert.equal(new Set([...previous, ...page].map(m => m.id)).size, 3);
    assert.deepEqual([...previous, ...page].map(m => m.id), results.map(r => r.message.id).sort());
    await archive.ingestBatch([message(key(), '4', { occurredAt: '2025-01-01T00:00:00.000Z' })]);
    assert.equal((await archive.conversation(id)).last_activity_at, '2026-01-01T00:00:00.000Z');
    assert.ok((await archive.conversation(id)).capturing_since);
});

test('single SQLite owner survives terminated process; committed data stays and uncommitted transaction is rolled back', async t => {
    const { archive, dbPath, dir } = await fixture(t);
    await archive.ingestBatch([message()]);
    const competing = createArchive({ path: dbPath }); t.after(() => competing.close());
    await assert.rejects(competing.ready); await competing.close();
    await archive.close();
    const script = path.join(dir, 'crash.cjs');
    await fs.writeFile(script, `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[2]);db.exec("PRAGMA foreign_keys=ON;PRAGMA synchronous=FULL;BEGIN IMMEDIATE;UPDATE archive_meta SET seq='999';");process.send('written');setInterval(()=>{},1000);`);
    const child = spawn(process.execPath, [script, dbPath], { stdio: ['ignore','ignore','ignore','ipc'] });
    t.after(() => child.kill('SIGKILL'));
    await once(child, 'message'); const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    const reopened = createArchive({ path: dbPath }); t.after(() => reopened.close());
    assert.equal((await reopened.snapshot()).seq, '1');
    assert.equal((await reopened.diagnostics()).messages, 1);
    await reopened.close();
});

test('backup includes WAL commits; restore rotates epoch before readiness and leaves source timeline independent', async t => {
    const { archive, dir } = await fixture(t);
    await archive.ingestBatch([message()]);
    const destination = path.join(dir, 'snapshot.db');
    const snapshot = await archive.backup(destination);
    await assert.rejects(archive.backup(destination));
    await archive.ingestBatch([message(key(), '2')]);
    const restored = createArchive({ path: destination, restore: true }); t.after(() => restored.close());
    await restored.ready;
    assert.notEqual((await restored.snapshot()).dataEpoch, snapshot.dataEpoch);
    assert.equal((await restored.snapshot()).seq, '1'); assert.equal((await restored.events()).length, 0);
    assert.equal((await restored.diagnostics()).messages, 1); assert.equal((await restored.diagnostics()).integrity, 'ok');
    assert.equal((await archive.diagnostics()).messages, 2);
    await restored.close();
});

test('bounded concurrent queue, FIFO commits and main event loop remains responsive during fixture import', async t => {
    const { archive } = await fixture(t);
    const batch = Array.from({ length: 1000 }, (_, i) => message(key(), String(i)));
    const started = process.hrtime.bigint();
    let ticks = 0; const timer = setInterval(() => ticks++, 1);
    try {
        const pending = archive.ingestBatch(batch);
        assert.equal(archive.queue().elements, 1000);
        await assert.rejects(archive.snapshot(), { code: 'ARCHIVE_SATURATED' });
        await pending;
        assert.ok(ticks > 0);
    } finally { clearInterval(timer); }
    t.diagnostic(JSON.stringify({ sample: '1000-fixture-messages', elapsedMs: Number(process.hrtime.bigint() - started)/1e6, mainThreadTimerTicks: ticks, rssBytes: process.memoryUsage().rss, node: process.version }));
    const snapshot = await archive.snapshot(); assert.equal(snapshot.seq, '1000');
    const tasks = Array.from({ length: 20 }, (_, i) => archive.ingestBatch([message(key(), String(1000+i))]));
    const result = await Promise.all(tasks);
    assert.deepEqual(result.map(r => r[0].event.cursor.seq), Array.from({ length: 20 }, (_, i) => String(1001+i)));
    const ordered = await archive.events({ after: '998', limit: 4 });
    assert.deepEqual(ordered.map(e => e.cursor.seq), ['999','1000','1001','1002']);
    await assert.rejects(archive.ingestBatch([message(key(), 'too-big', { content: { type: 'text', text: 'a'.repeat(32*1024*1024) } })]), { code: 'ARCHIVE_SATURATED' });
});

test('retention uses captured timestamp strictly, keeps fingerprints after body purge and forbids resurrection', async t => {
    const { archive } = await fixture(t);
    const [created] = await archive.ingestBatch([message()]);
    const boundary = new Date(Date.parse(created.message.ingestedAt) + 90*86400000).toISOString();
    assert.equal((await archive.purge({ now: boundary })).bodies, 0);
    const after = new Date(Date.parse(boundary) + 1).toISOString();
    const purged = await archive.purge({ now: after });
    assert.equal(purged.bodies, 1);
    // F11.3: la purga declara las fuentes expiradas por alcance (bot, contacto)
    // para que el brain marque la evidencia de los hechos derivados.
    assert.equal(purged.expiredEvidence.length, 1);
    assert.deepEqual(purged.expiredEvidence[0].messageIds, [created.message.id]);
    assert.ok(purged.expiredEvidence[0].accountId);
    assert.ok(purged.expiredEvidence[0].contactId);
    assert.equal((await archive.ingestBatch([message()]))[0].status, 'duplicate');
    assert.equal((await archive.diagnostics()).messages, 0);
    assert.equal((await archive.resolve(key())).conversation_id, created.message.conversationId);
    const expiry = new Date(Date.parse(created.message.ingestedAt) + 180*86400000 + 1).toISOString();
    assert.equal((await archive.purge({ now: expiry })).fingerprints, 1);
    assert.equal((await archive.ingestBatch([message()]))[0].status, 'created');
});

test('real signed session reads archive snapshot; unavailable archive fails with sanitized 503 and no bootstrap fallback', async t => {
    const { archive } = await fixture(t);
    await archive.ingestBatch([message()]);
    const old = process.env.SDK_PANEL_GATEWAY_SECRET;
    process.env.SDK_PANEL_GATEWAY_SECRET = 'test-only-archive-boundary-secret-32bytes';
    const bus = startInternalBus({ port: 0, archive });
    await once(bus, 'listening');
    try {
        const actor = { id: actorId('dev:archive-test'), displayName: 'Test', capabilities: ['conversations:read'] };
        const headers = () => signContext({ secret: process.env.SDK_PANEL_GATEWAY_SECRET, actor, requestId: randomUUID(), method: 'GET', target: '/v1/session', body: Buffer.alloc(0) });
        const url = `http://127.0.0.1:${bus.address().port}/v1/session`;
        const response = await fetch(url, { headers: headers() });
        assert.equal(response.status, 200); assert.deepEqual((await response.json()).snapshot, await archive.snapshot());
        await archive.close();
        const failed = await fetch(url, { headers: headers() }); assert.equal(failed.status, 503);
        assertValid('ErrorResponse', await failed.json());
    } finally {
        bus.closeAllConnections(); await new Promise(resolve => bus.close(resolve));
        if (old === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET; else process.env.SDK_PANEL_GATEWAY_SECRET = old;
    }
});

test('v1 conversation reads project safe contacts, filter/paginate stably, and keep read cursors actor-local', async t => {
    const { archive, dbPath } = await fixture(t);
    const at = '2026-01-03T00:00:00.000Z';
    const [alice1] = await archive.ingestBatch([message(key('111@s.whatsapp.net'), 'alice-1', { occurredAt: at })]);
    await archive.ingestBatch([message(key('111@s.whatsapp.net'), 'alice-2', { occurredAt: at })]);
    const [beaMessage] = await archive.ingestBatch([message(key('222@s.whatsapp.net'), 'bea-1', { occurredAt: at })]);
    const [unnamedMessage] = await archive.ingestBatch([message(key('56912345679@s.whatsapp.net'), 'unknown-1', { occurredAt: at, source: 'history' })]);
    const empty = await archive.resolve(key('444@s.whatsapp.net'));
    const historicalTelegram = await archive.registerAccount({ channel: 'telegram', providerKey: 'old-telegram-account' });
    saveContactsDB({
        alice: { phone: '111', lid: null, savedName: 'Ana', estado: 'permitido' },
        bea: { phone: '222', lid: null, savedName: 'Bea', estado: 'handoff', handoffAt: new Date().toISOString() }
    });
    // F5.1 persists staged SQLite control without switching the legacy read authority.
    await archive.writeControlState({ conversationId: beaMessage.message.conversationId, actorId: randomUUID(), expectedVersion: '1', state: {
        accessPolicy: 'neutral', automationMode: 'off', lifecycle: 'resolved', ownerId: null,
        status: 'confirmed', takenAt: null, handoffReason: null
    } });
    const oldSecret = process.env.SDK_PANEL_GATEWAY_SECRET;
    const secret = 'test-session-api-boundary-secret-with-32-bytes';
    process.env.SDK_PANEL_GATEWAY_SECRET = secret;
    const bus = startInternalBus({ port: 0, archive, getChannelStatus: (_channel, id) => id === account ? { status: 'open' } : 'disconnected' });
    await once(bus, 'listening');
    const base = `http://127.0.0.1:${bus.address().port}`;
    const actor = { id: actorId('operator:read-contract'), displayName: 'Operador', capabilities: ['conversations:read'] };
    const otherActor = { id: actorId('operator:other-read-contract'), displayName: 'Otra persona', capabilities: ['conversations:read'] };
    async function request(path, { method = 'GET', signedActor = actor, body = '' } = {}) {
        const bytes = Buffer.from(body);
        const headers = signContext({ secret, actor: signedActor, requestId: randomUUID(), method,
            target: path, body: bytes });
        if (body) headers['content-type'] = 'application/json';
        return fetch(base + path, { method, headers, ...(body ? { body } : {}) });
    }
    try {
        const listed = await request('/v1/conversations?limit=20');
        assert.equal(listed.status, 200);
        const response = assertValid('ConversationsResponse', await listed.json());
        assert.equal(response.items.length, 4);
        const ana = response.items.find(item => item.displayName === 'Ana');
        const bea = response.items.find(item => item.displayName === 'Bea');
        const unnamed = response.items.find(item => item.id === unnamedMessage.message.conversationId);
        assert.ok(ana && bea);
        assert.equal(ana.identityFallback, null);
        assert.equal(ana.contactPhone, '111');
        assert.deepEqual(unnamed.identityFallback, { kind: 'phone', value: '56912345679' });
        assert.equal(unnamed.contactPhone, '56912345679');
        assert.equal(ana.unreadCount, 2);
        assert.equal(bea.control.automationMode, 'human');
        assert.equal(response.items.find(item => item.id === empty.conversation_id).historyCoverage.capturingSince, null);
        assert.ok(!JSON.stringify(response).includes('111@s.whatsapp.net'));
        assert.ok(!JSON.stringify(response).includes('56912345679@s.whatsapp.net'));
        assert.ok(!JSON.stringify(response).includes('test-wa-account'));

        const accounts = assertValid('AccountsResponse', await (await request('/v1/accounts')).json());
        assert.equal(accounts.items.find(item => item.id === account).status, 'connected');
        assert.equal(accounts.items.find(item => item.id === historicalTelegram.id).status, 'disconnected');
        assert.equal(accounts.items.find(item => item.id === account).capabilities.readReceipt, false);

        const named = assertValid('ConversationsResponse', await (await request('/v1/conversations?search=ana')).json());
        assert.deepEqual(named.items.map(item => item.displayName), ['Ana']);
        const noTextSearch = assertValid('ConversationsResponse', await (await request('/v1/conversations?search=private')).json());
        assert.equal(noTextSearch.items.length, 0);
        const human = assertValid('ConversationsResponse', await (await request('/v1/conversations?automationMode=human')).json());
        assert.deepEqual(human.items.map(item => item.displayName), ['Bea']);

        const first = assertValid('ConversationsResponse', await (await request('/v1/conversations?limit=1')).json());
        assert.ok(first.nextCursor);
        const tamperedCursor = `${first.nextCursor[0] === 'A' ? 'B' : 'A'}${first.nextCursor.slice(1)}`;
        assert.equal((await request(`/v1/conversations?limit=1&cursor=${tamperedCursor}`)).status, 410);
        assert.equal((await request(`/v1/conversations?limit=1&cursor=${first.nextCursor}`, { signedActor: otherActor })).status, 410);
        const allIds = [...first.items.map(item => item.id)];
        let cursor = first.nextCursor;
        while (cursor) {
            const page = assertValid('ConversationsResponse', await (await request(`/v1/conversations?limit=1&cursor=${cursor}`)).json());
            allIds.push(...page.items.map(item => item.id));
            cursor = page.nextCursor;
        }
        assert.equal(allIds.length, 4);
        assert.equal(new Set(allIds).size, 4);

        const detail = assertValid('ConversationResponse', await (await request(`/v1/conversations/${alice1.message.conversationId}`)).json());
        assert.equal(detail.conversation.displayName, 'Ana');
        assert.equal(detail.channelCapabilities.attachments, true);
        const unnamedDetail = assertValid('ConversationResponse', await (await request(`/v1/conversations/${unnamedMessage.message.conversationId}`)).json());
        assert.deepEqual(unnamedDetail.conversation.identityFallback, { kind: 'phone', value: '56912345679' });
        assert.equal(unnamedDetail.conversation.contactPhone, '56912345679');
        const messagePage = assertValid('MessagesResponse', await (await request(`/v1/conversations/${alice1.message.conversationId}/messages?limit=1`)).json());
        assert.equal(messagePage.items.length, 1);
        assert.ok(messagePage.nextCursor);
        const older = assertValid('MessagesResponse', await (await request(`/v1/conversations/${alice1.message.conversationId}/messages?limit=1&cursor=${messagePage.nextCursor}`)).json());
        assert.equal(older.items.length, 1);
        assert.notEqual(older.items[0].id, messagePage.items[0].id);

        const mark = async (signedActor, seq) => request(`/v1/conversations/${alice1.message.conversationId}/read`, {
            method: 'POST', signedActor, body: JSON.stringify({ throughInboundSeq: seq })
        });
        const marked = assertValid('ReadResponse', await (await mark(actor, '1')).json());
        assert.equal(marked.throughInboundSeq, '1');
        assert.equal(assertValid('ReadResponse', await (await mark(actor, '0')).json()).throughInboundSeq, '1');
        const afterRead = assertValid('ConversationResponse', await (await request(`/v1/conversations/${alice1.message.conversationId}`)).json());
        assert.equal(afterRead.conversation.unreadCount, 1);
        const otherRead = assertValid('ConversationResponse', await (await request(`/v1/conversations/${alice1.message.conversationId}`, { signedActor: otherActor })).json());
        assert.equal(otherRead.conversation.unreadCount, 2);
        assert.equal((await mark(actor, '99')).status, 422);
        assert.equal((await request(`/v1/conversations/${alice1.message.conversationId}/read?ignored=true`, {
            method: 'POST', body: JSON.stringify({ throughInboundSeq: '1' })
        })).status, 422);
        assert.equal((await request('/v1/conversations/%25')).status, 422);

        const stale = assertValid('ConversationsResponse', await (await request('/v1/conversations?limit=1')).json());
        await archive.ingestBatch([message(key('555@s.whatsapp.net'), 'new-after-list', { occurredAt: '2026-01-04T00:00:00.000Z' })]);
        assert.equal((await request(`/v1/conversations?limit=1&cursor=${stale.nextCursor}`)).status, 410);
        assert.equal((await request('/v1/conversations?limit=0')).status, 422);
        assert.equal((await request('/v1/conversations?limit=1&limit=2')).status, 422);
        assert.equal((await request('/v1/conversations', { signedActor: { ...actor, capabilities: [] } })).status, 403);
        await archive.close();
        const reopened = createArchive({ path: dbPath }); t.after(() => reopened.close());
        await reopened.ready;
        const persisted = await reopened.conversationRows({ actorId: actor.id, accountId: account, channel: 'whatsapp' });
        assert.equal(persisted.find(row => row.id === alice1.message.conversationId).unread_count, 1);
        const otherPersisted = await reopened.conversationRows({ actorId: otherActor.id });
        assert.equal(otherPersisted.find(row => row.id === alice1.message.conversationId).unread_count, 2);
    } finally {
        bus.closeAllConnections(); await new Promise(resolve => bus.close(resolve));
        if (oldSecret === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET;
        else process.env.SDK_PANEL_GATEWAY_SECRET = oldSecret;
    }
});

test('v1 conversation search matches names, archived phones and LIDs without exposing raw identities', async t => {
    const { archive } = await fixture(t);
    const namedJid = '56912345000@s.whatsapp.net';
    const lid = '272048244940855@lid';
    saveContactsDB({ agenda: { phone: '56912345000', lid: null, savedName: 'Ana', estado: 'neutro' } });
    const [named] = await archive.ingestBatch([message(key(namedJid), 'identity-search-name',
        { occurredAt: '2026-01-02T00:00:00.000Z' })]);
    const [anonymous] = await archive.ingestBatch([message({
        accountId: account, channel: 'whatsapp', kind: 'whatsapp_lid', exactValue: lid
    }, 'identity-search-lid', { occurredAt: '2026-01-03T00:00:00.000Z' })]);
    const old = process.env.SDK_PANEL_GATEWAY_SECRET;
    const secret = 'test-conversation-identity-search-secret-32b';
    process.env.SDK_PANEL_GATEWAY_SECRET = secret;
    const bus = startInternalBus({ port: 0, archive });
    await once(bus, 'listening');
    const base = `http://127.0.0.1:${bus.address().port}`;
    const actor = { id: actorId('operator:identity-search'), displayName: 'Operador', capabilities: ['conversations:read'] };
    async function search(value) {
        const path = `/v1/conversations?search=${encodeURIComponent(value)}`;
        const headers = signContext({ secret, actor, requestId: randomUUID(), method: 'GET',
            target: path, body: Buffer.alloc(0) });
        const response = await fetch(base + path, { headers });
        assert.equal(response.status, 200, await response.clone().text());
        return assertValid('ConversationsResponse', await response.json());
    }
    t.after(async () => {
        bus.closeAllConnections(); await new Promise(resolve => bus.close(resolve));
        if (old === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET;
        else process.env.SDK_PANEL_GATEWAY_SECRET = old;
    });

    const byName = await search('ANA');
    assert.deepEqual(byName.items.map(item => item.displayName), ['Ana']);
    assert.deepEqual(byName.items.map(item => item.id), [named.message.conversationId]);

    const byPhone = await search('56912345000');
    assert.deepEqual(byPhone.items.map(item => item.id), [named.message.conversationId]);
    assert.equal(byPhone.items[0].contactPhone, '56912345000');
    const byFormattedPhone = await search('+56 9 1234 5000');
    assert.deepEqual(byFormattedPhone.items.map(item => item.id), [named.message.conversationId]);

    const byLid = await search('272048244940855');
    assert.deepEqual(byLid.items.map(item => item.id), [anonymous.message.conversationId]);
    assert.deepEqual(byLid.items[0].identityFallback, { kind: 'lid', value: '272048244940855' });
    assert.equal(byLid.items[0].displayName ?? null, null);

    assert.equal((await search('56912345000@s.whatsapp.net')).items.length, 0);
    assert.equal((await search('272048244940855@lid')).items.length, 0);
    assert.equal((await search('private')).items.length, 0);
    assert.ok(!JSON.stringify(byPhone).includes('@s.whatsapp.net'));
    assert.ok(!JSON.stringify(byLid).includes('@lid'));
});

test('v1 contact directory merges agenda rows with archived conversations without exposing raw identities', async t => {
    const { archive } = await fixture(t);
    const [ana] = await archive.ingestBatch([message(key('56911111111@s.whatsapp.net'), 'directory-ana',
        { occurredAt: '2026-01-02T00:00:00.000Z' })]);
    saveContactsDB({
        'whatsapp:56911111111': { phone: '56911111111', lid: '272048244940801', savedName: 'Ana', estado: 'neutro', perfil: 'ventas' },
        'whatsapp:56922222222': { phone: '56922222222', lid: '272048244940802', savedName: 'Carla Agenda', estado: 'ignorado', perfil: 'default', isContact: true },
        'whatsapp:56933333333': { phone: '56933333333', lid: null, savedName: null, estado: 'permitido' },
        dupUno: { phone: '56944444444', lid: null, savedName: 'Dup Uno', estado: 'neutro' },
        dupDos: { phone: '56944444444', lid: null, savedName: 'Dup Dos', estado: 'neutro' },
        'telegram:-1001234567890': { phone: null, lid: '-1001234567890', savedName: 'Admin Telegram', estado: 'neutro' }
    });
    const old = process.env.SDK_PANEL_GATEWAY_SECRET;
    const secret = 'test-contact-directory-boundary-secret-32b';
    process.env.SDK_PANEL_GATEWAY_SECRET = secret;
    const bus = startInternalBus({ port: 0, archive });
    await once(bus, 'listening');
    const base = `http://127.0.0.1:${bus.address().port}`;
    const actor = { id: actorId('operator:directory'), displayName: 'Operador', capabilities: ['conversations:read'] };
    const otherActor = { id: actorId('operator:directory-other'), displayName: 'Otra persona', capabilities: ['conversations:read'] };
    async function directory(path, signedActor = actor) {
        const headers = signContext({ secret, actor: signedActor, requestId: randomUUID(), method: 'GET',
            target: path, body: Buffer.alloc(0) });
        return fetch(base + path, { headers });
    }
    async function list(path, signedActor) {
        const response = await directory(path, signedActor);
        assert.equal(response.status, 200, await response.clone().text());
        return assertValid('ContactDirectoryResponse', await response.json());
    }
    t.after(async () => {
        bus.closeAllConnections(); await new Promise(resolve => bus.close(resolve));
        if (old === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET;
        else process.env.SDK_PANEL_GATEWAY_SECRET = old;
    });

    const all = await list('/v1/contacts?limit=100');
    assert.equal(all.items.length, 5);
    const byName = new Map(all.items.map(item => [item.displayName, item]));
    const anaItem = byName.get('Ana');
    assert.equal(anaItem.id, ana.message.conversationId);
    assert.equal(anaItem.conversationId, ana.message.conversationId);
    assert.equal(anaItem.contactPhone, '56911111111');
    assert.equal(anaItem.accessPolicy, 'neutral');
    assert.equal(anaItem.profileKey, null);
    assert.equal(anaItem.requiresReview, false);

    const carla = byName.get('Carla Agenda');
    assert.equal(carla.conversationId, null);
    assert.match(carla.id, /^[0-9a-f-]{36}$/);
    assert.notEqual(carla.id, anaItem.id);
    assert.equal(carla.accessPolicy, 'ignored');
    assert.equal(carla.profileKey, null);
    assert.equal(carla.contactPhone, '56922222222');
    assert.equal(carla.identityFallback, null);

    const unnamed = all.items.find(item => item.contactPhone === '56933333333');
    assert.equal(unnamed.displayName, null);
    assert.deepEqual(unnamed.identityFallback, { kind: 'phone', value: '56933333333' });
    assert.equal(unnamed.accessPolicy, 'allowed');
    assert.equal(unnamed.conversationId, null);

    const dups = all.items.filter(item => item.displayName && item.displayName.startsWith('Dup'));
    assert.equal(dups.length, 2);
    for (const dup of dups) {
        assert.equal(dup.contactPhone, null);
        assert.equal(dup.requiresReview, true);
        assert.equal(dup.conversationId, null);
    }

    const raw = JSON.stringify(all);
    assert.ok(!raw.includes('@s.whatsapp.net'));
    assert.ok(!raw.includes('@lid'));
    assert.ok(!raw.includes('Admin Telegram'));
    assert.ok(!raw.includes('whatsapp:569'));

    const secondRead = await list('/v1/contacts?limit=100');
    assert.equal(secondRead.items.find(item => item.displayName === 'Carla Agenda').id, carla.id);

    assert.deepEqual((await list('/v1/contacts?search=272048244940802')).items.map(item => item.displayName), ['Carla Agenda']);
    assert.deepEqual((await list('/v1/contacts?search=' + encodeURIComponent('+56 9 2222 2222'))).items.map(item => item.displayName), ['Carla Agenda']);
    assert.equal((await list('/v1/contacts?search=56922222222@s.whatsapp.net')).items.length, 0);
    assert.equal((await list('/v1/contacts?soloSinConversacion=true&limit=100')).items.length, 4);
    assert.deepEqual((await list('/v1/contacts?accessPolicy=ignored')).items.map(item => item.displayName), ['Carla Agenda']);

    const collected = [];
    let cursor = null;
    do {
        const page = await list('/v1/contacts?limit=2' + (cursor ? `&cursor=${cursor}` : ''));
        collected.push(...page.items.map(item => item.id));
        cursor = page.nextCursor;
    } while (cursor);
    assert.equal(collected.length, 5);
    assert.equal(new Set(collected).size, 5);

    const first = await list('/v1/contacts?limit=2');
    const tampered = `${first.nextCursor[0] === 'A' ? 'B' : 'A'}${first.nextCursor.slice(1)}`;
    assert.equal((await directory(`/v1/contacts?limit=2&cursor=${tampered}`)).status, 410);
    assert.equal((await directory(`/v1/contacts?limit=2&cursor=${first.nextCursor}`, otherActor)).status, 410);
    assert.equal((await directory('/v1/contacts', { ...actor, capabilities: [] })).status, 403);
    assert.equal((await directory('/v1/contacts?limit=0')).status, 422);
    assert.equal((await directory('/v1/contacts?soloSinConversacion=si')).status, 422);
    assert.equal((await directory('/v1/contacts?cursor=x&cursor=y')).status, 422);
});

test('F6.2 and F7 summary migrations preserve v9 watermarks without replaying old messages', async t => {
    const { archive, dbPath } = await fixture(t);
    const [created] = await archive.ingestBatch([message()]);
    const conversationId = created.message.conversationId;
    assert.equal(created.message.inboundSeq, '1');
    await archive.close();

    const db = new DatabaseSync(dbPath);
    db.exec(`DROP TRIGGER IF EXISTS messages_search_insert; DROP TRIGGER IF EXISTS messages_search_update;
        DROP TRIGGER IF EXISTS messages_search_delete; DROP TABLE IF EXISTS message_search;
        DROP TABLE attachments; DROP INDEX messages_summary_period; DROP INDEX outbound_intents_summary_period;
        DROP INDEX outbound_intents_retention; ALTER TABLE outbound_intents DROP COLUMN redacted_at;
        ALTER TABLE outbound_intents DROP COLUMN payload_fingerprint;
        DROP INDEX legacy_dispatch_resume_metadata; ALTER TABLE legacy_dispatch DROP COLUMN resume_metadata;
        ALTER TABLE conversations DROP COLUMN handled_inbound_seq;
        ALTER TABLE conversations DROP COLUMN resume_after_inbound_seq;
        DROP TABLE telegram_admin_inbox;
        DROP TABLE assistant_tool_invocations;
        PRAGMA user_version=9;`);
    db.close();

    const migrated = createArchive({ path: dbPath });
    t.after(() => migrated.close());
    assert.equal((await migrated.ready).schemaVersion, 17);
    const row = await migrated.conversation(conversationId);
    assert.equal(row.handled_inbound_seq, '1');
    assert.equal(row.resume_after_inbound_seq, '1');
});

test('startup failure rejects readiness and queued calls, never creates placeholder snapshots', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-bad-archive-'));
    const bad = path.join(dir, 'not-a-directory'); await fs.writeFile(bad, 'fixture');
    const archive = createArchive({ path: path.join(bad, 'db') });
    t.after(async () => { await archive.close(); await fs.rm(dir, { recursive: true, force: true }); });
    await assert.rejects(archive.ready); await assert.rejects(archive.snapshot());
});

test('RPC freezes caller input before readiness and preserves sequence precision above 2^53', async t => {
    const { archive, dbPath } = await fixture(t);
    const record = message();
    const pending = archive.ingestBatch([record]);
    record.content.text = 'mutated after admission';
    const [created] = await pending;
    assert.equal(created.message.content.text, message().content.text);
    await archive.close();
    const script = `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec("UPDATE archive_meta SET seq='9007199254740992';UPDATE conversations SET inbound_seq='9007199254740992',aggregate_version='9007199254740992';");d.close();`;
    const child = spawn(process.execPath, ['-e', script, dbPath], { stdio: 'ignore' });
    assert.deepEqual(await once(child, 'exit'), [0, null]);
    const reopened = createArchive({ path: dbPath }); t.after(() => reopened.close());
    const [next] = await reopened.ingestBatch([message(key(), 'next')]);
    assert.equal(next.message.inboundSeq, '9007199254740993');
    assert.equal(next.event.data.aggregateVersion, '9007199254740993');
    assert.equal(next.event.cursor.seq, '9007199254740993');
    await reopened.close();
});

test('dedup hash ignores object property order and distinguishes oversized bodies with identical byte counts', async t => {
    const { archive } = await fixture(t);
    const [created] = await archive.ingestBatch([message()]);
    const [duplicate] = await archive.ingestBatch([message(key(), '1', { content: { text: message().content.text, type: 'text' } })]);
    assert.equal(duplicate.messageId, created.message.id);
    await archive.ingestBatch([message(key(), 'huge', { content: { type: 'text', text: 'a'.repeat(65537) } })]);
    const [conflict] = await archive.ingestBatch([message(key(), 'huge', { content: { type: 'text', text: 'b'.repeat(65537) } })]);
    assert.equal(conflict.status, 'quarantined');
});
