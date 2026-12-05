// Tests del bloqueo de borrado de perfiles en uso (SPEC-ASISTENTE-PROVEEDORES-V1 §8).
// El brain NO corre en CI; aquí se verifica el contrato HTTP del bus antes de
// llegar al brain: 409 con contador si el perfil está asignado a conversaciones.
process.env.SDK_BOT_TEST = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { withTempDbPaths } = require('./helpers/tmpPaths');
const t = withTempDbPaths();

const { startInternalBus } = require('../services/internalBus');

let server;
let port;

before(() => new Promise(resolve => {
    server = startInternalBus({
        port: 0,
        profileUsageCount: async key => (key === 'ventas' ? 3 : 0)
    });
    server.once('listening', () => {
        port = server.address().port;
        resolve();
    });
}));

after(() => {
    server.close();
    t.restore();
});

test('DELETE /profiles/<key> en uso → 409 con contador y sin borrar', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/profiles/ventas`, { method: 'DELETE' });
    assert.strictEqual(res.status, 409);
    const d = await res.json();
    assert.strictEqual(d.success, false);
    assert.strictEqual(d.code, 'PROFILE_IN_USE');
    assert.strictEqual(d.count, 3);
    assert.match(d.message, /asign/i);
});

test('DELETE /profiles/<key> sin uso → no bloquea (502 sin brain)', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/profiles/otro`, { method: 'DELETE' });
    assert.ok([400, 502].includes(res.status), `status ${res.status} ∈ {400, 502}`);
    const d = await res.json();
    assert.strictEqual(d.success, false);
});