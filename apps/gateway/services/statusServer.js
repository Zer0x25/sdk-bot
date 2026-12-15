// @ts-check
/**
 * 📊 Servidor de métricas local del gateway (F4-P3).
 * HTTP mínimo en 127.0.0.1 (nunca expuesto a la red):
 *   GET /status  → JSON completo con estado, contadores y métricas de runtime
 *   GET /health  → {"status":"ok", uptime} para healthchecks simples
 * Puerto: env STATUS_PORT (default 5300, rango dev misc 5300-5399). Para la futura dashboard.
 */
const http = require('http');
const { state, counters } = require('../config');
const { getContactsDB, getSettingsDB } = require('./db');
const { getBrainStats, getBrainHealth } = require('./brainService');
const { audioSnapshot } = require('./audioRouting');
const { getRuntimeStats } = require('../handlers/messageHandler');
const { getControlService } = require('./stateService');
const { buildAgendaRecords, countIdentityOwners, linkAgendaTargets, countsFromAgendaRecords } = require('./sessionApiContacts');
const { getCommandStats } = require('../handlers/commandHandler');
const { getQueueStats } = require('./messageQueue');
const { getBroadcastStats } = require('./broadcastService');
const { cat, safeErrorLabel } = require('./logger');

const log = cat('CORE');
const logError = cat('ERROR');
const PUBLIC_DISCONNECT_REASONS = new Set([
    'logged_out', 'normal', 'sin_sesion', 'sin_token', 'token_invalido', 'identidad_no_verificada',
    'archivo_no_disponible', 'error_archivo', 'error_polling', 'error_captura'
]);

function publicCaptureStatus(capture) {
    if (!capture || capture.status !== 'degraded') return null;
    return {
        status: 'degraded',
        code: safeErrorLabel({ code: capture.code }),
        at: capture.at || null
    };
}

function publicChannelStatus(channel) {
    const reason = channel.lastDisconnectReason;
    return {
        connection: channel.connection,
        lastConnectAt: channel.lastConnectAt,
        reconnectAttempt: channel.reconnectAttempt,
        lastDisconnectReason: reason ? (PUBLIC_DISCONNECT_REASONS.has(reason) ? reason : 'error') : null,
        capture: publicCaptureStatus(channel.capture)
    };
}

// Estado de conexión que index.js actualiza (no accesible desde aquí)
const channels = {
    whatsapp: {
        connection: 'starting',   // starting | open | close | reconnecting | standby
        lastConnectAt: null,
        reconnectAttempt: 0,
        lastDisconnectReason: null
    },
    telegram: {
        connection: 'starting',   // starting | open | close
        lastConnectAt: null,
        reconnectAttempt: 0,
        lastDisconnectReason: null
    }
};

function legacyByState(contacts) {
    const byState = { neutro: 0, permitido: 0, ignorado: 0, handoff: 0 };
    for (const contact of Object.values(contacts)) {
        const status = contact && byState[contact.estado] !== undefined ? contact.estado : 'neutro';
        byState[status] += 1;
    }
    return byState;
}

function phoneDigits(value) {
    if (typeof value !== 'string' || !/^\+?[0-9 ()-]+$/.test(value)) return null;
    const digits = value.replace(/\D/g, '');
    return digits || null;
}

function safeString(value) {
    return typeof value === 'string' ? value.trim() || null : null;
}

async function effectiveByState(contacts) {
    const controlService = getControlService();
    if (!controlService || !(await controlService.isActive())) return null;
    const archive = controlService.archive;
    if (!archive || typeof archive.accounts !== 'function' || typeof archive.controlTargets !== 'function') return null;
    const nowMs = Date.now();
    const records = buildAgendaRecords(contacts, nowMs, safeString, phoneDigits);
    const identityOwners = countIdentityOwners(records);
    const linked = await linkAgendaTargets(archive, records);
    return countsFromAgendaRecords(records, linked.targetsByIdentity, linked.accounts, identityOwners);
}

async function buildStatusEffective() {
    const contacts = getContactsDB();
    let byState = legacyByState(contacts);
    try {
        const effective = await effectiveByState(contacts);
        if (effective) byState = effective;
    } catch { /* diagnóstico conserva conteo legacy si el archivo no responde */ }
    return buildStatusWithByState(contacts, getSettingsDB(), process.memoryUsage(), byState);
}

function buildStatus() {
    const contacts = getContactsDB();
    return buildStatusWithByState(contacts, getSettingsDB(), process.memoryUsage(), legacyByState(contacts));
}

/** @param {any} contacts @param {any} settings @param {any} mem @param {any} byState */
function buildStatusWithByState(contacts, settings, mem, byState) {
    return {
        status: 'ok',
        uptime_seconds: Math.round(process.uptime()),
        pid: process.pid,
        node: process.version,
        channels: {
            whatsapp: publicChannelStatus(channels.whatsapp),
            telegram: publicChannelStatus(channels.telegram)
        },
        bot: {
            adminLinked: Boolean(state.ADMIN_PHONE || state.ADMIN_LID),
            profile: state.CURRENT_PROFILE,
            globalMode: state.GLOBAL_MODE,
            paused: state.IS_BOT_PAUSED
        },
        database: {
            contacts: Object.keys(contacts).length,
            byState,
            globalMode: settings.globalMode || null,
            currentProfile: settings.currentProfile || null
        },
        counters,
        brain: {
            ...getBrainStats(),
            health: getBrainHealth()
        },
        commands: getCommandStats(),
        runtimeStats: getRuntimeStats(),
        audio: audioSnapshot(),
        queue: getQueueStats(),
        broadcast: getBroadcastStats(),
        memory: {
            rss: mem.rss,
            heapUsed: mem.heapUsed,
            heapTotal: mem.heapTotal,
            external: mem.external
        }
    };
}

/**
 * Exposición Prometheus (texto 0.0.4) desde el mismo snapshot que /status.
 * Solo valores numéricos y etiquetas de enum cerrado: nunca identidades,
 * teléfonos ni texto libre (misma política de privacidad que buildStatus).
 * @param {ReturnType<typeof buildStatus>} s
 * @returns {string}
 */
function formatPrometheus(s) {
    const lines = [];
    const num = (/** @type {any} */ v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
    const gauge = (name, help, value) => {
        if (value === null || value === undefined) return;
        lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${value}`);
    };
    const counter = (name, help, value) => {
        if (value === null || value === undefined) return;
        lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} counter`, `${name} ${value}`);
    };
    gauge('sdkbot_up', 'Gateway status endpoint responding.', 1);
    gauge('sdkbot_uptime_seconds', 'Process uptime in seconds.', num(s.uptime_seconds));
    gauge('sdkbot_memory_rss_bytes', 'Resident set size in bytes.', num(s.memory?.rss));
    gauge('sdkbot_memory_heap_used_bytes', 'Heap used in bytes.', num(s.memory?.heapUsed));
    gauge('sdkbot_memory_heap_total_bytes', 'Heap total in bytes.', num(s.memory?.heapTotal));
    gauge('sdkbot_bot_paused', 'Bot globally paused (1/0).', s.bot?.paused ? 1 : 0);
    const byState = Object.entries(s.database?.byState || {});
    if (byState.length) {
        lines.push('# HELP sdkbot_contacts Registered contacts by state.', '# TYPE sdkbot_contacts gauge');
        for (const [stateName, count] of byState) {
            const v = num(count);
            if (v !== null) lines.push(`sdkbot_contacts{state="${stateName}"} ${v}`);
        }
    }
    gauge('sdkbot_contacts_registered', 'Registered contacts in the local agenda.', num(s.database?.contacts));
    const channelEntries = Object.entries(s.channels || {});
    if (channelEntries.length) {
        lines.push('# HELP sdkbot_channel_up Channel connection open (1/0).', '# TYPE sdkbot_channel_up gauge');
        for (const [channel, st] of channelEntries) {
            lines.push(`sdkbot_channel_up{channel="${channel}"} ${st?.connection === 'open' ? 1 : 0}`);
        }
        lines.push('# HELP sdkbot_channel_reconnect_attempts Consecutive reconnect attempts.', '# TYPE sdkbot_channel_reconnect_attempts gauge');
        for (const [channel, st] of channelEntries) {
            lines.push(`sdkbot_channel_reconnect_attempts{channel="${channel}"} ${num(st?.reconnectAttempt) ?? 0}`);
        }
    }
    counter('sdkbot_messages_sent_total', 'WhatsApp/Telegram messages sent by the bot.', num(s.counters?.sentMessages));
    counter('sdkbot_brain_ai_calls_total', 'AI provider calls from the brain stats.', num(s.brain?.aiCalls));
    counter('sdkbot_runtime_received_messages_total', 'Inbound messages seen by the runtime handler.', num(s.runtimeStats?.receivedMessages));
    gauge('sdkbot_queue_pending', 'Persisted outbound queue pending entries.', num(s.queue?.pending));
    gauge('sdkbot_queue_max', 'Persisted outbound queue capacity.', num(s.queue?.max));
    gauge('sdkbot_broadcast_pending', 'Pending broadcast deliveries.', num(s.broadcast?.pending));
    return lines.join('\n') + '\n';
}

/**
 * @param {{port?: number, isReady?: () => boolean}} opts
 * @returns {http.Server}
 */
function startStatusServer(opts = {}) {
    const port = opts.port ?? Number(process.env.STATUS_PORT || 5300);
    const server = http.createServer(async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method === 'GET' && req.url === '/ready') {
            const ready = opts.isReady?.() === true;
            res.writeHead(ready ? 200 : 503, { 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ status: ready ? 'ok' : 'starting', ready }));
            return;
        }
        if (req.url === '/health') {
            res.end(JSON.stringify({ status: 'ok', uptime_seconds: Math.round(process.uptime()) }));
            return;
        }
        if (req.url === '/metrics') {
            res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
            res.writeHead(200, { 'Cache-Control': 'no-store' });
            res.end(formatPrometheus(await buildStatusEffective()));
            return;
        }
        if (req.url !== '/status' && req.url !== '/') {
            res.writeHead(404);
            res.end(JSON.stringify({ error: 'not found' }));
            return;
        }
        res.end(JSON.stringify(await buildStatusEffective(), null, 2));
    });

    server.on('error', (e) => logError.error(`📊 [STATUS] Error en el servidor de métricas (${safeErrorLabel(e)}).`));
    const host = process.env.STATUS_HOST || '127.0.0.1';
    server.listen(port, host, () => {
        log.info(`📊 [STATUS] Métricas en http://${host}:${port}/status`);
    });
    return server;
}

module.exports = { startStatusServer, channels, buildStatus, buildStatusEffective };
