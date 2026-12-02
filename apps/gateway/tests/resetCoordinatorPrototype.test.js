const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createArchive } = require('../services/conversations');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetJournal } = require('../services/resetJournal');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { closeGatewayResetResources } = require('../services/gatewayResetCloser');
const { requestBrainReset } = require('../services/brainResetClient');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-coordinator-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function memoryReceipt(resetId, epoch = 1) {
    return { resetId, epoch, cleared: { messages: 0, generations: 0 }, checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false } };
}

test('timed out active operation never reaches purge or wipe; journal requires recovery', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let release, purges = 0, wipes = 0;
    const task = lifecycle.trackOperation(() => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 20,
        purge: async () => { purges++; }, closeResources: async () => {}, wipe: async () => { wipes++; } });
    const result = await coordinator.run('timeout1');
    assert.equal(result.code, 'RESET_QUIESCE_TIMEOUT');
    assert.equal(purges, 0); assert.equal(wipes, 0);
    assert.equal(lifecycle.phase, 'terminal'); assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.read().phase, 'quiescing');
    release(); await task;
});

test('real temporary SQLite archive and authenticated Brain fixture: partial wipe stays recovery', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    const db = path.join(dir, 'conversations.db'), provider = path.join(dir, 'ai_providers.json');
    const memory = path.join(dir, 'memory.db'), session = path.join(dir, 'session.fixture');
    fs.writeFileSync(provider, 'provider-canary'); fs.writeFileSync(memory, 'brain-canary'); fs.writeFileSync(session, 'session-canary');
    const archive = createArchive({ path: db }); await archive.ready;
    const server = http.createServer((req, res) => {
        let raw = ''; req.on('data', part => { raw += part; });
        req.on('end', () => {
            const body = JSON.parse(raw);
            if (req.headers['x-api-key'] !== 'fixture' || body.providers !== 'preserve') { res.writeHead(401); res.end(); return; }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ status: 'ok', resetId: body.resetId, epoch: 1,
                cleared: { messages: 0, generations: 0 }, providers: { policy: 'preserve', reset: false },
                checkpoint: { mode: 'TRUNCATE', busy: false, walFrames: 0, checkpointedFrames: 0 } }));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let wipeCalled = 0;
    try {
        const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true,
            purge: resetId => requestBrainReset({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'fixture', resetId }),
            closeResources: () => archive.close(), wipe: async () => {
                wipeCalled++; fs.unlinkSync(session); return { deleted: ['session.fixture'], errors: ['fixture failure'] };
            } });
        const result = await coordinator.run('partial1');
        assert.equal(result.code, 'RESET_PARTIAL'); assert.equal(result.purged, true); assert.equal(wipeCalled, 1);
        assert.equal(lifecycle.phase, 'terminal'); assert.equal(journal.read().phase, 'wiping');
        assert.equal(fs.readFileSync(provider, 'utf8'), 'provider-canary');
        assert.equal(fs.readFileSync(memory, 'utf8'), 'brain-canary'); assert.equal(fs.existsSync(db), true);
        assert.equal(createResetJournal(dir).needsRecovery(), true);
        assert.equal(createResetLifecycle({ recovery: true }).phase, 'recovery');
    } finally { await archive.close(); await new Promise(resolve => server.close(resolve)); }
});

test('rejected adapter and retention closes still close the SQLite archive and preserve recovery', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    const archive = createArchive({ path: path.join(dir, 'conversations.db') });
    t.after(() => archive.close());
    await archive.ready;
    const events = [];
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true,
        purge: async resetId => memoryReceipt(resetId),
        closeResources: () => closeGatewayResetResources({
            adapters: [
                { async disconnect() { events.push('whatsapp'); throw Error('adapter fixture'); } },
                { async disconnect() { events.push('telegram'); } },
            ],
            pumps: [
                undefined,
                { async close() { events.push('pump'); } },
            ],
            retention: { close() { events.push('retention'); throw Error('retention fixture'); } },
            attachments: { async close() { events.push('attachments'); } },
            archive: { async close() { await archive.close(); events.push('archive'); } },
        }),
        wipe: async () => { events.push('wipe'); },
    });

    assert.deepEqual(await coordinator.run('close1'), {
        ok: false, code: 'RESET_POST_PURGE_FAILED', purged: true,
    });
    assert.deepEqual(events, ['whatsapp', 'telegram', 'pump', 'retention', 'attachments', 'archive']);
    assert.equal(lifecycle.phase, 'terminal');
    assert.equal(journal.read().phase, 'closing');
    assert.equal(journal.needsRecovery(), true);
});

test('unconfirmed Brain response reports uncertainty and never wipes', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    const file = path.join(dir, 'preserve.fixture'); fs.writeFileSync(file, 'keep');
    let wipeCalls = 0;
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 50,
        purge: async () => { throw Error('response lost after potential commit'); },
        closeResources: async () => {}, wipe: async () => { wipeCalls++; } });
    const result = await coordinator.run('unknown1');
    assert.equal(result.ok, false); assert.equal(result.purged, null);
    assert.equal(wipeCalls, 0); assert.equal(fs.readFileSync(file, 'utf8'), 'keep');
    assert.equal(journal.read().phase, 'purging'); assert.equal(lifecycle.phase, 'terminal');
});

test('late Brain completion after timeout never triggers wipe', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let release, wipes = 0;
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 20,
        purge: () => new Promise(resolve => { release = resolve; }),
        closeResources: async () => {}, wipe: async () => { wipes++; return { errors: [] }; } });
    const result = await coordinator.run('late1');
    assert.equal(result.purged, null); assert.equal(journal.read().phase, 'purging');
    release(memoryReceipt('late1', 2));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(wipes, 0); assert.equal(lifecycle.phase, 'terminal');
    assert.equal(journal.read().phase, 'purging');
});

test('journal survives process exit between phases and forces recovery', async t => {
    const { spawnSync } = require('node:child_process');
    const dir = fixture(t);
    const script = "const j=require(process.argv[1]).createResetJournal(process.argv[2]);j.begin('crash1');j.mark('crash1','purging');process.exit(23)";
    const result = spawnSync(process.execPath, ['-e', script, require.resolve('../services/resetJournal'), dir], { encoding: 'utf8' });
    assert.equal(result.status, 23);
    const journal = createResetJournal(dir);
    assert.equal(journal.needsRecovery(), true); assert.equal(journal.read().phase, 'purging');
    assert.throws(() => journal.begin('another'), { code: 'EEXIST' });
});

test('default preflight is fail-closed before journal, purge, or wipe', async t => {
    const dir = fixture(t), lifecycle = createResetLifecycle(), journal = createResetJournal(dir);
    let calls = 0;
    const coordinator = createResetCoordinator({ lifecycle, journal,
        purge: async () => { calls++; }, closeResources: async () => { calls++; }, wipe: async () => { calls++; } });
    assert.deepEqual(await coordinator.run('disabled1'), { ok: false, code: 'RESET_WIPE_UNAVAILABLE', purged: false });
    assert.equal(calls, 0); assert.equal(journal.needsRecovery(), false);
});
