const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { createResetJournal } = require('../services/resetJournal');
const { createResetLifecycle } = require('../services/resetLifecycle');

function deferred() {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    return { ready, release };
}

test('reset waits for admitted writers and prevents late callbacks from recreating wiped files', { timeout: 15000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-reset-writers-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const contactsPath = process.env.SDK_CONTACTS_DB_PATH = path.join(dir, 'contacts.json');
    const settingsPath = process.env.SDK_SETTINGS_DB_PATH = path.join(dir, 'settings.json');
    const queuePath = process.env.SDK_MESSAGE_QUEUE_PATH = path.join(dir, 'pending.jsonl');
    const broadcastsPath = process.env.SDK_BROADCAST_DB_PATH = path.join(dir, 'broadcasts.json');
    process.env.GATEWAY_SAVE_DELAY_MS = '0';
    process.env.SDK_BROADCAST_ENABLED = '1';

    const { registerGatewayResetWriters } = require('../services/gatewayResetWriters');
    const contacts = require('../services/contactSyncQueue');
    const history = require('../services/messageSyncQueue');
    const db = require('../services/db');
    const replay = require('../services/messageQueue');
    const campaigns = require('../services/broadcastService');
    const journal = createResetJournal(dir);
    const lifecycle = createResetLifecycle();
    registerGatewayResetWriters(lifecycle);

    const contactsStarted = deferred();
    const contactsFinish = deferred();
    const settingsStarted = deferred();
    const settingsFinish = deferred();
    const replayStarted = deferred();
    const replayFinish = deferred();
    const campaignStarted = deferred();
    const campaignFinish = deferred();

    const originalRename = fsPromises.rename;
    t.mock.method(fsPromises, 'rename', async (from, to) => {
        if (to === contactsPath) {
            contactsStarted.release();
            await contactsFinish.ready;
        }
        return originalRename(from, to);
    });
    const originalWriteFile = fsPromises.writeFile;
    t.mock.method(fsPromises, 'writeFile', async (file, ...args) => {
        if (file === settingsPath) {
            settingsStarted.release();
            await settingsFinish.ready;
        }
        return originalWriteFile(file, ...args);
    });

    const item = { jid: '56911111111@s.whatsapp.net', text: 'fixture', metadata: {} };
    replay.enqueue(item);
    replay.enqueue(item);
    replay.setSock({});
    replay.setFlushHandler(async () => {
        assert.ok(replay.peek());
        replayStarted.release();
        await replayFinish.ready;
        replay.removeHead();
        assert.equal(replay.peek(), null);
    });
    replay.scheduleFlush();

    const agenda = { user: { phone: '56911111111', isContact: true } };
    db.saveContactsDB(agenda);
    db.saveSettingsDB({ globalMode: 'ignored_all', currentProfile: 'admitted' });

    let sends = 0;
    campaigns.setIsConnected(() => true);
    campaigns.setSock({ sendMessage: async () => {
        sends++;
        campaignStarted.release();
        await campaignFinish.ready;
    } });
    campaigns.enqueueBroadcast('fixture');
    const campaign = campaigns.tick();

    // Await real I/O dispatch; the mocked gates hold completion, not the work itself.
    let watchdog;
    try {
        const deadline = new Promise((_, reject) => {
            watchdog = setTimeout(() => reject(Error('Queued writers did not start')), 8000);
        });
        await Promise.race([
            Promise.all([contactsStarted.ready, settingsStarted.ready, replayStarted.ready, campaignStarted.ready]),
            deadline
        ]);
    } finally {
        clearTimeout(watchdog);
    }
    assert.ok(fs.existsSync(contactsPath + '.tmp'));

    // Queue another debounced save and a second replay timer. The barrier
    // cancels both while the writes and flush above are still in flight.
    db.saveSettingsDB({ currentProfile: 'pending' });
    replay.scheduleFlush();
    let syncCalls = 0;
    for (const queue of [contacts, history]) {
        queue.setProcessor(() => { syncCalls++; });
        queue.push([1]);
    }
    let purges = 0;
    let wipes = 0;
    const paths = [contactsPath, settingsPath, queuePath, broadcastsPath];
    const coordinator = createResetCoordinator({
        lifecycle, journal, preflight: async () => true,
        purge: async resetId => {
            purges++;
            assert.deepEqual(JSON.parse(fs.readFileSync(contactsPath, 'utf8')), agenda);
            assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).currentProfile, 'admitted');
            assert.equal(fs.readFileSync(queuePath, 'utf8').trim().split('\n').length, 1);
            assert.equal(JSON.parse(fs.readFileSync(broadcastsPath, 'utf8')).broadcasts[0].sent, 1);
            return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 },
                providers: { policy: 'preserve', reset: false }, checkpoint: { busy: false } };
        },
        closeResources: async () => {},
        wipe: async () => {
            wipes++;
            for (const file of paths) fs.unlinkSync(file);
            return { errors: [], missing: [], deleted: paths };
        }
    });
    const result = coordinator.run('local-writers');
    await nextTurn();
    assert.equal(journal.read().phase, 'quiescing');
    assert.equal(purges, 0);
    assert.equal(syncCalls, 0);
    assert.equal(contacts.pendingCount() + history.pendingCount(), 0);

    contactsFinish.release();
    settingsFinish.release();
    replayFinish.release();
    await nextTurn();
    assert.equal(purges, 0, 'an admitted broadcast is still running');
    assert.equal(wipes, 0);
    campaignFinish.release();
    await campaign;
    assert.equal((await result).code, 'RESET_RESTART_PENDING');
    assert.equal(purges, 1);
    assert.equal(wipes, 1);

    t.mock.timers.enable({ apis: ['setTimeout'] });
    assert.equal(db.saveContactsDB(agenda), false);
    assert.equal(db.saveSettingsDB({ currentProfile: 'late' }), false);
    db.flushToDisk();
    db.loadDataOnStartup();
    assert.equal(replay.enqueue(item), false);
    replay.scheduleFlush();
    replay.removeHead();
    replay.saveHead();
    assert.equal(replay.invalidateLegacyReplay().invalidated, 0);
    assert.equal(campaigns.enqueueBroadcast('late'), null);
    campaigns.setEnabled(false);
    assert.equal(campaigns.cancelPending(), 0);
    await campaigns.tick();
    contacts.push([2]);
    history.push([2]);
    t.mock.timers.tick(3100);
    await nextTurn();
    assert.equal(syncCalls, 0);
    assert.equal(sends, 1);
    for (const file of [...paths, contactsPath + '.tmp']) assert.equal(fs.existsSync(file), false, file);
});
