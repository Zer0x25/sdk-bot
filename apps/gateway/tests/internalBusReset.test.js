/* global AbortController */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { actorId, signContext } = require('../lib/panelContext');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetJournal } = require('../services/resetJournal');
const { withTempDbPaths } = require('./helpers/tmpPaths');

const secret = 'test-only-reset-bus-secret-over-32-bytes';
const actor = { id: actorId('reset-bus-fixture'), displayName: 'Operador',
    capabilities: ['admin:write', 'conversations:read'] };

function deferred() {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    return { ready, release };
}

async function setup(t, { archive, signed = true } = {}) {
    const temp = withTempDbPaths();
    t.after(() => temp.restore());
    const oldSecret = process.env.SDK_PANEL_GATEWAY_SECRET;
    const oldHost = process.env.INTERNAL_BUS_HOST;
    process.env.INTERNAL_BUS_HOST = '127.0.0.1';
    if (signed) process.env.SDK_PANEL_GATEWAY_SECRET = secret;
    else delete process.env.SDK_PANEL_GATEWAY_SECRET;
    t.after(() => {
        if (oldSecret === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET;
        else process.env.SDK_PANEL_GATEWAY_SECRET = oldSecret;
        if (oldHost === undefined) delete process.env.INTERNAL_BUS_HOST;
        else process.env.INTERNAL_BUS_HOST = oldHost;
    });
    const bus = require('../services/internalBus');
    const lifecycle = createResetLifecycle();
    const server = bus.startInternalBus({ port: 0, lifecycle, archive });
    await once(server, 'listening');
    t.after(async () => {
        bus.clearSock();
        bus.resetQrForTests();
        bus.setPairingCodeRequester(null);
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    });

    function request(target, { method = 'GET', body, authorize = signed, requester = actor, signal } = {}) {
        const headers = authorize
            ? signContext({ secret, actor: requester, requestId: randomUUID(), method, target, body: Buffer.from(body ?? '') })
            : {};
        return fetch('http://127.0.0.1:' + server.address().port + target, { method, headers, body, signal });
    }
    return { bus, lifecycle, request };
}

test('quiescence closes all three SSE routes and waits for admitted legacy and v1 work', { timeout: 10000 }, async t => {
    const enteredRead = deferred();
    const finishRead = deferred();
    const snapshot = { dataEpoch: randomUUID(), seq: '0' };
    let snapshots = 0;
    let emit;
    const unsubscribed = deferred();
    const archive = {
        onEvent(listener) {
            emit = listener;
            return () => { emit = null; unsubscribed.release(); };
        },
        eventsPage() { assert.fail('initial SSE should have no backlog'); },
        async snapshot() {
            if (++snapshots === 2) {
                enteredRead.release();
                await finishRead.ready;
            }
            return snapshot;
        }
    };
    const { bus, lifecycle, request } = await setup(t, { archive });
    const enteredSend = deferred();
    const finishSend = deferred();
    let sends = 0;
    bus.setSock({ sendMessage: async () => {
        sends++;
        enteredSend.release();
        await finishSend.ready;
    } });

    const denied = await request('/v1/events', { requester: { ...actor, capabilities: [] } });
    assert.equal(denied.status, 403);
    assert.equal(snapshots, 0);
    const reset = { method: 'POST', body: JSON.stringify({ confirm: true, clean: true }) };
    const disabled = await request('/reset', reset);
    assert.equal(disabled.status, 503);
    assert.equal((await disabled.json()).code, 'RESET_FACTORY_DISABLED');
    assert.equal(lifecycle.phase, 'ready');

    const streams = await Promise.all(['/qr', '/logs?history=0', '/v1/events'].map(target => request(target)));
    const readers = await Promise.all(streams.map(async response => {
        assert.equal(response.status, 200);
        const reader = response.body.getReader();
        assert.equal((await reader.read()).done, false);
        return reader;
    }));
    // A different epoch requires a new archive snapshot in the background SSE drain.
    emit({ schemaVersion: 1, cursor: { dataEpoch: randomUUID(), seq: '1' }, type: 'resync.required',
        occurredAt: '2026-10-20T12:00:00.000Z', data: { reason: 'epoch_changed' } });

    const client = new AbortController();
    const notify = { method: 'POST', body: JSON.stringify({ jid: 'fixture', message: 'fixture', idempotencyKey: 'one' }) };
    const sending = assert.rejects(request('/notify', { ...notify, signal: client.signal }), { name: 'AbortError' });
    await Promise.all([enteredSend.ready, enteredRead.ready]);
    client.abort();
    await sending;

    let drained = false;
    const quiescing = lifecycle.quiesce().then(result => { drained = true; return result; });
    await unsubscribed.ready;
    await Promise.all(readers.map(async reader => {
        try {
            while (!(await reader.read()).done) { /* queued frames */ }
        } catch (error) { assert.equal(error.name, 'TypeError'); }
    }));
    assert.equal(drained, false);
    for (const [target, options] of [['/notify', notify], ['/v1/session', {}], ['/reset', reset]]) {
        const response = await request(target, options);
        assert.equal(response.status, 503);
        assert.equal((await response.json()).error.code, 'SERVICE_UNAVAILABLE');
    }
    assert.equal((await request('/reset', { ...reset, authorize: false })).status, 401);
    assert.equal(sends, 1);
    assert.equal(snapshots, 2);

    finishSend.release();
    await nextTurn();
    assert.equal(drained, false, 'closing SSE must also wait for its in-flight archive read');
    finishRead.release();
    assert.deepEqual(await quiescing, { ok: true });
});

test('a timed-out local legacy pairing call blocks purge until the quiescence deadline', { timeout: 10000 }, async t => {
    const { bus, lifecycle, request } = await setup(t, { signed: false });
    const transport = deferred();
    bus.resetQrForTests();
    bus.setPairingCodeTimeoutForTests(10);
    bus.setPairingCodeRequester(() => transport.ready);
    t.after(() => {
        transport.release();
        bus.setPairingCodeTimeoutForTests(20000);
    });
    const pairing = { method: 'POST', body: JSON.stringify({ phone: '56911111111' }) };
    const response = await request('/pairing', pairing);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, false);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-bus-journal-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const journal = createResetJournal(dir);
    let purges = 0;
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true, timeoutMs: 100,
        purge: async () => { purges++; },
        closeResources: async () => {},
        wipe: async () => {}
    });
    const result = await coordinator.run('timed-out-legacy-pairing');
    assert.equal(result.code, 'RESET_QUIESCE_TIMEOUT');
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(purges, 0);
    assert.equal((await request('/pairing', pairing)).status, 503);
    transport.release();
});
