const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { requireGatewayInstanceGuard } = require('../lib/gatewayInstance');
const { planGatewayResetInventory } = require('./resetInventory');
const { openDirectory, sameDirectory, withJournalDirectory } = require('./resetJournalDirectory');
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
        if (error.code === 'ENOENT') return;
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
function createResetWipeBridge({ journal, instance, inventory, helperPath, timeoutMs = 15000 }) {
    const store = getResolvedResetJournalStore(journal);
    const config = { ...inventory, env: { ...inventory.env } };
    let approved;

    function validateLayout() {
        if (!store || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000
            || !path.isAbsolute(helperPath) || path.resolve(helperPath) !== helperPath
            || config.stateRoot !== path.dirname(store.filename)) reject();
        config.resetJournalPath = store.filename;
    }

    function withRoot(run) {
        return withJournalDirectory(config.stateRoot, fs, root => {
            if (!sameDirectory(root.identity, store.identity)
                || !trusted(identity(root.fd))) reject();
            assertRoot(root);
            return run(root);
        });
    }

    function assertRoot(root) {
        root.assertCurrent();
        store.validateMount(root);
    }

    function withPins(run) {
        const descriptors = [];
        try {
            return run(filename => {
                const fd = pin(filename);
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

    function plan() {
        const result = planGatewayResetInventory(config);
        // A separately mounted logs root requires its own approved targets and
        // writer shutdown. Treat it as unsupported before any Brain purge.
        if (result.entries.some(entry => entry.root !== config.stateRoot || entry.relative === '.')) reject();
        return result;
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
        if (locked || record?.phase !== 'wiping' || record.resetId !== resetId || record.purged !== true) {
            reject('RESET_WIPE_RECOVERY_REQUIRED');
        }
    }

    function preflight(resetId) {
        approved = undefined;
        try {
            validateLayout();
            requireGatewayInstanceGuard(instance, config.gatewayLock);
            if (journal.needsRecovery()) return false;
            const helper = withRoot(root => withPins(keep => {
                noStage(root);
                plan();
                return helperIdentity(keep(helperPath));
            }));
            approved = { resetId, helper };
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
            withRoot(root => withPins(keep => {
                noStage(root);
                const helper = keep(helperPath);
                if (!sameFile(helperIdentity(helper), approval.helper)) reject();
                const { entries, protectedPaths } = plan();
                const protectedFds = [...new Set([...protectedPaths, helperPath])]
                    .map(keep).filter(fd => fd !== undefined);
                const candidates = entries.map(entry => ({ ...entry, fd: keep(entry.path) }));
                const deadline = performance.now() + timeoutMs;
                for (const { relative, kind, fd } of candidates) {
                    checkJournal(resetId);
                    assertRoot(root);
                    const guard = requireGatewayInstanceGuard(instance, config.gatewayLock);
                    if (fd === undefined) {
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
                        stdio: ['ignore', 'ignore', 'ignore', root.fd, fd, ...inherited],
                        env: {}, timeout: remaining, killSignal: 'SIGKILL'
                    });
                    if (child.error || child.signal || child.status !== 0) {
                        reject(child.status === 2 ? 'RESET_WIPE_REJECTED' : 'RESET_WIPE_RECOVERY_REQUIRED');
                    }
                    report.deleted.push(relative);
                }
                noStage(root);
                assertRoot(root);
                requireGatewayInstanceGuard(instance, config.gatewayLock);
                checkJournal(resetId);
                // Confirm that the closed writers left no new candidate (for
                // example a renamed queue archive or a replacement file).
                if (plan().entries.some(entry => keep(entry.path) !== undefined)) reject('RESET_WIPE_RECOVERY_REQUIRED');
            }));
        } catch (error) {
            report.errors.push(error.code === 'RESET_WIPE_REJECTED' ? error.code : 'RESET_WIPE_RECOVERY_REQUIRED');
        }
        return report;
    }

    return { preflight, wipe };
}

module.exports = { createResetWipeBridge };
