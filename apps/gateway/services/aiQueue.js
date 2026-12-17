// @ts-check
const { cat } = require('./logger');
const { getConfigValue } = require('./configRegistry');

const log = cat('AI');

// Leído en cada pump: un PATCH de GATEWAY_AI_MAX_CONCURRENCY aplica en
// caliente a los trabajos en espera (los activos terminan con su cupo).
function maxConcurrency() {
    const value = getConfigValue('GATEWAY_AI_MAX_CONCURRENCY', 3);
    return Number.isSafeInteger(value) && value >= 1 ? value : 3;
}

/**
 * 🎯 Pool de concurrencia global (B6/R7).
 * Máximo MAX_CONCURRENCY llamadas a la IA a la vez; el resto espera en cola FIFO.
 * Evita saturar a los proveedores (Groq/OpenRouter/Gemini) con clientes simultáneos.
 * Tunable vía GATEWAY_AI_MAX_CONCURRENCY en .env.tuning / runtime config.
 */
let active = 0;
const queue = [];

function enqueueAI(task) {
    return new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        pump();
    });
}

function pump() {
    const limit = maxConcurrency();
    while (active < limit && queue.length > 0) {
        const { task, resolve, reject } = queue.shift();
        active += 1;
        log.info(`🎯 [POOL AI] ${active}/${limit} llamadas activas | ${queue.length} en cola.`);
        task()
            .then(resolve, reject)
            .finally(() => {
                active -= 1;
                pump();
            });
    }
}

function poolStats() {
    return { active, queued: queue.length, max: maxConcurrency() };
}

module.exports = { enqueueAI, poolStats };
