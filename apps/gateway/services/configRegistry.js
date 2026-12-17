// @ts-check
/**
 * U4a — Registro de configuración del Gateway.
 *
 * Expone los tunables de forma validada, versionada y auditable.
 * Precedencia: process.env > runtime > .env.tuning > defaults.
 *
 * Solo 48 claves de lista blanca (GATEWAY_* / STT_*). Nunca secretos (API keys).
 * Los cambios en runtime aplican a trabajos nuevos: cada consumidor toma un
 * snapshot inmutable con getEffectiveSnapshot() al iniciar su trabajo y lo
 * conserva durante todo ese trabajo, o lee el valor puntual con
 * getConfigValue() en cada uso. Las claves marcadas restartRequired se leen
 * solo al arrancar (hoy ninguna del registro); su diferencia contra el snapshot de
 * arranque se publica como pendingRestart para guiar el reinicio en la UI.
 */

const { str: tuningStr } = require('../tuning');
const configStore = require('./configStore');
const configCatalog = require('../../../packages/contracts/config-catalog.json');

// Un intervalo de limpieza de 0 (o de pocos ms) reprograma setTimeout en un
// bucle caliente que recorre todas las presencias y buffers sin descanso.
// 1 s es el mínimo que evita la saturación y permite ajustes agresivos.
const MIN_PRESENCE_CLEANUP_INTERVAL_MS = 1000;

// Los contadores no admiten fracciones; las probabilidades y duraciones
// conservan su semántica numérica anterior.
const INTEGER_KEYS = new Set([
    'GATEWAY_NORMAL_SHORT_MAX_LEN', 'GATEWAY_BUBBLE_MAX_CHARS',
    'GATEWAY_AI_MAX_CONCURRENCY', 'GATEWAY_PRELOAD_MAX_MESSAGES',
    'GATEWAY_PRELOAD_MAX_TOKENS', 'GATEWAY_PRELOAD_MAX_PER_CHAT',
    'GATEWAY_ADMIN_CMD_MAX_PER_MIN', 'STT_MAX_SECONDS', 'STT_MAX_UPLOAD_BYTES',
]);

const ORDERED_PAIRS = [
    ['GATEWAY_AFK_MIN_MS', 'GATEWAY_AFK_MAX_MS'],
    ['GATEWAY_BUSY_MIN_MS', 'GATEWAY_BUSY_MAX_MS'],
    ['GATEWAY_NORMAL_SHORT_MIN_MS', 'GATEWAY_NORMAL_SHORT_MAX_MS'],
    ['GATEWAY_NORMAL_LONG_MIN_MS', 'GATEWAY_NORMAL_LONG_MAX_MS'],
    ['GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS', 'GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS'],
    ['GATEWAY_READ_DELAY_MIN_MS', 'GATEWAY_READ_DELAY_MAX_MS'],
    ['GATEWAY_TYPING_MS_PER_CHAR_MIN', 'GATEWAY_TYPING_MS_PER_CHAR_MAX'],
    ['GATEWAY_TYPING_MIN_MS', 'GATEWAY_TYPING_MAX_MS'],
];

// El contrato compartido ConfigAuditResponse limita la respuesta a 500 items.
const MAX_AUDIT_ITEMS = 500;

// ---------------------------------------------------------------------------
// Lista blanca de claves soportadas con sus metadatos.
// ---------------------------------------------------------------------------
/** @type {Array<{key: string, type: 'number'|'boolean'|'string', default: any, restartRequired: boolean, min?: number, max?: number}>} */
const SUPPORTED_KEYS = [
    // Human simulation — pipeline
    { key: 'GATEWAY_AFK_PROB', type: 'number', default: 0.05, restartRequired: false, min: 0, max: 1 },
    { key: 'GATEWAY_AFK_MIN_MS', type: 'number', default: 180000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_AFK_MAX_MS', type: 'number', default: 240000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BUSY_PROB', type: 'number', default: 0.12, restartRequired: false, min: 0, max: 1 },
    { key: 'GATEWAY_BUSY_MIN_MS', type: 'number', default: 60000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BUSY_MAX_MS', type: 'number', default: 120000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_NORMAL_SHORT_MIN_MS', type: 'number', default: 5000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_NORMAL_SHORT_MAX_MS', type: 'number', default: 7000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_NORMAL_SHORT_MAX_LEN', type: 'number', default: 20, restartRequired: false, min: 1 },
    { key: 'GATEWAY_NORMAL_LONG_MIN_MS', type: 'number', default: 7500, restartRequired: false, min: 0 },
    { key: 'GATEWAY_NORMAL_LONG_MAX_MS', type: 'number', default: 12000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BUBBLE_MAX_CHARS', type: 'number', default: 220, restartRequired: false, min: 1 },
    { key: 'GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS', type: 'number', default: 1000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS', type: 'number', default: 2200, restartRequired: false, min: 0 },
    // Read/typing delays
    { key: 'GATEWAY_READ_DELAY_MIN_MS', type: 'number', default: 1000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_READ_DELAY_MAX_MS', type: 'number', default: 3000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_READ_DELAY_JITTER_MS', type: 'number', default: 600, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_MS_PER_CHAR_MIN', type: 'number', default: 100, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_MS_PER_CHAR_MAX', type: 'number', default: 135, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_MIN_MS', type: 'number', default: 1500, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_MAX_MS', type: 'number', default: 16000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_JITTER_MS', type: 'number', default: 1000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TYPING_TTL_MS', type: 'number', default: 5000, restartRequired: false, min: 0 },
    // AI concurrency
    { key: 'GATEWAY_AI_MAX_CONCURRENCY', type: 'number', default: 3, restartRequired: false, min: 1 },
    // Preload
    { key: 'GATEWAY_PRELOAD_ENABLED', type: 'boolean', default: false, restartRequired: false },
    { key: 'GATEWAY_PRELOAD_TTL_MS', type: 'number', default: 180000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PRELOAD_ONLY_DIRECT', type: 'boolean', default: true, restartRequired: false },
    { key: 'GATEWAY_PRELOAD_SOURCE', type: 'string', default: 'baileys', restartRequired: false },
    { key: 'GATEWAY_PRELOAD_MAX_MESSAGES', type: 'number', default: 25, restartRequired: false, min: 1 },
    { key: 'GATEWAY_PRELOAD_MAX_TOKENS', type: 'number', default: 0, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PRELOAD_MAX_PER_CHAT', type: 'number', default: 200, restartRequired: false, min: 1 },
    { key: 'GATEWAY_PRELOAD_CHAT_TTL_MS', type: 'number', default: 1800000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PRELOAD_CLEANUP_MS', type: 'number', default: 600000, restartRequired: false, min: 0 },
    // Presence / buffer
    { key: 'GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS', type: 'number', default: 600000, restartRequired: false, min: MIN_PRESENCE_CLEANUP_INTERVAL_MS },
    { key: 'GATEWAY_PRESENCE_MAX_AGE_MS', type: 'number', default: 900000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BUFFER_MAX_AGE_MS', type: 'number', default: 900000, restartRequired: false, min: 0 },
    // /seguir — seguimiento de presencia (services/presenceTracker.js)
    { key: 'GATEWAY_PRESENCE_TRACK_MAX', type: 'number', default: 20, restartRequired: false, min: 1 },
    { key: 'GATEWAY_PRESENCE_TRACK_DIGEST_MS', type: 'number', default: 86400000, restartRequired: false, min: 60000 },
    { key: 'GATEWAY_PRESENCE_TRACK_TTL_MS', type: 'number', default: 604800000, restartRequired: false, min: 60000 },
    { key: 'GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS', type: 'number', default: 21600000, restartRequired: false, min: 60000 },
    { key: 'GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS', type: 'number', default: 120000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PRESENCE_TRACK_BURSTS_TAIL', type: 'number', default: 400, restartRequired: false, min: 10 },
    // QR / pairing
    { key: 'GATEWAY_QR_TTL_MS', type: 'number', default: 140000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PAIRING_CODE_TTL_MS', type: 'number', default: 180000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PAIRING_CODE_TIMEOUT_MS', type: 'number', default: 20000, restartRequired: false, min: 0 },
    // Admin / misc
    { key: 'GATEWAY_ADMIN_CMD_MAX_PER_MIN', type: 'number', default: 20, restartRequired: false, min: 1 },
    { key: 'GATEWAY_SAVE_DELAY_MS', type: 'number', default: 2000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_TTL_ENRICHMENT_MS', type: 'number', default: 86400000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_PROFILES_CACHE_TTL_MS', type: 'number', default: 60000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BRAIN_ALERT_THROTTLE_MS', type: 'number', default: 900000, restartRequired: false, min: 0 },
    { key: 'GATEWAY_BROADCAST_CONFIRMATION_TTL_MS', type: 'number', default: 60000, restartRequired: false, min: 0 },
    // STT
    { key: 'STT_TIMEOUT_MS', type: 'number', default: 60000, restartRequired: false, min: 0 },
    { key: 'STT_MAX_SECONDS', type: 'number', default: 120, restartRequired: false, min: 1 },
    { key: 'STT_MAX_UPLOAD_BYTES', type: 'number', default: 5242880, restartRequired: false, min: 1 },
];

// ---------------------------------------------------------------------------
// Estado interno: runtime overrides + version + auditoría.
// ---------------------------------------------------------------------------
/** @type {Map<string, {value: any, actorId: string, timestamp: string}>} */
const _runtime = new Map();
const _persisted = configStore.load();
for (const [key, value] of Object.entries(_persisted.overrides)) {
    if (SUPPORTED_KEYS.some(def => def.key === key)) _runtime.set(key, { value, actorId: 'store', timestamp: _persisted.audit.at(-1)?.timestamp ?? new Date().toISOString() });
}
let _configVersion = _persisted.configVersion;
/** @type {Array<{actorId: string, action: string, key: string, oldValue: any, newValue: any, timestamp: string, requestId: string}>} */
const _auditLog = _persisted.audit.slice(-MAX_AUDIT_ITEMS);

// Valores efectivos con los que arrancó este proceso (incluye overrides
// persistidos). Una clave restartRequired cuyo valor efectivo difiera de este
// snapshot está guardada pero aún no aplicada: pendingRestart.
const _bootValues = {};
for (const def of SUPPORTED_KEYS) _bootValues[def.key] = _getEffective(def.key).value;

function _persist() {
    configStore.save({
        configVersion: _configVersion,
        overrides: Object.fromEntries([..._runtime].map(([key, entry]) => [key, entry.value])),
        audit: _auditLog,
    });
}

// ---------------------------------------------------------------------------
// Lectura de valores
// ---------------------------------------------------------------------------

function _readTuning(key) {
    // Returns undefined when the key is absent from .env.tuning (sentinel),
    // so _getEffective falls through to the default instead of ''→0.
    const val = tuningStr(key, '');
    return val === '' ? undefined : val;
}

function _parseValue(key, rawValue) {
    const def = SUPPORTED_KEYS.find(k => k.key === key);
    if (!def) return undefined;
    if (def.type === 'number') {
        const n = Number(rawValue);
        return Number.isFinite(n) ? n : undefined;
    }
    if (def.type === 'boolean') {
        if (rawValue === 'true' || rawValue === '1') return true;
        if (rawValue === 'false' || rawValue === '0') return false;
        return undefined;
    }
    return String(rawValue);
}

function _getEffective(key) {
    const def = SUPPORTED_KEYS.find(k => k.key === key);
    if (!def) return { value: undefined, source: 'default' };

    // 1. process.env
    if (process.env[key] !== undefined) {
        const parsed = _parseValue(key, process.env[key]);
        if (parsed !== undefined) return { value: parsed, source: 'env' };
    }
    // 2. runtime
    const rt = _runtime.get(key);
    if (rt) {
        return { value: rt.value, source: 'runtime' };
    }
    // 3. .env.tuning
    const tuning = _readTuning(key);
    if (tuning !== undefined) {
        const parsed = _parseValue(key, tuning);
        if (parsed !== undefined) return { value: parsed, source: 'tuning' };
    }
    // 4. default
    return { value: def.default, source: 'default' };
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

class ConfigValidationError extends Error {
    /** @param {string} code @param {string[]} fields */
    constructor(code, fields) {
        super(code);
        this.fields = fields;
    }
}

/**
 * GET /api/v1/config — devuelve todas las claves soportadas con valor efectivo y origen.
 */
function getConfig() {
    const items = SUPPORTED_KEYS.map(def => {
        const { value, source } = _getEffective(def.key);
        const pair = ORDERED_PAIRS.find(([min]) => min === def.key);
        return {
            key: def.key,
            value,
            source,
            restartRequired: def.restartRequired,
            pendingRestart: def.restartRequired && !Object.is(value, _bootValues[def.key]),
            ...configCatalog[def.key],
            defaultValue: def.default,
            ...(def.min === undefined ? {} : { min: def.min }),
            ...(def.max === undefined ? {} : { max: def.max }),
            ...(INTEGER_KEYS.has(def.key) ? { integer: true } : {}),
            ...(pair ? { atMostKey: pair[1] } : {}),
            ...(def.key === 'GATEWAY_PRELOAD_SOURCE' ? { enum: ['baileys', 'brain'] } : {}),
        };
    });
    return {
        items,
        configVersion: _configVersion,
    };
}

/**
 * Snapshot inmutable de la config efectiva para un trabajo nuevo.
 * Los consumidores deben llamar esto al iniciar cada trabajo, no al importar el módulo.
 * @returns {Record<string, any>}
 */
function getEffectiveSnapshot() {
    const snap = {};
    for (const def of SUPPORTED_KEYS) {
        snap[def.key] = _getEffective(def.key).value;
    }
    return Object.freeze(snap);
}

/**
 * Valor efectivo puntual de una clave soportada, leído en cada llamada.
 * Los consumidores continuos (colas, TTLs, topes) deben usar esto en vez de
 * constantes capturadas al importar el módulo, para que un PATCH en runtime
 * aplique sin reiniciar.
 * @param {string} key
 * @param {any} [fallback]
 * @returns {any}
 */
function getConfigValue(key, fallback) {
    if (!SUPPORTED_KEYS.some(def => def.key === key)) return fallback;
    const { value } = _getEffective(key);
    return value === undefined ? fallback : value;
}

/**
 * PATCH /api/v1/config — actualiza claves en runtime.
 * La respuesta incluye `envOverrides`: claves parcheadas que process.env
 * anula por precedencia, para que el cliente sepa que el cambio no surte efecto.
 * @param {{expectedVersion: number, updates?: Array<{key: string, value: any}>, resetKeys?: string[]}} input
 * @param {{actorId: string, requestId: string}} ctx
 */
function patchConfig(input, ctx) {
    if (!input || typeof input !== 'object') throw new Error('INVALID_BODY');
    if (!Number.isSafeInteger(input.expectedVersion)) throw new Error('INVALID_VERSION');
    if (input.updates !== undefined && !Array.isArray(input.updates)) throw new Error('INVALID_UPDATES');
    if (input.resetKeys !== undefined && !Array.isArray(input.resetKeys)) throw new Error('INVALID_UPDATES');
    const updateList = input.updates ?? [];
    const resetList = input.resetKeys ?? [];
    if (updateList.length === 0 && resetList.length === 0) throw new Error('INVALID_UPDATES');
    if (updateList.length > 100 || resetList.length > 100) throw new Error('INVALID_UPDATES');

    if (input.expectedVersion !== _configVersion) {
        const err = /** @type {any} */ (new Error('VERSION_CONFLICT'));
        err.code = 'VERSION_CONFLICT';
        err.currentVersion = _configVersion;
        throw err;
    }

    // Validate all updates first (atomic).
    const validated = [];
    const seen = new Set();
    for (const update of updateList) {
        if (!update || typeof update.key !== 'string') throw new Error('INVALID_KEY');
        if (seen.has(update.key)) throw new ConfigValidationError('DUPLICATE_KEY', SUPPORTED_KEYS.some(k => k.key === update.key) ? [update.key] : []);
        seen.add(update.key);
        const def = SUPPORTED_KEYS.find(k => k.key === update.key);
        if (!def) throw new ConfigValidationError('UNKNOWN_KEY', []);
        const parsed = _parseValue(update.key, String(update.value));
        if (parsed === undefined) throw new ConfigValidationError('INVALID_VALUE', [def.key]);
        if (def.min !== undefined && typeof parsed === 'number' && parsed < def.min) throw new ConfigValidationError('VALUE_TOO_LOW', [def.key]);
        if (def.max !== undefined && typeof parsed === 'number' && parsed > def.max) throw new ConfigValidationError('VALUE_TOO_HIGH', [def.key]);
        if (INTEGER_KEYS.has(update.key) && !Number.isSafeInteger(parsed)) throw new ConfigValidationError('INVALID_INTEGER', [def.key]);
        if (update.key === 'GATEWAY_PRELOAD_SOURCE' && parsed !== 'baileys' && parsed !== 'brain') throw new ConfigValidationError('INVALID_ENUM', [def.key]);
        validated.push({ key: update.key, value: parsed, def });
    }

    const resetDefs = [];
    const resetSeen = new Set();
    for (const key of resetList) {
        if (typeof key !== 'string') throw new ConfigValidationError('INVALID_KEY', []);
        if (resetSeen.has(key) || seen.has(key)) throw new ConfigValidationError('DUPLICATE_KEY', SUPPORTED_KEYS.some(k => k.key === key) ? [key] : []);
        resetSeen.add(key);
        const def = SUPPORTED_KEYS.find(k => k.key === key);
        if (!def) throw new ConfigValidationError('UNKNOWN_KEY', []);
        resetDefs.push(def);
    }

    // Comprobar el estado efectivo proyectado, no solo los valores del PATCH:
    // una variable de entorno válida tiene prioridad incluso sobre el override.
    const proposed = new Map(validated.map(({ key, value }) => [key, value]));
    for (const [minKey, maxKey] of ORDERED_PAIRS) {
        if (!proposed.has(minKey) && !proposed.has(maxKey)) continue;
        const projected = key => {
            const effective = _getEffective(key);
            return effective.source === 'env' || !proposed.has(key) ? effective.value : proposed.get(key);
        };
        if (projected(minKey) > projected(maxKey)) throw new ConfigValidationError('INVALID_RANGE', [minKey, maxKey]);
    }

    // Apply only changed values (idempotency: no version bump / audit for identical).
    let changed = false;
    for (const { key, value } of validated) {
        const old = _runtime.get(key)?.value ?? _getEffective(key).value;
        if (old === value) continue;
        _runtime.set(key, { value, actorId: ctx.actorId, timestamp: new Date().toISOString() });
        _auditLog.push({
            actorId: ctx.actorId,
            action: 'update',
            key,
            oldValue: old,
            newValue: value,
            timestamp: new Date().toISOString(),
            requestId: ctx.requestId,
        });
        changed = true;
    }

    // Restaurar elimina solo el override en memoria; el valor efectivo pasa a
    // ser el de entorno, .env.tuning o el predeterminado. Se audita como reset.
    for (const def of resetDefs) {
        if (!_runtime.has(def.key)) continue;
        const old = _getEffective(def.key).value;
        _runtime.delete(def.key);
        const next = _getEffective(def.key).value;
        _auditLog.push({
            actorId: ctx.actorId,
            action: 'reset',
            key: def.key,
            oldValue: old,
            newValue: next,
            timestamp: new Date().toISOString(),
            requestId: ctx.requestId,
        });
        changed = true;
    }

    if (changed) { _configVersion += 1; _persist(); }

    // process.env gana sobre runtime: avisamos de las claves cuyo cambio quedó
    // anulado para que la UI pueda mostrar la señal en vez de un falso éxito.
    const envOverrides = [
        ...validated.filter(({ key }) => process.env[key] !== undefined),
        ...resetDefs.filter(def => process.env[def.key] !== undefined),
    ].map(({ key }) => ({ key, value: _parseValue(key, process.env[key]), source: 'env' }));

    return { ...getConfig(), envOverrides };
}

/**
 * GET /api/v1/config/audit — devuelve las últimas 500 entradas (maxItems del
 * contrato compartido), ordenadas de antigua a reciente.
 */
function getAuditLog() {
    return { items: _auditLog.slice(-MAX_AUDIT_ITEMS) };
}

/**
 * Reset runtime overrides (para tests).
 */
function _reset() {
    _runtime.clear();
    _configVersion = 1;
    _auditLog.length = 0;
    for (const def of SUPPORTED_KEYS) _bootValues[def.key] = _getEffective(def.key).value;
}

module.exports = {
    ConfigValidationError,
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
};
