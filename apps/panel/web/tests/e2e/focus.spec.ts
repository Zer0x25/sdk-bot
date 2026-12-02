import { test, expect, type Page } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';
const conversationId = '11111111-1111-4111-8111-111111111111';
const accountId = '33333333-3333-4333-8333-333333333333';
const contactId = '22222222-2222-4222-8222-222222222222';
const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
const conversation = {
  id: conversationId,
  accountId,
  contactId,
  canonicalIdentityId: contactId,
  aggregateVersion: '1',
  control: { accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1',
    handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null, requiresReview: false,
    reviewReasons: [], status: 'confirmed', takenAt: null },
  displayName: 'Ana Pérez',
  historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
  lastActivityAt: '2026-10-20T12:00:00.000Z',
  requiresReview: false,
  unreadCount: 0
};

async function mockInboxApi(page: Page) {
  await page.route('**/api/v1/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/session')) {
      return route.fulfill({ json: {
        actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador', capabilities: ['conversations:read'] },
        policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot
      } });
    }
    if (pathname.endsWith('/accounts')) {
      return route.fulfill({ json: { items: [{ id: accountId, channel: 'whatsapp', displayName: 'WhatsApp', status: 'connected',
        capabilities: { attachments: true, deliveryReceipt: false, edit: false, historySync: true, readReceipt: false, reply: true } }] } });
    }
    if (pathname === '/api/v1/conversations') {
      return route.fulfill({ json: { items: [conversation], nextCursor: null, snapshot } });
    }
    if (pathname === `/api/v1/conversations/${conversationId}`) {
      return route.fulfill({ json: { conversation, channelCapabilities: {
        attachments: true, deliveryReceipt: false, edit: false, historySync: true, readReceipt: false, reply: true
      }, snapshot } });
    }
    if (pathname.endsWith('/messages')) {
      return route.fulfill({ json: { items: [], nextCursor: null, snapshot } });
    }
    if (pathname.endsWith('/outbound-reconciliations')) {
      return route.fulfill({ json: { items: [], nextCursor: null, snapshot } });
    }
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
}

test('al abrir un chat, el foco sigue el hilo en móvil y conserva la lista en escritorio', async ({ page }, testInfo) => {
  const mobile = ['320-system', '390-light'].includes(testInfo.project.name);
  if (!mobile && testInfo.project.name !== '1440-light') {
    test.skip();
    return;
  }

  await mockInboxApi(page);
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/`, { waitUntil: 'domcontentloaded' });
  const conversationLink = page.getByRole('link', { name: 'Ana Pérez, WhatsApp' });
  await expect(conversationLink).toBeVisible();
  await conversationLink.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.thread-column').getByRole('heading', { name: 'Ana Pérez' })).toBeVisible();

  if (mobile) {
    const back = page.getByRole('link', { name: 'Volver a conversaciones' });
    await expect(back).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.conversation-column')).toBeVisible();
    await expect(conversationLink).toBeFocused();
  } else {
    await expect(page.locator('.mobile-back-button')).toBeHidden();
    await expect(conversationLink).toBeFocused();
  }
});
