// @ts-check
// Cola de procesamiento del HISTORIAL de mensajes (sync inicial de WhatsApp)
// por chunks que CEDEN el event loop entre lote y lote.
//
// IGUAL que contactSyncQueue pero para mensajes: al vincular, Baileys entrega
// el historial completo de TODOS los chats en messaging-history.set (miles de
// mensajes). Procesarlos de una sola vez satura el event loop, el socket no
// responde los pings y WhatsApp corta la conexión — interrumpiendo la sync a
// medio descargar (por eso antes solo cargaban 59 contactos + 534 msgs).
// La sync completa SOLO ocurre al vincular (no hay re-sync), así que debe
// terminar entera.
const { cat, safeErrorLabel } = require('./logger');

const logError = cat('ERROR');

const CHUNK_SIZE = 100; // mensajes por tick (más conservador que la agenda:
                        // seedMessages hace Map.set + _enforceCaps por cada lote,
                        // y la sync inicial puede traer miles; 100 mantiene el
                        // event loop libre para responder los pings de Baileys).

/** @type {any[][]} cola FIFO de lotes pendientes */
let queue = [];
let stopped = false;
/** @type {NodeJS.Immediate|null} */
let scheduled = null;
/** @type {Set<Promise<any>>} escrituras asíncronas ya iniciadas por el procesador */
const inFlightWrites = new Set();
/** @type {((chunk: any[]) => any) | null} procesador de cada chunk */
let processor = null;

/** @param {(chunk: any[]) => any} fn */
function setProcessor(fn) {
    processor = fn;
}

function trackWrite(result) {
    if (!result || typeof result.then !== 'function') return;
    const write = Promise.resolve(result);
    inFlightWrites.add(write);
    write.then(
        () => inFlightWrites.delete(write),
        error => {
            inFlightWrites.delete(write);
            logError.error(`💬 [MSG-SYNC] Error asíncrono procesando lote (${safeErrorLabel(error)}).`);
        }
    );
}

async function waitForWrites() {
    const failures = [];
    while (inFlightWrites.size > 0) {
        const writes = [...inFlightWrites];
        const outcomes = await Promise.allSettled(writes);
        for (let index = 0; index < writes.length; index++) {
            inFlightWrites.delete(writes[index]);
            const outcome = outcomes[index];
            if (outcome.status === 'rejected') failures.push(outcome.reason);
        }
    }
    if (failures.length > 0) {
        throw Object.assign(new Error(`Fallaron ${failures.length} escritura(s) de la cola de historial durante el cierre.`), {
            code: 'RESET_SYNC_QUEUE_WRITE_FAILED',
            causes: failures.map(error => safeErrorLabel(error))
        });
    }
}

/** @param {any[]} items */
function push(items) {
    if (stopped || !Array.isArray(items) || items.length === 0) return;
    queue.push(items);
    if (!scheduled) scheduled = setImmediate(tick);
}

function tick() {
    if (!queue.length) {
        scheduled = null;
        return;
    }
    const batch = queue[0];
    const chunk = batch.splice(0, CHUNK_SIZE);
    if (batch.length === 0) queue.shift();
    if (processor) {
        try {
            trackWrite(processor(chunk));
        } catch (e) {
            logError.error(`💬 [MSG-SYNC] Error procesando lote (${safeErrorLabel(e)}).`);
        }
    }
    scheduled = stopped || !queue.length ? null : setImmediate(tick);
}

/** Cantidad total de mensajes aún en cola (observabilidad). @returns {number} */
function pendingCount() {
    return queue.reduce((acc, batch) => acc + batch.length, 0);
}

async function stopForReset() {
    stopped = true;
    if (scheduled) clearImmediate(scheduled);
    scheduled = null;
    queue = [];
    // A processed chunk may have started async persistence before the reset.
    // Do not let it finish after the inventory has been wiped.
    await waitForWrites();
}

/** Solo tests: vaciar cola y estado. */
async function resetForTests() {
    try {
        await stopForReset();
    } finally {
        stopped = false;
        processor = null;
    }
}

module.exports = { setProcessor, push, pendingCount, stopForReset, resetForTests, CHUNK_SIZE };
