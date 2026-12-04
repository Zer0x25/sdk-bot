// @ts-check
/**
 * 🎚️ ENRUTADO DE AUDIO NATIVO vs STT.
 *
 * Decide si un audio entrante debe enviarse al modelo como audio nativo (sin
 * transcribir) o pasar por STT. La única señal fiable es el probe real
 * persistido por el brain (`/ai/audio-capabilities`): un modelo solo se marca
 * `verified` tras aceptar el clip de referencia y devolver texto.
 *
 * Fallar cerrado: ante cualquier error (brain caído, config ilegible, sin
 * cascada) se devuelve `false` y el flujo STT actual se conserva. Nunca se
 * envía audio nativo a un modelo no verificado.
 */
const { getAiAudioCapabilities, getAiConfig } = require('./brainService');
const { cat, safeErrorLabel } = require('./logger');

const log = cat('AUDIO');

const DEFAULT_TTL_MS = 60_000;

// Contadores de enrutado de audio (observabilidad). Se incrementan donde se
// decide la ruta (adapters) y se exponen en GET /status.
//   native     → audio enviado al modelo sin STT
//   stt        → audio normalizado por STT
//   fallback   → el nativo falló y se reintentó por STT (solo Docker)
//   dropped    → el nativo falló y no hay STT: el audio se descarta (p. ej. Termux)
//   superseded → audio nativo extra en un lote mixto: no se envía (se usa el 1.º)
/** @type {{native:number, stt:number, fallback:number, dropped:number, superseded:number}} */
const audioStats = { native: 0, stt: 0, fallback: 0, dropped: 0, superseded: 0 };

function recordAudio(kind) {
    if (kind === 'native' || kind === 'stt' || kind === 'fallback' || kind === 'dropped' || kind === 'superseded') audioStats[kind] += 1;
}

function audioSnapshot() {
    return { native: audioStats.native, stt: audioStats.stt, fallback: audioStats.fallback,
        dropped: audioStats.dropped, superseded: audioStats.superseded };
}

function key(providerId, modelId) {
    return `${providerId}\u0000${modelId}`;
}

/**
 * @param {object} [opts]
 * @param {number} [opts.ttlMs] - vida de la caché de capacidades/modelo activo.
 * @param {() => Promise<any>} [opts.getCapabilities] - override para tests.
 * @param {() => Promise<any>} [opts.getActiveModel] - override para tests.
 * @returns {{ shouldUseNativeAudio: () => Promise<boolean>, invalidate: () => void }}
 */
function createAudioRouter({ ttlMs = DEFAULT_TTL_MS, getCapabilities, getActiveModel } = {}) {
    const loadCapabilities = getCapabilities || getAiAudioCapabilities;
    const loadActiveModel = getActiveModel || getAiConfig;
    /** @type {{at:number, map:Map<string,string>}|null} */
    let capsCache = null;
    /** @type {{at:number, providerId:string, modelId:string}|null} */
    let activeCache = null; // { at, providerId, modelId }

    async function capabilities() {
        const now = Date.now();
        if (capsCache && now - capsCache.at < ttlMs) return capsCache.map;
        const response = await loadCapabilities();
        const map = new Map();
        for (const item of (response && Array.isArray(response.items) ? response.items : [])) {
            if (item && typeof item.providerId === 'string' && typeof item.modelId === 'string') {
                map.set(key(item.providerId, item.modelId), item.status);
            }
        }
        capsCache = { at: now, map };
        return map;
    }

    async function activeModel() {
        const now = Date.now();
        if (activeCache && now - activeCache.at < ttlMs) {
            return { providerId: activeCache.providerId, modelId: activeCache.modelId };
        }
        const config = await loadActiveModel();
        const primary = config && Array.isArray(config.cascade) ? config.cascade[0] : null;
        if (!primary || typeof primary.providerId !== 'string' || typeof primary.modelId !== 'string') return null;
        activeCache = { at: now, providerId: primary.providerId, modelId: primary.modelId };
        return { providerId: primary.providerId, modelId: primary.modelId };
    }

    async function shouldUseNativeAudio() {
        try {
            const [map, active] = await Promise.all([capabilities(), activeModel()]);
            if (!active) return false;
            return map.get(key(active.providerId, active.modelId)) === 'verified';
        } catch (error) {
            log.warn(`↻ No se pudo resolver la capacidad de audio nativo (${safeErrorLabel(error)}); se usa STT.`);
            return false;
        }
    }

    function invalidate() {
        capsCache = null;
        activeCache = null;
    }

    return { shouldUseNativeAudio, invalidate };
}

module.exports = { createAudioRouter, recordAudio, audioSnapshot };