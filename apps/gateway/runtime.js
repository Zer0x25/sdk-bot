const { state, BRAIN_API_BASE, BRAIN_API_KEY } = require('./config');
const { bulkUpsertContactsMetadata, cleanContactsDB, contactStore, contactIdentityFromRaw } = require('./services/contactsRepository');
const contactSyncQueue = require('./services/contactSyncQueue');
const { flushToDisk } = require('./services/db');
const { getCountryFromPhone } = require('./services/metadataService');
const { handleIncomingMessage, handlePresenceUpdate, drainConversation, drainAllConversations, stopForReset: stopMessageHandler } = require('./handlers/messageHandler');
const messageQueue = require('./services/messageQueue');
const broadcastService = require('./services/broadcastService');
const { startStatusServer, channels } = require('./services/statusServer');
const chatStore = require('./store/chatStore');
const messageSyncQueue = require('./services/messageSyncQueue');
const { isWiping, setResetCoordinator } = require('./services/factoryReset');
const { completeCleanReset, releaseCleanResetConfirmation } = require('./services/resetCleanFlow');
const { requestBrainReset } = require('./services/brainResetClient');
const { createResetCoordinator } = require('./services/resetCoordinator');
const { closeGatewayResetResources } = require('./services/gatewayResetCloser');
const { registerGatewayResetWriters, registerGatewayResetRetention } = require('./services/gatewayResetWriters');
const { createResetLifecycle } = require('./services/resetLifecycle');
const { createRuntimeResetWipe } = require('./services/runtimeResetWipe');
const { cat, safeErrorLabel, logWriter } = require('./services/logger');
const internalBus = require('./services/internalBus');
const { setControlService } = require('./services/stateService');

const WhatsappAdapter = require('./adapters/whatsappAdapter');
const TelegramAdapter = require('./adapters/telegramAdapter');
const { createWhatsappPairingCallbacks } = require('./services/whatsappPairing');

const { getConfigValue } = require('./services/configRegistry');
// Límites de precarga leídos en caliente: un PATCH en runtime aplica sin
// reiniciar (los topes se resuelven en cada pasada del store).
chatStore.configure({
    maxPerChat: () => getConfigValue('GATEWAY_PRELOAD_MAX_PER_CHAT', 200),
    chatTtlMs: () => getConfigValue('GATEWAY_PRELOAD_CHAT_TTL_MS', 30 * 60 * 1000),
});
const chatCleanup = chatStore.startCleanup(() => getConfigValue('GATEWAY_PRELOAD_CLEANUP_MS', 10 * 60 * 1000));

const log = cat('CORE');
const logError = cat('ERROR');

// Canales a conectar. `SDK_GATEWAY_CHANNELS` permite una lista separada por
// comas (por ejemplo `telegram`). Vacío = no conectar ningún canal: el gateway
// arranca el archivo/control y el bus, pero no abre transportes externos. Se
// usa en el ensayo de restauración real para no crear un segundo dueño de
// WhatsApp. Sin la variable se conserva el comportamiento histórico.
const configuredChannels = (process.env.SDK_GATEWAY_CHANNELS ?? 'whatsapp,telegram')
    .split(',').map(value => value.trim()).filter(Boolean);
const enabledChannels = new Set(configuredChannels);
for (const channel of configuredChannels) {
    if (channel !== 'whatsapp' && channel !== 'telegram') {
        logError.error(`SDK_GATEWAY_CHANNELS contiene un canal desconocido: ${channel}.`);
        process.exit(1);
    }
}

// 🛡️ GUARDAS DE PROCESO (ADR-004): un rechazo no manejado en un poller,
// cola o handler NO debe tumbar todos los canales de golpe. Se registra y
// se sigue vivo. Solo si el proceso queda visiblemente corrupto (≥4 fallos
// en <60s) se sale con código 1 para que el supervisor (systemd/Docker)
// levante un proceso sano desde el inicio.
let faultStreak = 0;
let lastFaultAt = 0;
/** @param {string} kind @param {any} err */
function noteFault(kind, err) {
    const now = Date.now();
    faultStreak = (now - lastFaultAt < 60000) ? faultStreak + 1 : 1;
    lastFaultAt = now;
    logError.error(`🛡️ [${kind}] #${faultStreak}: ${safeErrorLabel(err)}.`);
    if (kind === 'uncaughtException' && faultStreak >= 4) {
        logError.error('🛡️ Estado posiblemente corrupto: saliendo para reinicio limpio.');
        process.exit(1);
    }
}
process.on('unhandledRejection', (err) => noteFault('unhandledRejection', err));
process.on('uncaughtException', (err) => noteFault('uncaughtException', err));

cleanContactsDB();

// Registry of active adapters
const adapters = new Map();

/**
 * Helper to get a registered adapter by channel name (e.g. 'whatsapp', 'telegram')
 */
function getAdapter(channel) {
    return adapters.get(channel) || null;
}

let conversationArchive;
let archiveRetention;
let legacyDispatchPump;
let telegramAdminInboxPump;
let conversationControl;
let attachmentStore;
async function startGateway(lifecycle) {
    function runChannelWork(channel, work) {
        if (lifecycle.phase !== 'ready') return;
        void lifecycle.trackOperation((_signal, markResetInitiator) =>
            Promise.resolve().then(() => work(markResetInitiator)).catch(error => {
                logError.error(`Evento de ${channel} no procesado (${safeErrorLabel(error)}).`);
            }));
    }

    async function onResetAckUncertain(result) {
        releaseCleanResetConfirmation();
        try {
            await result.adapter.sendMessage(result.remoteJid, {
                text: 'No se confirmó de forma durable el mensaje de confirmación; no se ejecutó el reset. Envía `/reset-clean` y confirma de nuevo.'
            });
        } catch (error) {
            logError.error(`No se pudo informar el ACK incierto del reset (${safeErrorLabel(error)}).`);
        }
    }

    conversationArchive = require('./services/conversations').createArchive();
    await conversationArchive.ready;
    lifecycle.registerQuiescer(() => conversationArchive.pauseMaintenance());
    attachmentStore = require('./services/conversations/attachments').createAttachmentStore({ archive: conversationArchive });
    await attachmentStore.init();
    lifecycle.registerQuiescer(() => attachmentStore.close());
    conversationControl = require('./services/conversations/controlService').createControlService(conversationArchive, {
        drainConversation,
        onResumePending: () => legacyDispatchPump?.trigger(),
        validateProfile: async profileKey => {
            const profiles = await require('./services/brainService').getAvailableProfiles();
            return Array.isArray(profiles) && profiles.some(profile => profile.key === profileKey);
        },
        onPolicyChanged: policy => {
            state.GLOBAL_MODE = policy.globalMode;
            state.CURRENT_PROFILE = policy.globalProfileKey || 'default';
            return drainAllConversations();
        }
    });
    setControlService(conversationControl);
    const controlAuthority = await conversationArchive.controlAuthority();
    if (controlAuthority.mode === 'sqlite') {
        await conversationControl.refreshPolicy();
        const invalidatedQueue = messageQueue.invalidateLegacyReplay();
        if (invalidatedQueue.invalidated) {
            log.warn(`Control SQLite: ${invalidatedQueue.invalidated} trabajos JSONL heredados quedaron archivados sin replay.`);
        }
    }
    await conversationControl.recoverPendingOperations();
    await conversationControl.setServiceReady(true);
    archiveRetention = await require('./services/conversations/retention').startRetention(conversationArchive,
        () => log.error('Archivo: falló la purga diaria; revisar retención.'), attachmentStore,
        groups => require('./services/contextMemoryScheduler').emitExpiredEvidence(groups));
    registerGatewayResetRetention(lifecycle, archiveRetention);
    const { createAudioRouter } = require('./services/audioRouting');
    const audioRouter = createAudioRouter();
    internalBus.startInternalBus({ lifecycle, archive: conversationArchive, attachmentStore, controlService: conversationControl,
        onAiMutation: () => audioRouter.invalidate(),
        getAdapter: (channel, accountId) => {
            const adapter = adapters.get(channel);
            return adapter?.accountId === accountId ? adapter : null;
        },
        getChannelStatus: (channel, accountId) => {
            const adapter = adapters.get(channel);
            if (!adapter || adapter.accountId !== accountId) return 'disconnected';
            return { status: adapter.status, detail: adapter.statusDetail || null };
        } });
    log.info('Iniciando Hub de Canales del Gateway...');

    // 1. Iniciar WhatsApp
    const whatsapp = new WhatsappAdapter({ archive: conversationArchive, attachmentStore, audioRouter });
    if (enabledChannels.has('whatsapp')) adapters.set('whatsapp', whatsapp);
    lifecycle.registerQuiescer(() => whatsapp.stopForReset());

    // Conectar eventos del adaptador de WhatsApp
    whatsapp.on('qr', ({ qr }) => {
        if (lifecycle.phase !== 'ready') return;
        runChannelWork('WhatsApp', () => internalBus.handleConnectionUpdate({ qr }, whatsapp));
        log.info('\n--- ESCANEA ESTE CÓDIGO QR CON TU WHATSAPP ---');
        require('qrcode-terminal').generate(qr, { small: true });
    });

    whatsapp.on('ready', ({ adminPhone, adminLid }) => {
        if (adminPhone) state.ADMIN_PHONE = adminPhone;
        if (adminLid) state.ADMIN_LID = adminLid;
        log.info('👑 ADMIN WA DETECTADO.');
    });

    whatsapp.on('connection', ({ status, detail }) => {
        channels.whatsapp.connection = status;
        channels.whatsapp.reconnectAttempt = whatsapp.reconnectAttempt || 0;
        // 'sin_sesion' | 'logged_out' en standby; null al abrir/reconectar
        channels.whatsapp.lastDisconnectReason = detail || null;
        if (lifecycle.phase !== 'ready') return;
        if (status === 'open') {
            channels.whatsapp.lastConnectAt = new Date().toISOString();
            void legacyDispatchPump.trigger();
        }
        internalBus.handleConnectionUpdate({ connection: status }, whatsapp);
    });

    whatsapp.on('message', stdMsg => {
        if (lifecycle.phase !== 'ready') return;
        // El audio nativo ya quedó archivado antes de emitirse; se procesa directo.
        // Texto/transcripción STT siguen el replay durable del pump.
        if (stdMsg.archiveMessageId && !stdMsg.audio) { void legacyDispatchPump.trigger(); return; }
        runChannelWork('WhatsApp', markResetInitiator => handleIncomingMessage(stdMsg, { onResetInitiator: markResetInitiator }));
    });

    whatsapp.on('capture_status', status => { channels.whatsapp.capture = status; });
    whatsapp.on('archived_message', ({ raw, source }) => {
        if (lifecycle.phase !== 'ready') return;
        if (source === 'live') chatStore.upsertMessage(raw);
        else messageSyncQueue.push([raw]);
    });

    whatsapp.on('raw_message', async () => {
        // Temporarily handling raw Baileys messages if needed
    });

    whatsapp.on('contact_sync', ({ contacts, source }) => {
        if (lifecycle.phase !== 'ready') return;
        log.info(`📇 [${source}] ${contacts.length} contactos encolados`);
        contactSyncQueue.push(contacts);
    });

    whatsapp.on('presence_update', ({ id, presences }) => {
        if (lifecycle.phase !== 'ready') return;
        handlePresenceUpdate(id, presences);
    });

    // 2. Iniciar Telegram
    const telegram = new TelegramAdapter({ archive: conversationArchive, attachmentStore, audioRouter });
    if (enabledChannels.has('telegram')) adapters.set('telegram', telegram);
    lifecycle.registerQuiescer(() => telegram.stopForReset());
    internalBus.setTelegramChatIdResolver((token, options) => telegram.discoverChatId(token, options));
    internalBus.setTelegramTestSender(async ({ token, chatId, idempotencyKey, message }) => {
        if (telegram.token !== token || !telegram.pollerActive || !telegram.accountId) return { handled: false };
        const result = await telegram.sendMessage(`telegram:${chatId}`, message, {
            source: 'system', idempotencyKey, _outboundAccountId: telegram.accountId
        });
        return { handled: true, result };
    });

    legacyDispatchPump = require('./services/conversations/legacyDispatch').createLegacyDispatchPump({
        archive: conversationArchive,
        onResetConfirmed: result => completeCleanReset(result.adapter, result.remoteJid),
        onResetAckUncertain,
        dispatch: async (message, acknowledge) => {
            const result = await handleIncomingMessage(message, {
                onDurableComplete: acknowledge,
                deferResetCoordinator: true
            });
            return result;
        },
        isReady: channel => channels[channel]?.connection === 'open',
        onError: (error) => logError.error(`Replay durable falló (${safeErrorLabel(error)}); queda pendiente.`)
    });
    telegramAdminInboxPump = require('./services/conversations/telegramAdminInbox').createTelegramAdminInboxPump({
        archive: conversationArchive,
        onResetConfirmed: result => completeCleanReset(result.adapter, result.remoteJid),
        onResetAckUncertain,
        dispatch: async message => {
            return handleIncomingMessage(message, { deferResetCoordinator: true });
        },
        isReady: channel => channels[channel]?.connection === 'open',
        onError: error => logError.error(`Comando Telegram quedó con resultado incierto (${safeErrorLabel(error)}); no se repetirá automáticamente.`),
        onUncertain: count => logError.error(`Telegram conserva ${count} comando(s) administrativo(s) con resultado incierto; revisar antes de repetirlos.`)
    });

    lifecycle.registerQuiescer(() => legacyDispatchPump.close());
    lifecycle.registerQuiescer(() => telegramAdminInboxPump.close());

    telegram.on('ready', () => {
        log.info('👑 ADMIN TG DETECTADO.');
    });

    telegram.on('message', stdMsg => {
        if (lifecycle.phase !== 'ready') return;
        // ÚNICO dueño de getUpdates. Los mensajes de clientes usan el replay
        // durable; el texto administrativo se procesa desde su inbox SQLite.
        // El audio nativo ya está archivado: se procesa directo (el pump no lo reenvía).
        if (stdMsg.archiveMessageId && !stdMsg.audio) { void legacyDispatchPump.trigger(); return; }
        runChannelWork('Telegram', markResetInitiator => handleIncomingMessage(stdMsg, { onResetInitiator: markResetInitiator }));
    });
    telegram.on('admin_inbox_pending', () => {
        if (lifecycle.phase === 'ready') void telegramAdminInboxPump.trigger();
    });

    telegram.on('connection', ({ status, detail }) => {
        channels.telegram.connection = status;
        // 'token_invalido' en standby; null al conectar bien
        channels.telegram.lastDisconnectReason = detail || null;
        if (lifecycle.phase !== 'ready') return;
        if (status === 'open') {
            channels.telegram.lastConnectAt = new Date().toISOString();
            void legacyDispatchPump.trigger();
            void telegramAdminInboxPump.trigger();
        }
    });

    // Arrancar conectores
    if (enabledChannels.has('whatsapp')) await whatsapp.connect();
    if (enabledChannels.has('telegram')) await telegram.connect();

    // Inyectar adaptadores y resolutores multi-canal
    if (enabledChannels.has('whatsapp')) {
        messageQueue.setSock(whatsapp);
        broadcastService.setSock(whatsapp);
        internalBus.setSock(whatsapp);
    }
    messageQueue.setAdapterResolver(getAdapter);

    if (enabledChannels.has('whatsapp')) {
        const whatsappPairing = createWhatsappPairingCallbacks({
            whatsapp,
            isQrWindowOpen: internalBus.isQrWindowOpen,
            log: message => log.info(`🔌 [BUS] ${message}`)
        });
        internalBus.setQrRefresh(whatsappPairing.refreshQr);
        internalBus.setPairingCodeRequester(whatsappPairing.requestCode);
    }

    // Reset de pairing desde el panel: reconectar WhatsApp en caliente (nuevo
    // QR) sin matar el gateway. En dev no hay systemd que lo reviva, y el panel
    // es el producto final -> debe quedar usable sin consola.
    if (enabledChannels.has('whatsapp')) {
        internalBus.setResetReconnect(() => {
            log.info('🔌 [BUS] Reset de pairing desde el panel: rehaciendo sesión de WhatsApp (QR nuevo)...');
            return whatsapp.connect({ freshQr: true });
        });
    }

    // Guardar/cambiar el token de Telegram desde el panel reconecta el
    // adaptador en caliente, sin reiniciar el gateway.
    if (enabledChannels.has('telegram')) {
        internalBus.setTelegramReloader(async () => {
            log.info('🔌 [BUS] Config de Telegram cambiada: reconectando adaptador…');
            await telegram.disconnect();
            await telegram.connect();
        });
    }

    // Colas WA Sync
    let agendaProcessed = 0;
    contactSyncQueue.setProcessor(chunk => {
        const batch = [];
        chunk.forEach(c => {
            if (!c || !c.id) return;
            contactStore.set(c.id, c);
            const { phone, lid } = contactIdentityFromRaw(c);
            batch.push({
                phoneNumber: phone,
                lid: lid,
                savedName: c.name || null,
                pushName: c.notify || c.pushName || null,
                verifiedName: c.verifiedName || null,
                isContact: true,
                country: getCountryFromPhone(phone)
            });
        });
        if (batch.length > 0) {
            const accepted = bulkUpsertContactsMetadata(batch);
            agendaProcessed += batch.length;
            log.info(`✅ Cola de agenda: ${batch.length} procesados (${accepted} guardados)`);
        }
        if (contactSyncQueue.pendingCount() === 0) {
            log.info(`✅ Cola de agenda drenada: ${agendaProcessed} contactos procesados en esta conexión`);
        }
    });

    messageSyncQueue.setProcessor(chunk => {
        if (chunk && chunk.length) chatStore.seedMessages(chunk);
    });
}

let exiting = false;
async function handleExit(exitCode = 0) {
    if (exiting) return;
    exiting = true;
    log.info('\n🛑 Señal de apagado recibida. Cerrando de forma segura...');
    // Un cierre de recurso puede quedar esperando una operación del proveedor.
    // Salvo durante un borrado de fábrica, no dejamos el contenedor colgado
    // hasta que Docker lo mate: el flush síncrono ya ocurrió y SQLite es
    // crash-safe, pero un apagado normal debe terminar en una ventana acotada.
    const shutdownDeadline = isWiping() ? null : setTimeout(() => {
        log.warn('⏱️ Cierre excedió 20 s; saliendo para no bloquear el reinicio.');
        process.exit(exitCode);
    }, 20000);
    shutdownDeadline?.unref();
    for (const [, adapter] of adapters.entries()) {
        await adapter.disconnect().catch(() => {});
    }
    if (!isWiping()) flushToDisk();
    try { await legacyDispatchPump?.close(); await telegramAdminInboxPump?.close(); await archiveRetention?.close(); await attachmentStore?.close(); await conversationArchive?.close(); } catch { /* exit after worker terminates */ }
    if (shutdownDeadline) clearTimeout(shutdownDeadline);
    process.exit(exitCode);
}

function start(journal, instance) {
    const lifecycle = createResetLifecycle();
    registerGatewayResetWriters(lifecycle);
    lifecycle.registerQuiescer(stopMessageHandler);
    const resetWipe = createRuntimeResetWipe({ journal, instance, logWriter });
    setResetCoordinator(createResetCoordinator({
        lifecycle,
        journal,
        purge: resetId => requestBrainReset({ baseUrl: BRAIN_API_BASE, apiKey: BRAIN_API_KEY, resetId }),
        closeResources: () => closeGatewayResetResources({
            adapters: adapters.values(),
            pumps: [legacyDispatchPump, telegramAdminInboxPump],
            retention: archiveRetention,
            attachments: attachmentStore,
            archive: conversationArchive,
            logWriter,
        }),
        ...resetWipe
    }));
    process.on('SIGINT', () => { void handleExit(); });
    process.on('SIGTERM', () => { void handleExit(); });
    let ready = false;
    startGateway(lifecycle).then(() => { ready = !exiting; }).catch(() => {
        log.error('No se pudo iniciar el gateway/archivo; se cierra sin admitir canales.');
        void handleExit(1);
    });

    startStatusServer({ isReady: () => ready && !exiting && lifecycle.phase === 'ready' });
    const stopBrainHealthWatch = require('./services/brainService').startBrainHealthWatch();
    lifecycle.registerQuiescer(stopBrainHealthWatch);
    // Compatibilidad: estas colas asumen WhatsApp por ahora.
    const replayInterval = setInterval(() => messageQueue.scheduleFlush(), 30 * 1000).unref();
    broadcastService.setIsConnected(() =>
        (enabledChannels.has('whatsapp') && channels.whatsapp.connection === 'open') ||
        (enabledChannels.has('telegram') && channels.telegram.connection === 'open'));
    const broadcastInterval = setInterval(() => { void broadcastService.tick(); }, 10 * 1000).unref();
    lifecycle.registerTimer(() => chatCleanup.stop());
    for (const timer of [replayInterval, broadcastInterval]) {
        lifecycle.registerTimer(() => clearInterval(timer));
    }
}

module.exports = { start, getAdapter };
