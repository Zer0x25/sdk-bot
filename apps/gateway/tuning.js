// @ts-check
/**
 * 🎛️ TUNING CENTRALIZADO DEL GATEWAY (Opción A, sin nuevas dependencias).
 *
 * Lee el archivo .env.tuning de la raíz del repo (dos niveles arriba de apps/gateway/).
 * Esa es la única fuente de constantes tunables; NO contiene secretos.
 *
 * Reglas:
 *  - Formato: CLAVE=valor (sin comillas, sin espacios alrededor del =).
 *  - Líneas que empiezan con # o vacías se ignoran.
 *  - Si una var YA está en process.env, process.env gana (override del sistema).
 *  - Si .env.tuning no existe, todas las constantes usan su default hardcodeado
 *    en cada módulo (comportamiento legacy idéntico).
 *  - El archivo se re-lee cuando cambia su mtime (P10): editar .env.tuning a
 *    mano surte efecto en las próximas lecturas sin reiniciar el Gateway.
 *    Esto no aplica a constantes que un módulo haya capturado al importar.
 *
 * helpers: num() / str() para leer con default tipado desde cualquier módulo.
 */
const fs = require('fs');
const path = require('path');
const { REPO_ROOT } = require('./lib/repoPaths');

const TUNING_PATH = process.env.SDK_TUNING_PATH || path.join(REPO_ROOT, '.env.tuning');

/** @type {Record<string, string>} */
const _cache = {};
/** @type {number|null} */
let _mtimeMs = null;
let _loaded = false;

function _reloadIfChanged() {
    /** @type {number|null} */
    let mtimeMs = null;
    try {
        mtimeMs = fs.statSync(TUNING_PATH).mtimeMs;
    } catch {
        // Archivo ausente: mtimeMs queda en null y la caché se limpia abajo.
    }
    if (mtimeMs === null) {
        if (_loaded) {
            for (const key of Object.keys(_cache)) delete _cache[key];
            _mtimeMs = null;
            _loaded = false;
        }
        return;
    }
    if (_loaded && mtimeMs === _mtimeMs) return;
    try {
        const raw = fs.readFileSync(TUNING_PATH, 'utf-8');
        const next = {};
        for (const line of raw.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eq = trimmed.indexOf('=');
            if (eq === -1) continue;
            const key = trimmed.slice(0, eq).trim();
            const value = trimmed.slice(eq + 1).trim();
            if (key) next[key] = value;
        }
        for (const key of Object.keys(_cache)) delete _cache[key];
        Object.assign(_cache, next);
        _mtimeMs = mtimeMs;
        _loaded = true;
    } catch {
        // Si falla la lectura, se conserva la caché anterior.
    }
}

// Carga inicial (compatibilidad: el comportamiento sigue siendo leer al arrancar).
_reloadIfChanged();

/**
 * Lee una clave de tuning. process.env tiene prioridad sobre .env.tuning.
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function str(key, fallback) {
    _reloadIfChanged();
    if (process.env[key] !== undefined) return process.env[key];
    return _cache[key] !== undefined ? _cache[key] : fallback;
}

/**
 * Igual que str() pero convierte a número. Si no es número válido, usa fallback.
 * @param {string} key
 * @param {number} fallback
 * @returns {number}
 */
function num(key, fallback) {
    const v = str(key, String(fallback));
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}

module.exports = { str, num, TUNING_PATH };
