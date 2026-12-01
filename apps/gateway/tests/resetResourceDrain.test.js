const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { registerResetResourceDrain } = require('../services/resetResourceDrain');
const { createLegacyDispatchPump } = require('../services/conversations/legacyDispatch');
const { createResetCoordinator } = require('../services/resetCoordinator');

test('real dispatch pump and adapter are awaited before quiescence', async () => {
    let release, started, adapterDone = false;
    const entered = new Promise(resolve => { started = resolve; });
    const archive = { pendingLegacyDispatches: () => new Promise(resolve => { release = resolve; started(); }) };
    const pump = createLegacyDispatchPump({ archive, dispatch: async () => {}, isReady: () => true });
    const lifecycle = createResetLifecycle();
    registerResetResourceDrain(lifecycle, { pumps: [pump], adapters: [{ async disconnect() { adapterDone = true; } }] });
    const running = pump.trigger(); await entered;
    const draining = lifecycle.quiesce(1000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(adapterDone, true); assert.equal(lifecycle.phase, 'quiescing');
    release([]); await running;
    assert.deepEqual(await draining, { ok: true });
});

test('failed adapter close makes quiescence terminal while other resources close', async () => {
    const lifecycle = createResetLifecycle(); let pumpClosed = false;
    registerResetResourceDrain(lifecycle, { pumps: [{ async close() { pumpClosed = true; } }],
        adapters: [{ async disconnect() { throw Error('fixture'); } }] });
    const result = await lifecycle.quiesce(500);
    assert.equal(result.ok, false);
    // Finding #3: the specific drain code is no longer flattened away.
    assert.equal(result.code, 'RESET_CLOSE_FAILED');
    assert.deepEqual(result.causes.map(cause => cause.code), ['RESET_RESOURCE_DRAIN_FAILED']);
    assert.equal(pumpClosed, true); assert.equal(lifecycle.phase, 'terminal');
});

test('asynchronous failure of a registered resource survives the drain and reaches the coordinator', async () => {
    const lifecycle = createResetLifecycle();
    let release;
    const failing = { disconnect: () => new Promise((_, reject) => { release = reject; }) };
    registerResetResourceDrain(lifecycle, { pumps: [], adapters: [failing] });
    const journal = { needsRecovery: () => false, begin() {}, mark() {} };
    const coordinator = createResetCoordinator({ lifecycle, journal, timeoutMs: 1000, preflight: async () => true,
        purge: async () => ({ resetId: 'x', epoch: 1, providers: { policy: 'preserve', reset: false } }),
        closeResources: async () => {}, wipe: async () => ({ errors: [] }) });
    const running = coordinator.run('async-drain');
    await new Promise(resolve => setImmediate(resolve));
    release(Object.assign(new Error('no se pudieron detener todos los recursos.'), { code: 'RESET_RESOURCE_DRAIN_FAILED' }));
    const result = await running;
    // The coordinator must not reach purge when the drain fails asynchronously.
    assert.equal(result.ok, false);
    assert.equal(result.code, 'RESET_CLOSE_FAILED');
    assert.deepEqual(result.causes.map(cause => cause.code), ['RESET_RESOURCE_DRAIN_FAILED']);
    assert.equal(result.purged, false);
    assert.equal(lifecycle.phase, 'terminal');
});

test('hanging adapter prevents coordinator from attempting Brain purge', async () => {
    const lifecycle = createResetLifecycle(); let release, purges = 0;
    registerResetResourceDrain(lifecycle, { pumps: [], adapters: [{ disconnect() { return new Promise(resolve => { release = resolve; }); } }] });
    const journal = { needsRecovery: () => false, begin() {}, mark() {} };
    const coordinator = createResetCoordinator({ lifecycle, journal, timeoutMs: 20, preflight: async () => true,
        purge: async () => { purges++; }, closeResources: async () => {}, wipe: async () => ({ errors: [] }) });
    const result = await coordinator.run('fixture');
    assert.equal(result.code, 'RESET_QUIESCE_TIMEOUT'); assert.equal(result.purged, false);
    assert.equal(purges, 0); assert.equal(lifecycle.phase, 'terminal');
    release();
});