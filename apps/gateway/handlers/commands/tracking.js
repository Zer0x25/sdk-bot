/**
 * 🕵️ CATEGORÍA SYSTEM-EXTRA: SEGUIMIENTO DE PRESENCIA (/seguir)
 * Informes de actividad (metadatos, nunca contenido) de un contacto WhatsApp
 * al self-chat del admin. Motor: services/presenceTracker.js.
 */
const { sanitizeMarkdown, syntaxError } = require('../commandHelpers');
const { def } = require('../commandCatalog');
const tracker = require('../../services/presenceTracker');
const { getContactsDB } = require('../../services/db');

const STATE_ICONS = { composing: '⌨️', recording: '🎙', paused: '⏸', available: '🟢', unavailable: '⚪' };

/** Ayuda guiada del comando. */
function usageHint() {
    return [
        '🕵️ *Seguimiento de actividad*',
        '',
        '`/seguir <numero>` — empieza a observar (informe cada 24 h al self-chat).',
        '`/seguir <numero> ahora` — informe inmediato de la ventana vigente.',
        '`/seguir <numero> off` — detiene el seguimiento.',
        '`/seguir` (sin argumentos) — lista de seguimientos activos.',
        '',
        '📌 También puedes *responder (citar)* un mensaje del cliente y escribir `/seguir`.',
    ].join('\n');
}

/** Nombre visible desde la agenda (o ''). */
function displayName(digits) {
    try {
        const db = getContactsDB();
        const rec = Object.values(db).find(r =>
            (r.phone && String(r.phone).replace(/[^0-9]/g, '') === digits)
            || (r.lid && String(r.lid).replace(/[^0-9]/g, '') === digits));
        return rec ? (rec.savedName || rec.pushName || '') : '';
    } catch { return ''; }
}

/** Número citado en la respuesta del admin (self-chat). */
function extractQuotedNumber(rawMsg) {
    const quoted = rawMsg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const text = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
    const match = String(text).match(/\+?(\d[\d\s-]{6,}\d)/);
    return match ? match[1].replace(/[^\d]/g, '') : '';
}

/** Lista legible de seguimientos activos. */
function listTracked() {
    const rows = tracker.trackedList();
    if (!rows.length) return `🕵️ No hay seguimientos activos.\n\n${usageHint()}`;
    const lines = rows.map(row => {
        const name = row.name ? ` — ${sanitizeMarkdown(row.name)}` : '';
        const icon = STATE_ICONS[row.state] || '…';
        const since = new Date(row.since).toLocaleString('es-CL',
            { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `${icon} \`+${row.digits}\`${name} · desde ${since}`;
    });
    return `🕵️ *Seguimientos activos (${rows.length}):*\n\n${lines.join('\n')}\n\n`
        + '_Detalle: `/seguir <num> ahora` · Apagar: `/seguir <num> off`_';
}

function startFailure(reason, targetId) {
    if (reason === 'full') {
        return `⚠️ Cupo de seguimientos lleno (${tracker.trackedList().length}). `
            + `Detén uno con \`/seguir <num> off\` antes de añadir \`${'+' + targetId}\`.`;
    }
    return syntaxError('seguir', `Número no válido: *"+${targetId}"*.`);
}

/** Acción principal del comando /seguir. */
async function runSeguir(ctx) {
    const { queryParam, remoteJid, targetAdapter, rawMsg } = ctx;

    // Sin argumentos y sin cita: modo lista.
    const quoted = !queryParam ? extractQuotedNumber(rawMsg) : '';
    if (!queryParam && !quoted) return listTracked();

    // Resolución del objetivo: argumento del admin o número citado.
    const input = queryParam || ('+' + quoted);
    // Primer bloque = número (admite '+56 9 4252 3669'); segunda palabra = acción.
    const match = input.trim().match(/^(\+?[\d][\d\s-]*\d|\+?\d{7,})(?:\s+(off|stop|ahora))?$/i);
    if (!match) return syntaxError('seguir', `Argumento no reconocido: *"${sanitizeMarkdown(input)}"*.`);
    const targetId = match[1].replace(/[^\d]/g, '');
    const action = (match[2] || '').toLowerCase();
    if (targetId.length < 7) {
        return syntaxError('seguir', `Número no válido: *"${sanitizeMarkdown(match[1])}"*.`);
    }

    const adapter = targetAdapter || require('../../index').getAdapter('whatsapp');
    const pretty = `+${targetId}`;

    if (action === 'off' || action === 'stop') {
        const stopped = tracker.stopTracking(targetId);
        return stopped
            ? `🛑 *Seguimiento detenido* para \`${pretty}\`.`
            : `ℹ️ No había seguimiento activo para \`${pretty}\`.`;
    }

    if (action === 'ahora') {
        if (!tracker.isActive(targetId)) {
            const started = tracker.startTracking({ digits: targetId, replyToJid: remoteJid, adapter });
            if (!started.ok) return startFailure(started.reason, targetId);
        }
        const report = tracker.forceDigest(targetId);
        return report
            || `ℹ️ Sin datos suficientes aún para \`${pretty}\`. El primer informe llegará tras la ventana de 24 h.`;
    }

    // Alta (o renovación).
    const result = tracker.startTracking({ digits: targetId, replyToJid: remoteJid, adapter });
    if (!result.ok) return startFailure(result.reason, targetId);

    const name = displayName(targetId);
    const nameTxt = name ? ` · *${sanitizeMarkdown(name)}*` : '';
    const header = result.already
        ? `🔁 \`${pretty}\`${nameTxt} ya estaba en seguimiento; renovado.`
        : `🕵️ *Seguimiento activado* para \`${pretty}\`${nameTxt}.`;
    const snapshot = tracker.snapshotText(targetId, adapter);
    return `${header}\nInforme completo cada 24 h al self-chat.\n\n${snapshot || '…esperando primeros eventos de presencia.'}`;
}

module.exports = [
    def('seguir', runSeguir),
];
