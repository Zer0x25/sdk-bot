const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { promisify } = require('node:util');

const run = promisify(execFile);
const image = process.env.SDK_J4_TEST_IMAGE;
const state = '/var/lib/sdk-bot';
const fixture = '/tmp/reset-journal-fixture.cjs';
const source = path.join(__dirname, path.basename(fixture));
const phases = new Map([['quiescing', false], ['purging', null], ['closing', true], ['wiping', true],
    ['restart_pending', true]]);

async function docker(...args) {
    const { stdout } = await run('docker', args, { timeout: 20_000 });
    return stdout.trim();
}

function sandbox(t, mount = 'volume') {
    const resetId = 'j4-' + randomUUID();
    const volume = resetId;
    const secret = randomUUID() + randomUUID();
    const env = {
        NODE_ENV: 'production',
        SDK_BOT_TEST: '1',
        SDK_RESET_JOURNAL_DOCKER: '1',
        SDK_RESET_JOURNAL_PATH: state + '/.reset-journal.json',
        SDK_GATEWAY_LOCK_PATH: state + '/.gateway.lock',
        SDK_CONVERSATIONS_DB_PATH: state + '/archive.db',
        SDK_CONTACTS_DB_PATH: state + '/contacts.json',
        SDK_SETTINGS_DB_PATH: state + '/settings.json',
        SDK_BROADCAST_DB_PATH: state + '/broadcast.json',
        SDK_MESSAGE_QUEUE_PATH: state + '/queue/pending.jsonl',
        SDK_AUTH_DIR: state + '/auth',
        SDK_ATTACHMENT_DIR: state + '/attachments',
        BRAIN_API_BASE: 'http://127.0.0.1:1',
        STATUS_HOST: '127.0.0.1',
        STATUS_PORT: '3640',
        INTERNAL_BUS_HOST: '127.0.0.1',
        INTERNAL_BUS_PORT: '3240',
        SDK_PANEL_GATEWAY_SECRET: secret
    };
    const created = new Set();
    let volumeCreated = false;
    t.after(async () => {
        const results = await Promise.allSettled([...created].map(id => docker('rm', '-f', id)));
        if (volumeCreated) await docker('volume', 'rm', volume);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
    });

    async function start(command, extra = {}) {
        const args = Object.entries({ ...env, ...extra }).flatMap(([key, value]) => ['--env', key + '=' + value]);
        const mounts = {
            volume: ['--mount', 'type=volume,src=' + volume + ',dst=' + state],
            tmpfs: ['--mount', 'type=tmpfs,dst=' + state],
            none: []
        };
        const id = await docker('create', '--pull=never', '--network', 'none', '--init',
            '--label', 'sdk-bot.reset-journal-test=' + resetId,
            ...mounts[mount],
            ...args, image, ...command);
        created.add(id);
        await docker('cp', source, id + ':' + fixture);
        await docker('start', id);
        return id;
    }

    async function expectExit(id, code, log) {
        const actual = await docker('wait', id);
        const output = await logs(id);
        assert.equal(actual, String(code), output);
        if (log) assert.match(output, log);
        await docker('rm', id);
        created.delete(id);
        return output;
    }

    async function logs(id) {
        const output = await run('docker', ['logs', id], { timeout: 5000 });
        return output.stdout + output.stderr;
    }

    async function seed(phase, crash = true) {
        await docker('volume', 'create', '--label', 'sdk-bot.reset-journal-test=' + resetId, volume);
        volumeCreated = true;
        const id = await start(['node', fixture, 'seed', phase, resetId, crash ? 'crash' : 'exit']);
        const output = await expectExit(id, crash ? 137 : 0, crash ? new RegExp('J4 cut ' + phase) : undefined);
        return { id, snapshot: JSON.parse(output.split('\n')[0]) };
    }

    return {
        resetId, seed, expectExit, logs, docker,
        boot: (command = ['node', 'index.js'], extra) => start(command, extra),
        inspect: async id => JSON.parse(await docker('exec', id, 'node', fixture, 'dump')),
        probe: async (id, mode) => {
            const out = await docker('exec', id, 'node', fixture, 'probe', mode);
            if (mode === 'recovery') return JSON.parse(out);
        },
        stop: async id => {
            await docker('stop', '--time', '5', id);
            await expectExit(id, 0);
        }
    };
}

function expectedRecovery(resetId, phase, purged, code = 'RESET_RECOVERY_REQUIRED') {
    return { status: 'recovery', ready: false, code, phase, resetId, purged };
}

function assertCanary(snapshot, resetId) {
    assert.equal(snapshot.canary?.text, 'keep ' + resetId);
}

test('J4 crash and Docker recreation matrix', { timeout: 180_000 }, async t => {
    assert.ok(image, 'Set SDK_J4_TEST_IMAGE to a locally built Gateway image');
    await docker('image', 'inspect', '--format', '{{.Id}}', image);
    await docker('run', '--rm', '--network', 'none', image, 'node', '-e',
        "const fs=require('node:fs');const p='/usr/local/libexec/sdk-bot/reset-wipe-linux';const s=fs.statSync(p);if(!s.isFile()||s.uid!==0||(s.mode&0o777)!==0o555)process.exit(1)");

    for (const [phase, purged] of phases) {
        await t.test('SIGKILL after ' + phase, async t => {
            const f = sandbox(t);
            const writer = await f.seed(phase);
            let previous = writer.id;
            for (let cycle = 0; cycle < 2; cycle++) {
                const id = await f.boot();
                assert.notEqual(id, previous);
                previous = id;
                const finished = phase === 'restart_pending';
                const status = await f.probe(id, finished ? 'normal' : 'recovery');
                const snapshot = await f.inspect(id);
                assertCanary(snapshot, f.resetId);
                assert.deepEqual(snapshot.canary, writer.snapshot.canary);
                assert.equal(snapshot.marker, null);
                if (finished) {
                    assert.equal(snapshot.journal, null);
                    assert.ok(snapshot.files.includes('archive.db'));
                } else {
                    assert.deepEqual(status, expectedRecovery(f.resetId, phase, purged));
                    assert.deepEqual(snapshot.files, ['.reset-journal.json', 'protected-canary']);
                    assert.equal(JSON.parse(snapshot.journal.text).resetId, f.resetId);
                    assert.deepEqual(snapshot, writer.snapshot);
                }
                await f.stop(id);
            }
        });
    }

    await t.test('ordinary directory at the Docker state path is not a mount', async t => {
        const f = sandbox(t, 'none');
        const id = await f.boot(['sh', '-c', 'mkdir -p /var/lib/sdk-bot && exec node index.js']);
        assert.deepEqual(await f.probe(id, 'recovery'),
            expectedRecovery(null, null, null, 'RESET_JOURNAL_STORE_UNAVAILABLE'));
        assert.deepEqual(await f.inspect(id), { canary: null, journal: null, marker: null, files: [] });
        await f.stop(id);
    });

    await t.test('tmpfs at the exact Docker state path still requires recovery', async t => {
        const f = sandbox(t, 'tmpfs');
        const id = await f.boot();
        assert.deepEqual(await f.probe(id, 'recovery'),
            expectedRecovery(null, null, null, 'RESET_JOURNAL_STORE_UNAVAILABLE'));
        assert.deepEqual(await f.inspect(id), { canary: null, journal: null, marker: null, files: [] });
        await f.stop(id);
    });

    for (const [point, signal, code] of [
        ['before-unlink', 'SIGTERM', 143], ['after-unlink', 'SIGKILL', 137], ['after-commit', 'SIGKILL', 137]
    ]) {
        await t.test(signal + ' ' + point + ' in finalization', async t => {
            const f = sandbox(t);
            const writer = await f.seed('restart_pending', false);
            const victim = await f.boot(['node', '--require', fixture, 'index.js'], {
                J4_FINALIZE_CUT: point, J4_FINALIZE_SIGNAL: signal
            });
            await f.expectExit(victim, code, new RegExp('J4 cut ' + point));
            const passedCommit = point === 'after-commit';
            let previous;
            for (let cycle = 0; cycle < 2; cycle++) {
                const id = await f.boot();
                const diagnostic = await f.probe(id, passedCommit ? 'normal' : 'recovery');
                const snapshot = await f.inspect(id);
                assertCanary(snapshot, f.resetId);
                assert.deepEqual(snapshot.canary, writer.snapshot.canary);
                if (passedCommit) {
                    assert.equal(snapshot.journal, null);
                    assert.equal(snapshot.marker, null);
                } else {
                    assert.deepEqual(diagnostic, expectedRecovery(f.resetId, 'restart_pending', true));
                    assert.equal(snapshot.marker.text, writer.snapshot.journal.text);
                    assert.deepEqual(snapshot.journal, point === 'before-unlink' ? writer.snapshot.journal : null);
                    assert.deepEqual(snapshot.files, [
                        ...(point === 'before-unlink' ? ['.reset-journal.json'] : []),
                        '.reset-journal.lock', 'protected-canary'
                    ]);
                    if (previous) assert.deepEqual(snapshot, previous);
                    previous = snapshot;
                }
                await f.stop(id);
            }
        });
    }

    await t.test('shared volume excludes a second bootstrap while finalization is in flight', async t => {
        const f = sandbox(t);
        await f.seed('restart_pending', false);
        const owner = await f.boot(['node', '--require', fixture, 'index.js'], {
            J4_FINALIZE_CUT: 'before-unlink', J4_FINALIZE_SIGNAL: 'SIGSTOP'
        });
        const deadline = Date.now() + 5000;
        while (!(await f.logs(owner)).includes('J4 cut before-unlink')) {
            assert.ok(Date.now() < deadline, 'Owner never reached finalization');
            await sleep(100);
        }
        const contender = await f.boot();
        await f.expectExit(contender, 1, /GATEWAY_ALREADY_RUNNING/);
        await f.docker('kill', owner);
        await f.expectExit(owner, 137);
        const successor = await f.boot();
        assert.deepEqual(await f.probe(successor, 'recovery'), expectedRecovery(f.resetId, 'restart_pending', true));
        const snapshot = await f.inspect(successor);
        assert.deepEqual(snapshot.files, ['.reset-journal.json', '.reset-journal.lock', 'protected-canary']);
        assertCanary(snapshot, f.resetId);
        await f.stop(successor);
    });
});
