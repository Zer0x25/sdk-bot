// @ts-check
/* global AbortController */
/**
 * 🧠 CLIENTE DEL BRAIN (HTTP) + ORQUESTACIÓN DE RESPUESTA IA.
 *
 * Responsabilidades (una sola dirección de dependencia: gateway → brain):
 *   1. Cliente REST hacia apps/brain/main.py con timeouts y clasificación de
 *      errores 4xx (bug, no reintentar) vs 5xx/red (transitorio).
 *   2. Política de resiliencia: reintento 1x, cola en disco ante caída,
 *      alerta al admin con throttle.
 *   3. Simulación humana al entregar la respuesta (delegada a humanSim.js,
 *      funciones puras).
 * Aquí NO hay API keys de proveedores ni memoria conversacional: eso vive
 * en el proceso Python del brain.
 */
const { BRAIN_API_BASE, BRAIN_API_URL, BRAIN_API_KEY, state, registerSentMessage } = require('../config');
const { createHash, randomUUID } = require('node:crypto');
const { cat, errMsg, safeErrorLabel } = require("../services/logger");
const { getEffectiveSnapshot } = require('./configRegistry');
const { enqueue, scheduleFlush } = require("./messageQueue");
const { enqueueContextMemory } = require('./contextMemoryScheduler');
const {
    splitIntoHumanBubbles, calculateReadDelay, calculateTypingDelay, calculatePauseBetweenBubbles
} = require('./humanSim');
const log = cat("AI");
const logError = cat("ERROR");

// 🔐 S1 — Header de autenticación hacia el brain (no-op si no hay key definida)
function authHeaders(extra = {}) {
    if (BRAIN_API_KEY) extra['X-API-Key'] = BRAIN_API_KEY;
    return extra;
}

// Caché en memoria de perfiles SOUL disponibles en el brain
let cachedProfiles = null;
let cachedProfilesAt = 0;
// TTL de caché de perfiles y throttle de alertas: se leen del snapshot vigente
// al iniciar cada trabajo, no al importar el módulo.

// 📊 Métricas de llamadas a la IA para GET /status (F4-P3)
/** @type {{aiCalls: number, retries: number, lastAiAt: string|null, lastOkAt: string|null, lastErrorAt: string|null, lastErrorMsg: string|null}} */
const brainStats = {
    aiCalls: 0,
    retries: 0,
    lastAiAt: null,       // última vez que se inició una llamada
    lastOkAt: null,       // última respuesta exitosa del brain
    lastErrorAt: null,    // último error
    lastErrorMsg: null
};

/**
 * Stats de llamadas a la IA + estado de salud derivado:
 * `ok`: null (nunca se llamó), true (el último evento fue un éxito),
 * false (el último evento fue un error → brain caído/no responde).
 */
function getBrainStats() {
    const lastOk = brainStats.lastOkAt ? Date.parse(brainStats.lastOkAt) : null;
    const lastErr = brainStats.lastErrorAt ? Date.parse(brainStats.lastErrorAt) : null;
    /** @type {boolean|null} */
    let ok = null;
    if (lastOk) ok = lastErr && lastErr > lastOk ? false : true;
    return { ...brainStats, ok };
}

/**
 * 🚨 Notificar al Administrador en Self-Chat en caso de error técnico o fallo de IA
 */
async function notifyAdminError(adapter, metadata, textMessage, errorDetails) {
    if (!state.ADMIN_PHONE && !state.ADMIN_LID) {
        logError.error("⚠️ [ERROR ADMIN] No se detectó ADMIN_PHONE ni ADMIN_LID para enviar alerta de error.");
        return;
    }

    const adminJid = state.ADMIN_PHONE ? `whatsapp:${state.ADMIN_PHONE}` : `whatsapp:${state.ADMIN_LID}`;
    const displayName = metadata.savedName || metadata.pushName || 'Desconocido';
    const phone = metadata.phoneNumber || 'N/A';
    const lid = metadata.lid || 'N/A';
    const country = metadata.country || 'Desconocido';
    const targetKey = metadata.phoneNumber || metadata.lid || 'N/A';

    // Diagnóstico explícito de tipo de error para el administrador
    let errorSummary = `❌ **Error Técnico en IA:** ${errorDetails}`;
    const errStr = String(errorDetails || '').toLowerCase();

    if (errStr.includes('aborted') || errStr.includes('timeout')) {
        errorSummary = `⏳ **TIMEOUT DE IA (Tiempo de espera agotado tras 90s)**\n` +
                       `📌 *Causa:* El Gateway esperó 90 segundos a que la IA generara el texto, pero el modelo tardó demasiado (servidor saturado o respuesta sumamente extensa).\n` +
                       `🔧 *Detalle técnico:* ${errorDetails}`;
    } else if (errStr.includes('fetch failed') || errStr.includes('econnrefused')) {
        errorSummary = `🚨 **CEREBRO APAGADO / DESCONECTADO (Brain Offline)**\n` +
                       `📌 *Causa:* El servidor Python (\`apps/brain/main.py\`) no está corriendo en ${BRAIN_API_BASE}/chat.\n` +
                       `🔧 *Detalle técnico:* ${errorDetails}`;
    }

    const adminAlert = 
        `⚠️ **ALERTA DE ERROR EN CEREBRO IA**\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 **Cliente:** ${displayName}\n` +
        `📱 **Teléfono:** ${phone} | LID: ${lid}\n` +
        `🌎 **País:** ${country}\n` +
        `💬 **Mensaje del Cliente:** "${textMessage}"\n` +
        `${errorSummary}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `💡 *El bot esperó pero NO respondió al cliente.* Inicia el servidor Brain o responde manualmente. Pausar IA:\n` +
        `\`/handoff ${targetKey}\``;

    try {
        const sentAlert = await adapter.sendMessage(adminJid, adminAlert);
        registerSentMessage(sentAlert);
    } catch (err) {
        logError.error(`Error al enviar alerta a Self-Chat del Admin (${safeErrorLabel(err)}).`);
    }
}

/**
 * 🤝 Petición al brain con reintento 1x en errores TRANSITORIOS.
 * No se reintentan errores 4xx (422 de validación = bug, no transitorio).
 */
async function requestBrain(payload, jobSignal = null, endpoint = BRAIN_API_URL) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        signal: jobSignal ? AbortSignal.any([jobSignal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000),
        body: JSON.stringify(payload)
    });

    const data = /** @type {any} */ (await response.json());

    if (!response.ok) {
        // FastAPI devuelve {"detail": [...]} en 422 (validación) o un objeto
        // tipado (p. ej. PERSONA_GUARD_BLOCKED) — conservar código y detalle.
        const rawDetail = data?.detail;
        const detail = rawDetail ? JSON.stringify(rawDetail) : `HTTP ${response.status}`;
        const err = /** @type {Error & {status?: number, code?: string, detail?: any}} */ (
            new Error(`Brain rechazó la petición (${response.status}): ${detail}`));
        err.status = response.status;
        if (typeof rawDetail === 'string') err.code = rawDetail;
        else if (rawDetail && typeof rawDetail === 'object' && !Array.isArray(rawDetail)) {
            if (typeof rawDetail.code === 'string') err.code = rawDetail.code;
            err.detail = rawDetail;
        }
        throw err;
    }

    if (!data.response && data.error) {
        const err = /** @type {Error & {status?: number}} */ (new Error(data.error));
        err.status = 502; // error del proveedor de IA = transitorio, reintentar
        throw err;
    }

    return data;
}

/** Prepares operator-facing assistance without replaying, storing or sending it. */
async function requestConversationAssistance(payload) {
    const response = await fetch(`${BRAIN_API_BASE}/conversation-assist`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify(payload)
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error('AI_ASSISTANCE_RESPONSE_INVALID'); }
    if (!response.ok || data?.error) throw new Error('AI_ASSISTANCE_UNAVAILABLE');
    return data;
}

async function invalidateBrainGeneration(generationId, contextVersion) {
    try {
        await fetch(`${BRAIN_API_BASE}/invalidate-generation`, {
            method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
            signal: AbortSignal.timeout(3000),
            body: JSON.stringify({ generation_id: generationId, context_version: contextVersion })
        });
    } catch (error) {
        log.warn(`No se pudo registrar la invalidación de generación (${safeErrorLabel(error)}).`);
    }
}

function stableGenerationId(conversationId, contextVersion, sourceMessageIds) {
    const digest = createHash('sha256').update(JSON.stringify({ conversationId, contextVersion, sourceMessageIds })).digest('hex');
    return `gen_${digest}`;
}

function cancelledJob() {
    return Object.assign(new Error('La generación quedó obsoleta por un cambio de control.'), { code: 'CONTROL_JOB_CANCELLED' });
}

async function assertJobCurrent(opts) {
    if (opts.signal?.aborted) throw cancelledJob();
    if (typeof opts.isCurrent === 'function' && !await opts.isCurrent()) throw cancelledJob();
    if (state.IS_BOT_PAUSED && opts.controlSnapshot) throw cancelledJob();
}

/** @returns {Promise<void>} */
function waitForJob(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(cancelledJob()); return; }
        const onAbort = () => {
            clearTimeout(timer);
            reject(cancelledJob());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

/** @param {any} opts */
async function processAIChat(textMessage, remoteJid, metadata, adapter, opts = {}) {
    // opts.fromQueue = true cuando el mensaje viene de la cola persistente (F4-P4):
    // no re-encolar y no repetir la alerta al admin (el flush lo gestiona).
    // Nota: la precarga en presencia (Opción A) es SOLO señal de intervención;
    // NO se inyecta aquí. /chat siempre usa get_history() completo (7d/5000tok).
    brainStats.aiCalls += 1;
    brainStats.lastAiAt = new Date().toISOString();
    const sourceMessageIds = Array.isArray(opts.sourceMessageIds) ? [...new Set(opts.sourceMessageIds)] : [];
    const generationId = opts.generationId || (opts.controlSnapshot?.conversationId && sourceMessageIds.length
        ? stableGenerationId(opts.controlSnapshot.conversationId, opts.controlSnapshot.contextVersion, sourceMessageIds)
        : randomUUID());
    const explicitContext = Boolean(opts.controlSnapshot && adapter.archive && sourceMessageIds.length);
    const displayName = metadata.savedName || metadata.pushName || 'Desconocido';
    log.info('[IA] Generación iniciada.');
    
    let payload = /** @type {any} */ ({
        user_id: remoteJid,
        message: textMessage,
        bot_profile: metadata.perfil || state.CURRENT_PROFILE,
        bot_id: state.ADMIN_PHONE || state.ADMIN_LID || 'single', // F4-P2: aislamiento de memoria por bot
        saved_name: metadata.savedName,
        push_name: metadata.pushName,
        user_name: displayName,
        phone_number: metadata.phoneNumber,
        lid: metadata.lid,
        country: metadata.country,
        language: metadata.language,
        bio: metadata.bio,
        is_business: metadata.isBusiness,
        ...(opts.audio ? { audio: opts.audio } : {})
    });
    let endpoint = BRAIN_API_URL;
    let contextVersion = opts.controlSnapshot?.contextVersion || null;
    /** @type {any} */
    let memoryInput = null;

    try {
        if (opts.controlSnapshot && !explicitContext) {
            throw Object.assign(new Error('AI_CONTEXT_SOURCE_REQUIRED'), { code: 'AI_CONTEXT_SOURCE_REQUIRED' });
        }
        if (explicitContext) {
            const personaContext = await getPersonaContextPolicy();
            const contextMaxMessages = personaContext?.context?.maxMessages;
            const contextLimit = Number.isInteger(contextMaxMessages) && contextMaxMessages > 0 && contextMaxMessages <= 1000
                ? contextMaxMessages : undefined;
            const context = await adapter.archive.aiContext({
                conversationId: opts.controlSnapshot.conversationId,
                expectedContextVersion: opts.controlSnapshot.contextVersion,
                throughMessageId: sourceMessageIds[sourceMessageIds.length - 1],
                excludeMessageIds: sourceMessageIds, excludeGenerationId: generationId,
                ...(contextLimit ? { limit: contextLimit } : {})
            });
            if (!context || !context.throughMessageId) throw Object.assign(new Error('AI_CONTEXT_ANCHOR_MISSING'), { code: 'AI_CONTEXT_ANCHOR_MISSING' });
            contextVersion = context.contextVersion;
            memoryInput = (context.contactId && context.accountId) ? {
                botId: context.accountId,
                contactId: context.contactId,
                messages: context.messages.map(message => ({
                    id: message.id,
                    conversationId: context.conversationId,
                    authorKind: message.authorKind,
                    occurredAt: message.occurredAt,
                    archiveSeq: message.archiveSeq,
                    content: message.content?.type === 'text' ? message.content.text
                        : message.content?.transcript || message.content?.caption || '',
                })),
            } : null;
            payload = { ...payload, generation_id: generationId, conversation_id: context.conversationId,
                memory_bot_id: context.accountId || null, memory_contact_id: context.contactId || null,
                context_version: context.contextVersion, through_message_id: context.throughMessageId,
                context: context.messages.flatMap(message => {
                    const content = message.content;
                    const text = content.type === 'text' ? content.text : content.transcript || content.caption || '';
                    if (!text) return [];
                    return [{ role: message.authorKind === 'customer' ? 'user' : 'assistant',
                        author_kind: message.authorKind, content: text }];
                }) };
            endpoint = `${BRAIN_API_BASE}/generate-reply`;
        }
        let data;
        try {
            await assertJobCurrent(opts);
            data = await requestBrain(payload, opts.signal, endpoint);
        } catch (error) {
            if (opts.signal?.aborted || /** @type {any} */ (error)?.code === 'CONTROL_JOB_CANCELLED') throw cancelledJob();
            // ↻ Retry 1x solo en errores transitorios (red, timeout, 5xx). 4xx = bug, no reintentar.
            const err = /** @type {Error & {status?: number}} */ (error);
            if (!err.status || err.status >= 500) {
                brainStats.retries += 1;
                log.warn(`↻ Error transitorio del cerebro (${safeErrorLabel(err)}). Reintentando (1/1)...`);
                await waitForJob(1500, opts.signal);
                await assertJobCurrent(opts);
                data = await requestBrain(payload, opts.signal, endpoint);
            } else {
                throw err;
            }
        }

        await assertJobCurrent(opts);
        if (data.response) {
            brainStats.lastOkAt = new Date().toISOString();
            log.info(`[IA] Respuesta generada (${data.response.length} caracteres).`);

            // 📥 F4-P4: si había mensajes encolados y el brain volvió, procesarlos
            if (!opts.fromQueue) scheduleFlush();

            // 🧠 1. Simulación de Lectura / Pensamiento Humano (antes de teclear)
            const readDelay = calculateReadDelay(textMessage);
            log.info(`[SIMULACIÓN HUMANA] 📖 Leyendo/pensando durante ${(readDelay / 1000).toFixed(2)}s...`);
            await waitForJob(readDelay, opts.signal);
            await assertJobCurrent(opts);

            // 🧩 2. Divisón inteligente en globos (Multi-Bubble)
            const bubbles = splitIntoHumanBubbles(data.response);

            // ⌨️ 3. Secuencia de Escritura + Envío por Globo
            for (let i = 0; i < bubbles.length; i++) {
                const bubble = bubbles[i];
                const typingDelay = calculateTypingDelay(bubble);

                log.info(`[SIMULACIÓN HUMANA] ⌨️ Tecleando globo ${i + 1}/${bubbles.length} (${bubble.length} chars) durante ${(typingDelay / 1000).toFixed(2)}s...`);
                await assertJobCurrent(opts);
                await adapter.sendPresenceUpdate('composing', remoteJid);
                await waitForJob(typingDelay, opts.signal);
                await assertJobCurrent(opts);

                const sentMsg = await adapter.sendMessage(remoteJid, bubble, {
                    source: 'ai', generationId, bubbleIndex: i,
                    ...(sourceMessageIds.length ? { policy: { handledMessageIds: sourceMessageIds } } : {}),
                    idempotencyKey: `${generationId}:bubble:${i}`,
                    isCurrent: async () => !state.IS_BOT_PAUSED && !opts.signal?.aborted
                        && (!opts.isCurrent || await opts.isCurrent()) && !opts.signal?.aborted,
                    ...(opts.controlSnapshot ? { controlSnapshot: opts.controlSnapshot,
                        conversationId: opts.controlSnapshot.conversationId } : {})
                });
                registerSentMessage(sentMsg);

                // ☕ Pausa humana entre globos consecutivos
                if (i < bubbles.length - 1) {
                    await assertJobCurrent(opts);
                    await adapter.sendPresenceUpdate('paused', remoteJid).catch(() => {});
                    const pauseBetweenBubbles = calculatePauseBetweenBubbles();
                    log.info(`[SIMULACIÓN HUMANA] ☕ Pausa entre globos de ${(pauseBetweenBubbles / 1000).toFixed(2)}s...`);
                    await waitForJob(pauseBetweenBubbles, opts.signal);
                    await assertJobCurrent(opts);
                }
            }
            // 🧠 F11.2: alimentar el mantenimiento coalescido de memoria con la
            // ventana ya aceptada (nunca bloquea la respuesta entregada).
            if (memoryInput) {
                try { enqueueContextMemory(memoryInput); } catch { /* el scheduler nunca rompe el turno */ }
            }
        } else {
            logError.error('El Brain devolvió una respuesta de error.');
            if (opts.fromQueue) {
                throw new Error(data.error || "Respuesta vacía del cerebro IA");
            }
            await notifyAdminError(adapter, metadata, textMessage, data.error || "Respuesta vacía del cerebro IA");
        }
    } catch (error) {
        const caught = /** @type {Error & {status?: number; code?: string}} */ (error);
        if (opts.signal?.aborted || /** @type {any} */ (error)?.code === 'CONTROL_JOB_CANCELLED') {
            if (explicitContext && contextVersion) await invalidateBrainGeneration(generationId, contextVersion);
            log.info('[CONTROL F5] Trabajo IA cancelado; no se continúa con otros globos.');
            return;
        }
        if (caught.code === 'PERSONA_GUARD_BLOCKED') {
            log.warn('[PERSONA] Respuesta bloqueada por la guardia; no se envía texto OOC al contacto.');
            await handlePersonaGuardBlocked(caught, textMessage, remoteJid, metadata, adapter);
            return;
        }
        if (explicitContext && ['OUTBOUND_CONTROL_STALE','AI_CONTEXT_VERSION_STALE','AI_CONTEXT_ANCHOR_MISSING','GENERATION_INVALIDATED'].includes(caught.code || '')) {
            if (contextVersion) await invalidateBrainGeneration(generationId, contextVersion);
            log.info('[CONTROL F5] Generación invalidada; no se continúa con otros globos.');
            return;
        }
        if (opts.controlSnapshot && ['AI_CONTEXT_SOURCE_REQUIRED','AI_CONTEXT_ANCHOR_MISSING'].includes(caught.code || '')) {
            caught.status = 422;
        }
        brainStats.lastErrorAt = new Date().toISOString();
        brainStats.lastErrorMsg = safeErrorLabel(error);
        logError.error(`Error al conectar con el cerebro (${safeErrorLabel(error)}).`);
        if (hasOutboundAttempt(error)) {
            const detail = isAmbiguousOutbound(error) ? 'incierta' : 'fallida';
            logError.error(`Salida IA ${detail}; se suspende el replay automático de la generación.`);
            if (opts.fromQueue) throw error;
            return;
        }
        await handleBrainFailure(error, textMessage, remoteJid, metadata, adapter, opts);
        // 📥 F4-P4: en modo cola, el error debe llegar al flush (que marca el intento
        // y reintenta después). En el flujo normal, el error queda manejado aquí.
        if (opts.fromQueue) throw error;
    } finally {
        await adapter.sendPresenceUpdate('paused', remoteJid).catch(() => {});
    }
}

function isAmbiguousOutbound(error) {
    return error?.outboundState === 'delivery_unknown' || error?.outboundState === 'sending'
        || ['OUTBOUND_DELIVERY_UNKNOWN','OUTBOUND_IN_PROGRESS','OUTBOUND_CLAIM_UNCERTAIN'].includes(error?.code);
}

function hasOutboundAttempt(error) {
    return Boolean(error?.outboundIntentId || error?.outboundState);
}

// ⏱️ Alerta al admin como máximo cada 15 minutos (F4-P4: evita spam de mensajes
// "cerebro apagado" si el brain está caído mucho tiempo y llegan muchos clientes).
let lastBrainAlertAt = 0;

/**
 * 🛠️ Fallo transitorio del brain: encola el mensaje en disco (F4-P4) y avisa al
 * admin con throttle. Los 4xx (bug) NO se encolan: se avisa tal cual.
 */
function guardTargetId(remoteJid, metadata, channel) {
    const raw = String(remoteJid || '');
    if (channel === 'whatsapp') {
        const stripped = raw.startsWith('whatsapp:') ? raw.slice('whatsapp:'.length) : raw;
        return stripped || metadata?.lid || metadata?.phoneNumber || raw;
    }
    if (channel === 'telegram') {
        return raw.startsWith('telegram:') ? raw.slice('telegram:'.length) : raw;
    }
    return raw;
}

async function notifyGuardAdmin(adapter, metadata, textMessage, detail) {
    if (!state.ADMIN_PHONE && !state.ADMIN_LID) {
        logError.error('⚠️ [PERSONA] Guardia bloqueó una respuesta sin ADMIN_PHONE/LID para alertar.');
        return;
    }
    const adminJid = state.ADMIN_PHONE ? `whatsapp:${state.ADMIN_PHONE}` : `whatsapp:${state.ADMIN_LID}`;
    const displayName = metadata?.savedName || metadata?.pushName || 'Desconocido';
    const phone = metadata?.phoneNumber || 'N/A';
    const lid = metadata?.lid || 'N/A';
    const categories = Array.isArray(detail.categories) ? detail.categories.slice(0, 11).join(', ') : '—';
    const ruleIds = Array.isArray(detail.rule_ids) ? detail.rule_ids.slice(0, 12).join(', ') : '—';
    const action = detail.handoff_required === true ? 'Derivado a humano' : 'Silenciado para revisión';
    const generationId = typeof detail.generation_id === 'string' ? detail.generation_id.slice(0, 80) : '—';
    const alert =
        `🛡️ **GUARDIA DE PERSONA**\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👤 **Contacto:** ${displayName}\n` +
        `📱 **Teléfono:** ${phone} | LID: ${lid}\n` +
        `💬 **Mensaje:** "${textMessage}"\n` +
        `🚫 **Acción:** ${action}\n` +
        `🏷️ **Categorías:** ${categories || '—'}\n` +
        `🔎 **Reglas:** ${ruleIds || '—'}\n` +
        `🧾 **Generación:** ${generationId}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `La respuesta fuera de personaje no se envió al contacto.`;
    try {
        const sentAlert = await adapter.sendMessage(adminJid, alert);
        registerSentMessage(sentAlert);
    } catch (error) {
        logError.error(`Error al enviar alerta de guardia al admin (${safeErrorLabel(error)}).`);
    }
}

async function handlePersonaGuardBlocked(error, textMessage, remoteJid, metadata, adapter) {
    const detail = error?.detail && typeof error.detail === 'object'
        ? error.detail : { code: 'PERSONA_GUARD_BLOCKED' };
    const channel = adapter?.channelName || (String(remoteJid || '').startsWith('telegram:') ? 'telegram' : 'whatsapp');
    const targetId = guardTargetId(remoteJid, metadata, channel);
    const handoffRequired = detail.handoff_required === true;
    /** @type {any} */
    let handoff = null;
    try {
        const { pauseForPersonaGuard } = require('./stateService');
        handoff = await pauseForPersonaGuard(targetId, {
            channel,
            accountId: adapter?.accountId || null,
            reason: 'customer_request'
        });
        if (!handoff?.success) {
            logError.error(`No se pudo pausar la IA por guardia (${handoff?.code || 'HANDOFF_FAILED'}).`);
        }
    } catch (failure) {
        logError.error(`No se pudo pausar la IA por guardia (${safeErrorLabel(failure)}).`);
    }
    await notifyGuardAdmin(adapter, metadata, textMessage, detail);
    if (handoffRequired && handoff?.success !== false) {
        const clientNotice = ' Un momento por favor. He notificado a un asesor humano para que revise tu solicitud a la brevedad.';
        try {
            const sentNotice = await adapter.sendMessage(remoteJid, clientNotice);
            registerSentMessage(sentNotice);
        } catch (failure) {
            logError.error(`No se pudo avisar al contacto sobre el handoff (${safeErrorLabel(failure)}).`);
        }
    }
}

async function handleBrainFailure(error, textMessage, remoteJid, metadata, adapter, opts) {
    const err = /** @type {Error & {status?: number}} */ (error);
    const transitory = !err.status || err.status >= 500;
    const msg = errMsg(error);
    const now = Date.now();
    const brainAlertThrottleMs = getEffectiveSnapshot().GATEWAY_BRAIN_ALERT_THROTTLE_MS ?? 15 * 60 * 1000;

    if (opts.fromQueue) {
        // El flush reintentará o descartará según attempts; solo loguear aquí.
        return;
    }

    let queued = false;
    if (transitory) {
        // 📥 Encolar en disco: el mensaje del cliente no se pierde
        queued = enqueue({ jid: remoteJid, text: textMessage, metadata,
            ...(Array.isArray(opts.sourceMessageIds) && opts.sourceMessageIds.length ? { sourceMessageIds: opts.sourceMessageIds } : {}),
            ...(opts.controlSnapshot ? { controlSnapshot: opts.controlSnapshot } : {}) });
        scheduleFlush();
    }

    if (now - lastBrainAlertAt < brainAlertThrottleMs) {
        log.warn(`⏳ [COLA] Alerta al admin omitida (throttle 15 min). Mensaje ${queued ? 'ENCOLADO' : 'fallido'}.`);
        return;
    }
    lastBrainAlertAt = now;

    const suffix = queued
        ? '\n📥 *El mensaje del cliente quedó ENCOLADO en disco y se responderá automáticamente cuando el brain vuelva.*'
        : (transitory
            ? '\n❌ *Cola de mensajes llena — este mensaje del cliente se PERDIÓ.*'
            : '');
    await notifyAdminError(adapter, metadata, textMessage, msg + suffix);
}

async function clearAIMemory(userJid) {
    try {
        const response = await fetch(`${BRAIN_API_BASE}/reset-memory`, {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            signal: AbortSignal.timeout(5000), // comando admin: nunca colgar el handler
            body: JSON.stringify({ user_id: userJid, bot_id: state.ADMIN_PHONE || state.ADMIN_LID || 'single' })
        });
        const data = /** @type {any} */ (await response.json());
        return data && data.status === 'ok';
    } catch (e) {
        logError.error(`Error al resetear memoria en Brain (${safeErrorLabel(e)}).`);
        return false;
    }
}

/**
 * 📚 Obtener perfiles SOUL disponibles en el brain (GET /profiles)
 * Cacheado en memoria; si el brain está apagado, devuelve lista vacía
 * (el comando /perfil informará que no puede listarlos).
 */
async function getAvailableProfiles() {
    const profilesCacheTtlMs = getEffectiveSnapshot().GATEWAY_PROFILES_CACHE_TTL_MS ?? 60 * 1000;
    if (cachedProfiles && (Date.now() - cachedProfilesAt < profilesCacheTtlMs)) return cachedProfiles;
    try {
        const profilesUrl = `${BRAIN_API_BASE}/profiles`;
        const response = await fetch(profilesUrl, {
            method: 'GET',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        const data = /** @type {any} */ (await response.json());
        cachedProfiles = (data && Array.isArray(data.profiles)) ? data.profiles : [];
        cachedProfilesAt = Date.now();
        return cachedProfiles;
    } catch (e) {
        logError.error(`Error al obtener perfiles del Brain (${safeErrorLabel(e)}).`);
        return [];
    }
}

/**
 * 📄 Obtener detalle/prompt compilado de un perfil (GET /profiles/{key})
 */
async function getProfileDetail(profileKey) {
    try {
        const detailUrl = `${BRAIN_API_BASE}/profiles/${encodeURIComponent(profileKey)}`;
        const response = await fetch(detailUrl, {
            method: 'GET',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) return null;
        return await response.json();
    } catch (e) {
        logError.error(`Error al obtener detalle de perfil (${safeErrorLabel(e)}).`);
        return null;
    }
}

/**
 * 📤 Exportar el .md crudo de un perfil (GET /profiles/{key}/file)
 * Devuelve { content, filename } o null.
 */
async function exportProfileFile(profileKey) {
    try {
        const fileUrl = `${BRAIN_API_BASE}/profiles/${encodeURIComponent(profileKey)}/file`;
        const response = await fetch(fileUrl, {
            method: 'GET',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) return null;
        const content = await response.text();
        return { content, filename: `${profileKey}.md` };
    } catch (e) {
        logError.error(`Error al exportar archivo de perfil (${safeErrorLabel(e)}).`);
        return null;
    }
}

/**
 * 📥 Importar un perfil .md editado (POST /profiles/import)
 * Devuelve el JSON del brain o null.
 */
async function importProfileFile(profileKey, content) {
    try {
        const importUrl = `${BRAIN_API_BASE}/profiles/import`;
        const response = await fetch(importUrl, {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            signal: AbortSignal.timeout(5000),
            body: JSON.stringify({ key: profileKey, content })
        });
        const result = /** @type {any} */ (await response.json());
        if (result && result.success) {
            // 🔄 Invalidar caché: un perfil nuevo/modificado debe verse de inmediato
            cachedProfiles = null;
            cachedProfilesAt = 0;
        }
        return result;
    } catch (e) {
        logError.error(`Error al importar perfil al Brain (${safeErrorLabel(e)}).`);
        return null;
    }
}

/**
 * 🔄 Forzar la recarga de la carpeta profiles/ del brain (POST /profiles/reload)
 * Devuelve el JSON del brain o null.
 */
async function reloadProfiles() {
    try {
        const reloadUrl = `${BRAIN_API_BASE}/profiles/reload`;
        const response = await fetch(reloadUrl, {
            method: 'POST',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        const result = /** @type {any} */ (await response.json());
        cachedProfiles = null;
        cachedProfilesAt = 0;
        return result;
    } catch (e) {
        logError.error(`Error al recargar perfiles del Brain (${safeErrorLabel(e)}).`);
        return null;
    }
}

/**
 * 🗑️ Eliminar un perfil .md del brain (DELETE /profiles/{key})
 * Devuelve el JSON del brain o null.
 */
async function deleteProfileFile(profileKey) {
    try {
        const deleteUrl = `${BRAIN_API_BASE}/profiles/${encodeURIComponent(profileKey)}`;
        const response = await fetch(deleteUrl, {
            method: 'DELETE',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        const result = /** @type {any} */ (await response.json());
        if (result && result.success) {
            // 🔄 Invalidar caché: el perfil ya no debe verse
            cachedProfiles = null;
            cachedProfilesAt = 0;
        }
        return result;
    } catch (e) {
        logError.error(`Error al eliminar perfil del Brain (${safeErrorLabel(e)}).`);
        return null;
    }
}

/**
 * 💓 Healthcheck activo del brain (F6-P3 dashboard): el gateway sondea
 * GET /health cada BRAIN_HEALTH_INTERVAL_MS y guarda el estado real del
 * proceso. Así el panel puede mostrar Running / Stopped / Idle en vez
 * del heurístico "ok/caído/sin llamadas" que solo miraba la última respuesta.
 * - Running: health 200 OK y llamadas IA en los últimos BRAIN_IDLE_MS.
 * - Stopped: no responde / timeout / conexión rechazada.
 * - Idle: Running pero sin llamadas IA en los últimos BRAIN_IDLE_MS.
 */
const BRAIN_HEALTH_INTERVAL_MS = Number(process.env.SDK_BRAIN_HEALTH_INTERVAL_MS || 10000);
const BRAIN_HEALTH_TIMEOUT_MS = Number(process.env.SDK_BRAIN_HEALTH_TIMEOUT_MS || 4000);
const BRAIN_IDLE_MS = Number(process.env.SDK_BRAIN_IDLE_MS || process.env.SDK_BRAIN_STANDBY_MS || 5 * 60 * 1000);

/** @type {{reachable: boolean, status: string|null, checkedAt: number, health: any, lastError: string|null}} */
const brainHealth = {
    reachable: false,
    status: null,      // 'ok' del endpoint, o null si no respondió
    checkedAt: 0,
    health: null,      // payload completo de /health
    lastError: null
};

async function checkBrainHealth(signal) {
    try {
        const response = await fetch(`${BRAIN_API_BASE}/health`, {
            method: 'GET',
            headers: authHeaders(),
            signal: AbortSignal.any([AbortSignal.timeout(BRAIN_HEALTH_TIMEOUT_MS), signal].filter(Boolean))
        });
        const data = /** @type {any} */ (await response.json());
        if (signal?.aborted) return brainHealth;
        brainHealth.reachable = true;
        brainHealth.status = (data && data.status) || 'ok';
        brainHealth.health = data;
        brainHealth.lastError = null;
        brainHealth.checkedAt = Date.now();
    } catch (e) {
        if (signal?.aborted) return brainHealth;
        brainHealth.reachable = false;
        brainHealth.status = null;
        brainHealth.health = null;
        brainHealth.lastError = safeErrorLabel(e);
        brainHealth.checkedAt = Date.now();
    }
    return brainHealth;
}

/**
 * Estado derivado para el panel: Running / Stopped / Idle.
 * @returns {'Running'|'Stopped'|'Idle'}
 */
function getBrainState() {
    if (!brainHealth.reachable) return 'Stopped';
    const lastAi = brainStats.lastAiAt ? Date.parse(brainStats.lastAiAt) : null;
    if (lastAi && (Date.now() - lastAi) < BRAIN_IDLE_MS) return 'Running';
    return 'Idle';
}

function getBrainHealth() {
    return { ...brainHealth, state: getBrainState() };
}

/**
 * 📚 Precarga del historial de un chat (GET /history) para la precarga en
 * presencia (Opción A). No genera respuesta: solo devuelve el contexto que el
 * brain ya tendría vía get_history(). Devuelve [] si el brain está caído.
 * @param {string} userJid
 * @returns {Promise<Array<{role:string, content:string}>>}
 */
async function getChatHistory(userJid, opts = {}) {
    try {
        let url = `${BRAIN_API_BASE}/history?user_id=${encodeURIComponent(userJid)}&bot_id=${encodeURIComponent(state.ADMIN_PHONE || state.ADMIN_LID || 'single')}`;
        // Límites de la precarga (etapa 1, "primera página" web-like). Si no vienen,
        // el brain usa sus límites globales. Estos NO se inyectan en /chat.
        if (opts.maxMessages) url += `&max_messages=${encodeURIComponent(String(opts.maxMessages))}`;
        if (opts.maxTokens) url += `&max_tokens=${encodeURIComponent(String(opts.maxTokens))}`;
        const response = await fetch(url, {
            method: 'GET',
            headers: authHeaders(),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) return [];
        const data = /** @type {any} */ (await response.json());
        return Array.isArray(data.history) ? data.history : [];
    } catch (e) {
        logError.error(`Error al precargar historial del Brain (${safeErrorLabel(e)}).`);
        return [];
    }
}

/**
 * Arranca el sondeo periódico. No mantiene el proceso vivo (unref).
 * Llamar una vez al iniciar el gateway.
 */
function startBrainHealthWatch() {
    const controller = new AbortController();
    let stopped = false;
    let running;
    const check = () => {
        if (stopped || running) return running;
        running = checkBrainHealth(controller.signal).catch(() => {}).finally(() => { running = undefined; });
        return running;
    };
    // Sondeo inmediato para no arrancar el panel con estado desconocido.
    void check();
    const t = setInterval(() => { void check(); }, BRAIN_HEALTH_INTERVAL_MS);
    if (t.unref) t.unref();
    return async () => {
        if (stopped) return running;
        stopped = true;
        clearInterval(t);
        controller.abort();
        await running;
    };
}

// ---------------------------------------------------------------------------
// U4-IA — Configuración de proveedores. El navegador nunca habla con Brain ni
// con proveedores: todo pasa por esta frontera firmada y con admin:write.
// ---------------------------------------------------------------------------
async function aiRequest(method, path, body, timeoutMs = 10000) {
    const headers = authHeaders({ accept: 'application/json' });
    const init = { method, headers, signal: AbortSignal.timeout(timeoutMs) };
    if (body !== undefined) {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
    }
    const response = await fetch(`${BRAIN_API_BASE}${path}`, init);
    let payload;
    try { payload = await response.json(); }
    catch { payload = {}; }
    if (!response.ok) {
        const detail = payload && typeof payload.detail === 'object' ? payload.detail : {};
        const err = /** @type {Error & {status?: number, code?: string, currentVersion?: number}} */ (
            new Error(typeof detail.code === 'string' ? detail.code : 'BRAIN_AI_ERROR'));
        err.status = response.status;
        err.code = detail.code;
        err.currentVersion = detail.currentVersion;
        throw err;
    }
    return payload;
}

function getAiConfig() { return aiRequest('GET', '/ai/config'); }
function createAiProvider(provider) { return aiRequest('POST', '/ai/providers', { provider }); }
function updateAiProvider(id, updates) { return aiRequest('PATCH', `/ai/providers/${encodeURIComponent(id)}`, updates); }
function deleteAiProvider(id, expectedVersion) {
    return aiRequest('DELETE', `/ai/providers/${encodeURIComponent(id)}?expectedVersion=${expectedVersion}`);
}
function setAiRouting(expectedVersion, cascade) { return aiRequest('PUT', '/ai/routing', { expectedVersion, cascade }); }
function getAiModels(id, query = '') {
    return aiRequest('GET', `/ai/providers/${encodeURIComponent(id)}/models${query}`, undefined, 15000);
}
function refreshAiModels(id, query = '') {
    return aiRequest('POST', `/ai/providers/${encodeURIComponent(id)}/models/refresh${query}`, {}, 15000);
}
function testAiProvider(input) {
    return aiRequest('POST', '/ai/provider-test', input, input?.mode === 'models' ? 15000 : 90000);
}
function getAiAudit() { return aiRequest('GET', '/ai/audit'); }
function getAiAudioCapabilities() { return aiRequest('GET', '/ai/audio-capabilities'); }
function probeAiAudio(providerId, modelId) {
    return aiRequest('POST', `/ai/providers/${encodeURIComponent(providerId)}/audio-probe`, { modelId }, 90000);
}

// ---------------------------------------------------------------------------
// P1 — Política runtime de persona. El panel habla con el Gateway; el Brain
// conserva la autoridad y la auditoría. El Gateway solo cachea los límites de
// contexto del archivo para no consultar la política en cada turno.
// ---------------------------------------------------------------------------
async function personaRequest(method, path, body, meta = {}, timeoutMs = 10000) {
    const headers = authHeaders({ accept: 'application/json' });
    if (meta.actorId) headers['x-admin-actor'] = String(meta.actorId).slice(0, 128);
    if (meta.requestId) headers['x-request-id'] = String(meta.requestId).slice(0, 128);
    const init = { method, headers, signal: AbortSignal.timeout(timeoutMs) };
    if (body !== undefined) {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
    }
    const response = await fetch(`${BRAIN_API_BASE}${path}`, init);
    let payload;
    try { payload = await response.json(); }
    catch { payload = {}; }
    if (!response.ok) {
        const detail = payload && typeof payload.detail === 'object' ? payload.detail : {};
        const err = /** @type {Error & {status?: number, code?: string, currentVersion?: number, fields?: any[]}} */ (
            new Error(typeof detail.code === 'string' ? detail.code : 'BRAIN_PERSONA_ERROR'));
        err.status = response.status;
        err.code = detail.code;
        err.currentVersion = detail.currentVersion;
        err.fields = Array.isArray(detail.fields) ? detail.fields : undefined;
        throw err;
    }
    return payload;
}

function getPersonaPolicy() { return personaRequest('GET', '/persona/policy'); }
function patchPersonaPolicy(input, meta = {}) { return personaRequest('PATCH', '/persona/policy', input, meta); }
function getPersonaPresets() { return personaRequest('GET', '/persona/presets'); }
function getPersonaAudit() { return personaRequest('GET', '/persona/audit'); }
function testPersonaGuard(input) { return personaRequest('POST', '/persona/guard/test', input, {}, 12000); }
function getPersonaGuardEvents(params = {}) {
    const search = new URLSearchParams();
    if (params.cursor) search.set('cursor', String(params.cursor));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    const query = search.toString();
    return personaRequest('GET', `/persona/guard/events${query ? `?${query}` : ''}`);
}
function setPersonaGuardFalsePositive(eventId, input, meta = {}) {
    return personaRequest('PATCH', `/persona/guard/events/${encodeURIComponent(eventId)}`, input, meta);
}
function getPersonaStats() { return personaRequest('GET', '/persona/stats'); }
function getPersonaWikiFacts(params = {}) {
    const search = new URLSearchParams();
    if (params.accountId) search.set('accountId', String(params.accountId));
    if (params.status) search.set('status', String(params.status));
    const query = search.toString();
    return personaRequest('GET', `/persona/wiki/general${query ? `?${query}` : ''}`);
}
function createPersonaWikiFact(input, meta = {}) {
    return personaRequest('POST', '/persona/wiki/general', input, meta);
}
function retractPersonaWikiFact(factId, input, meta = {}) {
    return personaRequest('POST', `/persona/wiki/general/${encodeURIComponent(factId)}/retract`, input, meta);
}
function getPersonaWikiProposals(params = {}) {
    const search = new URLSearchParams();
    if (params.accountId) search.set('accountId', String(params.accountId));
    if (params.status) search.set('status', String(params.status));
    const query = search.toString();
    return personaRequest('GET', `/persona/wiki/general/proposals${query ? `?${query}` : ''}`);
}
function createPersonaWikiProposal(input, meta = {}) {
    return personaRequest('POST', '/persona/wiki/general/proposals', input, meta);
}
function approvePersonaWikiProposal(proposalId, input, meta = {}) {
    return personaRequest('POST', `/persona/wiki/general/proposals/${encodeURIComponent(proposalId)}/approve`,
        input, meta);
}
function rejectPersonaWikiProposal(proposalId, input, meta = {}) {
    return personaRequest('POST', `/persona/wiki/general/proposals/${encodeURIComponent(proposalId)}/reject`,
        input, meta);
}
function runPersonaCuration(input, meta = {}) {
    return personaRequest('POST', '/persona/curation/run', input, meta);
}
function getPersonaCurationRuns(params = {}) {
    const search = new URLSearchParams();
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    const query = search.toString();
    return personaRequest('GET', `/persona/curation/runs${query ? `?${query}` : ''}`);
}
function getPersonaProfiles() { return personaRequest('GET', '/persona/profiles'); }
function putPersonaProfileSidecar(profileKey, input, meta = {}) {
    return personaRequest('PUT', `/persona/profiles/${encodeURIComponent(profileKey)}/sidecar`, input, meta);
}
function rollbackPersonaProfileSidecar(profileKey, input, meta = {}) {
    return personaRequest('POST', `/persona/profiles/${encodeURIComponent(profileKey)}/sidecar/rollback`, input, meta);
}
function getPersonaContactOverrides() { return personaRequest('GET', '/persona/contact-overrides'); }
function putPersonaContactOverride(contactId, input, meta = {}) {
    return personaRequest('PUT', `/persona/contact-overrides/${encodeURIComponent(contactId)}`, input, meta);
}
function deletePersonaContactOverride(contactId, input, meta = {}) {
    return personaRequest('DELETE', `/persona/contact-overrides/${encodeURIComponent(contactId)}`, input, meta);
}
function getPersonaContactOverrideAudit() { return personaRequest('GET', '/persona/contact-overrides/audit'); }
function getPersonaAnalytics(params = {}) {
    const search = new URLSearchParams();
    if (params.days !== undefined) search.set('days', String(params.days));
    const query = search.toString();
    return personaRequest('GET', `/persona/analytics${query ? `?${query}` : ''}`);
}

const PERSONA_CONTEXT_CACHE_MS = 30_000;
const PERSONA_CONTEXT_RETRY_MS = 5_000;
/** @type {{ value: any, at: number, attemptedAt: number }} */
const personaContextCache = { value: null, at: 0, attemptedAt: 0 };

async function getPersonaContextPolicy() {
    const now = Date.now();
    if (personaContextCache.value && now - personaContextCache.at < PERSONA_CONTEXT_CACHE_MS) {
        return personaContextCache.value;
    }
    if (now - personaContextCache.attemptedAt < PERSONA_CONTEXT_RETRY_MS) {
        return personaContextCache.value;
    }
    personaContextCache.attemptedAt = now;
    try {
        const response = await fetch(`${BRAIN_API_BASE}/persona/policy/context`, {
            method: 'GET', headers: authHeaders({ accept: 'application/json' }),
            signal: AbortSignal.timeout(2000)
        });
        if (!response.ok) throw new Error('PERSONA_CONTEXT_UNAVAILABLE');
        const payload = await response.json();
        if (!payload || typeof payload !== 'object') throw new Error('PERSONA_CONTEXT_INVALID');
        personaContextCache.value = payload;
        personaContextCache.at = Date.now();
        return payload;
    } catch {
        return personaContextCache.value;
    }
}

module.exports = {
    processAIChat,
    guardTargetId,
    requestConversationAssistance,
    clearAIMemory,
    getAvailableProfiles,
    getProfileDetail,
    exportProfileFile,
    importProfileFile,
    deleteProfileFile,
    reloadProfiles,
    // Simulación humana: re-exportada por compatibilidad; fuente canónica en services/humanSim.js
    splitIntoHumanBubbles,
    calculateReadDelay,
    calculateTypingDelay,
    calculatePauseBetweenBubbles,
    getBrainStats,
    getBrainHealth,
    getBrainState,
    getChatHistory,
    startBrainHealthWatch,
    getAiConfig,
    createAiProvider,
    updateAiProvider,
    deleteAiProvider,
    setAiRouting,
    getAiModels,
    refreshAiModels,
    testAiProvider,
    getAiAudit,
    getAiAudioCapabilities,
    probeAiAudio,
    getPersonaPolicy,
    patchPersonaPolicy,
    getPersonaPresets,
    getPersonaAudit,
    testPersonaGuard,
    getPersonaGuardEvents,
    setPersonaGuardFalsePositive,
    getPersonaStats,
    getPersonaWikiFacts,
    createPersonaWikiFact,
    retractPersonaWikiFact,
    getPersonaWikiProposals,
    createPersonaWikiProposal,
    approvePersonaWikiProposal,
    rejectPersonaWikiProposal,
    runPersonaCuration,
    getPersonaCurationRuns,
    getPersonaProfiles,
    putPersonaProfileSidecar,
    rollbackPersonaProfileSidecar,
    getPersonaContactOverrides,
    putPersonaContactOverride,
    deletePersonaContactOverride,
    getPersonaContactOverrideAudit,
    getPersonaAnalytics,
    getPersonaContextPolicy,
    _resetPersonaContextCacheForTests() {
        personaContextCache.value = null;
        personaContextCache.at = 0;
        personaContextCache.attemptedAt = 0;
    }
};
