const http = require('node:http');

function startResetRecoveryServer(lifecycle, code) {
    const server = http.createServer((req, res) => {
        const live = req.method === 'GET' && req.url === '/health';
        res.writeHead(live ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ status: lifecycle.phase, ready: false, code }));
    });
    server.once('error', () => {
        console.error('RESET_RECOVERY_LISTENER_FAILED');
        process.exitCode = 1;
    });
    const stop = () => {
        server.close();
        server.closeAllConnections();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    server.listen(Number(process.env.STATUS_PORT || 5300), process.env.STATUS_HOST || '127.0.0.1');
}

module.exports = { startResetRecoveryServer };
