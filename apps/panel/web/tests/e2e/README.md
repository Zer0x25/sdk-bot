# U0 — Pruebas visuales y de accesibilidad (panel React)

E2E con **Playwright** + **axe-core** para `/inbox`. Estrategia **headless-first**:
rápida por defecto, headed solo cuando se necesita ver el render real.

## Cobertura (7 projects, 4 workers paralelos, ~2 min)

| Project | Qué cubre |
|---|---|
| `390-light`, `390-dark` | axe WCAG 2.1 AA en 6 páginas, viewport móvil |
| `1440-light`, `1440-dark` | axe WCAG 2.1 AA en 6 páginas, viewport escritorio |
| `320-system`, `1440-system` | Capturas + overflow horizontal, tema system |
| `a11y-keyboard` | Teclado (toggle + skip-link), reduced motion, zoom 200% |

Total: 24 axe + 12 capturas + 2 teclado = **38 tests**.

## Requisitos

- Node 22.13+ y dependencias (`npm ci`).
- Chrome del sistema (`google-chrome`). No requiere Chromium de Playwright.

## Ejecutar headless (por defecto)

```bash
cd apps/panel
npm run test:e2e
```

## Ejecutar headed (solo si necesitas ver el render)

```bash
npx playwright test --config web/playwright.config.ts --headed
```

Un project concreto:

```bash
npx playwright test --config web/playwright.config.ts --project=1440-dark
```

## Resultados

- Reporte HTML: `apps/panel/web/playwright-report/`
- Capturas: `apps/panel/test-results/`
- Hallazgos axe adjuntos como JSON por test.

## Cobertura descartada (justificada)

- **768/1024 en axe**: los breakpoints CSS son 1160/760/380; 390 cubre móvil y 1440 escritorio. Intermedios sin valor de axe distinto.
- **system en axe**: resuelve a light/dark; ya cubierto por projects explícitos.
- **Capturas en 390/768/1024**: 320 y 1440 son los extremos; intermedios sin evidencia adicional.