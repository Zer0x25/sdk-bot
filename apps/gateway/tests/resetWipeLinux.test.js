const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

if (process.platform === 'linux') {
    let build, binary, raceFixture;
    before(() => {
        build = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-wipe-built-'));
        binary = path.join(build, 'reset-wipe-linux');
        raceFixture = path.join(build, 'reset-wipe-race.so');
        const flags = ['-std=c17', '-O2', '-Wall', '-Wextra', '-Werror'];
        for (const args of [
            [...flags, path.join(__dirname, '../native/reset-wipe-linux.c'), '-o', binary],
            [...flags, '-fPIC', '-shared', path.join(__dirname, 'helpers/resetWipeRace.c'), '-o', raceFixture, '-ldl']
        ]) {
            const compile = spawnSync('cc', args, { encoding: 'utf8' });
            assert.equal(compile.status, 0, compile.error || compile.stderr);
        }
    });
    after(() => {
        if (build) fs.rmSync(build, { recursive: true, force: true });
    });

    function fixture(t) {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-wipe-state-'));
        t.after(() => fs.rmSync(base, { recursive: true, force: true }));
        const root = path.join(base, 'state');
        fs.mkdirSync(root, { mode: 0o700 });
        const canary = path.join(base, 'canary');
        fs.writeFileSync(canary, 'preserve outside root');
        const state = name => path.join(root, name);
        const write = (name, value) => fs.writeFileSync(state(name), value, { mode: 0o600 });
        const read = name => fs.readFileSync(state(name), 'utf8');
        const mkdir = name => fs.mkdirSync(state(name), { mode: 0o700 });

        function wipe(name, expected, { kind = 'file', protect = [], race } = {}) {
            const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
            const fds = [];
            try {
                for (const target of [root, state(expected), ...protect]) fds.push(fs.openSync(target, flags));
                const env = race ? { LD_PRELOAD: raceFixture, SDK_WIPE_FIXTURE: race } : {};
                const args = [name, kind, ...protect.map((_, index) => String(5 + index))];
                return spawnSync(binary, args, { env, stdio: ['ignore', 'pipe', 'pipe', ...fds], encoding: 'utf8', timeout: 10000 });
            } finally {
                for (const fd of fds) fs.closeSync(fd);
            }
        }
        return { root, state, canary, write, read, mkdir, wipe };
    }

    function expectStatus(result, expected) {
        assert.equal(result.status, expected, result.error || result.stderr);
        assert.equal(result.stderr.trim(), { 0: '', 2: 'RESET_WIPE_REJECTED', 3: 'RESET_WIPE_RECOVERY_REQUIRED' }[expected]);
    }

    test('removes a pinned file and a nested directory within the approved root', t => {
        const f = fixture(t);
        f.mkdir('queue');
        f.mkdir('attachments');
        f.mkdir('attachments/day');
        f.write('queue/messages.jsonl', 'delete queue');
        f.write('attachments/day/photo', 'delete photo');
        f.write('.reset-journal.json', 'keep journal');
        f.write('.gateway.lock.guard', 'keep guard');
        const protect = [f.state('.reset-journal.json'), f.state('.gateway.lock.guard')];
        expectStatus(f.wipe('queue/messages.jsonl', 'queue/messages.jsonl', { protect }), 0);
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir', protect }), 0);
        assert.deepEqual(fs.readdirSync(f.root).sort(), ['.gateway.lock.guard', '.reset-journal.json', 'queue']);
        assert.deepEqual(fs.readdirSync(f.state('queue')), []);
        assert.equal(f.read('.reset-journal.json'), 'keep journal');
        assert.equal(f.read('.gateway.lock.guard'), 'keep guard');
        assert.equal(fs.readFileSync(f.canary, 'utf8'), 'preserve outside root');
    });

    test('rejects traversal, a different pinned inode and an insecure parent', t => {
        const f = fixture(t);
        f.write('planned', 'keep');
        f.write('other', 'keep both');
        for (const name of ['.', '../canary', f.canary, 'queue/../planned', 'queue//planned', 'planned/', 'bad\nname']) {
            expectStatus(f.wipe(name, 'planned'), 2);
        }
        expectStatus(f.wipe('other', 'planned'), 2);
        f.mkdir('shared');
        fs.chmodSync(f.state('shared'), 0o777);
        f.write('shared/message', 'keep');
        expectStatus(f.wipe('shared/message', 'shared/message'), 2);
        assert.equal(f.read('planned'), 'keep');
        assert.equal(f.read('other'), 'keep both');
        assert.equal(f.read('shared/message'), 'keep');
    });

    test('rejects protected inodes, nested symlinks, hardlinks and symlink parents', t => {
        const f = fixture(t);
        f.mkdir('attachments');
        f.write('attachments/credential', 'preserve');
        const protect = [f.state('attachments/credential')];
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir', protect }), 2);
        assert.equal(f.read('attachments/credential'), 'preserve');
        fs.symlinkSync(f.canary, f.state('attachments/symlink'));
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir' }), 2);
        fs.unlinkSync(f.state('attachments/symlink'));
        fs.linkSync(f.canary, f.state('attachments/hardlink'));
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir' }), 2);
        fs.symlinkSync(f.state('attachments'), f.state('alias'));
        expectStatus(f.wipe('alias/credential', 'attachments/credential'), 2);
        assert.equal(fs.readFileSync(f.canary, 'utf8'), 'preserve outside root');
        assert.equal(fs.existsSync(f.state('.reset-wipe')), false);
    });

    test('reserves journal and recovery marker names even when the caller does not pass their descriptors', t => {
        const f = fixture(t);
        f.write('.reset-journal.json', 'keep journal');
        f.mkdir('attachments');
        f.write('attachments/.reset-journal.lock', 'keep marker');
        expectStatus(f.wipe('.reset-journal.json', '.reset-journal.json'), 2);
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir' }), 2);
        assert.equal(f.read('.reset-journal.json'), 'keep journal');
        assert.equal(f.read('attachments/.reset-journal.lock'), 'keep marker');
    });

    for (const type of ['file', 'symlink']) {
        test(`does not delete a ${type} substituted immediately before rename`, t => {
            const f = fixture(t);
            f.write('planned', 'original');
            if (type === 'symlink') fs.symlinkSync(f.canary, f.state('replacement'));
            else f.write('replacement', 'unplanned');
            expectStatus(f.wipe('planned', 'planned', { race: 'before-capture' }), 2);
            assert.equal(f.read('parked'), 'original');
            if (type === 'symlink') assert.equal(fs.readlinkSync(f.state('planned')), f.canary);
            else assert.equal(f.read('planned'), 'unplanned');
            assert.equal(fs.readFileSync(f.canary, 'utf8'), 'preserve outside root');
            assert.equal(fs.existsSync(f.state('.reset-wipe')), false);
        });
    }

    test('detects a substituted descendant and restores the captured directory', t => {
        const f = fixture(t);
        f.mkdir('attachments');
        f.write('attachments/message', 'planned child');
        f.write('replacement', 'unplanned child');
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir', race: 'descendant-changed' }), 2);
        assert.equal(f.read('attachments/message'), 'unplanned child');
        assert.equal(f.read('parked'), 'planned child');
        assert.equal(fs.existsSync(f.state('.reset-wipe')), false);
    });

    test('retains both objects when the source name is occupied again after capture', t => {
        const f = fixture(t);
        f.write('planned', 'captured');
        f.write('replacement', 'now at source');
        expectStatus(f.wipe('planned', 'planned', { race: 'source-reused' }), 3);
        assert.equal(f.read('.reset-wipe/entry'), 'captured');
        assert.equal(f.read('.reset-wipe/source'), 'planned');
        assert.equal(f.read('planned'), 'now at source');
        expectStatus(f.wipe('planned', 'planned'), 3);
        assert.equal(f.read('planned'), 'now at source');
    });

    test('does not delete or restore into a parent that was concurrently replaced', t => {
        const f = fixture(t);
        f.mkdir('queue');
        f.write('queue/message', 'captured from old parent');
        expectStatus(f.wipe('queue/message', 'queue/message', { race: 'parent-moved' }), 3);
        assert.equal(f.read('.reset-wipe/entry'), 'captured from old parent');
        assert.equal(f.read('.reset-wipe/source'), 'queue/message');
        assert.deepEqual(fs.readdirSync(f.state('queue')), []);
        assert.deepEqual(fs.readdirSync(f.state('parked')), []);
    });

    test('leaves partial deletion in the private directory and blocks a retry', t => {
        const f = fixture(t);
        f.mkdir('attachments');
        f.write('attachments/a-first', 'deleted');
        f.write('attachments/z-second', 'preserved after failure');
        expectStatus(f.wipe('attachments', 'attachments', { kind: 'dir', race: 'partial' }), 3);
        assert.equal(fs.existsSync(f.state('attachments')), false);
        assert.deepEqual(fs.readdirSync(f.state('.reset-wipe/entry')), ['z-second']);
        assert.equal(f.read('.reset-wipe/entry/z-second'), 'preserved after failure');
        assert.equal(f.read('.reset-wipe/source'), 'attachments');
        expectStatus(f.wipe('attachments', '.reset-wipe/entry', { kind: 'dir' }), 3);
    });

    for (const race of ['sync-fails', 'killed']) {
        test(`leaves a recoverable capture on ${race}`, t => {
            const f = fixture(t);
            f.write('planned', 'original');
            const result = f.wipe('planned', 'planned', { race });
            if (race === 'killed') assert.equal(result.signal, 'SIGKILL');
            else expectStatus(result, 3);
            assert.equal(f.read('.reset-wipe/source'), 'planned');
            assert.equal(f.read('.reset-wipe/entry'), 'original');
            assert.equal(fs.statSync(f.state('.reset-wipe')).mode & 0o777, 0o700);
            expectStatus(f.wipe('planned', '.reset-wipe/entry'), 3);
        });
    }
}
