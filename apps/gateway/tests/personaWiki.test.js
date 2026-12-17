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
const accountId = '11111111-1111-4111-8111-111111111111';
const factId = randomUUID();
const proposalId = randomUUID();
const runId = randomUUID();
const contactId = randomUUID();
const now = '2026-12-17T12:00:00.000Z';

const fact = {
    factId, accountId, category: 'business', key: 'hours',
    value: { text: 'Atendemos de 9 a 18' }, status: 'active', sourceKind: 'manual',
    sourceRef: null, createdBy: admin.id, updatedBy: admin.id, approvedBy: admin.id,
    approvedAt: now, sanitized: true, validFrom: null, validUntil: null,
    createdAt: now, updatedAt: now
};
const proposal = {
    proposalId, accountId, category: 'business', key: 'delivery',
    value: { text: 'Enviamos en 24h' }, status: 'pending_review', origin: 'owner_content',
    sourceContactRef: null, sourceExcerpt: '', sanitizationClean: true, sanitizationIssues: [],
    proposedBy: admin.id, createdAt: now, reviewedBy: null, reviewedAt: null, reviewNote: null,
    approvedFactId: null
};
const run = {
    runId, trigger: 'manual', mode: 'apply', applied: true, actorId: admin.id,
    createdAt: now, finishedAt: now, retentionDays: 180, cutoff: '2026-06-20T12:00:00.000Z',
    contactFactsPruned: 1, contactSourcesPruned: 1, generalFactsPruned: 0,
    rejectedProposalsPruned: 0, scopeCount: 1,
    scopes: [{ botId: accountId, contactId, memoryEpoch: 1, facts: 1, sources: 1 }]
};

function personaService(overrides = {}) {
    const calls = [];
    return {
        calls,
        getPersonaWikiFacts: async query => { calls.push(['facts', query]); return { items: [fact], usage: { total: 1, active: 1, historical: 0, quota: 200 } }; },
        createPersonaWikiFact: async (input, meta) => { calls.push(['createFact', input, meta]); return fact; },
        retractPersonaWikiFact: async (id, input, meta) => {
            calls.push(['retractFact', id, input, meta]);
            if (id !== factId) throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'NOT_FOUND' });
            return { ...fact, status: 'retracted' };
        },
        getPersonaWikiProposals: async query => { calls.push(['proposals', query]); return { items: [proposal] }; },
        createPersonaWikiProposal: async (input, meta) => { calls.push(['createProposal', input, meta]); return proposal; },
        approvePersonaWikiProposal: async (id, input, meta) => {
            calls.push(['approveProposal', id, input, meta]);
            if (JSON.stringify(input).includes('CONFLICT')) {
                throw Object.assign(new Error('WIKI_PROPOSAL_CONFLICT'), { status: 409, code: 'WIKI_PROPOSAL_CONFLICT' });
            }
            return { proposal: { ...proposal, status: 'approved', approvedFactId: factId }, fact };
        },
        rejectPersonaWikiProposal: async (id, input, meta) => {
            calls.push(['rejectProposal', id, input, meta]);
            return { ...proposal, status: 'rejected', reviewNote: input.reason || null };
        },
        runPersonaCuration: async (input, meta) => { calls.push(['curationRun', input, meta]); return { ...run, mode: input.dryRun ? 'dry_run' : 'apply', applied: !input.dryRun }; },
        getPersonaCurationRuns: async query => { calls.push(['curationRuns', query]); return { items: [run] }; },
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

test('general wiki routes require admin:write, validate contracts and forward actor', async () => {
    const { api, service } = route();
    assert.equal((await call(api, 'GET', `/v1/persona/wiki/general?accountId=${accountId}`, readOnly)).status, 403);
    const listed = await call(api, 'GET', `/v1/persona/wiki/general?accountId=${accountId}&status=active`, admin);
    assert.equal(listed.status, 200, JSON.stringify(listed.response));
    assert.equal(validate('PersonaWikiFactsResponse', listed.response).valid, true);
    assert.deepEqual(service.calls[0], ['facts', { accountId, status: 'active' }]);
    assert.equal((await call(api, 'GET', '/v1/persona/wiki/general', admin)).status, 422);
    assert.equal((await call(api, 'GET', `/v1/persona/wiki/general?accountId=${accountId}&status=bad`, admin)).status, 422);
    assert.equal((await call(api, 'GET', `/v1/persona/wiki/general?accountId=${accountId}&other=1`, admin)).status, 422);

    const created = await call(api, 'POST', '/v1/persona/wiki/general', admin, {
        accountId, category: 'business', key: 'hours', value: { text: 'Atendemos de 9 a 18' }
    });
    assert.equal(created.status, 200, JSON.stringify(created.response));
    assert.equal(validate('PersonaWikiFact', created.response).valid, true);
    assert.equal(service.calls[1][0], 'createFact');
    assert.equal(service.calls[1][2].actorId, admin.id);
    const invalid = await call(api, 'POST', '/v1/persona/wiki/general', admin, { accountId });
    assert.equal(invalid.status, 422);
    const retracted = await call(api, 'POST', `/v1/persona/wiki/general/${factId}/retract`, admin, { accountId });
    assert.equal(retracted.status, 200, JSON.stringify(retracted.response));
    assert.equal(validate('PersonaWikiFact', retracted.response).valid, true);
    assert.equal((await call(api, 'POST', '/v1/persona/wiki/general/bad-id/retract', admin, { accountId })).status, 422);
    assert.equal((await call(api, 'POST', `/v1/persona/wiki/general/${randomUUID()}/retract`, admin, { accountId })).status, 404);
});

test('wiki proposals approve/reject preserve conflicts and audit metadata', async () => {
    const { api, service } = route();
    const listed = await call(api, 'GET', `/v1/persona/wiki/general/proposals?accountId=${accountId}`, admin);
    assert.equal(listed.status, 200, JSON.stringify(listed.response));
    assert.equal(validate('PersonaWikiProposalsResponse', listed.response).valid, true);
    assert.deepEqual(service.calls[0], ['proposals', { accountId }]);
    const created = await call(api, 'POST', '/v1/persona/wiki/general/proposals', admin, {
        accountId, category: 'business', key: 'delivery', value: { text: 'Enviamos en 24h' },
        origin: 'owner_content', sourceExcerpt: 'Nuestro envío tarda 24h'
    });
    assert.equal(created.status, 200, JSON.stringify(created.response));
    assert.equal(validate('PersonaWikiProposal', created.response).valid, true);

    const approved = await call(api, 'POST', `/v1/persona/wiki/general/proposals/${proposalId}/approve`, admin, {
        accountId, confirmSanitized: true
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.response));
    assert.equal(validate('PersonaWikiProposalReviewResult', approved.response).valid, true);
    assert.equal(service.calls[2][2].confirmSanitized, true);
    assert.equal(service.calls[2][3].actorId, admin.id);

    const conflict = await call(api, 'POST', `/v1/persona/wiki/general/proposals/${proposalId}/approve`, admin, {
        accountId, confirmSanitized: true, note: 'CONFLICT'
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.response.error.code, 'WIKI_PROPOSAL_CONFLICT');
    const rejected = await call(api, 'POST', `/v1/persona/wiki/general/proposals/${proposalId}/reject`, admin, {
        accountId, reason: 'Dato privado'
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.response));
    assert.equal(validate('PersonaWikiProposal', rejected.response).valid, true);
    assert.equal((await call(api, 'POST', `/v1/persona/wiki/general/proposals/${proposalId}/approve`, admin, { accountId })).status, 422);
});

test('curation routes validate dry-run bodies, limit and contracts', async () => {
    const { api, service } = route();
    assert.equal((await call(api, 'POST', '/v1/persona/curation/run', readOnly, { dryRun: true })).status, 403);
    const dry = await call(api, 'POST', '/v1/persona/curation/run', admin, { dryRun: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.response));
    assert.equal(validate('PersonaCurationRun', dry.response).valid, true);
    assert.equal(dry.response.mode, 'dry_run');
    assert.equal(service.calls[0][2].actorId, admin.id);
    assert.equal((await call(api, 'POST', '/v1/persona/curation/run', admin, {})).status, 422);
    const runs = await call(api, 'GET', '/v1/persona/curation/runs?limit=20', admin);
    assert.equal(runs.status, 200, JSON.stringify(runs.response));
    assert.equal(validate('PersonaCurationRunsResponse', runs.response).valid, true);
    assert.deepEqual(service.calls[1], ['curationRuns', { limit: 20 }]);
    assert.equal((await call(api, 'GET', '/v1/persona/curation/runs?limit=0', admin)).status, 422);
    assert.equal((await call(api, 'GET', '/v1/persona/curation/runs?limit=101', admin)).status, 422);
    assert.equal((await call(api, 'GET', '/v1/persona/curation/runs?other=1', admin)).status, 422);
});

test('proxy maps wiki and curation routes to their contracts', () => {
    assert.equal(responseContract('GET', '/v1/persona/wiki/general', 200), 'PersonaWikiFactsResponse');
    assert.equal(responseContract('POST', '/v1/persona/wiki/general', 200), 'PersonaWikiFact');
    assert.equal(responseContract('POST', `/v1/persona/wiki/general/${factId}/retract`, 200), 'PersonaWikiFact');
    assert.equal(responseContract('GET', '/v1/persona/wiki/general/proposals', 200), 'PersonaWikiProposalsResponse');
    assert.equal(responseContract('POST', '/v1/persona/wiki/general/proposals', 200), 'PersonaWikiProposal');
    assert.equal(responseContract('POST', `/v1/persona/wiki/general/proposals/${proposalId}/approve`, 200), 'PersonaWikiProposalReviewResult');
    assert.equal(responseContract('POST', `/v1/persona/wiki/general/proposals/${proposalId}/reject`, 200), 'PersonaWikiProposal');
    assert.equal(responseContract('POST', '/v1/persona/curation/run', 200), 'PersonaCurationRun');
    assert.equal(responseContract('GET', '/v1/persona/curation/runs', 200), 'PersonaCurationRunsResponse');
});

test('brainService targets wiki and curation endpoints with actor metadata', async () => {
    const brain = require('../services/brainService');
    const original = global.fetch;
    const seen = [];
    global.fetch = async (url, init) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const meta = { actorId: 'actor-1', requestId: 'req-1' };
    try {
        await brain.getPersonaWikiFacts({ accountId, status: 'active' });
        await brain.createPersonaWikiFact({ accountId, category: 'business', key: 'hours', value: { text: 'x' } }, meta);
        await brain.retractPersonaWikiFact(factId, { accountId }, meta);
        await brain.getPersonaWikiProposals({ accountId, status: 'pending_review' });
        await brain.createPersonaWikiProposal({ accountId, category: 'business', key: 'x', value: { text: 'x' }, origin: 'owner_content' }, meta);
        await brain.approvePersonaWikiProposal(proposalId, { accountId, confirmSanitized: true }, meta);
        await brain.rejectPersonaWikiProposal(proposalId, { accountId, reason: 'x' }, meta);
        await brain.runPersonaCuration({ dryRun: true }, meta);
        await brain.getPersonaCurationRuns({ limit: 10 });
        assert.equal(seen[0].url.endsWith(`/persona/wiki/general?accountId=${accountId}&status=active`), true);
        assert.equal(seen[1].init.method, 'POST');
        assert.equal(seen[1].init.headers['x-admin-actor'], 'actor-1');
        assert.equal(seen[2].url.endsWith(`/persona/wiki/general/${factId}/retract`), true);
        assert.equal(seen[3].url.endsWith(`/persona/wiki/general/proposals?accountId=${accountId}&status=pending_review`), true);
        assert.equal(seen[4].url.endsWith('/persona/wiki/general/proposals'), true);
        assert.equal(seen[5].url.endsWith(`/persona/wiki/general/proposals/${proposalId}/approve`), true);
        assert.equal(seen[5].init.headers['x-request-id'], 'req-1');
        assert.equal(seen[6].url.endsWith(`/persona/wiki/general/proposals/${proposalId}/reject`), true);
        assert.equal(seen[7].url.endsWith('/persona/curation/run'), true);
        assert.equal(seen[8].url.endsWith('/persona/curation/runs?limit=10'), true);
    } finally {
        global.fetch = original;
    }
});
