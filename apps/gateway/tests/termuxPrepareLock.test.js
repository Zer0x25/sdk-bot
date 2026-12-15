'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test } = require('node:test');
const { prepare } = require('../../../deploy/termux/prepare-lock');

const BOOT_ID = '11111111-1111-1111-1111-111111111111';
const OTHER_BOOT_ID = '22222222-2222-2222-2222-222222222222';

function makeFixture(t, { bootId, markerPid, lockPid = markerPid }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-bot-termux-lock-test-'));
    const lock = path.join(dir, '.component.lock');
    const marker = path.join(dir, '.component.lock.termux-owner');
    fs.writeFileSync(lock, String(lockPid));
    fs.writeFileSync(marker, JSON.stringify({ bootId, pid: markerPid }));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    return { lock, marker };
}

async function getDeadPid() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const child = spawn(process.execPath, ['-e', '']);
        const pid = child.pid;
        await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', resolve);
        });
        assert.ok(pid > 1);
        try {
            process.kill(pid, 0);
        } catch (error) {
            if (error.code === 'ESRCH') return pid;
            throw error;
        }
    }
    throw new Error('No se pudo obtener un PID terminado para el fixture');
}

async function withOccupiedPort(fn) {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    try {
        return await fn(server.address().port);
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
}

test('same boot: keeps a lock while its recorded owner is alive', async t => {
    const { lock, marker } = makeFixture(t, { bootId: BOOT_ID, markerPid: process.pid });
    const previousMarker = fs.readFileSync(marker, 'utf8');

    await prepare({ lock, marker, bootId: BOOT_ID, ownerPid: process.pid, ports: [] });

    assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid));
    assert.equal(fs.readFileSync(marker, 'utf8'), previousMarker);
});

test('same boot: clears a dead owner and records the new process PID', async t => {
    const deadPid = await getDeadPid();
    const { lock, marker } = makeFixture(t, { bootId: BOOT_ID, markerPid: deadPid });

    await prepare({ lock, marker, bootId: BOOT_ID, ownerPid: process.pid, ports: [] });

    assert.equal(fs.existsSync(lock), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(marker, 'utf8')), { bootId: BOOT_ID, pid: process.pid });
});

test('same boot: keeps a dead-owner lock and marker when a component port is occupied', async t => {
    const deadPid = await getDeadPid();
    const { lock, marker } = makeFixture(t, { bootId: BOOT_ID, markerPid: deadPid });
    const previousMarker = fs.readFileSync(marker, 'utf8');

    await withOccupiedPort(async port => {
        await assert.rejects(
            prepare({ lock, marker, bootId: BOOT_ID, ownerPid: process.pid, ports: [port] }),
            /Puerto .* ocupado/
        );
    });

    assert.equal(fs.readFileSync(lock, 'utf8'), String(deadPid));
    assert.equal(fs.readFileSync(marker, 'utf8'), previousMarker);
});

test('previous boot: frees a matching lock even if its PID is now alive', async t => {
    const { lock, marker } = makeFixture(t, { bootId: OTHER_BOOT_ID, markerPid: process.pid });

    await prepare({ lock, marker, bootId: BOOT_ID, ownerPid: process.pid, ports: [] });

    assert.equal(fs.existsSync(lock), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(marker, 'utf8')), { bootId: BOOT_ID, pid: process.pid });
});

test('keeps a lock whose marker does not identify the recorded PID', async t => {
    const { lock, marker } = makeFixture(t, {
        bootId: BOOT_ID,
        markerPid: process.pid,
        lockPid: process.pid + 1,
    });
    const previousMarker = fs.readFileSync(marker, 'utf8');

    await prepare({ lock, marker, bootId: BOOT_ID, ownerPid: process.pid, ports: [] });

    assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid + 1));
    assert.equal(fs.readFileSync(marker, 'utf8'), previousMarker);
});
