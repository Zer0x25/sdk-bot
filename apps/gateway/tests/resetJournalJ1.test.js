const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createResetJournal } = require('../services/resetJournal');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-j1-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function receipt(resetId) {
    return {
        resetId, epoch: 3,
        cleared: { messages: 12, generations: 4 },
        checkpoint: { busy: false, mode: 'TRUNCATE' },
        providers: { policy: 'preserve', reset: false, apiKey: 'never-persist-this' },
        responseText: 'arbitrary receipt text is not journal data'
    };
}

test('J1 enforces transitions and stores only a clean, sanitized final receipt', t => {
    const dir = fixture(t), journal = createResetJournal(dir), resetId = 'j1-flow';
    journal.begin(resetId);
    assert.equal(fs.statSync(path.join(dir, '.reset-journal.json')).mode & 0o777, 0o600);
    const initial = journal.read();
    assert.equal(initial.schemaVersion, 1);
    assert.equal(initial.phase, 'quiescing');
    assert.equal(initial.purged, false);
    assert.equal(initial.createdAt, initial.updatedAt);

    assert.throws(() => journal.mark(resetId, 'closing', { memory: receipt(resetId) }), { code: 'RESET_PHASE_TRANSITION_INVALID' });
    assert.throws(() => journal.mark('other', 'purging'), { code: 'RESET_JOURNAL_MISMATCH' });
    journal.mark(resetId, 'purging');
    assert.equal(fs.statSync(path.join(dir, '.reset-journal.json')).mode & 0o777, 0o600);
    assert.equal(journal.read().purged, null);
    assert.throws(() => journal.mark(resetId, 'closing', { memory: receipt('other') }), { code: 'RESET_BRAIN_RECEIPT_INVALID' });
    assert.equal(journal.read().phase, 'purging');

    journal.mark(resetId, 'closing', { memory: receipt(resetId) });
    const closing = journal.read();
    assert.equal(closing.purged, true);
    assert.deepEqual(closing.memory, {
        resetId, epoch: 3,
        cleared: { messages: 12, generations: 4 },
        checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false }
    });
    assert.equal(JSON.stringify(closing).includes('never-persist-this'), false);
    assert.equal(JSON.stringify(closing).includes('arbitrary receipt text'), false);

    journal.mark(resetId, 'wiping');
    assert.throws(() => journal.mark(resetId, 'restart_pending', {
        report: { deleted: ['canary'], missing: [], errors: ['/secret/state: arbitrary error'] }
    }), { code: 'RESET_WIPE_REPORT_INVALID' });
    assert.throws(() => journal.mark(resetId, 'restart_pending', { report: { errors: [] } }), { code: 'RESET_WIPE_REPORT_INVALID' });
    assert.equal(journal.read().phase, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: ['a', 'b'], missing: [], errors: [] } });
    const pending = journal.read();
    assert.equal(pending.phase, 'restart_pending');
    assert.equal(pending.report.deletedCount, 2);
    assert.equal(pending.report.missingCount, 0);
    assert.deepEqual(pending.report.errors, []);
    assert.equal(JSON.stringify(pending).includes('/secret'), false);
    assert.equal(JSON.stringify(pending).includes('canary'), false);
    assert.equal(journal.canFinalize(), true);
    assert.equal(journal.needsRecovery(), true);

    assert.throws(() => journal.finalize('other'), { code: 'RESET_JOURNAL_MISMATCH' });
    fs.writeFileSync(path.join(dir, 'unrelated.fixture'), 'preserve');
    journal.finalize(resetId);
    assert.equal(journal.read(), null);
    assert.equal(journal.canFinalize(), false);
    assert.equal(journal.needsRecovery(), false);
    assert.equal(fs.existsSync(path.join(dir, '.reset-journal.json')), false);
    assert.equal(fs.readFileSync(path.join(dir, 'unrelated.fixture'), 'utf8'), 'preserve');
});

test('legacy, corrupt, unsupported, and incomplete J1 records cannot finalize', t => {
    const dir = fixture(t), journal = createResetJournal(dir), filename = path.join(dir, '.reset-journal.json');
    for (const [body, expectedPhase] of [
        [JSON.stringify({ resetId: 'old', phase: 'restart_pending' }), 'legacy'],
        ['{', 'corrupt'],
        [JSON.stringify({ schemaVersion: 77, resetId: 'future', phase: 'restart_pending' }), 'unsupported'],
        [JSON.stringify({ schemaVersion: 1, resetId: 'incomplete', phase: 'restart_pending', purged: true }), 'corrupt']
    ]) {
        fs.writeFileSync(filename, body);
        assert.equal(journal.read().phase, expectedPhase);
        assert.equal(journal.needsRecovery(), true);
        assert.equal(journal.canFinalize(), false);
        assert.throws(() => journal.finalize('old'), { code: 'RESET_JOURNAL_NOT_FINALIZABLE' });
        fs.unlinkSync(filename);
    }
});

test('a missing or symlinked journal directory is unavailable and requires recovery', t => {
    const base = fixture(t), stateDir = path.join(base, 'state');
    fs.mkdirSync(stateDir);
    const journal = createResetJournal(stateDir);
    journal.begin('directory-gone');
    fs.rmSync(stateDir, { recursive: true, force: true });
    assert.deepEqual(journal.read(), { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.canFinalize(), false);
    assert.throws(() => journal.begin('must-stop'), { code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });

    const realDir = path.join(base, 'real-state');
    const linkedDir = path.join(base, 'linked-state');
    fs.mkdirSync(realDir);
    const linkedJournal = createResetJournal(realDir);
    linkedJournal.begin('symlinked-directory');
    fs.symlinkSync(realDir, linkedDir, 'dir');
    const viaLink = createResetJournal(linkedDir);
    assert.deepEqual(viaLink.read(), { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
    assert.equal(viaLink.needsRecovery(), true);
    assert.equal(viaLink.canFinalize(), false);
});

test('a process crash leaves pre-finalization phases in recovery and restart_pending can finalize', t => {
    const dir = fixture(t);
    const modulePath = require.resolve('../services/resetJournal');
    const script = `
      const j = require(process.argv[1]).createResetJournal(process.argv[2]);
      const id = process.argv[3];
      const receipt = { resetId: id, epoch: 1, cleared: { messages: 0, generations: 0 },
        checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } };
      j.begin(id); j.mark(id, 'purging'); j.mark(id, 'closing', { memory: receipt });
      j.mark(id, 'wiping');
      if (process.argv[4] === 'pending') j.mark(id, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
      process.exit(23);
    `;
    const beforePending = spawnSync(process.execPath, ['-e', script, modulePath, dir, 'crash-wiping', 'wiping'], { encoding: 'utf8' });
    assert.equal(beforePending.status, 23);
    const recovering = createResetJournal(dir);
    assert.equal(recovering.read().phase, 'wiping');
    assert.equal(recovering.canFinalize(), false);
    assert.equal(recovering.needsRecovery(), true);
    assert.throws(() => recovering.begin('cannot-restart'), { code: 'EEXIST' });

    fs.unlinkSync(path.join(dir, '.reset-journal.json'));
    const afterPending = spawnSync(process.execPath, ['-e', script, modulePath, dir, 'crash-pending', 'pending'], { encoding: 'utf8' });
    assert.equal(afterPending.status, 23);
    const pending = createResetJournal(dir);
    assert.equal(pending.read().phase, 'restart_pending');
    assert.equal(pending.canFinalize(), true);
    assert.equal(pending.needsRecovery(), true);
    pending.finalize('crash-pending');
    assert.equal(pending.read(), null);
    assert.equal(pending.needsRecovery(), false);
});

test('separate processes can advance the same durable journal in order', t => {
    const dir = fixture(t), journal = createResetJournal(dir), resetId = 'cross-process';
    journal.begin(resetId);
    const script = `
      const j = require(process.argv[1]).createResetJournal(process.argv[2]);
      const id = process.argv[3];
      const memory = { resetId: id, epoch: 2, cleared: { messages: 3, generations: 1 },
        checkpoint: { busy: true }, providers: { policy: 'preserve', reset: false } };
      j.mark(id, 'purging'); j.mark(id, 'closing', { memory }); process.exit(23);
    `;
    const result = spawnSync(process.execPath, ['-e', script, require.resolve('../services/resetJournal'), dir, resetId], { encoding: 'utf8' });
    assert.equal(result.status, 23);
    assert.equal(journal.read().phase, 'closing');
    assert.equal(journal.read().memory.checkpoint.busy, true);
    journal.mark(resetId, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
    assert.equal(journal.canFinalize(), true);
});

test('an fsync error restores restart_pending; a failed restore is reported without a false recovery claim', t => {
    const dir = fixture(t), journal = createResetJournal(dir), resetId = 'fsync-finalize';
    journal.begin(resetId);
    journal.mark(resetId, 'purging');
    journal.mark(resetId, 'closing', { memory: receipt(resetId) });
    journal.mark(resetId, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });

    const originalFsync = fs.fsyncSync;
    const originalLink = fs.linkSync;
    const originalUnlink = fs.unlinkSync;
    let journalWasUnlinked = false;
    let failDirectoryFsync = true;
    try {
        fs.unlinkSync = target => {
            const result = originalUnlink(target);
            if (target === path.join(dir, '.reset-journal.json')) journalWasUnlinked = true;
            return result;
        };
        fs.fsyncSync = fd => {
            if (journalWasUnlinked && fs.fstatSync(fd).isDirectory() && failDirectoryFsync) {
                failDirectoryFsync = false;
                throw Object.assign(new Error('fixture directory fsync failure'), { code: 'EIO' });
            }
            return originalFsync(fd);
        };
        assert.throws(() => journal.finalize(resetId), { code: 'EIO' });
        assert.equal(journal.read().phase, 'restart_pending');
        assert.equal(journal.needsRecovery(), true);

        // Exercise the irreducible case: the directory fsync fails after unlink,
        // then the restore cannot publish the evidence. The API must surface a
        // distinct error; it cannot claim that the next process will recover.
        journalWasUnlinked = false;
        journal.finalize(resetId);
        assert.equal(journal.read(), null);
        journal.begin(`${resetId}-second`);
        journal.mark(`${resetId}-second`, 'purging');
        journal.mark(`${resetId}-second`, 'closing', { memory: receipt(`${resetId}-second`) });
        journal.mark(`${resetId}-second`, 'wiping');
        journal.mark(`${resetId}-second`, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
        journalWasUnlinked = false;
        // Arrange both failure points only for the next finalize call.
        fs.unlinkSync = target => {
            const result = originalUnlink(target);
            if (target === path.join(dir, '.reset-journal.json')) journalWasUnlinked = true;
            return result;
        };
        let secondDirectoryFailure = true;
        fs.fsyncSync = fd => {
            if (journalWasUnlinked && fs.fstatSync(fd).isDirectory() && secondDirectoryFailure) {
                secondDirectoryFailure = false;
                throw Object.assign(new Error('fixture directory fsync failure'), { code: 'EIO' });
            }
            return originalFsync(fd);
        };
        fs.linkSync = (from, to) => {
            if (journalWasUnlinked && to === path.join(dir, '.reset-journal.json')) throw Object.assign(new Error('fixture restore failure'), { code: 'EIO' });
            return originalLink(from, to);
        };
        assert.throws(() => journal.finalize(`${resetId}-second`), { code: 'RESET_JOURNAL_EVIDENCE_RESTORE_FAILED' });
        assert.equal(journal.read(), null);
        assert.equal(journal.needsRecovery(), false);
    } finally {
        fs.fsyncSync = originalFsync;
        fs.linkSync = originalLink;
        fs.unlinkSync = originalUnlink;
    }
});

test('a lock-unlink fsync failure leaves a visible recovery marker after finalization', t => {
    const dir = fixture(t), journal = createResetJournal(dir), resetId = 'unlock-fsync';
    journal.begin(resetId);
    journal.mark(resetId, 'purging');
    journal.mark(resetId, 'closing', { memory: receipt(resetId) });
    journal.mark(resetId, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });

    const originalFsync = fs.fsyncSync;
    const originalUnlink = fs.unlinkSync;
    let lockWasUnlinked = false;
    let failOnce = true;
    try {
        fs.unlinkSync = target => {
            const result = originalUnlink(target);
            if (target === path.join(dir, '.reset-journal.lock')) lockWasUnlinked = true;
            return result;
        };
        fs.fsyncSync = fd => {
            if (lockWasUnlinked && fs.fstatSync(fd).isDirectory() && failOnce) {
                failOnce = false;
                throw Object.assign(new Error('fixture lock fsync failure'), { code: 'EIO' });
            }
            return originalFsync(fd);
        };
        assert.throws(() => journal.finalize(resetId), { code: 'EIO' });
        assert.equal(journal.read().phase, 'restart_pending');
        assert.equal(fs.existsSync(path.join(dir, '.reset-journal.lock')), true);
        assert.equal(journal.needsRecovery(), true);
        assert.equal(journal.canFinalize(), false);
    } finally {
        fs.fsyncSync = originalFsync;
        fs.unlinkSync = originalUnlink;
    }
});

test('exclusive lock fails closed while a separate process owns the journal lock', async t => {
    const dir = fixture(t), journal = createResetJournal(dir);
    const crashScript = `
      const fs = require('node:fs'); const path = require('node:path');
      fs.openSync(path.join(process.argv[1], '.reset-journal.lock'), 'wx', 0o600);
      process.exit(23);
    `;
    const crashed = spawnSync(process.execPath, ['-e', crashScript, dir], { encoding: 'utf8' });
    assert.equal(crashed.status, 23);
    assert.equal(journal.read(), null);
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.canFinalize(), false);
    assert.throws(() => journal.begin('stale-lock'), { code: 'RESET_JOURNAL_LOCKED' });
    fs.unlinkSync(path.join(dir, '.reset-journal.lock'));
    assert.equal(journal.needsRecovery(), false);

    const script = `
      const fs = require('node:fs'); const path = require('node:path');
      const fd = fs.openSync(path.join(process.argv[1], '.reset-journal.lock'), 'wx', 0o600);
      process.stdout.write('locked\\n');
      process.stdin.once('data', () => { fs.closeSync(fd); fs.unlinkSync(path.join(process.argv[1], '.reset-journal.lock')); process.exit(0); });
    `;
    const child = spawn(process.execPath, ['-e', script, dir], { stdio: ['pipe', 'pipe', 'pipe'] });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    await once(child.stdout, 'data');
    assert.equal(journal.needsRecovery(), true);
    assert.throws(() => journal.begin('locked'), { code: 'RESET_JOURNAL_LOCKED' });
    assert.equal(fs.existsSync(path.join(dir, '.reset-journal.json')), false);
    child.stdin.write('release\n');
    await once(child, 'exit');
    journal.begin('after-lock');
    assert.equal(journal.read().phase, 'quiescing');
});
