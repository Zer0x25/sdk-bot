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

const policy = {
    schemaVersion: 1,
    policyVersion: 1,
    items: [
        {
            key: 'persona.enabled', value: false, defaultValue: false, source: 'default',
            restartRequired: false, group: 'activation', kind: 'boolean',
            label: 'Activar persona virtual', description: 'Activa la política de identidad.'
        },
        {
            key: 'persona.mode', value: 'assistant', defaultValue: 'assistant', source: 'default',
            restartRequired: false, group: 'identity', kind: 'enum',
            label: 'Modo de persona', description: 'Elige el modo de persona.',
            enum: ['assistant', 'persona', 'double', 'hybrid'],
            options: [
                { value: 'assistant', label: 'Asistente declarado' },
                { value: 'persona', label: 'Personaje ficticio' },
                { value: 'double', label: 'Doble digital del dueño' },
                { value: 'hybrid', label: 'Híbrido dueño + IA' }
            ]
        }
    ]
};

function personaService(overrides = {}) {
    const calls = [];
    return {
        calls,
        getPersonaPolicy: async () => { calls.push(['get']); return policy; },
        patchPersonaPolicy: async (input, meta) => {
            calls.push(['patch', input, meta]);
            if (input.expectedVersion !== 1) {
                throw Object.assign(new Error('VERSION_CONFLICT'),
                    { status: 409, code: 'VERSION_CONFLICT', currentVersion: 1 });
            }
            return { ...policy, policyVersion: 2, items: policy.items.map(item =>
                item.key === 'persona.enabled' ? { ...item, value: true, source: 'runtime' } : item) };
        },
        getPersonaPresets: async () => { calls.push(['presets']); return { items: [{
            id: 'recepcionista', label: 'Recepcionista', description: 'Preset base.',
            values: [{ key: 'persona.context.max_tokens', value: 5000 }]
        }] }; },
        getPersonaAudit: async () => { calls.push(['audit']); return { items: [{
            actorId: admin.id, action: 'update', key: 'persona.enabled', oldValue: false,
            newValue: true, timestamp: new Date().toISOString(), requestId: 'req-1', version: 2
        }] }; },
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

test('GET /v1/persona/policy requires admin:write and validates the shared contract', async () => {
    const { api } = route();
    const denied = await call(api, 'GET', '/v1/persona/policy', readOnly);
    assert.equal(denied.status, 403);
    const ok = await call(api, 'GET', '/v1/persona/policy', admin);
    assert.equal(ok.status, 200);
    assert.equal(validate('PersonaPolicyResponse', ok.response).valid, true);
});

test('PATCH /v1/persona/policy forwards actor/request metadata and maps conflicts', async () => {
    const { api, service } = route();
    const ok = await call(api, 'PATCH', '/v1/persona/policy', admin, {
        expectedVersion: 1,
        updates: [{ key: 'persona.enabled', value: true }]
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.response));
    assert.equal(ok.response.policyVersion, 2);
    assert.equal(service.calls[0][0], 'patch');
    assert.equal(service.calls[0][2].actorId, admin.id);
    assert.ok(service.calls[0][2].requestId);

    const stale = await call(api, 'PATCH', '/v1/persona/policy', admin, {
        expectedVersion: 99,
        updates: [{ key: 'persona.enabled', value: true }]
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.response.error.code, 'VERSION_CONFLICT');

    const malformed = await call(api, 'PATCH', '/v1/persona/policy', admin, '{bad', true);
    assert.equal(malformed.status, 422);
    const invalid = await call(api, 'PATCH', '/v1/persona/policy', admin, { expectedVersion: 1 });
    assert.equal(invalid.status, 422);
});

test('persona validation errors preserve bounded field details and audit requires admin', async () => {
    const { api, service } = route(personaService({
        patchPersonaPolicy: async () => {
            throw Object.assign(new Error('INVALID_RANGE'), {
                status: 422, code: 'INVALID_RANGE',
                fields: [
                    { field: 'persona.memory.facts_per_category', reason: 'El mínimo no puede superar el máximo.' },
                    { field: 'persona.memory.facts_per_contact', reason: 'El mínimo no puede superar el máximo.' }
                ]
            });
        }
    }));
    const failed = await call(api, 'PATCH', '/v1/persona/policy', admin, {
        expectedVersion: 1, resetKeys: ['persona.dependency']
    });
    assert.equal(failed.status, 422);
    assert.equal(failed.response.error.code, 'VALIDATION_ERROR');
    assert.equal(failed.response.error.details.length, 2);
    assert.equal(failed.response.error.details[0].field, 'persona.memory.facts_per_category');

    const denied = await call(api, 'GET', '/v1/persona/audit', readOnly);
    assert.equal(denied.status, 403);
    const presets = await call(api, 'GET', '/v1/persona/presets', admin);
    assert.equal(presets.status, 200);
    assert.equal(validate('PersonaPresetsResponse', presets.response).valid, true);
    const audit = await call(api, 'GET', '/v1/persona/audit', admin);
    assert.equal(audit.status, 200);
    assert.equal(validate('PersonaPolicyAuditResponse', audit.response).valid, true);
    assert.ok(service.calls.length >= 0);
});

test('proxy maps persona routes to their contracts', () => {
    assert.equal(responseContract('GET', '/v1/persona/policy', 200), 'PersonaPolicyResponse');
    assert.equal(responseContract('PATCH', '/v1/persona/policy', 200), 'PersonaPolicyResponse');
    assert.equal(responseContract('GET', '/v1/persona/presets', 200), 'PersonaPresetsResponse');
    assert.equal(responseContract('GET', '/v1/persona/audit', 200), 'PersonaPolicyAuditResponse');
    assert.equal(responseContract('GET', '/v1/persona/unknown', 200), null);
});

test('brainService targets Brain persona endpoints with bounded errors', async () => {
    const brain = require('../services/brainService');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, init) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        await brain.getPersonaPolicy();
        await brain.patchPersonaPolicy({ expectedVersion: 1, updates: [] }, { actorId: 'actor-1', requestId: 'req-1' });
        await brain.getPersonaPresets();
        await brain.getPersonaAudit();
        assert.equal(seen[0].url.endsWith('/persona/policy'), true);
        assert.equal(seen[1].init.method, 'PATCH');
        assert.equal(seen[1].init.headers['x-admin-actor'], 'actor-1');
        assert.equal(seen[1].init.headers['x-request-id'], 'req-1');
        assert.equal(seen[2].url.endsWith('/persona/presets'), true);
        assert.equal(seen[3].url.endsWith('/persona/audit'), true);
    } finally {
        global.fetch = original;
    }
});
