// @ts-check
const { registerSentMessage } = require('../config');
const { cat, safeErrorLabel } = require("../services/logger");
const log = cat("COMANDO");
const logError = cat("ERROR");
const { createRateLimiter } = require('../services/rateLimit');
const { extractPhoneFromQuoted, chunkAdminText } = require('./commandHelpers');
const { findClosest } = require('./commandCatalog');
const { getEffectiveSnapshot } = require('../services/configRegistry');

/**
 * 🧩 Definición de un comando admin en la tabla de registro
 * @typedef {Object} CommandDef
 * @property {string} key
 * @property {string[]} aliases
 * @property {(ctx: {adapter: any, targetAdapter?: any, remoteJid: string, queryParam: string, rawMsg: any, command?: string, key?: string, surface?: string}) => (string|null) | Promise<string|null>} run
 */

/** @type {CommandDef[]} */
const chatControlCommands = /** @type {CommandDef[]} */ (require('./commands/chatControl'));
/** @type {CommandDef[]} */
const listsCommands = /** @type {CommandDef[]} */ (require('./commands/lists'));
/** @type {CommandDef[]} */
const contactsCommands = /** @type {CommandDef[]} */ (require('./commands/contacts'));
/** @type {CommandDef[]} */
const systemCommands = /** @type {CommandDef[]} */ (require('./commands/system'));
/** @type {CommandDef[]} */
const broadcastCommands = /** @type {CommandDef[]} */ (require('./commands/broadcast'));
/** @type {CommandDef[]} */
const trackingCommands = /** @type {CommandDef[]} */ (require('./commands/tracking'));
const profilesModule = /** @type {any} */ (require('./commands/profiles'));

// -------------------------------------------------------------
// 📋 TABLA DE REGISTRO DE COMANDOS (aliases -> handler)
// -------------------------------------------------------------
const COMMANDS = [
    ...chatControlCommands,
    ...listsCommands,
    ...contactsCommands,
    ...systemCommands,
    ...broadcastCommands,
    ...trackingCommands,
    ...profilesModule
];

const commandRegistry = new Map();
for (const def of COMMANDS) {
    if (!def.key) throw new Error('Comando sin clave canónica en el catálogo.');
    for (const alias of def.aliases) {
        // Guarda de desarrollo: un alias duplicado sobrescribiría en silencio.
        if (commandRegistry.has(alias)) {
            throw new Error(`Alias de comando duplicado: ${alias} (${def.key}).`);
        }
        commandRegistry.set(alias, def);
    }
}

// ⏱️ S2 — Límite de comandos admin: máx N/min por admin (ventana deslizante).
// El tope se resuelve con la config efectiva de cada comando (default 20).
const adminCommandLimiter = createRateLimiter(
    () => getEffectiveSnapshot().GATEWAY_ADMIN_CMD_MAX_PER_MIN ?? 20,
    60 * 1000,
);

// 📊 Métricas para GET /status (F4-P3)
/** @type {{adminCommands: number, lastCommandAt: string|null}} */
const commandStats = { adminCommands: 0, lastCommandAt: null };

function getCommandStats() {
    return { ...commandStats, rateLimit: adminCommandLimiter.stats() };
}

/**
 * 👑 Despachador de comandos admin (self-chat)
 * @param {string} textMessage
 * @param {string} remoteJid
 * @param {any} adapter
 * @param {import('../services/metadataService.js').UserMetadata} metadata
 * @param {any} [rawMsg]
 * @param {any} [targetAdapter]
 * @param {'panel'|'whatsapp'|'telegram'|undefined} [surface]
 */
async function handleAdminCommand(textMessage, remoteJid, adapter, metadata, rawMsg = null, targetAdapter = null, surface = undefined) {
    commandStats.adminCommands += 1;
    commandStats.lastCommandAt = new Date().toISOString();
    const snap = getEffectiveSnapshot();
    const adminCmdMaxPerMin = snap.GATEWAY_ADMIN_CMD_MAX_PER_MIN ?? 20;

    // ⏱️ S2 — Rate limit de comandos admin (protege de spam accidental de comandos)
    if (adminCommandLimiter(remoteJid, adminCmdMaxPerMin)) {
        log.warn(`⏱️ [RATE LIMIT ADMIN] Límite de ${adminCmdMaxPerMin} comandos/min excedido.`);
        await adapter.sendMessage(remoteJid, "⏱️ *Demasiados comandos por minuto.* Espera unos segundos e inténtalo de nuevo.");
        return;
    }

    const args = textMessage.trim().split(/\s+/);
    const command = args[0].toLowerCase();
    let queryParam = args.slice(1).join(' ').trim();

    // 💡 EXTRACCIÓN AUTOMÁTICA DE ID SI EL ADMIN RESPONDE (CITA) A UN MENSAJE DE ALERTA O CONTACTO
    if (!queryParam && rawMsg?.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
        const extracted = extractPhoneFromQuoted(rawMsg);
        if (extracted) {
            queryParam = extracted;
            log.info('📌 [CITA DETECTADA] Objetivo extraído automáticamente del mensaje citado.');
        }
    }

    log.info('\n👑 [COMANDO ADMIN EN SELF-CHAT] Solicitud recibida.');

    const def = commandRegistry.get(command);
    let adminResponse;
    if (def) {
        const whatsappAdapter = targetAdapter?.channelName === 'whatsapp' || targetAdapter?.channel === 'whatsapp'
            ? targetAdapter
            : adapter?.channelName === 'whatsapp' || adapter?.channel === 'whatsapp' ? adapter : null;
        adminResponse = await def.run({ adapter, targetAdapter: whatsappAdapter, remoteJid, queryParam, rawMsg,
            command, key: def.key, surface });
    } else {
        const suggestion = findClosest(command);
        adminResponse = `⚠️ Comando no reconocido: *${command}*.${suggestion ? ` ¿Quisiste decir *${suggestion}*?` : ''} Usa \`/e\` o \`/estado\` para ver el menú.`;
    }

    // ✂️ Enviar por partes si la respuesta es demasiado larga (WhatsApp rechaza >~4096 chars)
    try {
        const chunks = chunkAdminText(adminResponse);
        for (let i = 0; i < chunks.length; i++) {
            const suffix = chunks.length > 1 ? `\n_(Mensaje ${i + 1}/${chunks.length})_` : '';
            const sentMsg = await adapter.sendMessage(remoteJid, chunks[i] + suffix);
            registerSentMessage(sentMsg);
        }
    } catch (e) {
        logError.error(`⚠️ No se pudo enviar confirmación admin por reconexión temporal de WhatsApp (${safeErrorLabel(e)}).`);
    }
}

module.exports = {
    handleAdminCommand,
    getCommandStats,
    handleProfileUpload: profilesModule.handleProfileUpload
};
