/* global AbortController */
// Shared admission and drain primitive for gateway work and coordinated reset.
function createResetLifecycle({ recovery = false } = {}) {
    let phase = recovery ? 'recovery' : 'ready';
    const operations = new Set();
    // Only FAILED settled operations are retained: quiesce must still report
    // their specific code. Successful ones are dropped, so this set stays empty
    // in normal operation and cannot grow with the process.
    const failedOperations = new Set();
    const timers = new Set();
    const streams = new Set();
    const quiescers = new Set();
    const aborter = new AbortController();

    function assertReady() {
        if (phase !== 'ready') throw Object.assign(new Error('Gateway no admite trabajo durante el reset.'), { code: 'RESET_NOT_READY' });
    }
    function trackOperation(work, { resetInitiator = false } = {}) {
        assertReady();
        // Register before invoking the work, including synchronous failures.
        const entry = { failure: undefined, resetInitiator };
        operations.add(entry);
        const markResetInitiator = () => {
            entry.resetInitiator = true;
            failedOperations.delete(entry);
        };
        const result = Promise.resolve().then(() => work(aborter.signal, markResetInitiator));
        // `finished` is awaited by quiesce; it must not re-raise, because that
        // rejection has no other observer and would surface as an unhandled
        // rejection in the drains that do not own the caller's promise.
        // The failure is recorded before the entry leaves `operations`, and the
        // settled entry moves to `finishedOperations`, so a quiesce that starts
        // after the operation already failed still reports its specific cause.
        entry.finished = result.then(
            () => { operations.delete(entry); },
            error => {
                entry.failure = error;
                operations.delete(entry);
                if (!entry.resetInitiator) failedOperations.add(entry);
            }
        );
        return result;
    }
    function registerTimer(cancel) {
        assertReady();
        const entry = { cancel };
        timers.add(entry);
        return () => timers.delete(entry);
    }
    function registerStream(close) {
        assertReady();
        const entry = { close };
        streams.add(entry);
        return () => streams.delete(entry);
    }
    function registerQuiescer(stop) {
        assertReady();
        const entry = { stop };
        quiescers.add(entry);
        return () => quiescers.delete(entry);
    }
    async function quiesce(timeoutMs = 5000) {
        assertReady();
        phase = 'quiescing';
        aborter.abort();
        // Invoke every closer and observe asynchronous failures as well.
        const closes = [...quiescers].map(entry => Promise.resolve().then(() => entry.stop()));
        closes.push(...[...timers].map(entry => Promise.resolve().then(() => entry.cancel())));
        closes.push(...[...streams].map(entry => Promise.resolve().then(() => entry.close())));
        quiescers.clear();
        timers.clear();
        streams.clear();
        let timeout;
        const deadline = new Promise(resolve => { timeout = setTimeout(() => resolve(null), timeoutMs); });
        // Admitted work is awaited first; `allSettled` never rejects, so the
        // deadline still decides a hang instead of being swallowed by a failure.
        const results = await Promise.race([
            Promise.all([
                Promise.all([...operations].filter(entry => !entry.resetInitiator).map(entry => entry.finished)),
                Promise.allSettled(closes)
            ]).then(([, closeResults]) => closeResults), deadline
        ]);
        // A failed admitted operation is a drain failure with its own code, whether
        // it failed before this quiesce or while it was running.
        const operationFailures = [...operations, ...failedOperations].filter(entry => !entry.resetInitiator && entry.failure);
        const closeFailures = results ? results.filter(result => result.status === 'rejected') : [];
        if (!results && !operationFailures.length) {
            phase = 'terminal';
            clearTimeout(timeout);
            return { ok: false, code: 'RESET_QUIESCE_TIMEOUT' };
        }
        if (!operationFailures.length && !closeFailures.length) {
            clearTimeout(timeout);
            phase = 'quiescent';
            return { ok: true };
        }
        phase = 'terminal';
        // Preserve each specific reason: a drain failure must not lose its own
        // code behind the generic RESET_CLOSE_FAILED.
        const causes = [
            ...closeFailures.map(result => result.reason).filter(reason => reason && typeof reason.code === 'string'),
            ...operationFailures.map(entry => entry.failure).filter(reason => reason && typeof reason.code === 'string')
        ];
        clearTimeout(timeout);
        return { ok: false, code: 'RESET_CLOSE_FAILED', causes };
    }
    function fail() { phase = 'terminal'; }
    return { assertReady, trackOperation, registerTimer, registerStream, registerQuiescer, quiesce, fail, get phase() { return phase; } };
}
module.exports = { createResetLifecycle };
