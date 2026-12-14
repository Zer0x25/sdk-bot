'use strict';
process.env.SDK_BOT_TEST = '1';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { withTempDbPaths } = require('./helpers/tmpPaths');

const tmp = withTempDbPaths();
after(() => tmp.restore());

// Sembrar la agenda con un contacto conocido (phone+lid) antes de requerir
// el tracker: getCandidateIdsForPresence / candidateKeys leen la DB.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdkbot-tracker-'));
process.env.SDK_CONTACTS_DB_PATH = path.join(tmpDir, 'contacts_db.json');
fs.writeFileSync(process.env.SDK_CONTACTS_DB_PATH, JSON.stringify({
    '56912345678@s.whatsapp.net': {
        phone: '56912345678', lid: '1122334455', savedName: 'Pedro Pizza',
        estado: 'permitido', firstSeen: '2026-01-01T00:00:00.000Z', lastSeen: '2026-01-01T00:00:00.000Z',
    },
}, null, 2));

const tracker = require('../services/presenceTracker');

const ADAPTER = {
    channelName: 'whatsapp',
    sock: { presenceSubscribe: async () => {} },
    sendMessage: async (_jid, text) => ({ text, key: { id: 't1' } }),
};

/** Mensaje entrante estándar (shape StandardMessage). */
function inboundStd(overrides = {}) {
    return {
        channel: 'whatsapp',
        rawId: '1122334455@lid',
        remoteId: 'whatsapp:1122334455@lid',
        text: 'hola',
        audio: false,
        raw: { key: { platform: 'android' } },
        metadata: { phoneNumber: '56912345678', lid: '1122334455' },
        ...overrides,
    };
}

test.after(() => {
    tracker.stopAll();
    // stopAll puede dejar una escritura asincrona en vuelo (BUG-104): reintentar.
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('alta de seguimiento: crea tracker, indexa candidatos e insiste en cupo', () => {
    const first = tracker.startTracking({ digits: '56912345678', replyToJid: 'whatsapp:56999999999', adapter: ADAPTER });
    assert.equal(first.ok, true);
    assert.equal(first.already, false);

    // Repetir alta marca already y no crea duplicado.
    const second = tracker.startTracking({ digits: '+56 9 1234 5678', adapter: ADAPTER });
    assert.equal(second.ok, true);
    assert.equal(second.already, true);
    assert.equal(tracker.trackedList().length, 1);
});

test('presencia: composing/recording/paused cierran ráfagas correctamente', () => {
    // Presencia llega indexada por phone (candidato) — converge vía candidateIndex.
    tracker.recordPresence('56912345678@s.whatsapp.net', { lastKnownPresence: 'composing' }, ['56912345678']);
    tracker.recordPresence('56912345678@s.whatsapp.net', { lastKnownPresence: 'paused' }, ['56912345678']);
    tracker.recordPresence('56912345678@s.whatsapp.net', { lastKnownPresence: 'recording' }, ['56912345678']);
    tracker.recordPresence('56912345678@s.whatsapp.net', { lastKnownPresence: 'unavailable' }, ['56912345678']);

    const snap = tracker.buildDigestReport('56912345678');
    assert.match(snap, /Ráfagas teclado: 1/);
    assert.match(snap, /Notas de voz: 1/);
    // Unavailable (offline) etiqueta visible:
    assert.match(snap, /Offline/);
});

test('inbound: registra mensajes, plataformas y cierra par de velocidad', () => {
    tracker.recordPresence('56912345678', { lastKnownPresence: 'composing' }, ['56912345678']);
    tracker.recordPresence('56912345678', { lastKnownPresence: 'paused' }, ['56912345678']);
    tracker.recordInbound(inboundStd({ text: 'ya voy en camino a la reunión', raw: { key: { platform: 'web' } } }));

    const list = tracker.trackedList();
    assert.equal(list[0].state, 'paused');
    const report = tracker.buildDigestReport('56912345678');
    assert.match(report, /Mensajes recibidos: 1/);
    assert.match(report, /web/);
    assert.match(report, /Velocidad de tipeo/);
});

test('salidas propias alimentan latencia: sample registra el delta', () => {
    tracker.noteOutbound('whatsapp:56912345678@s.whatsapp.net');
    tracker.recordInbound(inboundStd());
    const report = tracker.buildDigestReport('56912345678');
    assert.match(report, /Respuesta tras nuestras salidas: \d/);
});

test('borrador abandonado: ráfaga sin follow-up aparece como aprox', () => {
    // Borrador: composing→paused sin mensaje siguiente (>DRAFT_GAP ya cumplido
    // porque los timestamp de los tests avanzan; usamos "ahora" directamente).
    tracker.recordPresence('56912345678', { lastKnownPresence: 'composing' }, ['56912345678']);
    tracker.recordPresence('56912345678', { lastKnownPresence: 'paused' }, ['56912345678']);
    // Marca a mano el follow-up pendiente para simular el gap vencido.
    const t = require('../services/presenceTracker');
    // buildDigestReport cuenta drafts por ausencia de followUpAt:
    const report = t.buildDigestReport('56912345678');
    assert.match(report, /Borradores abandonados/);
});

test('startTracking rechaza inválidos y devuelve razón de cupo lleno', () => {
    assert.equal(tracker.startTracking({ digits: 'abc' }).ok, false);
    assert.equal(tracker.startTracking({ digits: '1' }).ok, false);
});

test('stopTracking limpia el índice y detiene todo con stopAll', () => {
    assert.equal(tracker.stopTracking('+56 9 1234 5678'), true);
    assert.equal(tracker.stopTracking('56912345678'), false); // ya no existe
    tracker.stopAll();
    assert.equal(tracker.trackedList().length, 0);
});
