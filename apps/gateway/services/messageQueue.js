// @ts-check
/**
 * 📥 Cola persistente de mensajes (F4-P4).
 * Si el brain está caído (error transitorio), el mensaje del cliente se encola
 * en disco (JSONL, una línea por mensaje) para responderlo cuando el brain
 * vuelva, en vez de perderlo.
 *
 * Path: env SDK_MESSAGE_QUEUE_PATH (default gateway/queue/pending_messages.jsonl)
 * Límites: env SDK_MESSAGE_QUEUE_MAX (default 50 items) y TTL 24h.
 * Toda escritura que modifica la cola reescribe el archivo de forma atómica
 * (tmp + rename, mismo patrón que db.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cat, safeErrorLabel } = require('./logger');
const { gatewayStatePath } = require('../lib/repoPaths');

const log = cat('STORAGE');
const logError = cat('ERROR');

const QUEUE_FILE = gatewayStatePath('SDK_MESSAGE_QUEUE_PATH');
const MAX_QUEUE_ITEMS = Number(process.env.SDK_MESSAGE_QUEUE_MAX || 50);
const MAX_QUEUE_AGE_MS = 24 * 60 * 60 * 1000; // 24h: mensajes más viejos se descartan

/** @type {Array<{id: string, jid: string, text: string, metadata: Object, createdAt: number, attempts: number, controlSnapshot?: any, sourceMessageIds?: string[]}>} */
let queue = [];

/** @type {((item: any) => Promise<void>) | null} */
let flushHandler = null;   // registrado por messageHandler.js (evita dependencia circular)
/** @type {any} */
let sock = null;           // socket activo para responder (lo setea index.js)
/** @type {NodeJS.Timeout | null} */
let flushTimer = null;     // debounce del flush
let stopped = false;
/** @type {Promise<void>|null} */
let activeFlush = null;

async function stopForReset() {
    stopped = true;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    await activeFlush;
}

/**
 * @returns {string}
 */
function queueFileDir() {
    return path.dirname(QUEUE_FILE);
}

function persist() {
    fs.mkdirSync(queueFileDir(), { recursive: true });
    const tmp = `${QUEUE_FILE}.tmp`;
    fs.writeFileSync(tmp, queue.map(entry => JSON.stringify(entry)).join('\n') + (queue.length ? '\n' : ''));
    fs.renameSync(tmp, QUEUE_FILE);
}

function loadFromDisk() {
    try {
        if (!fs.existsSync(QUEUE_FILE)) return;
        const raw = fs.readFileSync(QUEUE_FILE, 'utf8');
        const now = Date.now();
        queue = raw.split('\n')
            .filter(line => line.trim())
            .map(line => {
                try { return JSON.parse(line); } catch { return null; }
            })
            .filter(Boolean)
            .filter(entry => (now - (entry.createdAt || 0)) < MAX_QUEUE_AGE_MS)
            .slice(0, MAX_QUEUE_ITEMS);
        if (queue.length > 0) {
            log.warn(`📥 [COLA] Cargados ${queue.length} mensaje(s) pendientes de la última caída del brain.`);
        }
    } catch (e) {
        logError.error(`📥 [COLA] Error al leer la cola de disco (${safeErrorLabel(e)}).`);
        queue = [];
    }
}

loadFromDisk();

/**
 * Encola un mensaje del cliente. Devuelve true si entró en la cola,
 * false si la cola está llena (el mensaje se descarta).
 * @param {{jid: string, text: string, metadata: Object, controlSnapshot?: any, sourceMessageIds?: string[]}} item
 * @returns {boolean}
 */
function enqueue(item) {
    if (stopped) return false;
    if (queue.length >= MAX_QUEUE_ITEMS) {
        logError.error(`📥 [COLA] Cola llena (${MAX_QUEUE_ITEMS}); mensaje descartado.`);
        return false;
    }
    const entry = {
        id: crypto.randomUUID(),
        jid: item.jid,
        text: item.text,
        metadata: item.metadata,
        createdAt: Date.now(),
        attempts: 0,
        ...(Array.isArray(item.sourceMessageIds) && item.sourceMessageIds.length ? { sourceMessageIds: item.sourceMessageIds } : {}),
        ...(item.controlSnapshot ? { controlSnapshot: item.controlSnapshot } : {})
    };
    queue.push(entry);
    try {
        persist();
    } catch (e) {
        logError.error(`📥 [COLA] Error al escribir la cola (${safeErrorLabel(e)}).`);
        queue.pop();
        return false;
    }
    log.warn(`📥 [COLA] Mensaje encolado (${queue.length}/${MAX_QUEUE_ITEMS}). Se responderá cuando el brain vuelva.`);
    return true;
}

/**
 * Primer mensaje pendiente sin sacarlo de la cola.
 * @returns {{id: string, jid: string, text: string, metadata: Object, createdAt: number, attempts: number} | null}
 */
function peek() {
    return !stopped && queue.length ? queue[0] : null;
}

function removeHead() {
    if (!queue.length || (stopped && !activeFlush)) return;
    queue.shift();
    try {
        persist();
    } catch (e) {
        logError.error(`📥 [COLA] Error al persistir tras desencolar (${safeErrorLabel(e)}).`);
    }
}

/** Pide persistir en disco tras modificar la cabeza (p. ej. +1 a attempts). */
function saveHead() {
    if (stopped && !activeFlush) return;
    try {
        persist();
    } catch (e) {
        logError.error(`📥 [COLA] Error al persistir la cola (${safeErrorLabel(e)}).`);
    }
}

/** Preserve only old unversioned jobs for review; versioned source IDs can resume safely. */
function invalidateLegacyReplay() {
    if (stopped) return { invalidated: 0, archivedPath: null };
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    const original = queue;
    const replayable = original.filter(entry => entry?.controlSnapshot?.conversationId
        && Array.isArray(entry.sourceMessageIds) && entry.sourceMessageIds.length > 0);
    const legacy = original.filter(entry => !replayable.includes(entry));
    const invalidated = legacy.length;
    queue = replayable;
    let archivedPath = /** @type {string|null} */ (null);
    try {
        if (legacy.length) {
            archivedPath = `${QUEUE_FILE}.legacy-${Date.now()}-${crypto.randomUUID()}.jsonl`;
            fs.writeFileSync(archivedPath, legacy.map(entry => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
        }
        persist();
    } catch (e) {
        logError.error(`📥 [COLA] No se pudo archivar la cola heredada (${safeErrorLabel(e)}).`);
        queue = original;
        if (archivedPath) { try { fs.unlinkSync(archivedPath); } catch { /* preserve the queue if archive creation failed */ } }
        archivedPath = null;
    }
    return { invalidated, archivedPath };
}

function getQueueStats() {
    const oldest = queue.reduce((min, e) => (min === 0 || e.createdAt < min ? e.createdAt : min), 0);
    return {
        pending: queue.length,
        max: MAX_QUEUE_ITEMS,
        oldestAt: oldest ? new Date(oldest).toISOString() : null
    };
}

/**
 * 🚀 Flush: proceso los mensajes encolados cuando el brain vuelve.
 * El handler lo registra messageHandler.js (tiene chatInFlight + enqueueAI).
 * @param {(item: Object) => Promise<void>} handler
 */
function setFlushHandler(handler) {
    flushHandler = handler;
}

/** @type {((channel: string) => any) | null} */
let adapterResolver = null;

function setAdapterResolver(resolver) {
    adapterResolver = resolver;
}

/**
 * Resuelve el adaptador adecuado para el JID (ej. 'telegram:...' -> TelegramAdapter).
 * Si no hay resolver registrado o no encuentra canal, hace fallback a `sock`.
 * @param {string} [jid]
 */
function resolveAdapter(jid) {
    if (jid && adapterResolver) {
        const channel = jid.includes(':') ? jid.split(':')[0] : 'whatsapp';
        const found = adapterResolver(channel);
        if (found) return found;
    }
    return sock;
}

/** index.js lo llama con el socket activo para poder responder. */
function setSock(activeSock) {
    sock = activeSock;
}

function getSock() {
    return sock;
}

/**
 * Programa el flush con debounce (no encadenar flushes si el brain sigue caído).
 */
function scheduleFlush() {
    if (stopped) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
        flushTimer = null;
        const handler = flushHandler;
        if (stopped || !handler || !sock || activeFlush) return;
        activeFlush = Promise.resolve().then(() => handler(sock))
            .catch(e => { logError.error(`📥 [COLA] Error en flush (${safeErrorLabel(e)}).`); })
            .finally(() => { activeFlush = null; });
    }, 3000);
    flushTimer.unref?.();
}

/** Para tests: estado interno y limpieza. */
function __debugState() {
    return { flushInProgress: Boolean(activeFlush), hasHandler: !!flushHandler, hasSock: !!sock };
}

function clearQueueForTest() {
    if (stopped) return;
    queue = [];
    try { persist(); } catch { /* noop */ }
}

module.exports = {
    enqueue,
    peek,
    removeHead,
    saveHead,
    invalidateLegacyReplay,
    getQueueStats,
    setFlushHandler,
    setSock,
    getSock,
    setAdapterResolver,
    resolveAdapter,
    scheduleFlush,
    stopForReset,
    __debugState,
    clearQueueForTest,
    QUEUE_FILE,
    MAX_QUEUE_ITEMS
};
