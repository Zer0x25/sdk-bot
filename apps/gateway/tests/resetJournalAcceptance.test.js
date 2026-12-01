const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createResetJournal } = require('../services/resetJournal');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-acceptance-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('empty valid store is ready; EACCES and EROFS require recovery', t => {
    const dir = fixture(t), journal = createResetJournal(dir);
    assert.equal(journal.needsRecovery(), false);
    const access = fs.accessSync;
    try {
        for (const code of ['EACCES', 'EROFS']) {
            fs.accessSync = (target, mode) => {
                if (target.startsWith('/proc/self/fd/')) throw Object.assign(new Error(code), { code });
                return access(target, mode);
            };
            assert.equal(journal.needsRecovery(), true);
            assert.equal(journal.read().code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
            assert.throws(() => journal.begin('blocked'), { code: 'RESET_JOURNAL_STORE_UNAVAILABLE' });
        }
    } finally { fs.accessSync = access; }
    journal.begin('protected');
    const open = fs.openSync;
    try {
        fs.openSync = (target, ...args) => {
            if (path.basename(target) === '.reset-journal.json') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
            return open(target, ...args);
        };
        assert.equal(journal.needsRecovery(), true);
        assert.equal(journal.read().code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    } finally { fs.openSync = open; }
});

test('two separate processes racing begin produce exactly one winner', async t => {
    const dir = fixture(t);
    const script = `const j=require(process.argv[1]).createResetJournal(process.argv[2]);
        process.stdout.write('ready\\n'); process.stdin.once('data',()=>{
        try { j.begin(process.argv[3]); process.exit(0); } catch { process.exit(2); } });`;
    const modulePath = require.resolve('../services/resetJournal');
    const children = ['one', 'two'].map(id => spawn(process.execPath, ['-e', script, modulePath, dir, id], { stdio: ['pipe', 'pipe', 'pipe'] }));
    t.after(() => children.forEach(child => { if (child.exitCode === null) child.kill(); }));
    await Promise.all(children.map(child => once(child.stdout, 'data')));
    const exits = children.map(child => once(child, 'exit'));
    children.forEach(child => child.stdin.write('go\n'));
    const results = await Promise.all(exits);
    assert.deepEqual(results.map(([code]) => code).sort(), [0, 2]);
    assert.ok(['one', 'two'].includes(createResetJournal(dir).read().resetId));
});

test('inspection sees the journal when a concurrent begin publishes it and unlocks between reads', { timeout: 8000 }, async t => {
    const dir = fixture(t);
    const marker = path.join(dir, '.reset-journal.lock');
    const release = path.join(dir, 'release-writer');
    const script = `
        const fs = require('node:fs');
        const path = require('node:path');
        const fsApi = Object.create(fs);
        fsApi.openSync = (target, ...args) => {
            const fd = fs.openSync(target, ...args);
            if (path.basename(target) === '.reset-journal.lock' && args[0] === 'wx') {
                process.stdout.write('locked\\n');
                const pause = new Int32Array(new SharedArrayBuffer(4));
                const deadline = Date.now() + 3000;
                while (!fs.existsSync(process.argv[3])) {
                    if (Date.now() >= deadline) throw new Error('reader did not release writer');
                    Atomics.wait(pause, 0, 0, 5);
                }
            }
            return fd;
        };
        require(process.argv[1]).createResetJournal(process.argv[2], { fsApi }).begin('inflight');
    `;
    const modulePath = require.resolve('../services/resetJournal');
    const child = spawn(process.execPath, ['-e', script, modulePath, dir, release], { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const exited = once(child, 'exit');
    await once(child.stdout, 'data');
    assert.equal(fs.existsSync(marker), true);

    const fsApi = Object.create(fs);
    let releasedWriter = false;
    fsApi.openSync = (target, ...args) => {
        try { return fs.openSync(target, ...args); }
        catch (error) {
            if (error.code === 'ENOENT' && path.basename(target) === '.reset-journal.json' && !releasedWriter) {
                releasedWriter = true;
                fs.writeFileSync(release, '');
                const pause = new Int32Array(new SharedArrayBuffer(4));
                const deadline = Date.now() + 3000;
                while (fs.existsSync(marker)) {
                    if (Date.now() >= deadline) throw new Error('writer did not unlock', { cause: error });
                    Atomics.wait(pause, 0, 0, 5);
                }
            }
            throw error;
        }
    };
    const needsRecovery = createResetJournal(dir, { fsApi }).needsRecovery();
    assert.deepEqual(await exited, [0, null]);
    assert.equal(releasedWriter, true);
    assert.equal(createResetJournal(dir).read().resetId, 'inflight');
    assert.equal(needsRecovery, true);
});

test('process crash around rename and file or directory fsync preserves recovery', t => {
    const root = fixture(t), modulePath = require.resolve('../services/resetJournal');
    for (const stage of ['before-rename', 'after-rename', 'before-file-fsync', 'after-dir-fsync']) {
        const dir = path.join(root, stage); fs.mkdirSync(dir);
        createResetJournal(dir).begin(stage);
        const script = `const fs=require('node:fs'); const j=require(process.argv[1]).createResetJournal(process.argv[2]);
          const stage=process.argv[3]; const rename=fs.renameSync, sync=fs.fsyncSync; let renamed=false;
          fs.renameSync=(a,b)=>{ if(stage==='before-rename') process.exit(31); rename(a,b); renamed=true; if(stage==='after-rename') process.exit(31); };
          fs.fsyncSync=fd=>{ const s=fs.fstatSync(fd); if(stage==='before-file-fsync' && s.isFile() && s.size>0) process.exit(31);
            sync(fd); if(stage==='after-dir-fsync' && renamed && s.isDirectory()) process.exit(31); };
          j.mark(stage,'purging');`;
        const child = spawnSync(process.execPath, ['-e', script, modulePath, dir, stage]);
        assert.equal(child.status, 31, stage);
        const journal = createResetJournal(dir);
        assert.equal(journal.needsRecovery(), true, stage);
        assert.ok(['quiescing', 'purging'].includes(journal.read().phase), stage);
        assert.equal(journal.canFinalize(), false, stage);
    }
});
