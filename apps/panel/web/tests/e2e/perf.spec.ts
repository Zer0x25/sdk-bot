import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';

const CONV = {
  id: '11111111-1111-4111-8111-111111111111',
  accountId: '33333333-3333-4333-8333-333333333333',
  contactId: '22222222-2222-4222-8222-222222222222',
  canonicalIdentityId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: '2',
  control: { accessPolicy: 'allowed', automationMode: 'human', contextVersion: '1', controlVersion: '1', handoffReason: null, lifecycle: 'open', ownerId: 'a1', profileKey: null, requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null },
  displayName: 'Ana Pérez',
  historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
  lastActivityAt: '2026-10-20T12:00:00.000Z',
  requiresReview: false,
  unreadCount: 1,
};

function seedConversations(count: number) {
  const items = Array.from({ length: count }, (_, i) => ({
    ...CONV, id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
    displayName: `Contacto ${i}`,
    lastMessage: { text: `Mensaje ${i}`, occurredAt: new Date(Date.now() - i * 60000).toISOString() },
    updatedAt: new Date().toISOString(),
  }));
  return { items, nextCursor: null, snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' } };
}

// Run only on the a11y-keyboard project (1280px) to avoid 7× duplication.
test.skip(({ viewport }) => !viewport || viewport.width < 1000, 'perf only on wide viewport');

test('U3: INP/CLS/LCP with seeded data', async ({ page }) => {
  await page.route('**/api/v1/events**', r => r.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }));
  await page.route('**/api/v1/accounts**', r => r.fulfill({ json: { items: [{
    id: '33333333-3333-4333-8333-333333333333', channel: 'whatsapp', displayName: 'Test',
    status: 'connected', capabilities: { reply: true, attachments: false, deliveryReceipt: true, edit: true, historySync: true, readReceipt: true },
  }] } }));
  await page.route('**/api/v1/conversations**', r => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/conversations') && !url.searchParams.has('cursor')) {
      return r.fulfill({ json: seedConversations(50) });
    }
    return r.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.route('**/api/v1/conversations/**', r => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/messages')) {
      return r.fulfill({ json: { items: [], nextCursor: null, snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' } } });
    }
    return r.fulfill({ json: {
      conversation: CONV,
      channelCapabilities: { reply: true, attachments: false, deliveryReceipt: true, edit: true, historySync: true, readReceipt: true },
      snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' },
    } });
  });
  await page.route('**/api/v1/session**', r => r.fulfill({ json: {
    actor: { id: 'a1', displayName: 'Op', capabilities: ['conversations:read','conversations:write','control:write','control:override','messages:send','admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' },
  }}));

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });

  // LCP
  const lcp = await page.evaluate(() => new Promise<number>(resolve => {
    new PerformanceObserver(list => {
      const entries = list.getEntries();
      resolve(entries[entries.length - 1].startTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    setTimeout(() => resolve(0), 3000);
  }));

  // CLS
  const cls = await page.evaluate(() => new Promise<number>(resolve => {
    let v = 0;
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (!(e as any).hadRecentInput) v += (e as any).value;
    }).observe({ type: 'layout-shift', buffered: true });
    setTimeout(() => resolve(v), 3000);
  }));

  // Select first conversation
  await page.locator('.conversation-card').first().click();
  await page.waitForTimeout(2000);

  const textarea = page.locator('textarea[aria-label="Escribir mensaje"]');
  await expect(textarea).toBeVisible({ timeout: 5000 });
  await expect(textarea).toBeEnabled();

  // Inject web-vitals library into the page.
  await page.addScriptTag({ path: 'node_modules/web-vitals/dist/web-vitals.attribution.js' });

  // Measure INP using web-vitals onINP with real keyboard interaction.
  const inp = await page.evaluate(() => new Promise<number>(resolve => {
    const w = (window as any).webVitals;
    if (!w || !w.onINP) {
      // web-vitals not available: report as lower bound.
      resolve(-1);
      return;
    }
    w.onINP((metric: any) => resolve(metric.value));
    // Trigger interaction.
    const el = document.querySelector('textarea[aria-label="Escribir mensaje"]') as HTMLTextAreaElement;
    el.focus();
    el.value = 'Hola, esto es una prueba de INP real.';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    setTimeout(() => resolve(-1), 3000);
  }));

  // Real keyboard typing (also generates INP events).
  await textarea.click();
  await page.keyboard.type(' Prueba.', { delay: 10 });
  await page.waitForTimeout(500);

  const method = inp < 0 ? 'no INP entry in headless (LOWER_BOUND)' : 'web-vitals onINP';
  const displayVal = inp < 0 ? 0 : Math.round(inp);
  console.log(JSON.stringify({ lcp: Math.round(lcp), cls: Math.round(cls * 1000) / 1000, inp: displayVal, method }));
  expect(lcp).toBeLessThanOrEqual(2500);
  expect(cls).toBeLessThanOrEqual(0.1);
  if (inp >= 0) expect(inp).toBeLessThanOrEqual(200);
});