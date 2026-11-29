import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';

/**
 * U0 — Barrido de accesibilidad (axe) sobre las páginas principales del panel.
 * Solo corre en projects de tema (390-light, 390-dark, 1440-light, 1440-dark).
 * No se usa networkidle porque el panel hace polling/SSE; se espera
 * domcontentloaded + hidratación de React (skip-link).
 */
const routes = [
  { path: '/', name: 'bandeja' },
  { path: '/summary', name: 'resumen' },
  { path: '/contacts', name: 'contactos' },
  { path: '/channels', name: 'canales' },
  { path: '/assistant', name: 'asistente' },
  { path: '/system', name: 'sistema' }
];

for (const route of routes) {
  test(`axe: ${route.name} sin violaciones`, async ({ page }, testInfo) => {
    // Solo en projects de tema (no en system/keyboard).
    if (!testInfo.project.name.match(/\d+-(light|dark)$/)) {
      test.skip();
      return;
    }
    await page.goto(`${BASE_URL.replace(/\/$/, '')}${route.path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.skip-link', { state: 'attached', timeout: 15_000 });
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