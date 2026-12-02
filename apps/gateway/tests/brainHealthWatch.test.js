process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
}

test('Brain health watch cancels and drains its active request when stopped', async t => {
    const started = deferred();
    let interval;
    let cleared = false;
    let requests = 0;
    t.mock.method(global, 'setInterval', callback => {
        interval = callback;
        return { unref() {} };
    });
    t.mock.method(global, 'clearInterval', () => { cleared = true; });
    t.mock.method(global, 'fetch', (_url, { signal }) => {
        requests++;
        started.resolve(signal);
        return new Promise((_, reject) => signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        }, { once: true }));
    });

    const brain = require('../services/brainService');
    const stop = brain.startBrainHealthWatch();
    const signal = await started.promise;
    const stopping = stop();
    assert.equal(signal.aborted, true);
    await stopping;
    assert.equal(cleared, true);
    assert.equal(typeof interval, 'function');
    interval();
    assert.equal(requests, 1, 'a stopped watcher does not schedule another request');
    assert.equal(brain.getBrainHealth().checkedAt, 0, 'aborted checks do not publish stale health state');
});
