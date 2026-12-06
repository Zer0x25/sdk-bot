// Pure selectors for the Inbox page. Extracted from InboxPage.tsx so the
// merge/sort/dedupe logic can be unit-tested without rendering the container.
// Behaviour is identical to the previous inline useMemo bodies.
import type { Message } from './api';

export function asError(value: unknown) {
  return value instanceof Error ? value : new Error('No se pudo cargar el contenido.');
}

// Live refreshes only fetch the newest page; older paged history stays cached.
// Merge archived pages (oldest first) with the live page, dedupe by id and sort.
export function mergeMessages(pages: Array<{ items: Message[] }>, liveItems: Message[]): Message[] {
  const archivedMessages = [...pages].reverse().flatMap(page => page.items);
  return [...new Map([...archivedMessages, ...liveItems]
    .map(message => [message.id, message] as const)).values()]
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
}

// Optimistic sends stay visible until the archived/live message with the same
// clientMessageId confirms them.
export function mergeVisibleMessages(messages: Message[], optimisticMessages: Message[], conversationId: string | undefined): Message[] {
  const confirmedClientMessageIds = new Set(messages.map(message => message.clientMessageId).filter((id): id is string => Boolean(id)));
  const visibleOptimisticMessages = optimisticMessages.filter(message => message.conversationId === conversationId
    && !confirmedClientMessageIds.has(message.clientMessageId || ''));
  return [...messages, ...visibleOptimisticMessages]
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
}

export function latestInboundSeq(messages: Message[]): string | null {
  return messages.reduce<string | null>((latest, message) => {
    if (message.direction !== 'inbound' || !message.inboundSeq) return latest;
    return latest === null || BigInt(message.inboundSeq) > BigInt(latest) ? message.inboundSeq : latest;
  }, null);
}