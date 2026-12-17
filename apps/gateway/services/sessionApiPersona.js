// @ts-check
// Sub-router `/v1/persona/*`: política runtime de persona (P1) y guardia OOC
// en modo sombra (P2). El Gateway valida el contrato y delega en el Brain;
// nunca persiste política ni eventos por su cuenta.

const { assertValid } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

const EVENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const PROFILE_KEY_PATTERN = /^[a-z0-9_-]{1,80}$/;

function createPersonaRouter(deps) {
    const { send, invalid, rejectQuery, personaService } = deps;

    function mapError(error) {
        if (error instanceof BoundaryError) return error;
        const status = error?.status;
        const code = typeof error?.code === 'string' ? error.code : 'PERSONA_SERVICE_ERROR';
        if (status === 401) return new BoundaryError(401, 'UNAUTHENTICATED', 'Sesión vencida.');
        if (status === 403) return new BoundaryError(403, 'FORBIDDEN', 'Permiso insuficiente.');
        if (status === 404) return new BoundaryError(404, 'NOT_FOUND', 'Recurso de persona no encontrado.');
        if (status === 409 && code === 'VERSION_CONFLICT') {
            return new BoundaryError(409, 'VERSION_CONFLICT', `Versión obsoleta. Actual: ${error.currentVersion ?? '?'}.`);
        }
        if (status === 409 && ['WIKI_FACT_ACTIVE_EXISTS', 'WIKI_FACT_NOT_ACTIVE', 'WIKI_PROPOSAL_CONFLICT'].includes(code)) {
            const messages = {
                WIKI_FACT_ACTIVE_EXISTS: 'Ya existe un hecho activo para esa clave; indícalo para reemplazarlo.',
                WIKI_FACT_NOT_ACTIVE: 'El hecho ya no está activo.',
                WIKI_PROPOSAL_CONFLICT: 'La propuesta ya fue revisada.'
            };
            return new BoundaryError(409, code, messages[code]);
        }
        if (status === 422) {
            const details = Array.isArray(error.fields)
                ? error.fields.flatMap(detail => {
                    if (!detail || typeof detail !== 'object') return [];
                    const field = typeof detail.field === 'string' ? detail.field.slice(0, 128) : '';
                    const reason = typeof detail.reason === 'string' && detail.reason
                        ? detail.reason.slice(0, 256) : 'Valor inválido.';
                    return field ? [{ field, reason }] : [];
                }).slice(0, 100)
                : undefined;
            return new BoundaryError(422, 'VALIDATION_ERROR', 'Solicitud de persona inválida.', details);
        }
        if (status === 503) {
            return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'La política de persona no está disponible.');
        }
        return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'No se pudo completar la operación de persona.');
    }

    function parseJson(requestBody) {
        try {
            return JSON.parse(requestBody.toString('utf8'));
        } catch {
            throw invalid('Solicitud de persona inválida.');
        }
    }

    function parseJsonContract(contract, requestBody) {
        try {
            return assertValid(contract, parseJson(requestBody));
        } catch (error) {
            if (error instanceof TypeError || error instanceof SyntaxError) {
                throw invalid('Solicitud de persona inválida.');
            }
            throw error;
        }
    }

    function queryValues(req, allowed) {
        const url = new URL(req.url || '/', 'http://gateway.local');
        const values = new Map();
        for (const [key, value] of url.searchParams) {
            if (!allowed.includes(key) || values.has(key)) throw invalid('Parámetros de persona inválidos.');
            values.set(key, value);
        }
        return values;
    }

    function queryContract(contract, req, allowed) {
        const values = queryValues(req, allowed);
        const raw = Object.fromEntries(values.entries());
        let parsed;
        try { parsed = assertValid(contract, raw); }
        catch { throw invalid('Parámetros de persona inválidos.'); }
        return parsed;
    }

    function guardEventsQuery(req) {
        const url = new URL(req.url || '/', 'http://gateway.local');
        const values = new Map();
        for (const [key, value] of url.searchParams) {
            if (!['cursor', 'limit'].includes(key) || values.has(key)) {
                throw invalid('Parámetros de guardia inválidos.');
            }
            values.set(key, value);
        }
        const query = {};
        if (values.has('cursor')) {
            const cursor = values.get('cursor');
            if (!CURSOR_PATTERN.test(cursor)) throw invalid('Cursor inválido.');
            query.cursor = cursor;
        }
        if (values.has('limit')) {
            const raw = values.get('limit');
            if (!/^[1-9][0-9]{0,2}$/.test(raw)) throw invalid('Límite inválido.');
            const limit = Number(raw);
            if (limit < 1 || limit > 100) throw invalid('Límite inválido.');
            query.limit = limit;
        }
        return query;
    }

    return async function routePersona(req, res, context, pathname, requestBody) {
        if (!personaService) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Frontera de persona no configurada.');
        try {
            if (req.method === 'GET' && pathname === '/v1/persona/policy') {
                rejectQuery(req);
                const response = assertValid('PersonaPolicyResponse', await personaService.getPersonaPolicy());
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'PATCH' && pathname === '/v1/persona/policy') {
                rejectQuery(req);
                let body;
                try { body = assertValid('PersonaPolicyPatchRequest', parseJson(requestBody)); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Solicitud de persona inválida.');
                    throw error;
                }
                const response = assertValid('PersonaPolicyResponse', await personaService.patchPersonaPolicy(body, {
                    actorId: context.actor.id, requestId: context.requestId
                }));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/presets') {
                rejectQuery(req);
                const response = assertValid('PersonaPresetsResponse', await personaService.getPersonaPresets());
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/audit') {
                rejectQuery(req);
                const response = assertValid('PersonaPolicyAuditResponse', await personaService.getPersonaAudit());
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'POST' && pathname === '/v1/persona/guard/test') {
                rejectQuery(req);
                let body;
                try { body = assertValid('PersonaGuardTestRequest', parseJson(requestBody)); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Solicitud de persona inválida.');
                    throw error;
                }
                const response = assertValid('PersonaGuardTestResponse', await personaService.testPersonaGuard(body));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/guard/events') {
                const query = guardEventsQuery(req);
                const response = assertValid('PersonaGuardEventsResponse', await personaService.getPersonaGuardEvents(query));
                return send(res, 200, response, context.requestId);
            }
            const eventMatch = /^\/v1\/persona\/guard\/events\/([^/]+)$/.exec(pathname);
            if (req.method === 'PATCH' && eventMatch) {
                rejectQuery(req);
                if (!EVENT_ID_PATTERN.test(eventMatch[1])) throw invalid('Identificador de evento inválido.');
                let body;
                try { body = assertValid('PersonaGuardEventPatchRequest', parseJson(requestBody)); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Solicitud de persona inválida.');
                    throw error;
                }
                const response = assertValid('PersonaGuardEvent', await personaService.setPersonaGuardFalsePositive(
                    eventMatch[1], body, { actorId: context.actor.id, requestId: context.requestId }
                ));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/stats') {
                rejectQuery(req);
                const response = assertValid('PersonaGuardStatsResponse', await personaService.getPersonaStats());
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/analytics') {
                const values = queryValues(req, ['days']);
                const query = {};
                if (values.has('days')) {
                    const raw = values.get('days');
                    if (!/^[1-9][0-9]?$/.test(raw)) throw invalid('Periodo de analítica inválido.');
                    try { query.days = assertValid('PersonaAnalyticsQuery', { days: Number(raw) }).days; }
                    catch { throw invalid('Periodo de analítica inválido.'); }
                }
                const response = assertValid('PersonaAnalyticsResponse',
                    await personaService.getPersonaAnalytics(query));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/profiles') {
                rejectQuery(req);
                const response = assertValid('PersonaProfilesResponse',
                    await personaService.getPersonaProfiles());
                return send(res, 200, response, context.requestId);
            }
            const sidecarMatch = /^\/v1\/persona\/profiles\/([^/]+)\/sidecar$/.exec(pathname);
            if (req.method === 'PUT' && sidecarMatch) {
                rejectQuery(req);
                if (!PROFILE_KEY_PATTERN.test(sidecarMatch[1])) throw invalid('Clave de perfil inválida.');
                const body = parseJsonContract('PersonaProfileSidecarWriteRequest', requestBody);
                const response = assertValid('PersonaProfileEntry',
                    await personaService.putPersonaProfileSidecar(sidecarMatch[1], body, {
                        actorId: context.actor.id, requestId: context.requestId
                    }));
                return send(res, 200, response, context.requestId);
            }
            const rollbackMatch = /^\/v1\/persona\/profiles\/([^/]+)\/sidecar\/rollback$/.exec(pathname);
            if (req.method === 'POST' && rollbackMatch) {
                rejectQuery(req);
                if (!PROFILE_KEY_PATTERN.test(rollbackMatch[1])) throw invalid('Clave de perfil inválida.');
                const body = parseJsonContract('PersonaProfileSidecarRollbackRequest', requestBody);
                const response = assertValid('PersonaProfileEntry',
                    await personaService.rollbackPersonaProfileSidecar(rollbackMatch[1], body, {
                        actorId: context.actor.id, requestId: context.requestId
                    }));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/contact-overrides') {
                rejectQuery(req);
                const response = assertValid('PersonaContactOverridesResponse',
                    await personaService.getPersonaContactOverrides());
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/contact-overrides/audit') {
                rejectQuery(req);
                const response = assertValid('PersonaContactOverrideAuditResponse',
                    await personaService.getPersonaContactOverrideAudit());
                return send(res, 200, response, context.requestId);
            }
            const overrideMatch = /^\/v1\/persona\/contact-overrides\/([^/]+)$/.exec(pathname);
            if ((req.method === 'PUT' || req.method === 'DELETE') && overrideMatch) {
                rejectQuery(req);
                if (!EVENT_ID_PATTERN.test(overrideMatch[1])) throw invalid('Identificador de contacto inválido.');
                const meta = { actorId: context.actor.id, requestId: context.requestId };
                if (req.method === 'PUT') {
                    const body = parseJsonContract('PersonaContactOverrideWriteRequest', requestBody);
                    const response = assertValid('PersonaContactOverridesResponse',
                        await personaService.putPersonaContactOverride(overrideMatch[1], body, meta));
                    return send(res, 200, response, context.requestId);
                }
                const body = parseJsonContract('PersonaContactOverrideDeleteRequest', requestBody);
                const response = assertValid('PersonaContactOverridesResponse',
                    await personaService.deletePersonaContactOverride(overrideMatch[1], body, meta));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/wiki/general') {
                const query = queryContract('PersonaWikiGeneralQuery', req, ['accountId', 'status']);
                if (!query.accountId) throw invalid('Parámetro accountId obligatorio.');
                const response = assertValid('PersonaWikiFactsResponse',
                    await personaService.getPersonaWikiFacts(query));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'POST' && pathname === '/v1/persona/wiki/general') {
                rejectQuery(req);
                const body = parseJsonContract('PersonaWikiFactCreateRequest', requestBody);
                const response = assertValid('PersonaWikiFact', await personaService.createPersonaWikiFact(body, {
                    actorId: context.actor.id, requestId: context.requestId
                }));
                return send(res, 200, response, context.requestId);
            }
            const retractMatch = /^\/v1\/persona\/wiki\/general\/([^/]+)\/retract$/.exec(pathname);
            if (req.method === 'POST' && retractMatch) {
                rejectQuery(req);
                if (!EVENT_ID_PATTERN.test(retractMatch[1])) throw invalid('Identificador inválido.');
                const body = parseJsonContract('PersonaWikiFactRetractRequest', requestBody);
                const response = assertValid('PersonaWikiFact', await personaService.retractPersonaWikiFact(
                    retractMatch[1], body, { actorId: context.actor.id, requestId: context.requestId }
                ));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/wiki/general/proposals') {
                const query = queryContract('PersonaWikiProposalsQuery', req, ['accountId', 'status']);
                if (!query.accountId) throw invalid('Parámetro accountId obligatorio.');
                const response = assertValid('PersonaWikiProposalsResponse',
                    await personaService.getPersonaWikiProposals(query));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'POST' && pathname === '/v1/persona/wiki/general/proposals') {
                rejectQuery(req);
                const body = parseJsonContract('PersonaWikiProposalCreateRequest', requestBody);
                const response = assertValid('PersonaWikiProposal', await personaService.createPersonaWikiProposal(body, {
                    actorId: context.actor.id, requestId: context.requestId
                }));
                return send(res, 200, response, context.requestId);
            }
            const proposalMatch = /^\/v1\/persona\/wiki\/general\/proposals\/([^/]+)\/(approve|reject)$/.exec(pathname);
            if (req.method === 'POST' && proposalMatch) {
                rejectQuery(req);
                if (!EVENT_ID_PATTERN.test(proposalMatch[1])) throw invalid('Identificador inválido.');
                const meta = { actorId: context.actor.id, requestId: context.requestId };
                if (proposalMatch[2] === 'approve') {
                    const body = parseJsonContract('PersonaWikiProposalApproveRequest', requestBody);
                    const response = assertValid('PersonaWikiProposalReviewResult',
                        await personaService.approvePersonaWikiProposal(proposalMatch[1], body, meta));
                    return send(res, 200, response, context.requestId);
                }
                const body = parseJsonContract('PersonaWikiProposalRejectRequest', requestBody);
                const response = assertValid('PersonaWikiProposal',
                    await personaService.rejectPersonaWikiProposal(proposalMatch[1], body, meta));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'POST' && pathname === '/v1/persona/curation/run') {
                rejectQuery(req);
                const body = parseJsonContract('PersonaCurationRunRequest', requestBody);
                const response = assertValid('PersonaCurationRun', await personaService.runPersonaCuration(body, {
                    actorId: context.actor.id, requestId: context.requestId
                }));
                return send(res, 200, response, context.requestId);
            }
            if (req.method === 'GET' && pathname === '/v1/persona/curation/runs') {
                const values = queryValues(req, ['limit']);
                const query = {};
                if (values.has('limit')) {
                    const raw = values.get('limit');
                    if (!/^[1-9][0-9]?$/.test(raw)) throw invalid('Límite inválido.');
                    query.limit = Number(raw);
                    try { query.limit = assertValid('PersonaCurationRunsQuery', { limit: query.limit }).limit; }
                    catch { throw invalid('Límite inválido.'); }
                }
                const response = assertValid('PersonaCurationRunsResponse',
                    await personaService.getPersonaCurationRuns(query));
                return send(res, 200, response, context.requestId);
            }
            throw new BoundaryError(404, 'NOT_FOUND', 'Ruta de persona no disponible.');
        } catch (error) {
            throw mapError(error);
        }
    };
}

module.exports = { createPersonaRouter };
