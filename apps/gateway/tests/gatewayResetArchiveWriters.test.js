process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsNative = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { createArchive } = require('../services/conversations');
const { createAttachmentStore } = require('../services/conversations/attachments');
const { createResetLifecycle } = require('../services/resetLifecycle');
const { createResetJournal } = require('../services/resetJournal');
const { createResetCoordinator } = require('../services/resetCoordinator');
const { closeGatewayResetResources } = require('../services/gatewayResetCloser');

function mediaMessage(accountId) {
    return { identity: { accountId, channel: 'whatsapp', kind: 'whatsapp_jid', exactValue: '12345@s.whatsapp.net' },
        providerMessageId: randomUUID(), source: 'live', direction: 'inbound', authorKind: 'customer',
        occurredAt: '2026-10-22T00:00:00.000Z',
        content: { type: 'audio', availability: 'not_stored', transcript: null, transcriptionStatus: 'failed' } };
}

function memoryReceipt(resetId) {
    return { resetId, epoch: 1, cleared: { messages: 0, generations: 0 }, checkpoint: { busy: false },
        providers: { policy: 'preserve', reset: false } };
}

test('archive maintenance and attachment error cleanup drain before the Brain purge', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-reset-archive-writers-'));
    const archive = createArchive({ path: path.join(dir, 'archive.db') });
    await archive.ready;
    const accountId = randomUUID();
    await archive.registerAccount({ id: accountId, channel: 'whatsapp', providerKey: `reset-writers-${accountId}` });
    const attachmentStore = createAttachmentStore({ archive, directory: path.join(dir, 'attachments') });
    await attachmentStore.init();
    const [captured] = await archive.ingestBatch([mediaMessage(accountId)]);
    const saved = await attachmentStore.store({ messageId: captured.message.id, source: Buffer.from('temporary media'),
        fileName: 'fixture.ogg', contentType: 'audio/ogg' });

    let cleanupStarted = false;
    let startCleanup;
    let releaseCleanup;
    let finishCleanup;
    const cleanupStart = new Promise(resolve => { startCleanup = resolve; });
    const cleanupGate = new Promise(resolve => { releaseCleanup = resolve; });
    const cleanupFinished = new Promise(resolve => { finishCleanup = resolve; });
    const markAttachmentUnavailable = archive.markAttachmentUnavailable.bind(archive);
    archive.markAttachmentUnavailable = async input => {
        cleanupStarted = true;
        startCleanup();
        try {
            await cleanupGate;
            return await markAttachmentUnavailable(input);
        } finally {
            finishCleanup();
        }
    };

    let coordinatorRun;
    t.after(async () => {
        releaseCleanup();
        if (cleanupStarted) await cleanupFinished;
        if (coordinatorRun) await coordinatorRun;
        await attachmentStore.close().catch(() => {});
        await archive.close().catch(() => {});
        await fs.rm(dir, { recursive: true, force: true });
    });

    const createReadStream = fsNative.createReadStream;
    let stream;
    fsNative.createReadStream = () => {
        stream = new PassThrough();
        return stream;
    };
    try { await attachmentStore.open(saved.attachment.id); }
    finally { fsNative.createReadStream = createReadStream; }
    await fs.unlink(path.join(dir, 'attachments', `${saved.attachment.id}.blob`));
    const streamError = new Promise(resolve => stream.once('error', resolve));
    const missingBlobError = Object.assign(new Error('missing attachment fixture'), { code: 'ENOENT' });
    stream.emit('error', missingBlobError);
    const error = await streamError;
    assert.equal(error.code, 'ENOENT');
    await cleanupStart;
    assert.equal(cleanupStarted, true);

    const stateDir = path.join(dir, 'journal');
    await fs.mkdir(stateDir, { mode: 0o700 });
    const journal = createResetJournal(stateDir);
    const lifecycle = createResetLifecycle();
    let maintenancePaused;
    let resolveMaintenancePause;
    const maintenancePause = new Promise(resolve => { resolveMaintenancePause = resolve; });
    lifecycle.registerQuiescer(async () => {
        maintenancePaused = await archive.pauseMaintenance();
        resolveMaintenancePause();
    });
    lifecycle.registerQuiescer(() => attachmentStore.close());
    let purges = 0;
    let attachmentRemovedBeforePurge = false;
    const coordinator = createResetCoordinator({ lifecycle, journal, preflight: async () => true, timeoutMs: 2000,
        purge: async resetId => {
            purges += 1;
            attachmentRemovedBeforePurge = (await archive.attachment({ id: saved.attachment.id })) === null;
            return memoryReceipt(resetId);
        },
        closeResources: () => closeGatewayResetResources({ adapters: [], pumps: [],
            retention: { async close() {} }, attachments: attachmentStore, archive }),
        wipe: async () => ({ errors: [], deleted: [], missing: [] }) });
    coordinatorRun = coordinator.run('archive-writers');

    await maintenancePause;
    assert.equal(lifecycle.phase, 'quiescing');
    assert.equal(purges, 0);
    assert.equal(maintenancePaused, true);

    releaseCleanup();
    const result = await coordinatorRun;
    assert.equal(result.code, 'RESET_RESTART_PENDING');
    assert.equal(purges, 1);
    assert.equal(attachmentRemovedBeforePurge, true);
    assert.equal(journal.read().phase, 'restart_pending');
});
