// Explicitly supplied address/key; this module never reads environment or files.
function error(code) { return Object.assign(new Error(code), { code }); }

async function requestBrainReset({ baseUrl, apiKey, resetId, timeoutMs = 5000, fetchImpl = fetch }) {
    if (typeof apiKey !== 'string' || !apiKey) throw error('BRAIN_ADMIN_KEY_REQUIRED');
    if (typeof resetId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(resetId)) throw error('RESET_ID_INVALID');
    let response;
    try {
        response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/reset-state`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
            body: JSON.stringify({ resetId, providers: 'preserve' }), signal: AbortSignal.timeout(timeoutMs)
        });
    } catch { throw error('RESET_BRAIN_RESULT_UNCERTAIN'); }
    if (!response.ok) throw error('RESET_BRAIN_RESULT_UNCERTAIN');
    let body;
    try { body = await response.json(); } catch { throw error('RESET_BRAIN_RESULT_UNCERTAIN'); }
    if (body?.status !== 'ok' || body.resetId !== resetId || !Number.isSafeInteger(body.epoch) || body.epoch < 1
        || body.providers?.policy !== 'preserve' || body.providers?.reset !== false
        || !Number.isSafeInteger(body.cleared?.messages) || body.cleared.messages < 0
        || !Number.isSafeInteger(body.cleared?.generations) || body.cleared.generations < 0
        || typeof body.checkpoint?.busy !== 'boolean') throw error('RESET_BRAIN_RESULT_UNCERTAIN');
    return { resetId, epoch: body.epoch, cleared: body.cleared, checkpoint: body.checkpoint,
        providers: { policy: 'preserve', reset: false } };
}
module.exports = { requestBrainReset };
