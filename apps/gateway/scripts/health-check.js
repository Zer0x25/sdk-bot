'use strict';

/**
 * Chequeo de salud agregado (F11 operacion): brain, STT, panel y DB local.
 *
 * Uso: npm run ops:health
 * Env: BRAIN_API_BASE (def. http://127.0.0.1:5100), SDK_STT_BASE_URL o
 *      STT_API_URL (base derivada; def. http://127.0.0.1:9000),
 *      OPS_PANEL_URL o ADMIN_WEB_PORT (def. 5201),
 *      SDK_CONVERSATIONS_DB_PATH.
 * Sale 0 solo si brain, STT y la DB estan bien; el panel es obligatorio
 * unicamente cuando OPS_PANEL_URL esta configurada explicitamente.
 */

const fs = require('node:fs');
const path = require('node:path');
const { gatewayStatePath } = require('../lib/repoPaths');

const TIMEOUT_MS = 3000;

async function probe(url) {
    const started = Date.now();
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        return { up: response.status < 500, ms: Date.now() - started, status: response.status };
    } catch {
        return { up: false, ms: Date.now() - started, status: null };
    }
}

function sttBaseUrl(env) {
    if (env.SDK_STT_BASE_URL) return env.SDK_STT_BASE_URL.replace(/\/$/, '');
    if (env.STT_API_URL) {
        try {
            const url = new URL(env.STT_API_URL);
            return `${url.protocol}//${url.host}`;
        } catch {
            return 'http://127.0.0.1:9000';
        }
    }
    return 'http://127.0.0.1:9000';
}

function dbCheck(env) {
    const dbPath = gatewayStatePath('SDK_CONVERSATIONS_DB_PATH', env);
    const exists = fs.existsSync(dbPath);
    let dirFreeBytes = null;
    if (exists) {
        try {
            const stats = fs.statfsSync(path.dirname(dbPath));
            dirFreeBytes = stats.bavail * stats.bsize;
        } catch {
            dirFreeBytes = null;
        }
    }
    return { exists, dirFreeBytes, bytes: exists ? fs.statSync(dbPath).size : null };
}

async function runChecks(env = process.env) {
    const brainBase = (env.BRAIN_API_BASE || 'http://127.0.0.1:5100').replace(/\/$/, '');
    const panelUrl = env.OPS_PANEL_URL
        || `http://127.0.0.1:${env.ADMIN_WEB_PORT || 5201}/`;
    const [brain, stt, panel] = await Promise.all([
        probe(`${brainBase}/health`),
        probe(`${sttBaseUrl(env)}/health`),
        probe(panelUrl),
    ]);
    const db = dbCheck(env);
    const panelRequired = Boolean(env.OPS_PANEL_URL);
    const ok = brain.up && stt.up && db.exists && (!panelRequired || panel.up);
    return { ok, checks: { brain, stt, panel, db } };
}

async function main() {
    const summary = await runChecks();
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    if (!summary.ok) process.exitCode = 1;
}

if (require.main === module) {
    main().catch((error) => {
        process.stderr.write(`${JSON.stringify({ error: 'HEALTH_CHECK_FAILED', message: error.message })}\n`);
        process.exitCode = 1;
    });
}

module.exports = { runChecks, probe, sttBaseUrl, dbCheck, TIMEOUT_MS };
