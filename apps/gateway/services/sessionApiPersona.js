// @ts-check
// Sub-router `/v1/persona/*`: política runtime de persona (P1).
// El Gateway valida el contrato y delega en el Brain; nunca persiste la
// política por su cuenta ni escribe su archivo de estado.

const { assertValid } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

function createPersonaRouter(deps) {
    const { send, invalid, rejectQuery, personaService } = deps;

    function mapError(error) {
        if (error instanceof BoundaryError) return error;
        const status = error?.status;
        const code = typeof error?.code === 'string' ? error.code : 'PERSONA_SERVICE_ERROR';
        if (status === 401) return new BoundaryError(401, 'UNAUTHENTICATED', 'Sesión vencida.');
        if (status === 403) return new BoundaryError(403, 'FORBIDDEN', 'Permiso insuficiente.');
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
            return new BoundaryError(422, 'VALIDATION_ERROR', 'Política de persona inválida.', details);
        }
        if (status === 503) {
            return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'La política de persona no está disponible.');
        }
        return new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'No se pudo completar la operación de persona.');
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
                try { body = assertValid('PersonaPolicyPatchRequest', JSON.parse(requestBody.toString('utf8'))); }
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
            throw new BoundaryError(404, 'NOT_FOUND', 'Ruta de persona no disponible.');
        } catch (error) {
            throw mapError(error);
        }
    };
}

module.exports = { createPersonaRouter };
