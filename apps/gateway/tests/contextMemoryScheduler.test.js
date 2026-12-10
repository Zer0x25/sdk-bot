'use strict';

// F11.2: scheduler coalescido de mantenimiento de memoria contextual.
// fetch falso inyectado: sin red ni brain real.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createContextMemoryScheduler } = require('../services/contextMemoryScheduler');

const BOT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONTACT = '11111111-1111-4111-8111-111111111111';
const CONVERSATION = '33333333-3333-4333-8333-333333333333';

function msg(n, overrides = {}) {
    return {
        id: `00000000-0000-4000-8000-00000000000${n}`,
        conversationId: CONVERSATION,
        authorKind: 'customer',
        occurredAt: `2026-12-07T10:00:0${n}Z`,
        archiveSeq: String(100 + n),
        content: `mensaje ${n}`,
        ...overrides,
    };
}

function fakeFetch({ failTimes = 0, status503 = false } = {}) {
    const calls = [];
    let maintenanceAttempts = 0;
    const fetchImpl = async (url, init = {}) => {
        calls.push({ url, init });
        if (url.includes('/memory/scope')) {
            return { ok: true, status: 200, json: async () => ({ memoryEpoch: 1 }) };
        }
        if (url.includes('/memory/snapshot')) {
            return { ok: false, status: 404, json: async () => ({}) };
        }
        if (url.includes('/memory/maintenance')) {
            maintenanceAttempts += 1;
            if (status503) return { ok: false, status: 503, json: async () => ({}) };
            if (maintenanceAttempts <= failTimes) {
                return { ok: false, status: 502, json: async () => ({}) };
            }
            return { ok: true, status: 200, json: async () => ({ revision: 1, applied: true }) };
        }
        throw new Error(`unexpected url ${url}`);
    };
    return { fetchImpl, calls, attempts: () => maintenanceAttempts };
}

const silent = { info() {}, warn() {}, error() {} };

test('coalesce: varios mensajes seguidos producen una sola llamada de mantenimiento', async () => {
    const { fetchImpl, calls } = fakeFetch();
    const scheduler = createContextMemoryScheduler({
        fetchImpl, logger: silent, threshold: 8, inactivityMs: 60000, brainBase: 'http://brain.test',
    });
    scheduler.enqueue({ botId: BOT, contactId: CONTACT, messages: [msg(1), msg(2)] });
    scheduler.enqueue({ botId: BOT, contactId: CONTACT, messages: [msg(2), msg(3)] });
    assert.equal(calls.filter(c => c.url.includes('/memory/maintenance')).length, 0);
    await scheduler.flush(`${BOT}|${CONTACT}`);
    const posts = calls.filter(c => c.url.includes('/memory/maintenance'));
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].init.body);
    assert.equal(body.botId, BOT);
    assert.equal(body.contactId, CONTACT);
    assert.equal(body.baseRevision, 0);
    assert.equal(body.throughMessageId, msg(3).id);
    assert.equal(body.throughArchiveSeq, '103');
    assert.deepEqual(body.messages.map(m => m.messageId), [msg(1).id, msg(2).id, msg(3).id]);
    assert.equal(body.messages[0].archiveSeq, undefined);
    assert.match(body.idempotencyKey, /^[a-f0-9]{64}$/);
    scheduler.stop();
});

test('umbral: al alcanzar 8 elegibles dispara sin flush manual', async () => {
    const { fetchImpl, attempts } = fakeFetch();
    const scheduler = createContextMemoryScheduler({
        fetchImpl, logger: silent, threshold: 8, inactivityMs: 60000, brainBase: 'http://brain.test',
    });
    scheduler.enqueue({ botId: BOT, contactId: CONTACT, messages: [1, 2, 3, 4, 5, 6, 7, 8].map(n => msg(n)) });
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 1);
    scheduler.stop();
});

test('fallo transitorio: conserva el delta y el reintento aplica una sola vez', async () => {
    const { fetchImpl, attempts } = fakeFetch({ failTimes: 1 });
    const scheduler = createContextMemoryScheduler({
        fetchImpl, logger: silent, threshold: 100, inactivityMs: 60000, brainBase: 'http://brain.test', maxAttempts: 3,
    });
    scheduler.enqueue({ botId: BOT, contactId: CONTACT, messages: [msg(1)] });
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 1);
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 2);
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 2); // ya aplicado: sin pendientes no hay más llamadas
    scheduler.stop();
});

test('503 del brain (desactivado): descarta sin reintentos infinitos', async () => {
    const { fetchImpl, attempts } = fakeFetch({ status503: true });
    const scheduler = createContextMemoryScheduler({
        fetchImpl, logger: silent, threshold: 100, inactivityMs: 60000, brainBase: 'http://brain.test',
    });
    scheduler.enqueue({ botId: BOT, contactId: CONTACT, messages: [msg(1)] });
    await scheduler.flush(`${BOT}|${CONTACT}`);
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 1);
    scheduler.stop();
});

test('filtra autores no elegibles, sin contenido y alcances invalidos', async () => {
    const { fetchImpl, attempts } = fakeFetch();
    const scheduler = createContextMemoryScheduler({
        fetchImpl, logger: silent, threshold: 100, inactivityMs: 60000, brainBase: 'http://brain.test',
    });
    scheduler.enqueue({
        botId: BOT, contactId: CONTACT,
        messages: [
            msg(1, { authorKind: 'external_self' }),
            msg(2, { authorKind: 'unknown' }),
            msg(3, { content: '   ' }),
            msg(4, { occurredAt: 'no-es-fecha' }),
        ],
    });
    scheduler.enqueue({ botId: BOT, contactId: 'no-uuid', messages: [msg(5)] });
    await scheduler.flush(`${BOT}|${CONTACT}`);
    assert.equal(attempts(), 0);
    scheduler.stop();
});

test('emitExpiredEvidence: resuelve epoch y publica ids expirados por alcance', async () => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        calls.push({ url, init });
        if (url.includes('/memory/scope')) {
            return { ok: true, status: 200, json: async () => ({ memoryEpoch: 3 }) };
        }
        if (url.includes('/memory/expire-evidence')) {
            return { ok: true, status: 200, json: async () => ({ expired: 2 }) };
        }
        throw new Error(`unexpected url ${url}`);
    };
    const { emitExpiredEvidence } = require('../services/contextMemoryScheduler');
    const out = await emitExpiredEvidence(
        [{ accountId: BOT, contactId: CONTACT, messageIds: [msg(1).id, msg(2).id] },
         { accountId: BOT, contactId: 'no-uuid', messageIds: [msg(3).id] }],
        { fetchImpl, logger: silent, brainBase: 'http://brain.test' },
    );
    assert.deepEqual(out, { posted: 1, failed: 0 });
    const posts = calls.filter(c => c.url.includes('/memory/expire-evidence'));
    assert.equal(posts.length, 1);
    const body = JSON.parse(posts[0].init.body);
    assert.equal(body.memoryEpoch, 3);
    assert.deepEqual(body.expiredSourceMessageIds, [msg(1).id, msg(2).id]);
});

test('retention: emite expiredEvidence de cada lote y un fallo de emision no corta el sweep', async () => {
    const { startRetention } = require('../services/conversations/retention');
    const emitted = [];
    let purges = 0;
    const archive = {
        async purge() {
            purges += 1;
            if (purges === 1) {
                return { bodies: 1, remaining: false, expiredEvidence: [{ accountId: BOT, contactId: CONTACT, messageIds: [msg(1).id] }] };
            }
            return { bodies: 0, remaining: false };
        },
    };
    const retention = await startRetention(archive, () => {}, null, async (groups) => {
        emitted.push(groups);
        throw new Error('brain caido');
    });
    await retention.close();
    assert.equal(emitted.length, 1);
    assert.deepEqual(emitted[0][0].messageIds, [msg(1).id]);
});
