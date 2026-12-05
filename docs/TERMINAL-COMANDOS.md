# Terminal de comandos — auditoría y mejoras (U1–U4)

Fecha: 2026-12-05. Unidad: catálogo único, correcciones de comandos, endpoint
de catálogo y consola del panel más amigable. No se quitó ningún alias ni se
cambió la semántica de los comandos existentes.

## Auditoría (hallazgos)

- **Tres fuentes de verdad** que ya habían derivado:
  1. registro de aliases en `apps/gateway/handlers/commands/*.js`;
  2. `COMMAND_USAGE` + `buildMenu` en `handlers/commandHelpers.js`;
  3. `TELEGRAM_MENU_COMMANDS` en `services/telegramService.js`.
- `COMMAND_USAGE.info` y `COMMAND_USAGE.estado` no coincidían con lo que
  hacían `runInfo` y `runEstado`. El menú de Telegram omitía 7 comandos
  (`update`, `reset-clean`, `programar`, `sincronizar`, `exportar`, `info`,
  `init`).
- Pares de aliases confusos: `/reset` (limpiar memoria) vs `/reset-clean`
  (fábrica); `/start` (reanudar) vs `/init` (guía); prefijos de una letra
  (`/i` vs `/ia`, `/p` vs `/pf`/`/pg`, `/a` vs `/ag`, `/l` vs `/lc`,
  `/b` vs `/bd`, `/e` vs `/export`).
- `runBuscar`: una consulta sin letras ni números (p. ej. `???`) dejaba
  `cleanQuery=''` y `phone.includes('')` devolvía toda la agenda.
- `runExportar`: `c.estado.toUpperCase()` podía lanzar con un registro sin
  `estado`.
- `runListas` usaba `**negrita**`, que WhatsApp no renderiza.
- La consola del panel no tenía historial, autocompletado, copiar/limpiar,
  confirmación de destructivos ni persistencia; `/reset-clean` por consola no
  podía completar la doble confirmación (solo se intercepta en self-chat).
- El registro no tenía guarda contra alias duplicados (hoy no hay colisiones,
  pero un alias repetido se sobrescribía en silencio).

## Arquitectura nueva

`apps/gateway/handlers/commandCatalog.js` es la **única fuente de verdad** de
metadatos: clave canónica, categoría, descripción corta, uso completo,
ejemplos, aliases, `destructive` y superficies. Deriva:

- `COMMAND_USAGE` / `usageOf` / `syntaxError` (`commandHelpers.js`);
- el menú agrupado de `/e` (`buildMenu`, con aliases compactos);
- el menú del bot de Telegram (`telegramMenuCommands`);
- el catálogo del endpoint `GET /commands` (`listCommandCatalog`).

Los módulos `commands/*.js` usan `def(key, run)` para adjuntar su handler sin
repetir aliases. Añadir un comando = una entrada en el catálogo + `def(...)`.

El despachador (`commandHandler.js`) tiene guarda anti-duplicados, pasa
`command/key/surface` al handler y sugiere el comando más cercano ante un typo
(`findClosest`, distancia de Levenshtein acotada).

## Superficies

- **WhatsApp / Telegram self-chat**: sin cambios de flujo; se conservan todos
  los aliases. `/reset` mantiene su alias y ahora avisa de que no es
  `/reset-clean`.
- **Consola del panel** (`SystemPage.tsx`):
  - historial con `↑`/`↓` (máx. 50);
  - sugerencias por prefijo con `Tab`/clic (máx. 8);
  - chips de comandos rápidos;
  - copiar comando/respuesta y limpiar salida;
  - confirmación explícita para comandos `destructive`;
  - badge de comando/categoría y aviso si el comando no está en el catálogo.
- **Endpoint** `GET /commands` en el bus interno, proxyado por el panel como
  `/api/commands`. No requiere contrato v1 nuevo: es transporte interno.

## Correcciones

- `buscar` ya no devuelve toda la agenda ante consultas sin dígitos.
- `exportar` tolera registros sin `estado`.
- `listas` usa `*negrita*` válida para WhatsApp.
- Menú y descripciones de `info`/`estado` corregidos.
- Menú de Telegram derivado y completo (22 comandos).

## Límites

- El reset de fábrica sigue `FACTORY_RESET_DISABLED=true`
  (`services/factoryReset.js`); la consola no puede confirmarlo y lo redirige
  al bloque de Mantenimiento.
- El rate limit de la consola comparte bucket por `ADMIN_JID='admin-web@web'`;
  no distingue operadores. La identidad por operador es trabajo de F5/roles.
- La consola conserva la salida en memoria (máx. 30 entradas); no persiste
  entre recargas.

## Validación

- `cd apps/gateway && npm run check`: lint, typecheck, panel (lint/typecheck/
  140 pruebas Vitest/build) y **670 pruebas Node** en Node 24.19.0/Linux.
- Pruebas nuevas: `tests/commandCatalog.test.js` (catálogo único, menú,
  Telegram, `findClosest`, serialización) y `GET /commands` en
  `tests/internalBus.test.js`.
- Panel: `SystemPage.test.tsx` cubre sugerencias con `Tab` y confirmación de
  comando destructivo.