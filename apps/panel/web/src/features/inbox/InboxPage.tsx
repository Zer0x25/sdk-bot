import { usePanelSession } from '../../app/usePanelSession';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ConversationDetails } from './ConversationDetails';
import { ConversationList, type InboxFilter } from './ConversationList';
import { ConversationThread } from './ConversationThread';
import { useInboxEvents } from './useInboxEvents';
import {
  getAccounts,
  getConversation,
  getConversations,
  getPendingResumeMessages,
  getOutboundReconciliations,
  reconcileOutboundIntent,
  getOperation,
  markConversationRead,
  PanelApiError,
  releaseConversation,
  sendConversationMessage,
  getSearchMessages,
  prepareConversationAssistance,
  takeoverConversation,
  updateConversationLifecycle,
  type ControlResponse,
  getMessages,
  type Message,
  type MessageSearchHit,
  type Channel,
  type PageCursor,
  type ConversationAssistanceResponse,
  type ConversationAssistanceRequest,
  type OutboundReconciliationItem,
  type ReconcileOutboundIntentRequest
} from './api';

function asError(value: unknown) {
  return value instanceof Error ? value : new Error('No se pudo cargar el contenido.');
}

export function InboxPage() {
  const { conversationId } = useParams();
  const queryClient = useQueryClient();
  const live = useInboxEvents(conversationId);
  const readAttempt = useRef<string | null>(null);
  const activeConversationId = useRef(conversationId);
  const [isAtLatest, setIsAtLatest] = useState(true);
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [channel, setChannel] = useState<Channel | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [messageSearchInput, setMessageSearchInput] = useState('');
  const [messageSearchTerm, setMessageSearchTerm] = useState('');
  const [optimisticMessages, setOptimisticMessages] = useState<Message[]>([]);
  const [uncertainSends, setUncertainSends] = useState<Array<{
    conversationId: string; text: string; clientMessageId: string; state: 'in_progress' | 'delivery_unknown';
    onConfirmed?: () => void;
  }>>([]);
  const [pendingTakeoverId, setPendingTakeoverId] = useState<string | null>(null);
  const [controlNotice, setControlNotice] = useState<string | null>(null);
  const [releaseOptionsOpen, setReleaseOptionsOpen] = useState(false);
  const [showPendingResume, setShowPendingResume] = useState(false);
  const [reconciliationOpen, setReconciliationOpen] = useState(false);
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);

  const sessionQuery = usePanelSession();

  const pendingTakeoverQuery = useQuery({
    queryKey: ['inbox', 'operation', pendingTakeoverId],
    queryFn: ({ signal }) => getOperation(pendingTakeoverId!, signal),
    enabled: Boolean(pendingTakeoverId),
    refetchInterval: query => !query.state.data || query.state.data.status === 'taking_control' ? 1000 : false
  });

  const pendingResumeQuery = useQuery({
    queryKey: ['inbox', 'pending-resume', conversationId],
    queryFn: ({ signal }) => getPendingResumeMessages(conversationId!, signal),
    enabled: Boolean(conversationId && releaseOptionsOpen && showPendingResume),
    staleTime: 0
  });

  const outboundReconciliationQuery = useInfiniteQuery({
    queryKey: ['inbox', 'outbound-reconciliations', conversationId],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getOutboundReconciliations(conversationId!, { cursor: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: Boolean(conversationId && sessionQuery.data?.actor.capabilities.includes('conversations:read')),
    staleTime: 0
  });

  const reconcileOutboundMutation = useMutation<unknown, Error,
    { conversationId: string; item: OutboundReconciliationItem; request: ReconcileOutboundIntentRequest }>({
    mutationFn: variables => reconcileOutboundIntent(variables.conversationId, variables.item.id, variables.request),
    onSuccess: (_result, variables) => {
      const clientMessageId = variables.item.clientMessageId;
      if (clientMessageId) {
        setUncertainSends(previous => previous.filter(item => item.conversationId !== variables.conversationId
          || item.clientMessageId !== clientMessageId));
        setOptimisticMessages(previous => previous.filter(message => message.conversationId !== variables.conversationId
          || message.clientMessageId !== clientMessageId));
      }
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inbox', 'outbound-reconciliations', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'pending-resume', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'messages', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'live-messages', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] })
      ]).catch(() => undefined);
    },
    onError: (_error, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'outbound-reconciliations', variables.conversationId] });
    }
  });

  useEffect(() => {
    activeConversationId.current = conversationId;
    setIsAtLatest(true);
    readAttempt.current = null;
    setMessageSearchInput('');
    setMessageSearchTerm('');
    setReconciliationOpen(false);
  }, [conversationId]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => setMessageSearchTerm(messageSearchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [messageSearchInput]);

  const filters = useMemo(() => ({
    search: search || undefined,
    unreadOnly: filter === 'unread' || undefined,
    lifecycle: filter === 'open' ? 'open' as const : undefined,
    channel: channel || undefined
  }), [search, filter, channel]);

  const accountsQuery = useQuery({
    queryKey: ['inbox', 'accounts'],
    queryFn: ({ signal }) => getAccounts(signal),
    staleTime: 30_000
  });

  const conversationsQuery = useInfiniteQuery({
    queryKey: ['inbox', 'conversations', filters],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getConversations({ ...filters, cursor: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 5_000
  });

  const conversationQuery = useQuery({
    queryKey: ['inbox', 'conversation', conversationId],
    queryFn: ({ signal }) => getConversation(conversationId!, signal),
    enabled: Boolean(conversationId),
    staleTime: 5_000
  });

  const messagesQuery = useInfiniteQuery({
    queryKey: ['inbox', 'messages', conversationId],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getMessages(conversationId!, { cursor: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: Boolean(conversationId),
    staleTime: 5_000
  });

  const messageSearchQuery = useInfiniteQuery({
    queryKey: ['inbox', 'message-search', conversationId, messageSearchTerm],
    initialPageParam: undefined as PageCursor | undefined,
    queryFn: ({ pageParam, signal }) => getSearchMessages(conversationId!, { query: messageSearchTerm, cursor: pageParam }, signal),
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: Boolean(conversationId && messageSearchTerm),
    staleTime: 0
  });

  const conversations = useMemo(() => conversationsQuery.data?.pages.flatMap(page => page.items) ?? [], [conversationsQuery.data]);
  const messagePages = useMemo(() => messagesQuery.data?.pages ?? [], [messagesQuery.data]);
  const messageSearchHits: MessageSearchHit[] = useMemo(() => messageSearchQuery.data?.pages.flatMap(page => page.items) ?? [], [messageSearchQuery.data]);
  const liveMessagesQuery = useQuery({
    queryKey: ['inbox', 'live-messages', conversationId],
    queryFn: ({ signal }) => getMessages(conversationId!, {}, signal),
    enabled: false
  });
  // Live refreshes only fetch the newest page; older paged history stays cached.
  const messages = useMemo(() => {
    const archivedMessages = [...messagePages].reverse().flatMap(page => page.items);
    return [...new Map([...archivedMessages, ...(liveMessagesQuery.data?.items ?? [])]
      .map(message => [message.id, message] as const)).values()]
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
  }, [messagePages, liveMessagesQuery.data]);
  const visibleMessages = useMemo(() => {
    const confirmedClientMessageIds = new Set(messages.map(message => message.clientMessageId).filter((id): id is string => Boolean(id)));
    const visibleOptimisticMessages = optimisticMessages.filter(message => message.conversationId === conversationId
      && !confirmedClientMessageIds.has(message.clientMessageId || ''));
    return [...messages, ...visibleOptimisticMessages]
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
  }, [messages, optimisticMessages, conversationId]);
  async function focusAssistanceReference(messageId: string) {
    const targetConversationId = conversationId;
    if (!targetConversationId) return;

    let pages = messagesQuery.data?.pages ?? [];
    let hasNextPage = messagesQuery.hasNextPage;
    let pagesFetched = 0;
    const hasMessage = () => pages.some(page => page.items.some(message => message.id === messageId));

    while (!hasMessage() && hasNextPage && pagesFetched < 50
      && activeConversationId.current === targetConversationId) {
      const result = await messagesQuery.fetchNextPage();
      pages = result.data?.pages ?? pages;
      hasNextPage = result.hasNextPage;
      pagesFetched += 1;
      if (result.isFetchNextPageError) break;
    }

    if (!hasMessage() || activeConversationId.current !== targetConversationId) return;
    await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    if (activeConversationId.current !== targetConversationId) return;

    const target = document.getElementById(`thread-message-${messageId}`);
    if (!target) return;
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    target.focus({ preventScroll: true });
  }
  const selectedConversation = conversationQuery.data?.conversation;
  const accounts = useMemo(() => accountsQuery.data?.items ?? [], [accountsQuery.data]);
  const selectedAccount = accounts.find(account => account.id === selectedConversation?.accountId);
  const assistanceMutation = useMutation<ConversationAssistanceResponse, Error, {
    conversationId: string;
    request: ConversationAssistanceRequest;
  }>({
    mutationFn: input => prepareConversationAssistance(input.conversationId, input.request),
    onError: (error, input) => {
      if (error instanceof PanelApiError && error.code === 'CURSOR_EXPIRED') {
        void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', input.conversationId] });
        void queryClient.invalidateQueries({ queryKey: ['inbox', 'messages', input.conversationId] });
      }
    }
  });
  const conversationError = conversationQuery.isError ? asError(conversationQuery.error) : null;
  const messageError = messagesQuery.isError
    ? asError(messagesQuery.error)
    : liveMessagesQuery.isError ? asError(liveMessagesQuery.error) : null;
  const listError = !conversationsQuery.data && conversationsQuery.isError
    ? asError(conversationsQuery.error)
    : null;
  const moreError = conversationsQuery.isFetchNextPageError ? asError(conversationsQuery.error) : null;
  const latestInboundSeq = messages.reduce<string | null>((latest, message) => {
    if (message.direction !== 'inbound' || !message.inboundSeq) return latest;
    return latest === null || BigInt(message.inboundSeq) > BigInt(latest) ? message.inboundSeq : latest;
  }, null);

  useEffect(() => {
    if (!conversationId) {
      setPendingTakeoverId(null);
      setControlNotice(null);
      return;
    }
    setPendingTakeoverId(null);
    setControlNotice(null);
    setReleaseOptionsOpen(false);
    setShowPendingResume(false);
    setSelectedPendingIds([]);
  }, [conversationId]);

  useEffect(() => {
    setSelectedPendingIds([]);
  }, [pendingResumeQuery.data?.selectionVersion]);

  useEffect(() => {
    const operation = pendingTakeoverQuery.data;
    if (!operation || operation.id !== pendingTakeoverId) return;
    if (operation.status === 'completed') {
      setPendingTakeoverId(null);
      setControlNotice(null);
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', operation.conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] });
    } else if (operation.status === 'failed') {
      setPendingTakeoverId(null);
      setControlNotice('No se pudo completar la toma de control. Actualiza la conversación.');
    }
  }, [pendingTakeoverId, pendingTakeoverQuery.data, queryClient]);

  useEffect(() => {
    if (selectedConversation?.control.status !== 'taking_control') setControlNotice(null);
  }, [selectedConversation?.control.status]);

  const readMutation = useMutation({
    mutationFn: (input: { conversationId: string; throughInboundSeq: string }) => markConversationRead(input.conversationId, input.throughInboundSeq),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', input.conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] });
    },
    onError: (_error, input) => {
      const key = `${input.conversationId}:${input.throughInboundSeq}`;
      if (readAttempt.current === key) readAttempt.current = null;
    }
  });

  function sendReadCursor() {
    if (!conversationId || !latestInboundSeq) return;
    const key = `${conversationId}:${latestInboundSeq}`;
    readAttempt.current = key;
    readMutation.mutate({ conversationId, throughInboundSeq: latestInboundSeq });
  }

  useEffect(() => {
    if (!conversationId || !selectedConversation || selectedConversation.unreadCount === 0
      || !latestInboundSeq || messagesQuery.isLoading || !isAtLatest) return;
    const key = `${conversationId}:${latestInboundSeq}`;
    if (readAttempt.current === key) return;
    sendReadCursor();
  }, [conversationId, selectedConversation?.unreadCount, latestInboundSeq, messagesQuery.isLoading, isAtLatest]);

  const readError = readMutation.isError && readMutation.variables?.conversationId === conversationId
    ? asError(readMutation.error)
    : null;

  const controlMutation = useMutation<ControlResponse, Error, {
    action: 'takeover' | 'release' | 'resolve' | 'reopen'; conversationId: string; expectedVersion: string; overrideOwner: boolean;
    resumePolicy?: 'future_only' | 'process_pending'; pendingInboundIds?: string[]; selectionVersion?: string;
  }>({
    mutationFn: async input => {
      if (input.action === 'takeover') return takeoverConversation(input.conversationId, input.expectedVersion, input.overrideOwner);
      if (input.action === 'release') return releaseConversation(input.conversationId, input.expectedVersion, {
        overrideOwner: input.overrideOwner,
        resumePolicy: input.resumePolicy,
        pendingInboundIds: input.pendingInboundIds,
        selectionVersion: input.selectionVersion
      });
      return updateConversationLifecycle(input.conversationId, input.expectedVersion, input.action === 'resolve' ? 'resolved' : 'open');
    },
    onSuccess: async result => {
      setControlNotice(null);
      setReleaseOptionsOpen(false);
      setShowPendingResume(false);
      setReconciliationOpen(false);
      setSelectedPendingIds([]);
      if ('operation' in result) {
        setPendingTakeoverId(result.operation.id);
        setControlNotice('La toma de control está esperando que terminen los envíos anteriores.');
      } else {
        const changedConversationId = result.conversation.id;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', changedConversationId] }),
          queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] })
        ]);
      }
    },
    onError: (_error, input) => {
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', input.conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] });
      if (input.action === 'release' && input.resumePolicy === 'process_pending') {
        void queryClient.invalidateQueries({ queryKey: ['inbox', 'pending-resume', input.conversationId] });
      }
    }
  });

  function runControlAction(action: 'takeover' | 'release' | 'resolve' | 'reopen', resume?: {
    policy: 'future_only' | 'process_pending'; pendingInboundIds?: string[]; selectionVersion?: string;
  }) {
    if (!conversationId || !selectedConversation) return;
    controlMutation.reset();
    controlMutation.mutate({ action, conversationId, expectedVersion: selectedConversation.control.controlVersion,
      overrideOwner: Boolean((action === 'takeover' || action === 'release')
        && selectedConversation.control.ownerId
        && selectedConversation.control.ownerId !== sessionQuery.data?.actor.id
        && sessionQuery.data?.actor.capabilities.includes('control:override')),
      ...(action === 'release' && resume ? { resumePolicy: resume.policy,
        pendingInboundIds: resume.pendingInboundIds, selectionVersion: resume.selectionVersion } : {}) });
  }

  function openReleaseOptions() {
    setControlNotice(null);
    setReleaseOptionsOpen(true);
    setShowPendingResume(false);
    setReconciliationOpen(false);
    setSelectedPendingIds([]);
  }

  function choosePendingResume() {
    setSelectedPendingIds([]);
    setShowPendingResume(true);
    void queryClient.invalidateQueries({ queryKey: ['inbox', 'pending-resume', conversationId] });
  }

  function openReconciliationPanel() {
    if (!conversationId) return;
    setReconciliationOpen(true);
    void queryClient.invalidateQueries({ queryKey: ['inbox', 'outbound-reconciliations', conversationId] });
  }

  function closeReconciliationPanel() {
    setReconciliationOpen(false);
  }

  function reconcileOutbound(item: OutboundReconciliationItem, decision: 'accepted' | 'rejected', note: string, providerMessageId?: string) {
    if (!conversationId || !note.trim()) return;
    const request: ReconcileOutboundIntentRequest = {
      state: decision,
      note: note.trim(),
      ...(decision === 'accepted' && providerMessageId ? { providerMessageId } : {})
    };
    reconcileOutboundMutation.mutate({ conversationId, item, request });
  }

  function releaseFutureOnly() {
    runControlAction('release', { policy: 'future_only' });
  }

  function releaseSelectedPending() {
    const preview = pendingResumeQuery.data;
    if (!preview || !selectedPendingIds.length || preview.uncertainOutboundCount) return;
    runControlAction('release', { policy: 'process_pending', pendingInboundIds: selectedPendingIds,
      selectionVersion: preview.selectionVersion });
  }

  const sendMutation = useMutation<Awaited<ReturnType<typeof sendConversationMessage>>, Error,
    { conversationId: string; text: string; clientMessageId: string; expectedVersion: string; handledThroughInboundSeq?: string;
      onConfirmed?: () => void }>({
    mutationFn: variables => sendConversationMessage(variables.conversationId, {
      expectedVersion: variables.expectedVersion,
      clientMessageId: variables.clientMessageId,
      text: variables.text,
      ...(variables.handledThroughInboundSeq ? { handledThroughInboundSeq: variables.handledThroughInboundSeq } : {})
    }),
    onMutate: variables => {
      const occurredAt = new Date().toISOString();
      const optimistic: Message = {
        id: variables.clientMessageId,
        conversationId: variables.conversationId,
        providerMessageId: null,
        clientMessageId: variables.clientMessageId,
        inboundSeq: null,
        direction: 'outbound',
        authorKind: 'operator',
        actorId: sessionQuery.data?.actor.id ?? null,
        content: { type: 'text', text: variables.text },
        occurredAt,
        ingestedAt: occurredAt,
        deliveryStatus: 'sending',
        replyToId: null,
        source: 'panel',
        deduplicationQuality: 'unknown'
      };
      setOptimisticMessages(previous => [...previous.filter(message => message.clientMessageId !== variables.clientMessageId), optimistic]);
    },
    onSuccess: (result, variables) => {
      if (result?.clientMessageId !== variables.clientMessageId || typeof result.messageId !== 'string' || !result.messageId) {
        setUncertainSends(previous => [...previous.filter(item => item.clientMessageId !== variables.clientMessageId
          || item.conversationId !== variables.conversationId), {
          conversationId: variables.conversationId,
          text: variables.text,
          clientMessageId: variables.clientMessageId,
          state: 'delivery_unknown',
          onConfirmed: variables.onConfirmed
        }]);
        setOptimisticMessages(previous => previous.map(message => message.clientMessageId === variables.clientMessageId
          ? { ...message, deliveryStatus: 'delivery_unknown' } : message));
        void queryClient.invalidateQueries({ queryKey: ['inbox', 'outbound-reconciliations', variables.conversationId] });
        return;
      }
      variables.onConfirmed?.();
      setUncertainSends(previous => previous.filter(item => item.clientMessageId !== variables.clientMessageId
        || item.conversationId !== variables.conversationId));
      setOptimisticMessages(previous => previous.map(message => message.clientMessageId === variables.clientMessageId
        ? { ...message, deliveryStatus: 'sent' } : message));
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inbox', 'conversation', variables.conversationId] }),
        queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] }),
        queryClient.fetchQuery({
          queryKey: ['inbox', 'live-messages', variables.conversationId],
          queryFn: () => getMessages(variables.conversationId, {}),
          staleTime: 0
        })
      ]).catch(() => undefined);
    },
    onError: (error, variables) => {
      const inProgress = error instanceof PanelApiError && error.code === 'OUTBOUND_IN_PROGRESS';
      const deliveryUnknown = error instanceof PanelApiError
        && (error.code === 'OUTBOUND_DELIVERY_UNKNOWN' || error.status === 0 || error.status >= 500);
      if (inProgress || deliveryUnknown) {
        const state = inProgress ? 'in_progress' : 'delivery_unknown';
        setUncertainSends(previous => [...previous.filter(item => item.clientMessageId !== variables.clientMessageId
          || item.conversationId !== variables.conversationId), {
          conversationId: variables.conversationId,
          text: variables.text,
          clientMessageId: variables.clientMessageId,
          state,
          onConfirmed: variables.onConfirmed
        }]);
        setOptimisticMessages(previous => previous.map(message => message.clientMessageId === variables.clientMessageId
          ? { ...message, deliveryStatus: inProgress ? 'sending' : 'delivery_unknown' } : message));
        if (deliveryUnknown) {
          void queryClient.invalidateQueries({ queryKey: ['inbox', 'outbound-reconciliations', variables.conversationId] });
        }
      } else {
        setUncertainSends(previous => previous.filter(item => item.clientMessageId !== variables.clientMessageId
          || item.conversationId !== variables.conversationId));
        setOptimisticMessages(previous => previous.filter(message => message.clientMessageId !== variables.clientMessageId));
      }
    }
  });

  useEffect(() => {
    if (!messages.length) return;
    const confirmed = new Set(messages.map(message => message.clientMessageId).filter((id): id is string => Boolean(id)));
    if (!confirmed.size) return;
    setOptimisticMessages(previous => {
      const next = previous.filter(message => !message.clientMessageId || !confirmed.has(message.clientMessageId));
      return next.length === previous.length ? previous : next;
    });
    const delivered = uncertainSends.filter(item => item.conversationId === conversationId && confirmed.has(item.clientMessageId));
    if (!delivered.length) return;
    for (const item of delivered) item.onConfirmed?.();
    setUncertainSends(previous => previous.filter(item => item.conversationId !== conversationId || !confirmed.has(item.clientMessageId)));
  }, [messages, conversationId, uncertainSends]);

  function submitMessage(text: string, clientMessageId: string = crypto.randomUUID(), retryConfirmed = false,
    onConfirmed?: () => void) {
    if (!conversationId || !selectedConversation || !text.trim()
      || sendMutation.isPending && sendMutation.variables?.conversationId === conversationId) return;
    if (uncertainSends.some(item => item.conversationId === conversationId) && !retryConfirmed) return;
    setControlNotice(null);
    sendMutation.mutate({
      conversationId,
      text,
      clientMessageId,
      expectedVersion: selectedConversation.control.controlVersion,
      onConfirmed,
      ...(latestInboundSeq && isAtLatest ? { handledThroughInboundSeq: latestInboundSeq } : {})
    });
  }

  function retryUncertainSend() {
    const uncertainSend = uncertainSends.find(item => item.conversationId === conversationId);
    if (!uncertainSend) return;
    if (uncertainSend.state !== 'in_progress') return;
    submitMessage(uncertainSend.text, uncertainSend.clientMessageId, true, uncertainSend.onConfirmed);
  }

  function prepareAssistance() {
    if (!conversationId || !selectedConversation || !conversationQuery.data) return;
    assistanceMutation.mutate({ conversationId, request: {
      expectedContextVersion: selectedConversation.control.contextVersion,
      expectedSnapshot: conversationQuery.data.snapshot
    } });
  }

  // Stable callbacks via refs: the ref always points to the latest closure,
  // but the useCallback identity never changes, so React.memo stays effective.
  const runControlActionRef = useRef(runControlAction);
  runControlActionRef.current = runControlAction;
  const submitMessageRef = useRef(submitMessage);
  submitMessageRef.current = submitMessage;
  const retryUncertainSendRef = useRef(retryUncertainSend);
  retryUncertainSendRef.current = retryUncertainSend;
  const openReleaseOptionsRef = useRef(openReleaseOptions);
  openReleaseOptionsRef.current = openReleaseOptions;
  const choosePendingResumeRef = useRef(choosePendingResume);
  choosePendingResumeRef.current = choosePendingResume;
  const openReconciliationPanelRef = useRef(openReconciliationPanel);
  openReconciliationPanelRef.current = openReconciliationPanel;
  const closeReconciliationPanelRef = useRef(closeReconciliationPanel);
  closeReconciliationPanelRef.current = closeReconciliationPanel;
  const reconcileOutboundRef = useRef(reconcileOutbound);
  reconcileOutboundRef.current = reconcileOutbound;
  const releaseFutureOnlyRef = useRef(releaseFutureOnly);
  releaseFutureOnlyRef.current = releaseFutureOnly;
  const releaseSelectedPendingRef = useRef(releaseSelectedPending);
  releaseSelectedPendingRef.current = releaseSelectedPending;

  const handleResolve = useCallback(() => runControlActionRef.current('resolve'), []);
  const handleReopen = useCallback(() => runControlActionRef.current('reopen'), []);
  const handleTakeover = useCallback(() => runControlActionRef.current('takeover'), []);
  const handleSubmitMessage = useCallback((text: string, onConfirmed: () => void) =>
    submitMessageRef.current(text, undefined, false, onConfirmed), []);
  const handleRestoreDraft = useCallback((_text: string) => {}, []);
  const handleRetryUncertainSend = useCallback(() => retryUncertainSendRef.current(), []);
  const handleOpenReleaseOptions = useCallback(() => openReleaseOptionsRef.current(), []);
  const handleChoosePendingResume = useCallback(() => choosePendingResumeRef.current(), []);
  const handleOpenReconciliations = useCallback(() => openReconciliationPanelRef.current(), []);
  const handleCloseReconciliations = useCallback(() => closeReconciliationPanelRef.current(), []);
  const handleReconcileOutbound = useCallback(
    (item: OutboundReconciliationItem, decision: 'accepted' | 'rejected', note: string, providerMessageId?: string) =>
      reconcileOutboundRef.current(item, decision, note, providerMessageId), []);
  const handleReleaseFutureOnly = useCallback(() => releaseFutureOnlyRef.current(), []);
  const handleReleaseSelectedPending = useCallback(() => releaseSelectedPendingRef.current(), []);
  const handleCancelReleaseOptions = useCallback(() => { setReleaseOptionsOpen(false); setShowPendingResume(false); setReconciliationOpen(false); setSelectedPendingIds([]); }, []);
  const handleTogglePendingResume = useCallback((messageId: string) => setSelectedPendingIds(previous => previous.includes(messageId)
    ? previous.filter(id => id !== messageId) : [...previous, messageId]), []);

  const conversationsQueryRef = useRef(conversationsQuery);
  conversationsQueryRef.current = conversationsQuery;
  const outboundReconciliationQueryRef = useRef(outboundReconciliationQuery);
  outboundReconciliationQueryRef.current = outboundReconciliationQuery;
  const moreErrorRef = useRef(moreError);
  moreErrorRef.current = moreError;

  const handleLoadMoreConversations = useCallback(() => { void conversationsQueryRef.current.fetchNextPage(); }, []);
  const handleRetryConversations = useCallback(() => { void conversationsQueryRef.current.refetch(); }, []);
  const handleRetryMoreConversations = useCallback(() => {
    if (moreErrorRef.current instanceof PanelApiError && (moreErrorRef.current.code === 'CURSOR_EXPIRED' || moreErrorRef.current.code === 'DATA_EPOCH_MISMATCH')) {
      void conversationsQueryRef.current.refetch();
    } else {
      void conversationsQueryRef.current.fetchNextPage();
    }
  }, []);
  const handleLoadMoreReconciliations = useCallback(() => { void outboundReconciliationQueryRef.current.fetchNextPage(); }, []);

  // Refs for thread props that close over changing values.
  const messagesQueryRef = useRef(messagesQuery);
  messagesQueryRef.current = messagesQuery;
  const conversationQueryRef = useRef(conversationQuery);
  conversationQueryRef.current = conversationQuery;
  const messageSearchQueryRef = useRef(messageSearchQuery);
  messageSearchQueryRef.current = messageSearchQuery;
  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const messageSearchTermRef = useRef(messageSearchTerm);
  messageSearchTermRef.current = messageSearchTerm;
  const focusAssistanceReferenceRef = useRef(focusAssistanceReference);
  focusAssistanceReferenceRef.current = focusAssistanceReference;
  const sendReadCursorRef = useRef(sendReadCursor);
  sendReadCursorRef.current = sendReadCursor;
  const prepareAssistanceRef = useRef(prepareAssistance);
  prepareAssistanceRef.current = prepareAssistance;

  const handleLoadOlder = useCallback(() => messagesQueryRef.current.fetchNextPage(), []);
  const handleFocusAssistanceReference = useCallback((id: string) => focusAssistanceReferenceRef.current(id), []);
  const handleRetryDetail = useCallback(() => { void conversationQueryRef.current.refetch(); }, []);
  const handleRetryMessages = useCallback(() => {
    void messagesQueryRef.current.refetch();
    const cid = conversationIdRef.current;
    if (cid) {
      void queryClientRef.current.fetchQuery({
        queryKey: ['inbox', 'live-messages', cid],
        queryFn: () => getMessages(cid, {}),
        staleTime: 0
      }).catch(() => undefined);
    }
  }, []);
  const handleLoadMoreMessageSearch = useCallback(() => messageSearchQueryRef.current.fetchNextPage(), []);
  const handleRetryMessageSearch = useCallback(() => {
    const error = messageSearchQueryRef.current.error;
    const cid = conversationIdRef.current;
    const term = messageSearchTermRef.current;
    if (error instanceof PanelApiError && (error.code === 'CURSOR_EXPIRED' || error.code === 'DATA_EPOCH_MISMATCH')) {
      void queryClientRef.current.resetQueries({ queryKey: ['inbox', 'message-search', cid, term] });
    } else {
      void messageSearchQueryRef.current.refetch();
    }
  }, []);
  const handleRetryRead = useCallback(() => sendReadCursorRef.current(), []);
  const handlePrepareAssistance = useCallback(() => prepareAssistanceRef.current(), []);
  const clearNewMessagesRef = useRef(live.clearNewMessages);
  clearNewMessagesRef.current = live.clearNewMessages;
  const handleMessagesSeen = useCallback(() => clearNewMessagesRef.current(), []);

  const actor = sessionQuery.data?.actor;
  const control = selectedConversation?.control;
  const canOverrideOwner = Boolean(control?.ownerId && actor && actor.id !== control.ownerId
    && actor.capabilities.includes('control:override'));
  const ownerCanAct = Boolean(!control?.ownerId || actor?.id === control.ownerId || canOverrideOwner);
  const ownerCanSend = Boolean(control?.ownerId && actor?.id === control.ownerId);
  const controlConfirmed = control?.status === 'confirmed';
  const currentControlBusy = controlMutation.isPending && controlMutation.variables?.conversationId === conversationId;
  const currentControlError = controlMutation.isError && controlMutation.variables?.conversationId === conversationId
    ? asError(controlMutation.error) : null;
  const pendingResumeError = pendingResumeQuery.isError ? asError(pendingResumeQuery.error) : null;
  const canTakeover = Boolean(actor?.capabilities.includes('control:write') && controlConfirmed
    && control?.lifecycle === 'open'
    && !selectedConversation?.requiresReview && ownerCanAct && !currentControlBusy);
  const canRelease = Boolean(actor?.capabilities.includes('control:write') && controlConfirmed
    && control?.automationMode === 'human' && ownerCanAct && !currentControlBusy);
  const canResolve = Boolean(actor?.capabilities.includes('conversations:write') && controlConfirmed
    && control?.lifecycle === 'open' && !currentControlBusy);
  const canReopen = Boolean(actor?.capabilities.includes('conversations:write') && controlConfirmed
    && control?.lifecycle === 'resolved' && !currentControlBusy);
  const canSend = Boolean(actor?.capabilities.includes('messages:send') && selectedAccount?.capabilities.reply
    && selectedAccount.status === 'connected' && controlConfirmed && control?.automationMode === 'human'
    && control.lifecycle === 'open' && control.accessPolicy !== 'ignored'
    && !selectedConversation?.requiresReview && ownerCanSend);
  const canReconcile = Boolean(actor?.capabilities.includes('conversations:read')
    && actor.capabilities.includes('messages:send') && ownerCanAct);
  const effectiveAccessAllowed = control?.accessPolicy === 'allowed'
    || control?.accessPolicy === 'neutral' && sessionQuery.data?.policy.globalMode === 'allowed_all';
  const releaseAutomationBlockers = [
    control?.accessPolicy === 'ignored' ? 'el contacto está ignorado' : null,
    control?.accessPolicy === 'neutral' && sessionQuery.data?.policy.globalMode === 'ignored_all'
      ? 'el modo global impide responder a contactos neutros' : null,
    control?.requiresReview || selectedConversation?.requiresReview ? 'la conversación requiere revisión' : null,
    sessionQuery.data?.policy.globalPaused ? 'la pausa global está activa' : null,
    control?.lifecycle === 'resolved' ? 'el chat está resuelto y necesita una entrada nueva para reabrirse' : null
  ].filter((reason): reason is string => Boolean(reason));
  const releaseAutomationWarning = releaseAutomationBlockers.length
    ? `La IA no responderá tras la devolución mientras sigan activos estos bloqueos: ${releaseAutomationBlockers.join('; ')}.`
    : null;
  const canAssist = Boolean(actor?.capabilities.includes('admin:write') && actor.capabilities.includes('conversations:read')
    && selectedAccount?.channel === 'whatsapp' && effectiveAccessAllowed && controlConfirmed
    && control?.lifecycle === 'open' && !control?.requiresReview && !selectedConversation?.requiresReview);
  const currentAssistanceBusy = assistanceMutation.isPending && assistanceMutation.variables?.conversationId === conversationId;
  const currentAssistanceError = assistanceMutation.isError && assistanceMutation.variables?.conversationId === conversationId
    ? asError(assistanceMutation.error) : null;
  const storedAssistance = assistanceMutation.data;
  const currentAssistance = storedAssistance && assistanceMutation.variables?.conversationId === conversationId
    && storedAssistance.contextVersion === selectedConversation?.control.contextVersion
    && storedAssistance.snapshot.dataEpoch === conversationQuery.data?.snapshot.dataEpoch
    && storedAssistance.snapshot.seq === conversationQuery.data?.snapshot.seq
    ? storedAssistance : undefined;
  const currentUncertainSend = uncertainSends.find(item => item.conversationId === conversationId) ?? null;
  const outboundReconciliations: OutboundReconciliationItem[] = useMemo(() => outboundReconciliationQuery.data?.pages.flatMap(page => page.items) ?? [], [outboundReconciliationQuery.data]);
  const currentReconciliationError = outboundReconciliationQuery.isError
    ? asError(outboundReconciliationQuery.error)
    : reconcileOutboundMutation.isError && reconcileOutboundMutation.variables?.conversationId === conversationId
      ? asError(reconcileOutboundMutation.error) : null;
  const currentReconcilingIntentId = reconcileOutboundMutation.isPending
    && reconcileOutboundMutation.variables?.conversationId === conversationId
      ? reconcileOutboundMutation.variables.item.id : null;
  const currentSendPending = sendMutation.isPending && sendMutation.variables?.conversationId === conversationId;
  const sendError = sendMutation.isError && sendMutation.variables?.conversationId === conversationId && !currentUncertainSend
    ? asError(sendMutation.error) : null;

  return (
    <div className={`inbox-layout${conversationId ? ' has-selected-chat' : ''}`}>
      <ConversationList
        conversationId={conversationId}
        conversations={conversations}
        accounts={accounts}
        loading={conversationsQuery.isLoading}
        error={listError}
        moreError={moreError}
        hasMore={Boolean(conversationsQuery.hasNextPage)}
        loadingMore={conversationsQuery.isFetchingNextPage}
        filter={filter}
        channel={channel}
        search={searchInput}
        onFilterChange={setFilter}
        onChannelChange={setChannel}
        onSearchChange={setSearchInput}
        onLoadMore={handleLoadMoreConversations}
        onRetry={handleRetryConversations}
        onRetryMore={handleRetryMoreConversations}
        streamStatus={live.status}
      />
      <ConversationThread
        conversationId={conversationId}
        conversation={selectedConversation}
        detailLoading={Boolean(conversationId) && conversationQuery.isLoading}
        detailError={conversationError}
        messages={visibleMessages}
        messagePageCount={messagePages.length}
        messagesLoading={Boolean(conversationId) && messagesQuery.isLoading}
        messagesError={messageError}
        messageSearchInput={messageSearchInput}
        messageSearchTerm={messageSearchTerm}
        messageSearchHits={messageSearchHits}
        messageSearchLoading={messageSearchQuery.isLoading}
        messageSearchError={messageSearchQuery.isError ? asError(messageSearchQuery.error) : null}
        messageSearchHasMore={Boolean(messageSearchQuery.hasNextPage)}
        messageSearchLoadingMore={messageSearchQuery.isFetchingNextPage}
        hasOlder={Boolean(messagesQuery.hasNextPage)}
        loadingOlder={messagesQuery.isFetchingNextPage}
        readError={readError}
        newMessagesCount={live.newMessageCount}
        onMessagesSeen={handleMessagesSeen}
        onAtLatestChange={setIsAtLatest}
        onLoadOlder={handleLoadOlder}
        onFocusAssistanceReference={handleFocusAssistanceReference}
        onRetryDetail={handleRetryDetail}
        onRetryMessages={handleRetryMessages}
        onMessageSearchInputChange={setMessageSearchInput}
        onLoadMoreMessageSearch={handleLoadMoreMessageSearch}
        onRetryMessageSearch={handleRetryMessageSearch}
        onRetryRead={handleRetryRead}
        actor={actor}
        account={selectedAccount}
        canTakeover={canTakeover}
        canRelease={canRelease}
        canResolve={canResolve}
        canReopen={canReopen}
        canSend={canSend}
        canAssist={canAssist}
        assistance={currentAssistance}
        assistanceLoading={currentAssistanceBusy}
        assistanceError={currentAssistanceError}
        onPrepareAssistance={handlePrepareAssistance}
        onUseAssistedDraft={handleRestoreDraft}
        controlBusy={currentControlBusy || Boolean(pendingTakeoverId)}
        controlError={currentControlError}
        controlNotice={controlNotice}
        releaseOptionsOpen={releaseOptionsOpen}
        releaseAutomationWarning={releaseAutomationWarning}
        pendingResume={pendingResumeQuery.data}
        pendingResumeLoading={pendingResumeQuery.isLoading || pendingResumeQuery.isFetching}
        pendingResumeError={pendingResumeError}
        selectedPendingIds={selectedPendingIds}
        canReconcile={canReconcile}
        reconciliationOpen={reconciliationOpen}
        outboundReconciliations={outboundReconciliations}
        reconciliationLoading={outboundReconciliationQuery.isLoading || outboundReconciliationQuery.isFetchingNextPage}
        reconciliationError={currentReconciliationError}
        reconcilingIntentId={currentReconcilingIntentId}
        reconciliationHasMore={Boolean(outboundReconciliationQuery.hasNextPage)}
        onOpenReconciliations={handleOpenReconciliations}
        onCloseReconciliations={handleCloseReconciliations}
        onLoadMoreReconciliations={handleLoadMoreReconciliations}
        onReconcileOutbound={handleReconcileOutbound}
        onTakeover={handleTakeover}
        onRelease={handleOpenReleaseOptions}
        onOpenPendingResume={handleChoosePendingResume}
        onTogglePendingResume={handleTogglePendingResume}
        onReleaseFutureOnly={handleReleaseFutureOnly}
        onReleaseSelectedPending={handleReleaseSelectedPending}
        onCancelReleaseOptions={handleCancelReleaseOptions}
        onResolve={handleResolve}
        onReopen={handleReopen}
        sendBusy={currentSendPending}
        sendError={sendError}
        uncertainSend={currentUncertainSend}
        onSubmitMessage={handleSubmitMessage}
        onRetryUncertainSend={handleRetryUncertainSend}
        onRestoreUncertainDraft={handleRestoreDraft}
      />
      <ConversationDetails
        conversation={selectedConversation}
        account={selectedAccount}
        selected={Boolean(conversationId)}
        loading={Boolean(conversationId) && conversationQuery.isLoading}
      />
    </div>
  );
}
