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
const contactId = '33333333-3333-4333-8333-333333333333';
const now = '2026-12-17T12:00:00.000Z';

const sidecar = {
    schemaVersion: 1,
    mode: 'persona',
    displayName: 'Lucía',
    disclosure: 'never_except_safety',
    relationship: 'Asistente personal',
    voice: { register: 'warm', brevity: 'short', emojis: 'none', notes: 'Usa voseo' },
    guard: { enabled: true, strictness: 'high', classifier: 'on_suspicion', maxRegenerations: 1, fallback: 'in_character' },
    fallbacks: { tool_error: 'Dame un momento con eso.' },
    handoff: { mode: 'owner', notifyAdmin: true }
};
const profileEntry = {
    key: 'lucia', profileName: 'Lucía', sidecar, sidecarVersion: 2, error: null,
    updatedAt: now, updatedBy: admin.id,
    history: [{ version: 1, createdAt: now, updatedBy: admin.id, sidecar: { schemaVersion: 1, mode: 'persona' } }]
};
const override = {
    contactId, guardStrictness: 'high', disclosure: 'on_direct_question',
    note: 'Cliente preferente', updatedBy: admin.id, updatedAt: now
};
const overrides = { version: 2, enabled: true, items: [override] };
const auditEntry = {
    actorId: admin.id, requestId: 'req-1', action: 'update', contactId,
    oldValue: null, newValue: { guardStrictness: 'high', disclosure: 'on_direct_question', note: 'Cliente preferente' },
    timestamp: now, version: 2
};
const analytics = {
    days: 30, from: now, to: now, total: 2, allow: 1, rewritten: 0, regenerated: 1,
    fallback: 0, handoff: 0, blocked: 0, falsePositiveReported: 0, falsePositiveRate: 0,
    latencyP50Ms: 12, latencyP95Ms: 20, classifierModel: 0, classifierDeterministic: 2,
    classifierOff: 0, classifierFailed: 0, enforced: 1, shadow: 1,
    byDay: [{
        date: '2026-12-17', total: 2, allow: 1, rewritten: 0, regenerated: 1,
        fallback: 0, handoff: 0, blocked: 0, falsePositive: 0
    }],
    byProfile: [{
        profileKey: 'lucia', total: 2, allow: 1, rewritten: 0, regenerated: 1, fallback: 0,
        handoff: 0, blocked: 0, falsePositiveReported: 0, falsePositiveRate: 0, latencyP95Ms: 20
    }],
    topCategories: [{ category: 'ai_self_disclosure', count: 1 }]
};

function personaService(extra = {}) {
    const calls = [];
    return {
        calls,
        getPersonaProfiles: async () => { calls.push(['profiles']); return { items: [profileEntry] }; },
        putPersonaProfileSidecar: async (key, input, meta) => {
            calls.push(['putSidecar', key, input, meta]);
            if (input.expectedVersion === 99) {
                throw Object.assign(new Error('VERSION_CONFLICT'), { status: 409, code: 'VERSION_CONFLICT', currentVersion: 2 });
            }
            return { ...profileEntry, sidecarVersion: input.expectedVersion + 1, sidecar: input.sidecar };
        },
        rollbackPersonaProfileSidecar: async (key, input, meta) => {
            calls.push(['rollbackSidecar', key, input, meta]);
            return { ...profileEntry, sidecarVersion: input.expectedVersion + 1 };
        },
        getPersonaContactOverrides: async () => { calls.push(['overrides']); return overrides; },
        putPersonaContactOverride: async (id, input, meta) => {
            calls.push(['putOverride', id, input, meta]);
            if (input.expectedVersion === 99) {
                throw Object.assign(new Error('VERSION_CONFLICT'), { status: 409, code: 'VERSION_CONFLICT', currentVersion: 2 });
            }
            return { ...overrides, version: input.expectedVersion + 1 };
        },
        deletePersonaContactOverride: async (id, input, meta) => {
            calls.push(['deleteOverride', id, input, meta]);
            if (id !== contactId) throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'NOT_FOUND' });
            return { version: input.expectedVersion + 1, enabled: true, items: [] };
        },
        getPersonaContactOverrideAudit: async () => { calls.push(['overrideAudit']); return { items: [auditEntry] }; },
        getPersonaAnalytics: async query => { calls.push(['analytics', query]); return { ...analytics, ...(query.days ? { days: query.days } : {}) }; },
        ...extra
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

test('profile sidecar routes require admin:write, validate contracts and forward actor', async () => {
    const { api, service } = route();
    assert.equal((await call(api, 'GET', '/v1/persona/profiles', readOnly)).status, 403);
    const listed = await call(api, 'GET', '/v1/persona/profiles', admin);
    assert.equal(listed.status, 200, JSON.stringify(listed.response));
    assert.equal(validate('PersonaProfilesResponse', listed.response).valid, true);
    assert.deepEqual(service.calls[0], ['profiles']);

    assert.equal((await call(api, 'PUT', '/v1/persona/profiles/BAD!/sidecar', admin, {
        expectedVersion: 1, sidecar
    })).status, 422);
    assert.equal((await call(api, 'PUT', '/v1/persona/profiles/lucia/sidecar', admin, {
        expectedVersion: 1, sidecar: { schemaVersion: 2 }
    })).status, 422);
    const updated = await call(api, 'PUT', '/v1/persona/profiles/lucia/sidecar', admin, {
        expectedVersion: 1, sidecar
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.response));
    assert.equal(validate('PersonaProfileEntry', updated.response).valid, true);
    assert.equal(service.calls[1][0], 'putSidecar');
    assert.equal(service.calls[1][1], 'lucia');
    assert.equal(service.calls[1][2].expectedVersion, 1);
    assert.equal(service.calls[1][3].actorId, admin.id);
    assert.ok(service.calls[1][3].requestId);

    const conflict = await call(api, 'PUT', '/v1/persona/profiles/lucia/sidecar', admin, {
        expectedVersion: 99, sidecar
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.response.error.code, 'VERSION_CONFLICT');

    const rolled = await call(api, 'POST', '/v1/persona/profiles/lucia/sidecar/rollback', admin, { expectedVersion: 2 });
    assert.equal(rolled.status, 200, JSON.stringify(rolled.response));
    assert.equal(validate('PersonaProfileEntry', rolled.response).valid, true);
    assert.equal(service.calls[3][0], 'rollbackSidecar');
    assert.equal(service.calls[3][3].actorId, admin.id);
    assert.equal((await call(api, 'POST', '/v1/persona/profiles/lucia/sidecar/rollback', admin, { expectedVersion: -1 })).status, 422);
    assert.equal((await call(api, 'GET', '/v1/persona/profiles?extra=1', admin)).status, 422);
});

test('contact override routes expose CRUD, audit and preserve conflicts', async () => {
    const { api, service } = route();
    assert.equal((await call(api, 'GET', '/v1/persona/contact-overrides', readOnly)).status, 403);
    const listed = await call(api, 'GET', '/v1/persona/contact-overrides', admin);
    assert.equal(listed.status, 200, JSON.stringify(listed.response));
    assert.equal(validate('PersonaContactOverridesResponse', listed.response).valid, true);
    assert.equal(listed.response.enabled, true);

    const audit = await call(api, 'GET', '/v1/persona/contact-overrides/audit', admin);
    assert.equal(audit.status, 200, JSON.stringify(audit.response));
    assert.equal(validate('PersonaContactOverrideAuditResponse', audit.response).valid, true);
    assert.equal(service.calls[1][0], 'overrideAudit');

    assert.equal((await call(api, 'PUT', '/v1/persona/contact-overrides/not-a-uuid', admin, {
        expectedVersion: 1, disclosure: 'on_direct_question'
    })).status, 422);
    const updated = await call(api, 'PUT', `/v1/persona/contact-overrides/${contactId}`, admin, {
        expectedVersion: 1, guardStrictness: 'high', disclosure: 'on_direct_question', note: 'Cliente preferente'
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.response));
    assert.equal(validate('PersonaContactOverridesResponse', updated.response).valid, true);
    assert.equal(service.calls[2][0], 'putOverride');
    assert.equal(service.calls[2][1], contactId);
    assert.equal(service.calls[2][2].guardStrictness, 'high');
    assert.equal(service.calls[2][3].actorId, admin.id);

    const conflict = await call(api, 'PUT', `/v1/persona/contact-overrides/${contactId}`, admin, {
        expectedVersion: 99, disclosure: 'never_except_safety'
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.response.error.code, 'VERSION_CONFLICT');

    const removed = await call(api, 'DELETE', `/v1/persona/contact-overrides/${contactId}`, admin, { expectedVersion: 2 });
    assert.equal(removed.status, 200, JSON.stringify(removed.response));
    assert.equal(validate('PersonaContactOverridesResponse', removed.response).valid, true);
    assert.equal(service.calls[4][0], 'deleteOverride');
    assert.equal(service.calls[4][1], contactId);
    assert.equal(service.calls[4][2].expectedVersion, 2);
    const missing = await call(api, 'DELETE', `/v1/persona/contact-overrides/${randomUUID()}`, admin, { expectedVersion: 2 });
    assert.equal(missing.status, 404);
    assert.equal(missing.response.error.code, 'NOT_FOUND');
    assert.equal((await call(api, 'DELETE', `/v1/persona/contact-overrides/${contactId}`, admin, {})).status, 422);
    assert.equal((await call(api, 'PUT', `/v1/persona/contact-overrides/${contactId}?x=1`, admin, { expectedVersion: 2 })).status, 422);
});

test('analytics route validates query and response contract', async () => {
    const { api, service } = route();
    assert.equal((await call(api, 'GET', '/v1/persona/analytics', readOnly)).status, 403);
    const ok = await call(api, 'GET', '/v1/persona/analytics?days=7', admin);
    assert.equal(ok.status, 200, JSON.stringify(ok.response));
    assert.equal(validate('PersonaAnalyticsResponse', ok.response).valid, true);
    assert.deepEqual(service.calls[0], ['analytics', { days: 7 }]);
    const defaults = await call(api, 'GET', '/v1/persona/analytics', admin);
    assert.equal(defaults.status, 200, JSON.stringify(defaults.response));
    assert.deepEqual(service.calls[1], ['analytics', {}]);
    for (const url of [
        '/v1/persona/analytics?days=0',
        '/v1/persona/analytics?days=91',
        '/v1/persona/analytics?days=abc',
        '/v1/persona/analytics?days=7&days=8',
        '/v1/persona/analytics?other=1'
    ]) {
        assert.equal((await call(api, 'GET', url, admin)).status, 422, url);
    }
});

test('proxy maps profile, override and analytics routes to contracts', () => {
    assert.equal(responseContract('GET', '/v1/persona/profiles', 200), 'PersonaProfilesResponse');
    assert.equal(responseContract('PUT', '/v1/persona/profiles/lucia/sidecar', 200), 'PersonaProfileEntry');
    assert.equal(responseContract('POST', '/v1/persona/profiles/lucia/sidecar/rollback', 200), 'PersonaProfileEntry');
    assert.equal(responseContract('GET', '/v1/persona/contact-overrides', 200), 'PersonaContactOverridesResponse');
    assert.equal(responseContract('GET', '/v1/persona/contact-overrides/audit', 200), 'PersonaContactOverrideAuditResponse');
    assert.equal(responseContract('PUT', `/v1/persona/contact-overrides/${contactId}`, 200), 'PersonaContactOverridesResponse');
    assert.equal(responseContract('DELETE', `/v1/persona/contact-overrides/${contactId}`, 200), 'PersonaContactOverridesResponse');
    assert.equal(responseContract('GET', '/v1/persona/analytics', 200), 'PersonaAnalyticsResponse');
    assert.equal(responseContract('PUT', '/v1/persona/profiles/lucia/sidecar', 422), 'ErrorResponse');
});

test('brainService targets profile, override and analytics endpoints with actor metadata', async () => {
    const brain = require('../services/brainService');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, init) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const meta = { actorId: 'actor-1', requestId: 'req-1' };
    try {
        await brain.getPersonaProfiles();
        await brain.putPersonaProfileSidecar('lucia', { expectedVersion: 1, sidecar }, meta);
        await brain.rollbackPersonaProfileSidecar('lucia', { expectedVersion: 2 }, meta);
        await brain.getPersonaContactOverrides();
        await brain.putPersonaContactOverride(contactId, { expectedVersion: 1, disclosure: 'on_direct_question' }, meta);
        await brain.deletePersonaContactOverride(contactId, { expectedVersion: 2 }, meta);
        await brain.getPersonaContactOverrideAudit();
        await brain.getPersonaAnalytics({ days: 7 });
        assert.equal(seen[0].url.endsWith('/persona/profiles'), true);
        assert.equal(seen[1].url.endsWith('/persona/profiles/lucia/sidecar'), true);
        assert.equal(seen[1].init.method, 'PUT');
        assert.equal(seen[1].init.headers['x-admin-actor'], 'actor-1');
        assert.equal(seen[1].init.headers['x-request-id'], 'req-1');
        assert.equal(seen[2].url.endsWith('/persona/profiles/lucia/sidecar/rollback'), true);
        assert.equal(seen[2].init.method, 'POST');
        assert.equal(seen[3].url.endsWith('/persona/contact-overrides'), true);
        assert.equal(seen[4].url.endsWith(`/persona/contact-overrides/${contactId}`), true);
        assert.equal(seen[4].init.method, 'PUT');
        assert.equal(seen[5].url.endsWith(`/persona/contact-overrides/${contactId}`), true);
        assert.equal(seen[5].init.method, 'DELETE');
        assert.equal(seen[5].init.headers['x-request-id'], 'req-1');
        assert.equal(seen[6].url.endsWith('/persona/contact-overrides/audit'), true);
        assert.equal(seen[7].url.endsWith('/persona/analytics?days=7'), true);
    } finally {
        global.fetch = original;
    }
});
