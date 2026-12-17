process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { validate } = require('@sdk-bot/contracts');
const {
    SUPPORTED_KEYS,
    MIN_PRESENCE_CLEANUP_INTERVAL_MS,
    MAX_AUDIT_ITEMS,
    getConfig,
    getEffectiveSnapshot,
    getConfigValue,
    patchConfig,
    getAuditLog,
    _reset,
    _getEffective,
} = require('../services/configRegistry');
const { poolStats } = require('../services/aiQueue');
const { getAdaptiveDebounceMs } = require('../services/pipeline');
const { splitIntoHumanBubbles } = require('../services/humanSim');
const { resolveCleanupIntervalMs } = require('../handlers/messageHandler');
const { createSessionApi } = require('../services/sessionApi');
const { sendError } = require('../lib/httpBoundary');

const adminActor = { id: randomUUID(), capabilities: ['admin:write'] };
const readOnlyActor = { id: randomUUID(), capabilities: ['conversations:read'] };
const ctx = () => ({ actorId: adminActor.id, requestId: randomUUID() });

test.beforeEach(() => { _reset(); });

test('GET /config publishes authoritative constraints without exposing environment values as defaults', () => {
    const items = getConfig().items;
    const probability = items.find(item => item.key === 'GATEWAY_AFK_PROB');
    assert.equal(probability.defaultValue, 0.05);
    assert.equal(probability.min, 0);
    assert.equal(probability.max, 1);
    assert.equal(items.find(item => item.key === 'GATEWAY_BUBBLE_MAX_CHARS').integer, true);
    assert.deepEqual(items.find(item => item.key === 'GATEWAY_PRELOAD_SOURCE').enum, ['baileys', 'brain']);
    assert.equal(validate('ConfigResponse', getConfig()).valid, true);
    for (const def of SUPPORTED_KEYS) {
        const item = items.find(entry => entry.key === def.key);
        assert.equal(item.defaultValue, def.default);
        assert.equal(item.min, def.min);
        assert.equal(item.max, def.max);
        assert.ok(item.label && item.description && item.kind && item.group);
    }
    assert.equal(items.find(item => item.key === 'GATEWAY_AFK_MIN_MS').atMostKey, 'GATEWAY_AFK_MAX_MS');
    assert.equal(validate('ConfigResponse', {
        configVersion: 1,
        items: [{ key: 'GATEWAY_AFK_PROB', value: 0.05, source: 'default', restartRequired: false }],
    }).valid, true);
});

test('GET /config returns the 54 supported keys with source and version', () => {
    const config = getConfig();
    assert.equal(config.configVersion, 1);
    // La lista blanca real es 54 claves GATEWAY_*/STT_*, no 57.
    assert.equal(SUPPORTED_KEYS.length, 54);
    assert.equal(config.items.length, 54);
    for (const item of config.items) {
        assert.ok(item.key.startsWith('GATEWAY_') || item.key.startsWith('STT_'));
        assert.ok(['env', 'runtime', 'tuning', 'default'].includes(item.source));
        assert.equal(typeof item.restartRequired, 'boolean');
    }
});

test('config and audit responses satisfy the shared v1 contracts', () => {
    const initial = validate('ConfigResponse', getConfig());
    assert.equal(initial.valid, true, JSON.stringify(initial.errors));

    const patched = validate('ConfigResponse', patchConfig({
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }],
    }, ctx()));
    assert.equal(patched.valid, true, JSON.stringify(patched.errors));

    const audit = validate('ConfigAuditResponse', getAuditLog());
    assert.equal(audit.valid, true, JSON.stringify(audit.errors));
});

test('P8: las claves antes restartRequired ahora aplican en caliente y sin pendingRestart', () => {
    const formerlyRestarted = [
        'GATEWAY_AI_MAX_CONCURRENCY',
        'GATEWAY_PRELOAD_ENABLED', 'GATEWAY_PRELOAD_TTL_MS', 'GATEWAY_PRELOAD_ONLY_DIRECT',
        'GATEWAY_PRELOAD_SOURCE', 'GATEWAY_PRELOAD_MAX_MESSAGES', 'GATEWAY_PRELOAD_MAX_TOKENS',
        'GATEWAY_PRELOAD_MAX_PER_CHAT', 'GATEWAY_PRELOAD_CHAT_TTL_MS', 'GATEWAY_PRELOAD_CLEANUP_MS',
        'GATEWAY_QR_TTL_MS', 'GATEWAY_PAIRING_CODE_TTL_MS', 'GATEWAY_PAIRING_CODE_TIMEOUT_MS',
        'STT_TIMEOUT_MS', 'STT_MAX_SECONDS', 'STT_MAX_UPLOAD_BYTES'
    ];
    for (const key of formerlyRestarted) {
        const item = getConfig().items.find(entry => entry.key === key);
        assert.equal(item.restartRequired, false, key);
        assert.equal(item.pendingRestart, false, key);
    }
});

test('P8: getConfigValue y el pool de IA reflejan un PATCH en runtime sin reiniciar', () => {
    patchConfig({
        expectedVersion: 1,
        updates: [
            { key: 'STT_TIMEOUT_MS', value: 12345 },
            { key: 'GATEWAY_AI_MAX_CONCURRENCY', value: 7 }
        ]
    }, ctx());
    assert.equal(getConfigValue('STT_TIMEOUT_MS', 60000), 12345);
    assert.equal(poolStats().max, 7);
    assert.equal(getConfigValue('GATEWAY_CLAVE_INEXISTENTE', 'respaldo'), 'respaldo');
});

test('PATCH /config updates runtime values and increments version', () => {
    const result = patchConfig({
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }],
    }, ctx());

    assert.equal(result.configVersion, 2);
    const afk = result.items.find(i => i.key === 'GATEWAY_AFK_PROB');
    assert.equal(afk.value, 0.5);
    assert.equal(afk.source, 'runtime');
});

test('PATCH /config with wrong expectedVersion returns 409', () => {
    assert.throws(() => {
        patchConfig({
            expectedVersion: 999,
            updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }],
        }, ctx());
    }, (err) => err.code === 'VERSION_CONFLICT');
});

test('PATCH /config with unknown key returns error', () => {
    assert.throws(() => {
        patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_UNKNOWN_KEY', value: 1 }],
        }, ctx());
    }, /UNKNOWN_KEY/);
});

test('PATCH /config with invalid value returns error', () => {
    assert.throws(() => {
        patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_AFK_PROB', value: 'not-a-number' }],
        }, ctx());
    }, /INVALID_VALUE/);
});

test('PATCH /config with value below minimum returns error', () => {
    assert.throws(() => {
        patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_AI_MAX_CONCURRENCY', value: 0 }],
        }, ctx());
    }, /VALUE_TOO_LOW/);
});

test('U4: counts, enum and repeated keys are validated atomically', () => {
    for (const updates of [
        [{ key: 'GATEWAY_BUBBLE_MAX_CHARS', value: 1.5 }],
        [{ key: 'GATEWAY_PRELOAD_SOURCE', value: 'otro' }],
        [{ key: 'GATEWAY_AFK_PROB', value: 0.2 }, { key: 'GATEWAY_AFK_PROB', value: 0.3 }],
    ]) {
        assert.throws(() => patchConfig({ expectedVersion: 1, updates }, ctx()));
        assert.equal(getConfig().configVersion, 1);
        assert.deepEqual(getAuditLog().items, []);
    }
});

test('U4: projected min/max pairs are validated before any update', () => {
    const before = getEffectiveSnapshot();
    assert.throws(() => patchConfig({
        expectedVersion: 1,
        updates: [
            { key: 'GATEWAY_AFK_PROB', value: 0.42 },
            { key: 'GATEWAY_AFK_MIN_MS', value: 20000 },
            { key: 'GATEWAY_AFK_MAX_MS', value: 10000 },
        ],
    }, ctx()), /INVALID_RANGE/);
    assert.equal(getConfig().configVersion, 1);
    assert.deepEqual(getAuditLog().items, []);
    assert.equal(getEffectiveSnapshot().GATEWAY_AFK_PROB, before.GATEWAY_AFK_PROB);
    const result = patchConfig({
        expectedVersion: 1,
        updates: [
            { key: 'GATEWAY_AFK_MIN_MS', value: 10000 },
            { key: 'GATEWAY_AFK_MAX_MS', value: 20000 },
        ],
    }, ctx());
    assert.equal(result.configVersion, 2);
});

test('U4: range validation respects environment precedence and rejects one-sided invalid changes', () => {
    const key = 'GATEWAY_AFK_MAX_MS';
    const previous = process.env[key];
    process.env[key] = '10000';
    try {
        assert.throws(() => patchConfig({
            expectedVersion: 1,
            updates: [
                { key: 'GATEWAY_AFK_MIN_MS', value: 20000 },
                { key, value: 30000 },
            ],
        }, ctx()), /INVALID_RANGE/);
        assert.equal(getConfig().configVersion, 1);
        assert.deepEqual(getAuditLog().items, []);
        const result = patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_AFK_MIN_MS', value: 5000 }],
        }, ctx());
        assert.equal(result.configVersion, 2);
    } finally {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
    }
});

test('audit log is bounded to the 500 most recent entries required by the contract', () => {
    const total = MAX_AUDIT_ITEMS + 5;
    for (let index = 0; index < total; index += 1) {
        patchConfig({
            expectedVersion: index + 1,
            updates: [{ key: 'GATEWAY_AFK_PROB', value: index % 2 === 0 ? 0.1 : 0.2 }],
        }, { actorId: adminActor.id, requestId: `req-${index}` });
    }
    const audit = getAuditLog();
    assert.equal(audit.items.length, MAX_AUDIT_ITEMS);
    assert.equal(audit.items[0].requestId, 'req-5');
    assert.equal(audit.items[MAX_AUDIT_ITEMS - 1].requestId, `req-${total - 1}`);
    assert.equal(validate('ConfigAuditResponse', audit).valid, true);
});

test('GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: unsafe values rejected, minimum accepted', () => {
    assert.equal(MIN_PRESENCE_CLEANUP_INTERVAL_MS, 1000);
    const def = SUPPORTED_KEYS.find(k => k.key === 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS');
    assert.equal(def.min, MIN_PRESENCE_CLEANUP_INTERVAL_MS);

    for (const value of [0, -1, 999]) {
        assert.throws(() => patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS', value }],
        }, ctx()), /VALUE_TOO_LOW/, `debe rechazar ${value}`);
    }

    const ok = patchConfig({
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS', value: MIN_PRESENCE_CLEANUP_INTERVAL_MS }],
    }, ctx());
    const item = ok.items.find(i => i.key === 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS');
    assert.equal(item.value, 1000);
    assert.equal(item.source, 'runtime');
});

test('U5: reset removes runtime overrides, restores the effective value and audits reset', () => {
    const original = getConfig().items.find(entry => entry.key === 'GATEWAY_AFK_PROB').value;
    patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }] }, ctx());
    const result = patchConfig({ expectedVersion: 2, resetKeys: ['GATEWAY_AFK_PROB'] }, ctx());
    assert.equal(result.configVersion, 3);
    const item = result.items.find(entry => entry.key === 'GATEWAY_AFK_PROB');
    assert.equal(item.value, original);
    assert.notEqual(item.source, 'runtime');
    const audit = getAuditLog().items.at(-1);
    assert.equal(audit.action, 'reset');
    assert.equal(audit.oldValue, 0.5);
    assert.equal(audit.newValue, original);
    assert.equal(validate('ConfigResponse', result).valid, true);
    const repeated = patchConfig({ expectedVersion: 3, resetKeys: ['GATEWAY_AFK_PROB'] }, ctx());
    assert.equal(repeated.configVersion, 3);
    assert.equal(getAuditLog().items.length, 2);
});

test('U5: reset rejects unknown, duplicate and overlapping keys atomically', () => {
    patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.5 }] }, ctx());
    for (const input of [
        { expectedVersion: 2, resetKeys: ['GATEWAY_FAKE'] },
        { expectedVersion: 2, resetKeys: ['GATEWAY_AFK_PROB', 'GATEWAY_AFK_PROB'] },
        { expectedVersion: 2, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.2 }], resetKeys: ['GATEWAY_AFK_PROB'] },
    ]) {
        assert.throws(() => patchConfig(input, ctx()));
        assert.equal(getConfig().configVersion, 2);
        assert.equal(getAuditLog().items.length, 1);
    }
});

test('U5: reset respects environment precedence and reports the override', () => {
    process.env.GATEWAY_AFK_PROB = '0.9';
    try {
        const noOverride = patchConfig({ expectedVersion: 1, resetKeys: ['GATEWAY_AFK_PROB'] }, ctx());
        assert.equal(noOverride.configVersion, 1);
        assert.equal(noOverride.items.find(entry => entry.key === 'GATEWAY_AFK_PROB').value, 0.9);
        patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.2 }] }, ctx());
        const reset = patchConfig({ expectedVersion: 2, resetKeys: ['GATEWAY_AFK_PROB', 'GATEWAY_BUSY_PROB'] }, ctx());
        assert.equal(reset.configVersion, 3);
        assert.ok(reset.envOverrides.some(entry => entry.key === 'GATEWAY_AFK_PROB'));
        assert.equal(reset.items.find(entry => entry.key === 'GATEWAY_AFK_PROB').value, 0.9);
    } finally {
        delete process.env.GATEWAY_AFK_PROB;
    }
});

test('PATCH /config is idempotent: no version bump and no duplicate audit', () => {
    const request = { expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.3 }] };
    const r1 = patchConfig(request, ctx());
    assert.equal(r1.configVersion, 2);
    const r2 = patchConfig({ expectedVersion: 2, updates: request.updates }, ctx());
    assert.equal(r2.configVersion, 2);
    assert.equal(getAuditLog().items.length, 1);
});

test('audit log records changes', () => {
    patchConfig({
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.7 }],
    }, { actorId: adminActor.id, requestId: 'req-1' });

    const audit = getAuditLog();
    assert.equal(audit.items.length, 1);
    assert.equal(audit.items[0].key, 'GATEWAY_AFK_PROB');
    assert.equal(audit.items[0].newValue, 0.7);
    assert.equal(audit.items[0].actorId, adminActor.id);
});

test('numeric and string keys absent from .env.tuning fall back to the default', () => {
    // Estas claves no existen en .env.tuning: antes, tuningStr(key,'') devolvía
    // '' y se parseaba como 0 (numérico) o '' (string) con source 'tuning'.
    SUPPORTED_KEYS.push(
        { key: 'GATEWAY_TEST_ABSENT_NUM', type: 'number', default: 7, restartRequired: false, min: 0 },
        { key: 'GATEWAY_TEST_ABSENT_STR', type: 'string', default: 'por-defecto', restartRequired: false },
    );
    try {
        assert.deepStrictEqual(_getEffective('GATEWAY_TEST_ABSENT_NUM'), { value: 7, source: 'default' });
        assert.deepStrictEqual(_getEffective('GATEWAY_TEST_ABSENT_STR'), { value: 'por-defecto', source: 'default' });
    } finally {
        SUPPORTED_KEYS.pop();
        SUPPORTED_KEYS.pop();
    }
});

test('full precedence: process.env > runtime > tuning > default', () => {
    SUPPORTED_KEYS.push({ key: 'GATEWAY_TEST_PRECEDENCE', type: 'number', default: 1, restartRequired: false, min: 0 });
    try {
        // 4. default (clave ausente en .env.tuning)
        assert.deepStrictEqual(_getEffective('GATEWAY_TEST_PRECEDENCE'), { value: 1, source: 'default' });
        // 3. tuning — GATEWAY_AFK_PROB=0.03 en .env.tuning, default 0.05
        assert.deepStrictEqual(_getEffective('GATEWAY_AFK_PROB'), { value: 0.03, source: 'tuning' });
        // 2. runtime
        patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_TEST_PRECEDENCE', value: 2 }] }, ctx());
        assert.deepStrictEqual(_getEffective('GATEWAY_TEST_PRECEDENCE'), { value: 2, source: 'runtime' });
        // 1. env gana sobre runtime
        process.env.GATEWAY_TEST_PRECEDENCE = '42';
        assert.deepStrictEqual(_getEffective('GATEWAY_TEST_PRECEDENCE'), { value: 42, source: 'env' });
    } finally {
        delete process.env.GATEWAY_TEST_PRECEDENCE;
        SUPPORTED_KEYS.pop();
    }
});

test('getEffectiveSnapshot is frozen and keeps the values captured for a job', () => {
    const snap = getEffectiveSnapshot();
    assert.ok(Object.isFrozen(snap));
    const before = snap.GATEWAY_AFK_PROB;
    patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.9 }] }, ctx());
    assert.equal(snap.GATEWAY_AFK_PROB, before);
    assert.equal(getEffectiveSnapshot().GATEWAY_AFK_PROB, 0.9);
});

test('PATCH signals when process.env overrides the patched key', () => {
    process.env.GATEWAY_AFK_PROB = '0.7';
    try {
        const result = patchConfig({
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.9 }],
        }, ctx());
        assert.deepStrictEqual(result.envOverrides, [
            { key: 'GATEWAY_AFK_PROB', value: 0.7, source: 'env' },
        ]);
        const afk = result.items.find(i => i.key === 'GATEWAY_AFK_PROB');
        assert.equal(afk.source, 'env');
        assert.equal(afk.value, 0.7);
    } finally {
        delete process.env.GATEWAY_AFK_PROB;
    }
});

// ---------------------------------------------------------------------------
// Consumidores reales: PATCH cambia el comportamiento sin reiniciar
// ---------------------------------------------------------------------------

test('PATCH changes pipeline debounce for the next job without restart', () => {
    // .env.tuning: AFK_PROB=0.03, BUSY_PROB=0.10 -> roll 0.5 cae en normal corto.
    assert.ok(getAdaptiveDebounceMs(['hola'], () => 0.5) >= 5000);
    patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_AFK_PROB', value: 1 }] }, ctx());
    // Con AFK_PROB=1 el mismo roll entra en AFK (180000..240000 ms).
    assert.equal(getAdaptiveDebounceMs(['hola'], () => 0.5), 210000);
});

test('PATCH changes humanSim bubbles for the next job without restart', () => {
    const texto = 'Párrafo uno.\n\nPárrafo dos.';
    assert.equal(splitIntoHumanBubbles(texto).length, 1);
    patchConfig({ expectedVersion: 1, updates: [{ key: 'GATEWAY_BUBBLE_MAX_CHARS', value: 10 }] }, ctx());
    assert.equal(splitIntoHumanBubbles(texto).length, 2);
});

test('cleanup timer clamps unsafe values coming from process.env', () => {
    assert.equal(resolveCleanupIntervalMs({}), 600000);
    assert.equal(resolveCleanupIntervalMs({ GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: 0 }), 1000);
    assert.equal(resolveCleanupIntervalMs({ GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: 250 }), 1000);
    assert.equal(resolveCleanupIntervalMs({ GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: 1000 }), 1000);
    assert.equal(resolveCleanupIntervalMs({ GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS: 600000 }), 600000);

    process.env.GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS = '0';
    try {
        assert.equal(getEffectiveSnapshot().GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS, 0);
        assert.equal(resolveCleanupIntervalMs(getEffectiveSnapshot()), 1000);
    } finally {
        delete process.env.GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS;
    }
});

// ---------------------------------------------------------------------------
// Integration tests via sessionApi
// ---------------------------------------------------------------------------

function makeRoute() {
    return createSessionApi(
        () => ({ globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }),
        { snapshot: async () => ({ dataEpoch: 'x', seq: '1' }) },
    );
}

async function callRoute(route, method, pathname, actor, body) {
    const req = { method, url: pathname, headers: {} };
    let status = 200;
    let respBody;
    const res = { writeHead(v) { status = v; }, end(v) { respBody = JSON.parse(v); } };
    try {
        const payload = typeof body === 'string' ? Buffer.from(body) : Buffer.from(JSON.stringify(body ?? {}));
        await route(req, res, { actor, requestId: randomUUID() }, pathname, payload);
    } catch (e) {
        status = e.status || 500;
        sendError(res, e, randomUUID());
    }
    return { status, body: respBody };
}

test('INTEGRATION: GET /v1/config returns config with admin:write', async () => {
    const route = makeRoute();
    const { status, body } = await callRoute(route, 'GET', '/v1/config', adminActor);
    assert.equal(status, 200);
    assert.ok(body.items.length > 0);
    assert.equal(body.configVersion, 1);
});

test('INTEGRATION: PATCH /v1/config returns 200 with valid update', async () => {
    const route = makeRoute();
    const { status, body } = await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.8 }],
    });
    assert.equal(status, 200);
    assert.equal(body.configVersion, 2);
    assert.ok(Array.isArray(body.envOverrides));
});

test('INTEGRATION: PATCH /v1/config returns 409 on version conflict', async () => {
    const route = makeRoute();
    const { status } = await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 999,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.8 }],
    });
    assert.equal(status, 409);
});

test('INTEGRATION: PATCH /v1/config returns 422 on invalid value', async () => {
    const route = makeRoute();
    const { status } = await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 'bad' }],
    });
    assert.equal(status, 422);
});

test('INTEGRATION: range error identifies both fields in the serialized contract', async () => {
    const { status, body } = await callRoute(makeRoute(), 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [
            { key: 'GATEWAY_AFK_MIN_MS', value: 20000 },
            { key: 'GATEWAY_AFK_MAX_MS', value: 10000 },
        ],
    });
    assert.equal(status, 422);
    assert.deepEqual(body.error.details, [
        { field: 'GATEWAY_AFK_MIN_MS', reason: 'El mínimo no puede superar el máximo.' },
        { field: 'GATEWAY_AFK_MAX_MS', reason: 'El mínimo no puede superar el máximo.' },
    ]);
    assert.equal(validate('ErrorResponse', body).valid, true);
    assert.equal(getConfig().configVersion, 1);
    assert.deepEqual(getAuditLog().items, []);
});

test('INTEGRATION: per-field errors are bounded and unknown keys are not echoed', async () => {
    for (const [key, value, reason] of [
        ['GATEWAY_BUBBLE_MAX_CHARS', 1.5, 'Debe ser un número entero.'],
        ['GATEWAY_AFK_PROB', 2, 'Valor por encima del máximo.'],
        ['GATEWAY_PRELOAD_SOURCE', 'invalid', 'La opción no está permitida.'],
    ]) {
        const result = await callRoute(makeRoute(), 'PATCH', '/v1/config', adminActor, {
            expectedVersion: 1, updates: [{ key, value }],
        });
        assert.equal(result.status, 422);
        assert.deepEqual(result.body.error.details, [{ field: key, reason }]);
        assert.equal(validate('ErrorResponse', result.body).valid, true);
    }
    const unknown = 'PRIVATE_' + 'x'.repeat(200);
    const result = await callRoute(makeRoute(), 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1, updates: [{ key: unknown, value: 'secret' }],
    });
    assert.equal(result.status, 422);
    assert.equal(JSON.stringify(result.body).includes(unknown), false);
    assert.equal(JSON.stringify(result.body).includes('secret'), false);
});

test('INTEGRATION: PATCH /v1/config returns 422 on unknown key', async () => {
    const route = makeRoute();
    const { status } = await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_FAKE', value: 1 }],
    });
    assert.equal(status, 422);
});

test('INTEGRATION: PATCH /v1/config returns 422 for unsafe cleanup interval (0)', async () => {
    const route = makeRoute();
    const { status, body } = await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS', value: 0 }],
    });
    assert.equal(status, 422);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
});

test('INTEGRATION: PATCH /v1/config returns 422 on malformed JSON', async () => {
    const route = makeRoute();
    const { status, body } = await callRoute(route, 'PATCH', '/v1/config', adminActor, '{no es json');
    assert.equal(status, 422);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
});

test('INTEGRATION: config routes return 403 without admin:write', async () => {
    const route = makeRoute();
    for (const [method, pathname] of [
        ['GET', '/v1/config'],
        ['PATCH', '/v1/config'],
        ['GET', '/v1/config/audit'],
    ]) {
        const { status } = await callRoute(route, method, pathname, readOnlyActor, {
            expectedVersion: 1,
            updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.8 }],
        });
        assert.equal(status, 403, `${method} ${pathname}`);
    }
});

test('INTEGRATION: GET /v1/config/audit returns audit log', async () => {
    const route = makeRoute();
    await callRoute(route, 'PATCH', '/v1/config', adminActor, {
        expectedVersion: 1,
        updates: [{ key: 'GATEWAY_AFK_PROB', value: 0.9 }],
    });
    const { status, body } = await callRoute(route, 'GET', '/v1/config/audit', adminActor);
    assert.equal(status, 200);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].key, 'GATEWAY_AFK_PROB');
});
