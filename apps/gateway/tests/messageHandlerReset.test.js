const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetJournal } = require('../services/resetJournal');

function deferred() {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    return { promise, release };
}

test('handler reset cancels pending messages and waits for active AI and detached enrichment', { timeout: 12000 }, async t => {
    const temp = withTempDbPaths();
    t.after(temp.restore);
    process.env.GATEWAY_AI_MAX_CONCURRENCY = '1';
    process.env.SDK_MESSAGE_QUEUE_PATH = path.join(temp.tmpDir, 'pending.jsonl');
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const generation = deferred(), finishGeneration = deferred();
    const enrichment = deferred(), finishEnrichment = deferred();
    const effects = [];
    const outbound = path.join(temp.tmpDir, 'outbound');
    const contactWrite = path.join(temp.tmpDir, 'enrichment');
    const brain = require('../services/brainService');
    t.mock.method(brain, 'processAIChat', async (text, _jid, _metadata, _adapter, { signal }) => {
        effects.push(text);
        generation.release(signal);
        await finishGeneration.promise;
        fs.writeFileSync(outbound, text);
    });
    const metadata = require('../services/metadataService');
    t.mock.method(metadata, 'enrichContactExtraData', async () => {
        enrichment.release();
        await finishEnrichment.promise;
        fs.writeFileSync(contactWrite, 'admitted');
    });
    const adapter = { sock: { presenceSubscribe: async () => {} } };
    t.mock.method(require('../index'), 'getAdapter', channel => channel === 'whatsapp' ? adapter : {});
    const handler = require('../handlers/messageHandler');
    const { poolStats } = require('../services/aiQueue');
    const replay = require('../services/messageQueue');
    const lifecycle = createResetLifecycle();
    lifecycle.registerQuiescer(handler.stopForReset);
    lifecycle.registerQuiescer(replay.stopForReset);
    const journal = createResetJournal(temp.tmpDir);
    let purges = 0;
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true,
        async purge(resetId) {
            purges++;
            assert.equal(fs.readFileSync(outbound, 'utf8'), 'active');
            assert.equal(fs.readFileSync(contactWrite, 'utf8'), 'admitted');
            return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
                providers: { policy: 'preserve', reset: false }, checkpoint: { busy: false } };
        },
        closeResources: async () => {},
        async wipe() {
            fs.unlinkSync(outbound);
            fs.unlinkSync(contactWrite);
            return { errors: [], missing: [], deleted: [outbound, contactWrite] };
        }
    });

    const message = (id, text, { channel = 'telegram', admin = false, fromMe = false } = {}) => ({
        channel, text, rawId: id, remoteId: channel + ':' + id,
        metadata: { phoneNumber: id, isFromMe: fromMe, isAdminChannel: admin }
    });
    let acknowledged = 0;
    const acknowledge = () => { acknowledged++; };
    acknowledge.retry = acknowledge;
    const options = { onDurableComplete: acknowledge };
    assert.equal(await handler.handleIncomingMessage(message('551', 'active'), options), 'deferred');
    t.mock.timers.tick(250000);
    const signal = await generation.promise;
    assert.equal(signal.aborted, false);

    const queued = assert.rejects(handler.handleIncomingMessage(message('552', 'queued self-chat', { admin: true })),
        { code: 'RESET_NOT_READY' });
    await nextTurn();
    assert.equal(poolStats().queued, 1);
    replay.setSock(adapter);
    assert.equal(replay.enqueue({ jid: 'telegram:557', text: 'queued replay', metadata: {} }), true);
    replay.scheduleFlush();
    t.mock.timers.tick(3000);
    await nextTurn();
    assert.equal(poolStats().queued, 2);
    assert.equal(await handler.handleIncomingMessage(message('553', 'pending'), options), 'deferred');
    handler.handlePresenceUpdate('553', { 553: { lastKnownPresence: 'composing' } });
    await handler.handleIncomingMessage(message('554@s.whatsapp.net', 'ignored', { channel: 'whatsapp', fromMe: true }));
    await enrichment.promise;

    const reset = coordinator.run('message-handler-fixture');
    await nextTurn();
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(signal.aborted, true);
    assert.equal(handler.getRuntimeStats().buffers, 0);
    assert.equal(handler.getRuntimeStats().presences, 0);
    assert.equal(await handler.handleIncomingMessage(message('555', 'late'), options), 'deferred');
    await assert.rejects(handler.handleIncomingMessage(message('556', 'late self-chat', { admin: true })), { code: 'RESET_NOT_READY' });

    finishGeneration.release();
    await queued;
    await nextTurn();
    assert.equal(purges, 0);
    finishEnrichment.release();
    assert.equal((await reset).code, 'RESET_RESTART_PENDING');
    t.mock.timers.tick(1000000);
    await nextTurn();
    assert.deepEqual(effects, ['active']);
    assert.equal(acknowledged, 0);
    assert.equal(poolStats().active, 0);
    assert.equal(poolStats().queued, 0);
    assert.equal(JSON.parse(fs.readFileSync(process.env.SDK_MESSAGE_QUEUE_PATH, 'utf8')).attempts, 0);
    assert.equal(fs.existsSync(outbound) || fs.existsSync(contactWrite), false);
});
