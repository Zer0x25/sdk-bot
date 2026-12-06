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
test('ajustes: controles y vista previa del preset caben en móvil y escritorio', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', route => route.fulfill({ json: { items: ITEMS, configVersion: 1 } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Ajustes' })).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const layout = await page.evaluate(() => {
      const page = document.querySelector<HTMLElement>('.settings-page')!;
      const rows = Array.from(page.querySelectorAll<HTMLElement>('.settings-row'));
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        rowOverflow: Math.max(0, ...rows.map(row => row.scrollWidth - row.clientWidth)),
        saveBarOverflow: Math.max(0, ...Array.from(page.querySelectorAll<HTMLElement>('.settings-save-bar')).map(bar => bar.scrollWidth - bar.clientWidth))
      };
    });
    expect(layout.pageOverflow, `overflow horizontal en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.rowOverflow, `overflow de un ajuste en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.saveBarOverflow, `overflow de acciones en ${width}px`).toBeLessThanOrEqual(1);
    if (width === 320) {
      await page.getByRole('button', { name: /Ágil/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Preset Ágil' });
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
  }
});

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
  await expect(page.getByLabel('Tamaño máximo de cada globo', { exact: true })).toBeVisible();
  await expect(page.getByText('STT_TIMEOUT_MS')).toBeVisible();
  await expect(page.getByText('1 min')).toBeVisible();

  await page.getByRole('button', { name: /Ágil/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Preset Ágil' });
  await expect(dialog).toBeVisible();
  await expect(page.getByText('Anulados por entorno (1)')).toBeVisible();
  expect(patchBody).toBeNull();
  await page.getByRole('button', { name: 'Aplicar preset' }).click();
  await expect(page.getByText(/Sin efecto por entorno: GATEWAY_BUSY_PROB/)).toBeVisible();
  const payload = patchBody as { expectedVersion: number; updates: Array<{ key: string; value: unknown }> };
  expect(payload.expectedVersion).toBe(1);
  expect(payload.updates.map(update => update.key)).toContain('GATEWAY_AFK_PROB');
  expect(payload.updates.map(update => update.key)).not.toContain('GATEWAY_BUSY_PROB');
  await expect(page.getByText('GATEWAY_TYPING_TTL_MS')).toBeVisible();
  await expect(page.getByText('Duración del estado «escribiendo»')).toBeVisible();
  await expect(page.locator('.settings-group h3', { hasText: 'Presencia y mensajes' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Deshacer preset/ })).toBeEnabled();
});

test('ajustes: un 409 conserva el borrador y permite reaplicarlo', async ({ page }) => {
  let version = 1;
  let patchCount = 0;
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { items: ITEMS, configVersion: version } });
      return;
    }
    patchCount += 1;
    if (patchCount === 1) {
      version = 2;
      await route.fulfill({ status: 409, json: { error: {
        code: 'VERSION_CONFLICT', message: 'Versión obsoleta. Actual: 2.', requestId: 'req-e2e'
      } } });
      return;
    }
    await route.fulfill({ json: { items: ITEMS, configVersion: 3 } });
  });

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  const input = page.getByLabel('Probabilidad de pausa AFK', { exact: true });
  await input.fill('50');
  await page.getByRole('button', { name: /Guardar 1 cambio/ }).click();

  await expect(page.getByText(/La configuración cambió mientras guardabas/)).toBeVisible();
  await expect(input).toHaveValue('50');
  await expect(page.getByRole('button', { name: /Reaplicar mis cambios/ })).toBeEnabled();
  await page.getByRole('button', { name: /Reaplicar mis cambios/ }).click();
  await expect(page.getByText(/Se guardaron 1 ajuste/)).toBeVisible();
});

test('ajustes: vaciar tras editar no guarda el valor anterior', async ({ page }) => {
  let patchCount = 0;
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { items: ITEMS, configVersion: 1 } });
      return;
    }
    patchCount += 1;
    await route.fulfill({ json: { items: ITEMS, configVersion: 2 } });
  });

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  const input = page.getByLabel('Probabilidad de pausa AFK', { exact: true });
  await input.fill('50');
  await input.fill('');
  await expect(input).toHaveValue('');
  await input.blur();
  await expect(input).toHaveValue('3');
  await expect(page.getByRole('button', { name: /Guardar 0 cambio/ })).toBeDisabled();
  expect(patchCount).toBe(0);
});

test('ajustes: buscar, filtrar y distinguir solo lectura sin emitir PATCH', async ({ page }) => {
  let patchCount = 0;
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { items: ITEMS, configVersion: 1 } });
      return;
    }
    patchCount += 1;
    await route.fulfill({ json: { items: ITEMS, configVersion: 2 } });
  });

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('searchbox', { name: 'Buscar ajustes' });
  await search.fill('presencia');
  await expect(page.locator('.settings-group h3', { hasText: 'Presencia y mensajes' })).toBeVisible();
  await expect(page.getByText('GATEWAY_AFK_PROB')).toHaveCount(0);
  await expect(page.getByText('1 de 5')).toBeVisible();

  await search.fill('');
  await page.getByRole('button', { name: 'Solo lectura' }).click();
  await expect(page.getByText('STT_TIMEOUT_MS')).toBeVisible();
  await expect(page.getByText('1 min')).toBeVisible();
  await expect(page.locator('.settings-group-flag', { hasText: 'Solo lectura' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar 0 cambio' })).toBeDisabled();
  expect(patchCount).toBe(0);
});

test('ajustes: cancelar un preset conserva el borrador y no emite PATCH', async ({ page }) => {
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', route => route.fulfill({ json: { items: ITEMS, configVersion: 1 } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  const input = page.getByLabel('Probabilidad de pausa AFK', { exact: true });
  await input.fill('50');
  await page.getByRole('button', { name: /Ágil/ }).click();
  await expect(page.getByRole('dialog', { name: 'Preset Ágil' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Combinar y aplicar/ })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(input).toHaveValue('50');
  await expect(page.getByRole('button', { name: /Guardar 1 cambio/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Ágil/ })).toBeFocused();
});

test('ajustes: búsqueda y filtros son operables con teclado', async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'a11y-keyboard') {
    test.skip();
    return;
  }
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/config/audit', route => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/config', route => route.fulfill({ json: { items: ITEMS, configVersion: 1 } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/settings`, { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('searchbox', { name: 'Buscar ajustes' });
  await search.focus();
  await page.keyboard.type('STT');
  await page.keyboard.press('Tab'); // limpiar búsqueda
  await page.keyboard.press('Tab'); // Todos
  await page.keyboard.press('Tab'); // Editables
  await page.keyboard.press('Tab'); // Solo lectura
  await expect(page.getByRole('button', { name: 'Solo lectura' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Solo lectura' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('STT_TIMEOUT_MS')).toBeVisible();
  await expect(page.getByText('1 de 5')).toBeVisible();
});
