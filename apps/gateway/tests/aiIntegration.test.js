process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { validate } = require('@sdk-bot/contracts');

const CONFIG = {
    schemaVersion: 1, configVersion: 1, source: 'runtime', deadlineMs: 85000,
    providers: [{
        id: 'custom-1', kind: 'openai_compatible', name: 'Fake', baseUrl: 'http://127.0.0.1:9/v1',
        auth: 'bearer', enabled: true, source: 'runtime', secretConfigured: true,
        secretSource: 'runtime', modelIds: ['m1'],
        models: [{ modelId: 'm1', state: 'configured', lastTest: null, code: null }],
        timeoutMs: 25000, allowPrivateNetwork: true,
    }],
    cascade: [{ providerId: 'custom-1', modelId: 'm1' }],
};

test('HTTP real: sessionApi → brainService → servidor Brain falso', async () => {
    const seen = [];
    let corrupt = false;
    const brain = http.createServer((req, res) => {
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', () => {
            seen.push({ path: req.url, method: req.method, body: raw });
            res.setHeader('content-type', 'application/json');
            if (corrupt) {
                res.statusCode = 503;
                res.end(JSON.stringify({ detail: { code: 'AI_CONFIG_UNAVAILABLE' } }));
                return;
            }
            res.end(JSON.stringify(req.url === '/ai/config' ? CONFIG : { ...CONFIG, configVersion: 2 }));
        });
    });
    await new Promise(resolve => brain.listen(0, '127.0.0.1', resolve));
    process.env.BRAIN_API_BASE = `http://127.0.0.1:${brain.address().port}`;

    const { createSessionApi } = require('../services/sessionApi');
    const brainService = require('../services/brainService');
    const api = createSessionApi(
        () => ({ globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }),
        { snapshot: async () => ({ dataEpoch: 'x', seq: '1' }) },
        () => ({}), () => 'disconnected', null, () => null, async () => [], null, null,
        {
            getAiConfig: brainService.getAiConfig,
            createAiProvider: brainService.createAiProvider,
            getAiAudit: brainService.getAiAudit,
        },
    );
    const actor = { id: randomUUID(), capabilities: ['admin:write'] };

    async function call(method, pathname, body) {
        const req = { method, url: pathname, headers: {} };
        let status = 200;
        let response;
        const res = { writeHead(value) { status = value; }, end(value) { response = JSON.parse(value); } };
        try {
            await api(req, res, { actor, requestId: randomUUID() }, pathname, Buffer.from(JSON.stringify(body ?? {})));
        } catch (error) {
            status = error.status || 500;
            response = { error: { code: error.code || 'INTERNAL' } };
        }
        return { status, response };
    }

    try {
        const config = await call('GET', '/v1/ai/config');
        assert.equal(config.status, 200);
        assert.equal(validate('AIConfigResponse', config.response).valid, true);
        assert.equal(seen[0].path, '/ai/config');
        assert.equal(seen[0].method, 'GET');

        const created = await call('POST', '/v1/ai/providers', {
            provider: { kind: 'openai_compatible', name: 'Fake', modelIds: ['m1'] },
        });
        assert.equal(created.status, 200);
        assert.equal(created.response.configVersion, 2);
        assert.equal(seen[1].path, '/ai/providers');
        assert.equal(seen[1].method, 'POST');

        corrupt = true;
        const failed = await call('GET', '/v1/ai/config');
        assert.equal(failed.status, 503);
        assert.equal(failed.response.error.code, 'SERVICE_UNAVAILABLE');
    } finally {
        await new Promise(resolve => brain.close(resolve));
        delete process.env.BRAIN_API_BASE;
    }
});
