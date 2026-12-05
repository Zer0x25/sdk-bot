// @ts-check
const { state } = require('../config');
const { getSettingsDB } = require('../services/db');
const { COMMAND_USAGE, buildMenu } = require('./commandCatalog');

/**
 * 🧹 Helpers compartidos de comandos admin: sanitización, parseo de targets,
 * ayuda contextual (COMMAND_USAGE / usageOf / syntaxError) y particionado
 * de respuestas largas. Sin dependencias circulares.
 *
 * El catálogo de comandos (descripciones, menú, aliases) vive en
 * `commandCatalog.js`; aquí solo se re-exporta para no romper imports.
 */

/**
 * 🧹 Sanitizar texto de usuario antes de interpolar en respuestas con formato
 * markdown de WhatsApp (Fase 2, S3): neutraliza caracteres de formato
 * (* _ ` ~) y saltos de línea para evitar inyección de markdown.
 */
function sanitizeMarkdown(text) {
    if (!text) return '';
    return String(text)
        .replace(/[*_`~]/g, '')
        .replace(/[\r\n]+/g, ' ');
}

/**
 * 🧹 Normalizar cualquier formato de teléfono (+56 9 4252 3669 -> 56942523669) o LID
 */
function parsePhoneOrLid(input) {
    if (!input) return "";
    const str = String(input).trim();
    if (str === "*") return "*";
    
    // Extraer solo dígitos
    const digits = str.replace(/[^0-9]/g, '');
    
    // Si tiene 7 o más dígitos, es un teléfono o LID válido
    if (digits.length >= 7) {
        return digits;
    }
    return str;
}

/**
 * 🎯 Validar target para comandos de listas (/p /i /q): "*" o 7+ dígitos puros
 * (número de WhatsApp o LID). Evita crear registros "undefined"/basura.
 */
function isValidTargetId(targetId) {
    return targetId === '*' || /^\d{7,}$/.test(targetId);
}

// 📖 COMMAND_USAGE se deriva del catálogo único (commandCatalog.js).

/**
 * 📖 Formatea el help de un comando ("⚠️ *Uso:* ...").
 */
function usageOf(cmd) {
    return `⚠️ *Uso:* ${COMMAND_USAGE[cmd] || 'revisa el menú con `/e`'}`;
}

/**
 * 📖 Respuesta de error de sintaxis: detalle + help del comando en cuestión.
 */
function syntaxError(cmd, detail) {
    return `⚠️ ${detail}\n\n${usageOf(cmd)}`;
}

// 📏 WhatsApp limita los mensajes de texto (~4096 chars); nos quedamos por debajo con margen
const ADMIN_MSG_MAX_CHARS = 2800;

/**
 * ✂️ Divide una respuesta larga del admin en varios mensajes de WhatsApp.
 * Respeta los saltos de línea para no cortar elementos de listas.
 */
function chunkAdminText(text) {
    if (!text) return [];
    if (text.length <= ADMIN_MSG_MAX_CHARS) return [text];

    const chunks = [];
    let current = '';
    for (const line of text.split('\n')) {
        if (line.length > ADMIN_MSG_MAX_CHARS) {
            if (current) { chunks.push(current); current = ''; }
            // Línea única monstruosa (sin saltos donde apoyarse): cortar por caracteres
            for (let i = 0; i < line.length; i += ADMIN_MSG_MAX_CHARS) {
                chunks.push(line.slice(i, i + ADMIN_MSG_MAX_CHARS));
            }
            continue;
        }
        if (current && (current.length + line.length + 1) > ADMIN_MSG_MAX_CHARS) {
            chunks.push(current);
            current = line;
        } else {
            current = current ? current + '\n' + line : line;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

/**
 * 💡 Extraer un teléfono o LID del mensaje citado por el admin
 * (respuesta/cita a un mensaje de alerta o contacto). Devuelve "" si no hay match.
 */
function extractPhoneFromQuoted(rawMsg) {
    const quotedText = rawMsg?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
                       rawMsg?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text ||
                       "";
    // Buscar un número de teléfono (con espacios, guiones o llano) o LID en el texto citado
    const phoneMatch = quotedText.match(/(?:\+?\d[\d\s-]{6,20}\d|\b\d{7,16}\b)/);
    return phoneMatch ? parsePhoneOrLid(phoneMatch[0]) : "";
}

/**
 * 🎯 Resolver y validar el target de un comando a partir de queryParam.
 * Centraliza el patrón repetido en comandos de listas/control:
 *   if (!queryParam) return usageOf(cmd);
 *   const targetId = parsePhoneOrLid(queryParam);
 *   if (!isValidTargetId(targetId)) return syntaxError(cmd, ...);
 * Devuelve { ok:true, targetId } o { ok:false, error } (respuesta lista para enviar).
 */
function resolveTarget(queryParam, cmd) {
    if (!queryParam) return { ok: false, error: usageOf(cmd) };
    const targetId = parsePhoneOrLid(queryParam);
    if (!isValidTargetId(targetId)) {
        return { ok: false, error: syntaxError(cmd, `ID/Número no válido: *"${sanitizeMarkdown(queryParam)}"*.`) };
    }
    return { ok: true, targetId };
}

/**
 * Admin commands manage the WhatsApp contact list even when entered through
 * the administrative Telegram bot. The source adapter is for replies; target
 * identity always belongs to the active WhatsApp account.
 */
function whatsappTargetContext(adapter) {
    const isWhatsapp = adapter?.channelName === 'whatsapp' || adapter?.channel === 'whatsapp';
    return { channel: 'whatsapp', accountId: isWhatsapp ? adapter.accountId || null : null };
}

/**
 * 🌐 Devuelve el Modo Global actual del bot.
 * Centraliza la expresión `state.GLOBAL_MODE || settings.globalMode` (Fase 2).
 * `state.GLOBAL_MODE` siempre es un string no vacío (default 'ignored_all' en
 * config.js:36), por lo que NO hay default 'allowed_all'. No lanza si la DB de
 * settings aún no está lista: cae a `state.GLOBAL_MODE` (o undefined si no hay state).
 */
function getGlobalMode() {
    // getSettingsDB() carga la DB si aún no está lista y nunca lanza
    // (db.js atrapa errores internamente), por lo que esto es seguro.
    const settings = getSettingsDB() || {};
    return state.GLOBAL_MODE || settings.globalMode;
}

/**
 * 📊 Cuenta contactos por estado en la DB de contactos.
 * Centraliza el conteo `Object.values(db).filter(c => c.estado === X).length`.
 * @param {import('../services/db').ContactsDB} db
 * @returns {{ ignored: number, allowed: number, handoff: number, total: number }}
 */
function summarizeListCounts(db) {
    const all = db ? Object.values(db) : [];
    const ignored = all.filter(c => c.estado === 'ignorado').length;
    const allowed = all.filter(c => c.estado === 'permitido').length;
    const handoff = all.filter(c => c.estado === 'handoff').length;
    return { ignored, allowed, handoff, total: all.length };
}

// 📋 buildMenu se deriva del catálogo único (commandCatalog.js).

module.exports = {
    sanitizeMarkdown,
    parsePhoneOrLid,
    isValidTargetId,
    resolveTarget,
    whatsappTargetContext,
    getGlobalMode,
    summarizeListCounts,
    buildMenu,
    COMMAND_USAGE,
    usageOf,
    syntaxError,
    chunkAdminText,
    extractPhoneFromQuoted,
};
