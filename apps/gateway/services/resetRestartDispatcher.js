// @ts-check
const { restartGatewayProcess } = require('./factoryReset');

/**
 * Restart dispatch is separate from ordinary process effects: a completed
 * reset has already moved the lifecycle out of `ready` and drained its writers.
 * @param {() => void} restart
 */
function createResetRestartDispatcher(restart = restartGatewayProcess) {
    let dispatched = false;
    /** @param {{success?: boolean, code?: string}|null|undefined} result */
    return result => {
        if (dispatched || result?.success !== true || result.code !== 'RESET_RESTART_PENDING') return false;
        restart();
        dispatched = true;
        return true;
    };
}

const scheduleResetRestart = createResetRestartDispatcher();

module.exports = { createResetRestartDispatcher, scheduleResetRestart };
