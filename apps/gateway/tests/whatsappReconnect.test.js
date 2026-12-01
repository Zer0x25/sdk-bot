const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const temporary = withTempDbPaths();
after(() => temporary.restore());

const { DEFAULT_CONNECTION_CONFIG } = require('@whiskeysockets/baileys');
const WhatsappAdapter = require('../adapters/whatsappAdapter');

const bundledVersion = DEFAULT_CONNECTION_CONFIG.version;
const refreshedVersion = [bundledVersion[0], bundledVersion[1], bundledVersion[2] + 1];

async function setup(t, result) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const sockets = [];
    const versions = [];
    const signals = [];
    const adapter = new WhatsappAdapter({
        loadAuth: async () => ({
            state: { creds: { registered: true } },
            saveCreds: async () => assert.fail('405 must not replace the saved credentials')
        }),
        makeSocket: ({ version }) => {
            const socket = { ev: new EventEmitter(), end() {} };
            sockets.push(socket);
            versions.push(version);
            return socket;
        },
        fetchWebVersion: async ({ signal }) => {
            signals.push(signal);
            return result;
        }
    });
    adapter.isSessionRegistered = () => true;
    adapter.hasPairedIdentity = () => true;
    t.after(() => adapter.disconnect());
    await adapter.connect();
    function close(statusCode) {
        sockets.at(-1).ev.emit('connection.update', {
            connection: 'close', lastDisconnect: { error: { output: { statusCode } } }
        });
    }
    async function tick(delay = 1000) {
        t.mock.timers.tick(delay);
        await new Promise(resolve => setImmediate(resolve));
    }
    return { adapter, sockets, versions, signals, close, tick };
}

test('a 405 retries once with a different WhatsApp Web revision, then stops on another 405', async t => {
    const wa = await setup(t, { isLatest: true, version: refreshedVersion });
    assert.deepEqual(wa.versions, [undefined]);
    wa.close(405);
    assert.equal(wa.adapter.status, 'reconnecting');
    await wa.tick();
    assert.deepEqual(wa.versions, [undefined, refreshedVersion]);
    assert.equal(wa.signals.length, 1);
    assert.equal(wa.signals[0].aborted, false);

    wa.close(405);
    assert.equal(wa.adapter.status, 'standby');
    assert.equal(wa.adapter.statusDetail, 'wa_version_rejected');
    await wa.tick(60_000);
    assert.equal(wa.versions.length, 2);
    assert.equal(wa.signals.length, 1);
});

test('a stale or unavailable revision does not reopen a socket after a 405', async t => {
    for (const result of [
        { isLatest: true, version: bundledVersion },
        { isLatest: false, version: refreshedVersion }
    ]) {
        await t.test(JSON.stringify(result), async subtest => {
            const wa = await setup(subtest, result);
            wa.close(405);
            await wa.tick();
            assert.equal(wa.adapter.status, 'standby');
            assert.equal(wa.adapter.statusDetail, 'wa_version_unavailable');
            assert.deepEqual(wa.versions, [undefined]);
            await wa.tick(60_000);
            assert.equal(wa.signals.length, 1);
        });
    }
});

test('automatic reconnect still uses the refreshed revision after a normal drop', async t => {
    const wa = await setup(t, { isLatest: true, version: refreshedVersion });
    wa.close(405);
    await wa.tick();
    wa.sockets.at(-1).ev.emit('connection.update', { connection: 'open' });
    assert.equal(wa.adapter.status, 'open');
    wa.close(408);
    await wa.tick();
    assert.deepEqual(wa.versions, [undefined, refreshedVersion, refreshedVersion]);
    assert.equal(wa.signals.length, 1);
});
