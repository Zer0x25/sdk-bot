// @ts-check
/**
 * ⏱️ Rate limiter con ventana deslizante por clave (Fase 2, S2).
 * createRateLimiter(max, windowMs) → fn(key[, maxOverride]) devuelve true si
 * EXCEDE el límite. `max` puede ser una función para resolverlo en cada trabajo
 * (config efectiva sin reinicio); `maxOverride` permite usar un snapshot ya
 * tomado por el llamador. La tabla se poda cuando crece (memoria contenida).
 */
function createRateLimiter(maxCalls, windowMs) {
    const hits = new Map(); // key -> [timestamps]
    const limitOf = typeof maxCalls === 'function' ? maxCalls : () => maxCalls;

    function prune(now) {
        if (hits.size <= 10000) return;
        for (const [key, arr] of hits) {
            const fresh = arr.filter(t => now - t < windowMs);
            if (fresh.length === 0) hits.delete(key);
            else hits.set(key, fresh);
        }
    }

    const isLimited = function isLimited(key, maxOverride) {
        const now = Date.now();
        prune(now);
        const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
        const max = maxOverride ?? limitOf();
        if (arr.length >= max) {
            hits.set(key, arr);
            return true;
        }
        arr.push(now);
        hits.set(key, arr);
        return false;
    };

    // 📊 Métricas para GET /status (F4-P3)
    isLimited.stats = () => ({ keys_tracked: hits.size, max_per_window: limitOf(), window_ms: windowMs });

    return isLimited;
}

module.exports = { createRateLimiter };
