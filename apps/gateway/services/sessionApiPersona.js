// @ts-check
// Sub-router `/v1/persona/*`: política runtime de persona (P1) y guardia OOC
// en modo sombra (P2). El Gateway valida el contrato y delega en el Brain;
// nunca persiste política ni eventos por su cuenta.

const { assertValid } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

const EVENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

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
            throw new BoundaryError(404, 'NOT_FOUND', 'Ruta de persona no disponible.');
        } catch (error) {
            throw mapError(error);
        }
    };
}

module.exports = { createPersonaRouter };
