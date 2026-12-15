import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@sdk-bot/contracts';
import App, { createAppQueryClient } from '../../app/App';

type Conversation = Contract<'Conversation'>;
type ContactDirectoryItem = Contract<'ContactDirectoryItem'>;
const conversationId = '11111111-1111-4111-8111-111111111111';
const accountId = '22222222-2222-4222-8222-222222222222';
const contactId = '33333333-3333-4333-8333-333333333333';
const conversation: Conversation = {
  id: conversationId,
  accountId,
  contactId,
  canonicalIdentityId: contactId,
  aggregateVersion: '2',
  control: {
    accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '3', controlVersion: '7',
    handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null,
    requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null
  },
  displayName: 'Ana Pérez',
  historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
  lastActivityAt: '2026-10-20T12:00:00.000Z',
  requiresReview: false,
  unreadCount: 0
};
const secondConversation: Conversation = {
  ...conversation,
  id: '55555555-5555-4555-8555-555555555555',
  contactId: '66666666-6666-4666-8666-666666666666',
  canonicalIdentityId: '66666666-6666-4666-8666-666666666666',
  displayName: 'Beatriz Soto'
};
const lidOnlyConversation: Conversation = {
  ...conversation,
  id: '77777777-7777-4777-8777-777777777777',
  contactId: '88888888-8888-4888-8888-888888888888',
  canonicalIdentityId: '88888888-8888-4888-8888-888888888888',
  displayName: null,
  identityFallback: { kind: 'lid', value: '272048244940855' },
  contactPhone: null
};
const agendaItem: ContactDirectoryItem = {
  id: '99999999-9999-4999-8999-999999999999',
  displayName: 'Carla Agenda',
  contactPhone: '56922222222',
  identityFallback: null,
  accessPolicy: 'ignored',
  profileKey: null,
  conversationId: null,
  requiresReview: false
};
const lidAgendaItem: ContactDirectoryItem = {
  ...agendaItem,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: null,
  contactPhone: null,
  identityFallback: { kind: 'lid', value: '272048244940802' },
  accessPolicy: 'neutral'
};
const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit
  ) {
    MockIntersectionObserver.instances.push(this);
  }

  intersect() {
    this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function installContactsApi(canWrite: boolean, paginate = false, agendaWithoutConversation = true) {
  let currentConversation = conversation;
  let currentAgenda = agendaItem;
  const provisionedConversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://panel.local');
    if (url.pathname === '/api/v1/session') {
      return jsonResponse({
        actor: { id: contactId, displayName: 'Operador', capabilities: canWrite ? ['conversations:read', 'conversations:write'] : ['conversations:read'] },
        policy: { globalMode: 'ignored_all', globalPaused: false, policyVersion: '1' }, snapshot
      });
    }
    if (url.pathname === '/api/v1/profiles') return jsonResponse({ items: [{ key: 'default', name: 'Predeterminado' }, { key: 'ventas', name: 'Ventas' }] });
    if (url.pathname === '/api/v1/accounts') return jsonResponse({ items: [{
      id: accountId, channel: 'whatsapp', displayName: 'WhatsApp', status: 'connected',
      capabilities: { attachments: true, deliveryReceipt: false, edit: false, historySync: true, readReceipt: false, reply: true }
    }] });
    if (url.pathname === `/api/v1/conversations/${conversationId}` && init?.method === 'PATCH') {
      const request = JSON.parse(String(init.body)) as { expectedVersion: string; accessPolicy?: Conversation['control']['accessPolicy']; profileKey?: string | null };
      if (!canWrite) return jsonResponse({ error: { code: 'FORBIDDEN', message: 'Sin permiso' } }, 403);
      expect(request.expectedVersion).toBe(currentConversation.control.controlVersion);
      currentConversation = {
        ...currentConversation,
        aggregateVersion: '3',
        control: {
          ...currentConversation.control,
          ...(request.accessPolicy ? { accessPolicy: request.accessPolicy } : {}),
          ...(request.profileKey !== undefined ? { profileKey: request.profileKey } : {}),
          controlVersion: '8', contextVersion: request.profileKey !== undefined ? '4' : currentConversation.control.contextVersion
        }
      };
      return jsonResponse({ conversation: currentConversation });
    }
    if ((url.pathname === `/api/v1/contacts/${agendaItem.id}`
      || url.pathname === `/api/v1/contacts/${provisionedConversationId}`) && init?.method === 'PATCH') {
      if (!canWrite) return jsonResponse({ error: { code: 'FORBIDDEN', message: 'Sin permiso' } }, 403);
      const request = JSON.parse(String(init.body)) as { accessPolicy?: string; profileKey?: string | null; accountId?: string };
      expect(request.accountId).toBe(accountId);
      const headers = init.headers as Record<string, string>;
      expect(headers['idempotency-key']).toMatch(/^panel_contact_update_/);
      currentAgenda = {
        ...currentAgenda,
        ...(request.accessPolicy ? { accessPolicy: request.accessPolicy as typeof currentAgenda.accessPolicy } : {}),
        ...(request.profileKey !== undefined ? { profileKey: request.profileKey } : {}),
        id: provisionedConversationId,
        conversationId: provisionedConversationId
      };
      return jsonResponse({ item: currentAgenda });
    }
    if (url.pathname === '/api/v1/contacts') {
      if (!agendaWithoutConversation) return jsonResponse({ items: [], nextCursor: null, snapshot });
      if (url.searchParams.get('search') === '272048244940802') {
        return jsonResponse({ items: [lidAgendaItem], nextCursor: null, snapshot });
      }
      return jsonResponse({ items: [currentAgenda], nextCursor: null, snapshot });
    }
    if (url.pathname === '/api/v1/conversations') {
      if (url.searchParams.get('search') === '272048244940855') {
        return jsonResponse({ items: [lidOnlyConversation], nextCursor: null, snapshot });
      }
      if (paginate && url.searchParams.get('cursor') === 'contacts-page-2') {
        return jsonResponse({ items: [secondConversation], nextCursor: null, snapshot });
      }
      return jsonResponse({ items: [currentConversation], nextCursor: paginate ? 'contacts-page-2' : null, snapshot });
    }
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderContacts() {
  window.history.replaceState({}, '', '/inbox/contacts');
  return render(<App queryClient={createAppQueryClient()} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  MockIntersectionObserver.instances = [];
  window.history.replaceState({}, '', '/inbox/');
});

describe('contact management', () => {
  it('updates access and profile through versioned v1 conversation writes', async () => {
    const user = userEvent.setup();
    const fetchMock = installContactsApi(true);
    renderContacts();

    expect(await screen.findByRole('heading', { name: 'Contactos' })).toBeInTheDocument();
    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Ana Pérez/ })).getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader', { name: 'Contacto' })).toHaveLength(1);
    const contactRow = screen.getByRole('row', { name: /Ana Pérez/ });
    expect(within(contactRow).getByText('WhatsApp').closest('td')).toHaveAttribute('data-label', 'Canal');
    expect(within(contactRow).getByRole('combobox', { name: 'Permiso de Ana Pérez' }).closest('td'))
      .toHaveAttribute('data-label', 'Permiso');
    expect(within(contactRow).getByRole('combobox', { name: 'Perfil IA de Ana Pérez' }).closest('td'))
      .toHaveAttribute('data-label', 'Perfil IA');
    expect(within(contactRow).getByRole('link', { name: 'Abrir chat' }).closest('td'))
      .toHaveAttribute('data-label', 'Conversación');
    expect(screen.queryByText('111@s.whatsapp.net')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Conversaciones' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Conversaciones' })).toBeVisible();
    expect(screen.getByRole('tab', { name: /Agenda sin conversación/ })).toHaveAttribute('aria-selected', 'false');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Permiso de Ana Pérez' }), 'ignored');
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) =>
      new URL(String(input), 'http://panel.local').pathname === `/api/v1/conversations/${conversationId}`
      && init?.method === 'PATCH'
      && JSON.stringify(JSON.parse(String(init.body))) === JSON.stringify({ expectedVersion: '7', accessPolicy: 'ignored' })
    )).toBe(true));

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Perfil IA de Ana Pérez' }), 'ventas');
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) =>
      new URL(String(input), 'http://panel.local').pathname === `/api/v1/conversations/${conversationId}`
      && init?.method === 'PATCH'
      && JSON.stringify(JSON.parse(String(init.body))) === JSON.stringify({ expectedVersion: '8', profileKey: 'ventas' })
    )).toBe(true));
  });

  it('shows read-only values when the session lacks conversations:write', async () => {
    installContactsApi(false);
    renderContacts();

    expect(await screen.findByRole('heading', { name: 'Contactos' })).toBeInTheDocument();
    expect(await screen.findByText('Vista de solo lectura')).toBeInTheDocument();
    expect(screen.getByText('Permitido')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Permiso de Ana Pérez' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Perfil IA de Ana Pérez' })).not.toBeInTheDocument();
  });

  it('searches contacts by phone or LID and labels unnamed identities', async () => {
    const user = userEvent.setup();
    const fetchMock = installContactsApi(false);
    renderContacts();

    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: 'Buscar contactos' });
    expect(search).toHaveAttribute('placeholder', 'Buscar por nombre, teléfono o LID');

    await user.type(search, '56912345678');
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/conversations' && url.searchParams.get('search') === '56912345678';
    })).toBe(true));

    await user.clear(search);
    await user.type(search, '272048244940855');
    expect(await screen.findByText('LID · 272048244940855')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/conversations' && url.searchParams.get('search') === '272048244940855';
    })).toBe(true);
  });

  it('hides the agenda tab when every agenda contact already has a conversation', async () => {
    installContactsApi(false, false, false);
    renderContacts();

    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Agenda sin conversación' })).not.toBeInTheDocument());
    expect(screen.queryByText('No hay contactos de agenda sin conversación.')).not.toBeInTheDocument();
  });

  it('lists agenda contacts without conversation read-only and searches the directory', async () => {
    const user = userEvent.setup();
    const fetchMock = installContactsApi(false);
    renderContacts();

    const agendaTab = await screen.findByRole('tab', { name: /Agenda sin conversación/ });
    expect(screen.getByRole('tab', { name: 'Conversaciones' })).toHaveAttribute('aria-selected', 'true');
    await user.click(agendaTab);
    expect(agendaTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: /Agenda sin conversación/ }))
      .toHaveAttribute('aria-labelledby', 'contacts-agenda-tab');
    expect(document.getElementById('contacts-conversations-panel')).toHaveAttribute('hidden');
    expect(await screen.findByText('Carla Agenda')).toBeVisible();
    const agendaRegion = screen.getByRole('region', { name: 'Lista de contactos de agenda' });
    expect(within(agendaRegion).getByText('56922222222')).toBeInTheDocument();
    expect(within(agendaRegion).getByText('Ignorado')).toBeInTheDocument();
    expect(within(agendaRegion).getByText('Por defecto')).toBeInTheDocument();
    expect(within(agendaRegion).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(agendaRegion).queryByRole('link', { name: 'Abrir chat' })).not.toBeInTheDocument();
    expect(within(agendaRegion).queryByText('56922222222@s.whatsapp.net')).not.toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Buscar contactos' }), '272048244940802');
    expect(await screen.findByText('LID · 272048244940802')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/contacts'
        && url.searchParams.get('search') === '272048244940802'
        && url.searchParams.get('soloSinConversacion') === 'true';
    })).toBe(true));
  });

  it('edits agenda contacts and provisions their archived conversation on first change', async () => {
    const user = userEvent.setup();
    const fetchMock = installContactsApi(true);
    renderContacts();

    await user.click(await screen.findByRole('tab', { name: /Agenda sin conversación/ }));
    expect(await screen.findByText('Carla Agenda')).toBeVisible();
    const agendaRegion = screen.getByRole('region', { name: 'Lista de contactos de agenda' });
    await user.selectOptions(
      within(agendaRegion).getByRole('combobox', { name: 'Permiso de Carla Agenda' }), 'allowed');
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === `/api/v1/contacts/${agendaItem.id}`
        && init?.method === 'PATCH'
        && JSON.stringify(JSON.parse(String(init.body))) === JSON.stringify({ accessPolicy: 'allowed', accountId });
    })).toBe(true));

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Perfil IA de Carla Agenda' }), 'ventas');
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/contacts/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
        && init?.method === 'PATCH'
        && JSON.stringify(JSON.parse(String(init.body))) === JSON.stringify({ profileKey: 'ventas', accountId });
    })).toBe(true));
  });

  it('moves between contact tabs with arrow keys', async () => {
    const user = userEvent.setup();
    installContactsApi(false);
    renderContacts();

    const conversationsTab = await screen.findByRole('tab', { name: 'Conversaciones' });
    conversationsTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Agenda sin conversación/ })).toHaveFocus();
    expect(screen.getByRole('tab', { name: /Agenda sin conversación/ })).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowLeft}');
    expect(conversationsTab).toHaveFocus();
    expect(conversationsTab).toHaveAttribute('aria-selected', 'true');
  });

  it('loads more contacts inside the contact list when scrolling to its end', async () => {
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const fetchMock = installContactsApi(false, true);
    renderContacts();

    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Lista de contactos' });
    await waitFor(() => expect(MockIntersectionObserver.instances.length).toBeGreaterThan(0));
    const observer = MockIntersectionObserver.instances.at(-1)!;
    expect(observer.options?.root).toBe(list);

    observer.intersect();
    expect(await screen.findByText('Beatriz Soto')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(String(input), 'http://panel.local');
      return url.pathname === '/api/v1/conversations' && url.searchParams.get('cursor') === 'contacts-page-2';
    })).toBe(true);
  });
});
