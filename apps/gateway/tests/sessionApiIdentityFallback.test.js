const { test } = require('node:test');
const assert = require('node:assert/strict');
const originalSecret = process.env.SDK_PANEL_GATEWAY_SECRET;
process.env.SDK_PANEL_GATEWAY_SECRET = 'session-api-identity-fallback-test-secret-32-bytes';
const { contactProjection, projectConversation } = require('../services/sessionApi');
test.after(() => {
    if (originalSecret === undefined) delete process.env.SDK_PANEL_GATEWAY_SECRET;
    else process.env.SDK_PANEL_GATEWAY_SECRET = originalSecret;
});

const policy = { globalMode: 'ignored_all', globalPaused: false };

function row(identityKeys, options = {}) {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        account_id: '22222222-2222-4222-8222-222222222222',
        contact_id: '33333333-3333-4333-8333-333333333333',
        canonical_id: '44444444-4444-4444-8444-444444444444',
        channel: options.channel || 'whatsapp',
        identity_keys: identityKeys,
        requires_review: options.requiresReview ? 1 : 0,
        capturing_since: null,
        history_observed: 0,
        first_ingested_at: null,
        unread_count: 0,
        aggregate_version: '1',
        last_activity_at: null
    };
}

function project(conversationRow, contacts = {}) {
    return projectConversation(conversationRow, contactProjection(contacts), policy, Date.now());
}

test('conversation fallback prefers names and shows only an exact phone or LID for unnamed WhatsApp', () => {
    const phoneIdentity = { kind: 'whatsapp_jid', exactValue: '56912345678@s.whatsapp.net' };
    const lidIdentity = { kind: 'whatsapp_lid', exactValue: '272048244940855@lid' };
    const named = project(row([phoneIdentity, lidIdentity]), {
        oldPhoneKey: { phone: '56912345678', lid: '272048244940855', savedName: 'Ana Pérez', estado: 'neutro' }
    });
    assert.equal(named.displayName, 'Ana Pérez');
    assert.equal(named.identityFallback, null);
    assert.equal(named.contactPhone, '56912345678');

    const unnamedPhone = project(row([phoneIdentity]));
    assert.equal(unnamedPhone.displayName, null);
    assert.deepEqual(unnamedPhone.identityFallback, { kind: 'phone', value: '56912345678' });
    assert.equal(unnamedPhone.contactPhone, '56912345678');

    const typedPhone = project(row([{ kind: 'phone', exactValue: '+56912345678' }]));
    assert.deepEqual(typedPhone.identityFallback, { kind: 'phone', value: '56912345678' });
    assert.equal(typedPhone.contactPhone, '56912345678');

    const linked = project(row([phoneIdentity, lidIdentity]));
    assert.deepEqual(linked.identityFallback, { kind: 'phone', value: '56912345678' });
    assert.equal(linked.contactPhone, '56912345678');

    const lidWithoutAgenda = project(row([lidIdentity]));
    assert.deepEqual(lidWithoutAgenda.identityFallback, { kind: 'lid', value: '272048244940855' });
    assert.equal(lidWithoutAgenda.contactPhone, null);

    const namedLid = project(row([lidIdentity]), {
        oldLidKey: { phone: null, lid: '272048244940855', savedName: 'Bea Soto', estado: 'neutro' }
    });
    assert.equal(namedLid.displayName, 'Bea Soto');
    assert.equal(namedLid.identityFallback, null);
    assert.equal(namedLid.contactPhone, null);

    // The legacy phone is not an archived alias (the fallback label stays LID),
    // but it can be shown when the same unique record supplies the contact data.
    const legacyPhone = project(row([lidIdentity]), {
        oldLidKey: { phone: '56912345678', lid: '272048244940855', estado: 'neutro' }
    });
    assert.deepEqual(legacyPhone.identityFallback, { kind: 'lid', value: '272048244940855' });
    assert.equal(legacyPhone.contactPhone, '56912345678');

    const namedLegacyPhone = project(row([lidIdentity]), {
        oldLidKey: { phone: '56572545539', lid: '272048244940855', savedName: 'Reloj Control Espacio OX', estado: 'neutro' }
    });
    assert.equal(namedLegacyPhone.displayName, 'Reloj Control Espacio OX');
    assert.equal(namedLegacyPhone.identityFallback, null);
    assert.equal(namedLegacyPhone.contactPhone, '56572545539');

    const archivedPhoneWins = project(row([phoneIdentity, lidIdentity]), {
        oldLidKey: { phone: '56999999999', lid: '272048244940855', savedName: 'Ana Pérez', estado: 'neutro' }
    });
    assert.equal(archivedPhoneWins.contactPhone, '56912345678');

    const mismatchedLegacyPhone = project(row([lidIdentity]), {
        oldLidKey: { phone: '56912345678', lid: '999999999999999', savedName: 'Otro', estado: 'neutro' }
    });
    assert.equal(mismatchedLegacyPhone.displayName, null);
    assert.equal(mismatchedLegacyPhone.contactPhone, null);
});

test('conversation fallback hides ambiguous, invalid, unreviewed, Telegram and internal IDs', () => {
    const phone = { kind: 'whatsapp_jid', exactValue: '56912345678@s.whatsapp.net' };
    const ambiguousContact = project(row([phone]), {
        first: { phone: '56912345678', savedName: 'Ana', estado: 'neutro' },
        second: { phone: '56912345678', savedName: 'Bea', estado: 'neutro' }
    });
    assert.equal(ambiguousContact.displayName, null);
    assert.equal(ambiguousContact.identityFallback, null);
    assert.equal(ambiguousContact.contactPhone, null);
    assert.equal(ambiguousContact.requiresReview, true);

    assert.equal(project(row([phone], { requiresReview: true })).identityFallback, null);
    assert.equal(project(row([phone], { requiresReview: true })).contactPhone, null);
    assert.equal(project(row([{ kind: 'whatsapp_jid', exactValue: '56912345678@c.us' }])).identityFallback, null);
    assert.equal(project(row([{ kind: 'whatsapp_jid', exactValue: '56912345678@c.us' }])).contactPhone, null);
    assert.equal(project(row([{ kind: 'whatsapp_jid', exactValue: '1234567890123456@s.whatsapp.net' }])).identityFallback, null);
    assert.equal(project(row([{ kind: 'whatsapp_jid', exactValue: '1234567890123456@s.whatsapp.net' }])).contactPhone, null);
    const multiplePhones = project(row([
        phone,
        { kind: 'whatsapp_jid', exactValue: '56812345678@s.whatsapp.net' },
        { kind: 'whatsapp_lid', exactValue: '272048244940855@lid' }
    ]));
    assert.equal(multiplePhones.identityFallback, null);
    assert.equal(multiplePhones.contactPhone, null);
    assert.equal(project(row([{ kind: 'telegram_chat_id', exactValue: '-9007199254740993' }], { channel: 'telegram' })).identityFallback, null);
    assert.equal(project(row([{ kind: 'telegram_chat_id', exactValue: '-9007199254740993' }], { channel: 'telegram' })).contactPhone, null);
    assert.equal(project(row([])).identityFallback, null); // canonical_id is an internal UUID, never a label
    assert.equal(project(row([])).contactPhone, null);

    const legacyLid = { kind: 'whatsapp_lid', exactValue: '272048244940855@lid' };
    const sharedLegacyPhone = project(row([legacyLid]), {
        first: { phone: '56912345678', lid: '272048244940855', savedName: 'Uno', estado: 'neutro' },
        second: { phone: '56912345678', savedName: 'Dos', estado: 'neutro' }
    });
    assert.equal(sharedLegacyPhone.displayName, 'Uno');
    assert.equal(sharedLegacyPhone.contactPhone, null);

    const reviewedLegacyPhone = project(row([legacyLid], { requiresReview: true }), {
        oldLidKey: { phone: '56912345678', lid: '272048244940855', savedName: 'Revisión', estado: 'neutro' }
    });
    assert.equal(reviewedLegacyPhone.contactPhone, null);

    const invalidLegacyPhone = project(row([legacyLid]), {
        oldLidKey: { phone: '0', lid: '272048244940855', savedName: 'Inválido', estado: 'neutro' }
    });
    assert.equal(invalidLegacyPhone.contactPhone, null);
});
