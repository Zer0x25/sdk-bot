/* global AbortController */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setImmediate: nextTurn, setTimeout: delay } = require('node:timers/promises');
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

async function setup(t, { archive, signed = true, processEffectDeps, requestFactoryReset, scheduleResetRestart } = {}) {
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
    const server = bus.startInternalBus({ port: 0, lifecycle, archive, processEffectDeps, requestFactoryReset, scheduleResetRestart });
    await once(server, 'listening');
    t.after(async () => {
        bus.resetInProgressForTests();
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
    return { bus, lifecycle, request, tmpDir: temp.tmpDir };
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

const postAction = { method: 'POST', body: JSON.stringify({ confirm: true }) };

function verifyPurgeBlocked(lifecycle, dir, resetId) {
    const journal = createResetJournal(dir);
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true,
        purge: async () => assert.fail('purged during a legacy process effect'),
        closeResources: async () => assert.fail('closed resources during a legacy process effect'),
        wipe: async () => assert.fail('wiped during a legacy process effect')
    });
    return coordinator.run(resetId).then(result => {
        assert.equal(result.code, 'RESET_CLOSE_FAILED');
        assert.equal(result.purged, false);
        assert.equal(journal.read().phase, 'quiescing');
        return result.causes.map(cause => cause.code);
    });
}

test('quiescence cancels the pending restart acknowledged by the signed bus', { timeout: 10000 }, async t => {
    delete process.env.SDK_RESET_NO_EXIT;
    const resolveAction = t.mock.fn(() => null);
    const exec = t.mock.fn();
    const exit = t.mock.fn();
    const { lifecycle, request } = await setup(t, { processEffectDeps: { restartDeps: { resolveAction, exec, exit } } });
    const response = await request('/restart', postAction);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
    assert.deepEqual(await lifecycle.quiesce(), { ok: true });
    assert.equal((await request('/restart', postAction)).status, 503);
    await delay(550);
    for (const effect of [resolveAction, exec, exit]) assert.equal(effect.mock.callCount(), 0);
});

test('a dispatched systemctl request blocks purge and cannot fall back to exit during quiescence', { timeout: 10000 }, async t => {
    delete process.env.SDK_RESET_NO_EXIT;
    const dispatched = deferred();
    const exit = t.mock.fn();
    const { lifecycle, request, tmpDir } = await setup(t, { processEffectDeps: { restartDeps: {
        resolveAction: () => ({ scope: 'user', args: ['--user'], unit: 'gateway-fixture' }),
        exec: (command, args, done) => dispatched.release({ command, args, done }),
        exit
    } } });
    assert.equal((await (await request('/restart', postAction)).json()).success, true);
    const { command, args, done } = await dispatched.ready;
    assert.deepEqual([command, ...args], ['systemctl', '--user', 'restart', 'gateway-fixture']);
    assert.deepEqual(await verifyPurgeBlocked(lifecycle, tmpDir, 'legacy-restart'), ['RESET_LEGACY_RESTART_DISPATCHED']);
    done(new Error('fixture systemctl failure after submission'));
    assert.equal(exit.mock.callCount(), 0);
});

test('a reconnect failure after quiescence begins cannot schedule a legacy restart', { timeout: 10000 }, async t => {
    delete process.env.SDK_RESET_NO_EXIT;
    const exit = t.mock.fn();
    const resolveAction = t.mock.fn(() => null);
    const { bus, lifecycle, request, tmpDir } = await setup(t, { processEffectDeps: { restartDeps: { resolveAction, exit } } });
    const authPath = path.join(tmpDir, 'pairing-auth');
    fs.mkdirSync(authPath);
    const previousAuth = process.env.SDK_AUTH_DIR;
    process.env.SDK_AUTH_DIR = authPath;
    t.after(() => {
        if (previousAuth === undefined) delete process.env.SDK_AUTH_DIR;
        else process.env.SDK_AUTH_DIR = previousAuth;
    });
    const entered = deferred();
    const reconnect = deferred();
    bus.setResetReconnect(async () => {
        entered.release();
        await reconnect.ready;
        throw new Error('fixture reconnect failure');
    });
    const response = request('/reset', postAction);
    await entered.ready;
    const draining = lifecycle.quiesce();
    reconnect.release();
    assert.equal((await response).status, 503);
    assert.deepEqual(await draining, { ok: true });
    await delay(550);
    assert.equal(resolveAction.mock.callCount(), 0);
    assert.equal(exit.mock.callCount(), 0);
});

test('Brain spawn is single-flight and its lifetime blocks purging', { timeout: 10000 }, async t => {
    const child = new EventEmitter();
    child.unref = t.mock.fn();
    const launch = deferred();
    const spawnBrain = t.mock.fn((command, args, opts) => {
        launch.release({ command, args, opts });
        return child;
    });
    const { lifecycle, request, tmpDir } = await setup(t, { processEffectDeps: { spawnBrain } });
    const first = request('/brain/start', postAction);
    const { command, args, opts } = await launch.ready;
    assert.equal(command.endsWith(path.join('brain', 'venv', 'bin', 'python')), true);
    assert.deepEqual(args, ['main.py']);
    assert.equal(opts.cwd.endsWith(path.join('apps', 'brain')), true);
    assert.equal(opts.detached, true);
    assert.equal((await (await request('/brain/start', postAction)).json()).success, false);
    assert.equal(spawnBrain.mock.callCount(), 1);
    const result = verifyPurgeBlocked(lifecycle, tmpDir, 'legacy-brain');
    await nextTurn();
    assert.equal(lifecycle.phase, 'quiescing');
    child.pid = 12345;
    child.emit('spawn');
    child.emit('error', Error('fixture error after spawn'));
    assert.equal((await (await first).json()).success, true);
    assert.equal(child.unref.mock.callCount(), 1);
    assert.deepEqual(await result, ['RESET_LEGACY_BRAIN_ACTIVE']);
    assert.equal((await request('/brain/start', postAction)).status, 503);
    child.emit('exit', 0);
});

test('a failed Brain spawn can be retried, and an observed child exit releases the guard', { timeout: 10000 }, async t => {
    let attempts = 0;
    const exited = deferred();
    const spawnBrain = t.mock.fn((_command, _args, opts) => {
        if (++attempts === 1) return spawn(path.join(tmpDir, 'missing-python'), [], opts);
        const child = spawn(process.execPath, ['-e', 'process.exit(0)'], opts);
        child.once('exit', exited.release);
        return child;
    });
    const { lifecycle, request, tmpDir } = await setup(t, { processEffectDeps: { spawnBrain } });
    assert.equal((await (await request('/brain/start', postAction)).json()).success, false);
    assert.equal((await (await request('/brain/start', postAction)).json()).success, true);
    assert.equal(spawnBrain.mock.callCount(), 2);
    assert.equal(await exited.ready, 0);
    assert.deepEqual(await lifecycle.quiesce(), { ok: true });
});

test('a signed factory reset drains admitted work without waiting for its own HTTP operation', { timeout: 10000 }, async t => {
    const resetBody = JSON.stringify({ confirm: true, clean: true });
    const quiescing = deferred();
    const finishAdmittedWork = deferred();
    const admittedWorkStarted = deferred();
    const purgeStarted = deferred();
    let factoryRequests = 0;
    let purges = 0;
    let coordinator;
    const { lifecycle, request } = await setup(t, {
        requestFactoryReset: async () => {
            factoryRequests++;
            const result = await coordinator.run('signed-http-reset');
            return { success: result.ok, code: result.code, message: 'fixture result', report: result.report };
        }
    });

    lifecycle.registerQuiescer(() => quiescing.release());
    const admittedWork = lifecycle.trackOperation(async () => {
        admittedWorkStarted.release();
        await finishAdmittedWork.ready;
    });
    await admittedWorkStarted.ready;

    const journalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-bus-http-journal-'));
    t.after(() => fs.rmSync(journalDir, { recursive: true, force: true }));
    const journal = createResetJournal(journalDir);
    coordinator = createResetCoordinator({
        lifecycle,
        journal,
        preflight: async () => true,
        timeoutMs: 1000,
        purge: async resetId => {
            purges++;
            purgeStarted.release();
            return {
                resetId,
                epoch: 1,
                cleared: { messages: 0, generations: 0 },
                checkpoint: { busy: false },
                providers: { policy: 'preserve', reset: false }
            };
        },
        closeResources: async () => {},
        wipe: async () => ({ errors: [], deleted: [], missing: [] })
    });

    assert.equal((await request('/reset', { method: 'POST', body: resetBody, authorize: false })).status, 401);
    assert.equal(factoryRequests, 0, 'unauthenticated requests never enter the reset coordinator');
    assert.equal((await request('/reset', { method: 'POST', body: JSON.stringify({ confirm: false, clean: true }) })).status, 400);
    assert.equal(factoryRequests, 0, 'unconfirmed requests never enter the reset coordinator');

    const responsePromise = request('/reset', { method: 'POST', body: resetBody });
    await quiescing.ready;
    assert.equal(lifecycle.phase, 'quiescing');
    assert.equal(purges, 0, 'the existing operation still holds the drain');
    assert.equal((await request('/status')).status, 503, 'new work is rejected during the drain');

    finishAdmittedWork.release();
    await admittedWork;
    await purgeStarted.ready;
    const response = await responsePromise;
    assert.equal(response.status, 200);
    assert.equal((await response.json()).code, 'RESET_RESTART_PENDING');
    assert.equal(factoryRequests, 1);
    assert.equal(purges, 1);
    assert.equal(journal.read().phase, 'restart_pending');
});

test('HTTP reset dispatches restart after the successful response finishes', async t => {
    const order = [];
    const { request } = await setup(t, {
        requestFactoryReset: async () => ({ success: true, code: 'RESET_RESTART_PENDING', message: 'fixture' }),
        scheduleResetRestart: result => { order.push(['restart', result.code]); }
    });

    const response = await request('/reset', {
        method: 'POST', body: JSON.stringify({ confirm: true, clean: true })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).code, 'RESET_RESTART_PENDING');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(order, [['restart', 'RESET_RESTART_PENDING']]);
});

test('HTTP reset never dispatches restart after a partial result', async t => {
    const order = [];
    const { request } = await setup(t, {
        requestFactoryReset: async () => ({ success: false, code: 'RESET_PARTIAL', message: 'fixture' }),
        scheduleResetRestart: () => { order.push('restart'); }
    });

    const response = await request('/reset', {
        method: 'POST', body: JSON.stringify({ confirm: true, clean: true })
    });
    assert.equal((await response.json()).code, 'RESET_PARTIAL');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(order, []);
});
