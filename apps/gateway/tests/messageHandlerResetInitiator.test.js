const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const temp = withTempDbPaths();
process.env.SDK_BOT_TEST = '1';
const handler = require('../handlers/messageHandler');
const db = require('../services/db');

after(async () => { await db.stopForReset(); temp.restore(); });

test('self-chat reset coordinator starts after its handler leaves the active set', { timeout: 2000 }, async () => {
    const result = await handler.runTrackedHandler(
        Promise.resolve({ resetCleanConfirmation: true, adapter: {}, remoteJid: 'admin-self-chat' }),
        async () => {
            await handler.stopForReset();
            return 'quiesced';
        }
    );
    assert.equal(result, 'quiesced');
});

test('durable inbox callers can defer reset until their pump acknowledges the message', async () => {
    let coordinatorCalls = 0;
    const confirmation = { resetCleanConfirmation: true, adapter: {}, remoteJid: 'admin-self-chat' };
    const result = await handler.runTrackedHandler(
        Promise.resolve(confirmation),
        async () => { coordinatorCalls++; },
        { deferResetCoordinator: true }
    );
    assert.equal(result, confirmation);
    assert.equal(coordinatorCalls, 0);
});

test('the handler marks a lifecycle operation only after matching a reset confirmation', async () => {
    const confirmation = { resetCleanConfirmation: true, adapter: {}, remoteJid: 'admin-self-chat' };
    let marked = 0;
    let coordinatorCalls = 0;
    await handler.runTrackedHandler(Promise.resolve(confirmation), async () => { coordinatorCalls++; }, {
        onResetInitiator: () => { marked++; }
    });
    assert.equal(marked, 1);
    assert.equal(coordinatorCalls, 1);

    await handler.runTrackedHandler(Promise.resolve({ resetCleanConfirmation: false }), async () => { coordinatorCalls++; }, {
        onResetInitiator: () => { marked++; }
    });
    assert.equal(marked, 1);
    assert.equal(coordinatorCalls, 1);
});
