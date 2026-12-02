// @ts-check
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BRAIN_STATE_DIR, REPO_ROOT } = require('../lib/repoPaths');
const { BoundaryError } = require('../lib/httpBoundary');
const { restartGatewayProcess } = require('./factoryReset');
const { cat, safeErrorLabel } = require('./logger');

const log = cat('CORE');
const logError = cat('ERROR');

/**
 * @param {ReturnType<typeof import('./resetLifecycle').createResetLifecycle>} lifecycle
 * @param {{spawnBrain?: typeof spawn, restartDeps?: Parameters<typeof restartGatewayProcess>[0]}} [deps]
 */
function createLegacyProcessEffects(lifecycle, { spawnBrain = spawn, restartDeps } = {}) {
    /** @type {import('node:child_process').ChildProcess | null} */
    let brain = null;
    let restartDispatched = false;

    lifecycle.registerQuiescer(() => {
        // A detached child can write before Brain serves health or publishes its
        // lock. Only its observed exit proves this legacy launch is drained.
        if (brain) {
            throw Object.assign(new Error('El proceso legacy de Brain sigue activo.'), { code: 'RESET_LEGACY_BRAIN_ACTIVE' });
        }
        // systemctl can queue a job even if the client later reports an error.
        if (restartDispatched) {
            throw Object.assign(new Error('Ya se envió una orden de reinicio de Gateway.'), { code: 'RESET_LEGACY_RESTART_DISPATCHED' });
        }
    });

    function assertReady() {
        if (lifecycle.phase !== 'ready') {
            throw new BoundaryError(503, 'SERVICE_UNAVAILABLE', 'Gateway no admite trabajo durante el reset.');
        }
    }

    function scheduleRestart() {
        assertReady();
        restartGatewayProcess({
            ...restartDeps,
            lifecycle,
            onDispatch: () => { restartDispatched = true; }
        });
    }

    async function startBrain() {
        assertReady();
        if (brain) return { success: false, message: 'Ya hay un proceso de Brain lanzado por Gateway.' };
        const env = {
            ...process.env,
            BRAIN_PORT: process.env.BRAIN_PORT || '5100',
            BRAIN_HOST: process.env.BRAIN_HOST || '0.0.0.0',
            LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'America/Santiago'
        };
        try {
            const child = spawnBrain(path.join(BRAIN_STATE_DIR, 'venv', 'bin', 'python'), ['main.py'], {
                cwd: path.join(REPO_ROOT, 'apps', 'brain'), env, detached: true, stdio: 'ignore'
            });
            brain = child;
            // Keep the error listener after spawn. An error from an already
            // created child cannot prove it stopped.
            await new Promise((resolve, reject) => {
                child.once('spawn', () => {
                    child.unref();
                    resolve(undefined);
                });
                child.once('exit', () => { if (brain === child) brain = null; });
                child.on('error', error => {
                    if (child.pid === undefined) {
                        if (brain === child) brain = null;
                        reject(error);
                    } else {
                        logError.error(`🔌 [BUS] Error del proceso Brain (${safeErrorLabel(error)}).`);
                    }
                });
            });
            log.info('🔌 [BUS] Proceso Brain lanzado desde el panel.');
            return { success: true, message: 'Proceso Brain iniciado. El panel mostrará cuándo esté disponible.' };
        } catch (error) {
            logError.error(`🔌 [BUS] No se pudo iniciar Brain (${safeErrorLabel(error)}).`);
            return { success: false, message: 'No se pudo iniciar el proceso de Brain.' };
        }
    }
    return { startBrain, scheduleRestart };
}

module.exports = { createLegacyProcessEffects };
