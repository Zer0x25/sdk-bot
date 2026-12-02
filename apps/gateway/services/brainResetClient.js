const { isPlainObject, sanitizeMemoryReceipt } = require('./brainResetReceipt');

const MAX_RECEIPT_BYTES = 4096;

function error(code) { return Object.assign(new Error(code), { code }); }

async function readReceipt(response) {
    if (!response.body) throw error('RESET_BRAIN_RESULT_UNCERTAIN');
    const reader = response.body.getReader();
    let size = 0;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let json = '';
    try {
        if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
            throw error('RESET_BRAIN_RESULT_UNCERTAIN');
        }
        while (true) {
            const { done, value } = await reader.read();
            if (done) return JSON.parse(json + decoder.decode());
            size += value.byteLength;
            if (size > MAX_RECEIPT_BYTES) throw error('RESET_BRAIN_RESULT_UNCERTAIN');
            json += decoder.decode(value, { stream: true });
        }
    } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

// Address and key are supplied by the caller. A failed POST may have committed.
async function requestBrainReset({ baseUrl, apiKey, resetId, timeoutMs = 5000 }) {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw error('BRAIN_ADMIN_KEY_REQUIRED');
    if (typeof resetId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(resetId)) throw error('RESET_ID_INVALID');
    try {
        const url = new URL(baseUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
            throw error('RESET_BRAIN_RESULT_UNCERTAIN');
        }
        url.pathname = url.pathname.replace(/\/$/, '') + '/reset-state';
        const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
            body: JSON.stringify({ resetId, providers: 'preserve' }), signal: AbortSignal.timeout(timeoutMs),
            redirect: 'error'
        });
        const body = await readReceipt(response);
        if (!isPlainObject(body) || body.status !== 'ok'
            || body.checkpoint?.mode !== 'TRUNCATE' || body.checkpoint.walFrames !== 0
            || body.checkpoint.checkpointedFrames !== 0) throw error('RESET_BRAIN_RESULT_UNCERTAIN');
        return sanitizeMemoryReceipt(body, resetId);
    } catch { throw error('RESET_BRAIN_RESULT_UNCERTAIN'); }
}

module.exports = { requestBrainReset };
