const { test } = require('node:test');
const assert = require('node:assert/strict');
const { closeGatewayResetResources } = require('../services/gatewayResetCloser');

test('reset closes the log writer after every resource that can still emit logs', async () => {
    const closed = [];
    await closeGatewayResetResources({
        adapters: [{ async disconnect() { closed.push('adapter'); } }],
        pumps: [{ async close() { closed.push('pump'); } }],
        retention: { async close() { closed.push('retention'); } },
        attachments: { async close() { closed.push('attachments'); } },
        archive: { async close() { closed.push('archive'); } },
        logWriter: { async close() { closed.push('logWriter'); } },
    });

    assert.deepEqual(closed, ['adapter', 'pump', 'retention', 'attachments', 'archive', 'logWriter']);
});

test('a log writer close failure blocks completion of the resource drain', async () => {
    await assert.rejects(closeGatewayResetResources({
        adapters: [], pumps: [], retention: { async close() {} },
        attachments: { async close() {} }, archive: { async close() {} },
        logWriter: { async close() { throw Object.assign(new Error('close failed'), { code: 'RESET_LOG_WRITER_CLOSE_FAILED' }); } },
    }), { code: 'RESET_CLOSE_FAILED' });
});
