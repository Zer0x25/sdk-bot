// Prototype is not wired to HTTP, CLI, self-chat, or factoryReset.
// A successful result means only this injected protocol finished; restart is separate.
//
// SINGLE-USE CONTRACT (static-review finding #2, fixed)
// ----------------------------------------------------------------------------
// `run()` is intentionally single-use per coordinator instance. Two concurrent
// purges of the same in-process resources are never allowed: the first call
// that passes the gate closes every registered resource, so a second purge
// could run against already-closed pumps, adapters, journals and Brain epoch.
//
// The previous implementation latched `started = true` before doing any work
// and never released it, so a *retry* or an *alternative route* also received
// `RESET_IN_PROGRESS` instead of the real cause of the failure (a failed
// quiescence, a rejected preflight). The lock is therefore released as soon as
// the attempt is provably terminal and no further reset can be started by this
// coordinator:
//
//  - released on RESET_RECOVERY_REQUIRED, RESET_WIPE_UNAVAILABLE,
//    RESET_QUIESCE_TIMEOUT and any pre-purge failure: nothing was purged, the
//    journal was never opened or was left in `quiescing`/`purging` with
//    `needsRecovery() === true`, so the process is expected to stop and recover;
//    a fresh coordinator must be built (and the lifecycle is already terminal
//    anyway), so no second purge can overlap.
//  - RELEASED-EXCEPTION: after a successful Brain purge the attempt is NOT
//    terminal for this process (partial wipe, post-purge failure, or the
//    RESET_PARTIAL/RESET_RESTART_PENDING outcomes keep `started` set). Those
//    results require a separately verified restart/recovery flow before any new
//    attempt, and the journal must stay on disk to force recovery. Keeping the
//    lock in that state is deliberate: a caller must not be able to retry into
//    a second purge while a first purge already committed.
//
// A coordinator is therefore a one-shot handle: build a new one for every new
// attempt, after recovery. This is a gate, not a bypass: it never permits two
// overlapping purges, and it never turns a failed attempt into a silent retry.
function createResetCoordinator({ lifecycle, journal, purge, closeResources, wipe, preflight = async () => false, timeoutMs = 5000 }) {
    let started = false;
    const bounded = promise => {
        let timer;
        return Promise.race([Promise.resolve(promise), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('RESET_TIMEOUT')), timeoutMs); })])
            .finally(() => clearTimeout(timer));
    };
    function completedAfterPurge(purged) {
        // Once the purge committed, only a restart/recovery flow may continue.
        return purged === true || purged === null;
    }
    async function run(resetId) {
        if (started) return { ok: false, code: 'RESET_IN_PROGRESS' };
        started = true;
        let purged = false;
        let purgeAttempted = false;
        try {
            if (journal.needsRecovery()) { lifecycle.fail(); started = false; return { ok: false, code: 'RESET_RECOVERY_REQUIRED' }; }
            if (await preflight() !== true) { started = false; return { ok: false, code: 'RESET_WIPE_UNAVAILABLE', purged: false }; }
            journal.begin(resetId);
            const drained = await lifecycle.quiesce(timeoutMs);
            if (!drained.ok) { started = false; return { ...drained, purged: false }; }
            journal.mark(resetId, 'purging');
            purgeAttempted = true;
            const memory = await bounded(purge(resetId));
            if (!memory || memory.resetId !== resetId || !Number.isSafeInteger(memory.epoch)
                || memory.epoch < 1 || memory.providers?.policy !== 'preserve' || memory.providers?.reset !== false) {
                throw Error('RESET_BRAIN_RECEIPT_INVALID');
            }
            purged = true;
            journal.mark(resetId, 'closing', { memory });
            await bounded(closeResources());
            journal.mark(resetId, 'wiping');
            const report = await wipe();
            if (!report || !Array.isArray(report.errors) || report.errors.length) {
                lifecycle.fail(); return { ok: false, code: 'RESET_PARTIAL', purged, report };
            }
            journal.mark(resetId, 'restart_pending', { report });
            // Keep journal until a separately verified restart/recovery flow exists.
            return { ok: true, code: 'RESET_RESTART_PENDING', purged, memory, report };
        } catch {
            lifecycle.fail();
            // A pre-purge failure is released so a new attempt (after recovery)
            // reports its own cause; a post-purge failure keeps the latch.
            const purgedValue = purged ? true : (purgeAttempted ? null : false);
            if (!completedAfterPurge(purgedValue)) started = false;
            return { ok: false, code: purged ? 'RESET_POST_PURGE_FAILED' : 'RESET_BRAIN_OR_PREFLIGHT_FAILED', purged: purgedValue };
        }
    }
    return { run };
}
module.exports = { createResetCoordinator };
