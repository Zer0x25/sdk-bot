const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { acquireGatewayInstance } = require('../lib/gatewayInstance');
const { createResolvedResetJournal } = require('../services/resolvedResetJournal');
const { createRuntimeResetWipe, HELPER_PATH, resolveRuntimeResetWipeConfig } = require('../services/runtimeResetWipe');

function makeDirectory(parent, name) {
    const directory = path.join(parent, name);
    fs.mkdirSync(directory, { mode: 0o700 });
    return directory;
}

function baseEnvironment(stateRoot, logsRoot) {
    return {
        NODE_ENV: 'production',
        SDK_AUTH_DIR: path.join(stateRoot, 'auth'),
        SDK_CONTACTS_DB_PATH: path.join(stateRoot, 'contacts.json'),
        SDK_SETTINGS_DB_PATH: path.join(stateRoot, 'settings.json'),
        SDK_BROADCAST_DB_PATH: path.join(stateRoot, 'broadcast.json'),
        SDK_CONVERSATIONS_DB_PATH: path.join(stateRoot, 'conversations.db'),
        SDK_ATTACHMENT_DIR: path.join(stateRoot, 'attachments'),
        SDK_MESSAGE_QUEUE_PATH: path.join(stateRoot, 'queue', 'pending.jsonl'),
        SDK_GATEWAY_LOCK_PATH: path.join(stateRoot, '.gateway.lock'),
        SDK_ADMIN_WEB_LOG_GATEWAY: logsRoot,
        BRAIN_MEMORY_DB: path.join(stateRoot, 'memory.db'),
        BRAIN_PROVIDERS_CONFIG_PATH: path.join(stateRoot, 'ai_providers.json'),
        SDK_BRAIN_STATE_DIR: '/app/brain',
        SDK_BRAIN_PROFILES_DIR: '/app/brain/profiles',
        SDK_BRAIN_LOCK_PATH: path.join(stateRoot, '.brain.lock'),
        SDK_ADMIN_WEB_LOG_BRAIN: '/app/brain/logs',
        BRAIN_API_KEY: 'must-not-be-copied',
        SDK_PANEL_GATEWAY_SECRET: 'must-not-be-copied'
    };
}

test('runtime wipe config separates the persistent state root from Gateway code and log mounts', t => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-reset-wipe-config-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = makeDirectory(base, 'state');
    const gatewayRoot = path.join(base, 'gateway-code');
    const brainRoot = '/app/brain';
    const logsRoot = path.join(base, 'gateway-logs');
    fs.mkdirSync(logsRoot, { mode: 0o700 });
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const env = baseEnvironment(stateRoot, logsRoot);

    const { inventory, helperPath } = resolveRuntimeResetWipeConfig({ journal, env, gatewayRoot, brainRoot });
    assert.equal(inventory.stateRoot, stateRoot);
    assert.equal(inventory.gatewayRoot, gatewayRoot);
    assert.equal(inventory.gatewayLogsRoot, logsRoot);
    assert.equal(inventory.gatewayLock, env.SDK_GATEWAY_LOCK_PATH);
    assert.equal(inventory.brainMemory, env.BRAIN_MEMORY_DB);
    assert.equal(inventory.brainProviders, env.BRAIN_PROVIDERS_CONFIG_PATH);
    assert.equal(inventory.brainLock, env.SDK_BRAIN_LOCK_PATH);
    assert.equal(inventory.brainProfiles, env.SDK_BRAIN_PROFILES_DIR);
    assert.equal(inventory.brainLogs, env.SDK_ADMIN_WEB_LOG_BRAIN);
    assert.equal(inventory.env.SDK_RESET_JOURNAL_PATH, path.join(stateRoot, '.reset-journal.json'));
    assert.equal(Object.hasOwn(inventory.env, 'BRAIN_API_KEY'), false);
    assert.equal(Object.hasOwn(inventory.env, 'SDK_PANEL_GATEWAY_SECRET'), false);
    assert.equal(helperPath, HELPER_PATH);
});

test('local log directory stays inside the journal root and no separate mount is assumed', t => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-reset-wipe-local-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = makeDirectory(base, 'gateway');
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const env = baseEnvironment(stateRoot, path.join(stateRoot, 'logs'));

    const { inventory } = resolveRuntimeResetWipeConfig({ journal, env, gatewayRoot: stateRoot, brainRoot: '/tmp/brain' });
    assert.equal(inventory.gatewayLogsRoot, undefined);
    assert.equal(inventory.env.SDK_ADMIN_WEB_LOG_GATEWAY, path.join(stateRoot, 'logs'));
});

test('runtime bridge preflight uses the bootstrap guard and leaves the journal untouched', { skip: process.platform !== 'linux' }, async t => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-reset-wipe-preflight-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = makeDirectory(base, 'state');
    const logsRoot = path.join(base, 'gateway-logs');
    fs.mkdirSync(logsRoot, { mode: 0o700 });
    const gatewayLock = path.join(stateRoot, '.gateway.lock');
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const instance = await acquireGatewayInstance(gatewayLock, { allowRestart: false, createParent: false });
    const helperPath = path.join(base, 'reset-wipe-linux');
    execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror',
        path.join(__dirname, '../native/reset-wipe-linux.c'), '-o', helperPath]);
    fs.chmodSync(helperPath, 0o555);
    const env = { ...baseEnvironment(stateRoot, logsRoot), SDK_GATEWAY_LOCK_PATH: gatewayLock };
    const bridge = createRuntimeResetWipe({ journal, instance, env, gatewayRoot: stateRoot,
        brainRoot: path.join(base, 'brain'), helperPath });

    assert.equal(bridge.preflight('runtime-config'), false,
        'separate logs on the same mount must fail closed');
    assert.equal(journal.read(), null);
    assert.equal(fs.existsSync(path.join(stateRoot, '.reset-journal.json')), false);
});

test('local runtime bridge preflight approves a valid journal, guard and helper without beginning a reset', { skip: process.platform !== 'linux' }, async t => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-reset-wipe-local-preflight-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = makeDirectory(base, 'gateway');
    const brainRoot = makeDirectory(base, 'brain');
    const gatewayLock = path.join(stateRoot, '.gateway.lock');
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const instance = await acquireGatewayInstance(gatewayLock, { allowRestart: false, createParent: false });
    const helperPath = path.join(base, 'reset-wipe-linux');
    execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror',
        path.join(__dirname, '../native/reset-wipe-linux.c'), '-o', helperPath]);
    fs.chmodSync(helperPath, 0o555);
    const env = { ...baseEnvironment(stateRoot, path.join(stateRoot, 'logs')),
        SDK_GATEWAY_LOCK_PATH: gatewayLock, SDK_BRAIN_STATE_DIR: brainRoot,
        SDK_BRAIN_PROFILES_DIR: path.join(brainRoot, 'profiles'),
        SDK_BRAIN_LOCK_PATH: path.join(brainRoot, '.brain.lock'),
        SDK_ADMIN_WEB_LOG_BRAIN: path.join(brainRoot, 'logs'),
        BRAIN_MEMORY_DB: path.join(brainRoot, 'memory.db'),
        BRAIN_PROVIDERS_CONFIG_PATH: path.join(brainRoot, 'ai_providers.json') };
    const bridge = createRuntimeResetWipe({ journal, instance, env, gatewayRoot: stateRoot, brainRoot, helperPath });

    assert.equal(bridge.preflight('runtime-local'), true);
    assert.equal(journal.read(), null);
    assert.equal(fs.existsSync(path.join(stateRoot, '.reset-journal.json')), false);
});

test('runtime-resolved bridge wipes Gateway state and preserves Brain logs and providers', { skip: process.platform !== 'linux' }, async t => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-reset-wipe-integrated-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const stateRoot = makeDirectory(base, 'gateway');
    const brainRoot = makeDirectory(base, 'brain');
    const brainLogs = makeDirectory(brainRoot, 'logs');
    const gatewayLock = path.join(stateRoot, '.gateway.lock');
    const journal = createResolvedResetJournal({ env: {}, gatewayStateDir: stateRoot });
    const instance = await acquireGatewayInstance(gatewayLock, { allowRestart: false, createParent: false });
    const helperPath = path.join(base, 'reset-wipe-linux');
    execFileSync('cc', ['-std=c17', '-Wall', '-Wextra', '-Werror',
        path.join(__dirname, '../native/reset-wipe-linux.c'), '-o', helperPath]);
    fs.chmodSync(helperPath, 0o555);
    const env = { ...baseEnvironment(stateRoot, path.join(stateRoot, 'logs')),
        SDK_GATEWAY_LOCK_PATH: gatewayLock, SDK_BRAIN_STATE_DIR: brainRoot,
        SDK_BRAIN_PROFILES_DIR: path.join(brainRoot, 'profiles'),
        SDK_BRAIN_LOCK_PATH: path.join(stateRoot, '.brain.lock'),
        SDK_ADMIN_WEB_LOG_BRAIN: path.join(brainRoot, 'logs'),
        BRAIN_MEMORY_DB: path.join(stateRoot, 'memory.db'),
        BRAIN_PROVIDERS_CONFIG_PATH: path.join(stateRoot, 'ai_providers.json') };
    fs.writeFileSync(env.SDK_CONTACTS_DB_PATH, 'runtime inventory canary', { mode: 0o600 });
    fs.writeFileSync(path.join(brainLogs, 'brain.log'), 'retain for recovery', { mode: 0o600 });
    fs.writeFileSync(env.BRAIN_PROVIDERS_CONFIG_PATH, 'retain provider credentials', { mode: 0o600 });
    const bridge = createRuntimeResetWipe({ journal, instance, env, gatewayRoot: stateRoot, brainRoot, helperPath });
    const resetId = 'runtime-wipe-integration';

    assert.equal(bridge.preflight(resetId), true);
    journal.begin(resetId);
    journal.mark(resetId, 'purging');
    journal.mark(resetId, 'closing', { memory: { resetId, epoch: 1,
        cleared: { messages: 0, generations: 0 }, checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false } } });
    journal.mark(resetId, 'wiping');
    const report = bridge.wipe(resetId);

    assert.deepEqual(report.errors, []);
    assert.ok(report.deleted.includes('contacts.json'));
    assert.equal(fs.existsSync(env.SDK_CONTACTS_DB_PATH), false);
    assert.equal(fs.readFileSync(path.join(brainLogs, 'brain.log'), 'utf8'), 'retain for recovery');
    assert.equal(fs.readFileSync(env.BRAIN_PROVIDERS_CONFIG_PATH, 'utf8'), 'retain provider credentials');
    assert.equal(journal.read().phase, 'wiping');
});
