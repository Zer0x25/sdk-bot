// @ts-check
// Helpers puros de cursor y SSE extraídos de sessionApi.js.
//
// Reciben `invalid` por inyección para no duplicar la construcción de errores de
// la frontera; el resto de dependencias (crypto, contracts, BoundaryError) se
// importan aquí.

const crypto = require('node:crypto');
const { assertValid, validate } = require('@sdk-bot/contracts');
const { BoundaryError } = require('../lib/httpBoundary');

function createStreamHelpers(invalid) {
    function stableHash(value) {
        const secret = process.env.SDK_PANEL_GATEWAY_SECRET;
        if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
            throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Frontera del panel sin configurar.');
        }
        return crypto.createHmac('sha256', secret).update('sdk-bot/page-scope/v1\0')
            .update(JSON.stringify(value)).digest('base64url');
    }

    function cursorMac(body) {
        const secret = process.env.SDK_PANEL_GATEWAY_SECRET;
        if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
            throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Frontera del panel sin configurar.');
        }
        return crypto.createHmac('sha256', secret).update('sdk-bot/page-cursor/v1\0').update(body).digest();
    }

    function encodeCursor(payload) {
        const body = Buffer.from(JSON.stringify(payload));
        const signature = cursorMac(body);
        const token = Buffer.concat([body, signature]).toString('base64url');
        if (token.length > 2048) throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'No se pudo crear el cursor.');
        return token;
    }

    function decodeCursor(token, expectedKind) {
        if (!validate('PageCursor', token).valid) throw invalid('Cursor inválido.');
        let bytes;
        try {
            bytes = Buffer.from(token, 'base64url');
            if (bytes.toString('base64url') !== token || bytes.length <= 32) throw new Error('invalid');
        } catch { throw invalid('Cursor inválido.'); }
        const body = bytes.subarray(0, -32);
        const signature = bytes.subarray(-32);
        const expected = cursorMac(body);
        if (!crypto.timingSafeEqual(signature, expected)) {
            throw new BoundaryError(410, 'CURSOR_EXPIRED', 'El cursor venció; vuelve a cargar la vista.');
        }
        let payload;
        try { payload = JSON.parse(body.toString('utf8')); }
        catch { throw invalid('Cursor inválido.'); }
        if (!payload || payload.v !== 1 || payload.kind !== expectedKind) throw invalid('Cursor inválido.');
        return payload;
    }

    function requireEpoch(payload, snapshot) {
        if (payload.epoch !== snapshot.dataEpoch) {
            throw new BoundaryError(409, 'DATA_EPOCH_MISMATCH', 'El archivo cambió de época; vuelve a cargar la vista.');
        }
    }

    function lastEventCursor(req) {
        const rawHeaders = Array.isArray(req.rawHeaders) ? req.rawHeaders : [];
        let occurrences = 0;
        for (let index = 0; index < rawHeaders.length; index += 2) {
            if (String(rawHeaders[index]).toLowerCase() === 'last-event-id') occurrences += 1;
        }
        const value = req.headers['last-event-id'];
        if (occurrences > 1 || value !== undefined && typeof value !== 'string') throw invalid('Last-Event-ID inválido.');
        if (value === undefined) return null;
        if (!validate('EventId', value).valid) throw invalid('Last-Event-ID inválido.');
        const separator = value.indexOf(':');
        const cursor = { dataEpoch: value.slice(0, separator), seq: value.slice(separator + 1) };
        if (!validate('EventCursor', cursor).valid) throw invalid('Last-Event-ID inválido.');
        return cursor;
    }

    function sseFrame(event) {
        assertValid('Event', event);
        const id = `${event.cursor.dataEpoch}:${event.cursor.seq}`;
        return `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    }

    function resyncEvent(snapshot, reason) {
        return assertValid('Event', { schemaVersion: 1, cursor: snapshot,
            type: 'resync.required', occurredAt: new Date().toISOString(), data: { reason } });
    }

    return { stableHash, cursorMac, encodeCursor, decodeCursor, requireEpoch, lastEventCursor, sseFrame, resyncEvent };
}

module.exports = { createStreamHelpers };