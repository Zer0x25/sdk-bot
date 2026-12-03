import type { Conversation } from './api';

export function contactDisplayLabel(conversation: Pick<Conversation, 'displayName' | 'identityFallback'>,
  unnamedLabel = 'Contacto sin nombre') {
  const displayName = conversation.displayName?.trim();
  if (displayName) return displayName;

  const fallback = conversation.identityFallback;
  if (fallback?.kind === 'phone') return fallback.value;
  if (fallback?.kind === 'lid') return `LID · ${fallback.value}`;
  return unnamedLabel;
}
