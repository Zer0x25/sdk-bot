const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectGatewayResetInventory, planGatewayResetInventory } = require('../services/resetInventory');
function setup(t) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-inventory-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const gatewayRoot = path.join(base, 'gateway'), brain = path.join(base, 'brain');
    fs.mkdirSync(gatewayRoot); fs.mkdirSync(brain);
    const brainMemory = path.join(brain, 'memory.db'), brainProviders = path.join(brain, 'ai_providers.json');
    for (const file of [brainMemory, `${brainMemory}-wal`, `${brainMemory}-shm`, brainProviders]) fs.writeFileSync(file, 'fixture');
    const gatewayLock = path.join(gatewayRoot, '.gateway.lock'), brainLock = path.join(brain, '.brain.lock');
    fs.writeFileSync(gatewayLock, 'lock-fixture'); fs.writeFileSync(brainLock, 'lock-fixture');
    const resetJournalPath = path.join(base, 'reset-state', '.reset-journal.json');
    fs.mkdirSync(path.dirname(resetJournalPath));
    fs.writeFileSync(resetJournalPath, '{"resetId":"fixture","phase":"quiescing"}');
    return { base, gatewayRoot, brainRoot: brain, env: {}, brainMemory, brainProviders, gatewayLock, brainLock, resetJournalPath };
}
test('inventory excludes protected files and never deletes', t => {
    const opts = setup(t);
    const entries = inspectGatewayResetInventory(opts);
    assert.equal(entries.length, 14);
    assert.equal(entries.some(entry => /memory\.db|ai_providers/.test(entry.relative)), false);
    assert.equal(entries.some(entry => entry.path === opts.resetJournalPath), false);
    for (const file of [opts.brainMemory, `${opts.brainMemory}-wal`, `${opts.brainMemory}-shm`, opts.brainProviders]) assert.equal(fs.readFileSync(file, 'utf8'), 'fixture');
    assert.equal(fs.readFileSync(opts.gatewayLock, 'utf8'), 'lock-fixture');
    assert.equal(fs.readFileSync(opts.brainLock, 'utf8'), 'lock-fixture');
    assert.equal(fs.readFileSync(opts.resetJournalPath, 'utf8'), '{"resetId":"fixture","phase":"quiescing"}');
});
test('Brain logs and provider configuration stay protected by their Brain contracts', t => {
    const opts = setup(t);
    const { entries, protectedPaths } = planGatewayResetInventory(opts);
    const brainLogs = path.join(opts.brainRoot, 'logs');
    assert.ok(protectedPaths.includes(brainLogs));
    assert.equal(entries.some(entry => entry.path === brainLogs || entry.path.startsWith(brainLogs + path.sep)), false);
    assert.ok(protectedPaths.includes(opts.brainProviders));
    assert.equal(entries.some(entry => entry.path === opts.brainProviders), false);
});
test('rejects configured path collisions, nested symlinks and hardlinks to protected files', t => {
    const opts = setup(t);
    assert.throws(() => inspectGatewayResetInventory({ ...opts, brainMemory: path.join(opts.gatewayRoot, 'data', 'conversations.db') }), { code: 'RESET_PROTECTED_PATH' });
    assert.throws(() => inspectGatewayResetInventory({ ...opts, gatewayLock: path.join(opts.gatewayRoot, 'logs', 'gateway.lock') }), { code: 'RESET_PROTECTED_PATH' });
    assert.throws(() => inspectGatewayResetInventory({ ...opts, resetJournalPath: path.join(opts.gatewayRoot, 'contacts_db.json') }), { code: 'RESET_PROTECTED_PATH' });
    assert.throws(() => inspectGatewayResetInventory({ ...opts, resetJournalPath: path.join(opts.gatewayRoot, 'logs', '.reset-journal.json') }), { code: 'RESET_PROTECTED_PATH' });
    fs.mkdirSync(path.join(opts.gatewayRoot, 'logs'));
    fs.symlinkSync(opts.brainMemory, path.join(opts.gatewayRoot, 'logs', 'alias'));
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_SYMLINK' });
    fs.unlinkSync(path.join(opts.gatewayRoot, 'logs', 'alias'));
    fs.linkSync(opts.brainMemory, path.join(opts.gatewayRoot, 'contacts_db.json'));
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_PROTECTED_INODE' });
    fs.unlinkSync(path.join(opts.gatewayRoot, 'contacts_db.json'));
    fs.linkSync(opts.resetJournalPath, path.join(opts.gatewayRoot, 'contacts_db.json'));
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_PROTECTED_INODE' });
    fs.unlinkSync(path.join(opts.gatewayRoot, 'contacts_db.json'));
    const journalLock = path.join(path.dirname(opts.resetJournalPath), '.reset-journal.lock');
    fs.writeFileSync(journalLock, 'recovery-fixture');
    fs.linkSync(journalLock, path.join(opts.gatewayRoot, 'contacts_db.json'));
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_PROTECTED_INODE' });
});
test('uses SDK_RESET_JOURNAL_PATH as a protected path when no explicit path is supplied', t => {
    const opts = setup(t);
    const { resetJournalPath, ...inventoryPaths } = opts;
    inventoryPaths.env.SDK_RESET_JOURNAL_PATH = resetJournalPath;
    fs.linkSync(resetJournalPath, path.join(opts.gatewayRoot, 'contacts_db.json'));
    assert.throws(() => inspectGatewayResetInventory(inventoryPaths), { code: 'RESET_PROTECTED_INODE' });
});
test('protects the local default journal and requires an explicit one in production', t => {
    const opts = setup(t);
    const config = { ...opts, resetJournalPath: undefined };
    const journal = path.join(opts.gatewayRoot, '.reset-journal.json');
    fs.writeFileSync(journal, 'recovery');
    fs.linkSync(journal, path.join(opts.gatewayRoot, 'contacts_db.json'));
    assert.throws(() => inspectGatewayResetInventory(config), { code: 'RESET_PROTECTED_INODE' });
    assert.throws(() => inspectGatewayResetInventory({ ...config, env: { NODE_ENV: 'production' } }),
        { code: 'RESET_JOURNAL_UNCONFIGURED' });
});

test('late replacement after inspection cannot trigger fail-closed wipe', t => {
    const opts = setup(t);
    const { failClosedResetWipe } = require('../services/resetWipe');
    const entries = inspectGatewayResetInventory(opts);
    const candidate = entries.find(item => item.relative === 'contacts_db.json').path;
    fs.symlinkSync(opts.brainMemory, candidate);
    assert.throws(() => failClosedResetWipe(), { code: 'RESET_WIPE_UNAVAILABLE' });
    assert.equal(fs.readFileSync(opts.brainMemory, 'utf8'), 'fixture');
    assert.equal(fs.lstatSync(candidate).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(opts.gatewayLock, 'utf8'), 'lock-fixture');
});

test('uses every configured path and separates the state volume from the log volume', t => {
    const opts = setup(t);
    const stateRoot = fs.mkdtempSync(path.join(opts.base, 'volume-'));
    const gatewayLogsRoot = fs.mkdtempSync(path.join(opts.base, 'gateway-logs-'));
    const env = {
        SDK_AUTH_DIR: path.join(stateRoot, 'wa'),
        SDK_CONTACTS_DB_PATH: path.join(stateRoot, 'agenda.json'),
        SDK_SETTINGS_DB_PATH: path.join(stateRoot, 'settings.json'),
        SDK_BROADCAST_DB_PATH: path.join(stateRoot, 'campaigns.json'),
        SDK_CONVERSATIONS_DB_PATH: path.join(stateRoot, 'archive.sqlite'),
        SDK_ATTACHMENT_DIR: path.join(stateRoot, 'media'),
        SDK_MESSAGE_QUEUE_PATH: path.join(stateRoot, 'queued.jsonl'),
        SDK_GATEWAY_LOCK_PATH: path.join(stateRoot, '.custom.lock'),
        SDK_RESET_JOURNAL_PATH: path.join(stateRoot, '.reset-journal.json'),
        SDK_ADMIN_WEB_LOG_GATEWAY: gatewayLogsRoot
    };
    const archive = env.SDK_CONVERSATIONS_DB_PATH;
    const queue = env.SDK_MESSAGE_QUEUE_PATH;
    const legacyQueue = queue + '.legacy-1766000000000-41075b9c-799f-4d29-894a-44c7542dd725.jsonl';
    const preserved = [env.SDK_GATEWAY_LOCK_PATH, env.SDK_GATEWAY_LOCK_PATH + '.guard',
        env.SDK_RESET_JOURNAL_PATH, path.join(stateRoot, '.reset-journal.lock'),
        queue + '.legacy-not-a-runtime-archive.jsonl', path.join(opts.gatewayRoot, 'contacts_db.json'),
        path.join(gatewayLogsRoot, 'gateway.1.log.bak'), path.join(gatewayLogsRoot, 'panel.log')];
    const logs = ['gateway.log', 'gateway.2.log'].map(name => path.join(gatewayLogsRoot, name));
    for (const filename of [legacyQueue, ...logs, ...preserved]) fs.writeFileSync(filename, 'canary');

    const config = { ...opts, stateRoot, gatewayLogsRoot, env, gatewayLock: undefined, resetJournalPath: undefined };
    const entries = inspectGatewayResetInventory(config);
    assert.deepEqual(entries.map(entry => entry.path).sort(), [
        env.SDK_AUTH_DIR, env.SDK_CONTACTS_DB_PATH, env.SDK_CONTACTS_DB_PATH + '.tmp',
        env.SDK_SETTINGS_DB_PATH, env.SDK_BROADCAST_DB_PATH, env.SDK_BROADCAST_DB_PATH + '.tmp',
        archive, archive + '-wal', archive + '-shm', archive + '-journal',
        env.SDK_ATTACHMENT_DIR, queue, queue + '.tmp', legacyQueue, ...logs
    ].sort());
    assert.deepEqual(entries.filter(entry => entry.root === gatewayLogsRoot),
        logs.toSorted().map(file => ({ kind: 'file', path: file, root: gatewayLogsRoot, relative: path.basename(file) })));
    for (const filename of [legacyQueue, ...preserved]) assert.equal(fs.readFileSync(filename, 'utf8'), 'canary');

    for (const target of preserved.slice(0, 4)) {
        assert.throws(() => inspectGatewayResetInventory({
            ...config, env: { ...env, SDK_SETTINGS_DB_PATH: target }
        }), { code: 'RESET_PROTECTED_PATH' });
    }
    assert.throws(() => inspectGatewayResetInventory({ ...config, gatewayLogsRoot: undefined }), { code: 'RESET_PATH_OUTSIDE_ROOT' });
    assert.throws(() => inspectGatewayResetInventory({
        ...config, env: { ...env, SDK_ADMIN_WEB_LOG_GATEWAY: path.join(gatewayLogsRoot, 'nested') }
    }), { code: 'RESET_PATH_OUTSIDE_ROOT' });
    assert.throws(() => inspectGatewayResetInventory({
        ...config, env: { ...env, SDK_CONVERSATIONS_DB_PATH: '' }
    }), { code: 'RESET_PATH_OUTSIDE_ROOT' });

    const symlink = path.join(gatewayLogsRoot, 'gateway.3.log');
    fs.symlinkSync(opts.brainMemory, symlink);
    assert.throws(() => inspectGatewayResetInventory(config), { code: 'RESET_SYMLINK' });
    fs.unlinkSync(symlink);
    fs.mkdirSync(symlink);
    assert.throws(() => inspectGatewayResetInventory(config), { code: 'RESET_PATH_TYPE' });
});

test('rejects relative, noncanonical and out-of-root paths and conflicting targets', t => {
    const opts = setup(t);
    const { gatewayRoot, base } = opts;
    for (const invalid of ['relative.json', gatewayRoot + '/../gateway/settings.json', gatewayRoot + '/./nested', '/']) {
        assert.throws(() => inspectGatewayResetInventory({ ...opts, env: { SDK_SETTINGS_DB_PATH: invalid } }),
            { code: 'RESET_PATH_INVALID' });
    }
    for (const outside of [gatewayRoot, gatewayRoot + '-other/settings.json', path.join(base, 'other.json')]) {
        assert.throws(() => inspectGatewayResetInventory({ ...opts, env: { SDK_SETTINGS_DB_PATH: outside } }),
            { code: 'RESET_PATH_OUTSIDE_ROOT' });
    }
    for (const collision of ['contacts_db.json', 'contacts_db.json.tmp', 'logs/nested.json', 'data/conversations.db-wal']) {
        assert.throws(() => inspectGatewayResetInventory({
            ...opts, env: { SDK_SETTINGS_DB_PATH: path.join(gatewayRoot, collision) }
        }), { code: 'RESET_PATH_OVERLAP' });
    }
});

test('rejects incompatible target types and hardlinks to files outside the inventory', t => {
    const opts = setup(t);
    const data = path.join(opts.gatewayRoot, 'data');
    fs.mkdirSync(data);
    const database = path.join(data, 'conversations.db');
    fs.mkdirSync(database);
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_PATH_TYPE' });
    fs.rmdirSync(database);

    const attachments = path.join(data, 'attachments');
    fs.writeFileSync(attachments, 'file');
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_PATH_TYPE' });
    fs.unlinkSync(attachments);

    const canary = path.join(opts.base, 'unrelated');
    fs.writeFileSync(canary, 'keep');
    fs.linkSync(canary, database);
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_HARDLINK' });
    assert.equal(fs.readFileSync(canary, 'utf8'), 'keep');
});

test('requires existing trusted roots and rejects symlinked queue parents', t => {
    const opts = setup(t);
    const stateRoot = path.join(opts.base, 'absent-state');
    assert.throws(() => inspectGatewayResetInventory({
        ...opts, stateRoot, gatewayRoot: stateRoot
    }), { code: 'RESET_PATH_TYPE' });
    const queue = path.join(opts.gatewayRoot, 'queue');
    fs.symlinkSync(opts.brainRoot, queue);
    assert.throws(() => inspectGatewayResetInventory(opts), { code: 'RESET_SYMLINK' });
});
