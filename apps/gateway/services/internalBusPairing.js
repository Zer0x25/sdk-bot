// @ts-check
/**
 * 📱 Máquina de estado de pairing/QR del bus interno (extraído de internalBus.js, U4b).
 *
 * Dueña del socket activo de WhatsApp a efectos del bus, la ventana QR con
 * TTL, el pairing por código, el rate-limit de refresh y el reset/restart de
 * sesión. Recibe infraestructura por inyección (factoryReset, brain, DB,
 * adapter de Telegram); el transporte HTTP y las rutas viven en
 * internalBus.js e internalBusRoutes.js. A diferencia de la extracción
 * original (variables de módulo), aquí el estado vive en la closure de
 * `createPairingBus`: una sola instancia por proceso, igual que antes.
 */
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { GATEWAY_STATE_DIR } = require('../lib/repoPaths');
const { gatewayUnit, systemdUnitAction, systemctlArgv } = require('../lib/systemdScope');
const { getConfigValue } = require('./configRegistry');
const { errMsg, safeErrorLabel, cat } = require('./logger');

/**
 * @param {object} deps
 * @param {() => any} deps.getBrainHealth
 * @param {() => any} deps.getSettingsDB
 * @param {() => any} deps.getTelegramAdapter
 * @param {() => {gateway:string}} deps.lockFiles
 * @param {(clean?:boolean) => Promise<any>} deps.requestCoordinatedFactoryReset
 * @param {() => any} deps.restartGatewayProcess
 */
function createPairingBus(deps) {
    const log = cat('CORE');
    const logError = cat('ERROR');

// --- estado del QR (idéntico al de adminWebServer, ahora en el bus) ---
const AUTH_DIR_RESOLVER = () => process.env.SDK_AUTH_DIR || path.join(GATEWAY_STATE_DIR, 'auth_info_baileys');
/** @type {any} */
let activeSock = null;
let socketGeneration = 0;
/** @type {string | null} */
let lastQrDataUrl = null;
const qrClients = new Set();
/** @type {any} Callback que el gateway inyecta para forzar re-emisión de QR (refresh). */
let qrRefreshCb = null;
/** @type {any} Callback que el gateway inyecta para re-hacer el pairing tras un reset de sesión (no clean). */
let resetReconnectCb = null;
/** @type {any} Callback que el gateway inyecta para pedir código de pairing por número. */
let pairingCodeRequester = null;
/** @type {any} Callback que el gateway inyecta para reconectar Telegram tras cambiar la config. */
let telegramReloader = null;
/** @type {((token:string, options:{signal:AbortSignal}) => Promise<string>)|null} */
let telegramChatIdResolver = null;
/** @type {((input:{token:string,chatId:string,idempotencyKey:string,message:string,signal:AbortSignal}) => Promise<{handled:boolean,result?:any}>|{handled:boolean,result?:any})|null} */
let telegramTestSender = null;
/** Estado compartido para que el panel pueda restaurar el método pendiente. */
/** @type {'qr'|'code'|null} */
let pairingMethod = null;
/** @type {string|null} */
let pairingCodeValue = null;
/** @type {string|null} */
let pairingPhone = null;
let pairingCodeRequestInProgress = false;
let pairingCodeIssuedAt = 0;
// TTLs leídos en caliente (getConfigValue): un PATCH en runtime aplica al
// próximo QR/código emitido, sin reiniciar. Los overrides de tests tienen
// prioridad para ventanas cortas deterministas.
/** @type {number|null} */
let qrTtlForTests = null;
/** @type {number|null} */
let pairingTimeoutForTests = null;
function currentQrTtlMs() {
    return qrTtlForTests ?? getConfigValue('GATEWAY_QR_TTL_MS', 140000);
}
// El código de 8 caracteres no tiene TTL en Baileys, pero rota al poco de
// emitirse: tras esta ventana el panel avisa de que conviene pedir otro.
function currentPairingCodeTtlMs() {
    return getConfigValue('GATEWAY_PAIRING_CODE_TTL_MS', 180000);
}
// Techo para la promesa del código: si Baileys no responde (socket
// recreándose, red caída) no dejar el flujo bloqueado para siempre.
function currentPairingCodeTimeoutMs() {
    return pairingTimeoutForTests ?? getConfigValue('GATEWAY_PAIRING_CODE_TIMEOUT_MS', 20000);
}
let qrExpiresAt = 0;
/** @type {any} */
let qrExpiryTimer = null;
/** @type {any} */
let qrRefreshTimer = null;
let qrWindowOpen = true;
let resetInProgress = false;
let qrSequence = 0;
let qrIssuedAt = 0;
let qrRefreshInProgress = false;

// --- Anti-abuso de pairing (rate-limit por IP en /qr/refresh) ---
// Evita que un cliente pulso "Generar QR" docenas de veces seguidas (golpea a
// WhatsApp y puede provocar baneo). Ventana deslizante: max N intentos por
// ventana; al exceder, 429 hasta que expire el más viejo.
const PAIRING_RATE_LIMIT_MAX = Number(process.env.PAIRING_RATE_LIMIT_MAX || 5);
const PAIRING_RATE_LIMIT_WINDOW_MS = Number(process.env.PAIRING_RATE_LIMIT_WINDOW_MS || 10 * 60 * 1000);
/** @type {Map<string, number[]>} ip -> timestamps de intentos */
const pairingAttempts = new Map();
function getClientIp(req) {
    const xff = (req.headers && req.headers['x-forwarded-for']);
    const raw = Array.isArray(xff) ? xff[0] : (xff || '');
    const ip = raw.split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unknown';
    return ip;
}
function checkPairingRateLimit(ip) {
    const now = Date.now();
    const hits = (pairingAttempts.get(ip) || []).filter(t => now - t < PAIRING_RATE_LIMIT_WINDOW_MS);
    if (hits.length >= PAIRING_RATE_LIMIT_MAX) {
        pairingAttempts.set(ip, hits);
        const oldest = hits[0];
        const retryAfterSec = Math.ceil((PAIRING_RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000);
        return { allowed: false, retryAfterSec };
    }
    hits.push(now);
    pairingAttempts.set(ip, hits);
    return { allowed: true, retryAfterSec: 0 };
}

// --- Notificación al admin (panel/log + Telegram si está configurado) ---
async function notifyAdmin(message) {
    log.warn('🔔 [ADMIN] Notificación administrativa emitida.');
    try {
        const s = deps.getSettingsDB();
        if (s.telegramToken && s.telegramChatId) {
            const adapter = deps.getTelegramAdapter();
            if (!adapter) return;
            await adapter.sendMessage(`telegram:${s.telegramChatId}`, `🔔 *SDK-Bot*\n\n${message}`, { source: 'notice' })
                .catch((/** @type {any} */ e) => logError.error(`🔔 [ADMIN] No se pudo avisar por Telegram (${safeErrorLabel(e)}).`));
        }
    } catch (/** @type {any} */ e) {
        logError.error(`🔔 [ADMIN] Error leyendo settings para notificar (${safeErrorLabel(e)}).`);
    }
}

function wsReadyState(sock) {
    if (!sock) return null;
    if (typeof sock.readyState !== 'undefined') return sock.readyState;
    
    const ws = sock.ws;
    if (!ws) return null;
    if (typeof ws.readyState === 'number') return ws.readyState;
    if (typeof ws.isOpen === 'boolean') {
        if (ws.isOpen) return 1;
        if (ws.isClosed) return 3;
        if (ws.isClosing) return 2;
        if (ws.isConnecting) return 0;
        return null;
    }
    if (typeof ws.isOpen === 'function') {
        if (ws.isOpen()) return 1;
        if (ws.isClosed()) return 3;
        if (ws.isClosing()) return 2;
        if (ws.isConnecting()) return 0;
    }
    return null;
}

function hasActiveSession() {
    if (!activeSock) return false;
    if (typeof activeSock.isSessionRegistered === 'function') return activeSock.isSessionRegistered();
    // Fallback for native sock (activeSock ya es truthy por la guarda inicial)
    return !!(activeSock.user && (activeSock.user.id || activeSock.user.lid));
}

function pairingStatus() {
    if (pairingMethod === 'code') {
        const issuedAt = pairingCodeIssuedAt || null;
        const expiresAt = pairingCodeIssuedAt ? pairingCodeIssuedAt + currentPairingCodeTtlMs() : null;
        return {
            active: true,
            method: 'code',
            busy: pairingCodeRequestInProgress,
            code: pairingCodeValue,
            phone: pairingPhone,
            issuedAt,
            expiresAt,
            expired: !!(expiresAt && Date.now() >= expiresAt)
        };
    }
    return {
        active: pairingMethod !== null,
        method: pairingMethod,
        busy: pairingMethod === 'qr' ? qrRefreshInProgress : false,
        code: null,
        phone: null,
        issuedAt: pairingMethod === 'qr' ? qrIssuedAt || null : null,
        expiresAt: pairingMethod === 'qr' ? qrExpiresAt || null : null,
        expired: false
    };
}

function clearPairingState() {
    pairingMethod = null;
    pairingCodeValue = null;
    pairingPhone = null;
    pairingCodeRequestInProgress = false;
    pairingCodeIssuedAt = 0;
}

function qrPayload() {
    const active = qrWindowOpen && !!lastQrDataUrl;
    return active
        ? { qr: lastQrDataUrl, issuedAt: qrIssuedAt, expiresAt: qrExpiresAt || Date.now() + currentQrTtlMs(), expired: false, session: hasActiveSession(), pairing: pairingStatus() }
        : { qr: null, issuedAt: null, expiresAt: null, expired: !qrWindowOpen, session: hasActiveSession(), pairing: pairingStatus() };
}

function broadcastQrState() {
    const data = JSON.stringify(qrPayload());
    for (const client of qrClients) {
        try { client.write(`data: ${data}\n\n`); } catch (e) { qrClients.delete(client); }
    }
}

function openQrWindow() {
    if (qrExpiryTimer) clearTimeout(qrExpiryTimer);
    qrWindowOpen = true;
    pairingMethod = 'qr';
    pairingCodeValue = null;
    pairingPhone = null;
    pairingCodeRequestInProgress = false;
    qrExpiresAt = Date.now() + currentQrTtlMs();
    qrIssuedAt = Date.now();
    qrExpiryTimer = setTimeout(() => {
        qrWindowOpen = false;
        lastQrDataUrl = null;
        qrIssuedAt = 0;
        qrExpiresAt = 0;
        qrRefreshInProgress = false;
        if (pairingMethod === 'qr') clearPairingState();
        broadcastQrState();
    }, currentQrTtlMs());
    if (qrExpiryTimer.unref) qrExpiryTimer.unref();
}

/** El gateway entrega el socket activo de Baileys al bus. */
/** Reinicia el estado de la ventana del QR (sin tocar pairing por código). */
function resetQrWindowState() {
    qrSequence = 0;
    lastQrDataUrl = null;
    qrIssuedAt = 0;
    // Reabrir la ventana es OBLIGATORIO: si un QR anterior expiró dejó
    // qrWindowOpen=false y el guard de handleConnectionUpdate descartaría
    // para siempre todo QR nuevo ("Generar QR" no produciría imagen nunca).
    qrWindowOpen = true;
    qrExpiresAt = 0;
    if (qrExpiryTimer) clearTimeout(qrExpiryTimer);
    qrExpiryTimer = null;
}

/** @param {any} sock */
function setSock(sock) {
    activeSock = sock;
    socketGeneration += 1;
    resetQrWindowState();
    broadcastQrState();
}

/** Invalida el socket cerrado y cualquier QR que haya emitido. */
/** @param {any} sock */
function clearSock(sock = null) {
    if (sock && sock !== activeSock) return;
    activeSock = null;
    socketGeneration += 1;
    resetQrWindowState();
    if (qrRefreshTimer) clearTimeout(qrRefreshTimer);
    qrRefreshTimer = null;
    qrRefreshInProgress = false;
    clearPairingState();
    broadcastQrState();
}

/** Reenvío del connection.update de Baileys: captura y difunde el QR. */
/** @param {any} update @param {any} sourceSock */
async function handleConnectionUpdate(update, sourceSock = null) {
    if (!update) return;
    const generation = socketGeneration;
    if (sourceSock && sourceSock !== activeSock) return;
    if (update.connection === 'close') {
        clearSock(sourceSock);
        return;
    }
    if (update.connection === 'open') {
        clearPairingState();
        broadcastQrState();
        return;
    }
    if (typeof update.qr !== 'string') return;
    if (pairingMethod === 'code') return;
    if (update.connection === 'open') return;
    const sequence = ++qrSequence;
    // Una tanda de Baileys puede traer varios QRs (el siguiente reemplaza al
    // anterior). Todos comparten la misma ventana total: solo el primer QR
    // inicia el timer; un QR tardío después de expirar no abre otra ventana.
    if (!qrWindowOpen || (qrExpiresAt && Date.now() >= qrExpiresAt)) return;
    if (!qrExpiresAt) openQrWindow();
    pairingMethod = 'qr';
    let dataUrl;
    try {
        dataUrl = await QRCode.toDataURL(update.qr, { margin: 1, width: 280 });
    } catch (e) {
        logError.error(`🔌 [BUS] Error renderizando QR (${safeErrorLabel(e)}).`);
        if (generation === socketGeneration && sequence === qrSequence && (!sourceSock || sourceSock === activeSock)) {
            lastQrDataUrl = null;
            qrRefreshInProgress = false;
            broadcastQrState();
        }
        return;
    }
    // Baileys emite una ráfaga de QR y el render es asíncrono. No permitir
    // que un QR antiguo termine después y sobrescriba al último válido.
    if (generation !== socketGeneration || sequence !== qrSequence || (sourceSock && sourceSock !== activeSock)) return;
    lastQrDataUrl = dataUrl;
    qrRefreshInProgress = false;
    if (qrRefreshTimer) clearTimeout(qrRefreshTimer);
    qrRefreshTimer = null;
    broadcastQrState();
}

function isGatewayServiceActive(overrides = {}) {
    const resolveAction = overrides.resolveAction || systemdUnitAction;
    const action = resolveAction(gatewayUnit(), { lockPath: deps.lockFiles().gateway });
    if (!action) return true;
    try {
        const execFileSync = overrides.execFileSync || require('child_process').execFileSync;
        return execFileSync('systemctl', systemctlArgv(action, 'is-active'), { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim() === 'active';
    } catch { return true; }
}

/** El gateway inyecta un callback para forzar re-emisión de QR fresco. */
function setQrRefresh(cb) {
    if (typeof cb === 'function') qrRefreshCb = cb;
}

/**
 * El gateway inyecta un callback para re-hacer el pairing tras un reset de
 * sesión (no clean) disparado desde el panel. En vez de matar el proceso
 * (process.exit) — que en dev/dejaría el gateway muerto sin supervisor —,
 * reconecta el adaptador de WhatsApp en caliente y emite un QR nuevo. El
 * panel (producto final) queda usable sin consola.
 */
function setResetReconnect(cb) {
    if (typeof cb === 'function') resetReconnectCb = cb;
}

/** El gateway inyecta un callback para pedir código de pairing por número. */
function setPairingCodeRequester(cb) {
    pairingCodeRequester = typeof cb === 'function' ? cb : null;
}

/** El gateway inyecta un callback para (re)conectar Telegram al cambiar la config sin reiniciar. */
function setTelegramReloader(cb) {
    telegramReloader = typeof cb === 'function' ? cb : null;
}

/** Read-only discovery port; only the configured transport owner observes chats. */
function setTelegramChatIdResolver(cb) {
    telegramChatIdResolver = typeof cb === 'function' ? cb : null;
}

/** Uses the live Telegram adapter/outbox when its saved account owns this token. */
function setTelegramTestSender(cb) {
    telegramTestSender = typeof cb === 'function' ? cb : null;
}

/** Reconnecta el adaptador de Telegram si el gateway registró el reload. */
async function reloadTelegramAdapter() {
    if (typeof telegramReloader !== 'function') return false;
    try {
        await telegramReloader();
        return true;
    } catch (e) {
        logError.error(`🔌 [BUS] Error reconectando Telegram (${safeErrorLabel(e)}).`);
        return false;
    }
}

/** Rechaza si la promesa no resuelve en ms (evita bloquear el flujo de pairing). */
function withTimeout(promise, ms, message) {
    /** @type {any} */
    let timer = null;
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error(message)), ms);
            if (timer && timer.unref) timer.unref();
        })
    ]).finally(() => { if (timer) clearTimeout(timer); });
}

async function requestPairing(phone, retainCodeRequest = (_promise) => {}, scheduleRestart = () => deps.restartGatewayProcess()) {
    const clean = String(phone || '').replace(/[^0-9]/g, '');
    const brainUp = !!(deps.getBrainHealth() && deps.getBrainHealth().status === 'ok');
    if (clean.length > 0 && clean.length < 9) {
        return { success: false, brainUp, message: 'Número inválido: se espera el número completo con código de país (ej: 56912345678)' };
    }
    const qrPending = qrRefreshInProgress || (pairingMethod === 'qr' && qrWindowOpen && qrExpiresAt > Date.now());
    // 🔑 Pairing por NÚMERO: ir directo a pedir el código de 8 caracteres. El requester del
    // gateway recrea el socket si está cerrado (tras agotar QR) y espera a
    // que esté listo. NO pasar por la guarda de "socket cerrado" de abajo,
    // que devolvería "el QR llegará" y nunca pediría el código.
    if (clean.length >= 9) {
        if (qrPending) {
            const s = qrExpiresAt > Date.now() ? Math.ceil((qrExpiresAt - Date.now()) / 1000) : 0;
            return {
                success: false,
                brainUp,
                method: 'qr',
                busy: qrRefreshInProgress,
                issuedAt: qrIssuedAt || null,
                expiresAt: qrExpiresAt || null,
                message: s > 0
                    ? `Hay un QR vigente: escanéalo (${s}s restantes) o espera a que expire para pedir un código.`
                    : 'Hay una solicitud de QR en curso: espera a que aparezca antes de pedir un código.'
            };
        }
        if (pairingCodeRequestInProgress) {
            return { success: false, brainUp, message: 'Ya hay una solicitud de código en curso; espera su resultado.' };
        }
        pairingMethod = 'code';
        pairingCodeValue = null;
        pairingPhone = clean;
        pairingCodeIssuedAt = 0;
        pairingCodeRequestInProgress = true;
        try {
            let codePromise;
            if (typeof pairingCodeRequester === 'function') {
                codePromise = Promise.resolve(pairingCodeRequester(clean));
            } else {
                if (!activeSock) {
                    clearPairingState();
                    return { success: false, brainUp, message: 'No hay socket activo para pedir el código.' };
                }
                codePromise = Promise.resolve(activeSock.requestPairingCode(clean));
            }
            retainCodeRequest(codePromise);
            const codeTimeoutMs = currentPairingCodeTimeoutMs();
            const code = await withTimeout(
                codePromise,
                codeTimeoutMs,
                `WhatsApp no respondió al pedir el código (${Math.round(codeTimeoutMs / 1000)}s). Revisa la conexión e inténtalo de nuevo.`
            );
            pairingCodeValue = String(code);
            pairingCodeIssuedAt = Date.now();
            return { success: true, brainUp, code: pairingCodeValue, issuedAt: pairingCodeIssuedAt, expiresAt: pairingCodeIssuedAt + currentPairingCodeTtlMs() };
        } catch (e) {
            clearPairingState();
            return { success: false, brainUp, message: `No se pudo pedir el código de enlace: ${errMsg(e)}` };
        } finally {
            pairingCodeRequestInProgress = false;
        }
    }
    if (pairingCodeRequestInProgress || pairingMethod === 'code') {
        return { success: false, brainUp, message: 'Hay una solicitud de código pendiente: usa el código mostrado o espera a que termine.' };
    }
    if (qrWindowOpen && Date.now() < qrExpiresAt) {
        const s = Math.ceil((qrExpiresAt - Date.now()) / 1000);
        return { success: false, brainUp, message: `QR vigente: escanéalo (${s}s restantes) o espera a que expire para pedir otro.` };
    }
    const sockClosed = wsReadyState(activeSock) === 3;
    if (!activeSock || sockClosed) {
        if (!isGatewayServiceActive()) {
            scheduleRestart();
            return { success: false, needsRestart: true, message: 'El gateway no está corriendo. Lanzando gateway…' };
        }
        openQrWindow();
        return { success: true, brainUp, message: 'Gateway activo: el QR llegará por SSE en unos segundos.' };
    }
    openQrWindow();
    return { success: true, brainUp, message: 'QR generado — escanéalo antes de que expire (2 min 20 s).' };
}

async function performReset(clean = false, scheduleRestart = () => deps.restartGatewayProcess(), requestFactoryReset = deps.requestCoordinatedFactoryReset) {
    if (clean) return requestFactoryReset();
    if (resetInProgress) return { success: false, message: 'Reset ya en curso…' };
    resetInProgress = true;
    let deleted = false;
    try {
        const authDir = AUTH_DIR_RESOLVER();
        if (fs.existsSync(authDir)) { fs.rmSync(authDir, { recursive: true, force: true }); deleted = true; }
    } catch (e) {
        resetInProgress = false;
        return { success: false, message: `No se pudo borrar la sesión: ${errMsg(e)}` };
    }
    // Reset de pairing (no clean): reconectar WhatsApp en caliente y emitir
    // QR nuevo, SIN matar el gateway. El panel (producto final) queda usable
    // sin consola. Si no hay callback inyectado (raro), cae al restart clásico.
    if (typeof resetReconnectCb === 'function') {
        try {
            await resetReconnectCb();
        } catch (e) {
            scheduleRestart();
            logError.error(`🧹 reset-reconnect falló (${safeErrorLabel(e)}); programado restart clásico.`);
        }
        return { success: true, message: `Sesión ${deleted ? 'eliminada' : 'ya borrada'}; escanea el QR nuevo en el panel.` };
    }
    scheduleRestart();
    return { success: true, message: `Sesión ${deleted ? 'eliminada' : 'ya borrada'}; reiniciando gateway…` };
}

async function performRestart(scheduleRestart = () => deps.restartGatewayProcess()) {
    if (resetInProgress) return { success: false, message: 'Reinicio ya en curso…' };
    scheduleRestart();
    resetInProgress = true;
    return { success: true, message: 'Lanzando gateway…' };
}

function handleQrSse(res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    try { res.write(`data: ${JSON.stringify(qrPayload())}\n\n`); } catch (e) {}
    qrClients.add(res);
    const hb = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000).unref();
    res.on('close', () => { qrClients.delete(res); clearInterval(hb); });
}

async function refreshQr(req, res, sendJson) {
    // Anti-abuso: rate-limit por IP. Un cliente que pulsa "Generar QR"
    // docenas de veces seguidas golpea a WhatsApp y puede provocar baneo.
    const clientIp = getClientIp(req);
    const rl = checkPairingRateLimit(clientIp);
    if (!rl.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(rl.retryAfterSec) });
        res.end(JSON.stringify({ success: false, rateLimited: true, retryAfterSec: rl.retryAfterSec, message: `Demasiados intentos de pairing. Espera ${rl.retryAfterSec}s antes de volver a generar un QR.` }));
        return;
    }
    // No repetir el comando mientras hay un QR válido o una tanda en curso.
    // El bloqueo vive en el bus, no solo en el botón del navegador.
    if (pairingCodeRequestInProgress || pairingMethod === 'code') {
        sendJson(res, 200, { success: false, method: 'code', code: pairingCodeValue, message: 'Hay un pairing por código pendiente: usa el código mostrado antes de pedir un QR.' });
        return;
    }
    if (qrRefreshInProgress) {
        sendJson(res, 200, { success: false, busy: true, message: 'QR en generación: espera a que aparezca.' });
        return;
    }
    if (qrWindowOpen && lastQrDataUrl && Date.now() < qrExpiresAt) {
        const seconds = Math.ceil((qrExpiresAt - Date.now()) / 1000);
        sendJson(res, 200, { success: false, issuedAt: qrIssuedAt, expiresAt: qrExpiresAt, message: `QR vigente: escanéalo (${seconds}s restantes).` });
        return;
    }
    if (typeof qrRefreshCb === 'function') {
        // Pedir un QR fresco REABRE la ventana: venía de un click explícito
        // y el guard de handleConnectionUpdate exige qrWindowOpen=true.
        resetQrWindowState();
        pairingMethod = 'qr';
        pairingCodeValue = null;
        pairingPhone = null;
        pairingCodeRequestInProgress = false;
        broadcastQrState();
        qrRefreshInProgress = true;
        // Reabre la ventana QR: tras expirar la ráfaga inicial del arranque
        // (standby por sin_sesion), qrWindowOpen queda en false y la guarda
        // de handleConnectionUpdate descarta el QR fresco del refresh. Sin
        // esto el panel nunca recibe el QR aunque Baileys lo emita.
        openQrWindow();
        if (qrRefreshTimer) clearTimeout(qrRefreshTimer);
        qrRefreshTimer = setTimeout(() => {
            qrRefreshInProgress = false;
            qrRefreshTimer = null;
            broadcastQrState();
        }, 10000);
        if (qrRefreshTimer.unref) qrRefreshTimer.unref();
        try {
            const refresh = Promise.resolve(qrRefreshCb()).catch(() => {
                qrRefreshInProgress = false;
                if (qrRefreshTimer) clearTimeout(qrRefreshTimer);
                qrRefreshTimer = null;
            });
            try { sendJson(res, 200, { success: true, message: 'Regenerando QR…' }); }
            finally { await refresh; }
        }
        catch (e) {
            qrRefreshInProgress = false;
            if (qrRefreshTimer) clearTimeout(qrRefreshTimer);
            qrRefreshTimer = null;
            sendJson(res, 500, { success: false, message: errMsg(e) });
        }
    } else {
        sendJson(res, 200, { success: false, message: 'No hay socket activo para regenerar el QR.' });
    }
    return;
}

function resetInProgressForTests() {
    resetInProgress = false;
}
function setQrTtlForTests(ms) {
    qrTtlForTests = ms;
}
function setPairingCodeTimeoutForTests(ms) {
    pairingTimeoutForTests = ms;
}
function resetQrForTests() {
    qrWindowOpen = true;
    qrExpiresAt = 0;
    lastQrDataUrl = null;
    if (qrExpiryTimer) clearTimeout(qrExpiryTimer);
    qrExpiryTimer = null;
    clearPairingState();
}

    return {
        notifyAdmin, wsReadyState, hasActiveSession, pairingStatus, qrPayload, broadcastQrState,
        setSock, clearSock, handleConnectionUpdate, isGatewayServiceActive,
        setQrRefresh, setResetReconnect, setPairingCodeRequester, setTelegramReloader,
        setTelegramChatIdResolver, setTelegramTestSender, reloadTelegramAdapter,
        requestPairing, performReset, performRestart, handleQrSse, refreshQr,
        getActiveSock: () => activeSock,
        getTelegramChatIdResolver: () => telegramChatIdResolver,
        getTelegramTestSender: () => telegramTestSender,
        isQrWindowOpen: () => qrWindowOpen && !!lastQrDataUrl && Date.now() < qrExpiresAt,
        resetInProgressForTests, setQrTtlForTests, resetQrForTests, setPairingCodeTimeoutForTests,
    };
}

module.exports = { createPairingBus };
