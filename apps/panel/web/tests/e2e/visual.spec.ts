import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';

/**
 * U0 — Evidencia visual y navegación por teclado.
 * - Capturas/overflow: solo en projects *-system (320 y 1440).
 * - Teclado (toggle + skip-link): solo en project a11y-keyboard.
 */
const pages = ['/', '/summary', '/contacts', '/channels', '/assistant', '/assistant/providers', '/assistant/routing', '/settings', '/system'];

for (const path of pages) {
  test(`captura ${path}`, async ({ page }, testInfo) => {
    if (!testInfo.project.name.endsWith('-system')) {
      test.skip();
      return;
    }
    await page.goto(`${BASE_URL.replace(/\/$/, '')}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(300);
    const name = testInfo.project.name.replace(/[^\w-]/g, '_');
    await page.screenshot({
      path: testInfo.outputPath(`shot-${name}${path.replace(/\//g, '_') || '_root'}.png`),
      fullPage: false
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `overflow horizontal en ${path} (${testInfo.project.name})`).toBeLessThanOrEqual(1);
  });
}

test('las rutas secundarias aprovechan el ancho disponible en escritorio', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.route('**/api/**', route => route.abort());
  await page.route('**/api/v1/session**', route => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador', capabilities: ['conversations:read', 'admin:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' },
    snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' }
  } }));

  const routes = [
    ['/summary', '.summary-page'],
    ['/contacts', '.contacts-page'],
    ['/channels', '.channels-page'],
    ['/assistant', '.assistant-page'],
    ['/assistant/providers', '.settings-page'],
    ['/assistant/routing', '.settings-page'],
    ['/settings', '.settings-page'],
    ['/system', '.system-page:not(.settings-page)']
  ];
  for (const [path, selector] of routes) {
    await page.goto(`${BASE_URL.replace(/\/$/, '')}${path}`, { waitUntil: 'domcontentloaded' });
    const pageRoot = page.locator(selector);
    await expect(pageRoot).toBeVisible();
    const ratio = await page.evaluate((sel) => {
      const root = document.querySelector(sel)!;
      const availableWidth = document.querySelector('.app-content')!.clientWidth;
      return root.getBoundingClientRect().width / availableWidth;
    }, selector);
    expect(ratio, `${path} debe usar al menos 90% del ancho disponible`).toBeGreaterThanOrEqual(0.9);
  }
});

test('el rail lateral mantiene el alto del viewport aunque crezca la página', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant`, { waitUntil: 'domcontentloaded' });
  await page.locator('.app-content').evaluate(element => { element.style.minHeight = '1400px'; });
  const layout = await page.evaluate(() => {
    const rail = document.querySelector<HTMLElement>('.workspace-rail')!;
    return {
      documentHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      railHeight: rail.getBoundingClientRect().height,
      railPosition: getComputedStyle(rail).position
    };
  });
  expect(layout.documentHeight).toBeGreaterThan(layout.viewportHeight);
  expect(layout.railHeight).toBe(layout.viewportHeight);
  expect(layout.railPosition).toBe('sticky');
});

test('el control de tema queda junto a Sistema en el rail', async ({ page }, testInfo) => {
  if (!['1440-system', '390-light'].includes(testInfo.project.name)) {
    test.skip();
    return;
  }
  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant`, { waitUntil: 'domcontentloaded' });
  const system = page.locator('.rail-footer a.rail-link');
  const theme = page.locator('.rail-footer button.theme-toggle');
  await expect(system).toBeVisible();
  await expect(theme).toBeVisible();
  const [systemBox, themeBox] = await Promise.all([system.boundingBox(), theme.boundingBox()]);
  expect(systemBox).not.toBeNull();
  expect(themeBox).not.toBeNull();
  if (testInfo.project.name === '1440-system') {
    expect(themeBox!.y).toBeGreaterThan(systemBox!.y);
    expect(Math.abs((themeBox!.x + themeBox!.width / 2) - (systemBox!.x + systemBox!.width / 2))).toBeLessThan(1);
  } else {
    expect(Math.abs(themeBox!.y - systemBox!.y)).toBeLessThan(1);
    expect(themeBox!.x).toBeGreaterThan(systemBox!.x);
  }
});

test('toggle de tema accesible por teclado', async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'a11y-keyboard') {
    test.skip();
    return;
  }
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
  await page.waitForTimeout(300);
  const toggle = page.getByRole('button', { name: /Cambiar tema/ });
  await expect(toggle).toBeVisible();
  await toggle.focus();
  await expect(toggle).toBeFocused();
  const before = await page.locator('html').getAttribute('data-theme');
  await page.keyboard.press('Enter');
  const after = await page.locator('html').getAttribute('data-theme');
  expect(after).not.toBe(before);
});

test('skip-link recibe el primer foco de teclado', async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'a11y-keyboard') {
    test.skip();
    return;
  }
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
});

test('navegación y tarjetas de contactos se leen y recorren en móvil', async ({ page }, testInfo) => {
  if (!['320-system', '390-light'].includes(testInfo.project.name)) {
    test.skip();
    return;
  }

  const conversationId = '11111111-1111-4111-8111-111111111111';
  const accountId = '33333333-3333-4333-8333-333333333333';
  const contactId = '22222222-2222-4222-8222-222222222222';
  const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
  await page.route('**/api/v1/session**', route => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador', capabilities: ['conversations:read', 'conversations:write'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot
  } }));
  await page.route('**/api/v1/profiles**', route => route.fulfill({ json: {
    items: [{ key: 'default', name: 'Predeterminado' }]
  } }));
  await page.route('**/api/v1/accounts**', route => route.fulfill({ json: {
    items: [{ id: accountId, channel: 'whatsapp', displayName: 'WhatsApp', status: 'connected',
      capabilities: { attachments: true, deliveryReceipt: false, edit: false, historySync: true, readReceipt: false, reply: true } }]
  } }));
  await page.route('**/api/v1/conversations**', route => route.fulfill({ json: {
    items: [{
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
    }], nextCursor: null, snapshot
  } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/contacts`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Contactos' })).toBeVisible();
  await expect(page.getByText('Ana Pérez')).toBeVisible();

  const navigation = page.getByRole('navigation', { name: 'Navegación principal' });
  const navigationLinks = navigation.locator('a.rail-link');
  await expect(navigationLinks).toHaveCount(7);
  expect(await navigation.locator('.rail-link-label').allTextContents()).toEqual([
    'Bandeja', 'Resumen', 'Contactos', 'Canales', 'Asistente', 'Ajustes', 'Sistema'
  ]);
  const navigationFits = await navigationLinks.evaluateAll(links => links.every(link => {
    const rect = link.getBoundingClientRect();
    const label = link.querySelector('.rail-link-label');
    return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= window.innerWidth + 1
      && Boolean(label && label.getBoundingClientRect().width > 0
        && label.scrollWidth <= label.clientWidth + 1);
  }));
  expect(navigationFits).toBe(true);
  await expect(navigation.getByRole('button', { name: /Cambiar tema/ })).toBeVisible();

  const contactRow = page.locator('.contacts-table tbody tr').first();
  const contactLabels = ['Canal', 'Permiso', 'Perfil IA', 'Conversación'];
  for (const label of contactLabels) {
    const cell = contactRow.locator(`td[data-label="${label}"]`);
    await expect(cell).toBeVisible();
    const pseudoLabel = await cell.evaluate(element => getComputedStyle(element, '::before').content);
    expect(pseudoLabel).toContain(label);
  }

  const skipLink = page.getByRole('link', { name: 'Saltar al contenido' });
  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  for (const label of ['Bandeja', 'Resumen', 'Contactos']) {
    await page.keyboard.press('Tab');
    await expect(navigation.getByRole('link', { name: label })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(navigation.getByRole('link', { name: 'Contactos' })).toHaveAttribute('aria-current', 'page');

  const search = page.getByRole('searchbox', { name: 'Buscar contactos' });
  const searchHeight = await page.locator('.contacts-search').evaluate(element => element.getBoundingClientRect().height);
  expect(searchHeight).toBeGreaterThanOrEqual(44);
  expect(searchHeight).toBeLessThanOrEqual(52);
  for (let attempt = 0; attempt < 8 && !(await search.evaluate(element => element === document.activeElement)); attempt += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(search).toBeFocused();
  const searchFocusRing = await page.locator('.contacts-search').evaluate(element => getComputedStyle(element).boxShadow);
  expect(searchFocusRing).not.toBe('none');

  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(pageOverflow).toBeLessThanOrEqual(1);
  await test.info().attach(`contactos-${testInfo.project.name}`, {
    body: await page.screenshot(),
    contentType: 'image/png'
  });

  await navigation.getByRole('link', { name: 'Bandeja' }).click();
  await expect(page.locator('.conversation-column')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Buscar conversaciones por contacto' })).toBeVisible();
  await expect(page.locator('.conversation-card').first()).toBeVisible();
  const inboxOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(inboxOverflow).toBeLessThanOrEqual(1);
});

test('contactos: lista extensa y nombre largo quedan contenidos en móvil', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '320-system');
  const accountId = '33333333-3333-4333-8333-333333333333';
  const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
  const contacts = Array.from({ length: 28 }, (_, index) => {
    const id = `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`;
    return {
      id, accountId, contactId: id, canonicalIdentityId: id, aggregateVersion: '1',
      control: { accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1',
        handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null, requiresReview: false,
        reviewReasons: [], status: 'confirmed', takenAt: null },
      displayName: index === 0 ? 'Ana Pérez' : index === 1 ? 'NombreMuyLargoSinSeparadores'.repeat(8) : `Contacto ${index + 1}`,
      historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
      lastActivityAt: '2026-10-20T12:00:00.000Z', requiresReview: false, unreadCount: 0
    };
  });
  await page.route('**/api/v1/session**', route => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador', capabilities: ['conversations:read'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot
  } }));
  await page.route('**/api/v1/profiles**', route => route.fulfill({ json: { items: [{ key: 'default', name: 'Predeterminado' }] } }));
  await page.route('**/api/v1/accounts**', route => route.fulfill({ json: { items: [{
    id: accountId, channel: 'whatsapp', displayName: 'WhatsApp', status: 'connected',
    capabilities: { attachments: true, deliveryReceipt: false, edit: false, historySync: true, readReceipt: false, reply: true }
  }] } }));
  await page.route('**/api/v1/conversations**', route => route.fulfill({ json: { items: contacts, nextCursor: null, snapshot } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/contacts`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Contactos' })).toBeVisible();
  await expect(page.locator('.contacts-name')).toHaveCount(28);
  const layout = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('.contacts-table-wrap')!;
    const longName = document.querySelectorAll<HTMLElement>('.contacts-name')[1]!;
    return {
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      listFitsViewport: list.scrollWidth <= list.clientWidth + 1,
      internalVerticalScroll: list.scrollHeight > list.clientHeight,
      longNameOverflow: longName.scrollWidth > longName.clientWidth + 1
    };
  });
  expect(layout.pageOverflow).toBeLessThanOrEqual(1);
  expect(layout.listFitsViewport).toBe(true);
  expect(layout.internalVerticalScroll).toBe(true);
  expect(layout.longNameOverflow).toBe(false);
});

test('asistente: perfiles largos se contienen en móvil y escritorio', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
  const longKey = 'p'.repeat(80);
  const profiles = Array.from({ length: 32 }, (_, index) => ({
    key: index === 0 ? longKey : `perfil-${index}`,
    nombre: index === 0 ? 'Perfil de nombre extenso '.repeat(5) : `Perfil ${index}`,
    descripcion: index === 0 ? 'Descripción larga sin truncar '.repeat(5) : `Descripción ${index}`
  }));
  await page.route('**/api/v1/session**', route => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Operador', capabilities: ['conversations:read', 'admin:write'] },
    policy: { globalMode: 'ignored_all', globalPaused: false, globalProfileKey: 'default', policyVersion: '1' }, snapshot
  } }));
  await page.route('**/api/v1/profiles**', route => {
    const pathname = new URL(route.request().url()).pathname;
    return route.fulfill({ json: pathname.endsWith('/inheritance')
      ? { items: [], nextCursor: null, snapshot }
      : { items: [{ key: 'default', name: 'Predeterminado', description: 'Perfil base' }] } });
  });
  await page.route('**/api/profiles**', route => route.fulfill({ json: { profiles } }));

  await page.goto(`${BASE_URL.replace(/\/$/, '')}/assistant`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Asistente' })).toBeVisible();
  await expect(page.locator('.assistant-profile-list li')).toHaveCount(32);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const layout = await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>('.assistant-profile-list')!;
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        listHorizontalOverflow: list.scrollWidth - list.clientWidth,
        listHasInternalScroll: list.scrollHeight > list.clientHeight
      };
    });
    expect(layout.pageOverflow, `overflow horizontal en ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.listHorizontalOverflow, `overflow en perfiles a ${width}px`).toBeLessThanOrEqual(1);
    expect(layout.listHasInternalScroll, `scroll interno de perfiles a ${width}px`).toBe(true);
  }
});

test('inbox: anchura amplia y nombre largo contenido en escritorio y móvil', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== '1440-system');
  const id = '11111111-1111-4111-8111-111111111111';
  const snapshot = { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' };
  const conversation = {
    id, accountId: '33333333-3333-4333-8333-333333333333',
    contactId: '22222222-2222-4222-8222-222222222222', canonicalIdentityId: '22222222-2222-4222-8222-222222222222',
    aggregateVersion: '2', displayName: 'NombreMuyLargo'.repeat(20),
    control: { accessPolicy: 'allowed', automationMode: 'ai', contextVersion: '1', controlVersion: '1', handoffReason: null, lifecycle: 'open', ownerId: null, profileKey: null, requiresReview: false, reviewReasons: [], status: 'confirmed', takenAt: null },
    historyCoverage: { kind: 'capturing_since', capturingSince: '2026-10-20T12:00:00.000Z' },
    lastActivityAt: '2026-10-20T12:00:00.000Z', requiresReview: false, unreadCount: 0
  };
  await page.route('**/api/v1/session**', route => route.fulfill({ json: {
    actor: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Op', capabilities: ['conversations:read'] },
    policy: { globalMode: 'allowed_all', globalPaused: false, policyVersion: '1' }, snapshot
  } }));
  await page.route('**/api/v1/conversations**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: Array.from({ length: 30 }, (_, index) => ({ ...conversation, id: index === 0 ? id : `11111111-1111-4111-8111-${String(index).padStart(12, '0')}` })), nextCursor: null, snapshot } });
    if (url.pathname.endsWith('/messages')) return route.fulfill({ json: { items: Array.from({ length: 20 }, (_, index) => ({
      id: `55555555-5555-4555-8555-${String(index).padStart(12, '0')}`, conversationId: id, actorId: null,
      authorKind: 'customer', clientMessageId: null, content: { type: 'text', text: `Línea\n${'palabrasinpausa'.repeat(40)}` },
      deduplicationQuality: 'provider_id', deliveryStatus: 'received', direction: 'inbound', inboundSeq: String(index + 1),
      ingestedAt: '2026-10-20T12:00:00.000Z', occurredAt: '2026-10-20T12:00:00.000Z', providerMessageId: String(index), replyToId: null, source: 'live'
    })), nextCursor: null, snapshot } });
    return route.fulfill({ json: { conversation, channelCapabilities: {}, snapshot } });
  });
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(BASE_URL);
  await expect(page.locator('.conversation-card').first()).toBeVisible();
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => {
      const column = document.querySelector('.conversation-column')!;
      const filterList = document.querySelector('.list-tools')!;
      const bounds = filterList.getBoundingClientRect();
      const filters = Array.from(filterList.querySelectorAll<HTMLElement>('.filter-pill'));
      return {
        columnWidth: column.getBoundingClientRect().width,
        filtersFit: filters.every(filter => {
          const rect = filter.getBoundingClientRect();
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        })
      };
    });
    expect(layout.columnWidth).toBeGreaterThan(336);
    expect(layout.filtersFit).toBe(true);
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const mobileList = await page.evaluate(() => {
      const filterList = document.querySelector('.list-tools')!;
      const bounds = filterList.getBoundingClientRect();
      const filters = Array.from(filterList.querySelectorAll<HTMLElement>('.filter-pill'));
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        filtersFit: filters.every(filter => {
          const rect = filter.getBoundingClientRect();
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        })
      };
    });
    expect(mobileList.pageOverflow).toBeLessThanOrEqual(1);
    expect(mobileList.filtersFit).toBe(true);
  }
  await page.setViewportSize({ width: 1920, height: 900 });
  expect(await page.locator('.conversation-list').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.locator('.conversation-card').first().click();
  await expect(page.locator('.thread-contact h2')).toBeVisible();
  await expect(page.locator('.message-bubble').first()).toBeVisible();
  expect(await page.locator('.message-history').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  for (const width of [1920, 320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const sizes = await page.evaluate(() => {
      const heading = document.querySelector('.thread-contact h2')!;
      const header = document.querySelector('.thread-header')!;
      const bubble = document.querySelector('.message-bubble p')!;
      return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        headingRight: heading.getBoundingClientRect().right, headerRight: header.getBoundingClientRect().right,
        bubbleOverflow: bubble.scrollWidth - bubble.clientWidth, whiteSpace: getComputedStyle(bubble).whiteSpace };
    });
    expect(sizes.pageOverflow).toBeLessThanOrEqual(1);
    expect(sizes.headingRight).toBeLessThanOrEqual(sizes.headerRight + 1);
    expect(sizes.bubbleOverflow).toBeLessThanOrEqual(1);
    expect(sizes.whiteSpace).toBe('pre-wrap');
  }
});

test('reduced motion: sin animación ni transición activa', async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'a11y-keyboard') {
    test.skip();
    return;
  }
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
  // Fuerza prefers-reduced-motion por si el project no lo propaga.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  const duration = await page.evaluate(() => {
    const el = document.querySelector('.rail-link');
    if (!el) return null;
    const raw = getComputedStyle(el).transitionDuration;
    // Puede venir en "s" o "ms"; normalizar a segundos.
    const val = parseFloat(raw);
    return raw.endsWith('ms') ? val / 1000 : val;
  });
  expect(duration).not.toBeNull();
  // .01ms = 0.00001s; aceptamos <= 0.001s como "sin transición".
  expect(duration!).toBeLessThanOrEqual(0.001);
});

test('zoom 200%: sin overflow horizontal', async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'a11y-keyboard') {
    test.skip();
    return;
  }
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
  // Aplica zoom 200% real vía CSS zoom (afecta layout, no solo visual).
  await page.evaluate(() => { document.body.style.zoom = '2'; });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'overflow horizontal con zoom 200%').toBeLessThanOrEqual(1);
});

test('drawer: Escape cierra, foco vuelve al disparador, Tab queda atrapado', async ({ page }, testInfo) => {
  if (testInfo.project.name !== '390-light') {
    test.skip();
    return;
  }
  // Mock API: sembrar conversación y mensajes sin depender del gateway.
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
    if (url.pathname.endsWith('/messages')) {
      return route.fulfill({ json: { items: [], nextCursor: null, snapshot: { dataEpoch: '44444444-4444-4444-8444-444444444444', seq: '2' } } });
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
  const trigger = page.locator('.details-toggle');
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'Detalles del contacto' });
  await expect(drawer).toBeVisible();
  // El foco va al primer control del drawer (botón cerrar), no al aside.
  await expect(page.getByRole('button', { name: 'Cerrar detalles' })).toBeFocused();
  // Tab no sale del drawer (trap).
  await page.keyboard.press('Tab');
  const stillInside = await page.evaluate(() => !!document.activeElement?.closest('#contact-details-drawer'));
  expect(stillInside).toBe(true);
  // Escape cierra y devuelve foco al disparador.
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
});
