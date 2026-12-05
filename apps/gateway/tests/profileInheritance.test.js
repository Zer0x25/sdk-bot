// Tests del resumen de herencia (SPEC-ASISTENTE-PROVEEDORES-V1 §8.1):
// solo conversaciones abiertas y filtros de conversationRows por ciclo/perfil.
process.env.SDK_BOT_TEST = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createArchive } = require('../services/conversations');
const { createSessionApi } = require('../services/sessionApi');

const actor = { id: randomUUID(), capabilities: ['conversations:read', 'admin:write'] };

async function fixture(t) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sdkbot-inherit-'));
    const archive = createArchive({ path: path.join(directory, 'conversations.db') });
    t.after(async () => {
        await archive.close().catch(() => {});
        await fs.rm(directory, { recursive: true, force: true });
    });
    await archive.ready;
    const account = await archive.registerAccount({ channel: 'whatsapp', providerKey: `inherit-${randomUUID()}` });
    const ingest = async suffix => {
        const [stored] = await archive.ingestBatch([{
            identity: {
                accountId: account.id, channel: 'whatsapp', kind: 'whatsapp_jid',
                exactValue: `${suffix}@s.whatsapp.net`
            },
            providerMessageId: `inherit-${suffix}-${randomUUID()}`, source: 'live', direction: 'inbound',
            authorKind: 'customer', occurredAt: '2026-10-22T10:00:00.000Z',
            content: { type: 'text', text: 'hola' }
        }]);
        return stored.message.conversationId;
    };
    const open = await ingest('15550001');
    const resolved = await ingest('15550002');

    const openState = await archive.controlState(open);
    await archive.writeControlState({
        conversationId: open, actorId: actor.id, expectedVersion: openState.controlVersion,
        state: { ...openState, profileKey: 'ventas' }
    });
    const resolvedState = await archive.controlState(resolved);
    await archive.writeControlState({
        conversationId: resolved, actorId: actor.id, expectedVersion: resolvedState.controlVersion,
        state: { ...resolvedState, lifecycle: 'resolved' }
    });
    return { archive, open, resolved };
}

async function getInheritance(archive) {
    const route = createSessionApi(
        () => ({ globalMode: 'allowed_all', globalPaused: false, policyVersion: '1', globalProfileKey: 'default' }),
        archive);
    const pathname = '/v1/profiles/inheritance';
    const req = { method: 'GET', url: pathname, headers: {} };
    let status = 0;
    let body;
    const res = { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } };
    await route(req, res, { actor, requestId: randomUUID() }, pathname, Buffer.alloc(0));
    return { status, body };
}

test('el resumen de herencia lista solo conversaciones abiertas', async t => {
    const { archive, open, resolved } = await fixture(t);
    const { status, body } = await getInheritance(archive);
    assert.equal(status, 200);
    const ids = body.items.map(item => item.conversationId);
    assert.ok(ids.includes(open), 'la conversación abierta aparece');
    assert.ok(!ids.includes(resolved), 'la conversación resuelta no aparece');
    const openItem = body.items.find(item => item.conversationId === open);
    assert.equal(openItem.source, 'override');
    assert.equal(openItem.profileKey, 'ventas');
});

test('conversationRows filtra por lifecycle y profileKey; el contador es coherente', async t => {
    const { archive, open, resolved } = await fixture(t);
    const openRows = await archive.conversationRows({ lifecycle: 'open' });
    assert.ok(openRows.some(row => row.id === open));
    assert.ok(!openRows.some(row => row.id === resolved));

    const resolvedRows = await archive.conversationRows({ lifecycle: 'resolved' });
    assert.ok(resolvedRows.some(row => row.id === resolved));
    assert.ok(!resolvedRows.some(row => row.id === open));

    const byProfile = await archive.conversationRows({ profileKey: 'ventas' });
    assert.deepEqual(byProfile.map(row => row.id), [open]);
    assert.equal(await archive.countConversationsByProfile({ profileKey: 'ventas' }), 1);
    assert.equal(await archive.countConversationsByProfile({ profileKey: 'nadie' }), 0);

    await assert.rejects(() => archive.conversationRows({ lifecycle: 'bogus' }), error => error.code === 'INVALID_LIFECYCLE');
    await assert.rejects(() => archive.conversationRows({ profileKey: 'clave inválida' }), error => error.code === 'INVALID_PROFILE_KEY');
});