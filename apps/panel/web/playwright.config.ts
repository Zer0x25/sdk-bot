import { defineConfig, devices } from '@playwright/test';

/**
 * U0 — Pruebas visuales y de accesibilidad del panel React (/inbox).
 *
 * Estrategia headless-first (rápida):
 * - axe: 2 viewports (390, 1440) × 2 temas (light, dark) = 4 projects.
 * - capturas/overflow: 320 y 1440 en system = 2 projects.
 * - teclado, reduced motion, zoom 200%: 1 project dedicado.
 * - Total: 7 projects, workers paralelos, fullyParallel.
 *
 * Modo headed (solo si necesitas ver el render real):
 *   npx playwright test --config web/playwright.config.ts --headed
 * O fuerza un project concreto:
 *   npx playwright test --config web/playwright.config.ts --project=1440-dark
 *
 * Ejecutar headless (por defecto):
 *   npx playwright test --config web/playwright.config.ts
 *
 * Reportes: web/playwright-report/ (HTML) y web/test-results/.
 */
const BASE_URL = process.env.PANEL_BASE_URL ?? 'http://127.0.0.1:5201/inbox/';
// En local se usa el Chrome del sistema (channel: 'chrome'); en CI se fija
// PLAYWRIGHT_CHANNEL=chromium para usar el Chromium que descarga Playwright
// (`playwright install --with-deps chromium`) sin depender de un Chrome del host.
const CHANNEL = process.env.PLAYWRIGHT_CHANNEL === 'chromium' ? undefined : 'chrome';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  workers: 4,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    // axe: 2 viewports × 2 temas
    ...(['light', 'dark'] as const).flatMap((theme) =>
      [390, 1440].map((width) => ({
        name: `${width}-${theme}`,
        use: {
          ...devices['Desktop Chrome'],
          channel: CHANNEL,
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
          deviceScaleFactor: 1
        }
      }))
    ),
    // capturas/overflow: 320 y 1440 en system
    ...[320, 1440].map((width) => ({
      name: `${width}-system`,
      use: {
        ...devices['Desktop Chrome'],
        channel: CHANNEL,
        viewport: { width, height: width === 320 ? 720 : 900 },
        colorScheme: 'light' as const,
        deviceScaleFactor: 1
      }
    })),
    // teclado + reduced motion + zoom 200%
    {
      name: 'a11y-keyboard',
      use: {
        ...devices['Desktop Chrome'],
        channel: CHANNEL,
        viewport: { width: 1280, height: 800 },
        colorScheme: 'light',
        deviceScaleFactor: 2,
        reducedMotion: 'reduce'
      }
    }
  ],
  webServer: {
    // Host explícito: en CI `localhost` puede resolver a IPv6 (::1) y
    // Playwright sondea BASE_URL en 127.0.0.1, agotando el timeout.
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 5201 --strictPort',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 180_000,
    stdout: 'pipe',
    stderr: 'pipe'
  }
});