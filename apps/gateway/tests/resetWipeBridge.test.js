const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { acquireGatewayInstance } = require('../lib/gatewayInstance');
const { createResolvedResetJournal } = require('../services/resolvedResetJournal');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetWipeBridge } = require('../services/resetWipeBridge');

let binDir;
let binary;
let slowBinary;
before(() => {
    if (process.platform !== 'linux') return;
    binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-bridge-bin-'));
    binary = path.join(binDir, 'reset-wipe');
    execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror',
        path.join(__dirname, '../native/reset-wipe-linux.c'), '-o', binary]);
    slowBinary = path.join(binDir, 'slow-wipe');
    execFileSync('cc', ['-xc', '-', '-o', slowBinary], {
        input: '#include <unistd.h>\nint main(void) { sleep(30); return 0; }\n'
    });
    // The helper must reject group/other-writable binaries regardless of the
    // umask used by the environment running the suite.
    fs.chmodSync(binary, 0o555);
    fs.chmodSync(slowBinary, 0o555);
});
after(() => { if (binDir) fs.rmSync(binDir, { recursive: true, force: true }); });

function linuxTest(name, fn) {
    test(name, { skip: process.platform !== 'linux' }, fn);
}

async function fixture(t) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-bridge-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = path.join(base, 'gateway');
    const brainRoot = path.join(base, 'brain');
    fs.mkdirSync(stateRoot, { mode: 0o700 });
    fs.mkdirSync(brainRoot, { mode: 0o700 });
    const gatewayLock = path.join(stateRoot, '.gateway.lock');
    const instance = await acquireGatewayInstance(gatewayLock, { allowRestart: false, createParent: false });
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const canaries = [path.join(brainRoot, 'memory.db'), path.join(brainRoot, 'ai_providers.json'),
        path.join(brainRoot, '.brain.lock'), path.join(stateRoot, '.env')];
    for (const file of canaries) fs.writeFileSync(file, 'canary', { mode: 0o600 });
    const auth = path.join(stateRoot, 'auth_info_baileys');
    const contacts = path.join(stateRoot, 'contacts_db.json');
    const settings = path.join(stateRoot, 'settings.json');
    fs.mkdirSync(auth, { mode: 0o700 });
    fs.writeFileSync(path.join(auth, 'creds.json'), 'session', { mode: 0o600 });
    fs.writeFileSync(contacts, 'contacts', { mode: 0o600 });
    const inventory = {
        env: { SDK_CONTACTS_DB_PATH: contacts, SDK_SETTINGS_DB_PATH: settings },
        gatewayRoot: stateRoot, stateRoot, gatewayLock, brainRoot,
        brainMemory: canaries[0], brainProviders: canaries[1], brainLock: canaries[2]
    };
    const helperPath = path.join(base, 'reset-wipe');
    fs.copyFileSync(binary, helperPath);
    return { instance, journal, inventory, helperPath, auth, contacts, settings, canaries, base };
}

function receipt(resetId) {
    return { resetId, epoch: 1, cleared: { messages: 3, generations: 1 },
        checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } };
}

function advance(journal, id, to = 'wiping') {
    journal.begin(id);
    journal.mark(id, 'purging');
    journal.mark(id, 'closing', { memory: receipt(id) });
    if (to === 'wiping') journal.mark(id, 'wiping');
}

linuxTest('coordinator passes a real flock, a wiping journal and pinned inventory to the helper', async t => {
    const f = await fixture(t);
    const bridge = createResetWipeBridge(f);
    const coordinator = createResetCoordinator({
        ...bridge, lifecycle: createResetLifecycle(), journal: f.journal, purge: receipt,
        closeResources() {
            assert.equal(f.journal.read().phase, 'closing');
            assert.equal(fs.existsSync(f.contacts), true);
            fs.writeFileSync(f.settings, 'last flush', { mode: 0o600 });
        }
    });
    const outcome = await coordinator.run('bridge-success');
    assert.deepEqual(outcome.report?.errors, []);
    assert.equal(outcome.code, 'RESET_RESTART_PENDING');
    assert.deepEqual(outcome.report.deleted, ['auth_info_baileys', 'contacts_db.json', 'settings.json']);
    assert.equal(outcome.report.missing.length, 11);
    assert.deepEqual(f.journal.read().report, { deletedCount: 3, missingCount: 11, errors: [] });
    for (const file of [f.contacts, f.auth, f.settings]) assert.equal(fs.existsSync(file), false);
    for (const file of f.canaries) assert.equal(fs.readFileSync(file, 'utf8'), 'canary');
    assert.equal(fs.readFileSync(f.inventory.gatewayLock, 'utf8'), String(process.pid));
    const other = spawnSync('flock', ['-xn', '-E', '75', f.inventory.gatewayLock + '.guard', 'true']);
    assert.equal(other.status, 75);
});

linuxTest('preflight blocks an unbound guard, separate log root and a quarantine from a prior wipe', async t => {
    const f = await fixture(t);
    assert.equal(createResetWipeBridge({ ...f, instance: {} }).preflight('bridge-blocked'), false);
    const logs = path.join(f.base, 'logs');
    fs.mkdirSync(logs);
    const inventory = { ...f.inventory, gatewayLogsRoot: logs,
        env: { ...f.inventory.env, SDK_ADMIN_WEB_LOG_GATEWAY: logs } };
    assert.equal(createResetWipeBridge({ ...f, inventory }).preflight('bridge-blocked'), false);
    fs.mkdirSync(path.join(f.inventory.stateRoot, '.reset-wipe'));
    assert.equal(createResetWipeBridge(f).preflight('bridge-blocked'), false);
    assert.equal(f.journal.read(), null);
    assert.equal(fs.existsSync(f.auth), true);
});

linuxTest('wipe requires an exact resetId in wiping and an unchanged guard and helper', async t => {
    for (const scenario of ['closing', 'wrong id', 'guard replaced', 'helper replaced']) {
        await t.test(scenario, async st => {
            const f = await fixture(st);
            const bridge = createResetWipeBridge(f);
            const id = 'bridge-approved';
            assert.equal(bridge.preflight(id), true);
            advance(f.journal, scenario === 'wrong id' ? 'bridge-other' : id,
                scenario === 'closing' ? 'closing' : 'wiping');
            if (scenario === 'guard replaced') {
                fs.renameSync(f.inventory.gatewayLock + '.guard', f.inventory.gatewayLock + '.old');
                fs.writeFileSync(f.inventory.gatewayLock + '.guard', 'replacement');
            }
            if (scenario === 'helper replaced') {
                fs.renameSync(f.helperPath, f.helperPath + '.old');
                fs.copyFileSync(binary, f.helperPath);
            }
            const report = bridge.wipe(id);
            assert.deepEqual(report.deleted, []);
            assert.equal(report.errors.length, 1);
            assert.equal(fs.readFileSync(f.contacts, 'utf8'), 'contacts');
            assert.equal(fs.existsSync(f.auth), true);
        });
    }
});

linuxTest('a native rejection stops the batch and leaves durable wiping across a fresh journal instance', async t => {
    const f = await fixture(t);
    fs.chmodSync(f.contacts, 0o666); // The native helper rejects other writers.
    fs.writeFileSync(f.settings, 'must survive', { mode: 0o600 });
    const bridge = createResetWipeBridge(f);
    const coordinator = createResetCoordinator({
        ...bridge, lifecycle: createResetLifecycle(), journal: f.journal,
        purge: receipt, closeResources: async () => {}
    });
    const outcome = await coordinator.run('bridge-partial');
    assert.equal(outcome.code, 'RESET_PARTIAL');
    assert.deepEqual(outcome.report, { deleted: ['auth_info_baileys'], missing: [], errors: ['RESET_WIPE_REJECTED'] });
    assert.equal(fs.readFileSync(f.settings, 'utf8'), 'must survive');
    assert.equal(fs.readFileSync(f.contacts, 'utf8'), 'contacts');
    const fresh = createResolvedResetJournal({ env: {}, gatewayStateDir: f.inventory.stateRoot });
    assert.equal(fresh.read().phase, 'wiping');
    assert.equal(fresh.canFinalize(), false);
    assert.equal(bridge.preflight('bridge-retry'), false);
});

linuxTest('timeout kills the child, stops remaining work and leaves the journal in wiping', async t => {
    const f = await fixture(t);
    fs.rmSync(f.helperPath);
    fs.copyFileSync(slowBinary, f.helperPath);
    const bridge = createResetWipeBridge({ ...f, timeoutMs: 100 });
    const id = 'bridge-timeout';
    assert.equal(bridge.preflight(id), true);
    advance(f.journal, id);
    const started = Date.now();
    assert.deepEqual(bridge.wipe(id), { deleted: [], missing: [], errors: ['RESET_WIPE_RECOVERY_REQUIRED'] });
    assert.ok(Date.now() - started < 5000);
    assert.equal(f.journal.read().phase, 'wiping');
    assert.equal(fs.readFileSync(f.contacts, 'utf8'), 'contacts');
    assert.equal(bridge.wipe(id).errors.length, 1);
});
