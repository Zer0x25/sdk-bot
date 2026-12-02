import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@sdk-bot/contracts';
import App, { createAppQueryClient } from './App';

type Account = Contract<'Account'>;
type Conversation = Contract<'Conversation'>;
type Message = Contract<'Message'>;

const accountId = '33333333-3333-4333-8333-333333333333';
const conversationId = '11111111-1111-4111-8111-111111111111';
const contactId = '22222222-2222-4222-8222-222222222222';
const timestamp = '2026-10-20T12:00:00.000Z';
const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
const capabilities = { attachments: true, deliveryReceipt: true, edit: true, historySync: true, readReceipt: true, reply: true };

const account: Account = {
  id: accountId,
  channel: 'whatsapp',
  displayName: 'Cuenta privada',
  status: 'connected',
  capabilities
};

const conversation: Conversation = {
  id: conversationId,
  accountId,
  contactId,
  canonicalIdentityId: contactId,
  aggregateVersion: '2',
  control: {
    accessPolicy: 'allowed',
    automationMode: 'ai',
    contextVersion: '1',
    controlVersion: '1',
    handoffReason: null,
    lifecycle: 'open',
    ownerId: null,
    profileKey: null,
    requiresReview: false,
    reviewReasons: [],
    status: 'confirmed',
    takenAt: null
  },
  displayName: 'Ana Pérez',
  historyCoverage: { kind: 'capturing_since', capturingSince: timestamp },
  lastActivityAt: timestamp,
  requiresReview: false,
  unreadCount: 2
};

const secondConversation: Conversation = {
  ...conversation,
  id: '77777777-7777-4777-8777-777777777777',
  contactId: '88888888-8888-4888-8888-888888888888',
  canonicalIdentityId: '88888888-8888-4888-8888-888888888888',
  displayName: 'Lucía Ruiz',
  unreadCount: 0
};

function message(id: string, text: string, occurredAt: string): Message {
  return {
    id,
    conversationId,
    actorId: null,
    authorKind: 'customer',
    clientMessageId: null,
    content: { type: 'text', text },
    deduplicationQuality: 'provider_id',
    deliveryStatus: 'received',
    direction: 'inbound',
    inboundSeq: '1',
    ingestedAt: occurredAt,
    occurredAt,
    providerMessageId: 'private-provider-id-must-not-render',
    replyToId: null,
    source: 'live'
  };
}

const latestMessage = message('55555555-5555-4555-8555-555555555555', '¿En qué puedo ayudarte?', timestamp);
const olderMessage = message('66666666-6666-4666-8666-666666666666', 'Hola, tengo una pregunta.', '2026-10-20T11:00:00.000Z');

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

function installApiMock(options: { empty?: boolean; listError?: boolean; pagination?: boolean; listPagination?: boolean; cursorExpired?: boolean; media?: boolean; mediaAvailable?: boolean; assistant?: boolean; assistantOlderReference?: boolean; reconciliation?: boolean; reconciliationExisting?: boolean; globalPaused?: boolean; sendOutcome?: 'success' | 'mismatched_success' | 'definitive_error' | 'uncertain'; controlMode?: 'ignored_off' | 'ignored_human' | 'unassigned_human' | 'other_human' } = {}) {
  let markedRead = false;
  let sentBody: { text?: string; clientMessageId?: string } | null = options.reconciliationExisting
    ? { text: 'respuesta que quedó incierta', clientMessageId: '11111111-1111-4111-8111-111111111111' } : null;
  let reconciled = false;
  const projectedConversation = () => {
    const controlled = options.controlMode ? { ...conversation, control: { ...conversation.control,
      accessPolicy: options.controlMode.startsWith('ignored') ? 'ignored' as const : 'allowed' as const,
      automationMode: options.controlMode === 'ignored_off' ? 'off' as const : 'human' as const,
      ownerId: options.controlMode === 'ignored_human' ? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        : options.controlMode === 'other_human' ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : null } } : conversation;
    const current = options.reconciliation ? { ...controlled, control: { ...controlled.control,
      automationMode: 'human' as const, ownerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } } : controlled;
    return markedRead ? { ...current, unreadCount: 0 } : current;
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    if (url.pathname === '/api/v1/session' && options.reconciliation) {
      return jsonResponse({ actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador',
        capabilities: ['conversations:read', 'messages:send'] },
      policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot });
    }
    if (url.pathname === '/api/v1/session' && options.assistant) {
      return jsonResponse({ actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador',
        capabilities: ['conversations:read', 'admin:write', 'messages:send'] },
      policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot });
    }
    if (url.pathname === '/api/v1/session' && options.controlMode) {
      return jsonResponse({ actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador',
        capabilities: ['conversations:read', 'conversations:write', 'control:write', 'control:override', 'messages:send'] },
      policy: { globalMode: 'allowed_all', globalPaused: Boolean(options.globalPaused), policyVersion: '1' }, snapshot });
    }
    if (url.pathname === '/api/v1/accounts') return jsonResponse({ items: [account] });
    if (url.pathname === '/api/v1/summary') {
      const from = url.searchParams.get('from') || timestamp;
      const to = url.searchParams.get('to') || timestamp;
      return jsonResponse({
        period: { from, to, interval: '[from,to)' },
        coverageStartAt: '2026-10-20T10:00:00.000Z',
        metrics: { inboundMessages: 4, activeConversations: 2, acceptedAiReplies: 1, acceptedHumanReplies: 1 },
        byChannel: [
          { channel: 'whatsapp', inboundMessages: 3, activeConversations: 1, acceptedAiReplies: 1, acceptedHumanReplies: 0 },
          { channel: 'telegram', inboundMessages: 1, activeConversations: 1, acceptedAiReplies: 0, acceptedHumanReplies: 1 }
        ],
        snapshot
      });
    }
    if (url.pathname === '/api/v1/conversations') {
      if (options.listError) return jsonResponse({ error: { code: 'SERVICE_UNAVAILABLE' } }, 503);
      if (options.cursorExpired && url.searchParams.has('cursor')) {
        return jsonResponse({ error: { code: 'CURSOR_EXPIRED', message: 'La bandeja cambió.', requestId: contactId } }, 410);
      }
      if (options.listPagination && url.searchParams.has('cursor')) {
        return jsonResponse({ items: [secondConversation], nextCursor: null, snapshot });
      }
      return jsonResponse({
        items: options.empty ? [] : [projectedConversation()],
        nextCursor: options.listPagination ? 'opaque-conversation-cursor' : options.cursorExpired ? 'expired-conversation-cursor' : null,
        snapshot
      });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/read`) {
      markedRead = true;
      return jsonResponse({ throughInboundSeq: '1' });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}`) {
      return jsonResponse({ conversation: projectedConversation(), channelCapabilities: capabilities, snapshot });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/search`) {
      return jsonResponse({ items: [{ message: olderMessage, snippet: '<mark>pedido</mark> confirmado' }], nextCursor: null, snapshot });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/assistance`) {
      const citedMessage = options.assistantOlderReference ? olderMessage : latestMessage;
      const reference = { messageId: citedMessage.id, occurredAt: citedMessage.occurredAt, authorKind: 'customer' };
      return jsonResponse({ conversationId, contextVersion: '1', throughMessageId: latestMessage.id, snapshot,
        summaryPoints: [{ text: 'Consulta disponibilidad para el viernes.', references: [reference] }],
        draft: 'Sí, tenemos disponibilidad para el viernes. ¿Qué horario te acomoda?', draftReferences: [reference] });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/messages` && init?.method === 'POST' && options.reconciliation) {
      sentBody = typeof init.body === 'string' ? JSON.parse(init.body) as { text?: string; clientMessageId?: string } : null;
      if (options.sendOutcome === 'success' || options.sendOutcome === 'mismatched_success') {
        return jsonResponse({ messageId: '99999999-9999-4999-8999-999999999999',
          clientMessageId: options.sendOutcome === 'mismatched_success'
            ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : sentBody?.clientMessageId }, 202);
      }
      if (options.sendOutcome === 'definitive_error') {
        return jsonResponse({ error: { code: 'CONTROL_VERSION_CONFLICT', message: 'El control cambió.' } }, 409);
      }
      return jsonResponse({ error: { code: 'OUTBOUND_DELIVERY_UNKNOWN', message: 'Entrega sin confirmar.' } }, 409);
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/pending-resume` && options.reconciliation) {
      return jsonResponse({ conversationId, controlVersion: '1', selectionVersion: 'b'.repeat(64), candidates: [],
        candidateCount: 0, truncated: false, excludedPendingDispatchCount: 0, excludedUnprocessableCount: 0,
        uncertainOutboundCount: reconciled ? 0 : 1, automationMayBeBlocked: false });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/pending-resume` && options.globalPaused) {
      return jsonResponse({ conversationId, controlVersion: '1', selectionVersion: 'c'.repeat(64), candidates: [],
        candidateCount: 0, truncated: false, excludedPendingDispatchCount: 0, excludedUnprocessableCount: 0,
        uncertainOutboundCount: 0, automationMayBeBlocked: true });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/outbound-reconciliations` && options.reconciliation) {
      return jsonResponse({ items: reconciled || !sentBody ? [] : [{ id: '99999999-9999-4999-8999-999999999999',
        conversationId, channel: 'whatsapp', source: 'human', text: sentBody.text || '',
        clientMessageId: sentBody.clientMessageId || null, createdAt: timestamp, sendingAt: timestamp,
        updatedAt: timestamp, errorCode: 'PROCESS_RESTARTED_DURING_SEND' }], nextCursor: null });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/outbound-intents/99999999-9999-4999-8999-999999999999/reconcile`
      && init?.method === 'POST' && options.reconciliation) {
      reconciled = true;
      return jsonResponse({ status: 'reconciled', intentId: '99999999-9999-4999-8999-999999999999',
        state: (JSON.parse(String(init.body)) as { state: string }).state, reconciledAt: timestamp });
    }
    if (url.pathname === `/api/v1/conversations/${conversationId}/messages`) {
      if (options.pagination && url.searchParams.has('cursor')) {
        return jsonResponse({ items: [olderMessage], nextCursor: null, snapshot });
      }
      if (options.media) {
        return jsonResponse({
          items: [{ ...latestMessage, content: { type: 'audio', availability: options.mediaAvailable ? 'available' : 'not_stored',
            transcriptionStatus: 'pending', transcript: null, ...(options.mediaAvailable ? { attachmentId: '00000000-0000-4000-8000-000000000001' } : {}) } }],
          nextCursor: null,
          snapshot
        });
      }
      return jsonResponse({
        items: [latestMessage],
        nextCursor: options.pagination ? 'opaque-older-page-cursor' : null,
        snapshot
      });
    }
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const liveMessage = {
  ...message('99999999-9999-4999-8999-999999999999', 'Mensaje nuevo en vivo', '2026-10-20T12:01:00.000Z'),
  inboundSeq: '2'
};
const nextLiveMessage = {
  ...message('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Mensaje válido después del replay', '2026-10-20T12:02:00.000Z'),
  inboundSeq: '3'
};

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const entries = this.listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
    entries.add(listener);
    this.listeners.set(type, entries);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.get(type)?.delete(listener);
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  disconnect() {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
  }

  dispatch(type: string, data: unknown, lastEventId: string) {
    const event = new MessageEvent(type, { data: JSON.stringify(data), lastEventId });
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
  }

  close() { this.readyState = 2; }
}

function installEventSourceMock() {
  FakeEventSource.instances.length = 0;
  vi.stubGlobal('EventSource', FakeEventSource);
  return FakeEventSource.instances;
}

function streamEvent(type: string, data: Record<string, unknown>, seq: string) {
  return {
    schemaVersion: 1,
    cursor: { dataEpoch: snapshot.dataEpoch, seq },
    type,
    occurredAt: timestamp,
    data
  };
}

function renderApp(path = '/inbox/') {
  window.history.replaceState({}, '', path);
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  FakeEventSource.instances.length = 0;
  window.history.replaceState({}, '', '/inbox/');
});

describe('inbox shell and real API integration', () => {
  it('allows taking control of an ignored conversation while keeping its composer disabled', async () => {
    installApiMock({ controlMode: 'ignored_off' });
    renderApp(`/inbox/${conversationId}`);

    expect(await screen.findByRole('button', { name: 'Tomar control' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'Escribir mensaje' })).toBeDisabled();
  });

  it('blocks human sends while the conversation access policy is ignored', async () => {
    const fetchMock = installApiMock({ controlMode: 'ignored_human' });
    renderApp(`/inbox/${conversationId}`);

    const composer = await screen.findByRole('textbox', { name: 'Escribir mensaje' });
    expect(composer).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([input, init]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/messages` && init?.method === 'POST')).toBe(false);
  });

  it('requires an unowned human handoff to be claimed before sending', async () => {
    installApiMock({ controlMode: 'unassigned_human' });
    renderApp(`/inbox/${conversationId}`);

    const composer = await screen.findByRole('textbox', { name: 'Escribir mensaje' });
    expect(composer).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();
    expect(screen.getByText('Atención humana · sin asignar')).toBeInTheDocument();
    expect(screen.getByText('Toma el control para asignar la atención antes de responder.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Tomar control' })).toBeEnabled();
  });

  it('requires an explicit takeover before an override operator can send for someone else', async () => {
    installApiMock({ controlMode: 'other_human' });
    renderApp(`/inbox/${conversationId}`);

    const composer = await screen.findByRole('textbox', { name: 'Escribir mensaje' });
    expect(composer).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();
    expect(screen.getByText('Atención humana · otro operador')).toBeInTheDocument();
    expect(screen.getByText('La conversación pertenece a otro operador. Toma el control antes de responder.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Tomar control' })).toBeEnabled();
  });

  it('warns before AI release choices when the global pause is active', async () => {
    const fetchMock = installApiMock({ controlMode: 'unassigned_human', globalPaused: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await user.click(await screen.findByRole('button', { name: 'Devolver a IA' }));
    const panel = await screen.findByRole('region', { name: 'Elegir cómo devolver el control a la IA' });
    const warning = within(panel).getByText(/La IA no responderá tras la devolución mientras sigan activos estos bloqueos:.*pausa global está activa/);
    const futureOnly = within(panel).getByRole('button', { name: 'Solo mensajes futuros' });
    const reviewPending = within(panel).getByRole('button', { name: 'Revisar entradas pendientes' });
    expect(warning.compareDocumentPosition(futureOnly) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning.compareDocumentPosition(reviewPending) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/pending-resume`)).toBe(false);

    await user.click(reviewPending);
    expect(await within(panel).findByText('No hay entradas pendientes verificables para seleccionar.')).toBeInTheDocument();
    expect(within(panel).queryByText(/La política de acceso, la revisión de identidad o la pausa global/)).not.toBeInTheDocument();
  });

  it('refreshes the session policy after a policy.updated event', async () => {
    const fetchMock = installApiMock({ controlMode: 'unassigned_human' });
    const sources = installEventSourceMock();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByRole('button', { name: 'Devolver a IA' });
    const sessionRequestCount = () => fetchMock.mock.calls.filter(([input]) =>
      new URL(String(input), 'http://panel.local').pathname === '/api/v1/session').length;
    await waitFor(() => expect(sessionRequestCount()).toBeGreaterThan(0));
    const beforePolicyEvent = sessionRequestCount();
    const source = sources[0];
    act(() => source.open());
    await act(async () => { await Promise.resolve(); });

    act(() => source.dispatch('policy.updated', streamEvent('policy.updated', { policyVersion: '2' }, '2'),
      `${snapshot.dataEpoch}:2`));

    await waitFor(() => expect(sessionRequestCount()).toBeGreaterThan(beforePolicyEvent));
  });

  it('finds an unresolved delivery again after opening the conversation', async () => {
    const fetchMock = installApiMock({ reconciliation: true, reconciliationExisting: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/outbound-reconciliations`)).toBe(true));
    expect(await screen.findByRole('button', { name: 'Revisar entregas' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revisar entregas' }));
    const panel = await screen.findByRole('region', { name: 'Conciliar entregas inciertas' });
    expect(within(panel).getByText('respuesta que quedó incierta')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([input, init]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/messages` && init?.method === 'POST')).toHaveLength(0);
  });

  it('reconciles an uncertain operator delivery before allowing another send', async () => {
    const fetchMock = installApiMock({ reconciliation: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    const composer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    await user.type(composer, 'Respuesta de prueba');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));
    expect(await screen.findByText('Entrega sin confirmar. Revisa el chat; volver a enviar puede crear un duplicado.')).toBeInTheDocument();
    expect(composer).toHaveValue('Respuesta de prueba');
    await user.click(await screen.findByRole('button', { name: 'Conciliar antes de enviar otra vez' }));

    const panel = await screen.findByRole('region', { name: 'Conciliar entregas inciertas' });
    expect(await within(panel).findByText('Respuesta de prueba')).toBeInTheDocument();
    const decision = within(panel).getByRole('button', { name: 'Registrar como no enviada' });
    expect(decision).toBeDisabled();
    await user.type(within(panel).getByRole('textbox', { name: 'Nota de revisión para 99999999-9999-4999-8999-999999999999' }),
      'Revisé el chat y no aparece la salida.');
    await user.click(decision);

    expect(await within(panel).findByText('No quedan entregas inciertas en esta conversación.')).toBeInTheDocument();
    const sends = fetchMock.mock.calls.filter(([input, init]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/messages` && init?.method === 'POST');
    const reconciliations = fetchMock.mock.calls.filter(([input, init]) => new URL(String(input), 'http://panel.local').pathname
      .endsWith('/outbound-intents/99999999-9999-4999-8999-999999999999/reconcile') && init?.method === 'POST');
    expect(sends).toHaveLength(1);
    expect(reconciliations).toHaveLength(1);
    expect(JSON.parse(String(reconciliations[0][1]?.body))).toMatchObject({ state: 'rejected',
      note: 'Revisé el chat y no aparece la salida.' });
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeEnabled();
  });

  it('clears the submitted draft only after a matching send confirmation', async () => {
    const fetchMock = installApiMock({ reconciliation: true, sendOutcome: 'success' });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    const composer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    await user.type(composer, 'Respuesta confirmada');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));

    await waitFor(() => expect(composer).toHaveValue(''));
    const sent = fetchMock.mock.calls.find(([input, init]) => new URL(String(input), 'http://panel.local').pathname
      === `/api/v1/conversations/${conversationId}/messages` && init?.method === 'POST');
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({ text: 'Respuesta confirmada' });
  });

  it('keeps the draft when a definitive send error occurs', async () => {
    installApiMock({ reconciliation: true, sendOutcome: 'definitive_error' });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    const composer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    await user.type(composer, 'Respuesta rechazada');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('El control cambió.');
    expect(composer).toHaveValue('Respuesta rechazada');
  });

  it('keeps the draft uncertain when the response does not confirm its client message ID', async () => {
    installApiMock({ reconciliation: true, sendOutcome: 'mismatched_success' });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    const composer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    await user.type(composer, 'Respuesta sin correlación');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));

    expect(await screen.findByText('Entrega sin confirmar. Revisa el chat; volver a enviar puede crear un duplicado.')).toBeInTheDocument();
    expect(composer).toHaveValue('Respuesta sin correlación');
  });

  it('counts outgoing text by Unicode code point and UTF-8 bytes without truncating oversized drafts', async () => {
    const fetchMock = installApiMock({ reconciliation: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    const composer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    const sendButton = screen.getByRole('button', { name: 'Enviar mensaje' });
    const oversizedDraft = '😀'.repeat(4097);
    fireEvent.change(composer, { target: { value: oversizedDraft } });

    expect(composer).toHaveValue(oversizedDraft);
    expect(screen.getByText('4097 / 4096 puntos · 16388 / 16384 bytes UTF-8')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('El borrador supera el límite para enviar y se conserva aquí.');
    expect(sendButton).toBeDisabled();

    const sendRequests = () => fetchMock.mock.calls.filter(([input, init]) =>
      new URL(String(input), 'http://panel.local').pathname === `/api/v1/conversations/${conversationId}/messages`
        && init?.method === 'POST');
    expect(sendRequests()).toHaveLength(0);

    const atLimit = '😀'.repeat(4096);
    fireEvent.change(composer, { target: { value: atLimit } });
    expect(composer).toHaveValue(atLimit);
    expect(screen.getByText('4096 / 4096 puntos · 16384 / 16384 bytes UTF-8')).toBeInTheDocument();
    expect(sendButton).toBeEnabled();

    await user.click(sendButton);
    await waitFor(() => expect(sendRequests()).toHaveLength(1));
    expect(JSON.parse(String(sendRequests()[0][1]?.body))).toMatchObject({ text: atLimit });
  });

  it('loads a real conversation, opens its URL and renders authorized history without provider IDs', async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    renderApp();

    expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeInTheDocument();
    const conversationLink = await screen.findByRole('link', { name: /Ana Pérez, WhatsApp, 2 sin leer/ });
    expect(conversationLink).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No leídas' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(conversationLink);
    expect(await screen.findByText('¿En qué puedo ayudarte?')).toBeInTheDocument();
    expect(window.location.pathname).toBe(`/inbox/${conversationId}`);
    expect(screen.getAllByText('Ana Pérez').length).toBeGreaterThan(0);
    expect(screen.getByText('Conectado')).toBeInTheDocument();
    expect(screen.getByText(/Captura observada desde/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('private-provider-id-must-not-render');
    expect(fetchMock.mock.calls.some(([, init]) => init?.credentials === 'same-origin')).toBe(true);
    await waitFor(() => {
      const readRequest = fetchMock.mock.calls.find(([input]) => new URL(String(input), 'http://panel.local').pathname.endsWith('/read'));
      expect(readRequest?.[1]?.method).toBe('POST');
      expect(JSON.parse(String(readRequest?.[1]?.body)).throughInboundSeq).toBe('1');
      expect(document.querySelector('.unread-count')).toBeNull();
    });
  });

  it('shows referenced WhatsApp assistance and copies the draft without sending it', async () => {
    const fetchMock = installApiMock({ assistant: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    expect(await screen.findByText('¿En qué puedo ayudarte?')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Preparar resumen y borrador' }));
    const panel = await screen.findByRole('region', { name: 'Resumen y borrador de asistencia' });
    expect(within(panel).getByText('Consulta disponibilidad para el viernes.')).toBeInTheDocument();
    expect(within(panel).getByText('Sí, tenemos disponibilidad para el viernes. ¿Qué horario te acomoda?')).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Borrador de respuesta' })).toBeInTheDocument();
    expect(screen.getByText(/se enviará al Brain y proveedor configurados/)).toBeInTheDocument();

    const request = fetchMock.mock.calls.find(([input]) =>
      new URL(String(input), 'http://panel.local').pathname === `/api/v1/conversations/${conversationId}/assistance`);
    expect(request?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ expectedContextVersion: '1', expectedSnapshot: snapshot });
    await user.click(within(panel).getByRole('button', { name: 'Usar borrador en el compositor' }));
    expect(screen.getByRole('textbox', { name: 'Escribir mensaje' })).toHaveValue(
      'Sí, tenemos disponibilidad para el viernes. ¿Qué horario te acomoda?');
    await user.click(within(panel).getAllByRole('button', { name: /Cliente/ })[0]);
    expect(document.activeElement).toHaveAttribute('id', `thread-message-${latestMessage.id}`);
    expect(fetchMock.mock.calls.some(([input, init]) =>
      new URL(String(input), 'http://panel.local').pathname === `/api/v1/conversations/${conversationId}/messages`
        && init?.method === 'POST')).toBe(false);
  });

  it('loads older history when an assistance citation is outside the visible message pages', async () => {
    const fetchMock = installApiMock({ assistant: true, assistantOlderReference: true, pagination: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    expect(await screen.findByText('¿En qué puedo ayudarte?')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Preparar resumen y borrador' }));
    const panel = await screen.findByRole('region', { name: 'Resumen y borrador de asistencia' });
    expect(within(panel).getByText('Consulta disponibilidad para el viernes.')).toBeInTheDocument();
    expect(screen.queryByText('Hola, tengo una pregunta.')).not.toBeInTheDocument();

    await user.click(within(panel).getAllByRole('button', { name: /Cliente/ })[0]);
    expect(await screen.findByText('Hola, tengo una pregunta.')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute('id', `thread-message-${olderMessage.id}`);
    });
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === `/api/v1/conversations/${conversationId}/messages`
        && url.searchParams.get('cursor') === 'opaque-older-page-cursor';
    })).toBe(true);
  });

  it('searches messages in the selected conversation and renders snippets as plain text', async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = renderApp(`/inbox/${conversationId}`);

    await user.click(await screen.findByRole('button', { name: 'Buscar en el chat' }));
    const searchInput = screen.getByPlaceholderText('Buscar palabras en este chat');
    await user.type(searchInput, 'pedido');
    expect(await screen.findByText('<mark>pedido</mark> confirmado')).toBeInTheDocument();
    expect(container.querySelector('mark')).toBeNull();
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([input]) => {
        const url = new URL(String(input), 'http://panel.local');
        return url.pathname === `/api/v1/conversations/${conversationId}/search`;
      });
      expect(request).toBeDefined();
      expect(new URL(String(request?.[0]), 'http://panel.local').searchParams.get('query')).toBe('pedido');
    });
  });

  it('sends unread and contact search filters to the API', async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    renderApp();

    await user.click(await screen.findByRole('button', { name: 'No leídas' }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('unreadOnly') === 'true')).toBe(true);
    });

    await user.type(screen.getByRole('searchbox', { name: 'Buscar conversaciones por contacto' }), 'Ana');
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('search') === 'Ana')).toBe(true);
    }, { timeout: 2000 });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Canal' }), 'telegram');
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('channel') === 'telegram')).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: 'Abiertas' }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('lifecycle') === 'open')).toBe(true);
    });
  });

  it('paginates the conversation list with the server cursor', async () => {
    const fetchMock = installApiMock({ listPagination: true });
    const user = userEvent.setup();
    renderApp();

    await screen.findByRole('link', { name: /Ana Pérez/ });
    await user.click(screen.getByRole('button', { name: 'Cargar más conversaciones' }));
    expect(await screen.findByRole('link', { name: /Lucía Ruiz/ })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('cursor') === 'opaque-conversation-cursor')).toBe(true);
  });

  it('reloads the first page when a list cursor expires', async () => {
    const fetchMock = installApiMock({ cursorExpired: true });
    const user = userEvent.setup();
    renderApp();

    await screen.findByRole('link', { name: /Ana Pérez/ });
    await user.click(screen.getByRole('button', { name: 'Cargar más conversaciones' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La bandeja cambió mientras se leía');
    await user.click(screen.getByRole('button', { name: 'Actualizar lista' }));
    await waitFor(() => {
      const firstPageRequests = fetchMock.mock.calls.filter(([input]) => {
        const url = new URL(String(input), 'http://panel.local');
        return url.pathname === '/api/v1/conversations' && !url.searchParams.has('cursor');
      });
      expect(firstPageRequests.length).toBeGreaterThan(1);
    });
  });

  it('loads older pages in chronological order and preserves the selected chat', async () => {
    const fetchMock = installApiMock({ pagination: true });
    const user = userEvent.setup();
    renderApp(`/inbox/${conversationId}`);

    await screen.findByText('¿En qué puedo ayudarte?');
    await user.click(screen.getByRole('button', { name: 'Cargar mensajes anteriores' }));
    const log = await screen.findByRole('log', { name: 'Mensajes del chat' });
    await within(log).findByText('Hola, tengo una pregunta.');
    const text = log.textContent || '';
    expect(text.indexOf('Hola, tengo una pregunta.')).toBeLessThan(text.indexOf('¿En qué puedo ayudarte?'));
    expect(fetchMock.mock.calls.some(([input]) => new URL(String(input), 'http://panel.local').searchParams.get('cursor') === 'opaque-older-page-cursor')).toBe(true);
  });

  it('renders a safe media marker when the underlying attachment is not stored', async () => {
    installApiMock({ media: true });
    renderApp(`/inbox/${conversationId}`);

    expect(await screen.findByText('Audio recibido · transcripción pendiente')).toBeInTheDocument();
  });

  it('renders the authenticated attachment download link when bytes are available', async () => {
    installApiMock({ media: true, mediaAvailable: true });
    renderApp(`/inbox/${conversationId}`);

    const download = await screen.findByRole('link', { name: 'Descargar Audio' });
    expect(download).toHaveAttribute('href', '/api/v1/attachments/00000000-0000-4000-8000-000000000001');
  });

  it('shows a genuine empty state when the API has no conversations', async () => {
    installApiMock({ empty: true });
    renderApp();
    expect(await screen.findByText('Aún no hay conversaciones')).toBeInTheDocument();
  });

  it('shows a retryable error when the conversations service is unavailable', async () => {
    installApiMock({ listError: true });
    renderApp();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las conversaciones');
    expect(screen.getByRole('button', { name: 'Volver a intentar' })).toBeInTheDocument();
  });

  it('streams new messages without reloading older pages, preserves a scrolled thread and deduplicates replay', async () => {
    const fetchMock = installApiMock();
    const fallback = fetchMock.getMockImplementation();
    expect(fallback).toBeDefined();
    let includeLiveMessage = false;
    let includeNextLiveMessage = false;
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://panel.local');
      if (includeLiveMessage && url.pathname === `/api/v1/conversations/${conversationId}/messages`) {
        return jsonResponse({ items: [latestMessage, liveMessage, ...(includeNextLiveMessage ? [nextLiveMessage] : [])], nextCursor: null, snapshot });
      }
      return fallback!(input, init);
    });
    const sources = installEventSourceMock();
    renderApp(`/inbox/${conversationId}`);

    const log = await screen.findByRole('log', { name: 'Mensajes del chat' });
    expect(await within(log).findByText('¿En qué puedo ayudarte?')).toBeInTheDocument();
    const history = document.querySelector('.message-history') as HTMLDivElement;
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(history, 'clientHeight', { configurable: true, value: 300 });
    history.scrollTop = 200;
    fireEvent.scroll(history);

    const source = sources[0];
    expect(source.url).toBe('/api/v1/events');
    act(() => source.open());
    expect(await screen.findByText('En vivo')).toBeInTheDocument();

    includeLiveMessage = true;
    const eventId = `${snapshot.dataEpoch}:3`;
    const event = streamEvent('message.created', {
      conversationId,
      messageId: liveMessage.id,
      aggregateVersion: '3'
    }, '3');
    act(() => source.dispatch('message.created', event, eventId));

    expect(await screen.findByText('Mensaje nuevo en vivo')).toBeInTheDocument();
    expect(screen.getByText('1 mensaje nuevo')).toBeInTheDocument();
    expect(history.scrollTop).toBe(200);
    expect(within(log).getAllByText('¿En qué puedo ayudarte?')).toHaveLength(1);

    act(() => source.disconnect());
    expect(screen.getByText('Reconectando…')).toBeInTheDocument();
    act(() => source.open());
    expect(screen.getByText('En vivo')).toBeInTheDocument();

    // Age the original event beyond the old 1,000-ID dedupe window. Replaying
    // its cursor must still be ignored and must not refetch the selected thread.
    act(() => {
      for (let seq = 4; seq <= 1004; seq += 1) {
        source.dispatch('channel.updated', streamEvent('channel.updated', { accountId }, String(seq)), `${snapshot.dataEpoch}:${seq}`);
      }
    });
    await new Promise(resolve => window.setTimeout(resolve, 150));
    const messageRequestCount = () => fetchMock.mock.calls.filter(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === `/api/v1/conversations/${conversationId}/messages`;
    }).length;
    const messageRequestsBeforeDuplicate = messageRequestCount();
    act(() => source.dispatch('message.created', event, eventId));
    await new Promise(resolve => window.setTimeout(resolve, 150));
    expect(messageRequestCount()).toBe(messageRequestsBeforeDuplicate);
    expect(screen.getByText('1 mensaje nuevo')).toBeInTheDocument();
    expect(within(log).getAllByText('Mensaje nuevo en vivo')).toHaveLength(1);
    expect(within(log).getAllByText('¿En qué puedo ayudarte?')).toHaveLength(1);

    includeNextLiveMessage = true;
    const nextEvent = streamEvent('message.created', {
      conversationId,
      messageId: nextLiveMessage.id,
      aggregateVersion: '1005'
    }, '1005');
    act(() => source.dispatch('message.created', nextEvent, `${snapshot.dataEpoch}:1005`));
    expect(await screen.findByText('Mensaje válido después del replay')).toBeInTheDocument();
    expect(screen.getByText('2 mensajes nuevos')).toBeInTheDocument();
    expect(within(log).getAllByText('Mensaje nuevo en vivo')).toHaveLength(1);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Ver mensajes recientes' }));
    expect(history.scrollTop).toBe(1200);
    expect(screen.queryByText('1 mensaje nuevo')).not.toBeInTheDocument();
  });

  it('recovers every replayed message across pages before the cached history anchor', async () => {
    const fetchMock = installApiMock();
    const fallback = fetchMock.getMockImplementation();
    expect(fallback).toBeDefined();
    let includeReplay = false;
    const replayMessages = Array.from({ length: 51 }, (_, index) => ({
      ...message(
        '90000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
        'Mensaje recuperado ' + String(index + 1),
        new Date(Date.parse(timestamp) + (index + 1) * 1000).toISOString()
      ),
      inboundSeq: String(index + 2)
    }));
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://panel.local');
      if (includeReplay && url.pathname === '/api/v1/conversations/' + conversationId + '/messages') {
        if (url.searchParams.get('cursor') === 'replay-page-2') {
          return jsonResponse({ items: [replayMessages[0], latestMessage], nextCursor: null, snapshot });
        }
        return jsonResponse({ items: replayMessages.slice(1), nextCursor: 'replay-page-2', snapshot });
      }
      return fallback!(input, init);
    });
    const sources = installEventSourceMock();
    renderApp('/inbox/' + conversationId);

    const log = await screen.findByRole('log', { name: 'Mensajes del chat' });
    await within(log).findByText('¿En qué puedo ayudarte?');
    const history = document.querySelector('.message-history') as HTMLDivElement;
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(history, 'clientHeight', { configurable: true, value: 300 });
    history.scrollTop = 200;
    fireEvent.scroll(history);

    const source = sources[0];
    act(() => source.open());
    await screen.findByText('En vivo');
    includeReplay = true;
    act(() => {
      replayMessages.forEach((entry, index) => {
        source.dispatch('message.created', streamEvent('message.created', {
          conversationId,
          messageId: entry.id,
          aggregateVersion: String(index + 3)
        }, String(index + 3)), snapshot.dataEpoch + ':' + String(index + 3));
      });
    });

    await waitFor(() => expect(within(log).getAllByText(/Mensaje recuperado/)).toHaveLength(51));
    expect(screen.getByText('51 mensajes nuevos')).toBeInTheDocument();
    expect(history.scrollTop).toBe(200);
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname.endsWith('/messages') && url.searchParams.get('cursor') === 'replay-page-2';
    })).toBe(true);
  });

  it('runs another message refresh when an event arrives during an in-flight fetch', async () => {
    const fetchMock = installApiMock();
    const fallback = fetchMock.getMockImplementation();
    expect(fallback).toBeDefined();
    const secondLiveMessage = {
      ...message('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Mensaje recibido durante la actualización', '2026-10-20T12:02:00.000Z'),
      inboundSeq: '3'
    };
    let includeReplay = false;
    let liveResponses = 0;
    let signalFirstFetchStarted!: () => void;
    const firstFetchStarted = new Promise<void>(resolve => { signalFirstFetchStarted = resolve; });
    let releaseFirstFetch!: () => void;
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://panel.local');
      if (includeReplay && url.pathname === '/api/v1/conversations/' + conversationId + '/messages') {
        liveResponses += 1;
        if (liveResponses === 1) {
          const waitForRelease = new Promise<void>(resolve => { releaseFirstFetch = resolve; });
          signalFirstFetchStarted();
          await waitForRelease;
          return jsonResponse({ items: [latestMessage, liveMessage], nextCursor: null, snapshot });
        }
        return jsonResponse({ items: [latestMessage, liveMessage, secondLiveMessage], nextCursor: null, snapshot });
      }
      return fallback!(input, init);
    });
    const sources = installEventSourceMock();
    renderApp('/inbox/' + conversationId);
    await screen.findByText('¿En qué puedo ayudarte?');
    const history = document.querySelector('.message-history') as HTMLDivElement;
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(history, 'clientHeight', { configurable: true, value: 300 });
    history.scrollTop = 200;
    fireEvent.scroll(history);

    const source = sources[0];
    act(() => source.open());
    await screen.findByText('En vivo');
    includeReplay = true;
    act(() => source.dispatch('message.created', streamEvent('message.created', {
      conversationId,
      messageId: liveMessage.id,
      aggregateVersion: '3'
    }, '3'), snapshot.dataEpoch + ':3'));
    await firstFetchStarted;

    act(() => source.dispatch('message.created', streamEvent('message.created', {
      conversationId,
      messageId: secondLiveMessage.id,
      aggregateVersion: '4'
    }, '4'), snapshot.dataEpoch + ':4'));
    await new Promise(resolve => window.setTimeout(resolve, 140));
    releaseFirstFetch();

    expect(await screen.findByText('Mensaje recibido durante la actualización')).toBeInTheDocument();
    expect(liveResponses).toBeGreaterThan(1);
    expect(screen.getByText('2 mensajes nuevos')).toBeInTheDocument();
  });

  it('resets paginated snapshots when the stream reports that its cursor needs resynchronization', async () => {
    const fetchMock = installApiMock({ pagination: true, listPagination: true });
    const sources = installEventSourceMock();
    renderApp(`/inbox/${conversationId}`);
    await screen.findByText('¿En qué puedo ayudarte?');

    const source = sources[0];
    act(() => source.open());
    await screen.findByText('En vivo');
    const before = fetchMock.mock.calls.filter(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/conversations' && !url.searchParams.has('cursor');
    }).length;

    act(() => source.dispatch('resync.required', streamEvent('resync.required', { reason: 'cursor_expired' }, '4'), `${snapshot.dataEpoch}:4`));
    await waitFor(() => {
      const firstPageRequests = fetchMock.mock.calls.filter(([input]) => {
        const url = new URL(String(input), 'http://panel.local');
        return url.pathname === '/api/v1/conversations' && !url.searchParams.has('cursor');
      });
      expect(firstPageRequests.length).toBeGreaterThan(before);
    });

    const newEpoch = '55555555-5555-4555-8555-555555555555';
    const epochResync = {
      ...streamEvent('resync.required', { reason: 'epoch_changed' }, '1'),
      cursor: { dataEpoch: newEpoch, seq: '1' }
    };
    act(() => source.dispatch('resync.required', epochResync, `${newEpoch}:1`));
    await new Promise(resolve => window.setTimeout(resolve, 150));
    const messageRequestCount = () => fetchMock.mock.calls.filter(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === `/api/v1/conversations/${conversationId}/messages`;
    }).length;
    const afterResyncMessageRequests = messageRequestCount();

    act(() => source.dispatch('message.created', streamEvent('message.created', {
      conversationId, messageId: liveMessage.id, aggregateVersion: '4'
    }, '4'), `${snapshot.dataEpoch}:4`));
    await new Promise(resolve => window.setTimeout(resolve, 150));
    expect(messageRequestCount()).toBe(afterResyncMessageRequests);
    expect(screen.queryByText('1 mensaje nuevo')).not.toBeInTheDocument();

    const newEpochMessage = {
      ...streamEvent('message.created', { conversationId, messageId: liveMessage.id, aggregateVersion: '2' }, '2'),
      cursor: { dataEpoch: newEpoch, seq: '2' }
    };
    act(() => source.dispatch('message.created', newEpochMessage, `${newEpoch}:2`));
    expect(await screen.findByText('1 mensaje nuevo')).toBeInTheDocument();
  });

  it('keeps section navigation and the skip-to-content link keyboard accessible', async () => {
    const user = userEvent.setup();
    renderApp('/inbox/contacts');
    expect(screen.getByRole('link', { name: 'Contactos' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Contactos' })).toBeInTheDocument();

    await user.tab();
    expect(screen.getByRole('link', { name: 'Saltar al contenido' })).toHaveFocus();
  });

  it('shows the exact UTC summary period, archived metrics and channel breakdown', async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    renderApp('/inbox/summary');

    expect(await screen.findByRole('heading', { name: 'Resumen' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Periodo del resumen')).toHaveValue('7');
    await screen.findByText('Entradas archivadas');
    const entriesCard = screen.getByText('Entradas archivadas').closest('article');
    const conversationsCard = screen.getByText('Conversaciones con entradas').closest('article');
    const aiCard = screen.getByText('Respuestas IA aceptadas').closest('article');
    const humanCard = screen.getByText('Respuestas humanas aceptadas').closest('article');
    expect(within(entriesCard!).getByText('4')).toBeInTheDocument();
    expect(within(conversationsCard!).getByText('2')).toBeInTheDocument();
    expect(within(aiCard!).getByText('1')).toBeInTheDocument();
    expect(within(humanCard!).getByText('1')).toBeInTheDocument();
    const whatsapp = screen.getByRole('row', { name: /WhatsApp/ });
    const telegramRow = screen.getByRole('row', { name: /Telegram/ });
    expect(within(whatsapp).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['3', '1', '1', '0']);
    expect(within(telegramRow).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['1', '1', '0', '1']);
    expect(screen.getByText(/entrada archivada más antigua disponible/)).toBeInTheDocument();
    const summaryRequest = fetchMock.mock.calls.find(([input]) => new URL(String(input), 'http://panel.local').pathname === '/api/v1/summary');
    const requestUrl = new URL(String(summaryRequest?.[0]), 'http://panel.local');
    expect(Date.parse(requestUrl.searchParams.get('to') || '') - Date.parse(requestUrl.searchParams.get('from') || '')).toBe(7 * 24 * 60 * 60 * 1000);
    expect(summaryRequest?.[1]?.credentials).toBe('same-origin');

    await user.selectOptions(screen.getByLabelText('Periodo del resumen'), '30');
    await waitFor(() => {
      const thirtyDayRequest = fetchMock.mock.calls.find(([input]) => {
        const url = new URL(String(input), 'http://panel.local');
        return url.pathname === '/api/v1/summary'
          && Date.parse(url.searchParams.get('to') || '') - Date.parse(url.searchParams.get('from') || '') === 30 * 24 * 60 * 60 * 1000;
      });
      expect(thirtyDayRequest).toBeDefined();
    });
  });
});
