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
        checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } };
      j.mark(id, 'purging'); j.mark(id, 'closing', { memory }); process.exit(23);
    `;
    const result = spawnSync(process.execPath, ['-e', script, require.resolve('../services/resetJournal'), dir, resetId], { encoding: 'utf8' });
    assert.equal(result.status, 23);
    assert.equal(journal.read().phase, 'closing');
    assert.equal(journal.read().memory.checkpoint.busy, false);
    journal.mark(resetId, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
    assert.equal(journal.canFinalize(), true);
});

test('busy receipts cannot advance the journal or auto-finalize an earlier record', t => {
    const dir = fixture(t);
    const journal = createResetJournal(dir);
    const resetId = 'busy-receipt';
    journal.begin(resetId);
    journal.mark(resetId, 'purging');
    const memory = { resetId, epoch: 1, cleared: { messages: 2, generations: 0 },
        checkpoint: { busy: true }, providers: { policy: 'preserve', reset: false } };
    assert.throws(() => journal.mark(resetId, 'closing', { memory }), { code: 'RESET_BRAIN_RECEIPT_INVALID' });
    assert.equal(journal.read().phase, 'purging');

    const filename = path.join(dir, '.reset-journal.json');
    const earlierRecord = { ...journal.read(), phase: 'closing', purged: true, memory };
    fs.writeFileSync(filename, JSON.stringify(earlierRecord));
    assert.throws(() => journal.mark(resetId, 'wiping'), { code: 'RESET_BRAIN_RECEIPT_INVALID' });
    const pending = { ...earlierRecord, phase: 'restart_pending', report: { deletedCount: 0, missingCount: 0, errors: [] } };
    fs.writeFileSync(filename, JSON.stringify(pending));
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.canFinalize(), false);
    assert.throws(() => journal.finalize(resetId), { code: 'RESET_JOURNAL_NOT_FINALIZABLE' });
    assert.deepEqual(journal.read(), pending);
});

function prepareFinalization(dir, resetId) {
    const journal = createResetJournal(dir);
    journal.begin(resetId);
    journal.mark(resetId, 'purging');
    journal.mark(resetId, 'closing', { memory: receipt(resetId) });
    journal.mark(resetId, 'wiping');
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
    return journal.read();
}

function runJournalProcess(dir, script, ...args) {
    return spawnSync(process.execPath, ['-e', script, require.resolve('../services/resetJournal'), dir, ...args],
        { encoding: 'utf8', timeout: 5000 });
}

function inspectFromNewProcess(dir) {
    const result = runJournalProcess(dir, `
        const j = require(process.argv[1]).createResetJournal(process.argv[2]);
        process.stdout.write(JSON.stringify({ record: j.read(), recovery: j.needsRecovery(), canFinalize: j.canFinalize() }));
    `);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
}

test('interrupted finalization preserves the verified receipt across processes', t => {
    const root = fixture(t);
    for (const stage of ['before-unlink', 'after-unlink', 'before-unlock', 'unlock-error', 'sync-error']) {
        const dir = path.join(root, stage);
        fs.mkdirSync(dir);
        const record = prepareFinalization(dir, stage);
        const result = runJournalProcess(dir, `
            const fs = require('node:fs');
            const path = require('node:path');
            const j = require(process.argv[1]).createResetJournal(process.argv[2]);
            const stage = process.argv[3];
            const unlink = fs.unlinkSync, sync = fs.fsyncSync, open = fs.openSync, link = fs.linkSync;
            const ioError = () => Object.assign(new Error('fixture I/O error'), { code: 'EIO' });
            let journalRemoved = false;
            fs.unlinkSync = target => {
                const name = path.basename(target);
                if (name === '.reset-journal.json') {
                    if (stage === 'before-unlink') process.exit(23);
                    unlink(target);
                    journalRemoved = true;
                    if (stage === 'after-unlink') process.exit(23);
                    return;
                }
                if (stage === 'before-unlock') process.exit(23);
                if (stage === 'unlock-error') throw ioError();
                unlink(target);
            };
            fs.fsyncSync = fd => {
                if (journalRemoved && stage === 'sync-error') throw ioError();
                sync(fd);
            };
            fs.openSync = (target, ...options) => {
                if (journalRemoved && stage === 'sync-error' && options[0] === 'wx') throw ioError();
                return open(target, ...options);
            };
            fs.linkSync = (...options) => {
                if (journalRemoved && stage === 'sync-error') throw ioError();
                return link(...options);
            };
            try { j.finalize(stage); } catch (error) {
                if (error.code === 'EIO') process.exit(23);
                throw error;
            }
        `, stage);
        assert.equal(result.status, 23, `${stage}: ${result.stderr}`);
        assert.equal(fs.existsSync(path.join(dir, '.reset-journal.lock')), true, stage);
        assert.deepEqual(inspectFromNewProcess(dir), { record, recovery: true, canFinalize: false }, stage);
        assert.throws(() => createResetJournal(dir).finalize(stage), { code: 'RESET_JOURNAL_LOCKED' });
    }
});

test('mount validation failure after journal deletion retains the receipt', t => {
    const dir = fixture(t);
    const resetId = 'mount-validation';
    const record = prepareFinalization(dir, resetId);
    const fsApi = Object.create(fs);
    let journalRemoved = false;
    fsApi.unlinkSync = target => {
        fs.unlinkSync(target);
        if (path.basename(target) === '.reset-journal.json') journalRemoved = true;
    };
    const journal = createResetJournal(dir, {
        fsApi,
        validateMount() {
            if (journalRemoved) throw Object.assign(new Error('fixture mount error'), { code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
        }
    });
    assert.throws(() => journal.finalize(resetId), { code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
    assert.deepEqual(inspectFromNewProcess(dir), { record, recovery: true, canFinalize: false });
});

test('after removing the durable marker, finalization cannot report a cleanup error', t => {
    const dir = fixture(t);
    const resetId = 'commit-point';
    prepareFinalization(dir, resetId);
    const fsApi = Object.create(fs);
    let unlocked = false;
    let closeFailed = false;
    fsApi.unlinkSync = target => {
        fs.unlinkSync(target);
        if (path.basename(target) === '.reset-journal.lock') unlocked = true;
    };
    fsApi.closeSync = fd => {
        fs.closeSync(fd);
        if (unlocked) {
            closeFailed = true;
            throw Object.assign(new Error('fixture descriptor close error'), { code: 'EIO' });
        }
    };
    const journal = createResetJournal(dir, {
        fsApi,
        validateMount() {
            assert.equal(unlocked, false, 'all validation must precede the commit point');
        }
    });
    assert.doesNotThrow(() => journal.finalize(resetId));
    assert.equal(closeFailed, true, 'the test must inject a cleanup failure');
    assert.deepEqual(inspectFromNewProcess(dir), { record: null, recovery: false, canFinalize: false });
});

test('directory replacement during finalization cannot redirect the unlink to a canary', t => {
    const root = fixture(t);
    const dir = path.join(root, 'state');
    const original = path.join(root, 'original');
    const replacement = path.join(root, 'replacement');
    fs.mkdirSync(dir);
    fs.mkdirSync(replacement);
    const record = prepareFinalization(dir, 'swapped');
    fs.writeFileSync(path.join(replacement, '.reset-journal.json'), 'canary');

    const result = runJournalProcess(dir, `
        const fs = require('node:fs');
        const path = require('node:path');
        const j = require(process.argv[1]).createResetJournal(process.argv[2]);
        const unlink = fs.unlinkSync;
        fs.unlinkSync = target => {
            if (path.basename(target) === '.reset-journal.json') {
                fs.renameSync(process.argv[2], process.argv[3]);
                fs.symlinkSync(process.argv[4], process.argv[2], 'dir');
            }
            return unlink(target);
        };
        try { j.finalize('swapped'); } catch (error) {
            if (error.code === 'RESET_JOURNAL_STORE_UNAVAILABLE' && j.needsRecovery()) process.exit(23);
            throw error;
        }
    `, original, replacement);
    assert.equal(result.status, 23, result.stderr);
    assert.equal(fs.readFileSync(path.join(replacement, '.reset-journal.json'), 'utf8'), 'canary');
    assert.deepEqual(inspectFromNewProcess(original), { record, recovery: true, canFinalize: false });
    assert.deepEqual(inspectFromNewProcess(dir), {
        record: { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' }, recovery: true, canFinalize: false
    });
});

test('post-finalization inspection rejects a directory replaced at commit', t => {
    const root = fixture(t);
    const dir = path.join(root, 'state');
    fs.mkdirSync(dir);
    const resetId = 'swap-at-commit';
    prepareFinalization(dir, resetId);
    const fsApi = Object.create(fs);
    fsApi.unlinkSync = target => {
        if (path.basename(target) === '.reset-journal.lock') {
            fs.renameSync(dir, path.join(root, 'original'));
            fs.mkdirSync(dir);
            fs.writeFileSync(path.join(dir, 'canary'), 'keep');
        }
        fs.unlinkSync(target);
    };
    const journal = createResetJournal(dir, { fsApi });
    journal.finalize(resetId);
    assert.equal(journal.needsRecovery(), true);
    assert.equal(journal.read().code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.equal(fs.readFileSync(path.join(dir, 'canary'), 'utf8'), 'keep');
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
