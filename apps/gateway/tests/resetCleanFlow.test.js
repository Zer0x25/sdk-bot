const { assertInventory } = require('./helpers/resetSandbox');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-clean-test-'));
for (const key of ['SDK_CONVERSATIONS_DB_PATH','SDK_ATTACHMENT_DIR','SDK_AUTH_DIR','SDK_CONTACTS_DB_PATH','SDK_SETTINGS_DB_PATH','SDK_BROADCAST_DB_PATH','SDK_MESSAGE_QUEUE_PATH','BRAIN_MEMORY_DB','BRAIN_PROVIDERS_CONFIG_PATH','SDK_ADMIN_WEB_LOG_GATEWAY','SDK_ADMIN_WEB_LOG_BRAIN','SDK_GATEWAY_LOCK_PATH','SDK_BRAIN_LOCK_PATH']) process.env[key] = path.join(tmp, key);
process.env.BRAIN_API_KEY = 'fixture'; process.env.SDK_BOT_TEST = '1';
const { getStatePaths } = require('../services/factoryReset');
assertInventory([...getStatePaths(), { path: process.env.BRAIN_MEMORY_DB + '-wal' }, { path: process.env.BRAIN_MEMORY_DB + '-shm' }]);
const { requestCleanReset, tryCleanConfirm, hasPendingCleanReset } = require('../services/resetCleanFlow');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
test('self-chat rechaza reset de fábrica sin confirmación ni borrado', async () => {
    for (const entry of getStatePaths()) {
        assert.ok(entry.path.startsWith(tmp + path.sep));
        fs.mkdirSync(path.dirname(entry.path), { recursive: true });
        if (entry.kind === 'dir') fs.mkdirSync(entry.path, { recursive: true });
        else fs.writeFileSync(entry.path, 'fixture');
    }
    const sock = { sendMessage: async () => { throw Error('unexpected send'); } };
    const message = requestCleanReset(sock, 'fixture');
    assert.match(message, /deshabilitado/i);
    assert.match(message, /No se ha borrado ningún dato/i);
    assert.equal(hasPendingCleanReset(), false);
    assert.equal(await tryCleanConfirm('BORRAR-TODO', sock, 'fixture'), false);
    for (const entry of getStatePaths()) assert.ok(fs.existsSync(entry.path));
});

test('panel legacy muestra bloqueo y botón inactivo', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../panel/public/index.html'), 'utf8');
    assert.match(html, /id="cleanbtn" disabled/);
    assert.match(html, /Deshabilitado temporalmente por seguridad/);
    const cleanFlow = fs.readFileSync(path.join(__dirname, '../services/resetCleanFlow.js'), 'utf8');
    assert.match(cleanFlow, /logs de Brain se conservan para diagnóstico y recuperación/);
    assert.match(cleanFlow, /configuración de proveedores y claves IA/);
});
