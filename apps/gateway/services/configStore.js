'use strict';

/**
 * Store durable de overrides y auditoría de configuración (ADR-008).
 *
 * JSON atómico (tmp + rename) en el directorio de estado del Gateway.
 * En tests (SDK_BOT_TEST=1) sin ruta explícita no persiste: evita tocar
 * estado real. Un archivo corrupto se ignora (no bloquea el arranque) y
 * deja el store vacío; la precedencia env > runtime > tuning > default no
 * cambia.
 */

const fs = require('node:fs');
const path = require('node:path');

const { gatewayStatePath } = require('../lib/repoPaths');

const STORE_VERSION = 1;

function storePath(env = process.env) {
    return gatewayStatePath('SDK_CONFIG_STORE_PATH', env);
}

function persistenceEnabled(env = process.env) {
    if (env.SDK_CONFIG_STORE_PATH) return true;
    return env.SDK_BOT_TEST !== '1';
}

/** @returns {{overrides: Record<string, any>, audit: any[], configVersion: number}} */
function load(env = process.env) {
    const empty = { overrides: {}, audit: [], configVersion: 1 };
    if (!persistenceEnabled(env)) return empty;
    try {
        const raw = fs.readFileSync(storePath(env), 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.version !== STORE_VERSION) return empty;
        return {
            overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
            audit: Array.isArray(parsed.audit) ? parsed.audit : [],
            configVersion: Number.isSafeInteger(parsed.configVersion) && parsed.configVersion >= 1 ? parsed.configVersion : 1,
        };
    } catch {
        return empty;
    }
}

function save(state, env = process.env) {
    if (!persistenceEnabled(env)) return;
    const target = storePath(env);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    const body = JSON.stringify({
        version: STORE_VERSION,
        configVersion: state.configVersion,
        overrides: state.overrides,
        audit: state.audit,
    });
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, target);
}

module.exports = { STORE_VERSION, storePath, persistenceEnabled, load, save };