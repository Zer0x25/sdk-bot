// @ts-check
/**
 * 🧹 FASE 7: Reset limpio (factory reset) — punto ÚNICO de borrado.
 * Borra TODO el estado de runtime para dejar la app "como recién clonada":
 * sesión de WhatsApp, agenda, configuración, broadcasts, cola, memoria del
 * brain, logs y locks. Los perfiles SOUL NO se tocan (versionados en git).
 *
 * Lo consumen:
 *   - reset-clean.js (CLI, `npm run clean`): detiene instancias → borra → relanza.
 *   - internalBus.js: POST /api/reset con clean:true.
 *
 * Rutas: mismas env vars que los módulos productores (SDK_AUTH_DIR,
 * SDK_CONTACTS_DB_PATH, …) para que los tests apunten a temporales y el
 * borrado nunca desincronice del estado real. Los locks tienen env propios
 * (SDK_GATEWAY_LOCK_PATH / SDK_BRAIN_LOCK_PATH) respetados por ambos productores;
 * en tests TODAS las rutas deben apuntar a temporales, nunca a una instancia real.
 *
 * Flag `wiping`: mientras el reset limpio está en curso, el gateway NO debe
 * volcar su caché RAM a disco (al reiniciar, un flush reescribiría las DBs
 * recién borradas — resistiría el wipe). db.js e index.js lo consultan.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { CONTACTS_FILE_PATH, SETTINGS_FILE_PATH } = require('../config');
const { cat, safeErrorLabel } = require('./logger');
const { statePaths: conversationPaths, attachmentDirectory } = require('./conversations/paths');
const { GATEWAY_STATE_DIR, BRAIN_STATE_DIR } = require('../lib/repoPaths');
const { gatewayUnit, brainUnit, systemdUnitAction, systemctlArgv } = require('../lib/systemdScope');
const FACTORY_RESET_DISABLED = true;

const logError = cat('ERROR');

/**
 * @typedef {Object} StatePath
 * @property {string} label — descripción para el reporte (español)
 * @property {'file'|'dir'} kind — tipo para el display
 * @property {string} path — ruta absoluta a borrar
 */

const AUTH_DIR = () => process.env.SDK_AUTH_DIR || path.join(GATEWAY_STATE_DIR, 'auth_info_baileys');
const BROADCAST_DB = () => process.env.SDK_BROADCAST_DB_PATH || path.join(GATEWAY_STATE_DIR, 'broadcast_db.json');
const QUEUE_FILE = () => process.env.SDK_MESSAGE_QUEUE_PATH || path.join(GATEWAY_STATE_DIR, 'queue', 'pending_messages.jsonl');
const BRAIN_MEMORY_DB = () => process.env.BRAIN_MEMORY_DB || path.join(BRAIN_STATE_DIR, 'memory.db');
const BRAIN_PROVIDERS_FILE = () => process.env.BRAIN_PROVIDERS_CONFIG_PATH || path.join(BRAIN_STATE_DIR, 'ai_providers.json');
const GATEWAY_LOG_DIR = () => process.env.SDK_ADMIN_WEB_LOG_GATEWAY || path.join(GATEWAY_STATE_DIR, 'logs');
const BRAIN_LOG_DIR = () => process.env.SDK_ADMIN_WEB_LOG_BRAIN || path.join(BRAIN_STATE_DIR, 'logs');

let wiping = false;
let beforeReset = async () => {};
function setBeforeReset(closer) { beforeReset = closer; }
async function prepareFactoryReset() { await beforeReset(); }

/**
 * True mientras un reset limpio está en curso: los flushes de RAM a disco
 * (debounce + cierre seguro) se SKIPEAN para no reescribir lo recién borrado.
 * @param {boolean} v
 */
function setWiping(v) {
    wiping = !!v;
}

/** @returns {boolean} */
function isWiping() {
    return wiping;
}

/** @returns {{gateway: string, brain: string}} */
function lockFiles() {
    return {
        gateway: process.env.SDK_GATEWAY_LOCK_PATH || path.join(GATEWAY_STATE_DIR, '.gateway.lock'),
        brain: process.env.SDK_BRAIN_LOCK_PATH || path.join(BRAIN_STATE_DIR, '.brain.lock')
    };
}

/**
 * Inventario canónico (y ÚNICO) de todo el estado de runtime. Si un módulo
 * cambia la ruta de su estado, esto se actualiza en UN solo lugar.
 * @returns {StatePath[]}
 */
function getStatePaths() {
    return [
        { label: 'Sesión de WhatsApp (auth_info_baileys)', kind: 'dir', path: AUTH_DIR() },
        { label: 'Agenda (contacts_db.json)', kind: 'file', path: CONTACTS_FILE_PATH },
        { label: 'Configuración (settings_db.json)', kind: 'file', path: SETTINGS_FILE_PATH },
        { label: 'Broadcasts (broadcast_db.json)', kind: 'file', path: BROADCAST_DB() },
        ...conversationPaths().map(p => ({ label: `Archivo de conversaciones (${path.basename(p)})`, kind: /** @type {'file'} */ ('file'), path: p })),
        { label: 'Adjuntos del archivo de conversaciones', kind: 'dir', path: attachmentDirectory() },
        { label: 'Cola de mensajes (pending_messages.jsonl)', kind: 'file', path: QUEUE_FILE() },
        { label: 'Memoria del brain (memory.db)', kind: 'file', path: BRAIN_MEMORY_DB() },
        { label: 'Proveedores y claves IA (ai_providers.json)', kind: 'file', path: BRAIN_PROVIDERS_FILE() },
        { label: 'Logs del gateway (logs/)', kind: 'dir', path: GATEWAY_LOG_DIR() },
        { label: 'Logs del brain (logs/)', kind: 'dir', path: BRAIN_LOG_DIR() },
        { label: 'Lock del gateway (.gateway.lock)', kind: 'file', path: lockFiles().gateway },
        { label: 'Lock del brain (.brain.lock)', kind: 'file', path: lockFiles().brain }
    ];
}

/**
 * Borra TODO el estado de runtime. Atómico por archivo (rmSync); si algo
 * falla, corta y devuelve el error (el llamador NO debe reiniciar a medias).
 * @returns {{deleted: string[], missing: string[], errors: string[]}}
 */
function performFactoryReset() {
    if (FACTORY_RESET_DISABLED) throw Object.assign(new Error('Reset de fábrica deshabilitado por seguridad.'), { code: 'RESET_FACTORY_DISABLED' });
    const deleted = [];
    const missing = [];
    const errors = [];
    // Directorios de logs que deben quedar EXISTIENDO (vacíos) tras el wipe:
    // si el brain no se reinicia en manual/dev, su RotatingFileHandler sigue
    // apuntando al inode borrado y deja de escribir; el panel deja de ver logs.
    // Recrearlos vacíos evita ese estado muerto (F7 fix: brain sin logs).
    const LOG_DIRS_TO_KEEP = [GATEWAY_LOG_DIR(), BRAIN_LOG_DIR()];
    for (const entry of getStatePaths()) {
        try {
            if (fs.existsSync(entry.path)) {
                fs.rmSync(entry.path, { recursive: true, force: true });
                deleted.push(entry.label);
            } else {
                missing.push(entry.label);
            }
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            errors.push(`${entry.label} (${entry.path}): ${msg}`);
        }
    }
    // Recrea los dirs de logs vacíos (los borramos arriba si existían).
    for (const dir of LOG_DIRS_TO_KEEP) {
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* no fatal */ }
    }
    return { deleted, missing, errors };
}

/**
 * Reinicia el proceso del gateway (tras reset limpio/pairing): bajo systemd
 * vía `systemctl restart` (exit como fallback → Restart=always); en
 * manual/dev solo exit(0) y el admin relanza (`npm start`). Margen de 500ms
 * para que la respuesta HTTP/WhatsApp llegue antes de morir.
 * (SDK_RESET_NO_EXIT=1: solo tests — el proceso del runner no muere)
 */
function restartGatewayProcess(deps = {}) {
    const resolveAction = deps.resolveAction || systemdUnitAction;
    const run = deps.exec || execFile;
    const exit = deps.exit || process.exit;
    setTimeout(() => {
        if (process.env.SDK_RESET_NO_EXIT === '1') return;
        const action = resolveAction(gatewayUnit(), { lockPath: lockFiles().gateway });
        if (!action) return exit(0);
        run('systemctl', systemctlArgv(action, 'restart'), (error) => {
            if (error) {
                logError.error(`systemctl restart del gateway falló (${safeErrorLabel(error)}); saliendo.`);
                exit(0);
            }
        });
    }, 500);
}

// Conserva el contrato booleano del código base: true indica solicitud, no confirmación.
function restartBrainIfSystemd(deps = {}) {
    const resolveAction = deps.resolveAction || systemdUnitAction;
    const run = deps.exec || execFile;
    const action = resolveAction(brainUnit(), { lockPath: lockFiles().brain });
    if (!action) return false;
    run('systemctl', systemctlArgv(action, 'restart'), error => {
        if (error) logError.error(`systemctl restart del brain falló (${safeErrorLabel(error)}).`);
    });
    return true;
}

module.exports = { FACTORY_RESET_DISABLED, setBeforeReset, prepareFactoryReset, getStatePaths, performFactoryReset, setWiping, isWiping, lockFiles, restartGatewayProcess, restartBrainIfSystemd };
