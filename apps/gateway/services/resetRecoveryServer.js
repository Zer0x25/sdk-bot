const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { assertValid } = require('@sdk-bot/contracts');
const { BoundaryError, readBytes, sendError } = require('../lib/httpBoundary');
const { createVerifier, requireCapability } = require('../lib/panelContext');

function sendJson(res, status, body, requestId) {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...(requestId ? { 'X-Request-Id': requestId } : {})
    });
    res.end(JSON.stringify(body));
}

function startResetRecoveryServer(lifecycle, code, record) {
    const diagnostic = assertValid('ResetRecoveryStatus', {
        status: lifecycle.phase,
        ready: false,
        code,
        phase: record?.phase ?? null,
        resetId: record?.resetId ?? null,
        purged: record?.purged ?? null
    });
    console.error(JSON.stringify(diagnostic));

    const health = http.createServer((req, res) => {
        const live = req.method === 'GET' && req.url === '/health';
        sendJson(res, live ? 200 : 503, { status: diagnostic.status, ready: false, code });
    });

    const verify = createVerifier({ secret: process.env.SDK_PANEL_GATEWAY_SECRET });
    // Recovery has its own process-local epoch and never reads the archive.
    const snapshot = { dataEpoch: randomUUID(), seq: '0' };
    const bus = http.createServer(async (req, res) => {
        let requestId;
        try {
            const context = verify(req, await readBytes(req));
            requestId = context.requestId;

            if (req.method !== 'GET' || !['/status', '/v1/session'].includes(req.url)) {
                throw new BoundaryError(503, 'RESET_RECOVERY_REQUIRED', 'El Gateway está en recuperación. Las acciones están bloqueadas.');
            }
            if (req.url === '/status') {
                requireCapability(context.actor, 'admin:write');
                return sendJson(res, 200, diagnostic, requestId);
            }
            requireCapability(context.actor, 'conversations:read');
            const session = assertValid('SessionResponse', {
                actor: context.actor,
                policy: { globalMode: 'ignored_all', globalPaused: true, policyVersion: '1' },
                snapshot,
                recovery: diagnostic
            });
            return sendJson(res, 200, session, requestId);
        } catch (error) {
            sendError(res, error, requestId);
        }
    });

    const stop = () => {
        for (const server of [health, bus]) {
            server.close();
            server.closeAllConnections();
        }
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);

    health.once('error', () => {
        console.error('RESET_RECOVERY_LISTENER_FAILED');
        process.exitCode = 1;
        stop();
    });
    bus.once('error', () => console.error('RESET_RECOVERY_BUS_FAILED'));
    health.listen(Number(process.env.STATUS_PORT || 5300), process.env.STATUS_HOST || '127.0.0.1');
    bus.listen(Number(process.env.INTERNAL_BUS_PORT || 5400), process.env.INTERNAL_BUS_HOST || '127.0.0.1');
}

module.exports = { startResetRecoveryServer };
