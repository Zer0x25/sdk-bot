process.env.SDK_BOT_TEST = '1';
const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { withTempDbPaths } = require('./helpers/tmpPaths');

const temp = withTempDbPaths();
after(() => { setControlService(null); temp.restore(); });

const { createArchive } = require('../services/conversations');
const { buildControlImportReport } = require('../services/conversations/controlImport');
const { createControlService } = require('../services/conversations/controlService');
const { getContactsDB, saveContactsDB } = require('../services/db');
const { setControlService, ignoreAllAgendaContacts, updateAllAgendaContacts } = require('../services/stateService');

async function fixture(t) {
    const databasePath = path.join(temp.tmpDir, `archive-${randomUUID()}.db`);
    const archive = createArchive({ path: databasePath });
    t.after(async () => { await archive.close().catch(() => {}); await fs.rm(databasePath, { force: true }); });
    const ready = await archive.ready;
    const accountId = randomUUID();
    await archive.registerAccount({ id: accountId, channel: 'whatsapp', providerKey: 'ignore-agenda-fixture' });
    const identities = ['56911111','56922222','56933333'].map(phone => ({ accountId, channel: 'whatsapp',
        kind: 'whatsapp_jid', exactValue: `${phone}@s.whatsapp.net` }));
    await archive.ingestBatch(identities.map((identity, index) => ({ identity,
        providerMessageId: `ignore-agenda-${index}`, source: 'history', direction: 'inbound', authorKind: 'customer',
        occurredAt: '2026-10-20T12:00:00.000Z', content: { type: 'text', text: 'ignore agenda fixture' } })));
    await archive.bindAlias({ canonical: identities[0], alias: { accountId, channel: 'whatsapp',
        kind: 'whatsapp_lid', exactValue: '987654321012345@lid' },
    evidence: { kind: 'admin', reference: 'ignore-agenda-alias-fixture' } });

    const contacts = {}, settings = { globalMode: 'allowed_all', currentProfile: 'default' };
    const manifest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const snapshot = await archive.snapshot();
    const report = buildControlImportReport({ contacts, settings, profileKeys: ['default'],
        conversations: await archive.conversationRows(), sourceManifest: {
            contacts: { present: true, sha256: manifest(contacts) },
            settings: { present: true, sha256: manifest(settings) }
        }, archive: { ...snapshot, schemaVersion: ready.schemaVersion }, generatedAt: '2026-10-20T12:00:00.000Z' });
    const migrationId = 'ignore-agenda-fixture';
    const started = await archive.beginControlImport({ migrationId, report });
    for (let offset = 0; offset < started.report.entryCount; offset += 100) {
        await archive.stageControlImportBatch({ runId: started.runId, offset, limit: 100 });
    }
    assert.equal((await archive.verifyControlImport({ runId: started.runId })).status, 'verified');
    await archive.setControlServiceReady({ ready: true });
    await archive.startControlCutover({ migrationId });
    for (;;) {
        const batch = await archive.applyControlCutoverBatch({ migrationId, limit: 100 });
        if (batch.remaining === 0) break;
    }
    await archive.finishControlCutover({ migrationId });
    return { archive, accountId, service: createControlService(archive) };
}

test('BUG-071: agenda summary counts unique SQLite conversations and effective transitions', async t => {
    const { accountId, service } = await fixture(t);
    setControlService(service);
    await service.setAccessForLegacyTarget({ targetId: '56922222', channel: 'whatsapp', accountId, policy: 'ignored' });
    await service.setAccessForLegacyTarget({ targetId: '56933333', channel: 'whatsapp', accountId, policy: 'allowed' });

    const contacts = getContactsDB();
    for (const key of Object.keys(contacts)) delete contacts[key];
    Object.assign(contacts, {
        primary: { phone: '56911111', lid: null, isContact: true, estado: 'neutro' },
        alias: { phone: null, lid: '987654321012345', isContact: true, estado: 'neutro' },
        alreadyIgnored: { phone: '56922222', lid: null, isContact: true, estado: 'ignorado' },
        allowed: { phone: '56933333', lid: null, isContact: true, estado: 'permitido' }
    });
    saveContactsDB(contacts);

    const first = await ignoreAllAgendaContacts({ channel: 'whatsapp', accountId });
    assert.deepEqual(first, { addedCount: 2, totalIgnored: 3, ambiguous: 0, processedCount: 3 });
    const second = await ignoreAllAgendaContacts({ channel: 'whatsapp', accountId });
    assert.deepEqual(second, { addedCount: 0, totalIgnored: 3, ambiguous: 0, processedCount: 3 });

    const [primary, ignored, allowed] = await Promise.all([
        service.resolveLegacyTarget({ targetId: '56911111', channel: 'whatsapp', accountId }),
        service.resolveLegacyTarget({ targetId: '56922222', channel: 'whatsapp', accountId }),
        service.resolveLegacyTarget({ targetId: '56933333', channel: 'whatsapp', accountId })
    ]);
    assert.equal(primary.control.accessPolicy, 'ignored');
    assert.equal(ignored.control.accessPolicy, 'ignored');
    assert.equal(allowed.control.accessPolicy, 'ignored');
});

test('BUG-092: agenda contacts without a SQLite conversation are provisioned as ignored', async t => {
    const { accountId, service } = await fixture(t);
    setControlService(service);

    const contacts = getContactsDB();
    for (const key of Object.keys(contacts)) delete contacts[key];
    Object.assign(contacts, {
        withConversation: { phone: '56911111', lid: null, isContact: true, estado: 'neutro' },
        agendaOnly: { phone: '56944444', lid: '555444333222111', isContact: true, estado: 'neutro' }
    });
    saveContactsDB(contacts);

    const first = await ignoreAllAgendaContacts({ channel: 'whatsapp', accountId });
    assert.deepEqual(first, { addedCount: 2, totalIgnored: 2, ambiguous: 0, processedCount: 2 });
    const second = await ignoreAllAgendaContacts({ channel: 'whatsapp', accountId });
    assert.deepEqual(second, { addedCount: 0, totalIgnored: 2, ambiguous: 0, processedCount: 2 });

    const provisioned = await service.resolveLegacyTarget({ targetId: '56944444', channel: 'whatsapp', accountId });
    assert.equal(provisioned.control.accessPolicy, 'ignored');
    assert.equal(provisioned.control.automationMode, 'off');
    const byLid = await service.resolveLegacyTarget({ targetId: '555444333222111@lid', channel: 'whatsapp', accountId });
    assert.equal(byLid.conversationId, provisioned.conversationId);
});

test('agenda mass update can allow and neutralize every agenda contact without changing global mode', async t => {
    const { accountId, service } = await fixture(t);
    setControlService(service);
    await service.setAccessForLegacyTarget({ targetId: '56911111', channel: 'whatsapp', accountId, policy: 'ignored' });

    const contacts = getContactsDB();
    for (const key of Object.keys(contacts)) delete contacts[key];
    Object.assign(contacts, {
        withConversation: { phone: '56911111', lid: null, isContact: true, estado: 'neutro' },
        agendaOnly: { phone: '56944444', lid: null, isContact: true, estado: 'ignorado' }
    });
    saveContactsDB(contacts);

    const allowed = await updateAllAgendaContacts('allowed', { channel: 'whatsapp', accountId });
    assert.equal(allowed.success, true);
    assert.equal(allowed.accessPolicy, 'allowed');
    assert.equal(allowed.addedCount, 2);
    assert.equal(allowed.targetCount, 2);
    assert.equal((await service.getPolicy()).globalMode, 'allowed_all');

    const neutral = await updateAllAgendaContacts('neutral', { channel: 'whatsapp', accountId });
    assert.equal(neutral.success, true);
    assert.equal(neutral.accessPolicy, 'neutral');
    assert.equal(neutral.addedCount, 2);
    assert.equal(neutral.targetCount, 2);
    assert.equal((await service.resolveLegacyTarget({ targetId: '56911111', channel: 'whatsapp', accountId })).control.accessPolicy, 'neutral');
    assert.equal((await service.resolveLegacyTarget({ targetId: '56944444', channel: 'whatsapp', accountId })).control.accessPolicy, 'neutral');
    assert.equal((await service.getPolicy()).globalMode, 'allowed_all');
});
