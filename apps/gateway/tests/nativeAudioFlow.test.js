process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Response } = globalThis;
const StandardMessage = require('../core/StandardMessage');
const { processAIChat } = require('../services/brainService');

function fakeAdapter() {
    const sent = [];
    return {
        sent,
        sendPresenceUpdate: async () => {},
        sendMessage: async (_jid, text) => { sent.push(text); return { key: { id: 'm' } }; },
        archive: null,
    };
}

test('StandardMessage carries native audio payload', () => {
    const msg = new StandardMessage({ channel: 'whatsapp', remoteId: 'whatsapp:1', rawId: '1',
        text: '', isAudio: true, audio: { data: 'AAAA', mime: 'audio/ogg' } });
    assert.deepEqual(msg.audio, { data: 'AAAA', mime: 'audio/ogg' });
    assert.equal(msg.isAudio, true);
});

test('processAIChat forwards native audio to the Brain payload', async () => {
    const original = global.fetch;
    const bodies = [];
    global.fetch = async (url, init) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ response: 'ok' }),
            { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        const adapter = fakeAdapter();
        await processAIChat('', 'whatsapp:1',
            { pushName: 'X', savedName: null, phoneNumber: null, lid: null, country: null, language: null, bio: null, isBusiness: false },
            adapter, { audio: { data: 'BBBB', mime: 'audio/ogg' } });
        const chat = bodies.find(body => body.message !== undefined);
        assert.ok(chat, 'a chat payload was sent');
        assert.deepEqual(chat.audio, { data: 'BBBB', mime: 'audio/ogg' });
    } finally {
        global.fetch = original;
    }
});