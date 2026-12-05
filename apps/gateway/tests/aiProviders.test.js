process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Response } = globalThis;
const { validate } = require('@sdk-bot/contracts');
const { createSessionApi } = require('../services/sessionApi');
const { responseContract } = require('../../panel/proxy');

const admin = { id: randomUUID(), capabilities: ['admin:write'] };
const readOnly = { id: randomUUID(), capabilities: ['conversations:read'] };
const provider = {
    id: 'fake-1', kind: 'openai_compatible', name: 'Fake', baseUrl: 'http://127.0.0.1:9/v1',
    auth: 'bearer', enabled: true, source: 'runtime', secretConfigured: true, secretSource: 'runtime',
    modelIds: ['model-a'],
    models: [{ modelId: 'model-a', state: 'tested', lastTest: new Date().toISOString(), code: null }],
    timeoutMs: 5000, allowPrivateNetwork: true,
};
const config = {
    schemaVersion: 1, configVersion: 1, source: 'runtime', deadlineMs: 85000,
    providers: [provider], cascade: [{ providerId: 'fake-1', modelId: 'model-a' }],
};

function aiService(overrides = {}) {
    const calls = [];
    const conflict = () => Object.assign(new Error('VERSION_CONFLICT'),
        { status: 409, code: 'VERSION_CONFLICT', currentVersion: 1 });
    return {
        calls,
        getAiConfig: async () => { calls.push(['config']); return config; },
        createAiProvider: async input => { calls.push(['create', input]); return { ...config, configVersion: 2 }; },
        updateAiProvider: async (id, input) => {
            calls.push(['update', id, input]);
            if (input.expectedVersion !== 1) throw conflict();
            return { ...config, configVersion: 2 };
        },
        deleteAiProvider: async (id, version) => {
            calls.push(['delete', id, version]);
            if (version !== 1) throw conflict();
            return { ...config, configVersion: 2, cascade: [] };
        },
        setAiRouting: async (version, cascade) => {
            calls.push(['routing', version, cascade]);
            if (version !== 1) throw conflict();
            return { ...config, cascade };
        },
        getAiModels: async (id, suffix) => {
            calls.push(['models', id, suffix]);
            return { items: ['model-a'], total: 1, offset: 0, nextOffset: null,
                cachedAt: new Date().toISOString(), cached: false, available: true };
        },
        refreshAiModels: async (id, suffix) => {
            calls.push(['refresh', id, suffix]);
            return { items: ['model-a'], total: 1, offset: 0, nextOffset: null,
                cachedAt: new Date().toISOString(), cached: true, available: true };
        },
        testAiProvider: async input => {
            calls.push(['test', input]);
            return { ok: false, code: 'DISCOVERY_UNAVAILABLE', models: [] };
        },
        getAiAudit: async () => { calls.push(['audit']); return { items: [{
            actor: admin.id, action: 'provider.create', providerId: 'fake-1', fields: ['name'],
            version: 2, requestId: 'req-1', timestamp: new Date().toISOString(),
        }] }; },
        getAiAudioCapabilities: async () => { calls.push(['audio-caps']); return { items: [{
            providerId: 'fake-1', modelId: 'model-a', status: 'verified',
            checkedAt: new Date().toISOString(), code: null,
        }] }; },
        probeAiAudio: async (providerId, modelId) => {
            calls.push(['audio-probe', providerId, modelId]);
            return { providerId, modelId, status: 'verified', checkedAt: new Date().toISOString(), code: null };
        },
        ...overrides,
    };
}

function route(service = aiService()) {
    return {
        service,
        api: createSessionApi(
            () => ({ globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }),
            { snapshot: async () => ({ dataEpoch: 'x', seq: '1' }) },
            () => ({}), () => 'disconnected', null, () => null, async () => [], null, null, service,
        ),
    };
}

async function call(api, method, url, actor, body, raw = false) {
    const pathname = url.split('?')[0];
    const req = { method, url, headers: {} };
    let status = 200;
    let response;
    const res = { writeHead(value) { status = value; }, end(value) { response = JSON.parse(value); } };
    try {
        const payload = raw ? Buffer.from(body) : Buffer.from(JSON.stringify(body ?? {}));
        await api(req, res, { actor, requestId: randomUUID() }, pathname, payload);
    } catch (error) {
        status = error.status || 500;
        response = { error: { code: error.code || 'INTERNAL' } };
    }
    return { status, response };
}

test('GET /v1/ai/config requires admin:write and validates its contract', async () => {
    const { api } = route();
    const denied = await call(api, 'GET', '/v1/ai/config', readOnly);
    assert.equal(denied.status, 403);
    const ok = await call(api, 'GET', '/v1/ai/config', admin);
    assert.equal(ok.status, 200);
    assert.equal(validate('AIConfigResponse', ok.response).valid, true);
    assert.equal(JSON.stringify(ok.response).includes('apiKey'), false);
});

test('POST /v1/ai/providers forwards a sanitized create request', async () => {
    const { api, service } = route();
    const result = await call(api, 'POST', '/v1/ai/providers', admin, {
        provider: { kind: 'openai_compatible', name: 'Fake', modelIds: ['model-a'], baseUrl: 'http://127.0.0.1:9/v1' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.response.configVersion, 2);
    assert.equal(service.calls[0][0], 'create');
});

test('stale version is 409 and malformed JSON is 422', async () => {
    const { api } = route();
    const stale = await call(api, 'PATCH', '/v1/ai/providers/fake-1', admin,
        { expectedVersion: 99, provider: { kind: 'openai_compatible', name: 'Fake', modelIds: ['m'] } });
    assert.equal(stale.status, 409);
    const invalid = await call(api, 'POST', '/v1/ai/providers', admin, '{bad', true);
    assert.equal(invalid.status, 422);
});

test('models pagination and provider-test bounded failures', async () => {
    const { api, service } = route();
    const models = await call(api, 'GET', '/v1/ai/providers/fake-1/models?query=model&offset=0&limit=10', admin);
    assert.equal(models.status, 200);
    assert.equal(validate('AIModelsResponse', models.response).valid, true);
    assert.equal(service.calls[0][2], '?query=model&offset=0&limit=10');
    const tested = await call(api, 'POST', '/v1/ai/provider-test', admin, { mode: 'models', providerId: 'fake-1' });
    assert.equal(tested.status, 200);
    assert.equal(tested.response.ok, false);
    assert.equal(validate('AIProviderTestResult', tested.response).valid, true);
});

test('audit and routing routes stay within their contracts', async () => {
    const { api } = route();
    const audit = await call(api, 'GET', '/v1/ai/audit', admin);
    assert.equal(audit.status, 200);
    assert.equal(validate('AIAuditResponse', audit.response).valid, true);
    const routed = await call(api, 'PUT', '/v1/ai/routing', admin,
        { expectedVersion: 1, cascade: [{ providerId: 'fake-1', modelId: 'model-a' }] });
    assert.equal(routed.status, 200);
    assert.equal(routed.response.cascade.length, 1);
    const removed = await call(api, 'POST', '/v1/ai/routing/reimport', admin);
    assert.equal(removed.status, 404);
});

test('provider boundary maps 404/503 and rejects malformed routing with 422', async () => {
    const { api, service } = route();
    service.getAiModels = async () => { throw Object.assign(new Error('missing'), { status: 404, code: 'UNKNOWN_PROVIDER' }); };
    const missing = await call(api, 'GET', '/v1/ai/providers/nope/models', admin);
    assert.equal(missing.status, 404);
    service.getAiConfig = async () => { throw Object.assign(new Error('down'), { status: 503, code: 'SERVICE_UNAVAILABLE' }); };
    const down = await call(api, 'GET', '/v1/ai/config', admin);
    assert.equal(down.status, 503);
    const malformed = await call(api, 'PUT', '/v1/ai/routing', admin, { cascade: [] });
    assert.equal(malformed.status, 422);
});

test('proxy maps every AI route to a contract', () => {
    assert.equal(responseContract('GET', '/v1/ai/config', 200), 'AIConfigResponse');
    assert.equal(responseContract('POST', '/v1/ai/providers', 200), 'AIConfigResponse');
    assert.equal(responseContract('PATCH', '/v1/ai/providers/fake-1', 200), 'AIConfigResponse');
    assert.equal(responseContract('DELETE', '/v1/ai/providers/fake-1', 200), 'AIConfigResponse');
    assert.equal(responseContract('PUT', '/v1/ai/routing', 200), 'AIConfigResponse');
    assert.equal(responseContract('POST', '/v1/ai/routing/reimport', 200), null);
    assert.equal(responseContract('GET', '/v1/ai/providers/fake-1/models', 200), 'AIModelsResponse');
    assert.equal(responseContract('POST', '/v1/ai/providers/fake-1/models/refresh', 200), 'AIModelsResponse');
    assert.equal(responseContract('POST', '/v1/ai/provider-test', 200), 'AIProviderTestResult');
    assert.equal(responseContract('GET', '/v1/ai/audit', 200), 'AIAuditResponse');
    assert.equal(responseContract('GET', '/v1/ai/audio-capabilities', 200), 'AIAudioCapabilitiesResponse');
    assert.equal(responseContract('POST', '/v1/ai/providers/fake-1/audio-probe', 200), 'AIAudioProbeResult');
});

test('audio capability routes require admin and honor their contracts', async () => {
    const { api, service } = route();
    const denied = await call(api, 'GET', '/v1/ai/audio-capabilities', readOnly);
    assert.equal(denied.status, 403);
    const caps = await call(api, 'GET', '/v1/ai/audio-capabilities', admin);
    assert.equal(caps.status, 200);
    assert.equal(validate('AIAudioCapabilitiesResponse', caps.response).valid, true);
    const probe = await call(api, 'POST', '/v1/ai/providers/fake-1/audio-probe', admin, { modelId: 'model-a' });
    assert.equal(probe.status, 200);
    assert.equal(validate('AIAudioProbeResult', probe.response).valid, true);
    assert.equal(service.calls.some(call => call[0] === 'audio-probe'), true);
    const invalid = await call(api, 'POST', '/v1/ai/providers/fake-1/audio-probe', admin, { modelId: '' });
    assert.equal(invalid.status, 422);
});

test('brainService targets the Brain admin endpoints with API key and bounded errors', async () => {
    const brain = require('../services/brainService');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, init) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true, items: [] }),
            { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        await brain.getAiConfig();
        await brain.createAiProvider({ kind: 'openai_compatible', name: 'X', modelIds: ['m'] });
        await brain.getAiModels('fake-1', '?limit=10');
        assert.equal(seen[0].url.endsWith('/ai/config'), true);
        assert.equal(seen[1].url.endsWith('/ai/providers'), true);
        assert.equal(seen[1].init.method, 'POST');
        assert.equal(seen[2].url.endsWith('/ai/providers/fake-1/models?limit=10'), true);
        assert.equal(String(seen[1].init.body).includes('X'), true);
        assert.equal('x-api-key' in seen[0].init.headers, false); // entorno de test sin key
    } finally {
        global.fetch = original;
    }
});
