import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';
const PROVIDER = {
  id: 'custom-1', kind: 'openai_compatible', name: 'Proveedor falso',
  baseUrl: 'https://example.invalid/v1', auth: 'bearer', enabled: true,
  source: 'runtime', secretConfigured: true, secretSource: 'runtime',
  modelIds: ['model-a'], timeoutMs: 25_000, allowPrivateNetwork: false,
  models: [{ modelId: 'model-a', state: 'configured', lastTest: null, code: null }],
};
const FALLBACK_PROVIDER = {
  ...PROVIDER, id: 'fallback-1', name: 'Proveedor de reserva', modelIds: ['model-b'],
  models: [{ modelId: 'model-b', state: 'configured', lastTest: null, code: null }],
};
const CONFIG = {
  schemaVersion: 1, configVersion: 2, source: 'runtime', deadlineMs: 85_000,
  providers: [PROVIDER, FALLBACK_PROVIDER], cascade: [
    { providerId: 'custom-1', modelId: 'model-a' }, { providerId: 'fallback-1', modelId: 'model-b' },
  ],
};

async function mockApi(page: import('@playwright/test').Page, { cascade = CONFIG.cascade, providers = CONFIG.providers } = {}) {
  const responseConfig = { ...CONFIG, providers, cascade };
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  await page.route('**/api/v1/session', route => route.fulfill({ json: {
    actor: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Operador', capabilities: ['admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));
  await page.route('**/api/v1/ai/**', async route => {
    const url = route.request().url();
    const method = route.request().method();
    const body = route.request().postData() ? JSON.parse(route.request().postData() || '{}') : null;
    calls.push({ url, method, body });
    if (url.includes('/provider-test')) return route.fulfill({ json: { ok: false, code: 'DISCOVERY_UNAVAILABLE' } });
    if (url.includes('/audit')) return route.fulfill({ json: { items: [] } });
    if (url.includes('/audio-capabilities')) return route.fulfill({ json: { items: [] } });
    if (url.includes('/models')) {
      const offset = Number(new URL(url).searchParams.get('offset') ?? 0);
      return route.fulfill({ json: { items: [`model-${offset}`], total: 80, offset, nextOffset: offset + 1 < 80 ? offset + 1 : null,
        cachedAt: new Date().toISOString(), cached: false, available: true } });
    }
    if (method === 'DELETE' && url.includes('/providers/')) return route.fulfill({ json: { ...responseConfig, cascade: [], configVersion: 3 } });
    if (method === 'PUT' && url.includes('/routing')) return route.fulfill({ json: { ...responseConfig, configVersion: 3 } });
    return route.fulfill({ json: responseConfig });
  });
  return calls;
}

function longModelConfig() {
  const modelId = `model${'x'.repeat(100)}`;
  const providers = CONFIG.providers.map((provider, index) => ({
    ...provider,
    name: `${index === 0 ? 'P' : 'R'}${'x'.repeat(79)}`,
    modelIds: [modelId],
    models: [{ modelId, state: 'configured' as const, lastTest: null, code: null }]
  }));
  return { providers, cascade: providers.map(provider => ({ providerId: provider.id, modelId })) };
}

test('proveedores: IDs largos caben en tarjetas en móvil y escritorio', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  await mockApi(page, longModelConfig());
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant/providers`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Proveedores de IA' })).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const layout = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.settings-presets .system-maintenance-card'));
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        cardOverflow: Math.max(0, ...cards.map(card => card.scrollWidth - card.clientWidth))
      };
    });
    expect(layout.pageOverflow, `overflow horizontal en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.cardOverflow, `overflow de proveedor en ${width}px`).toBeLessThanOrEqual(1);
  }
});

test('cascada: valores largos quedan contenidos en móvil y escritorio', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  await mockApi(page, longModelConfig());
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant/routing`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Cascada de proveedores' })).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const layout = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.routing-list li'));
      const principal = document.querySelector<HTMLElement>('.routing-principal');
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        rowOverflow: Math.max(0, ...rows.map(row => row.scrollWidth - row.clientWidth)),
        principalOverflow: principal ? principal.scrollWidth - principal.clientWidth : 0
      };
    });
    expect(layout.pageOverflow, `overflow horizontal en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.rowOverflow, `overflow de cascada en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.principalOverflow, `overflow del principal en ${width}px`).toBeLessThanOrEqual(1);
  }
});

test('proveedores: la clave queda local para guardar después del catálogo', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant/providers`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Proveedores de IA' })).toBeVisible();
  await expect(page.getByText('Proveedor falso')).toBeVisible();
  await page.getByLabel('Clave (solo escritura)').fill('clave-write-only-e2e');
  await page.getByRole('button', { name: /Buscar modelos/ }).click();
  await expect.poll(() => calls.some(call => call.url.includes('/provider-test'))).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'DISCOVERY_UNAVAILABLE' })).toBeVisible();
  expect(JSON.stringify(calls.find(call => call.url.includes('/provider-test'))?.body)).toContain('clave-write-only-e2e');
  await expect(page.getByLabel('Clave (solo escritura)')).toHaveValue('clave-write-only-e2e');
  expect(calls.some(call => call.method === 'POST' && call.url.endsWith('/ai/providers'))).toBe(false);
  expect(calls.filter(call => call.method === 'GET' && call.url.includes('/ai/config'))
    .some(call => JSON.stringify(call.body ?? '').includes('clave-write-only-e2e'))).toBe(false);

  await page.getByRole('button', { name: /Probar generación sintética/ }).click();
  await expect(page.getByText(/Generación sin éxito/)).toBeVisible();
});

test('proveedores: paginación real y borrado con confirmación', async ({ page }) => {
  // Este caso verifica el borrado permitido cuando el proveedor no está en la cascada.
  const calls = await mockApi(page, { cascade: [] });
  page.on('dialog', dialog => void dialog.accept());
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant/providers`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Proveedor falso')).toBeVisible();
  await page.getByRole('button', { name: 'Ver modelos' }).first().click();
  await expect(page.getByText(/desde 0/)).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente página' }).click();
  await expect.poll(() => calls.some(call => call.url.includes('/models?') && call.url.includes('offset=1'))).toBe(true);
  await expect(page.getByText(/desde 1/)).toBeVisible();

  await page.getByRole('button', { name: 'Eliminar Proveedor falso' }).click();
  await expect.poll(() => calls.some(call => call.method === 'DELETE' && call.url.includes('/providers/custom-1'))).toBe(true);
  await expect(page.getByText('Proveedor eliminado.')).toBeVisible();
});

test('cascada: reordena con botones y guarda la versión vigente', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant/routing`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /Bajar custom-1/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Restaurar importación legacy/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Bajar custom-1/ }).click();
  await page.getByRole('button', { name: /Guardar cascada/ }).click();
  await expect.poll(() => calls.some(call => call.method === 'PUT' && call.url.endsWith('/routing'))).toBe(true);
  await expect(page.getByText('Cascada guardada.')).toBeVisible();
});
