process.env.SDK_BOT_TEST = '1';
process.env.GATEWAY_READ_DELAY_MIN_MS = '0';
process.env.GATEWAY_READ_DELAY_MAX_MS = '0';
process.env.GATEWAY_READ_DELAY_JITTER_MS = '0';
process.env.GATEWAY_TYPING_MS_PER_CHAR_MIN = '0';
process.env.GATEWAY_TYPING_MS_PER_CHAR_MAX = '0';
process.env.GATEWAY_TYPING_MIN_MS = '0';
process.env.GATEWAY_TYPING_MAX_MS = '0';
process.env.GATEWAY_TYPING_JITTER_MS = '0';
process.env.GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS = '0';
process.env.GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS = '0';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Response } = globalThis;
const { withTempDbPaths } = require('./helpers/tmpPaths');
const paths = withTempDbPaths();
const { processAIChat, guardTargetId } = require('../services/brainService');
const { state } = require('../config');
const { getContactsDB } = require('../services/db');

after(() => {
    state.ADMIN_PHONE = '';
    state.ADMIN_LID = '';
    paths.restore();
});

const ADMIN_JID = 'whatsapp:999999999';

function customer(phone) {
    return {
        jid: `whatsapp:${phone}@s.whatsapp.net`,
        metadata: {
            pushName: 'Cliente Prueba', savedName: null, phoneNumber: phone, lid: null,
            country: null, language: null, bio: null, isBusiness: false
        }
    };
}

function fakeAdapter({ context = false } = {}) {
    const sent = [];
    return {
        channelName: 'whatsapp',
        accountId: null,
        sent,
        archive: context ? {
            aiContext: async input => ({
                conversationId: input.conversationId,
                contextVersion: '1',
                throughMessageId: input.throughMessageId,
                messages: []
            })
        } : null,
        sendPresenceUpdate: async () => {},
        sendMessage: async (jid, text) => {
            sent.push({ jid, text });
            return { key: { id: `m-${sent.length}` } };
        }
    };
}

function guardContext() {
    return {
        controlSnapshot: { conversationId: 'conversation-guard', contextVersion: '1', policyVersion: '1' },
        sourceMessageIds: ['source-guard'],
        isCurrent: async () => true
    };
}

function jsonResponse(value, status = 200) {
    return new Response(JSON.stringify(value), {
        status, headers: { 'content-type': 'application/json' }
    });
}

function withFetch(handler, body) {
    return async () => {
        const original = global.fetch;
        const requests = [];
        global.fetch = async (url, init) => {
            const target = String(url);
            requests.push({ url: target, body: init?.body ? JSON.parse(String(init.body)) : null });
            if (target.endsWith('/persona/policy/context')) {
                return jsonResponse({ context: { maxMessages: 300 } });
            }
            return handler(target, requests.length);
        };
        try {
            await body(requests);
        } finally {
            global.fetch = original;
        }
    };
}

test('enforce blocked handoff pauses AI, alerts admin and never sends OOC text', withFetch(
    () => jsonResponse({ detail: {
        code: 'PERSONA_GUARD_BLOCKED', verdict: 'handoff', categories: ['high_stakes'],
        rule_ids: ['HIGH-002'], handoff_required: true, generation_id: 'gen-guard-1'
    } }, 409),
    async requests => {
        state.ADMIN_PHONE = '999999999';
        state.ADMIN_LID = '';
        const { jid, metadata } = customer('15550000001');
        const adapter = fakeAdapter({ context: true });
        await processAIChat('tengo dolor en el pecho', jid, metadata, adapter, guardContext());
        const generationRequests = requests.filter(item => item.url.endsWith('/generate-reply'));
        assert.equal(generationRequests.length, 1);
        assert.equal(requests.some(item => item.url.endsWith('/invalidate-generation')), false);
        const sent = adapter.sent;
        assert.equal(sent.length, 2);
        assert.equal(sent[0].jid, ADMIN_JID);
        assert.match(sent[0].text, /GUARDIA DE PERSONA/);
        assert.match(sent[0].text, /high_stakes/);
        assert.match(sent[0].text, /Derivado a humano/);
        assert.equal(sent[1].jid, jid);
        assert.match(sent[1].text, /asesor humano/);
        assert.equal(sent.some(item => item.jid === jid && /dolor en el pecho/.test(item.text)), false);
        const record = getContactsDB()['15550000001'];
        assert.ok(record);
        assert.equal(record.estado, 'handoff');

        await processAIChat('tengo dolor en el pecho', jid, metadata, adapter, guardContext());
        const afterRetry = getContactsDB()['15550000001'];
        assert.equal(afterRetry.estado, 'handoff');
        assert.equal(afterRetry.handoffPreviousState, record.handoffPreviousState);
    }
));

test('enforce silence alerts admin, skips client message and keeps queue head removable', withFetch(
    () => jsonResponse({ detail: {
        code: 'PERSONA_GUARD_BLOCKED', verdict: 'blocked', categories: ['ai_self_disclosure'],
        rule_ids: ['AI-001'], handoff_required: false, generation_id: 'gen-guard-silence'
    } }, 409),
    async requests => {
        state.ADMIN_PHONE = '999999999';
        const { jid, metadata } = customer('15550000003');
        const adapter = fakeAdapter({ context: true });
        await processAIChat('consulta', jid, metadata, adapter, { ...guardContext(), fromQueue: true });
        assert.equal(requests.filter(item => item.url.endsWith('/generate-reply')).length, 1);
        assert.equal(adapter.sent.length, 1);
        assert.equal(adapter.sent[0].jid, ADMIN_JID);
        assert.match(adapter.sent[0].text, /Silenciado para revisión/);
        assert.equal(adapter.sent.some(item => item.jid === jid), false);
        assert.equal(getContactsDB()['15550000003'].estado, 'handoff');
    }
));

test('enforce fallback success sends the safe fallback text without handoff', withFetch(
    () => jsonResponse({
        response: 'Dame un segundo, lo reviso y te confirmo.',
        provider: 'fake',
        persona_guard: {
            verdict: 'fallback', categories: ['tool_error'], ruleIds: ['TOOL-002'], attempts: 0,
            fallbackUsed: true, handoffRequired: false, guardMode: 'enforce',
            classifier: 'off', classifierFailed: false, latencyMs: 4
        }
    }),
    async requests => {
        const { jid, metadata } = customer('15550000002');
        const adapter = fakeAdapter({ context: true });
        await processAIChat('consulta', jid, metadata, adapter, guardContext());
        assert.equal(requests.filter(item => item.url.endsWith('/generate-reply')).length, 1);
        assert.equal(adapter.sent.length, 1);
        assert.equal(adapter.sent[0].jid, jid);
        assert.equal(adapter.sent[0].text, 'Dame un segundo, lo reviso y te confirmo.');
        assert.equal(getContactsDB()['15550000002'], undefined);
    }
));

test('guardTargetId extracts exact channel targets for handoff', () => {
    assert.equal(guardTargetId('whatsapp:15551234567@s.whatsapp.net', { phoneNumber: '15551234567' }, 'whatsapp'),
        '15551234567@s.whatsapp.net');
    assert.equal(guardTargetId('telegram:-100123', {}, 'telegram'), '-100123');
});
