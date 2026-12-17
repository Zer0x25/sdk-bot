// @ts-check
/**
 * 🔌 BUS INTERNO del gateway (tercer proceso: el panel web lo consume).
 *
 * Antes el panel (adminWebServer) vivía DENTRO del proceso del gateway y
 * recibía el socket/QR por llamadas directas en memoria. Eso acoplaba el
 * panel al bot: al detener el gateway se caía el panel.
 *
 * Ahora el gateway EXPONE un bus HTTP local (solo 127.0.0.1) por el que el
 * panel (proceso aparte) se entera del QR, los logs y el estado, y envía
 * comandos/pairing/reset. El gateway sigue siendo dueño del socket de
 * Baileys; el bus es solo el canal de transporte entre procesos.
 *
 * Endpoints legacy (firma obligatoria al configurar SDK_PANEL_GATEWAY_SECRET;
 * compatibilidad sin secreto solo para instalación local no expuesta):
 *   API v1     → requiere actor firmado y capacidad; incluye sesión y lectura
 *   GET  /qr       → SSE estado del QR (data URL PNG o null) + sesión
 *   GET  /logs     → SSE stream del log del gateway (y /logs?component=brain)
 *   GET  /status   → JSON buildStatus()
 *   GET  /commands → catálogo único de comandos admin (para la consola)
 *   POST /pairing  → body {phone} → pide código de enlace o abre ventana QR
 *   POST /command  → body {command} → ejecuta comando admin (sock virtual)
 *   POST /reset    → body {confirm,clean} → borra sesión / reset limpio
 *   POST /restart  → body {confirm} → reinicia el gateway (sin borrar sesión)
 *
 * El gateway llama a setSock(sock) / handleConnectionUpdate(update) cuando
 * Baileys emite eventos; el bus los difunde por SSE a los clientes (panel).
 *
 * Organización (U4b): la máquina de estado de pairing/QR vive en
 * internalBusPairing.js (`createPairingBus`), el enrutado legacy en
 * internalBusRoutes.js (`createLegacyRouter`) y aquí queda el transporte:
 * servidor HTTP, verificación de firma, lifecycle de reset y la API pública
 * del módulo, intacta para runtime y tests.
 */
const http = require('http');
const { URL } = require('url');
const { createVerifier } = require('../lib/panelContext');
const { readBytes, sendError, BoundaryError } = require('../lib/httpBoundary');
const { createSessionApi } = require('./sessionApi');
const { createResetLifecycle } = require('./resetLifecycle');
const { createLegacyProcessEffects } = require('./legacyProcessEffects');
const { requestConversationAssistance } = require('./brainService');
const { getGlobalPolicy } = require('../config');
const {
    getBrainHealth, getAvailableProfiles,
    getAiConfig, createAiProvider, updateAiProvider, deleteAiProvider,
    setAiRouting, getAiModels, refreshAiModels,
    testAiProvider, getAiAudit, getAiAudioCapabilities, probeAiAudio,
    getPersonaPolicy, patchPersonaPolicy, getPersonaPresets, getPersonaAudit,
    testPersonaGuard, getPersonaGuardEvents, setPersonaGuardFalsePositive, getPersonaStats,
    getPersonaWikiFacts, createPersonaWikiFact, retractPersonaWikiFact,
    getPersonaWikiProposals, createPersonaWikiProposal, approvePersonaWikiProposal,
    rejectPersonaWikiProposal, runPersonaCuration, getPersonaCurationRuns,
    getPersonaProfiles, putPersonaProfileSidecar, rollbackPersonaProfileSidecar,
    getPersonaContactOverrides, putPersonaContactOverride, deletePersonaContactOverride,
    getPersonaContactOverrideAudit, getPersonaAnalytics
} = require('./brainService');
const { getContactsDB, getSettingsDB } = require('./db');
const { runAdminCommand } = require('./adminCommandRunner');
const { setNumberState, setContactProfile } = require('./stateService');
const { findKeyByDigits } = require('./contactsRepository');
const { createContactStore } = require('./internalBusContacts');
const { createPairingBus } = require('./internalBusPairing');
const { createLegacyRouter } = require('./internalBusRoutes');
const {
    lockFiles, requestCoordinatedFactoryReset, restartGatewayProcess
} = require('./factoryReset');
const { scheduleResetRestart } = require('./resetRestartDispatcher');
const { errMsg, safeErrorLabel, cat } = require('./logger');

const log = cat('CORE');
const logError = cat('ERROR');

const pairing = createPairingBus({
    getBrainHealth,
    getSettingsDB,
    // Perezoso a propósito: '../index' aún se está cargando cuando el bus arranca.
    getTelegramAdapter: () => require('../index').getAdapter('telegram'),
    lockFiles,
    requestCoordinatedFactoryReset,
    restartGatewayProcess
});
const contactStore = createContactStore({
    getContactsDB, findKeyByDigits, setNumberState, setContactProfile
});
const routeApi = createLegacyRouter({ pairing, contactStore });

function isConfirmedFactoryResetRequest(pathname, method, body) {
    if (pathname !== '/reset' || method !== 'POST') return false;
    try {
        const parsed = JSON.parse(body.toString('utf8'));
        return parsed.confirm === true && parsed.clean === true;
    } catch {
        return false;
    }
}

/** Arranca el bus interno. Siempre (no depende de SDK_ADMIN_WEB_ENABLED). */
function startInternalBus(opts = {}) {
    const port = opts.port ?? Number(process.env.INTERNAL_BUS_PORT || 5400);
    const host = process.env.INTERNAL_BUS_HOST || '127.0.0.1';
    const secret = process.env.SDK_PANEL_GATEWAY_SECRET || '';
    const signedRequired = Boolean(secret) || process.env.NODE_ENV === 'production' ||
        !['127.0.0.1', '::1', 'localhost'].includes(host);
    const verify = createVerifier({ secret });
    const sessionApi = createSessionApi(() => { getSettingsDB(); return getGlobalPolicy(); }, opts.archive,
        getContactsDB, opts.getChannelStatus, opts.controlService, opts.getAdapter,
        async () => (await getAvailableProfiles()) || [], opts.attachmentStore,
        opts.assistConversation || requestConversationAssistance,
        { getAiConfig,
            createAiProvider: async provider => { const result = await createAiProvider(provider); opts.onAiMutation?.(); return result; },
            updateAiProvider: async (id, updates) => { const result = await updateAiProvider(id, updates); opts.onAiMutation?.(); return result; },
            deleteAiProvider: async (id, version) => { const result = await deleteAiProvider(id, version); opts.onAiMutation?.(); return result; },
            setAiRouting: async (version, cascade) => { const result = await setAiRouting(version, cascade); opts.onAiMutation?.(); return result; },
            getAiModels, refreshAiModels, testAiProvider, getAiAudit,
            getAiAudioCapabilities,
            probeAiAudio: async (providerId, modelId) => { const result = await probeAiAudio(providerId, modelId); opts.onAiMutation?.(); return result; } },
        { getPersonaPolicy,
            patchPersonaPolicy: async (input, meta) => { const result = await patchPersonaPolicy(input, meta); opts.onAiMutation?.(); return result; },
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
            getPersonaAnalytics });
    const lifecycle = opts.lifecycle ?? createResetLifecycle();
    const effects = {
        ...createLegacyProcessEffects(lifecycle, opts.processEffectDeps),
        requestFactoryReset: opts.requestFactoryReset || requestCoordinatedFactoryReset,
        scheduleResetRestart: opts.scheduleResetRestart || scheduleResetRestart,
        profileUsageCount: opts.profileUsageCount || (async key => {
            if (!opts.archive?.countConversationsByProfile) return 0;
            return await opts.archive.countConversationsByProfile({ profileKey: key });
        })
    };
    const server = http.createServer(async (req, res) => {
        let u;
        try { u = new URL(req.url || '/', 'http://gateway.local'); }
        catch { sendError(res, new BoundaryError(422, 'VALIDATION_ERROR', 'URL inválida.')); return; }
        const pathname = u.pathname;
        const v1 = pathname === '/v1' || pathname.startsWith('/v1/');
        let context;
        const respondWithError = error => {
            if (res.destroyed || res.writableEnded) return;
            if (v1 || signedRequired || error instanceof BoundaryError) sendError(res, error, context?.requestId);
            else if (res.headersSent) res.destroy();
            else sendJsonLegacy(res, 500, { error: errMsg(error) });
        };

        try {
            // Authenticate before the reset gate. Read the full request before
            // admitting work so an incomplete upload cannot hold the drain.
            if ((v1 || signedRequired) && !secret) {
                throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Frontera del panel sin configurar.');
            }
            const body = await readBytes(req);
            if (v1 || signedRequired) context = verify(req, body);
            if (res.destroyed) return;
            if (lifecycle.phase !== 'ready') {
                throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Gateway no admite trabajo durante el reset.');
            }

            const sse = req.method === 'GET' && ['/logs', '/qr', '/v1/events'].includes(pathname);
            if (sse) {
                const closed = new Promise(resolve => { res.once('close', resolve); });
                const unregister = lifecycle.registerStream(() => {
                    res.destroy();
                    return closed;
                });
                res.once('close', unregister);
            }

            await lifecycle.trackOperation(async () => {
                // A client disconnect does not retire the route's business work.
                // Report ordinary route failures without accumulating them in the lifecycle.
                try {
                    if (v1) await sessionApi(req, res, context, pathname, body);
                    else await routeApi(req, res, pathname, u.searchParams, body, effects);
                } catch (error) { respondWithError(error); }
            }, { resetInitiator: isConfirmedFactoryResetRequest(pathname, req.method || '', body) });
        } catch (error) { respondWithError(error); }
    });
    server.on('error', (e) => logError.error(`🔌 [BUS] Error en bus interno (${safeErrorLabel(e)}).`));
    server.listen(port, host, () => {
        log.info(`🔌 [BUS] Bus interno en http://${host}:${port} (panel web lo consume aquí)`);
    });

    return server;
}

function sendJsonLegacy(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
}

module.exports = {
    startInternalBus, runAdminCommand,
    setSock: pairing.setSock, clearSock: pairing.clearSock,
    handleConnectionUpdate: pairing.handleConnectionUpdate,
    setQrRefresh: pairing.setQrRefresh, setPairingCodeRequester: pairing.setPairingCodeRequester,
    setResetReconnect: pairing.setResetReconnect, setTelegramReloader: pairing.setTelegramReloader,
    setTelegramChatIdResolver: pairing.setTelegramChatIdResolver,
    setTelegramTestSender: pairing.setTelegramTestSender,
    requestPairing: pairing.requestPairing, performReset: pairing.performReset,
    performRestart: pairing.performRestart, wsReadyState: pairing.wsReadyState,
    qrPayload: pairing.qrPayload, notifyAdmin: pairing.notifyAdmin,
    resetInProgressForTests: pairing.resetInProgressForTests,
    setQrTtlForTests: pairing.setQrTtlForTests, resetQrForTests: pairing.resetQrForTests,
    setPairingCodeTimeoutForTests: pairing.setPairingCodeTimeoutForTests,
    isQrWindowOpen: pairing.isQrWindowOpen,
    isGatewayServiceActiveForTests: pairing.isGatewayServiceActive
};
