process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-tuning-'));
const file = path.join(dir, '.env.tuning');
fs.writeFileSync(file, 'GATEWAY_TEST_RELOAD=uno\n', 'utf-8');
process.env.SDK_TUNING_PATH = file;
delete process.env.GATEWAY_TEST_RELOAD;

const { str, num } = require('../tuning');

test('P10: .env.tuning se recarga al cambiar el archivo, sin reiniciar el proceso', () => {
    assert.equal(str('GATEWAY_TEST_RELOAD', 'respaldo'), 'uno');

    fs.writeFileSync(file, 'GATEWAY_TEST_RELOAD=dos\nGATEWAY_TEST_NUM=42\n', 'utf-8');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(file, future, future);
    assert.equal(str('GATEWAY_TEST_RELOAD', 'respaldo'), 'dos');
    assert.equal(num('GATEWAY_TEST_NUM', 0), 42);

    // El entorno sigue ganando sobre el archivo.
    process.env.GATEWAY_TEST_RELOAD = 'entorno';
    assert.equal(str('GATEWAY_TEST_RELOAD', 'respaldo'), 'entorno');
    delete process.env.GATEWAY_TEST_RELOAD;

    // Archivo borrado: vuelve al fallback sin romper lecturas posteriores.
    fs.unlinkSync(file);
    assert.equal(str('GATEWAY_TEST_RELOAD', 'respaldo'), 'respaldo');
});
