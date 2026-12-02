const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { assertValid } = require('@sdk-bot/contracts');
const { signContext } = require('../lib/panelContext');
const { createResetJournal } = require('../services/resetJournal');

const gateway = path.resolve(__dirname, '..');
const entry = path.join(gateway, 'index.js');
const secret = 'j3-synthetic-panel-boundary-secret';

const probe = `
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const root = process.env.FIXTURE_GATEWAY;
const state = process.env.FIXTURE_GATEWAY_STATE_DIR;
const loaded = () => Object.keys(require.cache)
    .filter(file => file.startsWith(root + '/'))
    .map(file => path.relative(root, file))
    .filter(file => !file.startsWith('node_modules/'))
    .sort();
const originalListen = http.Server.prototype.listen;
let listeners = 0;
const ports = [];
http.Server.prototype.listen = function (...args) {
    const listener = listeners++;
    this.once('listening', () => {
        ports[listener] = this.address().port;
        if (!ports[0] || !ports[1]) return;
        process.send({ outcome: 'recovery', port: ports[0], bus: ports[1],
            loaded: loaded(), sqlite: process.moduleLoadList.some(name => name.includes('sqlite')) });
    });
    return originalListen.apply(this, args);
};
const unlink = fs.unlinkSync;
fs.unlinkSync = file => {
    if (process.env.FIXTURE_FAIL_FINALIZE === '1' && path.basename(file) === '.reset-journal.json')
        throw Object.assign(new Error('internal fixture path must not leak'), { code: 'EIO' });
    if (process.env.FIXTURE_REPLACE_AFTER_FINALIZE === '1' && path.basename(file) === '.reset-journal.lock') {
        fs.renameSync(state, state + '.previous');
        fs.mkdirSync(state);
    }
    return unlink(file);
};
const open = fs.openSync;
fs.openSync = (file, ...args) => {
    if (process.env.FIXTURE_UNREADABLE === '1' && path.basename(file) === '.reset-journal.json')
        throw Object.assign(new Error('fixture unreadable'), { code: 'EACCES' });
    return open(file, ...args);
};
const load = Module._load;
Module._load = function (request, parent) {
    const value = load.apply(this, arguments);
    const filename = Module._resolveFilename(request, parent);
    if (filename === path.join(root, 'lib/repoPaths.js')) return { ...value, GATEWAY_STATE_DIR: state };
    if (filename === path.join(root, 'services/resolvedResetJournal.js') && process.env.NODE_ENV === 'production')
        return { ...value, createResolvedResetJournal: opts => value.createResolvedResetJournal({ ...opts, dockerStateDir: state }) };
    if (filename === path.join(root, 'runtime.js')) {
        return { ...value, start(_journal, instance) {
            const guardFd = require(path.join(root, 'lib/gatewayInstance'))
                .requireGatewayInstanceGuard(instance, process.env.SDK_GATEWAY_LOCK_PATH);
            process.on('message', message => {
                if (message?.type !== 'dispatch-reset') return process.exit(0);
                const { createResetRestartDispatcher } = require(path.join(root, 'services/resetRestartDispatcher'));
                const { restartGatewayProcess } = require(path.join(root, 'services/factoryReset'));
                const dispatch = createResetRestartDispatcher(() => restartGatewayProcess({
                    resolveAction: () => null,
                    exit: code => process.send({ outcome: 'restart-dispatched' }, () => process.exit(code))
                }));
                if (!dispatch({ success: true, code: 'RESET_RESTART_PENDING' })) {
                    process.send({ outcome: 'restart-not-dispatched' });
                }
            });
            process.on('SIGTERM', () => process.exit(0));
            process.send({ outcome: 'runtime', loaded: loaded(), pid: fs.readFileSync(process.env.SDK_GATEWAY_LOCK_PATH, 'utf8'),
                guardHeld: Number.isInteger(guardFd) });
        } };
    }
    return value;
};
`;

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-reset-bootstrap-'));
    const state = path.join(root, 'gateway');
    fs.mkdirSync(state);
    const preload = path.join(root, 'probe.cjs');
    fs.writeFileSync(preload, probe);
    const lock = path.join(root, 'gateway.lock');
    const journalPath = path.join(state, '.reset-journal.json');
    const canaries = {
        SDK_CONTACTS_DB_PATH: '{}',
        SDK_SETTINGS_DB_PATH: '{}',
        SDK_BROADCAST_DB_PATH: '{}',
        SDK_MESSAGE_QUEUE_PATH: ''
    };
    const env = { ...process.env, NODE_ENV: 'development', NODE_OPTIONS: '', SDK_BOT_TEST: '1', SDK_RESET_NO_EXIT: '0',
        FIXTURE_GATEWAY: gateway, FIXTURE_GATEWAY_STATE_DIR: state,
        SDK_GATEWAY_LOCK_PATH: lock, SDK_RESET_JOURNAL_PATH: journalPath,
        SDK_TEST_LOG_PATH: path.join(root, 'runtime.log'), SDK_AUTH_DIR: path.join(root, 'auth'),
        SDK_CONVERSATIONS_DB_PATH: path.join(root, 'archive.db'), SDK_ATTACHMENT_DIR: path.join(root, 'attachments'),
        STATUS_HOST: '127.0.0.1', STATUS_PORT: '0', INTERNAL_BUS_HOST: '127.0.0.1', INTERNAL_BUS_PORT: '0',
        SDK_PANEL_GATEWAY_SECRET: secret };
    const writes = {};
    for (const [name, body] of Object.entries(canaries)) {
        const file = env[name] = path.join(root, name);
        fs.writeFileSync(file, body);
        writes[file] = fs.statSync(file, { bigint: true }).mtimeNs;
    }
    const children = [];

    function boot(extra = {}, flags = []) {
        const child = spawn(process.execPath, ['--require', preload, entry, ...flags], {
            cwd: root, env: { ...env, ...extra }, stdio: ['ignore', 'ignore', 'pipe', 'ipc']
        });
        children.push(child);
        let stderr = '';
        child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
        const exited = once(child, 'exit');
        const result = () => Promise.race([
            once(child, 'message').then(([message]) => message),
            exited.then(([code]) => { throw Error(`Gateway fixture exited: ${code} ${stderr}`); })
        ]);
        async function stop(signal = 'SIGTERM') {
            child.kill(signal);
            assert.deepEqual(await exited, signal === 'SIGKILL' ? [null, signal] : [0, null]);
            if (signal !== 'SIGKILL') assert.equal(fs.existsSync(lock), false);
        }
        const diagnostics = () => stderr.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
        return { child, exited, result, stop, diagnostics, stderr: () => stderr };
    }

    function assertCanaries({ allowRuntimeLog = false } = {}) {
        for (const [name, body] of Object.entries(canaries)) {
            assert.equal(fs.readFileSync(env[name], 'utf8'), body, name);
            assert.equal(fs.statSync(env[name], { bigint: true }).mtimeNs, writes[env[name]], name);
        }
        const absent = [env.SDK_CONVERSATIONS_DB_PATH, env.SDK_CONVERSATIONS_DB_PATH + '-wal',
            env.SDK_CONVERSATIONS_DB_PATH + '-shm', env.SDK_AUTH_DIR, env.SDK_ATTACHMENT_DIR];
        if (!allowRuntimeLog) absent.push(env.SDK_TEST_LOG_PATH);
        for (const file of absent) {
            assert.equal(fs.existsSync(file), false, path.basename(file));
        }
    }

    t.after(async () => {
        for (const child of children) {
            if (child.exitCode !== null || child.signalCode !== null) continue;
            const exited = once(child, 'exit');
            child.kill('SIGKILL');
            await exited;
        }
        fs.rmSync(root, { recursive: true, force: true });
    });
    return { state, lock, journalPath, boot, assertCanaries };
}

function setPhase(state, phase) {
    const resetId = 'j2-fixture';
    const journal = createResetJournal(state);
    journal.begin(resetId);
    if (phase === 'quiescing') return;
    journal.mark(resetId, 'purging');
    if (phase === 'purging') return;
    journal.mark(resetId, 'closing', { memory: { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
        checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } } });
    if (phase === 'closing') return;
    journal.mark(resetId, 'wiping');
    if (phase === 'wiping') return;
    journal.mark(resetId, 'restart_pending', { report: { deleted: [], missing: [], errors: [] } });
}

function assertRecovery(result) {
    assert.equal(result.outcome, 'recovery');
    assert.equal(result.sqlite, false);
    assert.deepEqual(result.loaded, [
        'index.js', 'lib/gatewayInstance.js', 'lib/httpBoundary.js', 'lib/panelContext.js', 'lib/repoPaths.js', 'services/brainResetReceipt.js',
        'services/resetJournal.js', 'services/resetJournalDirectory.js', 'services/resetJournalPaths.js', 'services/resetLifecycle.js',
        'services/resetProcessGuard.js', 'services/resetRecoveryServer.js', 'services/resolvedResetJournal.js'
    ]);
}

test('an empty journal store loads the actual runtime after acquiring the PID lock', { timeout: 10000 }, async t => {
    const f = fixture(t);
    const run = f.boot();
    const result = await run.result();
    assert.equal(result.outcome, 'runtime');
    assert.equal(result.pid, String(run.child.pid));
    assert.equal(result.guardHeld, true);
    assert.ok(result.loaded.includes('runtime.js'));
    assert.ok(result.loaded.includes('services/contactsRepository.js'));
    await run.stop();
});

for (const phase of ['quiescing', 'purging', 'closing', 'wiping', 'corrupt', 'legacy', 'incomplete', 'unsupported', 'orphan-lock', 'busy-checkpoint']) {
    test(`bootstrap isolates ${phase} and leaves state untouched across process recreation`, { timeout: 12000 }, async t => {
        const f = fixture(t);
        const publishedPhase = phase === 'incomplete' ? 'corrupt' : phase === 'orphan-lock' ? null
            : phase === 'busy-checkpoint' ? 'restart_pending' : phase;
        if (phase === 'corrupt') fs.writeFileSync(f.journalPath, '{');
        else if (phase === 'legacy') fs.writeFileSync(f.journalPath, JSON.stringify({ resetId: 'old', phase: 'restart_pending' }));
        else if (phase === 'incomplete' || phase === 'unsupported') fs.writeFileSync(f.journalPath, JSON.stringify({
            schemaVersion: phase === 'incomplete' ? 1 : 999, resetId: 'incomplete', phase: 'restart_pending'
        }));
        else if (phase === 'orphan-lock') fs.writeFileSync(path.join(f.state, '.reset-journal.lock'), '');
        else {
            setPhase(f.state, publishedPhase);
            if (phase === 'busy-checkpoint') {
                const record = JSON.parse(fs.readFileSync(f.journalPath, 'utf8'));
                record.memory.checkpoint.busy = true;
                fs.writeFileSync(f.journalPath, JSON.stringify(record));
            }
        }
        const original = fs.existsSync(f.journalPath) ? fs.readFileSync(f.journalPath, 'utf8') : null;
        let previous;
        for (let cycle = 0; cycle < 2; cycle++) {
            const run = f.boot();
            assertRecovery(await run.result());
            await run.stop();
            const [diagnostic] = run.diagnostics();
            assert.equal(diagnostic.phase, publishedPhase);
            const active = ['quiescing', 'purging', 'closing', 'wiping', 'busy-checkpoint'].includes(phase);
            assert.equal(diagnostic.resetId, active ? 'j2-fixture' : null);
            assert.equal(diagnostic.purged, { quiescing: false, closing: true, wiping: true, 'busy-checkpoint': true }[phase] ?? null);
            if (previous) assert.deepEqual(diagnostic, previous);
            previous = diagnostic;
            f.assertCanaries();
            assert.equal(fs.existsSync(f.journalPath) ? fs.readFileSync(f.journalPath, 'utf8') : null, original);
        }
    });
}

test('a complete restart_pending finalizes once and the next process starts normally', { timeout: 12000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'restart_pending');
    for (let cycle = 0; cycle < 2; cycle++) {
        const run = f.boot();
        assert.equal((await run.result()).outcome, 'runtime');
        assert.equal(fs.existsSync(f.journalPath), false);
        assert.equal(fs.existsSync(path.join(f.state, '.reset-journal.lock')), false);
        await run.stop();
    }
});

test('RESET_RESTART_PENDING dispatch exits the old process and the replacement finalizes the durable journal', { timeout: 12000 }, async t => {
    const f = fixture(t);
    const previous = f.boot();
    const initial = await previous.result();
    assert.equal(initial.outcome, 'runtime');
    assert.equal(initial.pid, String(previous.child.pid));

    // Model the coordinator's durable result in the isolated state directory.
    setPhase(f.state, 'restart_pending');
    previous.child.send({ type: 'dispatch-reset' });
    assert.deepEqual(await previous.result(), { outcome: 'restart-dispatched' });
    assert.deepEqual(await previous.exited, [0, null]);
    assert.equal(fs.existsSync(f.lock), false);
    assert.equal(fs.existsSync(f.journalPath), true);

    const replacement = f.boot();
    const restarted = await replacement.result();
    assert.equal(restarted.outcome, 'runtime');
    assert.equal(restarted.pid, String(replacement.child.pid));
    assert.equal(fs.existsSync(f.journalPath), false);
    assert.equal(fs.existsSync(path.join(f.state, '.reset-journal.lock')), false);
    await replacement.stop();
    f.assertCanaries({ allowRuntimeLog: true });
});

test('failed finalization stays in recovery and exposes liveness separately from readiness', { timeout: 10000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'restart_pending');
    const journal = fs.readFileSync(f.journalPath, 'utf8');
    const run = f.boot({ FIXTURE_FAIL_FINALIZE: '1' });
    const result = await run.result();
    assertRecovery(result);
    const base = `http://127.0.0.1:${result.port}`;
    const expected = { status: 'recovery', ready: false, code: 'RESET_RECOVERY_REQUIRED' };
    for (const [route, status, method] of [['/health', 200], ['/ready', 503], ['/v1/session', 503], ['/reset', 503, 'POST']]) {
        const response = await fetch(base + route, { method, signal: AbortSignal.timeout(1500) });
        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), expected);
    }
    await run.stop();
    const [diagnostic] = run.diagnostics();
    assert.deepEqual(diagnostic, { ...expected, phase: 'restart_pending', resetId: 'j2-fixture', purged: true });
    assert.equal(run.stderr().includes('internal fixture path'), false);
    assert.equal(fs.readFileSync(f.journalPath, 'utf8'), journal);
    const restarted = f.boot();
    assertRecovery(await restarted.result());
    await restarted.stop();
    f.assertCanaries();
});

test('bootstrap checks the original store again after finalization', { timeout: 10000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'restart_pending');
    const run = f.boot({ FIXTURE_REPLACE_AFTER_FINALIZE: '1' });
    assertRecovery(await run.result());
    await run.stop();
    assert.equal(run.diagnostics()[0].code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.deepEqual(fs.readdirSync(f.state), []);
    f.assertCanaries();
});

test('journal configuration and storage errors produce recovery without repairing the store', { timeout: 12000 }, async t => {
    const f = fixture(t);
    const production = { NODE_ENV: 'production', SDK_RESET_JOURNAL_DOCKER: '1' };
    for (const [options, expected] of [
        [{ ...production, SDK_RESET_JOURNAL_PATH: '' }, 'RESET_JOURNAL_UNCONFIGURED'],
        [production, 'RESET_JOURNAL_STORE_UNAVAILABLE'],
        [{ SDK_RESET_JOURNAL_PATH: '.reset-journal.json' }, 'RESET_JOURNAL_STORE_UNAVAILABLE']
    ]) {
        const run = f.boot(options);
        assertRecovery(await run.result());
        await run.stop();
        assert.equal(run.diagnostics()[0].code, expected);
    }
    fs.writeFileSync(f.journalPath, '{}');
    const unreadable = f.boot({ FIXTURE_UNREADABLE: '1' });
    assertRecovery(await unreadable.result());
    await unreadable.stop();
    assert.equal(unreadable.diagnostics()[0].code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    fs.rmSync(f.state, { recursive: true });
    const missing = f.boot({ SDK_GATEWAY_LOCK_PATH: path.join(f.state, '.gateway.lock') });
    assertRecovery(await missing.result());
    await missing.stop();
    assert.equal(missing.diagnostics()[0].code, 'RESET_JOURNAL_STORE_UNAVAILABLE');
    assert.equal(fs.existsSync(f.state), false);
    f.assertCanaries();
});

test('the kernel guard excludes a second bootstrap and survives a stale PID file', { timeout: 12000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'purging');
    const contenders = [f.boot(), f.boot()];
    const [result, winner] = await Promise.any(contenders.map(run => run.result().then(value => [value, run])));
    const loser = contenders.find(run => run !== winner);
    assertRecovery(result);
    assert.deepEqual(await loser.exited, [1, null]);
    assert.match(loser.stderr(), /GATEWAY_ALREADY_RUNNING/);
    assert.equal(fs.readFileSync(f.lock, 'utf8'), String(winner.child.pid));
    await winner.stop('SIGKILL');
    assert.equal(fs.readFileSync(f.lock, 'utf8'), String(winner.child.pid));
    const next = f.boot();
    assertRecovery(await next.result());
    assert.equal(fs.readFileSync(f.lock, 'utf8'), String(next.child.pid));
    await next.stop();
    f.assertCanaries();
});

test('explicit restart hands the guard to a verified replacement bootstrap', { timeout: 12000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'purging');
    const first = f.boot();
    assertRecovery(await first.result());
    const next = f.boot({}, ['--restart']);
    assert.deepEqual(await first.exited, [0, null]);
    assertRecovery(await next.result());
    assert.equal(fs.readFileSync(f.lock, 'utf8'), String(next.child.pid));
    await next.stop();
    f.assertCanaries();
});


test('recovery bus verifies signatures and capabilities and admits only diagnostic reads', { timeout: 10000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'purging');
    const run = f.boot();
    const result = await run.result();
    assertRecovery(result);
    const base = 'http://127.0.0.1:' + result.bus;
    const reader = { id: randomUUID(), displayName: 'Operador de prueba', capabilities: ['conversations:read'] };
    const admin = { ...reader, capabilities: ['conversations:read', 'admin:write'] };
    const empty = { ...reader, capabilities: [] };
    const diagnostic = { status: 'recovery', ready: false, code: 'RESET_RECOVERY_REQUIRED',
        phase: 'purging', resetId: 'j2-fixture', purged: null };
    const headersFor = (target, actor, method = 'GET', body = '') =>
        signContext({ secret, actor, requestId: randomUUID(), target, method, body: Buffer.from(body) });
    const get = (target, headers) => fetch(base + target, { headers, signal: AbortSignal.timeout(1500) });

    for (const target of ['/status', '/v1/session']) {
        const denied = await get(target);
        assert.equal(denied.status, 401);
        assert.equal(assertValid('ErrorResponse', await denied.json()).error.code, 'UNAUTHENTICATED');
    }
    const mismatched = await get('/v1/session', headersFor('/status', admin));
    assert.equal(mismatched.status, 401);
    const badHeaders = headersFor('/v1/session', reader);
    badHeaders['x-sdkbot-signature'] = 'A'.repeat(43);
    assert.equal((await get('/v1/session', badHeaders)).status, 401);
    assert.equal((await get('/v1/session', headersFor('/v1/session', empty))).status, 403);
    assert.equal((await get('/status', headersFor('/status', reader))).status, 403);

    const status = await get('/status', headersFor('/status', admin));
    assert.equal(status.status, 200);
    assert.deepEqual(assertValid('ResetRecoveryStatus', await status.json()), diagnostic);
    const headers = headersFor('/v1/session', reader);
    const session = await get('/v1/session', headers);
    assert.equal(session.status, 200);
    const value = assertValid('SessionResponse', await session.json());
    assert.deepEqual(value.actor, reader);
    assert.deepEqual(value.policy, { globalMode: 'ignored_all', globalPaused: true, policyVersion: '1' });
    assert.equal(value.snapshot.seq, '0');
    assert.deepEqual(value.recovery, diagnostic);
    assert.equal((await get('/v1/session', headers)).status, 401);
    const refreshed = await get('/v1/session', headersFor('/v1/session', admin));
    assert.deepEqual((await refreshed.json()).snapshot, value.snapshot);

    for (const [method, target] of [
        ['GET', '/v1/events'], ['GET', '/logs'], ['GET', '/qr'], ['GET', '/contacts'],
        ['POST', '/command'], ['POST', '/pairing'], ['POST', '/reset'], ['POST', '/restart'],
        ['POST', '/brain/start'], ['DELETE', '/logs'], ['PATCH', '/v1/config'],
        ['POST', '/v1/conversations/test/messages'], ['POST', '/v1/session'],
        ['GET', '/v1/session?extra=1'], ['GET', '/health']
    ]) {
        const body = method === 'GET' ? undefined : '{}';
        const response = await fetch(base + target, { method, headers: headersFor(target, admin, method, body),
            body, signal: AbortSignal.timeout(1500) });
        assert.equal(response.status, 503, method + ' ' + target);
        assert.equal(assertValid('ErrorResponse', await response.json()).error.code, 'RESET_RECOVERY_REQUIRED');
    }
    f.assertCanaries();
    await run.stop();
});

test('recovery can report health while the signing secret is unavailable', { timeout: 10000 }, async t => {
    const f = fixture(t);
    setPhase(f.state, 'purging');
    const run = f.boot({ SDK_PANEL_GATEWAY_SECRET: '' });
    const result = await run.result();
    assertRecovery(result);
    assert.equal((await fetch('http://127.0.0.1:' + result.port + '/health', { signal: AbortSignal.timeout(1500) })).status, 200);
    const response = await fetch('http://127.0.0.1:' + result.bus + '/status', { signal: AbortSignal.timeout(1500) });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'SERVICE_UNAVAILABLE');
    await run.stop();
});
