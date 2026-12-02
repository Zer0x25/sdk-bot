import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@sdk-bot/contracts';
import App, { createAppQueryClient } from './App';

type Account = Contract<'Account'>;
type Conversation = Contract<'Conversation'>;
type Message = Contract<'Message'>;

const operatorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const accountId = '33333333-3333-4333-8333-333333333333';
const firstId = '11111111-1111-4111-8111-111111111111';
const secondId = '77777777-7777-4777-8777-777777777777';
const timestamp = '2026-10-20T12:00:00.000Z';
const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
const channelCapabilities = { attachments: true, deliveryReceipt: true, edit: true, historySync: true,
  readReceipt: true, reply: true };

const account: Account = { id: accountId, channel: 'whatsapp', displayName: 'Cuenta simulada',
  status: 'connected', capabilities: channelCapabilities };

function conversation(id: string, contactId: string, displayName: string): Conversation {
  return {
    id,
    accountId,
    contactId,
    canonicalIdentityId: contactId,
    aggregateVersion: '2',
    control: {
      accessPolicy: 'allowed',
      automationMode: 'human',
      contextVersion: '1',
      controlVersion: '7',
      handoffReason: 'customer_request',
      lifecycle: 'open',
      ownerId: operatorId,
      profileKey: null,
      requiresReview: false,
      reviewReasons: [],
      status: 'confirmed',
      takenAt: timestamp
    },
    displayName,
    historyCoverage: { kind: 'capturing_since', capturingSince: timestamp },
    lastActivityAt: timestamp,
    requiresReview: false,
    unreadCount: 0
  };
}

const firstConversation = conversation(firstId, '22222222-2222-4222-8222-222222222222', 'Ana Pérez');
const secondConversation = conversation(secondId, '88888888-8888-4888-8888-888888888888', 'Lucía Ruiz');

function inboundMessage(conversationId: string, id: string, text: string): Message {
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
    ingestedAt: timestamp,
    occurredAt: timestamp,
    providerMessageId: `simulated-provider-${id}`,
    replyToId: null,
    source: 'live'
  };
}

const firstMessage = inboundMessage(firstId, '55555555-5555-4555-8555-555555555555', 'Consulta de Ana');
const secondMessage = inboundMessage(secondId, '66666666-6666-4666-8666-666666666666', 'Consulta de Lucía');

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

type SendMode = 'slow-confirmation' | 'lost-response';

function installTransport(options: { capabilities?: string[]; sendMode?: SendMode } = {}) {
  const sentRequests: Array<{ conversationId: string; body: { text: string; clientMessageId: string; expectedVersion: string } }> = [];
  const simulatedProviderAcceptances: Array<{ conversationId: string; text: string; clientMessageId: string }> = [];
  let releaseSlowResponse: ((response: Response) => void) | undefined;
  let slowResponse: Promise<Response> | undefined;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    if (url.pathname === '/api/v1/session') {
      return jsonResponse({
        actor: { id: operatorId, displayName: 'Operador de prueba', capabilities: options.capabilities
          ?? ['conversations:read', 'messages:send'] },
        policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
        snapshot
      });
    }
    if (url.pathname === '/api/v1/accounts') return jsonResponse({ items: [account] });
    if (url.pathname === '/api/v1/conversations') {
      return jsonResponse({ items: [firstConversation, secondConversation], nextCursor: null, snapshot });
    }

    const match = url.pathname.match(/^\/api\/v1\/conversations\/([^/]+)(?:\/(.*))?$/);
    if (match) {
      const conversationId = decodeURIComponent(match[1]);
      const route = match[2] ?? '';
      const selected = conversationId === firstId ? firstConversation : secondConversation;

      if (!route) return jsonResponse({ conversation: selected, channelCapabilities, snapshot });
      if (route === 'messages' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { text: string; clientMessageId: string; expectedVersion: string };
        sentRequests.push({ conversationId, body });
        simulatedProviderAcceptances.push({ conversationId, text: body.text, clientMessageId: body.clientMessageId });
        if (options.sendMode === 'slow-confirmation') {
          slowResponse ??= new Promise<Response>(resolve => { releaseSlowResponse = resolve; });
          return slowResponse;
        }
        if (options.sendMode === 'lost-response') {
          // Model provider acceptance followed by a dropped HTTP response.
          throw new TypeError('simulated response lost after provider acceptance');
        }
        return jsonResponse({ accepted: true }, 202);
      }
      if (route === 'messages') {
        const items = conversationId === firstId ? [firstMessage] : [secondMessage];
        return jsonResponse({ items, nextCursor: null, snapshot });
      }
      if (route === 'read') return jsonResponse({ throughInboundSeq: '1' });
      if (route.startsWith('outbound-reconciliations')) {
        const acceptance = simulatedProviderAcceptances.find(item => item.conversationId === conversationId);
        return jsonResponse({ items: options.sendMode === 'lost-response' && acceptance ? [{
          id: '99999999-9999-4999-8999-999999999999',
          conversationId,
          channel: 'whatsapp',
          source: 'human',
          text: acceptance.text,
          clientMessageId: acceptance.clientMessageId,
          createdAt: timestamp,
          sendingAt: timestamp,
          updatedAt: timestamp,
          errorCode: 'PROCESS_RESTARTED_DURING_SEND'
        }] : [], nextCursor: null });
      }
      if (route === 'search') return jsonResponse({ items: [], nextCursor: null, snapshot });
    }
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, sentRequests, simulatedProviderAcceptances,
    releaseSlowResponse: (response: Response) => releaseSlowResponse?.(response) };
}

function renderApp(path = `/inbox/${firstId}`) {
  window.history.replaceState({}, '', path);
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', `/inbox/${firstId}`);
});

describe('integrated inbox operator send with a simulated transport', () => {
  it('keeps a slow confirmation tied to its conversation while the operator changes chats', async () => {
    const transport = installTransport({ sendMode: 'slow-confirmation' });
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Consulta de Ana');
    await user.type(screen.getByRole('textbox', { name: 'Escribir mensaje' }), 'Respuesta lenta de Ana');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));

    expect(await screen.findByText('Guardando y enviando…')).toBeInTheDocument();
    expect(transport.sentRequests).toHaveLength(1);
    expect(transport.sentRequests[0]).toMatchObject({
      conversationId: firstId,
      body: { text: 'Respuesta lenta de Ana', expectedVersion: '7' }
    });
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();

    await user.click(await screen.findByRole('link', { name: /Lucía Ruiz/ }));
    await screen.findByText('Consulta de Lucía');
    const secondComposer = screen.getByRole('textbox', { name: 'Escribir mensaje' });
    expect(secondComposer).toBeEnabled();
    await user.type(secondComposer, 'Borrador de Lucía');
    expect(screen.queryByText('Guardando y enviando…')).not.toBeInTheDocument();
    expect(screen.queryByText('Respuesta lenta de Ana')).not.toBeInTheDocument();

    await act(async () => {
      transport.releaseSlowResponse(jsonResponse({ accepted: true }, 202));
      await Promise.resolve();
    });
    expect(screen.queryByText('Respuesta lenta de Ana')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Escribir mensaje' })).toHaveValue('Borrador de Lucía');
    expect(transport.sentRequests).toHaveLength(1);

    await user.click(await screen.findByRole('link', { name: /Ana Pérez/ }));
    expect(await screen.findByText('Respuesta lenta de Ana')).toBeInTheDocument();
    expect(screen.getAllByText('Respuesta lenta de Ana')).toHaveLength(1);
    expect(transport.simulatedProviderAcceptances).toHaveLength(1);
  });

  it('keeps a response-lost delivery uncertain across chat changes and never resends automatically', async () => {
    const transport = installTransport({ sendMode: 'lost-response' });
    const user = userEvent.setup();
    renderApp();

    await screen.findByText('Consulta de Ana');
    await user.type(screen.getByRole('textbox', { name: 'Escribir mensaje' }), 'Respuesta aceptada sin ACK');
    await user.click(screen.getByRole('button', { name: 'Enviar mensaje' }));

    expect(await screen.findByText(/Entrega sin confirmar\. Revisa el chat/)).toBeInTheDocument();
    expect(transport.sentRequests).toHaveLength(1);
    expect(transport.simulatedProviderAcceptances).toHaveLength(1);

    await user.click(await screen.findByRole('link', { name: /Lucía Ruiz/ }));
    await screen.findByText('Consulta de Lucía');
    expect(screen.queryByText(/Entrega sin confirmar\. Revisa el chat/)).not.toBeInTheDocument();

    await user.click(await screen.findByRole('link', { name: /Ana Pérez/ }));
    expect(await screen.findByText(/Entrega sin confirmar\. Revisa el chat/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();
    await user.click(await screen.findByRole('button', { name: 'Conciliar antes de enviar otra vez' }));
    const reconciliationPanel = await screen.findByRole('region', { name: 'Conciliar entregas inciertas' });
    expect(within(reconciliationPanel).getByText('Respuesta aceptada sin ACK')).toBeInTheDocument();
    expect(screen.getAllByText('Respuesta aceptada sin ACK')).toHaveLength(2);
    expect(transport.sentRequests).toHaveLength(1);
    expect(transport.simulatedProviderAcceptances).toHaveLength(1);
  });

  it('blocks the composer and sends no request when the session lacks messages:send', async () => {
    const transport = installTransport({ capabilities: ['conversations:read'] });
    renderApp();

    const composer = await screen.findByRole('textbox', { name: 'Escribir mensaje' });
    expect(composer).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar mensaje' })).toBeDisabled();
    expect(transport.sentRequests).toHaveLength(0);
    expect(transport.simulatedProviderAcceptances).toHaveLength(0);
  });
});
