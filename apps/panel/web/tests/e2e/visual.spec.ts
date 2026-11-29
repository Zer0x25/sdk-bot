import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';

/**
 * U0 — Evidencia visual y navegación por teclado.
 * - Capturas/overflow: solo en projects *-system (320 y 1440).
 * - Teclado (toggle + skip-link): solo en project a11y-keyboard.
 */
const pages = ['/', '/summary', '/contacts', '/channels', '/assistant', '/system'];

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