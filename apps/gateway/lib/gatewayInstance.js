const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { inspectProcess } = require('../services/resetProcessGuard');

const instances = new WeakMap();

function failure(code, cause) {
    return Object.assign(new Error(code, { cause }), { code });
}

const { O_RDONLY, O_RDWR, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;

function readOwner(filename) {
    let fd;
    try {
        fd = fs.openSync(filename, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > 32) throw failure('GATEWAY_LOCK_INVALID');
        const value = fs.readFileSync(fd, 'utf8').trim();
        const pid = Number(value);
        if (!/^[1-9]\d*$/.test(value) || pid > 0x7fffffff) throw failure('GATEWAY_LOCK_INVALID');
        return { pid, stat };
    } catch (error) {
        if (fd === undefined && error.code === 'ENOENT') return null;
        throw error;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function sameFile(a, b) {
    return a?.dev === b.dev && a.ino === b.ino;
}

function liveOwner(owner) {
    if (!owner || owner.pid === process.pid) return false;
    try { process.kill(owner.pid, 0); return true; }
    catch (error) {
        if (error.code === 'ESRCH') return false;
        if (error.code === 'EPERM') return true;
        throw error;
    }
}

function tryGuard(fd) {
    // flock operates on the inherited open description. The parent retains
    // the lock after the utility exits and the kernel releases it on exit.
    const result = spawnSync('flock', ['-xn', '-E', '75', '3'], {
        stdio: ['ignore', 'ignore', 'ignore', fd], timeout: 2000
    });
    if (result.status === 0) return true;
    if (result.status === 75) return false;
    throw failure('GATEWAY_LOCK_UNAVAILABLE');
}

async function restartOwner(filename, owner, entryFile) {
    if (!owner || owner.pid === process.pid || owner.pid === 1) throw failure('GATEWAY_ALREADY_RUNNING');
    const original = inspectProcess(owner.pid, entryFile);
    if (!original) return;
    const current = readOwner(filename);
    if (current?.pid !== owner.pid || !sameFile(current.stat, owner.stat)
        || inspectProcess(owner.pid, entryFile)?.startTime !== original.startTime) {
        throw failure('GATEWAY_ALREADY_RUNNING');
    }
    try { process.kill(owner.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }

    const deadline = Date.now() + 8000;
    while (inspectProcess(owner.pid, entryFile)?.startTime === original.startTime) {
        if (Date.now() >= deadline) throw failure('GATEWAY_ALREADY_RUNNING');
        await sleep(100);
    }
}

function publishOwner(filename) {
    const tmp = `${filename}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, String(process.pid), { flag: 'wx', mode: 0o600 });
    try {
        const stat = fs.lstatSync(tmp);
        fs.renameSync(tmp, filename);
        return stat;
    } catch (error) {
        try { fs.unlinkSync(tmp); } catch { /* preserve original error */ }
        throw error;
    }
}

async function acquireGatewayInstance(filename, { allowRestart, createParent, entryFile }) {
    if (path.basename(filename).startsWith('.reset-journal')) throw failure('GATEWAY_LOCK_INVALID');
    if (createParent) fs.mkdirSync(path.dirname(filename), { recursive: true });
    // The guard inode must stay in place even after a normal exit. The PID
    // file can still be removed on exit and has the same format for operators.
    const fd = fs.openSync(`${filename}.guard`, O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
    try {
        const guard = fs.fstatSync(fd);
        if (!guard.isFile() || guard.nlink !== 1) throw failure('GATEWAY_LOCK_INVALID');
        const acquired = tryGuard(fd);
        if (!acquired && !allowRestart) throw failure('GATEWAY_ALREADY_RUNNING');
        const owner = readOwner(filename);
        if (!acquired || liveOwner(owner)) {
            if (!allowRestart) throw failure('GATEWAY_ALREADY_RUNNING');
            try { await restartOwner(filename, owner, entryFile); }
            catch (error) { throw failure('GATEWAY_ALREADY_RUNNING', error); }
            if (!tryGuard(fd) || liveOwner(readOwner(filename))) throw failure('GATEWAY_ALREADY_RUNNING');
        }
        if (!sameFile(fs.lstatSync(`${filename}.guard`), guard)) throw failure('GATEWAY_LOCK_INVALID');
        const stat = publishOwner(filename);
        process.once('exit', () => {
            try {
                if (sameFile(fs.lstatSync(filename), stat)) fs.unlinkSync(filename);
            } catch { /* leave the file if the owner cannot be verified */ }
            try { fs.closeSync(fd); } catch { /* the kernel closes descriptors on exit */ }
        });
        const instance = Object.freeze({});
        instances.set(instance, { filename, fd, guard, stat });
        return instance;
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
}

function requireGatewayInstanceGuard(instance, filename) {
    const held = instances.get(instance);
    if (!held || held.filename !== filename) throw failure('GATEWAY_LOCK_INVALID');
    const owner = readOwner(filename);
    const guard = fs.lstatSync(`${filename}.guard`);
    if (owner?.pid !== process.pid || owner.stat.nlink !== 1 || !sameFile(owner.stat, held.stat)
        || guard.nlink !== 1 || !sameFile(guard, held.guard) || !sameFile(fs.fstatSync(held.fd), held.guard)) {
        throw failure('GATEWAY_LOCK_INVALID');
    }
    return held.fd;
}

module.exports = { acquireGatewayInstance, requireGatewayInstanceGuard };
