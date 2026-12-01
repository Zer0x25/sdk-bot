const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetJournal } = require('../services/resetJournal');
const { createResetCoordinator } = require('../services/resetCoordinator');

function fixture() {
    assert.equal(process.env.SDK_RESET_ISOLATED, '1');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-single-use-'));
    assert.ok(dir.startsWith('/tmp/'));
    return dir;
}

function memoryReceipt(resetId) {
    return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 }, checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false } };
}

// Finding #2: `started` never released, so retries and alternative routes kept
// receiving RESET_IN_PROGRESS forever instead of the real cause.
test('pre-purge failure releases the gate so a new attempt reports its real cause', async () => {
    const dir = fixture(), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let purges = 0;
    const coordinator = createResetCoordinator({ lifecycle, journal,
        purge: async () => { purges++; }, closeResources: async () => {}, wipe: async () => ({ errors: [] }) });
    assert.deepEqual(await coordinator.run('attempt-fail'), { ok: false, code: 'RESET_WIPE_UNAVAILABLE', purged: false });
    // Same instance, second attempt: the real code again, never a permanent latch.
    assert.deepEqual(await coordinator.run('attempt-fail-2'), { ok: false, code: 'RESET_WIPE_UNAVAILABLE', purged: false });
    assert.equal(purges, 0);
    assert.equal(noJournal(dir), true);
});

test('quiescence failure releases the gate while leaving recovery required', async () => {
    const dir = fixture(), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let release;
    lifecycle.trackOperation(() => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 20,
        purge: async () => {}, closeResources: async () => {}, wipe: async () => ({ errors: [] }) });
    const first = await coordinator.run('quiesce-fail');
    assert.equal(first.code, 'RESET_QUIESCE_TIMEOUT');
    // The real cause is reported, not RESET_IN_PROGRESS.
    const second = await coordinator.run('quiesce-fail-2');
    assert.equal(second.code, 'RESET_RECOVERY_REQUIRED');
    assert.equal(journal.needsRecovery(), true);
    release();
});

// The release is a gate, not a bypass: once the purge committed, the latch stays
// closed so nothing can retry into a second purge while a first one committed.
test('post-purge and partial-wipe outcomes keep the gate closed', async () => {
    // `unconfirmed` = the purge committed but its outcome is unknown (rejection
    // after the call): the gate must stay closed. `partial-wipe` = the purge
    // committed and the wipe finished with errors. Both are post-purge states.
    const cases = {
        'unconfirmed-purge': { purge: 'reject', wipe: { errors: [] }, expected: 'RESET_BRAIN_OR_PREFLIGHT_FAILED' },
        'partial-wipe': { purge: 'receipt', wipe: { errors: ['fixture failure'] }, expected: 'RESET_PARTIAL' },
        'restart-pending': { purge: 'receipt', wipe: { deleted: [], missing: [], errors: [] }, expected: 'RESET_RESTART_PENDING' }
    };
    for (const [mode, spec] of Object.entries(cases)) {
        const dir = fixture(), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
        const receipt = memoryReceipt(`single-${mode}`);
        let purges = 0;
        const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true,
            purge: async () => { purges++; if (spec.purge === 'reject') throw new Error('unconfirmed'); return receipt; },
            closeResources: async () => {},
            wipe: async () => spec.wipe });
        const first = await coordinator.run(`single-${mode}`);
        assert.equal(first.code, spec.expected, mode);
        const purgesAfterFirst = purges;
        const second = await coordinator.run(`single-${mode}-again`);
        assert.deepEqual(second, { ok: false, code: 'RESET_IN_PROGRESS' }, mode);
        assert.equal(purges, purgesAfterFirst, 'no second purge after a committed one');
    }
});

test('two coordinators cannot run two purges concurrently on the same resources', async () => {
    const dir = fixture(), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let release, purges = 0;
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 2000,
        purge: () => new Promise(resolve => { release = resolve; }), closeResources: async () => {},
        wipe: async () => ({ deleted: [], missing: [], errors: [] }) });
    const first = coordinator.run('concurrent');
    // Let the first attempt reach the purge, holding it open.
    for (let i = 0; i < 12 && !release; i++) await Promise.resolve();
    assert.equal(typeof release, 'function', 'the first attempt reached the paused purge');
    // A second coordinator for the same in-process lifecycle cannot admit a new
    // purge: the lifecycle already left `ready` and rejects new work.
    const other = createResetCoordinator({ lifecycle, journal: createResetJournal(fixture()),
        preflight: async () => true, purge: async () => { purges++; }, closeResources: async () => {}, wipe: async () => ({ errors: [] }) });
    const second = await other.run('concurrent-2');
    assert.equal(second.ok, false);
    assert.notEqual(second.code, 'RESET_RESTART_PENDING');
    assert.equal(purges, 0);
    release(memoryReceipt('concurrent'));
    assert.equal((await first).code, 'RESET_RESTART_PENDING');
});

function noJournal(dir) {
    return fs.existsSync(path.join(dir, '.reset-journal.json')) === false;
}
