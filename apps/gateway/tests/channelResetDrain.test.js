const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const temporary = withTempDbPaths();
after(() => temporary.restore());

const { useMultiFileAuthState } = require('@whiskeysockets/baileys');
const WhatsappAdapter = require('../adapters/whatsappAdapter');
const TelegramAdapter = require('../adapters/telegramAdapter');
const { saveSettingsDB } = require('../services/db');
const { createArchive } = require('../services/conversations');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetJournal } = require('../services/resetJournal');

function deferred(t) {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    t.after(() => release());
    return { ready, release };
}

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'channel-reset-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const lifecycle = createResetLifecycle();
    const journal = createResetJournal(dir);
    return { dir, lifecycle, journal };
}

test('before purging, reset drains WhatsApp auth writes and Telegram capture without admitting more events', { timeout: 15000 }, async t => {
    const { dir, lifecycle, journal } = await fixture(t);
    const authDir = path.join(dir, 'auth');
    const archive = createArchive({ path: path.join(dir, 'archive.db') });
    t.after(() => archive.close());
    await archive.ready;
    const credsEntered = deferred(t), credsFinish = deferred(t), credsWritten = deferred(t);
    const keysEntered = deferred(t), keysFinish = deferred(t);
    const commitEntered = deferred(t), commitFinish = deferred(t);
    const menuFinish = deferred(t);

    let socket, keys, sockets = 0, ends = 0, credentialSaves = 0, keyBatches = 0;
    const whatsapp = new WhatsappAdapter({
        async loadAuth() {
            const auth = await useMultiFileAuthState(authDir);
            const set = auth.state.keys.set;
            auth.state.keys.set = async data => {
                keyBatches++;
                keysEntered.release();
                await keysFinish.ready;
                await set(data);
            };
            return { state: auth.state, async saveCreds() {
                credentialSaves++;
                credsEntered.release();
                await credsFinish.ready;
                await auth.saveCreds();
                credsWritten.release();
            } };
        },
        makeSocket(options) {
            sockets++;
            keys = options.auth.keys;
            socket = { ev: new EventEmitter(), end: () => { ends++; } };
            return socket;
        }
    });
    t.after(() => whatsapp.disconnect());
    await whatsapp.connect();
    socket.ev.emit('creds.update', {});
    const keyWrite = keys.set({ session: { fixture: Buffer.from('synthetic') } });
    whatsapp.RECONNECT_BACKOFF_MS = [60_000];
    whatsapp.scheduleReconnect();

    saveSettingsDB({ telegramToken: 'fixture_token', telegramChatId: '555', globalMode: 'ignored_all' });
    let polls = 0, delivered = 0, pollSignal;
    const originalCommit = archive.captureTelegramBatch.bind(archive);
    t.mock.method(archive, 'captureTelegramBatch', async input => {
        commitEntered.release();
        await commitFinish.ready;
        return originalCommit(input);
    });
    const telegram = new TelegramAdapter({
        archive,
        getMe: async () => ({ ok: true, result: { id: 42, is_bot: true } }),
        async getUpdates({ signal }) {
            polls++;
            pollSignal = signal;
            return { ok: true, result: [{ update_id: 1, message: {
                message_id: 2, date: 1760000000, text: '/estado',
                chat: { id: 555, type: 'private' }, from: { id: 555, first_name: 'Fixture' }
            } }] };
        },
        updateMenu: () => menuFinish.ready
    });
    t.after(() => telegram.disconnect());
    telegram.on('admin_inbox_pending', () => { delivered++; });
    await telegram.connect();
    const accountId = telegram.accountId;
    await Promise.all([credsEntered.ready, keysEntered.ready, commitEntered.ready]);

    lifecycle.registerQuiescer(() => whatsapp.stopForReset());
    lifecycle.registerQuiescer(() => telegram.stopForReset());
    let purges = 0;
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true, timeoutMs: 6000,
        async purge(resetId) {
            purges++;
            await fs.stat(path.join(authDir, 'creds.json'));
            assert.equal((await keys.get('session', ['fixture'])).fixture.toString(), 'synthetic');
            assert.equal(await archive.telegramCursor(accountId), '1');
            return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
                providers: { policy: 'preserve', reset: false }, checkpoint: { busy: false } };
        },
        closeResources: async () => {},
        async wipe() {
            await fs.rm(authDir, { recursive: true });
            return { errors: [], missing: [], deleted: [authDir] };
        }
    });
    const result = coordinator.run('channels-fixture');
    await nextTurn();
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(ends, 1);
    assert.equal(whatsapp.reconnectTimer, null);
    assert.equal(pollSignal.aborted, true);
    await Promise.all([whatsapp.connect(), telegram.connect()]);
    socket.ev.emit('creds.update', {});
    socket.ev.emit('connection.update', { connection: 'close' });
    await keys.set({ session: { late: Buffer.from('late') } });

    commitFinish.release();
    await telegram.pollTask;
    menuFinish.release();
    credsFinish.release();
    await credsWritten.ready;
    await nextTurn();
    assert.equal(purges, 0, 'the admitted key write must settle as well');
    keysFinish.release();
    await keyWrite;
    assert.equal((await result).code, 'RESET_RESTART_PENDING');
    await keys.set({ session: { after: Buffer.from('late') } });
    await assert.rejects(fs.stat(authDir), { code: 'ENOENT' });
    assert.deepEqual({ sockets, ends, credentialSaves, keyBatches, polls, delivered },
        { sockets: 1, ends: 1, credentialSaves: 1, keyBatches: 1, polls: 1, delivered: 0 });
});

test('a failed Baileys multi-file key batch leaves the reset in quiescing', { timeout: 10000 }, async t => {
    const { lifecycle, journal } = await fixture(t);
    let keys;
    const whatsapp = new WhatsappAdapter({
        loadAuth: async () => ({
            state: { creds: { registered: true }, keys: { async set() { throw Error('one file failed'); } } },
            saveCreds: async () => {}
        }),
        makeSocket(options) {
            keys = options.auth.keys;
            return { ev: new EventEmitter(), end() {} };
        }
    });
    await whatsapp.connect();
    await assert.rejects(keys.set({}), /one file failed/);
    lifecycle.registerQuiescer(() => whatsapp.stopForReset());
    let purges = 0;
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true,
        purge: async () => { purges++; }, closeResources: async () => {}, wipe: async () => {}
    });
    const result = await coordinator.run('failed-key-batch');
    assert.equal(result.code, 'RESET_CLOSE_FAILED');
    assert.deepEqual(result.causes.map(cause => cause.code), ['RESET_WHATSAPP_DRAIN_FAILED']);
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(purges, 0);
});

test('WhatsApp reset waits for auth initialization and prevents a late socket', { timeout: 10000 }, async t => {
    const { dir } = await fixture(t);
    const entered = deferred(t), finish = deferred(t);
    const whatsapp = new WhatsappAdapter({
        async loadAuth() {
            entered.release();
            await finish.ready;
            return useMultiFileAuthState(path.join(dir, 'auth'));
        },
        makeSocket() { assert.fail('no socket may be installed after reset starts'); }
    });
    const connection = whatsapp.connect();
    await entered.ready;
    let drained = false;
    const stopping = whatsapp.stopForReset().then(() => { drained = true; });
    await nextTurn();
    assert.equal(drained, false);
    finish.release();
    await Promise.all([connection, stopping]);
    assert.equal(whatsapp.sock, null);
});
