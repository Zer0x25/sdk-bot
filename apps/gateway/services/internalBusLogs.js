// @ts-check
/**
 * 📜 SSE de logs del bus interno (extraído de internalBus.js).
 *
 * Lee el archivo de log activo más reciente por componente y difunde JSON
 * `{ component, line }` por SSE, con historial inicial, heartbeat y detección
 * de truncación/re-escritura. No comparte estado con el resto del bus; solo
 * depende de `fs`, `path` y las rutas de estado.
 */
const fs = require('fs');
const path = require('path');
const { GATEWAY_STATE_DIR, BRAIN_STATE_DIR } = require('../lib/repoPaths');

// Rutas de logs con override por env (tests con archivos fake, nunca tocar los reales)
const LOG_DIRS = {
    get gateway() { return process.env.SDK_ADMIN_WEB_LOG_GATEWAY || path.join(GATEWAY_STATE_DIR, 'logs'); },
    get brain() { return process.env.SDK_ADMIN_WEB_LOG_BRAIN || path.join(BRAIN_STATE_DIR, 'logs'); }
};
const LOG_PATTERNS = { gateway: /^gateway(\.\d+)?\.log(\.\d+)?$/, brain: /^brain(\.\d+)?\.log(\.\d+)?$/ };
const LINE_CAP = 8192;

/**
 * Encuentra la ruta del archivo de log activo más reciente para un componente.
 * @param {'gateway'|'brain'} component
 * @returns {string|null}
 */
function findActiveLogFile(component) {
    const dir = LOG_DIRS[component];
    const pattern = LOG_PATTERNS[component];
    /** @type {string|null} */
    let best = null;
    let bestMtime = -1;
    let files;
    try { files = fs.readdirSync(dir); } catch { return null; }
    for (const f of files) {
        if (!pattern.test(f)) continue;
        const p = path.join(dir, f);
        let st;
        try { st = fs.statSync(p); } catch { continue; }
        if (st.mtimeMs > bestMtime) {
            bestMtime = st.mtimeMs;
            best = p;
        }
    }
    return best;
}

/**
 * @param {import('http').ServerResponse} res
 * @param {URLSearchParams} params
 */
function streamLogs(res, params) {
    const component = params.get('component') === 'brain' ? 'brain' : 'gateway';
    const rawHist = params.get('history');
    const history = rawHist == null ? 100 : Math.min(Math.max(Number(rawHist) || 0, 0), 500);
    const dir = LOG_DIRS[component];
    const pattern = LOG_PATTERNS[component];

    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');

    let closed = false;
    /** @type {Map<string, {size: number, mtimeMs: number}>} posición por archivo */
    const positions = new Map();

    const send = (line) => {
        if (closed) return;
        const text = line.length > LINE_CAP ? line.slice(0, LINE_CAP) + '…' : line;
        res.write(`data: ${JSON.stringify({ component, line: text })}\n\n`);
    };

    // Heartbeat: mantiene la conexión viva a través de proxies
    const hb = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 15000).unref();

    /**
     * Lee las últimas N líneas del archivo más reciente como historial.
     */
    function sendHistory() {
        const best = findActiveLogFile(component);
        if (!best) return;
        let st;
        try { st = fs.statSync(best); } catch { return; }
        const chunk = Math.max(0, st.size - 64 * 1024);
        const fd = fs.openSync(best, 'r');
        const buf = Buffer.alloc(st.size - chunk);
        try { fs.readSync(fd, buf, 0, buf.length, chunk); } finally { fs.closeSync(fd); }
        const lines = buf.toString('utf8').split('\n').filter(Boolean);
        const hist = history > 0 ? lines.slice(-history) : [];
        for (const l of hist) send(l);
        positions.set(best, { size: st.size, mtimeMs: st.mtimeMs });
    }

    /**
     * Lee las líneas nuevas de todos los archivos que crecieron, se truncaron
     * o se reescribieron (mismo tamaño pero mtime distinto).
     */
    function tick() {
        if (closed) return;
        let files;
        try { files = fs.readdirSync(dir); } catch { return; }
        const seen = new Set();
        for (const f of files) {
            if (!pattern.test(f)) continue;
            const p = path.join(dir, f);
            seen.add(p);
            let st;
            try { st = fs.statSync(p); } catch { positions.delete(p); continue; }
            const prev = positions.get(p);
            if (!prev) { positions.set(p, { size: st.size, mtimeMs: st.mtimeMs }); continue; }
            let start;
            if (st.size < prev.size) start = 0;                      // truncación real (clear-logs) -> recarga todo
            else if (st.size > prev.size) start = prev.size;         // crecimiento normal -> solo lo nuevo
            else if (st.mtimeMs !== prev.mtimeMs) start = 0;         // igual tamaño pero mtime distinto = re-escritura -> recarga todo
            else continue;                                           // igual tamaño y mtime: sin cambios
            const fd = fs.openSync(p, 'r');
            const buf = Buffer.alloc(st.size - start);
            try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
            const lines = buf.toString('utf8').split('\n');
            for (const l of lines) if (l) send(l);
            positions.set(p, { size: st.size, mtimeMs: st.mtimeMs });
        }
        for (const p of positions.keys()) if (!seen.has(p)) positions.delete(p);
    }

    const iv = setInterval(tick, 1000).unref();
    res.on('close', () => {
        closed = true;
        clearInterval(iv);
        clearInterval(hb);
    });
    sendHistory();
    tick();
}

module.exports = { streamLogs, findActiveLogFile, LOG_DIRS, LOG_PATTERNS };