// @ts-check
/* global AbortController */
/**
 * 🧭 Rutas legacy del bus interno (extraído de internalBus.js, U4b).
 *
 * `routeApi` ocupaba ~390 líneas entrelazadas con la máquina de pairing y el
 * transporte. Aquí vive solo el enrutado: estado por pathname, cuerpos,
 * respuestas. La máquina de pairing entra por `deps.pairing`
 * (internalBusPairing.js) y los efectos de proceso llegan por el parámetro
 * `effects` igual que antes, para que startInternalBus controle el drenaje
 * del reset. Los endpoints /v1/* no pasan por aquí: los sirve sessionApi.
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { buildStatusEffective } = require('./statusServer');
const { streamLogs, findActiveLogFile, LOG_DIRS } = require('./internalBusLogs');
const { getSettingsDB, saveSettingsDB } = require('./db');
const {
    getAvailableProfiles, getProfileDetail, exportProfileFile, importProfileFile,
    deleteProfileFile, reloadProfiles,
} = require('./brainService');
const { requestJson: telegramRequest, failure: telegramFailure } = require('./telegramHttp');
const { runAdminCommand } = require('./adminCommandRunner');
const { listCommandCatalog } = require('../handlers/commandCatalog');
const { getGlobalPolicy } = require('../config');
const { errMsg, safeErrorLabel, cat } = require('./logger');
const { BoundaryError } = require('../lib/httpBoundary');

const logError = cat('ERROR');

/**
 * @param {{pairing:any, contactStore:{listContacts:Function,getContactDetail:Function,setContactEstado:Function,setContactPerfil:Function}}} deps
 */
function createLegacyRouter(deps) {
    const { pairing } = deps;
    const { listContacts, getContactDetail, setContactEstado, setContactPerfil } = deps.contactStore;

    function sendJson(res, code, obj) {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
    }

    async function readBody(body) {
        try { return JSON.parse(body.toString('utf8') || '{}'); }
        catch { return {}; }
    }

    async function routeApi(req, res, pathname, params, requestBody, effects) {
        if (pathname === '/status' && req.method === 'GET') { sendJson(res, 200, await buildStatusEffective()); return; }
        if (pathname === '/logs' && req.method === 'GET') { streamLogs(res, params); return; }
        if (pathname === '/logs' && req.method === 'DELETE') {
            const component = params.get('component') === 'brain' ? 'brain' : 'gateway';
            const dir = LOG_DIRS[component];
            try {
                fs.mkdirSync(dir, { recursive: true });
                const active = findActiveLogFile(component);
                const target = active || path.join(dir, component === 'brain' ? 'brain.log' : 'gateway.log');
                if (fs.existsSync(target)) {
                    fs.truncateSync(target, 0);
                }
                fs.writeFileSync(target, 'Logs borrados correctamente desde el panel web.\n', 'utf8');
                sendJson(res, 200, { success: true, component });
            } catch (e) { sendJson(res, 500, { success: false, message: errMsg(e) }); }
            return;
        }
        if (pathname === '/qr' && req.method === 'GET') {
            pairing.handleQrSse(res);
            return;
        }
        if (pathname === '/pairing' && req.method === 'POST') {
            const body = await readBody(requestBody);
            let codeRequest;
            try {
                const result = await pairing.requestPairing(body.phone, promise => { codeRequest = promise; }, effects.scheduleRestart);
                sendJson(res, 200, result);
            } finally {
                // The HTTP pairing timeout does not cancel the transport call.
                await codeRequest?.catch(() => {});
            }
            return;
        }
        if (pathname === '/qr/refresh' && req.method === 'POST') {
            return pairing.refreshQr(req, res, sendJson);
        }
        if (pathname === '/pairing/status' && req.method === 'GET') {
            sendJson(res, 200, pairing.pairingStatus());
            return;
        }
        if (pathname === '/brain/start' && req.method === 'POST') {
            sendJson(res, 200, await effects.startBrain());
            return;
        }
        if (pathname === '/telegram/settings' && req.method === 'GET') {
            const s = getSettingsDB();
            sendJson(res, 200, { token: s.telegramToken || '', chatId: s.telegramChatId || '' });
            return;
        }
        if (pathname === '/telegram/settings/meta' && req.method === 'GET') {
            const s = getSettingsDB();
            sendJson(res, 200, { configured: !!s.telegramToken, chatIdConfigured: !!s.telegramChatId });
            return;
        }
        if (pathname === '/telegram/settings' && req.method === 'POST') {
            return readBody(requestBody).then(async (b) => {
                const token = String(b.token || '').trim();
                const chatId = String(b.chatId || '').trim();
                const s = getSettingsDB();
                const hadToken = !!s.telegramToken;
                s.telegramToken = token;
                s.telegramChatId = chatId;
                saveSettingsDB(s);
                if (!token) {
                    // Desconectar: soltar el adaptador y avisar en el mensaje.
                    await pairing.reloadTelegramAdapter();
                    sendJson(res, 200, { success: true, connected: false, message: 'Telegram desconectado: se borró la configuración del bot.' });
                    return;
                }
                // Guardar token = conectar al instante (sin reiniciar el gateway).
                const reloaded = await pairing.reloadTelegramAdapter();
                sendJson(res, 200, {
                    success: true,
                    connected: true,
                    reloaded,
                    chatId,
                    message: reloaded
                        ? 'Configuración guardada: el bot de Telegram se está conectando… Si no llega el test, envía /start a tu bot y reintenta.'
                        : `Configuración guardada. ${hadToken ? 'Reinicia el gateway para aplicarla.' : 'El poller la tomará automáticamente; reinicia el gateway si no responde.'}`
                });
            }).catch(e => sendJson(res, 500, { success: false, message: errMsg(e) }));
        }
        if (pathname === '/telegram/test' && req.method === 'POST') {
            const controller = new AbortController();
            const closed = () => { if (!res.writableEnded) controller.abort(); };
            res.on('close', closed);
            let idempotencyKey = randomUUID();
            let deliveryChatId = '';
            let directSendStarted = false;
            let directSendSettled = false;
            return readBody(requestBody).then(async b => {
                // Sin token en el cuerpo se usa el ya guardado: verificar no debe exigir reingresarlo.
                const savedToken = String(getSettingsDB().telegramToken || '').trim();
                const requestedToken = typeof b.token === 'string' ? b.token.trim() : '';
                const token = requestedToken || savedToken;
                if (!token) throw telegramFailure('TG_TOKEN_REQUIRED', 'Se requiere el token del bot');
                if (!/^[a-zA-Z0-9:_-]{1,256}$/.test(token)) throw telegramFailure('TG_TOKEN_INVALID', 'El token tiene un formato inválido.');
                idempotencyKey = typeof b.idempotencyKey === 'string' && b.idempotencyKey.trim()
                    ? b.idempotencyKey.trim() : randomUUID();
                if (!/^[a-zA-Z0-9:_-]{1,256}$/.test(idempotencyKey)) {
                    throw telegramFailure('TG_IDEMPOTENCY_KEY_INVALID', 'La clave de esta prueba tiene un formato inválido.');
                }
                let chatId = b.chatId;
                if (!chatId) {
                    const telegramChatIdResolver = pairing.getTelegramChatIdResolver();
                    if (!telegramChatIdResolver) throw telegramFailure('TG_DISCOVERY_UNAVAILABLE', 'Guarda primero el token con el gateway activo, envía /start al bot y vuelve a probar.');
                    chatId = await telegramChatIdResolver(token, { signal: controller.signal });
                }
                if (typeof chatId === 'number' && !Number.isSafeInteger(chatId)) throw telegramFailure('TG_CHAT_ID_INVALID', 'Introduce el Chat ID como texto decimal exacto.');
                chatId = String(chatId);
                if (!/^-?[1-9]\d*$/.test(chatId)) throw telegramFailure('TG_CHAT_ID_INVALID', 'El Chat ID debe ser un identificador decimal válido.');
                deliveryChatId = chatId;
                if (controller.signal.aborted) return;
                const message = '🤖 Test de notificaciones SDK-Bot. ¡La integración de Telegram se ha configurado con éxito!';
                const telegramTestSender = pairing.getTelegramTestSender();
                if (telegramTestSender) {
                    const active = await telegramTestSender({ token, chatId, idempotencyKey, message,
                        signal: controller.signal });
                    if (active?.handled) {
                        const outbox = active.result?._outbox;
                        const delivery = outbox?.state || 'accepted';
                        if (delivery !== 'accepted') {
                            throw Object.assign(telegramFailure('TG_TEST_DELIVERY_UNKNOWN',
                                'El resultado de la prueba no está confirmado.'), {
                                outboundState: delivery, outboundIntentId: outbox?.id
                            });
                        }
                        if (!controller.signal.aborted) sendJson(res, 200, { success: true, delivery,
                            replayed: !!outbox?.replayed, idempotencyKey, chatId });
                        return;
                    }
                }
                directSendStarted = true;
                const result = await telegramRequest({ path: `/bot${token}/sendMessage`, method: 'POST',
                    body: { chat_id: chatId, text: message },
                    signal: controller.signal, timeoutMs: 2000 });
                directSendSettled = true;
                if (!result?.ok) throw telegramFailure('TG_TEST_REJECTED', 'Telegram rechazó el mensaje de prueba. Revisa el token y el Chat ID.');
                if (!controller.signal.aborted) sendJson(res, 200, { success: true, delivery: 'accepted', chatId });
            }).catch(e => {
                if (!controller.signal.aborted) {
                    const code = typeof e.code === 'string' ? e.code : '';
                    const uncertain = e.outboundState === 'delivery_unknown' || e.outboundState === 'sending'
                        || ['OUTBOUND_DELIVERY_UNKNOWN','OUTBOUND_CLAIM_UNCERTAIN','OUTBOUND_IN_PROGRESS',
                            'TG_TEST_DELIVERY_UNKNOWN'].includes(code)
                        || directSendStarted && !directSendSettled && code.startsWith('TG_');
                    sendJson(res, uncertain ? 200 : 400, { success: false,
                        ...(uncertain ? { delivery: 'unknown', idempotencyKey, chatId: deliveryChatId || undefined }
                            : { delivery: 'rejected' }),
                        message: uncertain
                            ? 'No se pudo confirmar si Telegram recibió la prueba. Revisa el chat antes de autorizar otro envío.'
                            : typeof e.code === 'string' && e.code.startsWith('TG_')
                                ? e.message : 'No se pudo procesar la prueba de Telegram.' });
                }
            }).finally(() => { res.removeListener('close', closed); });
        }

        if (pathname === '/commands' && req.method === 'GET') {
            return sendJson(res, 200, { commands: listCommandCatalog() });
        }
        if (pathname === '/command' && req.method === 'POST') {
            return readBody(requestBody).then((b) => runAdminCommand(b.command,
                { channel: 'whatsapp', accountId: pairing.getActiveSock()?.accountId || null, surface: 'panel' }).then((r) => sendJson(res, 200, r)));
        }
        if (pathname === '/notify' && req.method === 'POST') {
            return readBody(requestBody).then(async (b) => {
                const sock = pairing.getActiveSock();
                if (!sock) return sendJson(res, 500, { success: false, message: 'No socket activo' });
                if (!b.jid || !b.message) return sendJson(res, 400, { success: false, message: 'Falta jid o message' });
                const idempotencyKey = b.idempotencyKey || req.headers['idempotency-key'];
                if (typeof idempotencyKey !== 'string' || !idempotencyKey.length || idempotencyKey.length > 256) {
                    return sendJson(res, 400, { success: false, code: 'IDEMPOTENCY_KEY_REQUIRED',
                        message: 'Falta idempotencyKey para evitar envíos duplicados ante un timeout.' });
                }
                try {
                    const sent = await sock.sendMessage(b.jid, b.message, {
                        source: 'notice', idempotencyKey,
                        policy: { kind: 'internal_notify' }
                    });
                    sendJson(res, 200, { success: true, outbound: sent?._outbox || null });
                } catch (e) {
                    const error = /** @type {any} */ (e);
                    sendJson(res, 500, { success: false, code: error?.code || 'NOTIFY_FAILED',
                        idempotencyKey, outboundState: error?.outboundState || null, message: errMsg(error) });
                }
            });
        }
        if (pathname === '/reset' && req.method === 'POST') {
            return readBody(requestBody).then((b) => {
                if (b.confirm !== true) return sendJson(res, 400, { success: false, message: 'Se requiere confirm: true (el front pide confirmación antes de llamar)' });
                return pairing.performReset(!!b.clean, effects.scheduleRestart, effects.requestFactoryReset).then(result => {
                    const unavailable = result.code === 'RESET_FACTORY_DISABLED' || result.code === 'RESET_WIPE_UNAVAILABLE';
                    if (result.success === true && result.code === 'RESET_RESTART_PENDING') {
                        let dispatched = false;
                        const dispatch = () => {
                            if (dispatched) return;
                            dispatched = true;
                            try { effects.scheduleResetRestart(result); }
                            catch (error) { logError.error(`No se pudo despachar el reinicio tras el reset (${safeErrorLabel(error)}).`); }
                        };
                        res.once('finish', dispatch);
                        // If the client disconnects before receiving the response,
                        // the completed reset still must leave its quiescent process.
                        res.once('close', () => { if (!res.writableFinished) dispatch(); });
                    }
                    sendJson(res, unavailable ? 503 : 200, result);
                });
            });
        }
        if (pathname === '/restart' && req.method === 'POST') {
            return readBody(requestBody).then((b) => {
                if (b.confirm !== true) return sendJson(res, 400, { success: false, message: 'Se requiere confirm: true (el front pide confirmación antes de llamar)' });
                return pairing.performRestart(effects.scheduleRestart).then((r) => sendJson(res, 200, r));
            });
        }

        // Agenda: /contacts, /contacts/<key>, /contacts/<key>/estado|perfil
        const cm = /^(?:\/api)?\/contacts(?:\/([^/]+))?(?:\/(estado|perfil))?$/.exec(pathname);
        if (cm) {
            if (req.method === 'GET' && !cm[1]) {
                sendJson(res, 200, listContacts(params));
                return;
            }
            if (req.method === 'GET' && cm[1] && !cm[2]) {
                const detail = getContactDetail(cm[1]);
                if (!detail) return sendJson(res, 404, { error: 'contacto no encontrado' });
                sendJson(res, 200, detail);
                return;
            }
            if (req.method === 'POST' && cm[1] && cm[2]) {
                return readBody(requestBody).then(async (parsed) => {
                    const context = { channel: 'whatsapp', accountId: pairing.getActiveSock()?.accountId || null };
                    const result = cm[2] === 'estado'
                        ? await setContactEstado(cm[1], String(parsed.estado || ''), context)
                        : await setContactPerfil(cm[1], String(parsed.perfil || ''), context);
                    sendJson(res, result.success ? 200 : 400, result);
                }).catch((e) => sendJson(res, 500, { ok: false, error: errMsg(e) }));
            }
        }

        // Perfiles SOUL: /profiles, /profiles/reload, /profiles/import, /profiles/<key>, /profiles/<key>/file
        if ((pathname === '/profiles' || pathname === '/api/profiles') && req.method === 'GET') {
            return getAvailableProfiles()
                .then(list => sendJson(res, 200, { profiles: list }))
                .catch(e => sendJson(res, 500, { error: errMsg(e) }));
        }
        if ((pathname === '/profiles/reload' || pathname === '/api/profiles/reload') && req.method === 'POST') {
            return reloadProfiles()
                .then(r => sendJson(res, 200, r || { success: false, message: 'Brain sin respuesta' }))
                .catch(e => sendJson(res, 500, { error: errMsg(e) }));
        }
        if ((pathname === '/profiles/import' || pathname === '/api/profiles/import') && req.method === 'POST') {
            return readBody(requestBody).then((parsed) => {
                const key = String(parsed.key || '').trim();
                const content = String(parsed.content || '');
                if (!key || !content) {
                    sendJson(res, 400, { success: false, message: 'Se requiere key y content' });
                    return;
                }
                return importProfileFile(key, content).then(result => {
                    if (!result) return sendJson(res, 502, { success: false, message: 'Brain sin respuesta' });
                    if (result.success !== true) {
                        return sendJson(res, 400, { success: false, message: result.detail || result.message || 'El brain rechazó el perfil' });
                    }
                    sendJson(res, 200, result);
                }).catch(e => sendJson(res, 500, { error: errMsg(e) }));
            }).catch(e => sendJson(res, 500, { success: false, message: errMsg(e) }));
        }

        const pm = /^(?:\/api)?\/profiles\/([\w.-]+)(?:\/file)?$/.exec(pathname);
        if (pm) {
            const key = decodeURIComponent(pm[1]);
            if (req.method === 'GET' && pathname.endsWith('/file')) {
                return exportProfileFile(key)
                    .then(f => {
                        if (!f) return sendJson(res, 404, { error: `Perfil '${key}' no encontrado` });
                        sendJson(res, 200, f);
                    })
                    .catch(e => sendJson(res, 500, { error: errMsg(e) }));
            }
            if (req.method === 'GET') {
                return getProfileDetail(key)
                    .then(detail => {
                        if (!detail) return sendJson(res, 404, { error: `Perfil '${key}' no encontrado` });
                        sendJson(res, 200, detail);
                    })
                    .catch(e => sendJson(res, 500, { error: errMsg(e) }));
            }
            if (req.method === 'DELETE') {
                let globalKey = 'default';
                try { globalKey = getGlobalPolicy()?.globalProfileKey || 'default'; } catch { /* settings aún no listas */ }
                if (key === globalKey) {
                    return sendJson(res, 409, {
                        success: false, code: 'PROFILE_IN_USE',
                        message: `El perfil «${key}» es el perfil global. Cambia el perfil global antes de eliminarlo.`
                    });
                }
                const checkUsage = effects.profileUsageCount
                    ? effects.profileUsageCount(key).catch(() => { throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'No se pudo comprobar el uso del perfil.'); })
                    : Promise.resolve(0);
                return checkUsage.then(count => {
                    if (count > 0) {
                        return sendJson(res, 409, {
                            success: false, code: 'PROFILE_IN_USE', count,
                            message: `El perfil «${key}» está asignado a ${count} conversación(es). Reasígnalas antes de eliminarlo.`
                        });
                    }
                    return deleteProfileFile(key)
                        .then(result => {
                            if (!result) return sendJson(res, 502, { success: false, message: 'Brain sin respuesta' });
                            if (result.success !== true) {
                                return sendJson(res, 400, { success: false, message: result.detail || result.message || 'Perfil no eliminado' });
                            }
                            sendJson(res, 200, result);
                        })
                        .catch(e => sendJson(res, 500, { error: errMsg(e) }));
                }).catch(e => sendJson(res, e instanceof BoundaryError ? 503 : 500,
                    { success: false, message: errMsg(e) }));
            }
        }

        sendJson(res, 404, { error: 'not found' });
    }

    return routeApi;
}

module.exports = { createLegacyRouter };
