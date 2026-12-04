process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAudioRouter, recordAudio, audioSnapshot } = require('../services/audioRouting');

const caps = items => async () => ({ items });
const active = (providerId, modelId) => async () => ({ cascade: [{ providerId, modelId }] });

test('native audio only when the active model is verified', async () => {
    const router = createAudioRouter({
        getCapabilities: caps([{ providerId: 'p1', modelId: 'm1', status: 'verified' }]),
        getActiveModel: active('p1', 'm1'),
    });
    assert.equal(await router.shouldUseNativeAudio(), true);
});

test('unproven, unsupported and error statuses fall back to STT', async () => {
    for (const status of ['unproven', 'unsupported', 'error']) {
        const router = createAudioRouter({
            getCapabilities: caps([{ providerId: 'p1', modelId: 'm1', status }]),
            getActiveModel: active('p1', 'm1'),
        });
        assert.equal(await router.shouldUseNativeAudio(), false, status);
    }
});

test('a verified model that is not the active cascade entry does not enable native', async () => {
    const router = createAudioRouter({
        getCapabilities: caps([{ providerId: 'p1', modelId: 'm1', status: 'verified' }]),
        getActiveModel: active('p2', 'm9'),
    });
    assert.equal(await router.shouldUseNativeAudio(), false);
});

test('no cascade and provider errors fail closed to STT', async () => {
    const noCascade = createAudioRouter({ getCapabilities: caps([]), getActiveModel: async () => ({ cascade: [] }) });
    assert.equal(await noCascade.shouldUseNativeAudio(), false);
    const broken = createAudioRouter({
        getCapabilities: async () => { throw new Error('brain down'); },
        getActiveModel: active('p1', 'm1'),
    });
    assert.equal(await broken.shouldUseNativeAudio(), false);
});

test('capabilities are cached and invalidated on demand', async () => {
    let calls = 0;
    const router = createAudioRouter({
        ttlMs: 60_000,
        getCapabilities: async () => { calls += 1; return { items: [{ providerId: 'p1', modelId: 'm1', status: 'verified' }] }; },
        getActiveModel: active('p1', 'm1'),
    });
    assert.equal(await router.shouldUseNativeAudio(), true);
    assert.equal(await router.shouldUseNativeAudio(), true);
    assert.equal(calls, 1);
    router.invalidate();
    assert.equal(await router.shouldUseNativeAudio(), true);
    assert.equal(calls, 2);
});
test('audio stats count native/stt/fallback/dropped/superseded for /status', () => {
    const before = audioSnapshot();
    recordAudio('native');
    recordAudio('native');
    recordAudio('stt');
    recordAudio('fallback');
    recordAudio('dropped');
    recordAudio('superseded');
    recordAudio('bogus'); // ignored
    const after = audioSnapshot();
    assert.equal(after.native, before.native + 2);
    assert.equal(after.stt, before.stt + 1);
    assert.equal(after.fallback, before.fallback + 1);
    assert.equal(after.dropped, before.dropped + 1);
    assert.equal(after.superseded, before.superseded + 1);
});
