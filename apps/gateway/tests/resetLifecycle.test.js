const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createResetLifecycle } = require('../services/resetLifecycle');

test('quiesce blocks admission, closes timers and streams, waits for admitted work', async () => {
    const lifecycle = createResetLifecycle();
    let release, cancelled = 0, closed = 0;
    const operation = lifecycle.trackOperation(() => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    lifecycle.registerTimer(() => cancelled++);
    lifecycle.registerStream(() => closed++);
    const drained = lifecycle.quiesce(1000);
    assert.throws(() => lifecycle.trackOperation(() => {}), { code: 'RESET_NOT_READY' });
    await Promise.resolve();
    assert.equal(cancelled, 1); assert.equal(closed, 1);
    assert.equal(lifecycle.phase, 'quiescing');
    release(); await operation;
    assert.deepEqual(await drained, { ok: true });
    assert.equal(lifecycle.phase, 'quiescent');
});

test('only the handler that confirms reset is excluded from quiesce', async () => {
    const lifecycle = createResetLifecycle();
    let releaseInitiator, releaseOrdinary, markResetInitiator;
    const initiator = lifecycle.trackOperation((_signal, mark) => {
        markResetInitiator = mark;
        return new Promise(resolve => { releaseInitiator = resolve; });
    });
    const ordinary = lifecycle.trackOperation(() => new Promise(resolve => { releaseOrdinary = resolve; }));
    await new Promise(resolve => setImmediate(resolve));

    markResetInitiator();
    const draining = lifecycle.quiesce(1000);
    releaseOrdinary();
    await ordinary;
    assert.deepEqual(await draining, { ok: true });
    assert.equal(lifecycle.phase, 'quiescent');

    // The actual reset coordinator completes the initiator after quiescence.
    releaseInitiator();
    await initiator;
});

test('undrained work is terminal and does not reopen admission', async () => {
    const lifecycle = createResetLifecycle();
    let release;
    const operation = lifecycle.trackOperation(() => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    assert.deepEqual(await lifecycle.quiesce(5), { ok: false, code: 'RESET_QUIESCE_TIMEOUT' });
    assert.equal(lifecycle.phase, 'terminal');
    assert.throws(() => lifecycle.assertReady(), { code: 'RESET_NOT_READY' });
    release(); await operation;
});

test('close failure is terminal and all closers are attempted', async () => {
    const lifecycle = createResetLifecycle();
    let closed = 0;
    lifecycle.registerStream(() => { throw Error('fixture'); });
    lifecycle.registerStream(() => closed++);
    // A closer without a code keeps `causes` empty rather than inventing one.
    assert.deepEqual(await lifecycle.quiesce(), { ok: false, code: 'RESET_CLOSE_FAILED', causes: [] });
    assert.equal(closed, 1); assert.equal(lifecycle.phase, 'terminal');
});

test('asynchronous closer failure is terminal', async () => {
    const lifecycle = createResetLifecycle();
    lifecycle.registerStream(async () => { throw Error('fixture'); });
    assert.deepEqual(await lifecycle.quiesce(), { ok: false, code: 'RESET_CLOSE_FAILED', causes: [] });
    assert.equal(lifecycle.phase, 'terminal');
});

test('close failure carries the specific cause instead of flattening it', async () => {
    const lifecycle = createResetLifecycle();
    let closed = 0;
    lifecycle.registerStream(() => { throw Object.assign(new Error('no se pudieron detener todos los recursos.'), { code: 'RESET_RESOURCE_DRAIN_FAILED' }); });
    lifecycle.registerStream(() => closed++);
    const result = await lifecycle.quiesce(500);
    assert.equal(result.ok, false);
    // Finding #3: a drain failure must keep its own code as the cause.
    assert.equal(result.code, 'RESET_CLOSE_FAILED');
    assert.deepEqual(result.causes.map(cause => cause.code), ['RESET_RESOURCE_DRAIN_FAILED']);
    assert.equal(closed, 1); assert.equal(lifecycle.phase, 'terminal');
});

test('an admitted operation that fails after quiesce is reported as a cause', async () => {
    const lifecycle = createResetLifecycle();
    lifecycle.registerStream(() => {});
    const failing = lifecycle.trackOperation(() => Promise.reject(Object.assign(new Error('escritura rechazada'), { code: 'RESET_WRITE_FAILED' })));
    // Attach the observation before the rejection can surface anywhere.
    const observed = failing.then(() => null, error => error);
    await Promise.resolve();
    const result = await lifecycle.quiesce(500);
    assert.equal(result.ok, false);
    assert.deepEqual(result.causes.map(cause => cause.code), ['RESET_WRITE_FAILED']);
    assert.equal(lifecycle.phase, 'terminal');
    // The caller still receives the original rejection of its own operation.
    assert.equal((await observed).code, 'RESET_WRITE_FAILED');
});
