# F4 — Usabilidad móvil de bandeja y contactos

Fecha: 2026-12-02.

## Cambios

- La barra móvil usa dos filas de cuatro destinos. Los siete enlaces conservan su
  etiqueta visible y destino; tema queda como octavo control. Cada enlace conserva
  un área mínima de 44 px y el contenido reserva espacio para la barra y el área
  segura inferior.
- Contactos muestra las etiquetas Canal, Permiso, Perfil IA y Conversación en cada
  tarjeta móvil. Los encabezados de tabla permanecen disponibles para tecnologías
  de asistencia. A 320 px los campos se apilan; a 390 px usan dos columnas.
- La búsqueda de Contactos conserva altura de control en el layout en columna; ya
  no consume los 260 px del `flex-basis` de escritorio.

## Validación

- Playwright con API simulada, 320 × 720 (`320-system`) y 390 × 844 (`390-light`):
  destinos/etiquetas dentro del viewport, targets de 44 px, labels de tarjeta,
  búsqueda de 44–52 px, Tab/Enter desde el skip-link por Navegación hasta Contactos,
  foco visible en búsqueda y regreso a Bandeja. Sin desborde horizontal.
- Capturas adjuntas al reporte de Playwright; se revisaron en ambas dimensiones.
- axe en Contactos: 390 claro/oscuro y 1440 claro/oscuro, 4/4.
- Panel: lint, typecheck, build, prueba enfocada de Contactos (3/3) y
  `git diff --check` pasan.
- El primer `npm run check` corrió mientras se integraba la bandeja y reportó
  Vitest 71/72; falló la aserción de `Tomar control` del caso human sin propietario.
  Tras integrar la corrección, completar el fixture de sesión y exigir TakeControl
  explícito incluso para `control:override`, el check final (`cd apps/gateway &&
  npm run check`) terminó con exit 0: Panel 75/75, `panelWebBuild` 1/1, Gateway
  624/624, lint, typecheck y build Vite pasan.

Las comprobaciones de viewport usan Chrome headless con API simulada; no prueban
un dispositivo físico ni teclado virtual móvil. No se conectó ningún canal.
