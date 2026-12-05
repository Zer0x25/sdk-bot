const { assertInventory } = require('./helpers/resetSandbox');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-clean-test-'));
for (const key of ['SDK_CONVERSATIONS_DB_PATH','SDK_ATTACHMENT_DIR','SDK_AUTH_DIR','SDK_CONTACTS_DB_PATH','SDK_SETTINGS_DB_PATH','SDK_BROADCAST_DB_PATH','SDK_MESSAGE_QUEUE_PATH','BRAIN_MEMORY_DB','BRAIN_PROVIDERS_CONFIG_PATH','SDK_ADMIN_WEB_LOG_GATEWAY','SDK_ADMIN_WEB_LOG_BRAIN','SDK_GATEWAY_LOCK_PATH','SDK_BRAIN_LOCK_PATH','SDK_CONFIG_STORE_PATH']) process.env[key] = path.join(tmp, key);
process.env.BRAIN_API_KEY = 'fixture'; process.env.SDK_BOT_TEST = '1';
const { getStatePaths } = require('../services/factoryReset');
assertInventory([...getStatePaths(), { path: process.env.BRAIN_MEMORY_DB + '-wal' }, { path: process.env.BRAIN_MEMORY_DB + '-shm' }]);
const { requestCleanReset, tryCleanConfirm, hasPendingCleanReset, completeCleanReset, isCleanResetExecuting, resetForTests } = require('../services/resetCleanFlow');
after(() => { resetForTests(); fs.rmSync(tmp, { recursive: true, force: true }); });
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

test('self-chat confirma antes de iniciar reset y despacha tras RESET_RESTART_PENDING', async () => {
    const order = [];
    const sock = { sendMessage: async (_jid, message) => { order.push(['ack', message.text]); } };
    const result = await completeCleanReset(sock, 'fixture', {
        runReset: async () => { order.push(['reset']); return { success: true, code: 'RESET_RESTART_PENDING' }; },
        dispatchRestart: outcome => { order.push(['restart', outcome.code]); }
    });
    assert.deepEqual(result, { success: true, code: 'RESET_RESTART_PENDING', retryable: false });
    assert.equal(isCleanResetExecuting(), true, 'confirmed reset blocks later message handlers');
    assert.deepEqual(order.map(([kind]) => kind), ['ack', 'reset', 'restart']);
    assert.match(order[0][1], /Confirmación recibida/);
});

test('self-chat libera la confirmación si el preflight rechaza sin tocar estado', async () => {
    const messages = [];
    const sock = { sendMessage: async (_jid, message) => { messages.push(message.text); } };
    const result = await completeCleanReset(sock, 'fixture', {
        runReset: async () => ({ success: false, code: 'RESET_WIPE_UNAVAILABLE', message: 'preflight bloqueado' }),
        dispatchRestart: () => assert.fail('no debe reiniciar tras un preflight rechazado')
    });
    assert.deepEqual(result, { success: false, code: 'RESET_WIPE_UNAVAILABLE', retryable: true });
    assert.equal(isCleanResetExecuting(), false);
    assert.match(messages[0], /Confirmación recibida/);
    assert.equal(messages[1], 'preflight bloqueado');
});

test('self-chat cancela el reset si el acuse de WhatsApp no termina', async () => {
    const order = [];
    const sock = { sendMessage: () => new Promise(() => {}) };
    const result = await completeCleanReset(sock, 'fixture', {
        ackTimeoutMs: 5,
        runReset: async () => { order.push('reset'); return { success: true, code: 'RESET_RESTART_PENDING' }; },
        dispatchRestart: () => { order.push('restart'); }
    });
    assert.deepEqual(result, { success: false, code: 'RESET_ACK_UNAVAILABLE', retryable: true });
    assert.deepEqual(order, []);
    assert.equal(isCleanResetExecuting(), false);
});

test('panel legacy muestra bloqueo y botón inactivo', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../panel/public/index.html'), 'utf8');
    assert.match(html, /id="cleanbtn" disabled/);
    assert.match(html, /Deshabilitado temporalmente por seguridad/);
    const cleanFlow = fs.readFileSync(path.join(__dirname, '../services/resetCleanFlow.js'), 'utf8');
    assert.match(cleanFlow, /logs de Brain se conservan para diagnóstico y recuperación/);
    assert.match(cleanFlow, /configuración de proveedores y claves IA/);
});
