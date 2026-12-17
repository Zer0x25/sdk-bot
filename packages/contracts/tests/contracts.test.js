'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const SwaggerParser = require('@apidevtools/swagger-parser');
const { validate, assertValid } = require('..');
const schema = require('../schema.json');
const api = require('../openapi.json');
const legacyExpectations = require('../../../docs/fixtures/v1-acceptance.json');
const id = (last) => `00000000-0000-4000-8000-${String(last).padStart(12, '0')}`;
const now = '2026-10-19T12:00:00Z';
const cursor = { dataEpoch: id(1), seq: '9007199254740993' };
const key = { accountId: id(1), channel: 'telegram', kind: 'telegram_chat_id', exactValue: '-9007199254740993' };
const identity = { id: id(2), contactId: id(3), canonicalIdentityId: id(2), key, verification: 'adapter', resolution: 'resolved' };
const actor = { id: id(4), displayName: 'Operador sintético', capabilities: ['conversations:read','control:write'] };
const conversation = {
  id: id(5), accountId: id(1), contactId: id(3), displayName: 'Contacto de prueba', canonicalIdentityId: id(2),
  control: { accessPolicy: 'neutral', automationMode: 'human', lifecycle: 'open',
    ownerId: null, controlVersion: '3', contextVersion: '1', status: 'confirmed', takenAt: null, handoffReason: 'legacy_import',
    profileKey: null, requiresReview: false, reviewReasons: [] },
  aggregateVersion: '9007199254740993', lastActivityAt: now,
  historyCoverage: { kind: 'partial_import', capturingSince: now }, unreadCount: 2, requiresReview: false,
};
const directoryItem = {
  id: id(9), displayName: 'Contacto de agenda', contactPhone: '56912345678',
  identityFallback: null, accessPolicy: 'neutral', profileKey: null,
  conversationId: null, requiresReview: false,
};
const message = {
  id: id(6), conversationId: id(5), providerMessageId: '10', clientMessageId: null,
  inboundSeq: '9007199254740993', direction: 'inbound', authorKind: 'customer', actorId: null,
  content: { type: 'text', text: 'Hola 👋' }, occurredAt: now, ingestedAt: now,
  deliveryStatus: 'received', replyToId: null, source: 'live', deduplicationQuality: 'provider_id',
};
const operation = { id: id(7), conversationId: id(5), actorId: id(4), type: 'takeover', status: 'taking_control', controlVersion: '3', uncertainMessageIds: [id(8)], createdAt: now, completedAt: null };
const policy = { globalMode: 'ignored_all', globalPaused: true, policyVersion: '2' };
function accept(name, value) {
  const result = validate(name, value);
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.value, value);
}
function reject(name, value) {
  const result = validate(name, value);
  assert.equal(result.valid, false, `${name} unexpectedly accepted ${JSON.stringify(value)}`);
  assert.ok(result.errors.length);
}

test('OpenAPI 3.1 references resolve locally and every component uses the canonical schema', async () => {
  const parsed = await SwaggerParser.validate(resolve(__dirname, '../openapi.json'));
  assert.equal(parsed.openapi, '3.1.0');
  assert.deepEqual(Object.keys(api.components.schemas).sort(), Object.keys(schema.$defs).sort());
  for (const name of Object.keys(schema.$defs)) {
    assert.equal(api.components.schemas[name].$ref, `./schema.json#/$defs/${name}`);
  }
  for (const [path, item] of Object.entries(api.paths)) {
    for (const method of ['get', 'post', 'patch']) {
      const op = item[method];
      if (!op) continue;
      for (const param of op.parameters || []) {
        if (param.in !== 'query') continue;
        const query = path === '/conversations' ? 'ConversationsQuery' : path === '/contacts' ? 'ContactDirectoryQuery' : path === '/summary' ? 'SummaryQuery'
          : path === '/conversations/{conversationId}/search' ? 'MessageSearchQuery'
            : path === '/profiles/inheritance' ? 'ProfileInheritanceQuery'
              : path === '/conversations/{conversationId}/outbound-reconciliations' ? 'OutboundReconciliationQuery'
                : path === '/persona/guard/events' ? 'PersonaGuardEventsQuery'
                  : path === '/persona/analytics' ? 'PersonaAnalyticsQuery'
                  : path === '/persona/wiki/general' ? 'PersonaWikiGeneralQuery'
                    : path === '/persona/wiki/general/proposals' ? 'PersonaWikiProposalsQuery'
                      : path === '/persona/curation/runs' ? 'PersonaCurationRunsQuery' : 'MessagesQuery';
        assert.equal(param.schema.$ref, `./schema.json#/$defs/${query}/properties/${param.name}`);
      }
    }
  }
});

test('Telegram exact IDs preserve sign, arbitrary precision and reject coercion', () => {
  for (const value of ['-1001234567890','1001234567890','9007199254740993','-9007199254740993','1']) {
    accept('TelegramChatId', value);
    accept('IdentityKey', { ...key, exactValue: value });
    assert.equal(assertValid('TelegramChatId', value), value);
  }
  for (const value of [0, 1, -123, '0', '-0', '01', '-01', '+1', '1.0', ' 1', '1 ', '1e3', '', null, '١']) reject('TelegramChatId', value);
  reject('IdentityKey', { ...key, channel: 'whatsapp' });
  reject('IdentityKey', { ...key, exactValue: 123 });
});

test('WhatsApp keys keep explicit kinds and normalized exact values', () => {
  for (const [kind, exactValue] of [['whatsapp_jid','56900000001@s.whatsapp.net'], ['whatsapp_lid','123456@lid'], ['phone','+56900000001']]) {
    accept('IdentityKey', { accountId: id(1), channel: 'whatsapp', kind, exactValue });
  }
  for (const exactValue of ['56900000001','123@lid','123:4@s.whatsapp.net','123@g.us','abc@s.whatsapp.net']) reject('IdentityKey', { accountId: id(1), channel: 'whatsapp', kind: 'whatsapp_jid', exactValue });
  reject('IdentityKey', { ...key, kind: 'phone' });
});

test('F0 identity examples fit wire forms without claiming alias resolution', () => {
  for (const scenario of legacyExpectations.identityCases) {
    for (const side of [scenario.left, scenario.right]) {
      const telegram = side.kind === 'telegram_chat';
      accept('IdentityKey', {
        accountId: side.accountId,
        channel: telegram ? 'telegram' : 'whatsapp',
        kind: telegram ? 'telegram_chat_id' : side.kind,
        exactValue: side.value,
      });
    }
  }
});

test('internal UUIDs, sequence strings and versions remain distinct wire forms', () => {
  accept('Id', id(1));
  for (const value of ['00000000-0000-0000-0000-000000000000', '00000000-0000-4000-0000-000000000001', '123', 123, 'not-a-uuid']) reject('Id', value);
  for (const value of ['0','1','9007199254740993']) accept('Sequence', value);
  reject('Version', '0');
  accept('Version', '9007199254740993');
  for (const value of [1, '01','-1','1.0','1e3']) { reject('Version', value); reject('Sequence', value); }
  accept('EventId', `${id(1)}:9007199254740993`);
  reject('EventId', `${id(1)}:01`);
  accept('Timestamp', now);
  reject('Timestamp', '2026-02-30T12:00:00Z');
  reject('Timestamp', '2026-10-19T12:00:00+00:00');
});

test('outgoing Unicode limits count code points, enforce UTF8, reject blank and malformed scalars', () => {
  assert.equal(schema.$defs.OutgoingText.maxLength, legacyExpectations.defaults.outgoingCodePoints);
  assert.equal(schema.$defs.OutgoingText['x-maxUtf8Bytes'], legacyExpectations.defaults.outgoingUtf8KiB * 1024);
  for (const value of ['a', '😀'.repeat(4096), 'a'.repeat(4096), '/humano literal', '**literal**']) accept('OutgoingText', value);
  for (const value of ['', ' \n\t\u00a0', 'a'.repeat(4097), '😀'.repeat(4097), '\ud800', '\udc00']) reject('OutgoingText', value);
  assert.equal(Buffer.byteLength('😀'.repeat(4096)), 16384);
  accept('StoredText', '😀'.repeat(16384));
  reject('StoredText', '😀'.repeat(16385)); // <=65536 code points, >65536 UTF8 bytes
  accept('MessageContent', { type: 'oversized', originalBytes: 65537, reason: 'text_limit' });
});

test('TXT-01 through TXT-06 execute against the actual outgoing text validator', () => {
  for (const scenario of legacyExpectations.textCases) {
    const value = scenario.repeat.value.repeat(scenario.repeat.count);
    assert.equal(validate('OutgoingText', value).valid, scenario.expectedAccepted, scenario.id);
  }
});

test('shared runtime validation does not require the Node Buffer global', () => {
  const saved = global.Buffer;
  try {
    global.Buffer = undefined;
    accept('OutgoingText', '😀'.repeat(4096));
    reject('StoredText', '😀'.repeat(16385));
  } finally {
    global.Buffer = saved;
  }
});

test('pages enforce bounded limits and opaque cursors without mutating defaults', () => {
  const query = Object.freeze({});
  accept('MessagesQuery', query);
  assert.deepEqual(query, {});
  for (const limit of [1,50,100]) accept('MessagesQuery', { limit });
  for (const limit of [0,101,1.2,'50',null]) reject('MessagesQuery', { limit });
  for (const value of ['', 'a=b', 'a/b', 'a'.repeat(2049)]) reject('PageCursor', value);
  accept('ConversationsQuery', { accountId: id(1), channel: 'telegram', unreadOnly: true, search: 'María', cursor: 'opaque_cursor-1' });
  reject('ConversationsQuery', { unreadOnly: 'true' });
  reject('MessagesQuery', { offset: 1 });
  reject('MessagesResponse', { items: Array(101).fill(message), nextCursor: null, snapshot: cursor });
});

test('summary contracts require explicit UTC bounds and expose only bounded aggregate metrics', () => {
  accept('SummaryQuery', { from: '2026-10-01T00:00:00Z', to: '2026-10-08T00:00:00Z' });
  reject('SummaryQuery', { from: '2026-10-01T00:00:00Z' });
  reject('SummaryQuery', { from: '2026-10-01T00:00:00Z', to: '2026-10-08T00:00:00Z', channel: 'whatsapp' });
  const metrics = { inboundMessages: 4, activeConversations: 2, acceptedAiReplies: 1, acceptedHumanReplies: 1 };
  accept('SummaryResponse', {
    period: { from: '2026-10-01T00:00:00Z', to: '2026-10-08T00:00:00Z', interval: '[from,to)' },
    coverageStartAt: now, metrics,
    byChannel: [{ channel: 'whatsapp', ...metrics }], snapshot: cursor
  });
  reject('SummaryResponse', { period: { from: now, to: now, interval: '[from,to)' }, coverageStartAt: null,
    metrics, byChannel: [{ channel: 'whatsapp', ...metrics, phone: '+56900000000' }], snapshot: cursor });
});

test('operator assistance binds each summary point and unsent draft to thread message IDs', () => {
  const sourceId = id(55);
  const reference = { messageId: sourceId, occurredAt: now, authorKind: 'customer' };
  accept('ConversationAssistanceRequest', { expectedContextVersion: '3', expectedSnapshot: cursor });
  reject('ConversationAssistanceRequest', { expectedContextVersion: '3', expectedSnapshot: cursor, message: 'forged context' });
  const response = {
    conversationId: id(1), contextVersion: '3', throughMessageId: sourceId, snapshot: cursor,
    summaryPoints: [{ text: 'Pregunta por disponibilidad.', references: [reference] }],
    draft: 'Sí, tenemos disponibilidad. ¿Para qué fecha la necesitas?', draftReferences: [reference]
  };
  accept('ConversationAssistanceResponse', response);
  reject('ConversationAssistanceResponse', { ...response,
    summaryPoints: [{ ...response.summaryPoints[0], references: [] }] });
  reject('ConversationAssistanceResponse', { ...response, draftReferences: [{ ...reference, messageId: 'not-a-message-id' }] });
});

test('assistant tools expose a bounded read request and content-free idempotency audit', () => {
  const messageId = id(56);
  const input = { query: 'precio viernes', limit: 3 };
  const toolRequest = { kind: 'tool_request', toolName: 'conversation.search_messages', effect: 'read', input };
  accept('AssistantToolRequest', toolRequest);
  reject('AssistantToolRequest', { ...toolRequest, effect: 'write' });
  reject('AssistantToolRequest', { ...toolRequest, input: { ...input, limit: 100 } });
  const invocationKey = 'a'.repeat(64);
  accept('ConversationSearchToolResult', { toolName: 'conversation.search_messages', invocationKey, snapshot: cursor,
    hits: [{ messageId, occurredAt: now, authorKind: 'customer', snippet: 'Precio para el viernes' }] });
  const audit = { invocationKey, requestFingerprint: 'b'.repeat(64), resultFingerprint: 'c'.repeat(64),
    actorId: id(1), conversationId: id(2), toolName: 'conversation.search_messages', effect: 'read',
    status: 'completed', attemptCount: 1, createdAt: now, updatedAt: now };
  accept('AssistantToolAuditRecord', audit);
  reject('AssistantToolAuditRecord', { ...audit, query: 'PII no debe persistirse' });
});

test('automation profile inventory exposes names only and conversation profile updates support global inheritance', () => {
  accept('AutomationProfile', { key: 'default', name: 'Predeterminado' });
  reject('AutomationProfile', { key: 'default', name: 'Predeterminado', content: 'privado' });
  accept('AutomationProfilesResponse', { items: [{ key: 'default', name: 'Predeterminado', description: 'Base', usage: 'global' }] });
  accept('ProfileInheritanceResponse', { items: [{ conversationId: '11111111-1111-4111-8111-111111111111', profileKey: null, effectiveProfileKey: 'default', source: 'global' }], nextCursor: null, snapshot: { dataEpoch: '11111111-1111-4111-8111-111111111111', seq: '1' } });
  reject('AutomationProfilesResponse', { items: [{ key: 'default', name: 'Predeterminado', content: 'privado' }] });
  accept('UpdateConversationRequest', { expectedVersion: '3', profileKey: 'default' });
  accept('UpdateConversationRequest', { expectedVersion: '3', profileKey: null });
  reject('UpdateConversationRequest', { expectedVersion: '3', profileKey: 'invalid key' });
});

test('entities and snapshots roundtrip JSON with explicit nullable fields', () => {
  const cases = [
    ['Actor', actor], ['Identity', identity], ['Contact', { id: id(3), displayName: null, identities: [identity] }],
    ['Account', { id: id(1), channel: 'telegram', displayName: 'Cuenta de prueba', status: 'connected', capabilities: { historySync: false, attachments: false, reply: true, edit: false, deliveryReceipt: false, readReceipt: false } }],
    ['Conversation', conversation], ['Message', message], ['Operation', operation],
    ['SessionResponse', { actor, policy, snapshot: cursor }],
    ['ConversationsResponse', { items: [conversation], nextCursor: null, snapshot: cursor }],
    ['ConversationResponse', { conversation, channelCapabilities: { historySync: false, attachments: false, reply: true, edit: false, deliveryReceipt: false, readReceipt: false }, snapshot: cursor }],
    ['MessagesResponse', { items: [message], nextCursor: null, snapshot: cursor }],
    ['ContactDirectoryItem', directoryItem],
    ['ContactDirectoryResponse', { items: [directoryItem], nextCursor: null, snapshot: cursor }],
    ['ContactDirectoryQuery', {}],
    ['ContactDirectoryQuery', { search: 'ana', accessPolicy: 'allowed', soloSinConversacion: true, limit: 10 }],
  ];
  for (const [name, value] of cases) accept(name, JSON.parse(JSON.stringify(value)));
  const noProviderId = { ...message, providerMessageId: null, deduplicationQuality: 'unknown' };
  accept('Message', noProviderId);
  const absent = { ...message };
  delete absent.providerMessageId;
  reject('Message', absent);
  reject('Conversation', { ...conversation, aggregateVersion: 1 });
  accept('Conversation', { ...conversation, identityFallback: { kind: 'phone', value: '56912345678' } });
  accept('Conversation', { ...conversation, displayName: null, identityFallback: { kind: 'lid', value: '272048244940855' } });
  reject('Conversation', { ...conversation, identityFallback: { kind: 'phone', value: '1' } });
  reject('Conversation', { ...conversation, identityFallback: { kind: 'phone', value: '1234567890123456' } });
  reject('Conversation', { ...conversation, identityFallback: { kind: 'lid', value: '272048244940855@lid' } });
  reject('Conversation', { ...conversation, identityFallback: { kind: 'telegram_chat_id', value: '123456' } });
  reject('Message', { ...message, raw: { secret: 'DO_NOT_ECHO' } });
  reject('ContactDirectoryItem', { ...directoryItem, contactPhone: '56912345678@s.whatsapp.net' });
  reject('ContactDirectoryItem', { ...directoryItem, identityFallback: { kind: 'lid', value: '272048244940855@lid' } });
  reject('ContactDirectoryItem', { ...directoryItem, profileKey: 'invalid key' });
  reject('ContactDirectoryItem', { ...directoryItem, key: 'whatsapp:56912345678' });
  const withoutConversation = { ...directoryItem }; delete withoutConversation.conversationId;
  reject('ContactDirectoryItem', withoutConversation);
  accept('ContactDirectoryItem', { ...directoryItem, displayName: null, contactPhone: null, identityFallback: { kind: 'lid', value: '272048244940855' } });
  reject('ContactDirectoryQuery', { search: '' });
  reject('ContactDirectoryQuery', { soloSinConversacion: 'true' });
  reject('ContactDirectoryQuery', { accessPolicy: 'permitido' });
  accept('UpdateContactDirectoryRequest', { accessPolicy: 'allowed' });
  accept('UpdateContactDirectoryRequest', { profileKey: 'ventas' });
  accept('UpdateContactDirectoryRequest', { profileKey: null });
  accept('UpdateContactDirectoryRequest', { accessPolicy: 'ignored', profileKey: 'ventas', accountId: id(1) });
  reject('UpdateContactDirectoryRequest', {});
  reject('UpdateContactDirectoryRequest', { accountId: id(1) });
  reject('UpdateContactDirectoryRequest', { accessPolicy: 'permitido' });
  reject('UpdateContactDirectoryRequest', { profileKey: 'invalid key' });
  reject('UpdateContactDirectoryRequest', { accessPolicy: 'allowed', expectedVersion: '3' });
  accept('UpdateContactDirectoryResponse', { item: directoryItem });
  reject('Identity', { ...identity, key: { ...key, token: 'DO_NOT_ECHO' } });
});

test('control request forms preserve optional defaults and exclude actor spoofing', () => {
  const input = Object.freeze({ expectedVersion: '3' });
  accept('TakeoverRequest', input);
  accept('ReleaseRequest', input);
  assert.deepEqual(input, { expectedVersion: '3' });
  accept('TakeoverRequest', { ...input, overrideOwner: true });
  const pendingResume = { ...input, resumePolicy: 'process_pending', pendingInboundIds: [id(6)], selectionVersion: 'a'.repeat(64) };
  accept('ReleaseRequest', pendingResume);
  reject('ReleaseRequest', { ...input, resumePolicy: 'process_pending' });
  reject('ReleaseRequest', { ...input, resumePolicy: 'process_pending', pendingInboundIds: [id(6)] });
  reject('ReleaseRequest', { ...pendingResume, pendingInboundIds: [] });
  reject('ReleaseRequest', { ...pendingResume, pendingInboundIds: [id(6),id(6)] });
  reject('ReleaseRequest', { ...input, resumePolicy: 'future_only', pendingInboundIds: [id(6)] });
  const send = { ...input, clientMessageId: id(6), text: 'Respuesta', handledThroughInboundSeq: '9007199254740993' };
  accept('SendMessageRequest', send);
  reject('SendMessageRequest', { ...send, actorId: id(4) });
  reject('SendMessageRequest', { ...send, overrideOwner: true });
  reject('TakeoverRequest', { expectedVersion: 3 });
  accept('TakeoverPendingResponse', { operation });
  accept('TakeoverConfirmedResponse', { conversation });
  accept('UpdateConversationRequest', { ...input, lifecycle: 'resolved' });
  accept('UpdateConversationRequest', { ...input, accessPolicy: 'allowed' });
  accept('ReadRequest', { throughInboundSeq: '0' });
  reject('UpdateConversationRequest', input);
  accept('IdempotencyKey', 'synthetic-intent-01');
  reject('IdempotencyKey', 'too_short');
});

test('dedup wire key requires canonical identity and excludes raw chat ID', () => {
  const value = { accountId: id(1), canonicalIdentityId: id(2), providerMessageId: '10' };
  accept('DeduplicationKey', value);
  reject('DeduplicationKey', { ...value, rawChatId: '123@lid' });
  reject('DeduplicationKey', { ...value, providerMessageId: null });
  const oldKey = { accountId: id(1), rawChatId: '123@lid', providerMessageId: '10' };
  reject('DeduplicationKey', oldKey);
});

test('SSE envelopes are versioned minimal invalidations with epoch and text sequence', () => {
  const base = { schemaVersion: 1, cursor, occurredAt: now };
  for (const [type, data] of [
    ['conversation.updated',{ conversationId: id(5), aggregateVersion: '5' }],
    ['message.created',{ conversationId: id(5), messageId: id(6), aggregateVersion: '5' }],
    ['message.updated',{ conversationId: id(5), messageId: id(6), aggregateVersion: '6' }],
    ['operation.updated',{ conversationId: id(5), operationId: id(7), aggregateVersion: '7' }],
    ['control.changed',{ conversationId: id(5), aggregateVersion: '8', controlVersion: '4' }],
    ['channel.updated',{ accountId: id(1), status: 'disconnected' }],
    ['policy.updated',{ policyVersion: '3' }], ['resync.required',{ reason: 'epoch_changed' }],
  ]) {
    accept('Event', { ...base, type, data });
    reject('Event', { ...base, type, data: { ...data, text: 'DO_NOT_DUPLICATE_BODY' } });
  }
  reject('Event', { ...base, schemaVersion: 2, type: 'resync.required', data: { reason: 'epoch_changed' } });
  reject('EventCursor', { dataEpoch: id(1), seq: 9007199254740993 });
});

test('bounded errors omit raw values; validation is pure and unknown schemas fail closed', () => {
  const error = { error: { code: 'IDEMPOTENCY_RESULT_EXPIRED', message: 'Resultado purgado', requestId: id(1) } };
  accept('ErrorResponse', error);
  reject('ErrorResponse', { error: { ...error.error, stack: '/private/path' } });
  reject('ErrorResponse', { error: { ...error.error, details: { token: 'secret' } } });
  const input = Object.freeze({ expectedVersion: 'DO_NOT_ECHO_INPUT', actorId: 'DO_NOT_ECHO_INPUT' });
  const result = validate('TakeoverRequest', input);
  assert.equal(result.valid, false);
  assert.equal(JSON.stringify(result).includes('DO_NOT_ECHO_INPUT'), false);
  assert.throws(() => assertValid('TakeoverRequest', input), { name: 'TypeError', message: 'Invalid contract: TakeoverRequest' });
  assert.throws(() => validate('__proto__', {}), /Unknown contract/);
  accept('TakeoverRequest', { expectedVersion: '3' });
  assert.ok(result.errors.length, 'next call must not invalidate prior errors');
});

test('media captions preserve attachment type and accept existing markers without caption', () => {
  for (const type of ['audio','image','video','document','unsupported']) {
    const content = { type, availability: 'not_stored', transcript: null, transcriptionStatus: 'not_requested' };
    accept('MessageContent', content);
    accept('MessageContent', { ...content, caption: 'Descripción 😀' });
    accept('MessageContent', { ...content, caption: '😀'.repeat(16384) });
    reject('MessageContent', { ...content, caption: '😀'.repeat(16385) });
    reject('MessageContent', { ...content, caption: '\ud800' });
    reject('MessageContent', { ...content, caption: null });
  }
  const stored = { type: 'audio', availability: 'available', transcript: null,
    transcriptionStatus: 'failed', attachmentId: id(8) };
  accept('MessageContent', stored);
  reject('MessageContent', { ...stored, attachmentId: undefined });
  reject('MessageContent', { ...stored, availability: 'not_stored' });
  reject('MessageContent', { ...stored, type: 'unsupported' });
  assert.equal(api.paths['/attachments/{attachmentId}'].get.responses['200'].content['application/octet-stream'].schema.format, 'binary');
});

test('AI provider DTO exposes per-model verification without secrets', () => {
  const provider = {
    id: 'p1', kind: 'openai_compatible', name: 'Fake', baseUrl: 'https://example.invalid/v1',
    auth: 'bearer', enabled: true, source: 'runtime', secretConfigured: true, secretSource: 'runtime',
    modelIds: ['m1'], models: [{ modelId: 'm1', state: 'tested', lastTest: now, code: null }],
    timeoutMs: 25000, allowPrivateNetwork: false,
  };
  accept('AIProvider', provider);
  accept('AIModelVerification', provider.models[0]);
  reject('AIProvider', { ...provider, apiKeyRef: 'secret' });
  reject('AIProvider', { ...provider, secret: 'secret' });
  reject('AIProvider', { ...provider, models: [{ modelId: 'm1', state: 'bogus', lastTest: null, code: null }] });
  reject('AIProvider', { ...provider, models: [{ modelId: 'm1', state: 'tested', lastTest: now }] });
  const { models, ...withoutModels } = provider;
  reject('AIProvider', withoutModels);
});

test('persona policy contracts validate activations, presets and audit without arbitrary payloads', () => {
  const enabled = {
    key: 'persona.enabled', value: true, defaultValue: false, source: 'runtime',
    restartRequired: false, group: 'activation', kind: 'boolean',
    label: 'Activar persona virtual', description: 'Activa la persona.'
  };
  const mode = {
    key: 'persona.mode', value: 'double', defaultValue: 'assistant', source: 'runtime',
    restartRequired: false, group: 'identity', kind: 'enum',
    label: 'Modo de persona', description: 'Elige el modo.',
    enum: ['assistant', 'persona', 'double', 'hybrid'],
    options: [{ value: 'double', label: 'Doble digital del dueño' }]
  };
  accept('PersonaPolicyResponse', { schemaVersion: 1, policyVersion: 2, items: [enabled, mode] });
  reject('PersonaPolicyResponse', { schemaVersion: 1, policyVersion: 2, items: [{ ...enabled, key: 'BRAIN_PERSONA_ENABLED' }] });
  reject('PersonaPolicyResponse', { schemaVersion: 1, policyVersion: 2, items: [{ ...enabled, secret: 'x' }] });
  accept('PersonaPolicyPatchRequest', { expectedVersion: 2, updates: [{ key: 'persona.mode', value: 'persona' }] });
  accept('PersonaPolicyPatchRequest', { expectedVersion: 2, resetKeys: ['persona.enabled'] });
  reject('PersonaPolicyPatchRequest', { expectedVersion: 2 });
  reject('PersonaPolicyPatchRequest', { expectedVersion: 2, updates: [{ key: 'persona.enabled', value: { nested: true } }] });
  accept('PersonaPresetsResponse', { items: [{
    id: 'conversacional', label: 'Conversacional', description: 'Más contexto.',
    values: [{ key: 'persona.context.max_tokens', value: 12000 }]
  }] });
  reject('PersonaPresetsResponse', { items: [{ id: 'Bad ID', label: 'X', description: 'X', values: [{ key: 'persona.enabled', value: true }] }] });
  accept('PersonaPolicyAuditResponse', { items: [{
    actorId: id(1), action: 'update', key: 'persona.enabled', oldValue: false, newValue: true,
    timestamp: now, requestId: 'req-1', version: 2
  }] });
});

test('persona guard contracts validate verdicts, event audit and test responses', () => {
  const evaluation = {
    verdict: 'regenerated', categories: ['ai_self_disclosure'], ruleIds: ['AI-001'],
    attempts: 0, fallbackUsed: false, handoffRequired: false, guardMode: 'shadow',
    classifier: 'deterministic', latencyMs: 12
  };
  accept('PersonaGuardInfo', evaluation);
  accept('PersonaGuardInfo', { ...evaluation, verdict: 'allow', shadowVerdict: 'regenerated' });
  reject('PersonaGuardInfo', { ...evaluation, categories: ['unknown'] });
  reject('PersonaGuardInfo', { ...evaluation, ruleIds: ['bad'] });
  reject('PersonaGuardInfo', { ...evaluation, extra: true });
  accept('PersonaGuardTestRequest', { text: 'Hola', userText: '¿Eres un bot?', profileKey: 'default' });
  reject('PersonaGuardTestRequest', { text: '' });
  reject('PersonaGuardTestRequest', { text: 'Hola', extra: true });
  const testResponse = {
    verdict: 'fallback', categories: ['tool_error'], ruleIds: ['TOOL-001'],
    classifier: 'deterministic', classifierFailed: false, latencyMs: 7, mode: 'persona',
    guardMode: 'shadow', enabled: true, guardEnabled: true, wouldBlock: true
  };
  accept('PersonaGuardTestResponse', testResponse);
  reject('PersonaGuardTestResponse', { ...testResponse, classifier: 'magic' });
  const event = {
    id: id(12), generationId: 'gen-1', profileKey: 'default', mode: 'persona',
    verdict: 'fallback', categories: ['tool_error'], ruleIds: ['TOOL-001'], attempts: 0,
    classifier: 'deterministic', classifierFailed: false, latencyMs: 7,
    textSha256: 'a'.repeat(64), excerpt: 'Error de proveedor [redactado]',
    guardMode: 'shadow', enforced: false, falsePositive: false, createdAt: now
  };
  accept('PersonaGuardEvent', event);
  reject('PersonaGuardEvent', { ...event, textSha256: 'not-a-hash' });
  reject('PersonaGuardEvent', { ...event, excerpt: 'x'.repeat(201) });
  accept('PersonaGuardEventsResponse', { items: [event], nextCursor: null });
  accept('PersonaGuardEventsResponse', { items: [], nextCursor: 'abc_def-123' });
  accept('PersonaGuardEventsQuery', { cursor: 'abc_def-123', limit: 20 });
  reject('PersonaGuardEventsQuery', { limit: 0 });
  accept('PersonaGuardEventPatchRequest', { falsePositive: true });
  reject('PersonaGuardEventPatchRequest', { falsePositive: 'yes' });
  const stats = {
    personaEnabled: true, guardEnabled: true, guardMode: 'shadow', classifierPolicy: 'on_suspicion',
    retentionDays: 90, total: 2, allow: 1, rewritten: 0, regenerated: 0, fallback: 1,
    handoff: 0, blocked: 0, falsePositiveReported: 1, falsePositiveRate: 0.5,
    latencyP50Ms: 7, latencyP95Ms: 12
  };
  accept('PersonaGuardStatsResponse', stats);
  reject('PersonaGuardStatsResponse', { ...stats, falsePositiveRate: 2 });
});

test('persona wiki and curation contracts stay bounded and reject arbitrary payloads', () => {
  const fact = {
    factId: id(20), accountId: 'bot-alpha', category: 'business', key: 'hours',
    value: { text: 'Atendemos de 9 a 18' }, status: 'active', sourceKind: 'manual',
    sourceRef: null, createdBy: 'actor-1', updatedBy: 'actor-1', approvedBy: 'actor-1',
    approvedAt: now, sanitized: true, validFrom: null, validUntil: null, createdAt: now, updatedAt: now
  };
  accept('PersonaWikiFact', fact);
  reject('PersonaWikiFact', { ...fact, category: 'Bad Category' });
  reject('PersonaWikiFact', { ...fact, secret: 'x' });
  accept('PersonaWikiFactsResponse', { items: [fact], usage: { total: 1, active: 1, historical: 0, quota: 200 } });
  reject('PersonaWikiFactsResponse', { items: [], usage: { total: 0, active: 0, historical: 0, quota: 0 } });
  accept('PersonaWikiFactCreateRequest', { accountId: 'bot-alpha', category: 'business', key: 'hours', value: { text: 'x' } });
  accept('PersonaWikiFactCreateRequest', { accountId: 'bot-alpha', category: 'business', key: 'hours', value: { text: 'x' }, supersedeFactId: fact.factId });
  reject('PersonaWikiFactCreateRequest', { accountId: 'bot-alpha', category: 'business', key: 'hours', value: { nested: { bad: true } } });
  accept('PersonaWikiFactRetractRequest', { accountId: 'bot-alpha' });
  accept('PersonaWikiGeneralQuery', { accountId: 'bot-alpha', status: 'active' });
  reject('PersonaWikiGeneralQuery', { accountId: 'bot-alpha', status: 'deleted' });
  const proposal = {
    proposalId: id(21), accountId: 'bot-alpha', category: 'business', key: 'delivery',
    value: { text: 'Enviamos en 24h' }, status: 'pending_review', origin: 'owner_content',
    sourceContactRef: null, sourceExcerpt: '', sanitizationClean: true, sanitizationIssues: [],
    proposedBy: 'actor-1', createdAt: now, reviewedBy: null, reviewedAt: null, reviewNote: null,
    approvedFactId: null
  };
  accept('PersonaWikiProposal', proposal);
  reject('PersonaWikiProposal', { ...proposal, origin: 'magic' });
  accept('PersonaWikiProposalsResponse', { items: [proposal] });
  accept('PersonaWikiProposalCreateRequest', {
    accountId: 'bot-alpha', category: 'business', key: 'delivery', value: { text: 'x' },
    origin: 'contact_promotion', sourceContactRef: id(22)
  });
  reject('PersonaWikiProposalCreateRequest', {
    accountId: 'bot-alpha', category: 'business', key: 'delivery', value: { text: 'x' }, origin: 'magic'
  });
  accept('PersonaWikiProposalApproveRequest', { accountId: 'bot-alpha', confirmSanitized: true, supersedeFactId: fact.factId });
  reject('PersonaWikiProposalApproveRequest', { accountId: 'bot-alpha', confirmSanitized: 'yes' });
  reject('PersonaWikiProposalApproveRequest', { accountId: 'bot-alpha' });
  reject('PersonaWikiProposalApproveRequest', { accountId: 'bot-alpha', confirmSanitized: false });
  accept('PersonaWikiProposalRejectRequest', { accountId: 'bot-alpha', reason: 'privado' });
  accept('PersonaWikiProposalReviewResult', { proposal: { ...proposal, status: 'approved', approvedFactId: fact.factId }, fact });
  const run = {
    runId: id(23), trigger: 'manual', mode: 'apply', applied: true, actorId: 'actor-1',
    createdAt: now, finishedAt: now, retentionDays: 180, cutoff: now,
    contactFactsPruned: 1, contactSourcesPruned: 1, generalFactsPruned: 1,
    rejectedProposalsPruned: 1, scopeCount: 1,
    scopes: [{ botId: 'bot-alpha', contactId: id(24), memoryEpoch: 1, facts: 1, sources: 1 }]
  };
  accept('PersonaCurationRun', run);
  reject('PersonaCurationRun', { ...run, trigger: 'magic' });
  reject('PersonaCurationRun', { ...run, retentionDays: 1 });
  accept('PersonaCurationRunRequest', { dryRun: false });
  reject('PersonaCurationRunRequest', { dryRun: 'no' });
  accept('PersonaCurationRunsResponse', { items: [run] });
  accept('PersonaCurationRunsQuery', { limit: 20 });
  reject('PersonaCurationRunsQuery', { limit: 101 });
});

test('persona profile sidecars, contact overrides and analytics stay bounded', () => {
  const sidecar = {
    schemaVersion: 1, mode: 'persona', displayName: 'Lucía',
    disclosure: 'never_except_safety', relationship: 'Asistente personal',
    voice: { register: 'warm', brevity: 'short', emojis: 'none', notes: 'Usa voseo' },
    guard: {
      enabled: true, strictness: 'high', classifier: 'on_suspicion', maxRegenerations: 1,
      fallback: 'in_character', blockedCategories: ['third_party_impersonation', 'high_stakes', 'tool_error']
    },
    fallbacks: { tool_error: 'Dame un momento.', handoff: 'Eso te lo aclaro yo.', generic: 'Lo reviso.' },
    handoff: { mode: 'owner', notifyAdmin: true }
  };
  accept('PersonaProfileSidecar', sidecar);
  reject('PersonaProfileSidecar', { ...sidecar, schemaVersion: 2 });
  reject('PersonaProfileSidecar', { ...sidecar, extra: true });
  reject('PersonaProfileSidecar', { ...sidecar, voice: { register: 'shouty' } });
  reject('PersonaProfileSidecar', { ...sidecar, guard: { maxRegenerations: 3 } });
  reject('PersonaProfileSidecar', { ...sidecar, guard: { blockedCategories: ['benign'] } });
  reject('PersonaProfileSidecar', { ...sidecar, fallbacks: { tool_error: 'x'.repeat(501) } });
  const entry = {
    key: 'lucia', profileName: 'Lucía', sidecar, sidecarVersion: 2, error: null,
    updatedAt: now, updatedBy: id(4),
    history: [{ version: 1, createdAt: now, updatedBy: id(4), sidecar: { schemaVersion: 1, mode: 'persona' } }]
  };
  accept('PersonaProfileEntry', entry);
  accept('PersonaProfileEntry', { ...entry, sidecar: null, sidecarVersion: 0, error: 'SIDECAR_CORRUPT', updatedAt: null, updatedBy: null, history: [] });
  reject('PersonaProfileEntry', { ...entry, key: 'Lucía' });
  reject('PersonaProfileEntry', { ...entry, sidecarVersion: -1 });
  accept('PersonaProfilesResponse', { items: [entry] });
  accept('PersonaProfileSidecarWriteRequest', { expectedVersion: 1, sidecar });
  reject('PersonaProfileSidecarWriteRequest', { expectedVersion: -1, sidecar });
  accept('PersonaProfileSidecarRollbackRequest', { expectedVersion: 2 });

  const override = {
    contactId: id(24), guardStrictness: 'high', disclosure: 'on_direct_question',
    note: 'Cliente preferente', updatedBy: id(4), updatedAt: now
  };
  accept('PersonaContactOverride', override);
  accept('PersonaContactOverride', { ...override, note: null, guardStrictness: null, disclosure: null });
  reject('PersonaContactOverride', { ...override, disclosure: 'sometimes' });
  reject('PersonaContactOverride', { ...override, contactId: 'bad' });
  const overrides = { version: 3, enabled: true, items: [override] };
  accept('PersonaContactOverridesResponse', overrides);
  reject('PersonaContactOverridesResponse', { ...overrides, enabled: 'yes' });
  accept('PersonaContactOverrideWriteRequest', {
    expectedVersion: 2, guardStrictness: 'high', disclosure: 'on_direct_question', note: 'Cliente preferente'
  });
  accept('PersonaContactOverrideDeleteRequest', { expectedVersion: 2 });
  const auditEntry = {
    actorId: id(4), requestId: 'req-1', action: 'update', contactId: id(24),
    oldValue: null, newValue: { guardStrictness: 'high', disclosure: 'on_direct_question', note: 'Cliente preferente' },
    timestamp: now, version: 3
  };
  accept('PersonaContactOverrideAuditEntry', auditEntry);
  reject('PersonaContactOverrideAuditEntry', { ...auditEntry, action: 'delete' });
  accept('PersonaContactOverrideAuditResponse', { items: [auditEntry] });

  accept('PersonaAnalyticsQuery', { days: 30 });
  reject('PersonaAnalyticsQuery', { days: 91 });
  const day = {
    date: '2026-12-17', total: 2, allow: 1, rewritten: 0, regenerated: 1,
    fallback: 0, handoff: 0, blocked: 0, falsePositive: 0
  };
  accept('PersonaAnalyticsDay', day);
  reject('PersonaAnalyticsDay', { ...day, date: '17-12-2026' });
  const profile = {
    profileKey: 'lucia', total: 2, allow: 1, rewritten: 0, regenerated: 1, fallback: 0,
    handoff: 0, blocked: 0, falsePositiveReported: 0, falsePositiveRate: 0, latencyP95Ms: 20
  };
  accept('PersonaAnalyticsProfile', profile);
  accept('PersonaAnalyticsCategory', { category: 'ai_self_disclosure', count: 1 });
  reject('PersonaAnalyticsCategory', { category: 'unknown', count: 1 });
  const analytics = {
    days: 30, from: now, to: now, total: 2, allow: 1, rewritten: 0, regenerated: 1,
    fallback: 0, handoff: 0, blocked: 0, falsePositiveReported: 0, falsePositiveRate: 0,
    latencyP50Ms: 12, latencyP95Ms: 20, classifierModel: 0, classifierDeterministic: 2,
    classifierOff: 0, classifierFailed: 0, enforced: 1, shadow: 1,
    byDay: [day], byProfile: [profile], topCategories: [{ category: 'ai_self_disclosure', count: 1 }]
  };
  accept('PersonaAnalyticsResponse', analytics);
  reject('PersonaAnalyticsResponse', { ...analytics, byProfile: [{ ...profile, profileKey: 'Lucía' }] });
  reject('PersonaAnalyticsResponse', { ...analytics, latencyP50Ms: -1 });
  accept('PersonaAnalyticsResponse', { ...analytics, total: 0, latencyP50Ms: null, latencyP95Ms: null, byDay: [], byProfile: [], topCategories: [] });
});

test('memory scope is keyed by bot, verified contact and epoch', () => {
  accept('MemoryBotId', 'single');
  accept('MemoryBotId', 'acct:eu-1');
  for (const value of ['', 'a b', 'a/b', 'x'.repeat(81), 'ñ', 'a'.repeat(0)]) reject('MemoryBotId', value);
  const scope = {
    botId: 'single', contactId: id(10), memoryEpoch: 1,
    frontierMessageId: null, frontierArchiveSeq: '0', frontierAt: null, updatedAt: now,
  };
  accept('MemoryScopeState', scope);
  reject('MemoryScopeState', { ...scope, contactId: 'not-a-contact' });
  reject('MemoryScopeState', { ...scope, memoryEpoch: 0 });
  reject('MemoryScopeState', { ...scope, memoryEpoch: '1' });
  reject('MemoryScopeState', { ...scope, extra: 'field' });
  accept('MemorySnapshot', {
    botId: 'single', contactId: id(10), memoryEpoch: 1, revision: 3,
    anchor: { throughMessageId: id(11), throughArchiveSeq: '42', revision: 3 },
    summary: {
      state: 'Contacto consulta precios', goals: ['Confirmar stock'],
      openTopics: [{ conversationId: id(12), topic: 'Precios' }],
      agreements: [], nextSteps: [], pendingQuestions: ['¿Para qué fecha?'], preferences: [],
    },
    updatedAt: now,
  });
  reject('MemorySnapshot', {
    botId: 'single', contactId: id(10), memoryEpoch: 1, revision: 0,
    anchor: { throughMessageId: id(11), throughArchiveSeq: '42', revision: 0 },
    summary: { state: 'x', goals: [], openTopics: [], agreements: [], nextSteps: [], pendingQuestions: [], preferences: [] },
    updatedAt: now,
  });
});

test('memory facts require sources and keep superseded or retracted history', () => {
  const source = {
    messageId: id(20), conversationId: id(21), occurredAt: now,
    authorKind: 'customer', content: 'Prefiero español',
  };
  accept('MemorySourceMessage', source);
  reject('MemorySourceMessage', { ...source, authorKind: 'external_self' });
  const fact = {
    factId: id(22), botId: 'single', contactId: id(10), memoryEpoch: 1,
    category: 'preference', key: 'preference.language', value: { language: 'es' },
    status: 'active', validFrom: now, validUntil: null, confirmedAt: now, origin: 'stated',
    conversationId: id(21), evidenceStatus: 'available', sources: [source],
  };
  accept('MemoryFact', fact);
  reject('MemoryFact', { ...fact, sources: [] });
  reject('MemoryFact', { ...fact, status: 'deleted' });
  reject('MemoryFact', { ...fact, origin: 'inferred' });
  reject('MemoryFact', { ...fact, category: 'Preference' });
  reject('MemoryFact', { ...fact, value: { secret: 'x'.repeat(300) } });
  reject('MemoryFact', { ...fact, value: { nested: { deep: true } } });
  accept('MemoryFact', { ...fact, value: { language: 'es', priority: 2, verified: true } });
  accept('MemoryFact', { ...fact, status: 'superseded' });
  accept('MemoryFact', { ...fact, status: 'retracted', evidenceStatus: 'expired' });
  accept('MemoryFactMutation', { action: 'supersede', fact: { ...fact, status: 'superseded' }, targetFactId: id(22) });
  accept('MemoryFactMutation', { action: 'retract', fact: { ...fact, status: 'retracted' }, targetFactId: id(22) });
  reject('MemoryFactMutation', { action: 'delete', fact, targetFactId: id(22) });
  reject('MemoryFactMutation', { action: 'supersede', fact, targetFactId: null });
});

test('memory maintenance and search stay bounded and on-demand', () => {
  const source = {
    messageId: id(30), conversationId: id(31), occurredAt: now,
    authorKind: 'customer', content: 'Precio del viernes',
  };
  const request = {
    botId: 'single', contactId: id(10), memoryEpoch: 1, baseRevision: 2,
    idempotencyKey: 'synthetic-memory-key-01', messages: [source],
    throughMessageId: source.messageId, throughArchiveSeq: '9007199254740993',
  };
  accept('MemoryMaintenanceRequest', request);
  reject('MemoryMaintenanceRequest', { ...request, messages: [] });
  reject('MemoryMaintenanceRequest', { ...request, messages: Array(33).fill(source) });
  reject('MemoryMaintenanceRequest', { ...request, idempotencyKey: 'short' });
  reject('MemoryMaintenanceRequest', { ...request, throughArchiveSeq: 9007199254740993 });
  reject('MemoryMaintenanceRequest', { ...request, memoryEpoch: 0 });
  accept('MemorySearchRequest', { query: 'precio viernes', limit: 3 });
  accept('MemorySearchRequest', { query: 'precio', categories: ['preference'], limit: 5 });
  reject('MemorySearchRequest', { query: '', limit: 3 });
  reject('MemorySearchRequest', { query: 'x'.repeat(257), limit: 3 });
  reject('MemorySearchRequest', { query: 'precio', limit: 0 });
  reject('MemorySearchRequest', { query: 'precio', limit: 6 });
  reject('MemorySearchRequest', { query: 'precio', limit: 3, categories: ['Preferencia'] });
  reject('MemorySearchRequest', { query: 'precio', limit: 3, categories: ['a', 'a'] });
  accept('MemorySearchResult', { hits: [], truncated: false });
  reject('MemorySearchResult', { hits: [], truncated: false, query: 'texto de consulta' });
});

test('memory forget requires an explicit scope and epoch-aware contact', () => {
  accept('MemoryForgetRequest', { scope: 'contact', botId: 'single', contactId: id(10), memoryEpoch: null, factId: null });
  accept('MemoryForgetRequest', { scope: 'fact', botId: 'single', contactId: id(10), memoryEpoch: 2, factId: id(22) });
  reject('MemoryForgetRequest', { scope: 'fact', botId: 'single', contactId: id(10), memoryEpoch: 2, factId: null });
  reject('MemoryForgetRequest', { scope: 'contact', botId: 'single', contactId: id(10), memoryEpoch: 2, factId: id(22) });
  reject('MemoryForgetRequest', { scope: 'all', botId: 'single', contactId: id(10), memoryEpoch: null, factId: null });
  accept('MemoryForgetResult', {
    botId: 'single', contactId: id(10), memoryEpoch: 3, clearedFacts: 4, clearedRevisions: 2, clearedSources: 7,
  });
  reject('MemoryForgetResult', {
    botId: 'single', contactId: id(10), memoryEpoch: 3, clearedFacts: -1, clearedRevisions: 2, clearedSources: 7,
  });
});
