// J1 is a durable, fail-closed record for the dormant factory-reset protocol.
// Callers must provide a dedicated trusted state directory on persistent storage.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { sameDirectory, unavailable, withJournalDirectory } = require('./resetJournalDirectory');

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

function createResetJournal(dir, { identity, validateMount = () => {}, fsApi = fs } = {}) {
    let expected = identity;
    if (!expected) {
        try { expected = withJournalDirectory(dir, fsApi, store => store.identity); }
        catch { /* An initially unavailable store stays unavailable for this instance. */ }
    }

    const unavailableState = { phase: 'unavailable', code: 'RESET_JOURNAL_STORE_UNAVAILABLE' };

    function assertStoreCurrent(store) {
        store.assertCurrent();
        validateMount(store);
    }

    function useStore(action) {
        if (!expected) throw unavailable();
        return withJournalDirectory(dir, fsApi, store => {
            if (!sameDirectory(expected, store.identity)) throw unavailable();
            assertStoreCurrent(store);
            return action(store);
        });
    }

    function withLock(action) {
        return useStore(store => {
            const lockname = store.entry(LOCK_NAME);
            let fd;
            try { fd = fsApi.openSync(lockname, 'wx', 0o600); }
            catch (error) {
                if (error.code === 'EEXIST') throw invalid('RESET_JOURNAL_LOCKED');
                throw error;
            }

            let keepLock = false;
            function persist(change, evidence) {
                keepLock = true;
                if (evidence) fsApi.writeFileSync(fd, JSON.stringify(evidence));
                fsApi.fsyncSync(fd);
                fsApi.fsyncSync(store.fd);
                assertStoreCurrent(store);
                change();
                fsApi.fsyncSync(store.fd);
                keepLock = false;
            }

            try { return action(store, persist); }
            finally {
                fsApi.closeSync(fd);
                if (!keepLock) {
                    assertStoreCurrent(store);
                    // This is the commit point: all journal changes are already
                    // durable. If the unlock is lost in a crash the marker can
                    // reappear, which conservatively requires recovery.
                    store.commit(() => fsApi.unlinkSync(lockname));
                }
            }
        });
    }

    function writeRecord(store, record, create) {
        const filename = store.entry(JOURNAL_NAME);
        const tmp = store.entry(`.reset-journal-${crypto.randomUUID()}.tmp`);
        const fd = fsApi.openSync(tmp, 'wx', 0o600);
        try {
            try {
                fsApi.writeFileSync(fd, JSON.stringify(record));
                fsApi.fsyncSync(fd);
            } finally { fsApi.closeSync(fd); }
            if (create) {
                // link() gives atomic create-if-absent semantics.
                fsApi.linkSync(tmp, filename);
                fsApi.unlinkSync(tmp);
            } else {
                fsApi.renameSync(tmp, filename);
            }
        } catch (error) {
            try { fsApi.unlinkSync(tmp); } catch {}
            throw error;
        }
    }

    function readRaw(store, name = JOURNAL_NAME) {
        let fd;
        try {
            const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
            fd = fsApi.openSync(store.entry(name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
            if (!fsApi.fstatSync(fd).isFile()) return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
            const parsed = JSON.parse(fsApi.readFileSync(fd, 'utf8'));
            if (!isPlainObject(parsed)) return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
            if (!Object.hasOwn(parsed, 'schemaVersion')) {
                return { phase: 'legacy', code: 'RESET_RECOVERY_REQUIRED' };
            }
            if (parsed.schemaVersion !== VERSION) return { phase: 'unsupported', code: 'RESET_JOURNAL_CORRUPT' };
            return validateJ1(parsed) ? parsed : { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
        } catch (error) {
            if (error.code === 'ENOENT' && fd === undefined) return null;
            if (error instanceof SyntaxError || error.code === 'ELOOP') {
                return { phase: 'corrupt', code: 'RESET_JOURNAL_CORRUPT' };
            }
            return { ...unavailableState };
        } finally {
            if (fd !== undefined) fsApi.closeSync(fd);
        }
    }

    function begin(resetId) {
        if (!validId(resetId)) throw invalid('RESET_ID_INVALID');
        return withLock((store, persist) => {
            const current = readRaw(store);
            const now = Date.now();
            const initial = { schemaVersion: VERSION, resetId, phase: 'quiescing', purged: false, createdAt: now, updatedAt: now };
            if (current === null) persist(() => writeRecord(store, initial, true));
            else if (current.phase === 'unavailable') throw invalid('RESET_JOURNAL_STORE_UNAVAILABLE');
            else throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
        });
    }

    function mark(resetId, phase, details = {}) {
        if (!PHASES.includes(phase) || phase === 'quiescing' || phase === 'complete') throw invalid('RESET_PHASE_INVALID');
        return withLock((store, persist) => {
            const current = readRaw(store);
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
            persist(() => writeRecord(store, next, false));
        });
    }

    function finalize(resetId) {
        return withLock((store, persist) => {
            const current = readRaw(store);
            if (!validateJ1(current) || current.phase !== 'restart_pending') throw invalid('RESET_JOURNAL_NOT_FINALIZABLE');
            if (current.resetId !== resetId) throw invalid('RESET_JOURNAL_MISMATCH');
            // Preserve the verified receipt in the durable lock before deleting
            // the journal. Any failed deletion or flush leaves the lock in place.
            persist(() => fsApi.unlinkSync(store.entry(JOURNAL_NAME)), current);
        });
    }

    function inspect() {
        try {
            return useStore(store => {
                let record = readRaw(store);
                const marker = readRaw(store, LOCK_NAME);
                // A concurrent begin may publish the journal and remove its
                // marker between the first two reads. Confirm absence again.
                if (record === null && marker === null) record = readRaw(store);
                assertStoreCurrent(store);
                return {
                    record: record ?? (marker?.phase === 'restart_pending' ? marker : null),
                    locked: marker !== null
                };
            });
        } catch {
            return { record: { ...unavailableState }, locked: true };
        }
    }

    function read() { return inspect().record; }
    function canFinalize() {
        const { record, locked } = inspect();
        return !locked && record?.phase === 'restart_pending';
    }
    function needsRecovery() {
        const { record, locked } = inspect();
        return locked || record !== null;
    }

    return { begin, mark, read, needsRecovery, canFinalize, finalize, inspect };
}

module.exports = { createResetJournal };
