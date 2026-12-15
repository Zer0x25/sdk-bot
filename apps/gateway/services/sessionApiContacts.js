// @ts-check
// Directorio de agenda v1 (`/v1/contacts`, F7.6.3 lectura; F7.6.4 edicion):
// proyeccion de la agenda legacy (`contacts_db.json`) vinculada por identidad
// exacta unica a su conversacion archivada cuando existe. Nunca expone
// claves internas ni JID: solo digitos visibles, como el panel legacy. Editar
// un contacto ya vinculado delega en ControlService; el primer cambio de uno
// sin conversacion provisiona conversacion+control en SQLite (nunca JSON).

const { createHash } = require('node:crypto');
const { assertValid, validate } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');
const { isHandoffActive } = require('./contactsRepository');

const PROFILE_KEY_SHAPE = /^[A-Za-z0-9_.-]{1,80}$/;
const PHONE_SHAPE = /^[1-9][0-9]{1,14}$/;
const LID_SHAPE = /^[1-9][0-9]{0,31}$/;

/** @param {string} recordKey @returns {string} UUIDv5-style determinista de la fila de agenda */
function agendaDirectoryId(recordKey) {
    const hex = createHash('sha256').update(`sdk-bot:contact-directory:v1:${recordKey}`).digest('hex');
    const variant = '89ab'[parseInt(hex[16], 16) & 3];
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** @param {string|null} digits @returns {string|null} */
function validPhone(digits) {
    return digits && PHONE_SHAPE.test(digits) ? digits : null;
}

/** @param {string|null} digits @returns {string|null} */
function validLid(digits) {
    return digits && LID_SHAPE.test(digits) ? digits : null;
}

/** @param {any} record @param {number} nowMs @returns {'allowed'|'ignored'|'neutral'} */
function agendaAccessPolicy(record, nowMs) {
    if (record.estado === 'permitido') return 'allowed';
    if (record.estado === 'ignorado') return 'ignored';
    if (record.estado === 'handoff' && isHandoffActive(record, nowMs)) return 'allowed';
    return 'neutral';
}

/** @param {any} record @returns {string|null} */
function agendaProfileKey(record) {
    const perfil = typeof record.perfil === 'string' ? record.perfil : null;
    return perfil && perfil !== 'default' && PROFILE_KEY_SHAPE.test(perfil) ? perfil : null;
}

/** @param {{phone:string|null,lid:string|null}} record @returns {string[]} */
function identityKeysOf(record) {
    const keys = [];
    if (record.phone) keys.push(`whatsapp_jid|${record.phone}@s.whatsapp.net`);
    if (record.lid) keys.push(`whatsapp_lid|${record.lid}@lid`);
    return keys;
}

/** @param {string} accountId @param {string} kind @param {string} exactValue */
function candidateFor(accountId, kind, exactValue) {
    return { accountId, channel: 'whatsapp', kind, exactValue };
}

/** @param {any} a @param {any} b */
function compareDirectoryItems(a, b) {
    if (a.nameKey !== b.nameKey) return a.nameKey < b.nameKey ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
}

/** La identidad que vincula debe pertenecer a una sola fila de agenda. @param {any} record @param {any} target @param {Map<string, number>} identityOwners */
function matchedConflictFree(record, target, identityOwners) {
    const targetIdentityKeys = new Set((target.identities || []).map(identity => `${identity.kind}|${identity.exactValue}`));
    return identityKeysOf(record).some(identityKey =>
        targetIdentityKeys.has(identityKey) && identityOwners.get(identityKey) === 1);
}

/**
 * @param {any} record @param {Array<{id:string}>} accounts @param {Map<string, any>} targetsByIdentity @param {Map<string, number>} identityOwners
 */
function projectDirectoryItem(record, accounts, targetsByIdentity, identityOwners) {
    const uniquePhone = record.phone && identityOwners.get(`whatsapp_jid|${record.phone}@s.whatsapp.net`) === 1 ? record.phone : null;
    const uniqueLid = record.lid && identityOwners.get(`whatsapp_lid|${record.lid}@lid`) === 1 ? record.lid : null;

    const matched = new Map();
    for (const account of accounts) {
        for (const identityKey of identityKeysOf(record)) {
            const target = targetsByIdentity.get(`${account.id}|${identityKey}`);
            if (target) matched.set(target.conversationId, target);
        }
    }
    const linked = matched.size === 1 && matchedConflictFree(record, [...matched.values()][0], identityOwners)
        ? [...matched.values()][0] : null;
    // Identidad compartida con otra fila: ni el telefono/LID visible ni una
    // futura edicion pueden reclamarla en exclusiva.
    const sharedIdentity = Boolean((record.phone && !uniquePhone) || (record.lid && !uniqueLid));
    const requiresReview = (!linked && matched.size > 0) || sharedIdentity;

    const base = {
        displayName: record.displayName,
        contactPhone: uniquePhone,
        identityFallback: record.displayName ? null
            : uniquePhone ? { kind: 'phone', value: uniquePhone }
                : uniqueLid ? { kind: 'lid', value: uniqueLid } : null
    };
    if (linked) {
        return {
            ...base,
            id: linked.conversationId,
            accessPolicy: linked.control.accessPolicy,
            profileKey: linked.control.profileKey ?? null,
            conversationId: linked.conversationId,
            requiresReview: Boolean(linked.control.requiresReview) || sharedIdentity
        };
    }
    return {
        ...base,
        id: agendaDirectoryId(record.key),
        accessPolicy: record.accessPolicy,
        profileKey: record.profileKey,
        conversationId: null,
        requiresReview
    };
}

/** Filas de agenda WhatsApp con identidades utilizables; las claves telegram: son del chat administrativo, no de la agenda de clientes. */
function buildAgendaRecords(contacts, nowMs, safeString, phoneDigits) {
    const records = [];
    for (const [key, record] of Object.entries(contacts && typeof contacts === 'object' ? contacts : {})) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
        if (key.toLowerCase().startsWith('telegram:')) continue;
        const phone = validPhone(phoneDigits(record.phone));
        const lid = validLid(phoneDigits(record.lid));
        if (!phone && !lid) continue;
        records.push({
            key,
            phone,
            lid,
            displayName: safeString(record.savedName) || safeString(record.verifiedName) || safeString(record.pushName),
            accessPolicy: agendaAccessPolicy(record, nowMs),
            profileKey: agendaProfileKey(record)
        });
    }
    return records;
}

/** Propiedad de cada identidad entre filas: si dos registros comparten telefono o LID, ninguno puede reclamarlo en exclusiva. */
function countIdentityOwners(records) {
    const owners = new Map();
    for (const record of records) {
        for (const identityKey of identityKeysOf(record)) {
            owners.set(identityKey, (owners.get(identityKey) || 0) + 1);
        }
    }
    return owners;
}

/** Vinculacion por identidad exacta a conversaciones archivadas (mismo criterio que resolveLegacyTarget, pero en lote y sin mutar nada). */
async function linkAgendaTargets(archive, records) {
    /** @type {Map<string, any>} clave cuenta|kind|exacto -> target de control */
    const targetsByIdentity = new Map();
    const accounts = (await archive.accounts()).filter(account => account.channel === 'whatsapp');
    for (const account of accounts) {
        const candidates = [];
        for (const record of records) {
            if (record.phone) candidates.push(candidateFor(account.id, 'whatsapp_jid', `${record.phone}@s.whatsapp.net`));
            if (record.lid) candidates.push(candidateFor(account.id, 'whatsapp_lid', `${record.lid}@lid`));
        }
        for (let offset = 0; offset < candidates.length; offset += 512) {
            const chunk = candidates.slice(offset, offset + 512);
            const targets = await archive.controlTargets({ channel: 'whatsapp', accountId: account.id, candidates: chunk });
            for (const target of targets) {
                for (const identity of target.identities || []) {
                    targetsByIdentity.set(`${account.id}|${identity.kind}|${identity.exactValue}`, target);
                }
            }
        }
    }
    return { accounts, targetsByIdentity };
}

function buildDirectoryItems(records, accounts, targetsByIdentity, identityOwners, filters, search) {
    const items = [];
    for (const record of records) {
        const item = projectDirectoryItem(record, accounts, targetsByIdentity, identityOwners);
        if (filters.soloSinConversacion && item.conversationId) continue;
        if (filters.accessPolicy && item.accessPolicy !== filters.accessPolicy) continue;
        if (search && !search.test(`${item.displayName || ''} ${record.phone || ''} ${record.lid || ''}`)) continue;
        items.push({ ...item, nameKey: (item.displayName || '').toLocaleLowerCase('es-CL') });
    }
    items.sort(compareDirectoryItems);
    return items;
}

function parseDirectoryPosition(query, scope, startSnapshot, { decodeCursor, requireEpoch, invalid }) {
    if (!query.cursor) return null;
    const cursor = decodeCursor(query.cursor, 'contacts');
    requireEpoch(cursor, startSnapshot);
    if (cursor.scope !== scope || !cursor.snapshot || cursor.snapshot.seq !== startSnapshot.seq) {
        throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La agenda cambió; vuelve a cargar la primera página.');
    }
    assertValid('EventCursor', cursor.snapshot);
    const candidate = cursor.position;
    if (!candidate || typeof candidate.nameKey !== 'string' || candidate.nameKey.length > 220
        || !validate('Id', candidate.id).valid) throw invalid('Cursor inválido.');
    return candidate;
}

/** Identidades exactas de la fila, en el orden canonico telefono,LID. @param {any} record */
function recordIdentities(record) {
    return identityKeysOf(record).map(identityKey => {
        const separator = identityKey.indexOf('|');
        return { kind: identityKey.slice(0, separator), exactValue: identityKey.slice(separator + 1) };
    });
}

function findDirectoryCandidate(records, accounts, targetsByIdentity, identityOwners, targetId) {
    for (const record of records) {
        const item = projectDirectoryItem(record, accounts, targetsByIdentity, identityOwners);
        // Tras provisionar, el id visible pasa a ser el de la conversacion; el
        // id determinista de agenda sigue resolviendo al mismo contacto para
        // que repetir la solicitud original sea idempotente (no 404).
        if (item.id === targetId || agendaDirectoryId(record.key) === targetId) return { record, item };
    }
    return null;
}

function parseContactUpdate(req, segment, requestBody, { rejectQuery, invalid }) {
    rejectQuery(req);
    let id;
    try { id = decodeURIComponent(segment); }
    catch { throw invalid('Identificador inválido.'); }
    if (!validate('Id', id).valid) throw invalid('Identificador inválido.');
    const idempotencyKey = req.headers?.['idempotency-key'];
    if (!validate('IdempotencyKey', idempotencyKey).valid) throw invalid('Falta Idempotency-Key válido.');
    let body;
    try { body = JSON.parse(requestBody.toString('utf8')); }
    catch { throw invalid('Cuerpo JSON inválido.'); }
    if (!validate('UpdateContactDirectoryRequest', body).valid) throw invalid('Solicitud de actualización inválida.');
    return { id, body, idempotencyKey };
}

function resolveProvisionAccount(accounts, accountId) {
    if (accountId) {
        if (!accounts.some(account => account.id === accountId)) {
            throw new BoundaryError(404, 'NOT_FOUND', 'Cuenta de WhatsApp no encontrada.');
        }
        return accountId;
    }
    if (accounts.length === 1) return accounts[0].id;
    throw new BoundaryError(409, 'IDENTITY_AMBIGUOUS',
        'Hay varias cuentas de WhatsApp; indica la cuenta destino.');
}

async function applyLinkedDirectoryUpdate(deps, candidate, body, actorId) {
    const { archive, controlService } = deps;
    const state = await archive.controlState(candidate.item.conversationId);
    if (!state) throw new BoundaryError(404, 'NOT_FOUND', 'Conversación no encontrada.');
    await controlService.updateConversation({ conversationId: candidate.item.conversationId, actorId,
        expectedVersion: state.controlVersion, accessPolicy: body.accessPolicy,
        profileKey: Object.hasOwn(body, 'profileKey') ? body.profileKey : undefined });
}

async function provisionDirectoryContact(deps, candidate, body, actorId, idempotencyKey, accounts) {
    const accountId = resolveProvisionAccount(accounts, body.accountId);
    return deps.controlService.provisionAgendaContact({ actorId, accountId,
        identities: recordIdentities(candidate.record),
        accessPolicy: body.accessPolicy ?? candidate.record.accessPolicy,
        profileKey: Object.hasOwn(body, 'profileKey') ? body.profileKey : candidate.record.profileKey,
        checkProfile: Object.hasOwn(body, 'profileKey'),
        idempotencyKey });
}

async function refreshedDirectoryItem(deps, recordKey) {
    const { archive, getContacts, safeString, phoneDigits } = deps;
    const records = buildAgendaRecords(getContacts(), Date.now(), safeString, phoneDigits);
    const record = records.find(item => item.key === recordKey);
    if (!record) return null;
    const identityOwners = countIdentityOwners(records);
    const { accounts, targetsByIdentity } = await linkAgendaTargets(archive, [record]);
    return projectDirectoryItem(record, accounts, targetsByIdentity, identityOwners);
}

async function handleContactUpdate(req, res, context, segment, requestBody, deps) {
    const { send, controlService } = deps;
    const { id, body, idempotencyKey } = parseContactUpdate(req, segment, requestBody, deps);
    if (!controlService) {
        throw new BoundaryError(503, 'CONTROL_SERVICE_NOT_READY', 'Servicio de control no disponible.');
    }
    const { archive, getContacts, safeString, phoneDigits } = deps;
    const records = buildAgendaRecords(getContacts(), Date.now(), safeString, phoneDigits);
    const identityOwners = countIdentityOwners(records);
    const { accounts, targetsByIdentity } = await linkAgendaTargets(archive, records);
    const candidate = findDirectoryCandidate(records, accounts, targetsByIdentity, identityOwners, id);
    if (!candidate) throw new BoundaryError(404, 'NOT_FOUND', 'Contacto no encontrado en la agenda.');
    if (candidate.item.conversationId) {
        await applyLinkedDirectoryUpdate(deps, candidate, body, context.actor.id);
    } else {
        if (candidate.item.requiresReview) {
            throw new BoundaryError(409, 'IDENTITY_AMBIGUOUS', 'Este contacto requiere revisión antes de editarse.');
        }
        await provisionDirectoryContact(deps, candidate, body, context.actor.id, idempotencyKey, accounts);
    }
    const item = await refreshedDirectoryItem(deps, candidate.record.key);
    if (!item) throw new BoundaryError(404, 'NOT_FOUND', 'Contacto no encontrado en la agenda.');
    const response = assertValid('UpdateContactDirectoryResponse', { item });
    return send(res, 200, response, context.requestId);
}

function createContactsRouter(deps) {
    const {
        archive, getContacts, send, parseQuery, encodeCursor, decodeCursor, requireEpoch,
        stableHash, contactProjection, safeString, phoneDigits, searchExpression, invalid
    } = deps;

    return async function routeContacts(req, res, context, pathname, requestBody = Buffer.alloc(0)) {
        const updateMatch = /^\/v1\/contacts\/([^/]+)$/.exec(pathname);
        if (req.method === 'PATCH' && updateMatch) {
            return handleContactUpdate(req, res, context, updateMatch[1], requestBody, deps);
        }
        if (req.method !== 'GET' || pathname !== '/v1/contacts') {
            throw new BoundaryError(404, 'NOT_FOUND', 'Ruta no disponible.');
        }
        const query = parseQuery(req, 'ContactDirectoryQuery');
        const limit = query.limit ?? 50;
        const filters = {
            search: query.search ?? null,
            accessPolicy: query.accessPolicy ?? null,
            soloSinConversacion: query.soloSinConversacion ?? false
        };
        const nowMs = Date.now();
        const contacts = getContacts();
        const policyRevision = contactProjection(contacts, nowMs).revision;
        const startSnapshot = await archive.snapshot();
        const scope = stableHash({ actorId: context.actor.id, filters, contacts: policyRevision });
        const position = parseDirectoryPosition(query, scope, startSnapshot, { decodeCursor, requireEpoch, invalid });

        const records = buildAgendaRecords(contacts, nowMs, safeString, phoneDigits);
        const identityOwners = countIdentityOwners(records);
        const { accounts, targetsByIdentity } = await linkAgendaTargets(archive, records);
        const items = buildDirectoryItems(records, accounts, targetsByIdentity, identityOwners, filters, searchExpression(filters.search));

        const afterPosition = position
            ? items.filter(item => item.nameKey > position.nameKey
                || (item.nameKey === position.nameKey && item.id > position.id))
            : items;
        const page = afterPosition.slice(0, limit);
        const hasMore = afterPosition.length > limit;
        const last = page.at(-1);
        const nextPosition = hasMore && last ? { nameKey: last.nameKey, id: last.id } : null;

        const endSnapshot = await archive.snapshot();
        const endRevision = contactProjection(getContacts(), Date.now()).revision;
        if (endSnapshot.dataEpoch !== startSnapshot.dataEpoch) {
            throw new BoundaryError(409, 'DATA_EPOCH_MISMATCH', 'El archivo cambió de época; vuelve a cargar la vista.');
        }
        if (endSnapshot.seq !== startSnapshot.seq || endRevision !== policyRevision) {
            throw new BoundaryError(410, 'CURSOR_EXPIRED', 'La agenda cambió durante la lectura; vuelve a cargarla.');
        }

        const nextCursor = nextPosition ? encodeCursor({ v: 1, kind: 'contacts', epoch: startSnapshot.dataEpoch,
            snapshot: startSnapshot, scope, position: nextPosition }) : null;
        const body = assertValid('ContactDirectoryResponse', {
            items: page.map(({ nameKey: _nameKey, ...item }) => item), nextCursor, snapshot: startSnapshot
        });
        return send(res, 200, body, context.requestId);
    };
}

/** @param {any[]} records @param {Map<string, any>} targetsByIdentity @param {any[]} accounts @param {Map<string, number>} identityOwners */
function countsFromAgendaRecords(records, targetsByIdentity, accounts, identityOwners) {
    const byState = { neutro: 0, permitido: 0, ignorado: 0, handoff: 0 };
    for (const record of records) {
        const identityKeys = identityKeysOf(record);
        const matched = new Map();
        for (const account of accounts) {
            for (const identityKey of identityKeys) {
                const target = targetsByIdentity.get(`${account.id}|${identityKey}`);
                if (target) matched.set(target.conversationId, target);
            }
        }
        const linked = matched.size === 1 && matchedConflictFree(record, [...matched.values()][0], identityOwners)
            ? [...matched.values()][0] : null;
        if (linked) {
            const control = linked.control || {};
            if (control.automationMode === 'human' && control.status === 'confirmed' && control.lifecycle === 'open') byState.handoff += 1;
            else if (control.accessPolicy === 'allowed') byState.permitido += 1;
            else if (control.accessPolicy === 'ignored') byState.ignorado += 1;
            else byState.neutro += 1;
        } else if (record.accessPolicy === 'allowed') {
            // agendaAccessPolicy ya mapea handoff activo de JSON a allowed; sin
            // conversación vinculada no hay takeover SQLite que contar como handoff.
            byState.permitido += 1;
        } else if (record.accessPolicy === 'ignored') byState.ignorado += 1;
        else byState.neutro += 1;
    }
    return byState;
}

module.exports = { createContactsRouter, buildAgendaRecords, countIdentityOwners, linkAgendaTargets, countsFromAgendaRecords };
