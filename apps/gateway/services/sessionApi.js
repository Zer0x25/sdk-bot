// @ts-check
const { assertValid, validate } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');
const { requireCapability } = require('../lib/panelContext');
const { isHandoffActive } = require('./contactsRepository');
const { createStreamHelpers } = require('./sessionApiStream');
const { createAiRouter } = require('./sessionApiAi');
const { createProfilesRouter } = require('./sessionApiProfiles');
const { createPersonaRouter } = require('./sessionApiPersona');
const { createEventStream } = require('./sessionApiEvents');
const { createConversationsRouter } = require('./sessionApiConversations');
const { createContactsRouter } = require('./sessionApiContacts');

const PAGE_SCAN = 250;
const PAGE_SCAN_MAX = 5000;
const CAPABILITIES = {
    whatsapp: { historySync: true, attachments: true, reply: true, edit: false, deliveryReceipt: false, readReceipt: false },
    telegram: { historySync: false, attachments: true, reply: true, edit: false, deliveryReceipt: false, readReceipt: false }
};

function capabilityFor(method, pathname) {
    if (method === 'GET' && (/^\/v1\/(session|accounts|contacts|profiles(?:\/inheritance)?|summary|conversations(?:\/[^/]+(?:\/(?:messages|pending-resume|outbound-reconciliations|search))?)?|operations\/[^/]+|events)$/.test(pathname)
        || /^\/v1\/attachments\/[0-9a-f-]{36}$/.test(pathname))) return 'conversations:read';
    if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/(takeover|release)$/.test(pathname)) return 'control:write';
    if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/assistance$/.test(pathname)) return 'admin:write';
    if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/messages$/.test(pathname)) return 'messages:send';
    if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/outbound-intents\/[^/]+\/reconcile$/.test(pathname)) return 'messages:send';
    if (method === 'POST' && /^\/v1\/conversations\/[^/]+\/read$/.test(pathname)) return 'conversations:read';
    if (method === 'PATCH' && /^\/v1\/conversations\/[^/]+$/.test(pathname)) return 'conversations:write';
    if (method === 'PATCH' && /^\/v1\/contacts\/[^/]+$/.test(pathname)) return 'conversations:write';
    if (method === 'GET' && pathname === '/v1/config') return 'admin:write';
    if (method === 'PATCH' && pathname === '/v1/config') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/config/audit') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/policy') return 'admin:write';
    if (method === 'PATCH' && pathname === '/v1/persona/policy') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/presets') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/audit') return 'admin:write';
    if (method === 'POST' && pathname === '/v1/persona/guard/test') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/guard/events') return 'admin:write';
    if (method === 'PATCH' && /^\/v1\/persona\/guard\/events\/[^/]+$/.test(pathname)) return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/stats') return 'admin:write';
    if (method === 'GET' && ['/v1/persona/analytics', '/v1/persona/profiles',
        '/v1/persona/contact-overrides', '/v1/persona/contact-overrides/audit'].includes(pathname)) return 'admin:write';
    if (method === 'PUT' && /^\/v1\/persona\/profiles\/[^/]+\/sidecar$/.test(pathname)) return 'admin:write';
    if (method === 'POST' && /^\/v1\/persona\/profiles\/[^/]+\/sidecar\/rollback$/.test(pathname)) return 'admin:write';
    if (['PUT', 'DELETE'].includes(method) && /^\/v1\/persona\/contact-overrides\/[^/]+$/.test(pathname)) return 'admin:write';
    if (['GET', 'POST'].includes(method) && pathname === '/v1/persona/wiki/general') return 'admin:write';
    if (method === 'POST' && /^\/v1\/persona\/wiki\/general\/[^/]+\/retract$/.test(pathname)) return 'admin:write';
    if (['GET', 'POST'].includes(method) && pathname === '/v1/persona/wiki/general/proposals') return 'admin:write';
    if (method === 'POST' && /^\/v1\/persona\/wiki\/general\/proposals\/[^/]+\/(approve|reject)$/.test(pathname)) return 'admin:write';
    if (method === 'POST' && pathname === '/v1/persona/curation/run') return 'admin:write';
    if (method === 'GET' && pathname === '/v1/persona/curation/runs') return 'admin:write';
    if (pathname.startsWith('/v1/ai/')) return 'admin:write';
    return null;
}

function invalid(message = 'Parámetros inválidos.') {
    return new BoundaryError(422, 'VALIDATION_ERROR', message);
}

const { stableHash, encodeCursor, decodeCursor, requireEpoch, lastEventCursor, sseFrame, resyncEvent } = createStreamHelpers(invalid);
const routeAi = createAiRouter({ send, invalid, aiQuery, aiBoundaryError });
const streamEvents = createEventStream({ rejectQuery, lastEventCursor, sseFrame, resyncEvent, invalid });

function aiBoundaryError(error) {
    if (error instanceof BoundaryError) return error;
    const status = error?.status;
    const code = typeof error?.code === 'string' ? error.code : 'AI_SERVICE_ERROR';
    if (status === 401) return new BoundaryError(401, 'UNAUTHENTICATED', 'Sesión vencida.');
    if (status === 403) return new BoundaryError(403, 'FORBIDDEN', 'Permiso insuficiente.');
    if (status === 404) return new BoundaryError(404, 'NOT_FOUND', 'Proveedor no encontrado.');
    if (status === 409 && code === 'VERSION_CONFLICT') {
        return new BoundaryError(409, 'VERSION_CONFLICT', `Versión obsoleta. Actual: ${error.currentVersion ?? '?'}.`);
    }
    if (status === 409) return new BoundaryError(409, 'PROVIDER_IN_USE', 'El proveedor está en uso por la cascada.');
    if (status === 422) return invalid('Configuración de IA inválida.');
    return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'El servicio de IA no está disponible.');
}

function aiQuery(req, allowed) {
    const url = new URL(req.url || '/', 'http://gateway.local');
    const values = new Map();
    for (const [key, value] of url.searchParams) {
        if (!allowed.includes(key) || values.has(key)) throw invalid();
        if (key === 'query' && value.length > 128) throw invalid();
        if ((key === 'offset' || key === 'limit') && !/^[0-9]{1,3}$/.test(value)) throw invalid();
        values.set(key, value);
    }
    const params = new URLSearchParams(Array.from(values.entries()));
    return params.toString() ? `?${params}` : '';
}

function contentDisposition(fileName) {
    const encoded = encodeURIComponent(fileName).replace(/[!'()*]/g,
        character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    return `attachment; filename="attachment"; filename*=UTF-8''${encoded}`;
}

function currentUrl(req) {
    try { return new URL(req.url || '/', 'http://gateway.local'); }
    catch { throw invalid('URL inválida.'); }
}

function parseQuery(req, contract) {
    const url = currentUrl(req);
    const allowed = contract === 'ConversationsQuery'
        ? new Set(['cursor', 'limit', 'channel', 'accountId', 'automationMode', 'lifecycle', 'unreadOnly', 'search'])
        : contract === 'ContactDirectoryQuery'
            ? new Set(['cursor', 'limit', 'search', 'accessPolicy', 'soloSinConversacion'])
            : contract === 'SummaryQuery' ? new Set(['from', 'to'])
                : contract === 'MessageSearchQuery' ? new Set(['query', 'cursor', 'limit'])
                    : contract === 'ProfileInheritanceQuery' ? new Set(['cursor', 'limit']) : new Set(['cursor', 'limit']);
    const values = new Map();
    for (const [key, value] of url.searchParams) {
        if (!allowed.has(key) || values.has(key)) throw invalid();
        values.set(key, value);
    }
    const result = {};
    if (contract === 'SummaryQuery') {
        if (values.has('from')) result.from = values.get('from');
        if (values.has('to')) result.to = values.get('to');
    }
    if (values.has('cursor')) result.cursor = values.get('cursor');
    if (values.has('limit')) {
        const raw = values.get('limit');
        if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw invalid();
        result.limit = Number(raw);
    }
    for (const key of ['channel', 'accountId', 'automationMode', 'lifecycle', 'search', 'query', 'accessPolicy']) {
        if (values.has(key)) result[key] = values.get(key);
    }
    if (values.has('unreadOnly')) {
        const value = values.get('unreadOnly');
        if (value !== 'true' && value !== 'false') throw invalid();
        result.unreadOnly = value === 'true';
    }
    if (values.has('soloSinConversacion')) {
        const value = values.get('soloSinConversacion');
        if (value !== 'true' && value !== 'false') throw invalid();
        result.soloSinConversacion = value === 'true';
    }
    if (!validate(contract, result).valid) throw invalid();
    return result;
}

function rejectQuery(req) {
    if ([...currentUrl(req).searchParams].length) throw invalid();
}

function conversationPathId(segment) {
    let value;
    try { value = decodeURIComponent(segment); }
    catch { throw invalid('Identificador inválido.'); }
    if (!validate('Id', value).valid) throw invalid('Identificador inválido.');
    return value;
}

function safeString(value) {
    if (typeof value !== 'string') return null;
    const input = value.trim().normalize('NFC');
    let cleaned = '';
    for (let i = 0; i < input.length; i += 1) {
        const unit = input.charCodeAt(i);
        if (unit >= 0xd800 && unit <= 0xdbff) {
            const next = input.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) { cleaned += input[i] + input[i + 1]; i += 1; }
            else cleaned += '\ufffd';
        } else if (unit >= 0xdc00 && unit <= 0xdfff) cleaned += '\ufffd';
        else cleaned += input[i];
    }
    if (!cleaned) return null;
    return Array.from(cleaned).slice(0, 200).join('');
}

function phoneDigits(value) {
    if (typeof value !== 'string' || !/^\+?[0-9 ()-]+$/.test(value)) return null;
    const digits = value.replace(/\D/g, '');
    return digits || null;
}

function exactWhatsappPhone(identity) {
    if (!identity || typeof identity.exactValue !== 'string') return null;
    if (identity.kind === 'whatsapp_jid') {
        return /^([1-9][0-9]{1,14})@s\.whatsapp\.net$/.exec(identity.exactValue)?.[1] ?? null;
    }
    if (identity.kind === 'phone') {
        return /^\+([1-9][0-9]{1,14})$/.exec(identity.exactValue)?.[1] ?? null;
    }
    return null;
}

function exactWhatsappLid(identity) {
    if (!identity || identity.kind !== 'whatsapp_lid' || typeof identity.exactValue !== 'string') return null;
    return /^([1-9][0-9]{0,31})@lid$/.exec(identity.exactValue)?.[1] ?? null;
}

function archivedWhatsappPhones(row) {
    if (row.channel !== 'whatsapp') return new Set();
    const identities = Array.isArray(row.identity_keys) ? row.identity_keys : [];
    return new Set(identities.map(exactWhatsappPhone).filter(Boolean));
}

function legacyContactPhone(row, projection, contact) {
    if (row.channel !== 'whatsapp' || !contact?.record) return null;
    const record = contact.record;
    const lid = phoneDigits(record.lid);
    if (!lid) return null;
    const identities = Array.isArray(row.identity_keys) ? row.identity_keys : [];
    const matchesArchivedLid = identities.some(identity =>
        identity.kind === 'whatsapp_lid' && exactWhatsappLid(identity) === lid);
    if (!matchesArchivedLid) return null;
    const phone = phoneDigits(record.phone);
    if (!phone || !/^[1-9][0-9]{1,14}$/.test(phone)) return null;
    const owners = projection.exact.get(`${phone}@s.whatsapp.net`) || [];
    if (owners.length !== 1 || owners[0].key !== contact.key) return null;
    return phone;
}

function contactPhoneValue(row, projection, match, safeIdentity) {
    if (!safeIdentity) return null;
    const phones = archivedWhatsappPhones(row);
    if (phones.size === 1) return [...phones][0];
    if (phones.size > 1) return null;
    return legacyContactPhone(row, projection, match.contact);
}

function identityFallback(row) {
    // Telegram stores its numeric chat ID in the legacy `lid` field. It is not
    // a WhatsApp LID and must never be displayed as one.
    if (row.channel !== 'whatsapp') return null;
    const identities = Array.isArray(row.identity_keys) ? row.identity_keys : [];
    const phones = new Set(identities.map(exactWhatsappPhone).filter(Boolean));
    const lids = new Set(identities.map(exactWhatsappLid).filter(Boolean));

    // Conflicting values mean the source cannot identify a single safe label.
    if (phones.size === 1) return { kind: 'phone', value: [...phones][0] };
    if (phones.size > 1) return null;
    if (lids.size === 1) return { kind: 'lid', value: [...lids][0] };
    return null;
}

function contactProjection(contacts, nowMs = Date.now()) {
    const exact = new Map();
    const fingerprints = [];
    for (const [key, record] of Object.entries(contacts && typeof contacts === 'object' ? contacts : {})) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
        const safe = {
            key,
            phone: typeof record.phone === 'string' ? record.phone : null,
            lid: typeof record.lid === 'string' ? record.lid : null,
            savedName: safeString(record.savedName),
            verifiedName: safeString(record.verifiedName),
            pushName: safeString(record.pushName),
            estado: typeof record.estado === 'string' ? record.estado : null,
            handoffAt: typeof record.handoffAt === 'string' ? record.handoffAt : null,
            handoffActive: isHandoffActive(record, nowMs)
        };
        fingerprints.push(safe);
        const candidates = new Set();
        const phone = phoneDigits(safe.phone);
        const lid = phoneDigits(safe.lid);
        if (phone) for (const suffix of ['@s.whatsapp.net', '@c.us', '@hosted']) candidates.add(`${phone}${suffix}`);
        if (lid) for (const suffix of ['@lid', '@hosted.lid']) candidates.add(`${lid}${suffix}`);
        for (const candidate of candidates) {
            const owners = exact.get(candidate) || [];
            owners.push({ key, record, displayName: safe.savedName || safe.verifiedName || safe.pushName || null });
            exact.set(candidate, owners);
        }
    }
    fingerprints.sort((a, b) => a.key.localeCompare(b.key));
    return { exact, revision: stableHash(fingerprints) };
}

function matchingContact(row, projection) {
    const matches = new Map();
    for (const identity of row.identity_keys || []) {
        if (identity.kind !== 'whatsapp_jid' && identity.kind !== 'whatsapp_lid') continue;
        for (const owner of projection.exact.get(identity.exactValue) || []) matches.set(owner.key, owner);
    }
    return { contact: matches.size === 1 ? [...matches.values()][0] : null, conflict: matches.size > 1 };
}

function projectedControl(row, contact, globalPolicy, nowMs, identityConflict) {
    const record = contact?.record;
    const review = row.requires_review === 1 || identityConflict;
    let accessPolicy = 'neutral';
    let automationMode = globalPolicy.globalPaused || globalPolicy.globalMode !== 'allowed_all' ? 'off' : 'ai';
    /** @type {string|null} */
    let takenAt = null;
    /** @type {'operator'|'customer_request'|'external_self'|'legacy_import'|'identity_conflict'|null} */
    let handoffReason = null;
    if (record?.estado === 'permitido') {
        accessPolicy = 'allowed';
        automationMode = globalPolicy.globalPaused ? 'off' : 'ai';
    } else if (record?.estado === 'ignorado') {
        accessPolicy = 'ignored';
        automationMode = 'off';
    } else if (record?.estado === 'handoff' && isHandoffActive(record, nowMs)) {
        accessPolicy = 'allowed';
        automationMode = 'human';
        const parsed = typeof record.handoffAt === 'string' ? Date.parse(record.handoffAt) : NaN;
        takenAt = Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
        handoffReason = 'legacy_import';
    }
    if (review) automationMode = 'off';
    return {
        control: { accessPolicy, automationMode, lifecycle: 'open', ownerId: null,
            controlVersion: '1', contextVersion: '1', status: 'confirmed', takenAt, handoffReason,
            profileKey: null, requiresReview: Boolean(review), reviewReasons: [] },
        requiresReview: Boolean(review)
    };
}

function sqliteProjectedControl(row, globalPolicy) {
    const reviewReasons = row.control_review_reason ? row.control_review_reason.split(',').filter(Boolean) : [];
    const requiresReview = row.requires_review === 1 || Boolean(globalPolicy.requiresReview);
    let automationMode = row.automation_mode;
    if (requiresReview || row.lifecycle === 'resolved' || row.access_policy === 'ignored') automationMode = 'off';
    else if (row.automation_mode !== 'human' && row.access_policy === 'neutral') {
        automationMode = globalPolicy.globalMode === 'allowed_all' ? 'ai' : 'off';
    }
    if (globalPolicy.globalPaused && automationMode === 'ai') automationMode = 'off';
    return { control: { accessPolicy: row.access_policy, automationMode, lifecycle: row.lifecycle,
        ownerId: row.owner_id, controlVersion: row.control_version, contextVersion: row.context_version,
        status: row.control_status, takenAt: row.taken_at, handoffReason: row.handoff_reason,
        profileKey: row.profile_key ?? null, requiresReview, reviewReasons }, requiresReview };
}

function projectConversation(row, projection, globalPolicy, nowMs, authority = 'legacy') {
    const match = matchingContact(row, projection);
    const control = authority === 'sqlite'
        ? sqliteProjectedControl(row, globalPolicy)
        : projectedControl(row, match.contact, globalPolicy, nowMs, match.conflict);
    const historyCoverage = row.capturing_since
        ? { kind: 'capturing_since', capturingSince: row.capturing_since }
        : row.history_observed
            ? { kind: 'provider_sync_observed', capturingSince: row.first_ingested_at || null }
            : { kind: 'partial_import', capturingSince: row.first_ingested_at || null };
    const displayName = match.contact?.displayName || null;
    const safeIdentity = !control.requiresReview && !match.conflict;
    return assertValid('Conversation', {
        id: row.id, accountId: row.account_id, contactId: row.contact_id,
        displayName,
        identityFallback: !displayName && safeIdentity ? identityFallback(row) : null,
        contactPhone: contactPhoneValue(row, projection, match, safeIdentity),
        canonicalIdentityId: row.canonical_id, control: control.control,
        aggregateVersion: row.aggregate_version, lastActivityAt: row.last_activity_at,
        historyCoverage, unreadCount: row.unread_count,
        requiresReview: Boolean(control.requiresReview || match.conflict)
    });
}

function conversationSearchText(row, conversation) {
    const values = [conversation.displayName, conversation.contactPhone,
        conversation.identityFallback ? conversation.identityFallback.value : null];
    // La agenda legacy permite buscar por teléfono/LID aunque el nombre esté
    // presente. Se comparan solo identidades archivadas seguras (sin revisión)
    // y nunca se publican en el DTO.
    if (!conversation.requiresReview && row && row.channel === 'whatsapp') {
        const identities = Array.isArray(row.identity_keys) ? row.identity_keys : [];
        for (const identity of identities) {
            const phone = exactWhatsappPhone(identity);
            const lid = exactWhatsappLid(identity);
            if (phone) values.push(phone);
            if (lid) values.push(lid);
        }
    }
    return values.filter(Boolean).join(' ');
}

function matchesConversation(conversation, filters, search, row = null) {
    if (filters.automationMode && conversation.control.automationMode !== filters.automationMode) return false;
    if (filters.lifecycle && conversation.control.lifecycle !== filters.lifecycle) return false;
    if (filters.unreadOnly && conversation.unreadCount === 0) return false;
    if (search && !search.test(conversationSearchText(row, conversation))) return false;
    return true;
}

function searchExpression(value) {
    if (!value) return null;
    const normalized = value.normalize('NFKC').toLocaleLowerCase('es-CL');
    const alternatives = [normalized];
    // Acepta el teléfono tal como se muestra (+56 9 1234 5678) comparando
    // también solo sus dígitos; el texto libre conserva la comparación literal.
    const digits = normalized.replace(/\D/g, '');
    if (/^[+\d\s().-]+$/.test(normalized) && digits && digits !== normalized) alternatives.push(digits);
    const escaped = alternatives.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return new RegExp(escaped, 'iu');
}

function accountStatus(statusValue) {
    const status = typeof statusValue === 'string' ? statusValue : statusValue?.status;
    const detail = statusValue && typeof statusValue === 'object' ? statusValue.detail : null;
    if (status === 'open' || status === 'connected') return 'connected';
    if (status === 'reconnecting' || status === 'connecting') return 'connecting';
    if (status === 'standby') {
        if (typeof detail === 'string' && /auth|token|session|credencial|sin_sesion/i.test(detail)) return 'requires_auth';
        return 'error';
    }
    return 'disconnected';
}

function archiveBoundary(error) {
    if (error instanceof BoundaryError) return error;
    if (['INVALID_LIMIT', 'INVALID_CHANNEL', 'INVALID_READ_CURSOR', 'INVALID_INPUT', 'INVALID_SUMMARY_PERIOD',
        'INVALID_SEARCH_QUERY', 'SEARCH_TOO_COMPLEX'].includes(error?.code)) return invalid('La búsqueda debe incluir entre 1 y 32 términos de texto.');
    if (error?.code === 'CURSOR_EXPIRED') return new BoundaryError(410, 'CURSOR_EXPIRED', 'El archivo cambió durante la búsqueda; inicia la búsqueda de nuevo.');
    if (error?.code === 'DATA_EPOCH_MISMATCH') return new BoundaryError(409, 'DATA_EPOCH_MISMATCH', 'El archivo cambió de época; inicia la búsqueda de nuevo.');
    const pendingResumeErrors = {
        PENDING_RESUME_NOT_AVAILABLE: 'La conversación no está disponible para reanudar entradas pendientes.',
        PENDING_RESUME_SELECTION_STALE: 'La lista cambió. Actualiza las entradas pendientes y vuelve a seleccionarlas.',
        PENDING_RESUME_MESSAGE_NOT_ELIGIBLE: 'Una entrada seleccionada ya no es elegible. Actualiza la lista.'
    };
    if (pendingResumeErrors[error?.code]) return new BoundaryError(409, error.code, pendingResumeErrors[error.code]);
    if (error?.name === 'ControlServiceError') {
        const status = error.status || 409;
        const code = status === 422 ? 'VALIDATION_ERROR' : error.code || 'CONTROL_CONFLICT';
        const messages = {
            CONTROL_AUTHORITY_NOT_ACTIVE: 'El control de conversaciones aún no está activo.',
            CONTROL_SERVICE_NOT_READY: 'El servicio de control no está listo.',
            CONTROL_VERSION_CONFLICT: 'La conversación cambió; vuelve a cargarla.',
            CONTROL_OWNER_CONFLICT: 'La conversación pertenece a otro operador.',
            CONTROL_HUMAN_SEND_IN_FLIGHT: 'Espera a que termine el envío humano antes de cambiar el control.',
            PENDING_RESUME_NOT_AVAILABLE: 'La conversación no está disponible para reanudar entradas pendientes.',
            PENDING_RESUME_SELECTION_STALE: 'La lista cambió. Actualiza las entradas pendientes y vuelve a seleccionarlas.',
            PENDING_RESUME_MESSAGE_NOT_ELIGIBLE: 'Una entrada seleccionada ya no es elegible. Actualiza la lista.',
            IDENTITY_AMBIGUOUS: 'La identidad tiene más de una coincidencia; revisa canal y cuenta.',
            CONVERSATION_NOT_FOUND: 'Conversación no encontrada.',
            CONTROL_TARGET_NOT_FOUND: 'No se encontró una identidad exacta para ese contacto.'
        };
        return new BoundaryError(status, code, messages[error.code] || 'No se pudo cambiar el control de la conversación.');
    }
    const outbound = {
        OUTBOUND_CONTROL_STALE: [409, 'CONTROL_VERSION_CONFLICT', 'El control cambió antes de iniciar el envío. Actualiza el chat.'],
        OUTBOUND_CONTROL_OWNER_CONFLICT: [409, 'CONTROL_OWNER_CONFLICT', 'La conversación pertenece a otro operador.'],
        OUTBOUND_DELIVERY_UNKNOWN: [409, 'OUTBOUND_DELIVERY_UNKNOWN', 'El proveedor pudo haber recibido el mensaje. Revisa el chat antes de intentar enviarlo de nuevo.'],
        OUTBOUND_CLAIM_UNCERTAIN: [409, 'OUTBOUND_DELIVERY_UNKNOWN', 'El proveedor pudo haber recibido el mensaje. Revisa el chat antes de intentar enviarlo de nuevo.'],
        OUTBOUND_IN_PROGRESS: [409, 'OUTBOUND_IN_PROGRESS', 'El envío sigue pendiente de confirmación.'],
        OUTBOUND_CONTROL_REQUIRED: [409, 'CONTROL_VERSION_CONFLICT', 'La solicitud no incluye un estado de control válido.'],
        OUTBOUND_ACCOUNT_CHANGED: [409, 'CHANNEL_NOT_READY', 'La cuenta del canal cambió antes del envío.'],
        OUTBOUND_ACCOUNT_UNAVAILABLE: [409, 'CHANNEL_NOT_READY', 'La cuenta del canal no está disponible.'],
        OUTBOUND_IDEMPOTENCY_CONFLICT: [409, 'IDEMPOTENCY_KEY_REUSED', 'El identificador del mensaje ya se usó con otro contenido.'],
        OUTBOUND_INTENT_EXPIRED: [410, 'OUTBOUND_INTENT_EXPIRED', 'El envío pendiente venció sin iniciar. Crea una respuesta nueva.'],
        IDEMPOTENCY_RESULT_EXPIRED: [410, 'IDEMPOTENCY_RESULT_EXPIRED', 'El resultado de este envío venció. Actualiza el hilo antes de crear otra respuesta.'],
        OUTBOUND_INTENT_MISSING: [404, 'NOT_FOUND', 'No se encontró la salida incierta de esta conversación.'],
        OUTBOUND_INTENT_NOT_RECONCILABLE: [409, 'OUTBOUND_RECONCILIATION_CONFLICT', 'Esta salida no admite conciliación desde la conversación.'],
        OUTBOUND_RECONCILIATION_CONFLICT: [409, 'OUTBOUND_RECONCILIATION_CONFLICT', 'La salida ya cambió. Actualiza el hilo antes de conciliarla.'],
        OUTBOUND_MESSAGE_CORRELATION_REQUIRED: [409, 'OUTBOUND_MESSAGE_CORRELATION_REQUIRED', 'Marca aceptado solo con un ID remoto que pueda archivarse.'],
        OUTBOUND_IDENTITY_MISMATCH: [409, 'OUTBOUND_ARCHIVE_RECONCILIATION_FAILED', 'La salida no coincide con la identidad archivada de la conversación.'],
        OUTBOUND_ARCHIVE_RECONCILIATION_FAILED: [409, 'OUTBOUND_ARCHIVE_RECONCILIATION_FAILED', 'El ID remoto no coincide con una salida archivada. Verifica el canal y el mensaje.'],
        OUTBOUND_REJECTED: [409, 'OUTBOUND_REJECTED', 'El canal rechazó el envío. Conservamos el borrador.']
    };
    if (outbound[error?.code]) {
        const [status, code, message] = outbound[error.code];
        return new BoundaryError(status, code, message);
    }
    return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Archivo de conversaciones no disponible.');
}

/** @param {() => any} getPolicy @param {any} archive @param {() => any} [getContacts] @param {(channel:string,accountId:string) => any} [getChannelStatus] @param {any} [controlService] @param {(channel:string,accountId:string) => any} [getAdapter] @param {() => Promise<any[]>} [getProfiles] @param {any} [attachmentStore] @param {((input:any) => Promise<any>) | null} [assistConversation] @param {any} [aiService] @param {any} [personaService] */
function createSessionApi(getPolicy, archive, getContacts = () => ({}), getChannelStatus = (_channel, _accountId) => 'disconnected', controlService = null, getAdapter = () => null, getProfiles = async () => [], attachmentStore = null, assistConversation = null, aiService = null, personaService = null) {
    const readRevisions = new Map();
    const routeProfiles = createProfilesRouter({
        getProfiles, getPolicy, archive, send, invalid, parseQuery, safeString, rejectQuery,
        encodeCursor, decodeCursor, requireEpoch
    });
    const routeContacts = createContactsRouter({
        archive, getContacts, send, invalid, parseQuery, encodeCursor, decodeCursor, requireEpoch,
        stableHash, contactProjection, safeString, phoneDigits, searchExpression,
        controlService, rejectQuery
    });
    const routeConversations = createConversationsRouter({
        archive, getContacts, getPolicy, getChannelStatus, controlService, getAdapter,
        assistConversation, attachmentStore, readRevisions,
        send, invalid, parseQuery, rejectQuery, encodeCursor, decodeCursor, requireEpoch,
        stableHash, contactProjection, projectConversation, conversationPathId,
        accountStatus, matchesConversation, searchExpression, contentDisposition,
        archiveBoundary, streamEvents, CAPABILITIES, PAGE_SCAN, PAGE_SCAN_MAX
    });
    const routePersona = createPersonaRouter({ send, invalid, rejectQuery, personaService });
    return async function route(req, res, context, pathname, requestBody = Buffer.alloc(0)) {
        const capability = capabilityFor(req.method, pathname);
        if (!capability) throw new BoundaryError(404, 'NOT_FOUND', 'Ruta no disponible.');
        requireCapability(context.actor, capability);
        try {
            if (req.method === 'GET' && pathname === '/v1/config') {
                rejectQuery(req);
                const { getConfig } = require('./configRegistry');
                return send(res, 200, getConfig(), context.requestId);
            }
            if (req.method === 'PATCH' && pathname === '/v1/config') {
                rejectQuery(req);
                const { patchConfig, ConfigValidationError } = require('./configRegistry');
                let input;
                try {
                    input = JSON.parse(requestBody.toString('utf8'));
                } catch {
                    throw invalid('JSON inválido.');
                }
                try {
                    const result = patchConfig(input, { actorId: context.actor.id, requestId: context.requestId });
                    return send(res, 200, result, context.requestId);
                } catch (e) {
                    const err = /** @type {any} */ (e);
                    if (err.code === 'VERSION_CONFLICT') throw new BoundaryError(409, 'VERSION_CONFLICT', `Versión obsoleta. Actual: ${err.currentVersion}.`);
                    if (e instanceof ConfigValidationError) {
                        const reasons = {
                            UNKNOWN_KEY: 'Clave desconocida.',
                            INVALID_KEY: 'La clave no es válida.',
                            DUPLICATE_KEY: 'La clave aparece más de una vez.',
                            INVALID_VALUE: 'Valor inválido.',
                            VALUE_TOO_LOW: 'Valor por debajo del mínimo.',
                            VALUE_TOO_HIGH: 'Valor por encima del máximo.',
                            INVALID_INTEGER: 'Debe ser un número entero.',
                            INVALID_ENUM: 'La opción no está permitida.',
                            INVALID_RANGE: 'El mínimo no puede superar el máximo.',
                        };
                        const reason = reasons[e.message] || 'Valor inválido.';
                        throw new BoundaryError(422, 'VALIDATION_ERROR', 'Configuración inválida.',
                            e.fields.map(field => ({ field, reason })));
                    }
                    if (err.message === 'UNKNOWN_KEY') throw invalid('Clave desconocida.');
                    if (err.message === 'INVALID_VALUE') throw invalid('Valor inválido.');
                    if (err.message === 'VALUE_TOO_LOW') throw invalid('Valor por debajo del mínimo.');
                    if (err.message === 'VALUE_TOO_HIGH') throw invalid('Valor por encima del máximo.');
                    throw invalid('Configuración inválida.');
                }
            }
            if (req.method === 'GET' && pathname === '/v1/config/audit') {
                rejectQuery(req);
                const { getAuditLog } = require('./configRegistry');
                return send(res, 200, getAuditLog(), context.requestId);
            }
            if (pathname.startsWith('/v1/ai/')) return routeAi(req, res, context, pathname, requestBody, aiService);
            if (pathname.startsWith('/v1/persona/')) return routePersona(req, res, context, pathname, requestBody);
            if (req.method === 'GET' && pathname === '/v1/session') {
                rejectQuery(req);
                const snapshot = await archive.snapshot();
                const body = assertValid('SessionResponse', { actor: context.actor, policy: getPolicy(), snapshot });
                return send(res, 200, body, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/accounts') {
                rejectQuery(req);
                const rows = await archive.accounts();
                const body = assertValid('AccountsResponse', { items: rows.map(row => ({
                    id: row.id, channel: row.channel,
                    displayName: `${row.channel === 'whatsapp' ? 'WhatsApp' : 'Telegram'} · ${row.id.slice(0, 8)}`,
                    status: accountStatus(getChannelStatus(row.channel, row.id)), capabilities: CAPABILITIES[row.channel]
                })) });
                return send(res, 200, body, context.requestId);
            }
            if (req.method === 'GET' && (pathname === '/v1/profiles' || pathname === '/v1/profiles/inheritance')) return routeProfiles(req, res, context, pathname);
            if (pathname === '/v1/contacts' || /^\/v1\/contacts\/[^/]+$/.test(pathname)) {
                return await routeContacts(req, res, context, pathname, requestBody);
            }
            if (req.method === 'GET' && pathname === '/v1/summary') {
                const query = parseQuery(req, 'SummaryQuery');
                const body = assertValid('SummaryResponse', await archive.summary(query));
                return send(res, 200, body, context.requestId);
            }
            return await routeConversations(req, res, context, pathname, requestBody);
        } catch (error) {
            throw archiveBoundary(error);
        }
    };
}

function send(res, status, body, requestId) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Request-Id': requestId });
    res.end(JSON.stringify(body));
}

module.exports = { createSessionApi, capabilityFor, contactProjection, projectConversation };
