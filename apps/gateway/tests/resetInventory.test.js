const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectGatewayResetInventory } = require('../services/resetInventory');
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
    return { base, gatewayRoot, brainMemory, brainProviders, gatewayLock, brainLock, resetJournalPath };
}
test('inventory excludes protected files and never deletes', t => {
    const opts = setup(t);
    const entries = inspectGatewayResetInventory(opts);
    assert.equal(entries.length, 10);
    assert.equal(entries.some(entry => /memory\.db|ai_providers/.test(entry.relative)), false);
    assert.equal(entries.some(entry => entry.path === opts.resetJournalPath), false);
    for (const file of [opts.brainMemory, `${opts.brainMemory}-wal`, `${opts.brainMemory}-shm`, opts.brainProviders]) assert.equal(fs.readFileSync(file, 'utf8'), 'fixture');
    assert.equal(fs.readFileSync(opts.gatewayLock, 'utf8'), 'lock-fixture');
    assert.equal(fs.readFileSync(opts.brainLock, 'utf8'), 'lock-fixture');
    assert.equal(fs.readFileSync(opts.resetJournalPath, 'utf8'), '{"resetId":"fixture","phase":"quiescing"}');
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
    const previous = process.env.SDK_RESET_JOURNAL_PATH;
    try {
        process.env.SDK_RESET_JOURNAL_PATH = resetJournalPath;
        fs.linkSync(resetJournalPath, path.join(opts.gatewayRoot, 'contacts_db.json'));
        assert.throws(() => inspectGatewayResetInventory(inventoryPaths), { code: 'RESET_PROTECTED_INODE' });
    } finally {
        if (previous === undefined) delete process.env.SDK_RESET_JOURNAL_PATH;
        else process.env.SDK_RESET_JOURNAL_PATH = previous;
    }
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
