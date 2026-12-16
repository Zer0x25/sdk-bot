process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Response } = globalThis;
const { validate } = require('@sdk-bot/contracts');
const { createSessionApi } = require('../services/sessionApi');
const { responseContract, upstreamTimeoutFor } = require('../../panel/proxy');

const admin = { id: randomUUID(), capabilities: ['admin:write'] };
const readOnly = { id: randomUUID(), capabilities: ['conversations:read'] };

const testResponse = {
    verdict: 'regenerated',
    categories: ['ai_self_disclosure'],
    ruleIds: ['AI-001'],
    classifier: 'deterministic',
    classifierFailed: false,
    latencyMs: 12,
    mode: 'persona',
    guardMode: 'shadow',
    enabled: true,
    guardEnabled: true,
    wouldBlock: true
};

const event = {
    id: randomUUID(),
    generationId: 'gen-1',
    profileKey: 'default',
    mode: 'persona',
    verdict: 'regenerated',
    categories: ['ai_self_disclosure'],
    ruleIds: ['AI-001'],
    attempts: 0,
    classifier: 'deterministic',
    classifierFailed: false,
    latencyMs: 12,
    textSha256: 'a'.repeat(64),
    excerpt: 'Soy una IA…',
    guardMode: 'shadow',
    enforced: false,
    falsePositive: false,
    createdAt: '2026-12-16T12:00:00.000Z'
};

const stats = {
    personaEnabled: true,
    guardEnabled: true,
    guardMode: 'shadow',
    classifierPolicy: 'on_suspicion',
    retentionDays: 90,
    total: 1,
    allow: 0,
    rewritten: 0,
    regenerated: 1,
    fallback: 0,
    handoff: 0,
    blocked: 0,
    falsePositiveReported: 0,
    falsePositiveRate: 0,
    latencyP50Ms: 12,
    latencyP95Ms: 12
};

function personaService(overrides = {}) {
    const calls = [];
    return {
        calls,
        testPersonaGuard: async input => { calls.push(['test', input]); return testResponse; },
        getPersonaGuardEvents: async query => { calls.push(['events', query]); return { items: [event], nextCursor: null }; },
        setPersonaGuardFalsePositive: async (eventId, input, meta) => {
            calls.push(['falsePositive', eventId, input, meta]);
            if (eventId !== event.id) {
                throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'NOT_FOUND' });
            }
            return { ...event, falsePositive: input.falsePositive };
        },
        getPersonaStats: async () => { calls.push(['stats']); return stats; },
        ...overrides
    };
}

function route(service = personaService()) {
    return {
        service,
        api: createSessionApi(
            () => ({ globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }),
            { snapshot: async () => ({ dataEpoch: 'x', seq: '1' }) },
            () => ({}), () => 'disconnected', null, () => null, async () => [], null, null, null, service
        )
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
        response = { error: { code: error.code || 'INTERNAL', details: error.details } };
    }
    return { status, response };
}

test('POST /v1/persona/guard/test requires admin:write and validates the contract', async () => {
    const { api, service } = route();
    const denied = await call(api, 'POST', '/v1/persona/guard/test', readOnly, { text: 'Soy una IA' });
    assert.equal(denied.status, 403);

    const ok = await call(api, 'POST', '/v1/persona/guard/test', admin, {
        text: 'Soy una IA', userText: '¿Eres un bot?', profileKey: 'default'
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.response));
    assert.equal(validate('PersonaGuardTestResponse', ok.response).valid, true);
    assert.deepEqual(service.calls[0], ['test', { text: 'Soy una IA', userText: '¿Eres un bot?', profileKey: 'default' }]);

    const invalid = await call(api, 'POST', '/v1/persona/guard/test', admin, { text: '' });
    assert.equal(invalid.status, 422);
    const malformed = await call(api, 'POST', '/v1/persona/guard/test', admin, '{bad', true);
    assert.equal(malformed.status, 422);
    const query = await call(api, 'POST', '/v1/persona/guard/test?x=1', admin, { text: 'hola' });
    assert.equal(query.status, 422);
});

test('guard events support cursor pagination, RBAC and false-positive marking', async () => {
    const { api, service } = route();
    const denied = await call(api, 'GET', '/v1/persona/guard/events', readOnly);
    assert.equal(denied.status, 403);

    const ok = await call(api, 'GET', '/v1/persona/guard/events?limit=20&cursor=abc_def', admin);
    assert.equal(ok.status, 200, JSON.stringify(ok.response));
    assert.equal(validate('PersonaGuardEventsResponse', ok.response).valid, true);
    assert.deepEqual(service.calls[0], ['events', { limit: 20, cursor: 'abc_def' }]);

    for (const url of [
        '/v1/persona/guard/events?limit=0',
        '/v1/persona/guard/events?limit=101',
        '/v1/persona/guard/events?limit=abc',
        '/v1/persona/guard/events?cursor=bad!',
        '/v1/persona/guard/events?other=1',
        '/v1/persona/guard/events?limit=2&limit=3'
    ]) {
        assert.equal((await call(api, 'GET', url, admin)).status, 422, url);
    }

    const patched = await call(api, 'PATCH', `/v1/persona/guard/events/${event.id}`, admin, { falsePositive: true });
    assert.equal(patched.status, 200, JSON.stringify(patched.response));
    assert.equal(validate('PersonaGuardEvent', patched.response).valid, true);
    assert.equal(patched.response.falsePositive, true);
    assert.equal(service.calls[1][0], 'falsePositive');
    assert.equal(service.calls[1][1], event.id);
    assert.deepEqual(service.calls[1][2], { falsePositive: true });
    assert.equal(service.calls[1][3].actorId, admin.id);
    assert.ok(service.calls[1][3].requestId);

    const unknown = await call(api, 'PATCH', `/v1/persona/guard/events/${randomUUID()}`, admin, { falsePositive: true });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.response.error.code, 'NOT_FOUND');
    const invalidId = await call(api, 'PATCH', '/v1/persona/guard/events/not-a-uuid', admin, { falsePositive: true });
    assert.equal(invalidId.status, 422);
    const invalidBody = await call(api, 'PATCH', `/v1/persona/guard/events/${event.id}`, admin, { falsePositive: 'yes' });
    assert.equal(invalidBody.status, 422);
    const deniedPatch = await call(api, 'PATCH', `/v1/persona/guard/events/${event.id}`, readOnly, { falsePositive: true });
    assert.equal(deniedPatch.status, 403);
});

test('GET /v1/persona/stats validates its contract and requires admin:write', async () => {
    const { api } = route();
    assert.equal((await call(api, 'GET', '/v1/persona/stats', readOnly)).status, 403);
    const ok = await call(api, 'GET', '/v1/persona/stats', admin);
    assert.equal(ok.status, 200, JSON.stringify(ok.response));
    assert.equal(validate('PersonaGuardStatsResponse', ok.response).valid, true);
    assert.equal(ok.response.guardMode, 'shadow');
});

test('proxy maps guard routes to contracts with a bounded test timeout', () => {
    assert.equal(responseContract('POST', '/v1/persona/guard/test', 200), 'PersonaGuardTestResponse');
    assert.equal(responseContract('GET', '/v1/persona/guard/events', 200), 'PersonaGuardEventsResponse');
    assert.equal(responseContract('PATCH', `/v1/persona/guard/events/${event.id}`, 200), 'PersonaGuardEvent');
    assert.equal(responseContract('GET', '/v1/persona/stats', 200), 'PersonaGuardStatsResponse');
    assert.equal(responseContract('POST', '/v1/persona/unknown', 200), null);
    assert.equal(upstreamTimeoutFor('POST', '/v1/persona/guard/test', true, { timeoutMs: 5000, aiCatalogTimeoutMs: 15000 }), 15000);
});

test('brainService targets Brain guard endpoints with bounded errors', async () => {
    const brain = require('../services/brainService');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, init) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        await brain.testPersonaGuard({ text: 'hola' });
        await brain.getPersonaGuardEvents({ limit: 10, cursor: 'abc' });
        await brain.setPersonaGuardFalsePositive(event.id, { falsePositive: true }, { actorId: 'actor-1', requestId: 'req-1' });
        await brain.getPersonaStats();
        assert.equal(seen[0].url.endsWith('/persona/guard/test'), true);
        assert.equal(seen[0].init.method, 'POST');
        assert.equal(seen[1].url.endsWith('/persona/guard/events?cursor=abc&limit=10'), true);
        assert.equal(seen[2].url.endsWith(`/persona/guard/events/${event.id}`), true);
        assert.equal(seen[2].init.method, 'PATCH');
        assert.equal(seen[2].init.headers['x-admin-actor'], 'actor-1');
        assert.equal(seen[2].init.headers['x-request-id'], 'req-1');
        assert.equal(seen[3].url.endsWith('/persona/stats'), true);
    } finally {
        global.fetch = original;
    }
});
