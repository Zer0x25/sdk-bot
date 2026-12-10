'use strict';

// @ts-check
/**
 * Scheduler coalescido de mantenimiento de memoria contextual (F11.2).
 *
 * Acumula mensajes elegibles por alcance (bot, contacto) y dispara UNA
 * llamada a POST /memory/maintenance del brain al alcanzar el umbral
 * (8 mensajes) o al cerrar la inactividad. Nunca bloquea el trabajo que
 * lo alimenta: un fallo deja el delta en cola con reintentos acotados y,
 * si se agotan, se descarta con log (la capa 1 sigue viva).
 *
 * El delta es idempotente por clave derivada del alcance + ultimo mensaje.
 */

const { createHash } = require('node:crypto');

const ELIGIBLE_AUTHORS = new Set(['customer', 'ai', 'operator']);
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function normalizeMessage(message) {
    if (!message || typeof message.id !== 'string' || !UUID_RE.test(message.id)) return null;
    if (!ELIGIBLE_AUTHORS.has(message.authorKind)) return null;
    if (typeof message.occurredAt !== 'string' || !TIMESTAMP_RE.test(message.occurredAt)) return null;
    if (typeof message.conversationId !== 'string' || !UUID_RE.test(message.conversationId)) return null;
    const content = typeof message.content === 'string' ? message.content.trim().slice(0, 4000) : '';
    if (!content) return null;
    const archiveSeq = typeof message.archiveSeq === 'string' && /^(0|[1-9][0-9]*)$/.test(message.archiveSeq)
        ? message.archiveSeq : null;
    return {
        ...(archiveSeq ? { archiveSeq } : {}),
        messageId: message.id,
        conversationId: message.conversationId,
        occurredAt: message.occurredAt,
        authorKind: message.authorKind,
        content,
    };
}

function createContextMemoryScheduler(options = {}) {
    const fetchImpl = options.fetchImpl || fetch;
    const brainBase = (options.brainBase || process.env.BRAIN_API_BASE || 'http://127.0.0.1:5100').replace(/\/$/, '');
    const headers = options.headers || {};
    const logger = options.logger || console;
    const threshold = options.threshold ?? 8;
    const inactivityMs = options.inactivityMs ?? 20000;
    const maxAttempts = options.maxAttempts ?? 3;
    const timeoutMs = options.timeoutMs ?? 90000;
    const enabled = process.env.SDK_CONTEXT_MEMORY_ENABLED !== '0';

    const scopes = new Map();

    function scopeFor(botId, contactId) {
        const id = `${botId}|${contactId}`;
        let scope = scopes.get(id);
        if (!scope) {
            scope = { id, botId, contactId, pending: new Map(), timer: null, attempts: 0, revision: null, flushing: null };
            scopes.set(id, scope);
        }
        return scope;
    }

    function schedule(scope) {
        if (scope.timer) clearTimeout(scope.timer);
        scope.timer = setTimeout(() => {
            scope.timer = null;
            flush(scope.id).catch(() => {});
        }, inactivityMs);
        if (typeof scope.timer.unref === 'function') scope.timer.unref();
    }

    async function brainJson(pathname, init) {
        return fetchImpl(`${brainBase}${pathname}`, {
            ...init,
            headers: { 'content-type': 'application/json', ...headers },
            signal: AbortSignal.timeout(timeoutMs),
        });
    }

    async function resolveAnchor(scope) {
        let epoch = 1;
        let revision = scope.revision ?? 0;
        try {
            const scopeRes = await brainJson(
                `/memory/scope?botId=${encodeURIComponent(scope.botId)}&contactId=${encodeURIComponent(scope.contactId)}`
            );
            if (scopeRes.ok) {
                const state = await scopeRes.json();
                if (Number.isInteger(state.memoryEpoch)) epoch = state.memoryEpoch;
            }
        } catch { /* sin ancla: epoch 1 / revision en memoria */ }
        if (scope.revision === null) {
            try {
                const snapRes = await brainJson(
                    `/memory/snapshot?botId=${encodeURIComponent(scope.botId)}&contactId=${encodeURIComponent(scope.contactId)}&epoch=${epoch}`
                );
                revision = snapRes.ok ? ((await snapRes.json()).revision ?? 0) : 0;
            } catch {
                revision = 0;
            }
        }
        return { epoch, revision };
    }

    async function doFlush(scope) {
        if (scope.pending.size === 0) return;
        const messages = [...scope.pending.values()]
            .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.messageId.localeCompare(b.messageId))
            .slice(0, 32);
        const { epoch, revision } = await resolveAnchor(scope);
        const through = messages[messages.length - 1];
        const idempotencyKey = createHash('sha256')
            .update(`${scope.botId}|${scope.contactId}|${epoch}|${through.messageId}|${messages.length}`)
            .digest('hex');
        let response;
        try {
            response = await brainJson('/memory/maintenance', {
                method: 'POST',
                body: JSON.stringify({
                    botId: scope.botId,
                    contactId: scope.contactId,
                    memoryEpoch: epoch,
                    baseRevision: revision,
                    idempotencyKey,
                    messages: messages.map(({ messageId, conversationId, occurredAt, authorKind, content }) =>
                        ({ messageId, conversationId, occurredAt, authorKind, content })),
                    throughMessageId: through.messageId,
                    throughArchiveSeq: through.archiveSeq || '0',
                }),
            });
        } catch (error) {
            return fail(scope, `network: ${error?.message || error}`);
        }
        if (!response.ok) {
            if (response.status === 503) return drop(scope, 'brain context disabled (503)');
            return fail(scope, `brain status ${response.status}`);
        }
        const result = await response.json().catch(() => null);
        for (const message of messages) scope.pending.delete(message.messageId);
        scope.attempts = 0;
        if (result && Number.isInteger(result.revision)) scope.revision = result.revision;
        logger.info?.(`[MEMORIA] mantenimiento aplicado scope=${scope.id} revision=${scope.revision ?? '?'} mensajes=${messages.length}`);
        if (scope.pending.size > 0) schedule(scope);
    }

    function fail(scope, reason) {
        scope.attempts += 1;
        if (scope.attempts >= maxAttempts) return drop(scope, reason);
        logger.warn?.(`[MEMORIA] mantenimiento fallo (${reason}); reintento ${scope.attempts}/${maxAttempts} scope=${scope.id}`);
        schedule(scope);
    }

    function drop(scope, reason) {
        const dropped = scope.pending.size;
        scope.pending.clear();
        scope.attempts = 0;
        if (scope.timer) { clearTimeout(scope.timer); scope.timer = null; }
        logger.error?.(`[MEMORIA] mantenimiento descartado (${reason}); delta perdido=${dropped} scope=${scope.id}`);
    }

    function flush(id) {
        const scope = scopes.get(id);
        if (!scope || !enabled || scope.pending.size === 0) return Promise.resolve();
        if (scope.flushing) return scope.flushing;
        if (scope.timer) { clearTimeout(scope.timer); scope.timer = null; }
        scope.flushing = doFlush(scope).finally(() => { scope.flushing = null; });
        return scope.flushing;
    }

    /**
     * Declara fuentes expiradas al brain (F11.3): resuelve el epoch vigente
     * por alcance y publica los ids en lotes de 500. Nunca lanza: un fallo
     * solo deja la evidencia como `available` hasta la próxima purga.
     * @param {Array<{accountId: string, contactId: string, messageIds: string[]}>} groups
     */
    async function emitExpired(groups) {
        let posted = 0;
        let failed = 0;
        for (const group of Array.isArray(groups) ? groups : []) {
            const { accountId, contactId, messageIds } = group || {};
            if (typeof accountId !== 'string' || !accountId
                || typeof contactId !== 'string' || !UUID_RE.test(contactId)
                || !Array.isArray(messageIds) || messageIds.length === 0) continue;
            try {
                const scopeRes = await brainJson(
                    `/memory/scope?botId=${encodeURIComponent(accountId)}&contactId=${encodeURIComponent(contactId)}`
                );
                const epoch = scopeRes.ok ? (await scopeRes.json()).memoryEpoch : null;
                if (!Number.isInteger(epoch)) { failed += 1; continue; }
                for (let i = 0; i < messageIds.length; i += 500) {
                    const res = await brainJson('/memory/expire-evidence', {
                        method: 'POST',
                        body: JSON.stringify({
                            botId: accountId,
                            contactId,
                            memoryEpoch: epoch,
                            expiredSourceMessageIds: messageIds.slice(i, i + 500),
                        }),
                    });
                    if (res.ok) posted += 1; else failed += 1;
                }
            } catch {
                failed += 1;
            }
        }
        if (posted || failed) {
            logger.info?.(`[MEMORIA] evidencia expirada emitida grupos_ok=${posted} grupos_fallidos=${failed}`);
        }
        return { posted, failed };
    }

    function enqueue(input = {}) {
        if (!enabled) return;
        const { botId, contactId, messages } = input;
        if (typeof botId !== 'string' || !botId || typeof contactId !== 'string' || !UUID_RE.test(contactId)) return;
        if (!Array.isArray(messages) || messages.length === 0) return;
        const scope = scopeFor(botId, contactId);
        let added = 0;
        for (const raw of messages) {
            const normalized = normalizeMessage(raw);
            if (!normalized || scope.pending.has(normalized.messageId)) continue;
            scope.pending.set(normalized.messageId, normalized);
            added += 1;
        }
        if (added === 0) return;
        if (scope.pending.size >= threshold) {
            flush(scope.id).catch(() => {});
        } else {
            schedule(scope);
        }
    }

    function stop() {
        for (const scope of scopes.values()) {
            if (scope.timer) clearTimeout(scope.timer);
        }
        scopes.clear();
    }

    return { enqueue, flush, emitExpired, stop, _scopes: scopes };
}

let shared = null;

function emitExpiredEvidence(groups, options = {}) {
    const scheduler = createContextMemoryScheduler({ timeoutMs: 10000, ...options });
    return scheduler.emitExpired(groups);
}

function enqueueContextMemory(input) {
    if (!shared) shared = createContextMemoryScheduler();
    shared.enqueue(input);
}

module.exports = { createContextMemoryScheduler, enqueueContextMemory, emitExpiredEvidence, normalizeMessage };
