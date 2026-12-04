process.env.SDK_BOT_TEST = '1';
process.env.AUDIO_STT_ENABLED = '0';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { withTempDbPaths } = require('./helpers/tmpPaths');
const temporary = withTempDbPaths();
after(() => temporary.restore());
const WhatsappAdapter = require('../adapters/whatsappAdapter');
const { createArchive } = require('../services/conversations');

// buildLegacyDispatch es un método de prototipo puro (no usa `this`): decide si
// un mensaje capturado entra al outbox durable `legacy_dispatch`.
const buildLegacyDispatch = WhatsappAdapter.prototype.buildLegacyDispatch;

const audioObservation = {
    source: 'live', direction: 'inbound', authorKind: 'customer',
    remote: '200@s.whatsapp.net', content: { type: 'audio', seconds: 5 }
};
const audioMsg = {
    key: { id: 'AUDIO-1', remoteJid: '200@s.whatsapp.net', fromMe: false },
    pushName: 'Ana', message: { audioMessage: { seconds: 5, mimetype: 'audio/ogg' } }
};

test('audio nativo (STT off) NO crea fila durable: el pump no lo reenvía', () => {
    process.env.AUDIO_STT_ENABLED = '0';
    const envelope = buildLegacyDispatch(audioMsg, audioObservation);
    assert.equal(envelope, null, 'sin STT el audio nativo no entra al outbox durable');
});

test('audio con STT queda waiting y solo un completed lo promueve a pending', () => {
    process.env.AUDIO_STT_ENABLED = '1';
    try {
        const envelope = buildLegacyDispatch(audioMsg, audioObservation);
        assert.ok(envelope, 'con STT el audio sí entra al outbox');
        assert.equal(envelope.waitForTranscription, true);
        assert.equal(envelope.message.isAudio, true);
        assert.equal(envelope.message.text, '');
    } finally {
        process.env.AUDIO_STT_ENABLED = '0';
    }
});

test('archive: el audio nativo se archiva pero nunca se encola para replay', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-native-dur-'));
    const dbPath = path.join(dir, 'archive.db');
    const archive = createArchive({ path: dbPath });
    await archive.ready;
    t.after(async () => {
        await archive.close().catch(() => {});
        await fs.rm(dir, { recursive: true, force: true });
    });

    const account = await archive.registerAccount({ channel: 'whatsapp', providerKey: 'whatsapp:1' });
    const [stored] = await archive.ingestBatch([{
        identity: { accountId: account.id, channel: 'whatsapp', kind: 'whatsapp_jid', exactValue: '200@s.whatsapp.net' },
        providerMessageId: 'AUDIO-1', source: 'live', direction: 'inbound', authorKind: 'customer',
        occurredAt: '2026-12-04T10:00:00.000Z',
        content: { type: 'audio', availability: 'not_stored', transcript: null, transcriptionStatus: 'not_requested' }
    }]);
    assert.equal(stored.status, 'created');
    const diagnostics = await archive.diagnostics();
    assert.equal(diagnostics.legacyDispatchPending, 0, 'el nativo no queda pendiente de replay');
    assert.equal(diagnostics.legacyDispatchWaiting, 0, 'el nativo no queda waiting');
    assert.equal((await archive.pendingLegacyDispatches()).length, 0, 'el pump nunca lo reenviará');
});