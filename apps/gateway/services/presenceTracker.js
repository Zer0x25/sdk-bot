// @ts-check
/**
 * 🕵️ SEGUIMIENTO DE PRESENCIA (/seguir) — observador de solo lectura.
 *
 * Acumula METADATOS de actividad (nunca contenido de mensajes) de contactos
 * explícitamente seguidos por el admin y produce informes periódicos al
 * self-chat:
 *   - ráfagas de teclado/notas de voz (transiciones composing/recording→paused)
 *   - borradores abandonados y velocidad de tipeo (HEURÍSTICAS, marcadas como
 *     tales en el informe)
 *   - calor por hora del día, plataformas (key.platform), latencia aproximada
 *     de respuesta tras nuestras salidas
 *
 * Disciplina del repo:
 *   - Estado 100% en RAM con mapas acotados (MAX_TRACKERS, tails capadas y TTL
 *     por inactividad); un reset llama stopAll().
 *   - No participa en decisiones del pipeline: los hooks del messageHandler
 *     invocan funciones de este módulo dentro de try/catch.
 *   - Una identidad se guarda bajo dígitos canónicos; los candidatos Phone/LID
 *     se indexan en `candidateIndex` para converger ambos sabores de JID.
 */

const { getEffectiveSnapshot } = require('./configRegistry');
const { getContactsDB } = require('./db');
const { cat, safeErrorLabel } = require('./logger');

const log = cat('SEGUIR');
const logError = cat('ERROR');

// ── Defaults (override vía snapshot: ver .env.tuning) ───────────────────────
const DEFAULTS = {
    GATEWAY_PRESENCE_TRACK_MAX: 20,          // contactos seguidos simultáneos
    GATEWAY_PRESENCE_TRACK_DIGEST_MS: 24 * 60 * 60 * 1000, // periodo del informe
    GATEWAY_PRESENCE_TRACK_TTL_MS: 7 * 24 * 60 * 60 * 1000, // expiración sin actividad
    GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS: 6 * 60 * 60 * 1000, // renovar presenceSubscribe
    GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS: 2 * 60 * 1000,      // ráfaga sin mensaje → borrador
    GATEWAY_PRESENCE_TRACK_BURSTS_TAIL: 400, // máximo de ráfagas recordadas
};

/** Movimientos en cola de salida por contacto (para latencia aproximada). */
const OUTBOUND_TAIL = 50;
const LATENCY_SAMPLES = 50;
/** Mensaje recibido luego de una ráfaga cierra el par velocidad (≤60 s). */
const SPEED_PAIRING_MS = 60 * 1000;

/** Etiquetas legibles de estados de presencia. */
const STATE_LABELS = {
    composing: '⌨️ Escribiendo…',
    recording: '🎙 Grabando nota de voz…',
    paused: '⏸ Dejó de escribir',
    available: '🟢 En línea',
    unavailable: '⚪ Offline / última vez',
};

// ── Utilidades ───────────────────────────────────────────────────────────────

/** Dígitos limpios de cualquier JID/ID ('569...', '@lid' incluido). */
function digitsOf(anything) {
    // Quita primero el prefijo de canal normalizado ('whatsapp:569...' / 'telegram:...').
    const bare = String(anything ?? '').replace(/^(whatsapp|telegram|meta):/i, '');
    return bare.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
}

function knob(name) {
    const snap = getEffectiveSnapshot();
    return snap[name] ?? DEFAULTS[name];
}

/** Duración humana: '3 d 2 h' / '2 h 5 min' / '45 s'. */
function humanizeDelta(ms) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
    const s = Math.round(ms / 1000);
    if (s < 90) return `${s} s`;
    const m = Math.round(s / 60);
    if (m < 90) return `${m} min`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h < 48) return rem ? `${h} h ${rem} min` : `${h} h`;
    const d = Math.floor(h / 24);
    return rem ? `${d} d ${Math.floor(rem / 60)} h` : `${d} d`;
}

/** Hora local de un timestamp como índice 0..23. */
function hourOf(ms) {
    return new Date(ms).getHours();
}

/** Nombre visible del contacto desde la agenda (fallback: dígitos). */
function contactDisplayName(digits) {
    try {
        const db = getContactsDB();
        const record = Object.values(db).find(c =>
            (c.phone && digitsOf(c.phone) === digits) || (c.lid && digitsOf(c.lid) === digits));
        if (record) return record.savedName || record.pushName || null;
    } catch { /* agenda indisponible: seguimos sin nombre */ }
    return null;
}

function blankWindow() {
    return {
        typingBursts: 0, voiceBursts: 0, typingMs: 0, voiceMs: 0,
        messagesIn: 0, audioIn: 0, charsIn: 0,
        speedSamples: /** @type {{chars:number, sec:number}[]} */ ([]),
        latencySamples: /** @type {number[]} */ ([]),
        bursts: /** @type {any[]} */ ([]),
        hourHist: /** @type {number[]} */ (Array.from({ length: 24 }, () => 0)),
        platforms: /** @type {Record<string,number>} */ ({}),
    };
}

function createTracker(digits, replyToJid, adapter) {
    return {
        digits,
        replyToJid,
        adapter: adapter || null,
        createdAt: Date.now(),
        lastActivityAt: Date.now(),
        subscribedAt: 0,
        last: /** @type {{state:string|null, at:number|null}} */ ({ state: null, at: null }),
        lastMessageAt: /** @type {number|null} */ (null),
        openBurst: /** @type {null|{kind:'typing'|'voice', start:number}} */ (null),
        window: blankWindow(),
        totals: blankWindow(),
        outbound: /** @type {number[]} */ ([]),
        digestScheduledAt: 0,
    };
}

// ── Estado del módulo ────────────────────────────────────────────────────────

/** @type {Map<string, ReturnType<typeof createTracker>>} */
const trackers = new Map();
/** @type {Map<string, string>} candidato (dígitos/jid) → dígitos del tracker */
const candidateIndex = new Map();
/** @type {Map<string, NodeJS.Timeout>} */
const digestTimers = new Map();

function candidateKeys(digits) {
    const set = new Set([digits]);
    try {
        const db = getContactsDB();
        const record = Object.values(db).find(c =>
            (c.phone && digitsOf(c.phone) === digits) || (c.lid && digitsOf(c.lid) === digits));
        if (record?.phone) set.add(digitsOf(record.phone));
        if (record?.lid) set.add(digitsOf(record.lid));
    } catch { /* sin agenda: solo el identificador dado */ }
    return [...set];
}

function indexCandidates(tracker) {
    for (const cand of candidateKeys(tracker.digits)) candidateIndex.set(cand, tracker.digits);
}

/** Marca fechas del strftime mínimo soportado (suficiente para el informe). */
function stamp(ms) {
    return new Date(ms ?? Date.now()).toLocaleString('es-CL', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    });
}

// ── Máquina de estados de ráfagas ────────────────────────────────────────────

function closeOpenBurst(tracker, now) {
    const open = tracker.openBurst;
    if (!open) return;
    tracker.openBurst = null;
    const win = tracker.window;
    const burst = { kind: open.kind, start: open.start, end: now, followUpAt: null };
    if (open.kind === 'typing') {
        win.typingBursts += 1;
        win.typingMs += Math.max(now - open.start, 0);
    } else {
        win.voiceBursts += 1;
        win.voiceMs += Math.max(now - open.start, 0);
    }
    const tailCap = knob('GATEWAY_PRESENCE_TRACK_BURSTS_TAIL');
    win.bursts.push(burst);
    while (win.bursts.length > tailCap) win.bursts.shift();
}

/** Sanea pares velocidad cuya ráfaga ya no puede recibir mensaje (>60 s). */
function pruneSpeedSamples(win) {
    win.speedSamples = win.speedSamples.slice(-LATENCY_SAMPLES);
}

// ── Registro de eventos ──────────────────────────────────────────────────────

/**
 * Hook de `presence_update` (messageHandler). `candidates` son los IDs
 * Phone/LID ya resueltos por getCandidateIdsForPresence.
 */
function recordPresence(id, userPresence, candidates = []) {
    if (!id || !userPresence) return;
    const state = userPresence.lastKnownPresence;
    if (!state) return;
    const now = Date.now();
    const seen = new Set();

    const pool = candidates.length ? candidates : candidateKeys(digitsOf(id));
    for (const cand of pool) {
        const digits = cand ? candidateIndex.get(String(cand)) : null;
        if (!digits || seen.has(digits)) continue;
        seen.add(digits);
        const tracker = trackers.get(digits);
        if (!tracker) continue;
        applyPresence(tracker, state, now);
    }
}

function applyPresence(tracker, state, now) {
    tracker.last = { state, at: now };
    tracker.lastActivityAt = now;
    const win = tracker.window;
    win.hourHist[hourOf(now)] += 1;

    if (state === 'composing' || state === 'recording') {
        const kind = state === 'composing' ? 'typing' : 'voice';
        if (tracker.openBurst?.kind === kind) {
            tracker.lastActivityAt = now; // ráfaga vigente: reforzar
        } else if (tracker.openBurst) {
            // Tipo distinto (teclado↔voz): cerrar la anterior y abrir la nueva.
            closeOpenBurst(tracker, now);
            tracker.openBurst = { kind, start: now };
        } else {
            tracker.openBurst = { kind, start: now };
        }
    } else { // paused / available / unavailable → cierran ráfaga abierta
        closeOpenBurst(tracker, now);
    }
    ensureSubscription(tracker);
}

/**
 * Hook de mensajes entrantes del canal WhatsApp (messageHandler).
 * Extrae SOLO metadatos: hora, plataforma, si es audio, longitud del texto.
 */
function recordInbound(stdMsg) {
    if (!stdMsg || stdMsg.channel !== 'whatsapp') return;
    const meta = stdMsg.metadata || {};
    const identity = meta.lid || meta.phoneNumber || stdMsg.rawId;
    const digits = digitsOf(identity);
    if (!digits) return;
    let key = candidateIndex.get(digits) || null;
    if (!key && meta.phoneNumber) {
        const phoneDigits = digitsOf(meta.phoneNumber);
        key = candidateIndex.get(phoneDigits) || null;
    }
    const tracker = key ? trackers.get(key) : null;
    if (!tracker) return;
    indexCandidates(tracker); // mantiene fresco el índice Phone/LID
    const now = Date.now();
    const win = tracker.window;
    const textLen = typeof stdMsg.text === 'string' ? stdMsg.text.length : 0;
    const isAudio = !!stdMsg.audio;
    const platform = String(stdMsg.raw?.key?.platform || 'desconocida').toLowerCase();

    win.messagesIn += 1;
    if (isAudio) win.audioIn += 1;
    win.charsIn += textLen;
    win.hourHist[hourOf(now)] += 1;
    win.platforms[platform] = (win.platforms[platform] || 0) + 1;
    tracker.lastMessageAt = now;
    tracker.lastActivityAt = now;

    // Par velocidad: mensaje que sigue a una ráfaga de teclado cerrada.
    if (textLen > 0 && !isAudio) {
        const paired = [...win.bursts].reverse().find(b => b.kind === 'typing' && !b.followUpAt
            && b.end <= now && (now - b.end) <= SPEED_PAIRING_MS);
        if (paired) {
            paired.followUpAt = now;
            const sec = Math.max((paired.end - paired.start) / 1000, 1);
            win.speedSamples.push({ chars: textLen, sec });
            pruneSpeedSamples(win);
        }
    }

    // Par latencia: mensaje entrante tras nuestra salida más reciente.
    // (>= tolera relojes/truncado por ms; un msg con la MISMA marca sigue siendo
    // evidencia de actividad posterior al envío registrado).
    while (tracker.outbound.length && tracker.outbound[0] > now) tracker.outbound.shift();
    const lastOut = tracker.outbound[tracker.outbound.length - 1];
    if (lastOut != null && now >= lastOut) {
        win.latencySamples.push(Math.max(now - lastOut, 1));
        if (win.latencySamples.length > LATENCY_SAMPLES) win.latencySamples.shift();
    }
    ensureSubscription(tracker);
}

/** Hook opcional de salidas propias (llamado por el adapter tras éxito). */
function noteOutbound(destinationJid) {
    const digits = digitsOf(destinationJid);
    const key = candidateIndex.get(digits) || digits;
    const tracker = trackers.get(key);
    if (!tracker) return;
    const now = Date.now();
    tracker.outbound.push(now);
    if (tracker.outbound.length > OUTBOUND_TAIL) tracker.outbound.shift();
}

// ── Suscripción a presencia ──────────────────────────────────────────────────

function ensureSubscription(tracker, force = false) {
    const now = Date.now();
    if (!force && now - tracker.subscribedAt < knob('GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS')) return;
    const sock = tracker.adapter?.sock;
    if (!sock || typeof sock.presenceSubscribe !== 'function') return;
    tracker.subscribedAt = now;
    for (const cand of candidateKeys(tracker.digits)) {
        const jid = cand.length >= 15 && cand.length % 2 === 0 ? `${cand}@lid` : `${cand}@s.whatsapp.net`;
        try {
            const p = sock.presenceSubscribe(jid);
            if (p && typeof p.catch === 'function') {
                p.catch(e => logError.error(`📡 /seguir: suscripción falló para ${jid} (${safeErrorLabel(e)}).`));
            }
        } catch (e) {
            logError.error(`📡 /seguir: presencia no subscribible (${safeErrorLabel(e)}).`);
        }
    }
}

// ── Agregación para el informe ───────────────────────────────────────────────

function aggregate(win) {
    let drafts = /** @type {number|null} */ (null);
    let speed = /** @type {number|null} */ (null);
    let latency = /** @type {number|null} */ (null);
    if (win.bursts.length) {
        drafts = win.bursts.filter(b => !b.followUpAt
            && (Date.now() - b.end) >= knob('GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS')).length;
    }
    if (win.speedSamples.length) {
        const wpm = win.speedSamples.map(s => (s.chars / 5) / (s.sec / 60));
        speed = Math.round(wpm.reduce((a, b) => a + b, 0) / wpm.length);
    }
    if (win.latencySamples.length) {
        const sorted = [...win.latencySamples].sort((a, b) => a - b);
        latency = /** @type {number} */ (sorted[Math.floor(sorted.length / 2)]);
    }
    const totalMsgs = Math.max(win.messagesIn, 1);
    const platformStr = Object.entries(win.platforms)
        .sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([name, count]) => `${name} ${Math.round((count / totalMsgs) * 100)}%`)
        .join(' · ') || null;
    return { drafts, speed, latency, platformStr };
}

function heatmapRow(hist, from, to) {
    const slice = hist.slice(from, to + 1);
    const max = Math.max(...slice, 1);
    const bars = '▁▂▃▄▅▆▇█';
    return slice.map(v => bars[Math.min(Math.floor((v / max) * (bars.length - 1)), bars.length - 1)]).join('');
}

function fmtMinutes(ms) {
    if (!ms) return '0 s';
    const m = Math.floor(ms / 60000);
    const s = Math.round((ms % 60000) / 1000);
    if (m === 0) return `${s} s`;
    return s ? `${m} m ${s} s` : `${m} m`;
}

/** Acepta dígitos ('569...') o el objeto tracker; resuelve el interno. */
function resolveTrackerArg(arg) {
    if (typeof arg === 'string' || typeof arg === 'number') return trackers.get(digitsOf(arg)) || null;
    if (arg && arg.window && arg.totals) return arg;
    if (arg && arg.digits) return trackers.get(arg.digits) || null;
    return null;
}

/** Construye el informe 24h (texto listo para WhatsApp) del tracker. */
function buildDigestReport(arg) {
    const tracker = resolveTrackerArg(arg);
    if (!tracker) return null;
    const { window: win, totals, last, digits } = tracker;
    const agg = aggregate(win);
    const name = contactDisplayName(digits);
    const stateLabel = last.state
        ? `${STATE_LABELS[last.state] || '`' + last.state + '`'}${last.at ? ` _(hace ${humanizeDelta(Date.now() - last.at)})_` : ''}`
        : '_Sin eventos de presencia aún_';
    const voiceShare = (win.voiceBursts + win.typingBursts) > 0
        ? Math.round((win.voiceBursts / (win.voiceBursts + win.typingBursts)) * 100) : null;
    const latencyTxt = agg.latency != null
        ? `${humanizeDelta(agg.latency)} (${win.latencySamples.length} pares, aprox)` : 'sin pares aún';
    const lines = [];

    lines.push(`🕵️ *Seguimiento: ${name ? sanitize(name) : '`+' + digits + '`'}*`);
    lines.push(`\`${'+' + digits}\` · WhatsApp`);
    lines.push(`Estado ahora: ${stateLabel}`);
    lines.push('');
    lines.push(`📊 *Ventana desde ${stamp(tracker.createdAt)}*`);
    lines.push(`• ⌨️ Ráfagas teclado: ${win.typingBursts} (${fmtMinutes(win.typingMs)} acumulados)`);
    lines.push(`• 🎙 Notas de voz: ${win.voiceBursts} (${fmtMinutes(win.voiceMs)})${voiceShare != null ? ` — *${voiceShare}% voz*` : ''}`);
    lines.push(`• 💬 Mensajes recibidos: ${win.messagesIn}${win.audioIn ? ` (audio: ${win.audioIn})` : ''} · longitud total: ${win.charsIn} car.`);
    lines.push(`• ⚠️ Borradores abandonados: ${agg.drafts} _(aprox)_`);
    if (agg.speed != null) lines.push(`• ✍️ Velocidad de tipeo: ~${agg.speed} wpm _(aprox)_`);
    lines.push(`• ⏱️ Respuesta tras nuestras salidas: ${latencyTxt}`);
    if (agg.platformStr) lines.push(`• 📱 Plataformas: ${agg.platformStr}`);
    lines.push('');
    lines.push('🕒 *Calor por hora (local)*');
    lines.push(`00–11 \`${heatmapRow(win.hourHist, 0, 11)}\``);
    lines.push(`12–23 \`${heatmapRow(win.hourHist, 12, 23)}\``);
    lines.push('');
    if (tracker.lastMessageAt) lines.push(`🕓 Último mensaje suyo: hace ${humanizeDelta(Date.now() - tracker.lastMessageAt)}`);

    const totalsAgg = aggregate(totals);
    lines.push(`🗂 Totales desde inicio: ráfagas ${totals.typingBursts + totals.voiceBursts}`
        + `${totalsAgg.drafts ? ` · borradores ${totalsAgg.drafts}` : ''} · msgs ${totals.messagesIn}`);

    try {
        const db = getContactsDB();
        const record = Object.values(db).find(c =>
            (c.phone && digitsOf(c.phone) === digits) || (c.lid && digitsOf(c.lid) === digits));
        if (record?.bio) lines.push(`🪪 Info: "${sanitize(record.bio).slice(0, 80)}" (agenda, act. ${humanizeDelta(Date.now() - new Date(record.lastEnrichedAt || record.lastSeen || 0).getTime())})`);
    } catch { /* informativo solamente */ }

    lines.push('');
    lines.push('_⚠️ Métricas marcadas aprox/heurísticas: metadata de presencia, sin contenido. Telegram no entrega presencia de usuarios._');
    lines.push(`🛑 Detener: \`/seguir ${digits} off\` · Refrescar: \`/seguir ${digits} ahora\``);
    return lines.join('\n');
}

function sanitize(text) {
    return String(text ?? '').replace(/[*_`~]/g, '').replace(/[\r\n]+/g, ' ');
}

/** Pasa la ventana al histórico y reprograma el próximo informe. */
function rolloverWindow(tracker) {
    const win = tracker.window;
    const totals = tracker.totals;
    for (const field of ['typingBursts', 'voiceBursts', 'typingMs', 'voiceMs', 'messagesIn', 'audioIn', 'charsIn']) {
        totals[field] += win[field];
    }
    for (let h = 0; h < 24; h += 1) totals.hourHist[h] += win.hourHist[h];
    for (const [name, count] of Object.entries(win.platforms)) {
        tracker.totals.platforms[name] = (tracker.totals.platforms[name] || 0) + count;
    }
    tracker.totals.speedSamples.push(...win.speedSamples);
    tracker.totals.latencySamples.push(...win.latencySamples);
    tracker.totals.bursts.push(...win.bursts.slice(-24));
    if (tracker.totals.speedSamples.length > LATENCY_SAMPLES) tracker.totals.speedSamples.splice(0, tracker.totals.speedSamples.length - LATENCY_SAMPLES);
    if (tracker.totals.latencySamples.length > LATENCY_SAMPLES) tracker.totals.latencySamples.splice(0, tracker.totals.latencySamples.length - LATENCY_SAMPLES);
    tracker.window = blankWindow();
    tracker.createdAt = Date.now();
}

function scheduleDigest(tracker) {
    const digits = tracker.digits;
    const prev = digestTimers.get(digits);
    if (prev) clearTimeout(prev);
    const period = knob('GATEWAY_PRESENCE_TRACK_DIGEST_MS');
    tracker.digestScheduledAt = Date.now() + period;
    const timer = setTimeout(() => {
        digestTimers.delete(digits);
        const active = trackers.get(digits);
        if (!active) return;
        sendDigest(active).catch(e => logError.error(`/seguir: informe no enviado (${safeErrorLabel(e)}).`));
        scheduleDigest(active);
    }, period);
    timer.unref?.();
    digestTimers.set(digits, timer);
}

async function sendDigest(tracker) {
    const text = buildDigestReport(tracker);
    rolloverWindow(tracker);
    const destination = tracker.replyToJid || selfChatJid(tracker);
    if (!destination) {
        log.warn('/seguir: sin self-chat conocido; informe descartado esta vuelta.');
        return;
    }
    const adapter = tracker.adapter || require('../index').getAdapter('whatsapp');
    if (!adapter) return;
    await adapter.sendMessage(destination, text);
}

function selfChatJid(_tracker) {
    const { state } = require('../config');
    const phone = state.ADMIN_PHONE ? digitsOf(state.ADMIN_PHONE) : '';
    return phone ? `whatsapp:${phone}` : null;
}

// ── API pública del comando /seguir ──────────────────────────────────────────

/** Enciende seguimiento. Rechaza si no hay cupo o el JID destino falta. */
function startTracking({ digits, replyToJid, adapter }) {
    const clean = digitsOf(digits);
    if (clean.length < 7) return { ok: false, reason: 'invalid' };
    if (trackers.has(clean)) {
        const tracker = /** @type {NonNullable<ReturnType<typeof resolveTrackerArg>>} */ (trackers.get(clean));
        if (replyToJid) tracker.replyToJid = replyToJid;
        if (adapter && !tracker.adapter) tracker.adapter = adapter;
        ensureSubscription(tracker, true);
        scheduleDigest(tracker);
        return { ok: true, already: true, tracker };
    }
    if (trackers.size >= knob('GATEWAY_PRESENCE_TRACK_MAX')) return { ok: false, reason: 'full' };
    const tracker = createTracker(clean, replyToJid, adapter);
    trackers.set(clean, tracker);
    indexCandidates(tracker);
    ensureSubscription(tracker, true);
    scheduleDigest(tracker);
    log.info(`🕵️ /seguir: siguiendo a +${clean} (${trackers.size}/${knob('GATEWAY_PRESENCE_TRACK_MAX')}).`);
    return { ok: true, already: false, tracker };
}

function stopTracking(digits) {
    const clean = digitsOf(digits);
    const tracker = trackers.get(clean);
    if (!tracker) return false;
    const timer = digestTimers.get(clean);
    if (timer) clearTimeout(timer);
    digestTimers.delete(clean);
    trackers.delete(clean);
    for (const [cand, key] of [...candidateIndex.entries()]) {
        if (key === clean) candidateIndex.delete(cand);
    }
    log.info(`🛑 /seguir: seguimiento detenido para +${clean}.`);
    return true;
}

function isActive(digits) {
    return trackers.has(digitsOf(digits));
}

/** Lista compacta para `/seguir` sin argumentos. */
function trackedList() {
    return [...trackers.values()].map(tracker => ({
        digits: tracker.digits,
        name: contactDisplayName(tracker.digits),
        state: tracker.last.state,
        since: tracker.createdAt,
    }));
}

/** Snapshot inmediato (ack del comando): reusa el render del informe. */
function snapshotText(digits, adapter) {
    const clean = digitsOf(digits);
    const tracker = trackers.get(clean);
    if (!tracker) return null;
    if (adapter && !tracker.adapter) tracker.adapter = adapter;
    ensureSubscription(tracker);
    return buildDigestReport(tracker);
}

/** `/seguir <num> ahora`: construye informe, rola ventana y devuelve texto. */
function forceDigest(digits) {
    const tracker = trackers.get(digitsOf(digits));
    if (!tracker) return null;
    const text = buildDigestReport(tracker);
    rolloverWindow(tracker);
    scheduleDigest(tracker);
    return text;
}

// ── Ciclo de vida ────────────────────────────────────────────────────────────

function stopAll() {
    for (const timer of digestTimers.values()) clearTimeout(timer);
    digestTimers.clear();
    trackers.clear();
    candidateIndex.clear();
    log.info('🕵️ /seguir: todos los seguimientos detenidos (reset/parada).');
}

/** Barrido de trackers sin actividad (invocado junto a la limpieza RAM). */
function sweepExpired() {
    const ttl = knob('GATEWAY_PRESENCE_TRACK_TTL_MS');
    const now = Date.now();
    for (const tracker of [...trackers.values()]) {
        if (now - tracker.lastActivityAt > ttl) {
            log.info(`💤 /seguir: sin actividad de +${tracker.digits}; seguimiento expira.`);
            stopTracking(tracker.digits);
        }
    }
}

module.exports = {
    recordPresence,
    recordInbound,
    noteOutbound,
    startTracking,
    stopTracking,
    isActive,
    trackedList,
    snapshotText,
    forceDigest,
    stopAll,
    sweepExpired,
    buildDigestReport,
};
