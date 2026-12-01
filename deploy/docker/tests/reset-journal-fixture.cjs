const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const state = '/var/lib/sdk-bot';
const gateway = '/app/apps/gateway';
const journalPath = process.env.SDK_RESET_JOURNAL_PATH;
const markerPath = path.join(state, '.reset-journal.lock');
const canary = path.join(state, 'protected-canary');

function interrupt(point, signal) {
    fs.writeSync(1, 'J4 cut ' + point + '\n');
    process.kill(process.pid, signal);
    // A failure to deliver the signal must never allow the transaction to proceed.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}

function seed(phase, resetId, crash) {
    const { createResolvedResetJournal } = require(gateway + '/services/resolvedResetJournal');
    const journal = createResolvedResetJournal();
    const memory = { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
        checkpoint: { busy: false }, providers: { policy: 'preserve', reset: false } };
    fs.writeFileSync(canary, 'keep ' + resetId, { flag: 'wx' });
    for (const [step, write] of [
        ['quiescing', () => journal.begin(resetId)],
        ['purging', () => journal.mark(resetId, 'purging')],
        ['closing', () => journal.mark(resetId, 'closing', { memory })],
        ['wiping', () => journal.mark(resetId, 'wiping')],
        ['restart_pending', () => journal.mark(resetId, 'restart_pending', {
            report: { deleted: [], missing: [], errors: [] }
        })]
    ]) {
        write();
        if (step === phase) {
            fs.writeSync(1, JSON.stringify(snapshot()) + '\n');
            if (crash) interrupt(step, 'SIGKILL');
            return;
        }
    }
    throw Error('Unknown fixture phase ' + phase);
}

function fileEvidence(file) {
    if (!fs.existsSync(file)) return null;
    return { text: fs.readFileSync(file, 'utf8'), mtimeNs: String(fs.statSync(file, { bigint: true }).mtimeNs) };
}

function snapshot() {
    return {
        canary: fileEvidence(canary),
        journal: fileEvidence(journalPath),
        marker: fileEvidence(markerPath),
        files: fs.readdirSync(state).filter(name => !name.startsWith('.gateway.lock')).sort()
    };
}

async function probe(mode) {
    const get = (port, route, headers) => fetch('http://127.0.0.1:' + port + route, {
        signal: AbortSignal.timeout(1500), headers
    });
    const statusPort = process.env.STATUS_PORT;
    let health;
    let ready;
    for (let attempt = 0; attempt < 50; attempt++) {
        if (!health) health = await get(statusPort, '/health').catch(() => null);
        ready = await get(statusPort, '/ready').catch(() => null);
        if (health && ready && (mode === 'recovery' || ready.status === 200)) break;
        await ready?.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(health?.status, 200);
    if (mode === 'normal') {
        assert.equal(ready?.status, 200);
        assert.equal(fs.existsSync(process.env.SDK_CONVERSATIONS_DB_PATH), true);
        assert.equal(fs.existsSync(journalPath), false);
        assert.equal(fs.existsSync(markerPath), false);
        assert.notEqual((await health.json()).status, 'recovery');
        return;
    }

    const healthBody = await health.json();
    assert.equal(ready?.status, 503);
    assert.equal(healthBody.status, 'recovery');
    assert.equal(healthBody.ready, false);
    assert.deepEqual(await ready.json(), healthBody);
    const { signContext } = require(gateway + '/lib/panelContext');
    const target = '/status';
    const headers = signContext({ secret: process.env.SDK_PANEL_GATEWAY_SECRET, method: 'GET', target,
        body: Buffer.alloc(0), requestId: randomUUID(), actor: { id: randomUUID(), displayName: 'J4',
            capabilities: ['admin:write'] } });
    const response = await get(process.env.INTERNAL_BUS_PORT, target, headers);
    assert.equal(response.status, 200);
    console.log(JSON.stringify(await response.json()));
}

function installCut() {
    const point = process.env.J4_FINALIZE_CUT;
    const signal = process.env.J4_FINALIZE_SIGNAL;
    const unlink = fs.unlinkSync;
    fs.unlinkSync = (name, ...args) => {
        const leaf = path.basename(name);
        if (point === 'before-unlink' && leaf === path.basename(journalPath)) interrupt(point, signal);
        const result = unlink(name, ...args);
        if ((point === 'after-unlink' && leaf === path.basename(journalPath))
            || (point === 'after-commit' && leaf === path.basename(markerPath))) interrupt(point, signal);
        return result;
    };
}

if (require.main !== module) {
    if (process.env.J4_FINALIZE_CUT) installCut();
} else {
    const [mode, ...args] = process.argv.slice(2);
    if (mode === 'seed') seed(args[0], args[1], args[2] === 'crash');
    else if (mode === 'dump') console.log(JSON.stringify(snapshot()));
    else if (mode === 'probe') probe(args[0]).catch(error => { console.error(error); process.exitCode = 1; });
    else throw Error('Unknown fixture command ' + mode);
}
