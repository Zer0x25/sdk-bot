// @ts-check
// Sub-router `/v1/ai/*` extraído de sessionApi.js.
//
// Recibe `send`, `invalid`, `aiQuery` y `aiBoundaryError` por inyección para
// conservar el formato de errores y respuestas de la frontera.

const { assertValid } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

function createAiRouter(deps) {
    const { send, invalid, aiQuery, aiBoundaryError } = deps;

    return async function routeAi(req, res, context, pathname, requestBody, aiService) {
        if (!aiService) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Frontera IA no configurada.');
        const method = req.method;
        const parse = () => {
            try { return assertValid('AIProviderWriteRequest', JSON.parse(requestBody.toString('utf8'))); }
            catch (error) {
                if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Solicitud IA inválida.');
                throw error;
            }
        };
        const provider = /^\/v1\/ai\/providers\/([^/]+)$/.exec(pathname);
        const models = /^\/v1\/ai\/providers\/([^/]+)\/models$/.exec(pathname);
        const refresh = /^\/v1\/ai\/providers\/([^/]+)\/models\/refresh$/.exec(pathname);
        const audioProbe = /^\/v1\/ai\/providers\/([^/]+)\/audio-probe$/.exec(pathname);
        try {
            if (method === 'GET' && pathname === '/v1/ai/config') {
                return send(res, 200, assertValid('AIConfigResponse', await aiService.getAiConfig()), context.requestId);
            }
            if (method === 'POST' && pathname === '/v1/ai/providers') {
                return send(res, 200, assertValid('AIConfigResponse', await aiService.createAiProvider(parse().provider)), context.requestId);
            }
            if (method === 'PATCH' && provider) {
                const body = parse();
                if (!Number.isSafeInteger(body.expectedVersion)) throw invalid('Versión requerida.');
                return send(res, 200, assertValid('AIConfigResponse',
                    await aiService.updateAiProvider(decodeURIComponent(provider[1]), body)), context.requestId);
            }
            if (method === 'DELETE' && provider) {
                const version = Number(new URL(req.url || '/', 'http://gateway.local').searchParams.get('expectedVersion'));
                if (!Number.isSafeInteger(version)) throw invalid('Versión requerida.');
                return send(res, 200, assertValid('AIConfigResponse',
                    await aiService.deleteAiProvider(decodeURIComponent(provider[1]), version)), context.requestId);
            }
            if (method === 'PUT' && pathname === '/v1/ai/routing') {
                let body;
                try { body = assertValid('AIRoutingRequest', JSON.parse(requestBody.toString('utf8'))); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Cascada inválida.');
                    throw error;
                }
                return send(res, 200, assertValid('AIConfigResponse',
                    await aiService.setAiRouting(body.expectedVersion, body.cascade)), context.requestId);
            }
            if (method === 'GET' && models) {
                const suffix = aiQuery(req, ['query', 'offset', 'limit']);
                return send(res, 200, assertValid('AIModelsResponse',
                    await aiService.getAiModels(decodeURIComponent(models[1]), suffix)), context.requestId);
            }
            if (method === 'POST' && refresh) {
                const suffix = aiQuery(req, ['query', 'offset', 'limit']);
                return send(res, 200, assertValid('AIModelsResponse',
                    await aiService.refreshAiModels(decodeURIComponent(refresh[1]), suffix)), context.requestId);
            }
            if (method === 'POST' && pathname === '/v1/ai/provider-test') {
                let body;
                try { body = assertValid('AIProviderTestRequest', JSON.parse(requestBody.toString('utf8'))); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Prueba inválida.');
                    throw error;
                }
                return send(res, 200, assertValid('AIProviderTestResult', await aiService.testAiProvider(body)), context.requestId);
            }
            if (method === 'GET' && pathname === '/v1/ai/audit') {
                return send(res, 200, assertValid('AIAuditResponse', await aiService.getAiAudit()), context.requestId);
            }
            if (method === 'GET' && pathname === '/v1/ai/audio-capabilities') {
                return send(res, 200, assertValid('AIAudioCapabilitiesResponse',
                    await aiService.getAiAudioCapabilities()), context.requestId);
            }
            if (method === 'POST' && audioProbe) {
                let body;
                try { body = assertValid('AIAudioProbeRequest', JSON.parse(requestBody.toString('utf8'))); }
                catch (error) {
                    if (error instanceof TypeError || error instanceof SyntaxError) throw invalid('Prueba de audio inválida.');
                    throw error;
                }
                return send(res, 200, assertValid('AIAudioProbeResult',
                    await aiService.probeAiAudio(decodeURIComponent(audioProbe[1]), body.modelId)), context.requestId);
            }
            throw new BoundaryError(404, 'NOT_FOUND', 'Ruta IA no disponible.');
        } catch (error) {
            throw aiBoundaryError(error);
        }
    };
}

module.exports = { createAiRouter };