const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createResetJournal } = require('../services/resetJournal');

test('journal prototype is exclusive, persists across processes, and rejects mismatched IDs', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-characterization-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const journal = createResetJournal(dir);
    assert.equal(journal.needsRecovery(), false);
    journal.begin('one');
    assert.throws(() => journal.begin('two'), { code: 'EEXIST' });
    assert.throws(() => journal.mark('two', 'purging'), /RESET_JOURNAL_MISMATCH/);
    journal.mark('one', 'purging');
    const script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).createResetJournal(process.argv[2]).read()))';
    const child = spawnSync(process.execPath, ['-e', script, require.resolve('../services/resetJournal'), dir], { encoding: 'utf8' });
    assert.equal(child.status, 0);
    const persisted = JSON.parse(child.stdout);
    assert.deepEqual(Object.keys(persisted).sort(), ['createdAt', 'phase', 'purged', 'resetId', 'schemaVersion', 'updatedAt']);
    assert.equal(persisted.schemaVersion, 1);
    assert.equal(persisted.resetId, 'one');
    assert.equal(persisted.phase, 'purging');
    assert.equal(persisted.purged, null);
    assert.ok(Number.isSafeInteger(persisted.createdAt));
    assert.ok(persisted.updatedAt >= persisted.createdAt);
});

test('malformed or unreadable journal requires recovery', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-characterization-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const filename = path.join(dir, '.reset-journal.json');
    const journal = createResetJournal(dir);
    fs.writeFileSync(filename, '{');
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.read().phase, 'corrupt');
    fs.unlinkSync(filename);
    fs.mkdirSync(filename);
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.read().phase, 'corrupt');
});
