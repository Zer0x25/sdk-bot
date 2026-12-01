// CLI de reset de fábrica. El protocolo coordinado pertenece al Gateway activo.
const path = require('node:path');
const { FACTORY_RESET_DISABLED, FACTORY_RESET_DISABLED_MESSAGE, lockFiles } = require('./services/factoryReset');
const { BRAIN_STATE_DIR } = require('./lib/repoPaths');

function processOwners() {
    const locks = lockFiles();
    return [
        { name: 'el gateway', lockFile: locks.gateway, entryFile: path.join(__dirname, 'index.js') },
        { name: 'el brain', lockFile: locks.brain, entryFile: path.join(BRAIN_STATE_DIR, 'main.py') }
    ];
}

async function resetStoppedRuntime() {
    const code = FACTORY_RESET_DISABLED ? 'RESET_FACTORY_DISABLED' : 'RESET_WIPE_UNAVAILABLE';
    const message = FACTORY_RESET_DISABLED ? FACTORY_RESET_DISABLED_MESSAGE : 'El reset de fábrica sin un Gateway activo no está disponible.';
    throw Object.assign(new Error(message), { code });
}

async function main() {
    try { await resetStoppedRuntime(); }
    catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

if (require.main === module) void main();

module.exports = { resetStoppedRuntime, processOwners, main };
