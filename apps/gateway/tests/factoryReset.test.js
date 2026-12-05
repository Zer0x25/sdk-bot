const { assertInventory } = require('./helpers/resetSandbox');
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Env vars de TODAS las rutas de estado apuntando a temporales: el wipe
// debe tocar exactamente esos archivos y NINGÚN otro (perfiles, otros).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-freset-'));
process.env.SDK_CONVERSATIONS_DB_PATH = path.join(tmp, 'conversations.db');
process.env.SDK_ATTACHMENT_DIR = path.join(tmp, 'attachments');
process.env.SDK_AUTH_DIR = path.join(tmp, 'auth_info_baileys');
process.env.SDK_CONTACTS_DB_PATH = path.join(tmp, 'contacts_db.json');
process.env.SDK_SETTINGS_DB_PATH = path.join(tmp, 'settings_db.json');
process.env.SDK_BROADCAST_DB_PATH = path.join(tmp, 'broadcast_db.json');
process.env.SDK_MESSAGE_QUEUE_PATH = path.join(tmp, 'queue', 'pending_messages.jsonl');
process.env.BRAIN_MEMORY_DB = path.join(tmp, 'memory.db');
process.env.BRAIN_PROVIDERS_CONFIG_PATH = path.join(tmp, 'ai_providers.json');
process.env.SDK_ADMIN_WEB_LOG_GATEWAY = path.join(tmp, 'gwlogs');
process.env.SDK_ADMIN_WEB_LOG_BRAIN = path.join(tmp, 'brlogs');
process.env.SDK_GATEWAY_LOCK_PATH = path.join(tmp, '.gateway.lock');
process.env.SDK_BRAIN_LOCK_PATH = path.join(tmp, '.brain.lock');
process.env.SDK_CONFIG_STORE_PATH = path.join(tmp, 'config-store.json');

const {
    getStatePaths,
    performFactoryReset,
    requestCoordinatedFactoryReset,
    setResetCoordinator,
    lockFiles,
    setWiping,
    isWiping
} = require('../services/factoryReset');
assertInventory([...getStatePaths(), { path: process.env.BRAIN_MEMORY_DB + '-wal' }, { path: process.env.BRAIN_MEMORY_DB + '-shm' }]);

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('getStatePaths resuelve todas las rutas con las env vars (temporales)', () => {
    const paths = getStatePaths();
    assert.strictEqual(paths.length, 14);
    assert.equal(paths.some(entry => entry.path === process.env.SDK_CONFIG_STORE_PATH), true,
        'Overrides de configuración se incluyen en el reset');
    assert.equal(paths.some(entry => entry.path === process.env.SDK_ADMIN_WEB_LOG_BRAIN), false,
        'Brain logs are retained because Brain remains live during Gateway reset');
    assert.equal(paths.some(entry => entry.path === process.env.BRAIN_PROVIDERS_CONFIG_PATH), false,
        'Brain provider configuration is preserved by the Brain reset contract');
    for (const entry of paths) {
        assert.ok(fs.existsSync(entry.path) || path.dirname(entry.path) === tmp || entry.path.startsWith(tmp),
            `ruta bajo el tmp: ${entry.label}`);
        assert.ok(entry.path.startsWith(tmp), `${entry.label}: ${entry.path}`);
    }
    const locks = lockFiles();
    assert.strictEqual(locks.gateway, path.join(tmp, '.gateway.lock'));
    assert.strictEqual(locks.brain, path.join(tmp, '.brain.lock'));
});

test('el reset de fábrica se rechaza antes de invocar el coordinador o borrar estado', async () => {
    for (const entry of getStatePaths()) {
        fs.mkdirSync(path.dirname(entry.path), { recursive: true });
        if (entry.kind === 'dir') fs.mkdirSync(entry.path, { recursive: true });
        else fs.writeFileSync(entry.path, 'fixture');
    }
    const before = getStatePaths().map(entry => [entry.path, fs.existsSync(entry.path)]);
    setResetCoordinator({ run: async () => { assert.fail('se invocó el coordinador con el reset deshabilitado'); } });
    assert.equal((await requestCoordinatedFactoryReset()).code, 'RESET_FACTORY_DISABLED');
    assert.throws(() => performFactoryReset(), { code: 'RESET_FACTORY_DISABLED' });
    for (const [entry, existed] of before) assert.equal(fs.existsSync(entry), existed);
});

test('flag wiping: setWiping/isWiping controlados (los flushes lo consultan)', () => {
    setWiping(false);
    assert.strictEqual(isWiping(), false);
    setWiping(true);
    assert.strictEqual(isWiping(), true);
    setWiping(false);
});
