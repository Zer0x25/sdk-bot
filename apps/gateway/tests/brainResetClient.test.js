const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { requestBrainReset } = require('../services/brainResetClient');

const resetId = 'receipt-01';
const checkpoint = { mode: 'TRUNCATE', busy: false, walFrames: 0, checkpointedFrames: 0 };
const receipt = {
    status: 'ok', resetId, epoch: 3,
    cleared: { messages: 2, generations: 1 },
    providers: { policy: 'preserve', reset: false }, checkpoint
};

async function serve(t, respond) {
    const requests = [];
    const server = createServer((req, res) => {
        let body = '';
        req.on('data', part => { body += part; });
        req.on('end', () => {
            requests.push({ path: req.url, method: req.method, key: req.headers['x-api-key'], body });
            respond(req, res);
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        return new Promise(resolve => server.close(resolve));
    });
    return { baseUrl: `http://127.0.0.1:${server.address().port}`, requests };
}

test('sends exactly one authenticated POST and returns only the journal receipt fields', async t => {
    const { baseUrl, requests } = await serve(t, (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...receipt, extra: 'private payload', cleared: { ...receipt.cleared, extra: 9 } }));
    });
    assert.deepEqual(await requestBrainReset({ baseUrl: baseUrl + '/brain/', apiKey: 'fixture', resetId }), {
        resetId, epoch: 3, cleared: { messages: 2, generations: 1 },
        providers: { policy: 'preserve', reset: false }, checkpoint: { busy: false }
    });
    assert.deepEqual(requests, [{
        path: '/brain/reset-state', method: 'POST', key: 'fixture',
        body: JSON.stringify({ resetId, providers: 'preserve' })
    }]);
    await assert.rejects(requestBrainReset({ baseUrl, apiKey: ' ', resetId }), { code: 'BRAIN_ADMIN_KEY_REQUIRED' });
    await assert.rejects(requestBrainReset({ baseUrl, apiKey: 'fixture', resetId: 'invalid.id' }), { code: 'RESET_ID_INVALID' });
    assert.equal(requests.length, 1);
});

test('a failed or incomplete receipt is uncertain and the POST is never replayed', async t => {
    const responses = {
        'auth rejected': res => res.writeHead(401).end(),
        'endpoint unavailable': res => res.writeHead(503).end(),
        'redirect': res => res.writeHead(307, { location: '/receive-secret' }).end(),
        'socket closed': res => res.destroy(),
        'malformed JSON': res => res.end('{'),
        'array': res => res.end(JSON.stringify([receipt])),
        'oversized streamed body': res => {
            res.write(JSON.stringify(receipt));
            res.end(' '.repeat(4096));
        },
        'untrusted content type': res => res.writeHead(200, { 'content-type': 'text/plain' }).end(JSON.stringify(receipt)),
        'wrong ID': res => res.end(JSON.stringify({ ...receipt, resetId: 'other' })),
        'unsafe epoch': res => res.end(JSON.stringify({ ...receipt, epoch: 2 ** 53 })),
        'incomplete counts': res => res.end(JSON.stringify({ ...receipt, cleared: { messages: 2 } })),
        'providers modified': res => res.end(JSON.stringify({ ...receipt, providers: { policy: 'preserve', reset: true } })),
        'busy checkpoint': res => res.end(JSON.stringify({ ...receipt, checkpoint: { ...checkpoint, busy: true } })),
        'missing checkpoint frames': res => res.end(JSON.stringify({ ...receipt, checkpoint: { mode: 'TRUNCATE', busy: false } })),
        'WAL not truncated': res => res.end(JSON.stringify({ ...receipt, checkpoint: { ...checkpoint, walFrames: 1 } })),
        'timeout reading body': res => res.write('{')
    };
    for (const [name, respond] of Object.entries(responses)) {
        await t.test(name, async t => {
            const { baseUrl, requests } = await serve(t, (_req, res) => {
                res.setHeader('content-type', 'application/json');
                respond(res);
            });
            const timeoutMs = name === 'timeout reading body' ? 500 : 3000;
            await assert.rejects(requestBrainReset({ baseUrl, apiKey: 'fixture', resetId, timeoutMs }),
                { code: 'RESET_BRAIN_RESULT_UNCERTAIN' });
            assert.deepEqual(requests.map(req => req.path), ['/reset-state']);
        });
    }
});
