const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetJournal } = require('../services/resetJournal');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { startRetention } = require('../services/conversations/retention');
const { withTempDbPaths } = require('./helpers/tmpPaths');

function deferred() {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    return { ready, release };
}

test('quiescence waits for an active archive retention sweep before Brain purge', { timeout: 10000 }, async t => {
    const temp = withTempDbPaths();
    t.after(temp.restore);
    const previousQueuePath = process.env.SDK_MESSAGE_QUEUE_PATH;
    const previousBroadcastPath = process.env.SDK_BROADCAST_DB_PATH;
    process.env.SDK_MESSAGE_QUEUE_PATH = path.join(temp.tmpDir, 'queue', 'pending_messages.jsonl');
    process.env.SDK_BROADCAST_DB_PATH = path.join(temp.tmpDir, 'broadcasts.json');
    t.after(() => {
        if (previousQueuePath === undefined) delete process.env.SDK_MESSAGE_QUEUE_PATH;
        else process.env.SDK_MESSAGE_QUEUE_PATH = previousQueuePath;
        if (previousBroadcastPath === undefined) delete process.env.SDK_BROADCAST_DB_PATH;
        else process.env.SDK_BROADCAST_DB_PATH = previousBroadcastPath;
    });
    const { registerGatewayResetRetention } = require('../services/gatewayResetWriters');

    let dailySweep;
    let cleared = false;
    const fakeTimer = { unref() {} };
    t.mock.method(global, 'setInterval', callback => { dailySweep = callback; return fakeTimer; });
    t.mock.method(global, 'clearInterval', timer => { assert.equal(timer, fakeTimer); cleared = true; });

    const sweepStarted = deferred();
    const finishSweep = deferred();
    let sweeps = 0;
    const retention = await startRetention({ async purge() {
        sweeps++;
        if (sweeps === 1) return { remaining: false };
        sweepStarted.release();
        await finishSweep.ready;
        return { remaining: false };
    } }, () => assert.fail('retention errors must reach the fixture'));

    const lifecycle = createResetLifecycle();
    registerGatewayResetRetention(lifecycle, retention);
    const journal = createResetJournal(temp.tmpDir);
    let brainPurges = 0;
    const coordinator = createResetCoordinator({
        lifecycle,
        journal,
        preflight: async () => true,
        purge: async resetId => {
            brainPurges++;
            return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
                providers: { policy: 'preserve', reset: false }, checkpoint: { busy: false } };
        },
        closeResources: async () => retention.close(),
        wipe: async () => ({ errors: [], deleted: [], missing: [] })
    });

    dailySweep();
    await sweepStarted.ready;
    const running = coordinator.run('retention-drain');
    await nextTurn();

    assert.equal(lifecycle.phase, 'quiescing');
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(cleared, true, 'the daily timer is cancelled when quiescence starts');
    assert.equal(brainPurges, 0, 'Brain purge waits for the active archive sweep');

    finishSweep.release();
    assert.equal((await running).code, 'RESET_RESTART_PENDING');
    assert.equal(brainPurges, 1);
    assert.equal(journal.read().phase, 'restart_pending');
});
