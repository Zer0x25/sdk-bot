import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';
const ITEMS = [
  { key: 'GATEWAY_AFK_PROB', value: 0.03, source: 'tuning', restartRequired: false },
  { key: 'GATEWAY_BUSY_PROB', value: 0.1, source: 'env', restartRequired: false },
  { key: 'GATEWAY_BUBBLE_MAX_CHARS', value: 220, source: 'tuning', restartRequired: false },
  { key: 'GATEWAY_TYPING_TTL_MS', value: 5000, source: 'tuning', restartRequired: false },
  { key: 'STT_TIMEOUT_MS', value: 60000, source: 'tuning', restartRequired: true }
];

/** U4b — evidencia en navegador con datos sembrados, sin tocar Gateway ni Brain. */
test('ajustes: preset Ágil aplica un PATCH y muestra la señal de entorno', async ({ page }) => {
  let patchBody: unknown = null;
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [{
    actorId: '11111111-1111-4111-8111-111111111111', action: 'update', key: 'GATEWAY_AFK_PROB',
    oldValue: 0.03, newValue: 0, timestamp: new Date().toISOString(), requestId: 'req-e2e'
  }] } }));
  await page.route('**/api/v1/config', async route => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill({ json: { items: ITEMS, configVersion: 1 } });
      return;
    }
    patchBody = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ json: {
      items: ITEMS, configVersion: 2,
      envOverrides: [{ key: 'GATEWAY_BUSY_PROB', value: 0.1, source: 'env' }]
    } });
  });

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Ajustes' })).toBeVisible();
  await expect(page.getByText('Configuración efectiva — versión 1')).toBeVisible();
  await expect(page.getByLabel('GATEWAY_BUBBLE_MAX_CHARS')).toBeVisible();
  await expect(page.getByLabel('STT_TIMEOUT_MS')).toBeDisabled();

  await page.getByRole('button', { name: /Ágil/ }).click();
  await expect(page.getByText(/Sin efecto por entorno: GATEWAY_BUSY_PROB/)).toBeVisible();
  const payload = patchBody as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
  expect(payload.expectedVersion).toBe(1);
  expect(payload.updates.map(update => update.key)).toContain('GATEWAY_AFK_PROB');
  expect(payload.updates.map(update => update.key)).not.toContain('GATEWAY_BUSY_PROB');
  await expect(page.getByText('GATEWAY_TYPING_TTL_MS')).toBeVisible();
  await expect(page.locator('.settings-group h3', { hasText: 'Presencia y mensajes' })).toBeVisible();
});
