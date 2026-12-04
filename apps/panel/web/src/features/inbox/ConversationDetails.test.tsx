import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@sdk-bot/contracts';
import { ConversationDetails } from './ConversationDetails';

type Conversation = Contract<'Conversation'>;
const conversation: Conversation = {
  id: '11111111-1111-4111-8111-111111111111',
  accountId: '22222222-2222-4222-8222-222222222222',
  contactId: '33333333-3333-4333-8333-333333333333',
  canonicalIdentityId: '33333333-3333-4333-8333-333333333333',
  aggregateVersion: '1',
  control: {
    accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1',
    handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null,
    requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null
  },
  displayName: 'Ana Pérez',
  contactPhone: '56912345678',
  historyCoverage: { kind: 'capturing_since', capturingSince: null },
  lastActivityAt: '2026-10-20T12:00:00.000Z',
  requiresReview: false,
  unreadCount: 0
};

afterEach(() => cleanup());

describe('ConversationDetails', () => {
  it('shows the exact phone number even when the contact has a name', () => {
    render(<ConversationDetails conversation={conversation} />);

    expect(screen.getByText('Ana Pérez')).toBeInTheDocument();
    expect(screen.getByText('Teléfono')).toBeInTheDocument();
    expect(screen.getByText('+56912345678')).toBeInTheDocument();
  });
});
