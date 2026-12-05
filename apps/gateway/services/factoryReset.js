// @ts-check
/**
 * Inventario de estado del Gateway, guardas de reset y reinicio de proceso.
 * Los cambios a las rutas de runtime deben reflejarse en el inventario.
 */
const path = require('path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('child_process');
const { CONTACTS_FILE_PATH, SETTINGS_FILE_PATH } = require('../config');
const { cat, safeErrorLabel } = require('./logger');
const { statePaths: conversationPaths, attachmentDirectory } = require('./conversations/paths');
const { GATEWAY_STATE_DIR, BRAIN_STATE_DIR, gatewayStatePath } = require('../lib/repoPaths');
const { gatewayUnit, brainUnit, systemdUnitAction, systemctlArgv } = require('../lib/systemdScope');
const { failClosedResetWipe } = require('./resetWipe');
const FACTORY_RESET_DISABLED = true;
const FACTORY_RESET_DISABLED_MESSAGE = 'Reset de fábrica temporalmente deshabilitado por seguridad. No se ha borrado ningún dato.';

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
const GATEWAY_LOG_DIR = () => process.env.SDK_ADMIN_WEB_LOG_GATEWAY || path.join(GATEWAY_STATE_DIR, 'logs');

let wiping = false;
/** @type {ReturnType<typeof import('./resetCoordinator').createResetCoordinator> | undefined} */
let resetCoordinator;

/** @param {NonNullable<typeof resetCoordinator>} coordinator */
function setResetCoordinator(coordinator) { resetCoordinator = coordinator; }

async function requestCoordinatedFactoryReset() {
    if (FACTORY_RESET_DISABLED) return { success: false, code: 'RESET_FACTORY_DISABLED', message: FACTORY_RESET_DISABLED_MESSAGE };
    if (!resetCoordinator) return { success: false, code: 'RESET_WIPE_UNAVAILABLE', message: 'El reset seguro todavía no está disponible.' };
    // From this point onward even shutdown handlers must not flush cached state
    // back over files that the coordinator may already have wiped.
    setWiping(true);
    const result = await resetCoordinator.run(randomUUID());
    // A rejected preflight did not start quiescence or touch state, so the
    // runtime can continue normally. Other outcomes stay fail-closed.
    if (!result.ok && result.code === 'RESET_WIPE_UNAVAILABLE') setWiping(false);
    return {
        success: result.ok,
        code: result.code,
        message: result.ok ? 'Reset limpio completado. Se solicitará el reinicio del Gateway.' : 'El reset de fábrica no se completó.'
    };
}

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
 * Rutas de reset para diagnóstico y compatibilidad. Se excluyen los logs de
 * Brain porque su writer sigue activo y los proveedores porque Brain los
 * conserva explícitamente durante la purga.
 * @returns {StatePath[]}
 */
function getStatePaths() {
    return [
        { label: 'Sesión de WhatsApp (auth_info_baileys)', kind: 'dir', path: AUTH_DIR() },
        { label: 'Agenda (contacts_db.json)', kind: 'file', path: CONTACTS_FILE_PATH },
        { label: 'Configuración (settings_db.json)', kind: 'file', path: SETTINGS_FILE_PATH },
        { label: 'Overrides de configuración (config-store.json)', kind: 'file', path: gatewayStatePath('SDK_CONFIG_STORE_PATH') },
        { label: 'Broadcasts (broadcast_db.json)', kind: 'file', path: BROADCAST_DB() },
        ...conversationPaths().map(p => ({ label: `Archivo de conversaciones (${path.basename(p)})`, kind: /** @type {'file'} */ ('file'), path: p })),
        { label: 'Adjuntos del archivo de conversaciones', kind: 'dir', path: attachmentDirectory() },
        { label: 'Cola de mensajes (pending_messages.jsonl)', kind: 'file', path: QUEUE_FILE() },
        { label: 'Memoria del brain (memory.db)', kind: 'file', path: BRAIN_MEMORY_DB() },
        { label: 'Logs del gateway (logs/)', kind: 'dir', path: GATEWAY_LOG_DIR() },
        { label: 'Lock del gateway (.gateway.lock)', kind: 'file', path: lockFiles().gateway },
        { label: 'Lock del brain (.brain.lock)', kind: 'file', path: lockFiles().brain }
    ];
}

/** Entrada directa bloqueada. El Gateway usa el coordinador. */
function performFactoryReset() {
    if (FACTORY_RESET_DISABLED) throw Object.assign(new Error(FACTORY_RESET_DISABLED_MESSAGE), { code: 'RESET_FACTORY_DISABLED' });
    return failClosedResetWipe();
}

/**
 * Reinicia el proceso del gateway (tras reset limpio/pairing): bajo systemd
 * vía `systemctl restart` (exit como fallback → Restart=always); en
 * manual/dev solo exit(0) y el admin relanza (`npm start`). Margen de 500ms
 * para que la respuesta HTTP/WhatsApp llegue antes de morir.
 * (SDK_RESET_NO_EXIT=1: solo tests — el proceso del runner no muere)
 *
 * @param {{resolveAction?: typeof systemdUnitAction, exec?: typeof execFile,
 *   exit?: (code: number) => void, lifecycle?: ReturnType<typeof import('./resetLifecycle').createResetLifecycle>,
 *   onDispatch?: () => void}} [deps]
 */
function restartGatewayProcess(deps = {}) {
    const resolveAction = deps.resolveAction || systemdUnitAction;
    const run = deps.exec || execFile;
    const exit = deps.exit || process.exit;
    const { lifecycle, onDispatch } = deps;
    lifecycle?.assertReady();
    const canRestart = () => !lifecycle || lifecycle.phase === 'ready';
    const timer = setTimeout(() => {
        unregister?.();
        if (!canRestart() || process.env.SDK_RESET_NO_EXIT === '1') return;
        const action = resolveAction(gatewayUnit(), { lockPath: lockFiles().gateway });
        onDispatch?.();
        if (!action) return exit(0);
        run('systemctl', systemctlArgv(action, 'restart'), (error) => {
            if (error && canRestart()) {
                logError.error(`systemctl restart del gateway falló (${safeErrorLabel(error)}); saliendo.`);
                exit(0);
            }
        });
    }, 500);
    const unregister = lifecycle?.registerTimer(() => clearTimeout(timer));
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

module.exports = { FACTORY_RESET_DISABLED, FACTORY_RESET_DISABLED_MESSAGE, setResetCoordinator, requestCoordinatedFactoryReset, getStatePaths, performFactoryReset, setWiping, isWiping, lockFiles, restartGatewayProcess, restartBrainIfSystemd };
