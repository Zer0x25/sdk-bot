import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';

const SETTINGS_ITEMS = [
  { key: 'GATEWAY_AFK_PROB', value: 0.03, source: 'tuning', restartRequired: false },
  { key: 'GATEWAY_AFK_MIN_MS', value: 180000, source: 'tuning', restartRequired: false },
  { key: 'GATEWAY_BUSY_PROB', value: 0.1, source: 'env', restartRequired: false },
  { key: 'GATEWAY_PRELOAD_ONLY_DIRECT', value: false, source: 'tuning', restartRequired: false },
  { key: 'GATEWAY_PRELOAD_SOURCE', value: 'baileys', source: 'tuning', restartRequired: false },
  { key: 'STT_TIMEOUT_MS', value: 60000, source: 'tuning', restartRequired: true }
];

async function mockSettingsApi(page: Page) {
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', route => route.fulfill({ json: { items: SETTINGS_ITEMS, configVersion: 1 } }));
}

/**
 * U0 — Barrido de accesibilidad (axe) sobre las páginas principales del panel.
 * Solo corre en projects de tema (390-light, 390-dark, 1440-light, 1440-dark).
 * No se usa networkidle porque el panel hace polling/SSE; se espera
 * domcontentloaded + hidratación de React (skip-link).
 */
const routes: Array<{ path: string; name: string; ready?: string }> = [
  { path: '/', name: 'bandeja' },
  { path: '/summary', name: 'resumen' },
  { path: '/contacts', name: 'contactos' },
  { path: '/channels', name: 'canales' },
  { path: '/assistant', name: 'asistente' },
  { path: '/system', name: 'sistema' },
  { path: '/settings', name: 'ajustes', ready: '.settings-toolbar' }
];

for (const route of routes) {
  test(`axe: ${route.name} sin violaciones`, async ({ page }, testInfo) => {
    // Solo en projects de tema (no en system/keyboard).
    if (!testInfo.project.name.match(/\d+-(light|dark)$/)) {
      test.skip();
      return;
    }
    if (route.path === '/settings') await mockSettingsApi(page);
    await page.goto(`${BASE_URL.replace(/\/$/, '')}${route.path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
    if (route.ready) await page.waitForSelector(route.ready, { state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(400);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    await test.info().attach(`axe-${route.name}`, {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json'
    });

    const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`).join('\n');
    expect(results.violations, summary).toEqual([]);
  });
}

test('axe: drawer abierto sin violaciones (390)', async ({ page }, testInfo) => {
  if (testInfo.project.name !== '390-light') {
    test.skip();
    return;
  }
  // Mock API: sembrar conversación sin depender del gateway.
  await page.route('**/api/v1/conversations**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/conversations') && !url.searchParams.has('cursor')) {
      return route.fulfill({ json: { items: [{
        id: '11111111-1111-4111-8111-111111111111',
        accountId: '33333333-3333-4333-8333-333333333333',
        contactId: '22222222-2222-4222-8222-222222222222',
        canonicalIdentityId: '22222222-2222-4222-8222-222222222222',
        aggregateVersion: '2',
        control: { accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1', handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null, requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null },
        displayName: 'Ana Pérez',
        historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
        lastActivityAt: '2026-10-20T12:00:00.000Z',
        requiresReview: false,
        unreadCount: 1
      }], nextCursor: null, snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' } } });
    }
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.route('**/api/v1/session**', (route) => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Op', capabilities: ['conversations:read'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
  await page.locator('.conversation-card').first().click();
  await page.waitForSelector('.details-toggle', { state: 'visible', timeout: 5_000 });
  await page.locator('.details-toggle').click();
  await page.waitForSelector('#contact-details-drawer', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(300);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  await test.info().attach('axe-drawer', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json'
  });
  const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`).join('\n');
  expect(results.violations, summary).toEqual([]);
});