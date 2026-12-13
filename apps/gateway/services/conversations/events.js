// @ts-check
'use strict';

// Lectura de eventos del archive (dominio extraído de worker.js).
//
// Solo lectura; recibe helpers SQL, `snapshot` y validación por inyección para no
// acoplarse a la variable `db` del worker.

function createEventStore(deps) {
    const { assertValid, snapshot, one, all, fail } = deps;

    // Modo secuencial (cursor por longitud+lexicográfico) usado por el replay.
    function events(input) {
        const after = input.after ?? '0';
        assertValid('Sequence', after);
        const limit = input.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
        return all(`SELECT payload FROM events
            WHERE length(seq)>length(?) OR (length(seq)=length(?) AND seq>?)
            ORDER BY length(seq),seq LIMIT ?`, after, after, after, limit)
            .map(row => JSON.parse(row.payload));
    }

    // Página acotada por rango [after, through] con snapshot y seq más antiguo.
    function eventPage(input) {
        const after = input.after ?? '0';
        assertValid('Sequence', after);
        const current = snapshot();
        const through = input.through ?? current.seq;
        assertValid('Sequence', through);
        const afterValue = BigInt(after), throughValue = BigInt(through), currentValue = BigInt(current.seq);
        if (afterValue > throughValue || throughValue > currentValue) fail('INVALID_EVENT_RANGE');
        const limit = input.limit ?? 1000;
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) fail('INVALID_LIMIT');
        const oldestSeq = one('SELECT seq FROM events ORDER BY length(seq),seq LIMIT 1')?.seq ?? null;
        const items = all(`SELECT payload FROM events
            WHERE (length(seq)>length(?) OR (length(seq)=length(?) AND seq>?))
            AND (length(seq)<length(?) OR (length(seq)=length(?) AND seq<=?))
            ORDER BY length(seq),seq LIMIT ?`, after, after, after, through, through, through, limit)
            .map(row => JSON.parse(row.payload));
        return { items, snapshot: current, oldestSeq };
    }

    return { events, eventPage };
}

module.exports = { createEventStore };