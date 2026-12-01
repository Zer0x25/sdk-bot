// J1 is a durable, fail-closed record for the dormant factory-reset protocol.
// Callers must provide a dedicated trusted state directory on persistent storage.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSION = 1;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const PHASES = ['quiescing', 'purging', 'closing', 'wiping', 'restart_pending'];
const JOURNAL_NAME = '.reset-journal.json';
const LOCK_NAME = '.reset-journal.lock';

function invalid(code) { return Object.assign(new Error(code), { code }); }

function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value, expected) {
    return isPlainObject(value) && Object.keys(value).length === expected.length
        && expected.every(key => Object.hasOwn(value, key));
}

function validId(resetId) { return typeof resetId === 'string' && ID_PATTERN.test(resetId); }
function validCount(value) { return Number.isSafeInteger(value) && value >= 0; }

// Persist only the primitive receipt fields needed to prove the Brain purge.
// Provider names, paths, response text, checkpoint details and other payloads
// are deliberately excluded from the journal.
function sanitizeMemoryReceipt(value, resetId) {
    if (!isPlainObject(value) || value.resetId !== resetId || !validCount(value.epoch) || value.epoch < 1
        || !isPlainObject(value.cleared) || !validCount(value.cleared.messages) || !validCount(value.cleared.generations)
        || !isPlainObject(value.checkpoint) || typeof value.checkpoint.busy !== 'boolean'
        || !isPlainObject(value.providers) || value.providers.policy !== 'preserve' || value.providers.reset !== false) {
        throw invalid('RESET_BRAIN_RECEIPT_INVALID');
    }
    return {
        resetId,
        epoch: value.epoch,
        cleared: { messages: value.cleared.messages, generations: value.cleared.generations },
        checkpoint: { busy: value.checkpoint.busy },
        providers: { policy: 'preserve', reset: false }
    };
}

function validStoredMemoryReceipt(value, resetId) {
    return hasExactKeys(value, ['resetId', 'epoch', 'cleared', 'checkpoint', 'providers'])
        && value.resetId === resetId && validCount(value.epoch) && value.epoch >= 1
        && hasExactKeys(value.cleared, ['messages', 'generations'])
        && validCount(value.cleared.messages) && validCount(value.cleared.generations)
        && hasExactKeys(value.checkpoint, ['busy']) && typeof value.checkpoint.busy === 'boolean'
        && hasExactKeys(value.providers, ['policy', 'reset'])
        && value.providers.policy === 'preserve' && value.providers.reset === false;
}

function sanitizeReport(value) {
    // `errors` may contain absolute paths and exception messages. Only an empty
    // array proves a clean wipe; its contents are never stored.
    if (!isPlainObject(value) || !Array.isArray(value.errors) || value.errors.length !== 0) {
        throw invalid('RESET_WIPE_REPORT_INVALID');
    }
    const count = field => {
        if (!Object.hasOwn(value, field) || !Array.isArray(value[field]) || !value[field].every(item => typeof item === 'string')) {
            throw invalid('RESET_WIPE_REPORT_INVALID');
        }
        return value[field].length;
    };
    return { deletedCount: count('deleted'), missingCount: count('missing'), errors: [] };
}

function validStoredReport(value) {
    return hasExactKeys(value, ['deletedCount', 'missingCount', 'errors'])
        && validCount(value.deletedCount)
        && validCount(value.missingCount)
        && Array.isArray(value.errors) && value.errors.length === 0;
}

function validateJ1(value) {
    if (!isPlainObject(value) || value.schemaVersion !== VERSION || !validId(value.resetId)
        || !PHASES.includes(value.phase)) return false;
    const phase = value.phase;
    const timestamps = validCount(value.createdAt) && validCount(value.updatedAt) && value.updatedAt >= value.createdAt;
    if (!timestamps) return false;
    if (phase === 'quiescing') return hasExactKeys(value, ['schemaVersion', 'resetId', 'phase', 'purged', 'createdAt', 'updatedAt']) && value.purged === false;
    if (phase === 'purging') return hasExactKeys(value, ['schemaVersion', 'resetId', 'phase', 'purged', 'createdAt', 'updatedAt']) && value.purged === null;
    if (phase === 'closing' || phase === 'wiping') {
        return hasExactKeys(value, ['schemaVersion', 'resetId', 'phase', 'purged', 'createdAt', 'updatedAt', 'memory'])
            && value.purged === true && validStoredMemoryReceipt(value.memory, value.resetId);
    }
    return hasExactKeys(value, ['schemaVersion', 'resetId', 'phase', 'purged', 'createdAt', 'updatedAt', 'memory', 'report'])
        && value.purged === true && validStoredMemoryReceipt(value.memory, value.resetId)
        && validStoredReport(value.report);
}

function createResetJournal(dir) {
    const filename = path.join(dir, JOURNAL_NAME);
    const lockname = path.join(dir, LOCK_NAME);

    function directoryAvailable() {
        try {
            const stat = fs.lstatSync(dir);
            if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
            fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
            return true;
        } catch { return false; }
    }

    function syncDirectory() {
        if (!directoryAvailable()) throw invalid('RESET_JOURNAL_STORE_UNAVAILABLE');
        const fd = fs.openSync(dir, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }

    function acquire() {
        if (!directoryAvailable()) throw invalid('RESET_JOURNAL_STORE_UNAVAILABLE');
        let fd;
        try { fd = fs.openSync(lockname, 'wx', 0o600); }
        catch (cause) {
            if (cause.code === 'EEXIST') throw invalid('RESET_JOURNAL_LOCKED');
            throw cause;
        }
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        return () => {
            fs.unlinkSync(lockname);
            try { syncDirectory(); }
            catch (error) {
                // Keep a visible recovery marker if removing the exclusive lock
                // could not be made durable. A later process must not mistake
                // an uncertain unlock for a clean journal.
                try {
                    const marker = fs.openSync(lockname, 'wx', 0o600);
                    try { fs.fsyncSync(marker); } finally { fs.closeSync(marker); }
                    syncDirectory();
                } catch (restoreError) {
                    let markerExists = false;
                    try { fs.lstatSync(lockname); markerExists = true; } catch {}
                    if (!markerExists) {
                        throw Object.assign(new Error('RESET_JOURNAL_LOCK_RESTORE_FAILED', { cause: restoreError }),
                            { code: 'RESET_JOURNAL_LOCK_RESTORE_FAILED' });
                    }
                }
                throw error;
            }
        };
    }

    function withLock(action) {
        const release = acquire();
        try { return action(); } finally { release(); }
    }

    function atomicReplace(record) {
        const tmp = path.join(dir, `.reset-journal-${crypto.randomUUID()}.tmp`);
        const fd = fs.openSync(tmp, 'wx', 0o600);
        try {
            fs.writeFileSync(fd, JSON.stringify(record));
            fs.fsyncSync(fd);
        } catch (error) {
            try { fs.closeSync(fd); } catch {}
            try { fs.unlinkSync(tmp); } catch {}
            throw error;
        }
        fs.closeSync(fd);
        try {
            fs.renameSync(tmp, filename);
            syncDirectory();
        } catch (error) {
            try { fs.unlinkSync(tmp); } catch {}
            throw error;
        }
    }

    function atomicCreate(record) {
        const tmp = path.join(dir, `.reset-journal-${crypto.randomUUID()}.tmp`);
        const fd = fs.openSync(tmp, 'wx', 0o600);
        try {
            fs.writeFileSync(fd, JSON.stringify(record));
            fs.fsyncSync(fd);
        } catch (error) {
            try { fs.closeSync(fd); } catch {}
            try { fs.unlinkSync(tmp); } catch {}
            throw error;
        }
        fs.closeSync(fd);
        try {
            // link() gives create-if-absent semantics: a concurrent or hostile
            // target cannot be overwritten by a rename on the initial begin.
            fs.linkSync(tmp, filename);
            fs.unlinkSync(tmp);
            syncDirectory();
        } catch (error) {
            try { fs.unlinkSync(tmp); } catch {}
            throw error;
        }
    }

    function readRaw() {
        if (!directoryAvailable()) return { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' };
        let fd;
        try {
            const noFollow = fs.constants.O_NOFOLLOW || 0;
            fd = fs.openSync(filename, fs.constants.O_RDONLY | noFollow);
            if (!fs.fstatSync(fd).isFile()) return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
            const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
            if (!isPlainObject(parsed)) return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
            if (!Object.hasOwn(parsed, 'schemaVersion')) {
                // J0/legacy data is evidence for recovery, never a completion.
                return { phase: 'legacy', code: 'RESET_RECOVERY_REQUIRED' };
            }
            if (parsed.schemaVersion !== VERSION) return { phase: 'unsupported', code: 'RESET_JOURNAL_CORRUPT' };
            return validateJ1(parsed) ? parsed : { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
        } catch (error) {
            if (error.code === 'ENOENT') return directoryAvailable() ? null : { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' };
            if (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EROFS') {
                return { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' };
            }
            return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
        } finally {
            if (fd !== undefined) fs.closeSync(fd);
        }
    }

    function begin(resetId) {
        if (!validId(resetId)) throw invalid('RESET_ID_INVALID');
        return withLock(() => {
            const current = readRaw();
            const now = Date.now();
            const initial = { schemaVersion: VERSION, resetId, phase: 'quiescing', purged: false, createdAt: now, updatedAt: now };
            if (current === null) atomicCreate(initial);
            else if (current.phase === 'unavailable') throw invalid('RESET_JOURNAL_STORE_UNAVAILABLE');
            else throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
        });
    }

    function mark(resetId, phase, details = {}) {
        if (!PHASES.includes(phase) || phase === 'quiescing' || phase === 'complete') throw invalid('RESET_PHASE_INVALID');
        return withLock(() => {
            const current = readRaw();
            if (!validateJ1(current) || current.resetId !== resetId) throw invalid('RESET_JOURNAL_MISMATCH');
            const expected = {
                quiescing: 'purging',
                purging: 'closing',
                closing: 'wiping',
                wiping: 'restart_pending'
            }[current.phase];
            if (phase !== expected) throw invalid('RESET_PHASE_TRANSITION_INVALID');

            let next;
            const stamp = Math.max(Date.now(), current.updatedAt);
            const common = { schemaVersion: VERSION, resetId, phase, purged: phase === 'purging' ? null : true,
                createdAt: current.createdAt, updatedAt: stamp };
            if (phase === 'purging') {
                next = common;
            } else if (phase === 'closing') {
                const memory = sanitizeMemoryReceipt(details.memory, resetId);
                next = { ...common, memory };
            } else if (phase === 'wiping') {
                next = { ...common, memory: current.memory };
            } else {
                const report = sanitizeReport(details.report);
                next = { ...common, memory: current.memory, report };
            }
            atomicReplace(next);
        });
    }

    function canFinalize() {
        const current = readRaw();
        return !hasLockMarker() && validateJ1(current) && current.phase === 'restart_pending';
    }

    function finalize(resetId) {
        let evidence;
        try {
            return withLock(() => {
                const current = readRaw();
                if (!validateJ1(current) || current.phase !== 'restart_pending') throw invalid('RESET_JOURNAL_NOT_FINALIZABLE');
                if (current.resetId !== resetId) throw invalid('RESET_JOURNAL_MISMATCH');
                evidence = current;
                // A restart_pending J1 record is the only finalizable form.
                // Remove only this journal after verification. If directory
                // fsync fails, restore the evidence before returning an error.
                fs.unlinkSync(filename);
                try { syncDirectory(); }
                catch (error) {
                    try { atomicCreate(current); }
                    catch (restoreError) {
                        const restored = readRaw();
                        if (!validateJ1(restored) || restored.phase !== 'restart_pending' || restored.resetId !== resetId) {
                            throw Object.assign(new Error('RESET_JOURNAL_EVIDENCE_RESTORE_FAILED', { cause: restoreError }),
                                { code: 'RESET_JOURNAL_EVIDENCE_RESTORE_FAILED' });
                        }
                    }
                    throw error;
                }
            });
        } catch (error) {
            // Unlock durability is separate from journal deletion. If it fails
            // after removing the journal, recreate restart_pending so a future
            // process still has the proof that recovery is required.
            if (evidence && readRaw() === null) {
                try { atomicCreate(evidence); }
                catch (restoreError) {
                    const restored = readRaw();
                    if (!validateJ1(restored) || restored.phase !== 'restart_pending' || restored.resetId !== resetId) {
                        throw Object.assign(new Error('RESET_JOURNAL_EVIDENCE_RESTORE_FAILED', { cause: restoreError }),
                            { code: 'RESET_JOURNAL_EVIDENCE_RESTORE_FAILED' });
                    }
                }
            }
            throw error;
        }
    }

    function read() { return readRaw(); }
    function hasLockMarker() {
        try { fs.lstatSync(lockname); return true; }
        catch (error) { return error.code !== 'ENOENT'; }
    }
    function needsRecovery() {
        return hasLockMarker() || readRaw() !== null;
    }

    return { begin, mark, read, needsRecovery, canFinalize, finalize };
}

module.exports = { createResetJournal };
