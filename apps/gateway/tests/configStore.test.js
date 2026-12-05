process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load, save, storePath } = require('../services/configStore');

function tempEnv() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-store-'));
    return { env: { SDK_CONFIG_STORE_PATH: path.join(dir, 'config-store.json') }, dir };
}

test('store guarda y carga overrides, versión y auditoría', () => {
    const { env, dir } = tempEnv();
    try {
        save({ configVersion: 7, overrides: { GATEWAY_AFK_PROB: 0.5 }, audit: [{ action: 'update', key: 'GATEWAY_AFK_PROB' }] }, env);
        const loaded = load(env);
        assert.equal(loaded.configVersion, 7);
        assert.deepEqual(loaded.overrides, { GATEWAY_AFK_PROB: 0.5 });
        assert.equal(loaded.audit.length, 1);
        assert.equal(storePath(env), env.SDK_CONFIG_STORE_PATH);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store es atómico y no deja temporales', () => {
    const { env, dir } = tempEnv();
    try {
        save({ configVersion: 1, overrides: {}, audit: [] }, env);
        save({ configVersion: 2, overrides: { STT_TIMEOUT_MS: 1000 }, audit: [] }, env);
        assert.equal(load(env).configVersion, 2);
        assert.deepEqual(fs.readdirSync(dir), ['config-store.json']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store corrupto o de versión desconocida se ignora', () => {
    const { env, dir } = tempEnv();
    try {
        fs.writeFileSync(env.SDK_CONFIG_STORE_PATH, '{roto');
        assert.deepEqual(load(env).overrides, {});
        fs.writeFileSync(env.SDK_CONFIG_STORE_PATH, JSON.stringify({ version: 99 }));
        assert.equal(load(env).configVersion, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('en tests sin ruta explícita no persiste', () => {
    const loaded = load({ SDK_BOT_TEST: '1' });
    assert.deepEqual(loaded.overrides, {});
    assert.doesNotThrow(() => save({ configVersion: 1, overrides: {}, audit: [] }, { SDK_BOT_TEST: '1' }));
});