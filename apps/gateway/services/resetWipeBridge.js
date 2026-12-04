const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { requireGatewayInstanceGuard } = require('../lib/gatewayInstance');
const { planGatewayResetInventory } = require('./resetInventory');
const { openDirectory, sameDirectory, withJournalDirectory } = require('./resetJournalDirectory');
const { isPersistentMount } = require('./resetJournalPaths');
const { verifyGatewayLogWriter } = require('./resetLogWriter');
const { getResolvedResetJournalStore } = require('./resolvedResetJournal');

const READ = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const STAGE = '.reset-wipe';

function reject(code = 'RESET_WIPE_REJECTED') {
    throw Object.assign(new Error(code), { code });
}

function identity(fd) {
    return fs.fstatSync(fd, { bigint: true });
}

function sameFile(a, b) {
    return a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs;
}

function openEntry(parentFd, name) {
    const filename = `/proc/self/fd/${parentFd}/${name}`;
    let before;
    try { before = fs.lstatSync(filename, { bigint: true }); }
    catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    if (!before.isFile() && !before.isDirectory()) reject();
    const fd = fs.openSync(filename, READ);
    try {
        if (!sameFile(before, identity(fd))) reject();
        return fd;
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
}

// Resolve the parent one component at a time, then pin the leaf. The native
// helper independently resolves the approved relative name beneath rootFd.
function pin(filename) {
    let parent;
    try { parent = openDirectory(path.dirname(filename)); }
    catch (error) {
        // openDirectory wraps the real cause; a missing parent directory is a
        // legitimately absent candidate, not an unavailable store.
        if (error.code === 'ENOENT' || (error.cause && error.cause.code === 'ENOENT')) return;
        throw error;
    }
    try { return openEntry(parent, path.basename(filename)); }
    finally { fs.closeSync(parent); }
}

function trusted(stat) {
    return stat.uid === BigInt(process.geteuid()) && (stat.mode & 0o022n) === 0n;
}

// Internal coordinator pair for an explicitly trusted layout and helper.
// Callers must have exclusive writers and close all writers before wipe().
function createResetWipeBridge({ journal, instance, inventory, helperPath, logWriter, timeoutMs = 15000 }) {
    const store = getResolvedResetJournalStore(journal);
    const config = { ...inventory, env: { ...inventory.env } };
    let approved;

    function validateLayout() {
        if (!store || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000
            || !path.isAbsolute(helperPath) || path.resolve(helperPath) !== helperPath
            || config.stateRoot !== path.dirname(store.filename)) reject();
        config.resetJournalPath = store.filename;
    }

    function withRoots(run, approval) {
        return withJournalDirectory(config.stateRoot, fs, root => {
            if (!sameDirectory(root.identity, store.identity)
                || !trusted(identity(root.fd))) reject();
            if (!config.gatewayLogsRoot) {
                assertRoots(root);
                return run(root);
            }
            return withJournalDirectory(config.gatewayLogsRoot, fs, logs => {
                if (!trusted(identity(logs.fd)) || logs.identity.mountId === root.identity.mountId
                    || (logs.identity.dev === root.identity.dev && logs.identity.ino === root.identity.ino)
                    || !verifyGatewayLogWriter(logWriter, config.gatewayLogsRoot, logs.identity, Boolean(approval))
                    || (approval && !sameDirectory(approval.logs, logs.identity))) reject();
                assertRoots(root, logs);
                return run(root, logs);
            });
        });
    }

    function assertRoots(root, logs) {
        root.assertCurrent();
        store.validateMount(root);
        if (logs) {
            logs.assertCurrent();
            if (!isPersistentMount(config.gatewayLogsRoot, logs.identity.mountId)) reject();
        }
    }

    function withPins(run) {
        const descriptors = [];
        try {
            return run((filename, root) => {
                const fd = root ? openEntry(root.fd, filename) : pin(filename);
                if (fd !== undefined) descriptors.push(fd);
                return fd;
            });
        } finally {
            for (const fd of descriptors.reverse()) fs.closeSync(fd);
        }
    }

    function noStage(root) {
        try { fs.lstatSync(root.entry(STAGE)); }
        catch (error) {
            if (error.code === 'ENOENT') return;
            throw error;
        }
        reject('RESET_WIPE_RECOVERY_REQUIRED');
    }

    function helperIdentity(fd) {
        if (fd === undefined) reject();
        const stat = identity(fd);
        const executable = stat.uid === BigInt(process.geteuid()) ? 0o100n : 0o001n;
        if (!stat.isFile() || (stat.uid !== 0n && !trusted(stat))
            || (stat.mode & 0o022n) !== 0n || (stat.mode & executable) === 0n) reject();
        return stat;
    }

    function checkJournal(resetId) {
        const { locked, record } = journal.inspect();
        if (locked || record?.phase !== 'wiping' || record.resetId !== resetId || record.purged !== true
            || record.memory.checkpoint.busy !== false) {
            reject('RESET_WIPE_RECOVERY_REQUIRED');
        }
    }

    function preflight(resetId) {
        approved = undefined;
        try {
            validateLayout();
            requireGatewayInstanceGuard(instance, config.gatewayLock);
            if (journal.needsRecovery()) return false;
            approved = withRoots((root, logs) => withPins(keep => {
                noStage(root);
                if (logs) noStage(logs);
                planGatewayResetInventory(config);
                const helper = helperIdentity(keep(helperPath));
                assertRoots(root, logs);
                return { resetId, helper, logs: logs?.identity };
            }));
            return true;
        } catch {
            return false;
        }
    }

    function wipe(resetId) {
        const report = { deleted: [], missing: [], errors: [] };
        const approval = approved;
        approved = undefined;
        try {
            if (!approval || approval.resetId !== resetId) reject();
            checkJournal(resetId);
            withRoots((root, logs) => withPins(keep => {
                noStage(root);
                if (logs) noStage(logs);
                const helper = keep(helperPath);
                if (!sameFile(helperIdentity(helper), approval.helper)) reject();
                const { entries, protectedPaths } = planGatewayResetInventory(config);
                const protectedFds = [...new Set([...protectedPaths, helperPath])]
                    .map(keep).filter(fd => fd !== undefined);
                const pinCandidate = entry => entry.root === config.stateRoot
                    ? { root, fd: keep(entry.path) }
                    : { root: logs, fd: keep(entry.relative, logs) };
                const candidates = entries.map(entry => ({ ...entry, ...pinCandidate(entry) }));
                const deadline = performance.now() + timeoutMs;
                for (const { relative, kind, fd, root: targetRoot } of candidates) {
                    checkJournal(resetId);
                    assertRoots(root, logs);
                    const guard = requireGatewayInstanceGuard(instance, config.gatewayLock);
                    if (fd === undefined) {
                        if (targetRoot === logs) reject('RESET_WIPE_RECOVERY_REQUIRED');
                        report.missing.push(relative);
                        continue;
                    }
                    const remaining = Math.ceil(deadline - performance.now());
                    if (remaining <= 0) reject('RESET_WIPE_RECOVERY_REQUIRED');
                    // Child FD 5 pins the executable and FD 6 retains the
                    // instance flock even if the parent exits mid-wipe.
                    const inherited = [helper, guard, ...protectedFds];
                    const protectedArgs = inherited.map((_, index) => String(index + 5));
                    const child = spawnSync('/proc/self/fd/5', [relative, kind, ...protectedArgs], {
                        stdio: ['ignore', 'ignore', 'ignore', targetRoot.fd, fd, ...inherited],
                        env: {}, timeout: remaining, killSignal: 'SIGKILL'
                    });
                    if (child.error || child.signal || child.status !== 0) {
                        reject(child.status === 2 ? 'RESET_WIPE_REJECTED' : 'RESET_WIPE_RECOVERY_REQUIRED');
                    }
                    report.deleted.push(relative);
                }
                noStage(root);
                if (logs) noStage(logs);
                assertRoots(root, logs);
                requireGatewayInstanceGuard(instance, config.gatewayLock);
                checkJournal(resetId);
                // Confirm that the closed writers left no new candidate (for
                // example a renamed queue archive or a replacement file).
                if (planGatewayResetInventory(config).entries.some(entry => pinCandidate(entry).fd !== undefined)) {
                    reject('RESET_WIPE_RECOVERY_REQUIRED');
                }
                assertRoots(root, logs);
            }), approval);
        } catch (error) {
            report.errors.push(error.code === 'RESET_WIPE_REJECTED' ? error.code : 'RESET_WIPE_RECOVERY_REQUIRED');
        }
        return report;
    }

    return { preflight, wipe };
}

module.exports = { createResetWipeBridge };
