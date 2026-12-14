// @ts-check
// Router de conversaciones extraído de sessionApi.js.
//
// Agrupa adjuntos, bandeja, detalle, assistance, mensajes, control/takeover,
// conciliación de salidas, búsqueda, lectura y operaciones. Recibe los servicios
// y helpers de frontera por inyección; los imports estables (contratos, errores,
// herramientas) se resuelven aquí. El comportamiento observable se conserva.

const { pipeline } = require("node:stream/promises");
const { assertValid, validate } = require("@sdk-bot/contracts");
const { BoundaryError } = require("../lib/httpBoundary");
const { requireCapability } = require("../lib/panelContext");
const { executeAssistantTool } = require("./assistantTools");
const { normalizeSearchQuery } = require("./conversations/searchQuery");

function createConversationsRouter(deps) {
    const {
        archive, getContacts, getPolicy, getChannelStatus, controlService, getAdapter,
        assistConversation, attachmentStore, readRevisions,
        send, invalid, parseQuery, rejectQuery, encodeCursor, decodeCursor, requireEpoch,
        stableHash, contactProjection, projectConversation, conversationPathId,
        accountStatus, matchesConversation, searchExpression, contentDisposition,
        archiveBoundary, streamEvents, CAPABILITIES, PAGE_SCAN, PAGE_SCAN_MAX
    } = deps;

    return async function routeConversations(req, res, context, pathname, requestBody = Buffer.alloc(0)) {
        const attachmentMatch = /^\/v1\/attachments\/([^/]+)$/.exec(pathname);
        if (req.method === 'GET' && attachmentMatch) {
            rejectQuery(req);
            if (!attachmentStore) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Almacenamiento de adjuntos no disponible.');
            const id = attachmentMatch[1];
            try { assertValid('Id', id); } catch { throw invalid('ID de adjunto inválido.'); }
            const metadata = await archive.attachment({ id });
            if (!metadata) throw new BoundaryError(404, 'NOT_FOUND', 'Adjunto no encontrado o expirado.');
            const conversation = await archive.conversationView({ conversationId: metadata.conversationId, actorId: context.actor.id });
            if (!conversation) throw new BoundaryError(404, 'NOT_FOUND', 'Adjunto no encontrado o expirado.');
            const opened = await attachmentStore.open(id);
            if (!opened) throw new BoundaryError(404, 'NOT_FOUND', 'Adjunto no disponible.');
            res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': contentDisposition(metadata.fileName),
                'Content-Length': String(metadata.size),
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'X-Request-Id': context.requestId
            });
            try { await pipeline(opened.stream, res); }
            catch {
                if (!res.destroyed) res.destroy();
            }
            return;
        }
        if (req.method === 'GET' && pathname === '/v1/events') {
            return await streamEvents(req, res, context, archive);
        }
        if (req.method === 'GET' && pathname === '/v1/conversations') {
            const query = parseQuery(req, 'ConversationsQuery');
            const limit = query.limit ?? 50;
            const filters = {
                channel: query.channel ?? null, accountId: query.accountId ?? null,
                automationMode: query.automationMode ?? null, lifecycle: query.lifecycle ?? null,
                unreadOnly: query.unreadOnly ?? false, search: query.search ?? null
            };
            const nowMs = Date.now();
            const contacts = contactProjection(getContacts(), nowMs);
            const policy = getPolicy();
            const authority = await archive.controlAuthority();
            const readRevision = readRevisions.get(context.actor.id) ?? 0;
            const scope = stableHash({ actorId: context.actor.id, filters, contacts: contacts.revision,
                policyVersion: policy.policyVersion, readRevision });
            const startSnapshot = await archive.snapshot();
            /** @type {{lastActivityAt:string|null,id:string}|null} */
            let position = null;
            if (query.cursor) {
                const cursor = decodeCursor(query.cursor, 'conversations');
                requireEpoch(cursor, startSnapshot);
                if (cursor.scope !== scope || !cursor.snapshot || cursor.snapshot.seq !== startSnapshot.seq) {
                    throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La bandeja cambió; vuelve a cargar la primera página.');
                }
                assertValid('EventCursor', cursor.snapshot);
                position = cursor.position;
                if (!position || (position.lastActivityAt !== null && !validate('Timestamp', position.lastActivityAt).valid)
                    || !validate('Id', position.id).valid) throw invalid('Cursor inválido.');
            }
            const search = searchExpression(filters.search);
            const items = [];
            let lastScanned = position;
            /** @type {{lastActivityAt:string|null,id:string}|null} */
            let nextPosition = null;
            let scanned = 0;
            let exhausted = false;
            let moreMatches = false;
            while (scanned < PAGE_SCAN_MAX && !exhausted && !moreMatches) {
                const batchLimit = Math.min(PAGE_SCAN, PAGE_SCAN_MAX - scanned);
                const rows = await archive.conversationRows({ actorId: context.actor.id,
                    accountId: filters.accountId, channel: filters.channel, before: lastScanned, limit: batchLimit });
                if (!rows.length) { exhausted = true; break; }
                for (const row of rows) {
                    lastScanned = { lastActivityAt: row.last_activity_at, id: row.id };
                    scanned += 1;
                    const conversation = projectConversation(row, contacts, policy, nowMs, authority.mode);
                    if (!matchesConversation(conversation, filters, search, row)) continue;
                    if (items.length === limit) { moreMatches = true; break; }
                    items.push({ conversation, position: lastScanned });
                }
                if (!moreMatches && rows.length < batchLimit) exhausted = true;
            }
            const endSnapshot = await archive.snapshot();
            const endPolicy = getPolicy();
            const endContacts = contactProjection(getContacts(), Date.now());
            if (endSnapshot.dataEpoch !== startSnapshot.dataEpoch) {
                throw new BoundaryError(409, 'DATA_EPOCH_MISMATCH', 'El archivo cambió de época; vuelve a cargar la vista.');
            }
            if (endSnapshot.seq !== startSnapshot.seq) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La bandeja cambió durante la lectura; vuelve a cargarla.');
            }
            if (endPolicy.policyVersion !== policy.policyVersion || endContacts.revision !== contacts.revision
                || (readRevisions.get(context.actor.id) ?? 0) !== readRevision) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El estado de la bandeja cambió durante la lectura; vuelve a cargarla.');
            }
            if (moreMatches && items.length) nextPosition = items[items.length - 1].position;
            else if (!exhausted && lastScanned) nextPosition = lastScanned;
            const nextCursor = nextPosition ? encodeCursor({ v: 1, kind: 'conversations', epoch: startSnapshot.dataEpoch,
                snapshot: startSnapshot, scope, position: nextPosition }) : null;
            const body = assertValid('ConversationsResponse', {
                items: items.map(item => item.conversation), nextCursor, snapshot: startSnapshot
            });
            return send(res, 200, body, context.requestId);
        }
        const assistance = /^\/v1\/conversations\/([^/]+)\/assistance$/.exec(pathname);
        if (req.method === 'POST' && assistance) {
            rejectQuery(req);
            requireCapability(context.actor, 'conversations:read');
            if (!archive || typeof assistConversation !== 'function') {
                throw new BoundaryError(503, 'ASSISTANCE_UNAVAILABLE', 'La asistencia del operador no está disponible.');
            }
            const conversationId = conversationPathId(assistance[1]);
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            if (!validate('ConversationAssistanceRequest', request).valid) throw invalid('Solicitud de asistencia inválida.');
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            if (row.channel !== 'whatsapp') {
                throw new BoundaryError(409, 'ASSISTANCE_CHANNEL_UNAVAILABLE', 'La asistencia de cliente solo está habilitada para conversaciones de WhatsApp.');
            }
            const isAssistanceAllowed = (value, activePolicy) => {
                const allowed = value?.accessPolicy === 'allowed'
                    || value?.accessPolicy === 'neutral' && activePolicy.globalMode === 'allowed_all';
                return allowed && value?.lifecycle === 'open' && !value.requiresReview && value.status === 'confirmed';
            };
            const authority = await archive.controlAuthority();
            if (authority.mode !== 'sqlite' || !authority.serviceReady) {
                throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control de conversaciones no está listo.');
            }
            const control = await archive.controlState(conversationId);
            if (!control) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const policy = getPolicy();
            if (!isAssistanceAllowed(control, policy)) {
                throw new BoundaryError(409, 'ASSISTANCE_NOT_ALLOWED', 'La política o el estado de esta conversación no permite preparar una respuesta.');
            }
            const matchesExpectedSnapshot = value => value.dataEpoch === request.expectedSnapshot.dataEpoch
                && value.seq === request.expectedSnapshot.seq;
            const startSnapshot = await archive.snapshot();
            if (!matchesExpectedSnapshot(startSnapshot)) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El chat cambió; actualiza el historial antes de preparar la asistencia.');
            }
            let archiveContext;
            try {
                archiveContext = await archive.aiContext({ conversationId,
                    expectedContextVersion: request.expectedContextVersion, limit: 80 });
            } catch (error) {
                const errorCode = /** @type {{code?: string}} */ (error)?.code;
                if (errorCode === 'AI_CONTEXT_VERSION_STALE') {
                    throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El contexto del chat cambió; actualízalo antes de preparar la asistencia.');
                }
                throw error;
            }
            if (!archiveContext?.throughMessageId) {
                throw new BoundaryError(409, 'ASSISTANCE_CONTEXT_EMPTY', 'Todavía no hay mensajes disponibles para preparar la asistencia.');
            }
            const sourceMessages = [];
            for (const message of archiveContext.messages) {
                if (message.deletedAt || !['customer', 'ai', 'operator'].includes(message.authorKind)) continue;
                const content = message.content;
                const text = content.type === 'text' ? content.text
                    : content.type === 'oversized' ? '' : content.transcript || content.caption || '';
                if (typeof text !== 'string' || !text.trim()) continue;
                sourceMessages.push({ messageId: message.id, authorKind: message.authorKind,
                    occurredAt: message.occurredAt, content: text.trim() });
            }
            const boundedContext = [];
            let remainingChars = 24000;
            for (const message of sourceMessages.slice(-40).reverse()) {
                if (remainingChars <= 0) break;
                const content = message.content.slice(0, Math.min(4000, remainingChars));
                if (!content.trim()) continue;
                boundedContext.push({ ...message, content });
                remainingChars -= content.length;
            }
            boundedContext.reverse();
            if (!boundedContext.length) {
                throw new BoundaryError(409, 'ASSISTANCE_CONTEXT_EMPTY', 'El hilo reciente no contiene texto o transcripciones para resumir.');
            }
            const contextSnapshot = await archive.snapshot();
            if (!matchesExpectedSnapshot(contextSnapshot)) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El chat cambió; actualiza el historial antes de preparar la asistencia.');
            }
            let generated;
            const brainRequest = { actorId: context.actor.id, conversationId,
                contextVersion: archiveContext.contextVersion, throughMessageId: archiveContext.throughMessageId,
                botProfile: control.profileKey || policy.globalProfileKey || 'default',
                context: boundedContext.map(({ messageId, authorKind, content }) => ({ messageId, authorKind, content })) };
            const toolResults = [];
            try {
                generated = await assistConversation({ ...brainRequest, phase: 'plan', toolResults });
                if (generated?.kind === 'tool_request') {
                    const result = await executeAssistantTool({ archive, actor: context.actor, conversationId,
                        expectedSnapshot: contextSnapshot, request: generated });
                    toolResults.push(result);
                    generated = await assistConversation({ ...brainRequest, phase: 'final', toolResults });
                }
            } catch (error) {
                if (error instanceof BoundaryError) throw error;
                const toolFailure = /** @type {{status?:number,code?:string}} */ (error);
                if (typeof toolFailure?.status === 'number' && typeof toolFailure?.code === 'string') {
                    const status = toolFailure.status === 504 ? 503 : toolFailure.status;
                    throw new BoundaryError(status, toolFailure.code, toolFailure.code === 'TOOL_TIMEOUT'
                        ? 'La búsqueda de contexto excedió su tiempo límite. No se creó ningún mensaje.'
                        : 'No se pudo ejecutar la herramienta solicitada. No se creó ningún mensaje.');
                }
                throw new BoundaryError(503, 'ASSISTANCE_UNAVAILABLE', 'No se pudo generar la asistencia. No se creó ningún mensaje.');
            }
            const endSnapshot = await archive.snapshot();
            if (!matchesExpectedSnapshot(endSnapshot)) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El chat cambió durante la generación; descarta el resultado y vuelve a intentarlo.');
            }
            const endAuthority = await archive.controlAuthority();
            if (endAuthority.mode !== 'sqlite' || !endAuthority.serviceReady) {
                throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control de conversaciones no está listo.');
            }
            const endControl = await archive.controlState(conversationId);
            const endPolicy = getPolicy();
            if (!endControl || !isAssistanceAllowed(endControl, endPolicy)) {
                throw new BoundaryError(409, 'ASSISTANCE_NOT_ALLOWED', 'La política o el estado de esta conversación cambió durante la generación.');
            }
            if (endControl.contextVersion !== archiveContext.contextVersion
                || endControl.controlVersion !== control.controlVersion
                || endPolicy.policyVersion !== policy.policyVersion) {
                throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El control o la política cambiaron durante la generación; actualiza el chat y vuelve a intentarlo.');
            }
            const referenceSources = [...boundedContext];
            for (const result of toolResults) {
                if (!matchesExpectedSnapshot(result.snapshot)) {
                    throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La búsqueda de contexto quedó ligada a otro snapshot.');
                }
                for (const hit of result.hits) {
                    referenceSources.push({ messageId: hit.messageId, occurredAt: hit.occurredAt,
                        authorKind: hit.authorKind, content: hit.snippet });
                }
            }
            const byId = new Map(referenceSources.map(message => [message.messageId, message]));
            const references = ids => {
                if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5 || new Set(ids).size !== ids.length
                    || ids.some(id => typeof id !== 'string' || !byId.has(id))) {
                    throw new BoundaryError(503, 'ASSISTANCE_RESPONSE_INVALID', 'El servicio de asistencia devolvió referencias que no pertenecen a este hilo.');
                }
                return ids.map(messageId => {
                    const source = byId.get(messageId);
                    return { messageId, occurredAt: source.occurredAt, authorKind: source.authorKind };
                });
            };
            if (!generated || generated.kind && generated.kind !== 'final'
                || !Array.isArray(generated.summaryPoints) || generated.summaryPoints.length < 1
                || generated.summaryPoints.length > 6 || typeof generated.draft !== 'string') {
                throw new BoundaryError(503, 'ASSISTANCE_RESPONSE_INVALID', 'El servicio de asistencia devolvió una respuesta inválida.');
            }
            const body = assertValid('ConversationAssistanceResponse', {
                conversationId, contextVersion: archiveContext.contextVersion, throughMessageId: archiveContext.throughMessageId,
                snapshot: contextSnapshot,
                summaryPoints: generated.summaryPoints.map(point => ({ text: point.text, references: references(point.messageIds) })),
                draft: generated.draft, draftReferences: references(generated.draftMessageIds)
            });
            return send(res, 200, body, context.requestId);
        }
        const detail = /^\/v1\/conversations\/([^/]+)$/.exec(pathname);
        if (req.method === 'GET' && detail) {
            rejectQuery(req);
            const conversationId = conversationPathId(detail[1]);
            const snapshot = await archive.snapshot();
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const contacts = contactProjection(getContacts());
            const authority = await archive.controlAuthority();
            const conversation = projectConversation(row, contacts, getPolicy(), Date.now(), authority.mode);
            return send(res, 200, assertValid('ConversationResponse', {
                conversation, channelCapabilities: CAPABILITIES[row.channel], snapshot
            }), context.requestId);
        }
        const pendingResume = /^\/v1\/conversations\/([^/]+)\/pending-resume$/.exec(pathname);
        if (req.method === 'GET' && pendingResume) {
            rejectQuery(req);
            if (!archive) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Archivo de conversaciones no disponible.');
            const conversationId = conversationPathId(pendingResume[1]);
            const authority = await archive.controlAuthority();
            if (authority.mode !== 'sqlite') throw new BoundaryError(503, 'CONTROL_AUTHORITY_NOT_ACTIVE', 'El control de conversaciones aún no está activo.');
            if (!authority.serviceReady) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control no está listo.');
            const result = await archive.pendingResumeMessages({ conversationId });
            if (!result) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            return send(res, 200, assertValid('PendingResumeResponse', result), context.requestId);
        }
        const outboundReconciliations = /^\/v1\/conversations\/([^/]+)\/outbound-reconciliations$/.exec(pathname);
        if (req.method === 'GET' && outboundReconciliations) {
            if (!archive) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Archivo de conversaciones no disponible.');
            const conversationId = conversationPathId(outboundReconciliations[1]);
            const query = parseQuery(req, 'OutboundReconciliationQuery');
            const limit = query.limit ?? 50;
            const authority = await archive.controlAuthority();
            if (authority.mode !== 'sqlite') throw new BoundaryError(503, 'CONTROL_AUTHORITY_NOT_ACTIVE', 'El control de conversaciones aún no está activo.');
            if (!authority.serviceReady) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control no está listo.');
            const scope = stableHash({ actorId: context.actor.id, conversationId,
                state: 'delivery_unknown', sources: ['ai','human'], limit, order: 'createdAt,id:asc' });
            /** @type {{createdAt:string;id:string} | undefined} */
            let after;
            if (query.cursor) {
                const cursor = decodeCursor(query.cursor, 'outbound-reconciliation');
                if (cursor.scope !== scope) throw invalid('El cursor pertenece a otra conversación o sesión.');
                if (!cursor.position || !validate('Timestamp', cursor.position.createdAt).valid
                    || !validate('Id', cursor.position.id).valid) throw invalid('Cursor de conciliación inválido.');
                after = cursor.position;
            }
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const page = await archive.outboundIntents({ conversationId, state: 'delivery_unknown',
                sources: ['ai','human'], ...(after ? { after } : {}), limit: limit + 1 });
            const hasMore = page.length > limit;
            const items = page.slice(0, limit).map(intent => ({
                id: intent.id, conversationId: intent.conversationId, channel: intent.channel, source: intent.source,
                text: typeof intent.payload?.text === 'string' ? intent.payload.text : null,
                clientMessageId: intent.policy?.clientMessageId ?? null,
                createdAt: intent.createdAt, sendingAt: intent.sendingAt, updatedAt: intent.updatedAt,
                errorCode: intent.errorCode
            }));
            const last = items.at(-1);
            const nextCursor = hasMore && last ? encodeCursor({ v: 1, kind: 'outbound-reconciliation', scope,
                position: { createdAt: last.createdAt, id: last.id } }) : null;
            return send(res, 200, assertValid('OutboundReconciliationResponse', { items, nextCursor }), context.requestId);
        }
        const reconcileOutbound = /^\/v1\/conversations\/([^/]+)\/outbound-intents\/([^/]+)\/reconcile$/.exec(pathname);
        if (req.method === 'POST' && reconcileOutbound) {
            rejectQuery(req);
            if (!archive) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Archivo de conversaciones no disponible.');
            const conversationId = conversationPathId(reconcileOutbound[1]);
            const intentId = conversationPathId(reconcileOutbound[2]);
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            if (!validate('ReconcileOutboundIntentRequest', request).valid) throw invalid('Solicitud de conciliación inválida.');
            if (!request.note.trim()) throw invalid('La nota de conciliación es obligatoria.');
            if (request.state === 'accepted' && !request.providerMessageId) {
                throw invalid('Selecciona o indica el ID remoto de la salida aceptada.');
            }
            if (request.state === 'rejected' && request.providerMessageId !== undefined) {
                throw invalid('Una salida rechazada no puede incluir un ID remoto.');
            }
            const authority = await archive.controlAuthority();
            if (authority.mode !== 'sqlite') throw new BoundaryError(503, 'CONTROL_AUTHORITY_NOT_ACTIVE', 'El control de conversaciones aún no está activo.');
            if (!authority.serviceReady) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control no está listo.');
            const conversation = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!conversation) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const control = await archive.controlState(conversationId);
            if (control?.ownerId && control.ownerId !== context.actor.id
                && !context.actor.capabilities.includes('control:override')) {
                throw new BoundaryError(409, 'CONTROL_OWNER_CONFLICT', 'La conversación pertenece a otro operador.');
            }
            let result;
            try {
                result = await archive.reconcileConversationOutboundIntent({ conversationId, intentId,
                    actorId: context.actor.id, state: request.state, note: request.note,
                    ...(request.providerMessageId ? { providerMessageId: request.providerMessageId } : {}) });
            } catch (error) { throw archiveBoundary(error); }
            return send(res, 200, assertValid('ReconcileOutboundIntentResponse', {
                status: result.status, intentId: result.intent.id, state: result.intent.state,
                reconciledAt: result.intent.reconciledAt
            }), context.requestId);
        }
        const messageSearch = /^\/v1\/conversations\/([^/]+)\/search$/.exec(pathname);
        if (req.method === 'GET' && messageSearch) {
            if (!archive) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Archivo de conversaciones no disponible.');
            const conversationId = conversationPathId(messageSearch[1]);
            const query = parseQuery(req, 'MessageSearchQuery');
            const limit = query.limit ?? 20;
            const normalized = normalizeSearchQuery(query.query);
            const scope = stableHash({ actorId: context.actor.id, conversationId, terms: normalized.terms, limit,
                order: 'occurredAt,id:desc' });
            /** @type {{occurredAt:string;id:string} | undefined} */
            let searchAfter;
            /** @type {import('@sdk-bot/contracts').Contract<'EventCursor'> | undefined} */
            let expectedSnapshot;
            if (query.cursor) {
                const cursor = decodeCursor(query.cursor, 'message-search');
                if (cursor.scope !== scope) throw invalid('El cursor pertenece a otra búsqueda o conversación.');
                if (!cursor.snapshot || !validate('EventCursor', cursor.snapshot).valid
                    || cursor.epoch !== cursor.snapshot.dataEpoch) throw invalid('Cursor de búsqueda inválido.');
                if (!cursor.position || !validate('Timestamp', cursor.position.occurredAt).valid
                    || !validate('Id', cursor.position.id).valid) throw invalid('Cursor de búsqueda inválido.');
                searchAfter = cursor.position;
                expectedSnapshot = cursor.snapshot;
            }
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const page = await archive.searchMessages({ conversationId, query: normalized.terms.join(' '), limit,
                ...(searchAfter && expectedSnapshot ? { after: searchAfter, expectedSnapshot } : {}) });
            const nextCursor = page.nextPosition ? encodeCursor({ v: 1, kind: 'message-search',
                epoch: page.snapshot.dataEpoch, snapshot: page.snapshot, scope, position: page.nextPosition }) : null;
            return send(res, 200, assertValid('MessageSearchResponse', {
                items: page.items, nextCursor, snapshot: page.snapshot
            }), context.requestId);
        }
        const messages = /^\/v1\/conversations\/([^/]+)\/messages$/.exec(pathname);
        if (req.method === 'GET' && messages) {
            const conversationId = conversationPathId(messages[1]);
            const query = parseQuery(req, 'MessagesQuery');
            const limit = query.limit ?? 50;
            const snapshot = await archive.snapshot();
            let before;
            const scope = stableHash({ actorId: context.actor.id, conversationId, order: 'occurredAt,id:asc' });
            if (query.cursor) {
                const cursor = decodeCursor(query.cursor, 'messages');
                requireEpoch(cursor, snapshot);
                if (cursor.scope !== scope) throw invalid('Cursor de mensajes de otra conversación o sesión.');
                before = cursor.position;
                if (!before || !validate('Timestamp', before.occurredAt).valid || !validate('Id', before.id).valid) throw invalid('Cursor inválido.');
            }
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const page = await archive.messagePage({ conversationId, before, limit });
            const oldest = page.items[0];
            const nextCursor = page.hasMore && oldest ? encodeCursor({ v: 1, kind: 'messages', epoch: snapshot.dataEpoch,
                scope, position: { occurredAt: oldest.occurredAt, id: oldest.id } }) : null;
            return send(res, 200, assertValid('MessagesResponse', {
                items: page.items, nextCursor, snapshot
            }), context.requestId);
        }
        if (req.method === 'POST' && messages) {
            rejectQuery(req);
            if (!controlService) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'Servicio de control no disponible.');
            if (!archive || typeof getAdapter !== 'function') throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Envío desde el panel no disponible.');
            const conversationId = conversationPathId(messages[1]);
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            if (!validate('SendMessageRequest', request).valid) throw invalid('Solicitud de mensaje inválida.');
            const idempotencyKey = `panel_${context.actor.id}_${conversationId}_${request.clientMessageId}`;
            const existing = await archive.outboundIntent(idempotencyKey);
            if (existing) {
                const samePayload = await archive.outboundIntentMatchesPayload({ idempotencyKey,
                    payload: { text: request.text, options: {} } });
                if (existing.source !== 'human' || existing.actorId !== context.actor.id
                    || existing.conversationId !== conversationId || samePayload !== true) {
                    throw new BoundaryError(409, 'IDEMPOTENCY_KEY_REUSED', 'El identificador del mensaje ya se usó con otro contenido.');
                }
                if (existing.resultExpired && existing.state !== 'delivery_unknown') {
                    throw new BoundaryError(410, 'IDEMPOTENCY_RESULT_EXPIRED', 'El resultado de este envío venció. Actualiza el hilo antes de crear otra respuesta.');
                }
                if (existing.state === 'accepted') {
                    const message = existing.providerMessageId
                        ? await archive.messageByProviderId({ conversationId, providerMessageId: existing.providerMessageId }) : null;
                    if (!message) throw new BoundaryError(409, 'OUTBOUND_DELIVERY_UNKNOWN', 'El envío se aceptó, pero el mensaje no pudo reconciliarse con el historial. Revisa el chat antes de volver a enviarlo.');
                    return send(res, 202, assertValid('SendMessageResponse', {
                        messageId: message.id, clientMessageId: request.clientMessageId
                    }), context.requestId);
                }
                if (existing.state === 'delivery_unknown') {
                    throw new BoundaryError(409, 'OUTBOUND_DELIVERY_UNKNOWN', 'El proveedor pudo haber recibido el mensaje. Revisa el chat antes de intentar enviarlo de nuevo.');
                }
                if (existing.state === 'sending') {
                    throw new BoundaryError(409, 'OUTBOUND_IN_PROGRESS', 'El envío sigue pendiente de confirmación.');
                }
                if (existing.state === 'rejected') {
                    throw archiveBoundary(Object.assign(new Error(existing.errorCode || 'OUTBOUND_REJECTED'), {
                        code: existing.errorCode || 'OUTBOUND_REJECTED'
                    }));
                }
            }
            const authority = await archive.controlAuthority();
            if (authority.mode !== 'sqlite') throw new BoundaryError(503, 'CONTROL_AUTHORITY_NOT_ACTIVE', 'El control de conversaciones aún no está activo.');
            if (!authority.serviceReady) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'El servicio de control no está listo.');
            const state = await archive.controlState(conversationId);
            if (!state) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            if (state.controlVersion !== request.expectedVersion || state.status !== 'confirmed'
                || state.automationMode !== 'human' || state.lifecycle !== 'open' || state.requiresReview
                || state.accessPolicy === 'ignored') {
                throw new BoundaryError(409, 'CONTROL_VERSION_CONFLICT', 'El control cambió o la conversación aún no está disponible para responder. Actualiza el chat.');
            }
            if (!state.ownerId) {
                throw new BoundaryError(409, 'CONTROL_OWNER_CONFLICT', 'La atención humana aún no está asignada. Toma el control antes de responder.');
            }
            if (state.ownerId !== context.actor.id) {
                throw new BoundaryError(409, 'CONTROL_OWNER_CONFLICT', 'La conversación pertenece a otro operador.');
            }
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            const address = await archive.conversationAddress({ conversationId });
            if (!row || !address || address.accountId !== row.account_id || address.channel !== row.channel) {
                throw new BoundaryError(409, 'IDENTITY_AMBIGUOUS', 'No hay una identidad canónica segura para enviar a este chat.');
            }
            if (request.handledThroughInboundSeq !== undefined
                && BigInt(request.handledThroughInboundSeq) > BigInt(row.inbound_seq)) {
                throw new BoundaryError(409, 'CONTROL_VERSION_CONFLICT', 'Los mensajes visibles cambiaron. Actualiza el chat antes de responder.');
            }
            if (!CAPABILITIES[address.channel].reply || accountStatus(getChannelStatus(address.channel, address.accountId)) !== 'connected') {
                throw new BoundaryError(409, 'CHANNEL_NOT_READY', 'Conecta la cuenta del canal antes de enviar.');
            }
            const adapter = getAdapter(address.channel, address.accountId);
            if (!adapter || adapter.accountId !== address.accountId) {
                throw new BoundaryError(409, 'CHANNEL_NOT_READY', 'La conexión del canal cambió. Actualiza su estado e inténtalo de nuevo.');
            }
            const policy = await archive.controlPolicy();
            const controlSnapshot = { conversationId, controlVersion: state.controlVersion,
                contextVersion: state.contextVersion, policyVersion: policy.policyVersion };
            let result;
            try {
                result = await adapter.sendMessage(`${address.channel}:${address.exactValue}`, request.text, {
                    source: 'human', actorId: context.actor.id, idempotencyKey, conversationId,
                    controlSnapshot, policy: { clientMessageId: request.clientMessageId,
                        ...(request.handledThroughInboundSeq !== undefined
                            ? { handledThroughInboundSeq: request.handledThroughInboundSeq } : {}) }, useMarkdown: false
                });
            } catch (error) { throw archiveBoundary(error); }
            const intent = result?._outbox;
            if (!intent?.id || intent.state !== 'accepted') {
                throw new BoundaryError(409, 'OUTBOUND_IN_PROGRESS', 'El envío quedó guardado y espera confirmación.');
            }
            const message = intent.providerMessageId
                ? await archive.messageByProviderId({ conversationId, providerMessageId: intent.providerMessageId }) : null;
            if (!message) throw new BoundaryError(409, 'OUTBOUND_DELIVERY_UNKNOWN', 'El envío se aceptó, pero el mensaje no pudo reconciliarse con el historial. Revisa el chat antes de volver a enviarlo.');
            if (request.handledThroughInboundSeq !== undefined) {
                try {
                    const read = await archive.markRead({ conversationId, actorId: context.actor.id,
                        throughInboundSeq: request.handledThroughInboundSeq });
                    if (read) readRevisions.set(context.actor.id, (readRevisions.get(context.actor.id) ?? 0) + 1);
                } catch { /* A successful provider send stays successful if the local read cursor needs a retry. */ }
            }
            return send(res, 202, assertValid('SendMessageResponse', {
                messageId: message.id, clientMessageId: request.clientMessageId
            }), context.requestId);
        }
        const read = /^\/v1\/conversations\/([^/]+)\/read$/.exec(pathname);
        if (req.method === 'POST' && read) {
            rejectQuery(req);
            const conversationId = conversationPathId(read[1]);
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            if (!validate('ReadRequest', request).valid) throw invalid('Cursor de lectura inválido.');
            const result = await archive.markRead({ conversationId, actorId: context.actor.id,
                throughInboundSeq: request.throughInboundSeq });
            if (!result) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            readRevisions.set(context.actor.id, (readRevisions.get(context.actor.id) ?? 0) + 1);
            return send(res, 200, assertValid('ReadResponse', result), context.requestId);
        }
        const takeover = /^\/v1\/conversations\/([^/]+)\/(takeover|release)$/.exec(pathname);
        if (req.method === 'POST' && takeover) {
            rejectQuery(req);
            if (!controlService) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'Servicio de control no disponible.');
            const conversationId = conversationPathId(takeover[1]);
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            const contract = takeover[2] === 'takeover' ? 'TakeoverRequest' : 'ReleaseRequest';
            if (!validate(contract, request).valid) throw invalid('Solicitud de control inválida.');
            const idempotencyKey = req.headers?.['idempotency-key'];
            if (!validate('IdempotencyKey', idempotencyKey).valid) {
                throw invalid('Falta Idempotency-Key válido.');
            }
            if (request.overrideOwner === true) requireCapability(context.actor, 'control:override');
            if (takeover[2] === 'takeover') {
                const result = await controlService.takeover({ conversationId, actorId: context.actor.id,
                    expectedVersion: request.expectedVersion, overrideOwner: request.overrideOwner === true, idempotencyKey });
                if (result.status === 'pending') {
                    return send(res, 202, assertValid('TakeoverPendingResponse', { operation: result.operation }), context.requestId);
                }
            } else {
                await controlService.release({ conversationId, actorId: context.actor.id,
                    expectedVersion: request.expectedVersion, overrideOwner: request.overrideOwner === true,
                    resumePolicy: request.resumePolicy || 'future_only',
                    pendingInboundIds: request.pendingInboundIds || [], selectionVersion: request.selectionVersion });
            }
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const authority = await archive.controlAuthority();
            const conversation = projectConversation(row, contactProjection(getContacts()), getPolicy(), Date.now(), authority.mode);
            return send(res, 200, assertValid('TakeoverConfirmedResponse', { conversation }), context.requestId);
        }
        const update = /^\/v1\/conversations\/([^/]+)$/.exec(pathname);
        if (req.method === 'PATCH' && update) {
            rejectQuery(req);
            if (!controlService) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'Servicio de control no disponible.');
            const conversationId = conversationPathId(update[1]);
            if (!validate('IdempotencyKey', req.headers?.['idempotency-key']).valid) {
                throw invalid('Falta Idempotency-Key válido.');
            }
            let request;
            try { request = JSON.parse(requestBody.toString('utf8')); }
            catch { throw invalid('Cuerpo JSON inválido.'); }
            if (!validate('UpdateConversationRequest', request).valid) throw invalid('Solicitud de actualización inválida.');
            await controlService.updateConversation({ conversationId, actorId: context.actor.id,
                expectedVersion: request.expectedVersion, lifecycle: request.lifecycle,
                accessPolicy: request.accessPolicy, profileKey: request.profileKey });
            const row = await archive.conversationView({ conversationId, actorId: context.actor.id });
            if (!row) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
            const authority = await archive.controlAuthority();
            const conversation = projectConversation(row, contactProjection(getContacts()), getPolicy(), Date.now(), authority.mode);
            return send(res, 200, assertValid('TakeoverConfirmedResponse', { conversation }), context.requestId);
        }
        const operation = /^\/v1\/operations\/([^/]+)$/.exec(pathname);
        if (req.method === 'GET' && operation) {
            rejectQuery(req);
            if (!controlService) throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'Servicio de control no disponible.');
            const operationId = conversationPathId(operation[1]);
            const result = await controlService.operation(operationId);
            if (!result) throw new BoundaryError(404, 'NOT_FOUND', 'Operación no encontrada.');
            return send(res, 200, assertValid('Operation', result), context.requestId);
        }
        throw new BoundaryError(404, 'NOT_FOUND', 'Ruta todavía no disponible.');
    };
}

module.exports = { createConversationsRouter };
