import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { memo, useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InboxPage } from './InboxPage';
import * as api from './api';

const listRenderSpy = vi.fn();
const threadRenderSpy = vi.fn();

vi.mock('./ConversationList', () => ({
  ConversationList: memo(function ConversationListMock(_props: any) {
    listRenderSpy();
    return <div data-testid="conversation-list">list</div>;
  }),
}));
vi.mock('./ConversationThread', () => ({
  ConversationThread: memo(function ConversationThreadMock(props: any) {
    threadRenderSpy();
    return (
      <div data-testid="conversation-thread">
        <textarea
          aria-label="Escribir mensaje"
          value={props.draft ?? ''}
          onChange={e => props.onDraftChange?.(e.target.value)}
        />
      </div>
    );
  }),
}));
vi.mock('./ConversationDetails', () => ({ ConversationDetails: () => null }));
vi.mock('./api', () => ({
  getSession: vi.fn().mockResolvedValue({
    actor: { id: 'a1', capabilities: ['conversations:read','conversations:write','control:write','control:override'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '11111111-1111-4111-8111-111111111111', seq: '1' },
  }),
  getConversations: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  getConversation: vi.fn().mockResolvedValue(null),
  getMessages: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  getMessageSearch: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  getPendingResumeMessages: vi.fn().mockResolvedValue({ items: [] }),
  getOutboundReconciliations: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  getLiveStream: vi.fn().mockReturnValue({ status: 'connected', newMessageCount: 0, clearNewMessages: vi.fn() }),
  markConversationRead: vi.fn().mockResolvedValue(undefined),
  sendMessage: vi.fn().mockResolvedValue(undefined),
  takeControl: vi.fn().mockResolvedValue(undefined),
  releaseControl: vi.fn().mockResolvedValue(undefined),
  resolveConversation: vi.fn().mockResolvedValue(undefined),
  reopenConversation: vi.fn().mockResolvedValue(undefined),
  prepareAssistance: vi.fn().mockResolvedValue({ draft: 'test' }),
  reconcileOutboundIntent: vi.fn().mockResolvedValue(undefined),
  PanelApiError: class extends Error { code = ''; },
}));

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

// Harness with useState: clicking the button re-renders InboxPage with identical
// props (none). Memo children with stable props should NOT re-render.
function Harness({ client }: { client: QueryClient }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button data-testid="force-rerender" onClick={() => setTick(t => t + 1)}>rerender</button>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/inbox']}>
          <InboxPage />
        </MemoryRouter>
      </QueryClientProvider>
    </div>
  );
}

describe('U3 composer isolation', () => {
  beforeEach(() => { listRenderSpy.mockClear(); threadRenderSpy.mockClear(); vi.clearAllMocks(); });

  it('typing does not re-render ConversationList or ConversationThread', async () => {
    const client = makeClient();
    render(<Harness client={client} />);
    await waitFor(() => expect(listRenderSpy.mock.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(threadRenderSpy.mock.calls.length).toBeGreaterThan(0));
    const listAfterMount = listRenderSpy.mock.calls.length;
    const threadAfterMount = threadRenderSpy.mock.calls.length;

    const textarea = screen.getByLabelText('Escribir mensaje');
    fireEvent.change(textarea, { target: { value: 'hello' } });
    fireEvent.change(textarea, { target: { value: 'hello world' } });

    await new Promise(r => setTimeout(r, 50));
    expect(listRenderSpy.mock.calls.length).toBe(listAfterMount);
    expect(threadRenderSpy.mock.calls.length).toBe(threadAfterMount);
  });

  it('forced re-render of InboxPage does not re-render memoized children with stable props', async () => {
    const client = makeClient();
    render(<Harness client={client} />);
    await waitFor(() => expect(listRenderSpy.mock.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(threadRenderSpy.mock.calls.length).toBeGreaterThan(0));
    await act(async () => { await Promise.resolve(); });

    const listAfterMount = listRenderSpy.mock.calls.length;
    const threadAfterMount = threadRenderSpy.mock.calls.length;

    // Force a real re-render of InboxPage via harness state change.
    fireEvent.click(screen.getByTestId('force-rerender'));
    await act(async () => { await Promise.resolve(); });

    // Memo children with stable props must NOT re-render.
    expect(listRenderSpy.mock.calls.length).toBe(listAfterMount);
    expect(threadRenderSpy.mock.calls.length).toBe(threadAfterMount);
  });

  it('refetch with different data re-renders ConversationList (spy grows)', async () => {
    const client = makeClient();
    (api.getConversations as any).mockResolvedValueOnce({ items: [{
      id: '11111111-1111-4111-8111-111111111111',
      accountId: '33333333-3333-4333-8333-333333333333',
      contactId: '22222222-2222-4222-8222-222222222222',
      canonicalIdentityId: '22222222-2222-4222-8222-222222222222',
      aggregateVersion: '1',
      control: { accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1', handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null, requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null },
      displayName: 'Ana',
      historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
      lastActivityAt: '2026-10-20T12:00:00.000Z',
      requiresReview: false,
      unreadCount: 0,
    }], nextCursor: null });

    render(<Harness client={client} />);
    await waitFor(() => expect(listRenderSpy.mock.calls.length).toBeGreaterThan(0));
    await act(async () => { await Promise.resolve(); });
    const listBefore = listRenderSpy.mock.calls.length;

    // Refetch with different data (empty list) → conversations prop changes → list re-renders.
    (api.getConversations as any).mockResolvedValueOnce({ items: [], nextCursor: null });
    await act(async () => {
      await client.refetchQueries({ queryKey: ['inbox', 'conversations'] });
    });
    await waitFor(() => expect(api.getConversations).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });

    // List spy must have grown because conversations data changed.
    expect(listRenderSpy.mock.calls.length).toBeGreaterThan(listBefore);
  });
});
