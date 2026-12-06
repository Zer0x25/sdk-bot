# Auditoría de salud y factorización de código — V1

Fecha: 2026-12-05.
Alcance: `apps/gateway`, `apps/panel`, `apps/brain`, `packages/contracts`.
Método: métricas estáticas (LOC, tamaño de archivo, nº de métodos/casos),
duplicación literal, acoplamiento y revisión de los puntos calientes. No es una
auditoría de seguridad ni de rendimiento; se centra en mantenibilidad y en
reducir la superficie de bugs futuros.

## 1. Estado de partida (evidencia)

- Pruebas: Gateway **664**, Panel **140**, Brain **111**; contratos **20/20**.
- Bugs abiertos en `BACKLOG.md`: **0**. `npm audit` (deps de producción): **0**.
- LOC (sin tests ni scripts): gateway **~20.7k**, panel `web/src` **~12.5k**,
  brain **~3.6k**.
- Archivos grandes (gateway): `conversations/worker.js` **2887**,
  `sessionApi.js` **1526**, `internalBus.js` **1264**, `whatsappAdapter.js` 865,
  `messageHandler.js` 855, `brainService.js` 773, `telegramAdapter.js` 701.
- Archivos grandes (panel): `InboxPage.tsx` 840, `SystemPage.tsx` 826,
  `ConversationThread.tsx` 815, `ProvidersPage.tsx` 793, `SettingsPage.tsx` 758.
- Duplicación: **5** copias de `requestJson` y **6** de `isRecord` en el panel
  (settings, assistant, providers, system, channels), con diferencias sutiles de
  timeout (10 s vs 15 s), formato de error y validación de cuerpo.

## 2. Hallazgos por severidad

### Alta (estructural)

- **H1 — `worker.js` es un módulo-dios (2887 LOC).** Un único `dispatch(method)`
  enruta ~70 operaciones de dominios distintos (captura Telegram, mensajes,
  conversaciones, adjuntos, control/takeover, intents de salida, herramientas IA,
  import/cutover de control, eventos, diagnóstico, backup, mantenimiento). Está
  cubierto por muchos tests (`conversation*.test.js`, `control*.test.js`), lo que
  permite partirlo con red de seguridad.
- **H2 — `sessionApi.js` (1526 LOC).** Concentra `/v1/ai/*`, perfiles, herencia y
  más. Conviene separar en routers por dominio.
- **H3 — `internalBus.js` (1264 LOC).** Mezcla transporte, firmado, pairing y
  endpoints; separar el plano de transporte del registro de rutas.

### Media

- **M1 — Componentes de panel de 800+ LOC** (`InboxPage`, `SystemPage`,
  `ConversationThread`). Extraer hooks y subcomponentes reduce acoplamiento y
  facilita pruebas.
- **M2 — Duplicación HTTP en el panel** (`requestJson`/`isRecord`/`jsonInit`).
  **Corregido en esta unidad (U1).**
- **M3 — `brain/main.py` (1041 LOC).** Dividir en módulos (rutas, ciclo de vida,
  proveedores) sin cambiar el contrato HTTP.

### Baja

- **L1 — Tests muy grandes** (`App.test.tsx` 1009). Aceptable; conviene no
  crecer más y separar por suite.
- **L2 — Falta una puerta de salud de código en CI.** No hay métricas de
  complejidad ni de duplicación que impidan regresiones estructurales.

## 3. Plan priorizado (unidades revisables)

- **U1 (hecha) — Consolidar el cliente HTTP del panel.** `lib/http.ts` centraliza
  `isRecord`, `requestJson` y `jsonInit`; cada feature conserva su clase de error
  y mensajes vía `makeError`. Elimina 5 copias y 6 `isRecord`.
- **U2 (cerrada) — Partir `worker.js` por dominio.** 12 dominios extraídos:
  - Metadatos de adjuntos → `attachmentMeta.js` (`createAttachmentMetaStore`).
  - Eventos (lectura) → `events.js` (`createEventStore`).
  - Conversaciones (lectura) → `conversationQuery.js` (`createConversationQuery`).
  - Mensajes (lectura + markRead) → `messageQuery.js` (`createMessageQuery`).
  - Herramientas IA (auditoría idempotente) → `assistantTools.js` (`createAssistantToolStore`).
  - Política de control → `controlPolicy.js` (`createControlPolicy`; se desestructura).
  - Contexto IA → `aiContext.js` (`createAiContext`; se desestructura).
  - Intents de salida (lectura) → `outboundQuery.js` (`createOutboundQuery`; se desestructura).
  - Control (lectura) → `controlQuery.js` (`createControlQuery`; se desestructura).
  - Escritura de intents de salida → `outboundWrites.js` (`createOutboundWrites`; se desestructura).
  - Escritura de takeover + clearAIContext → `takeoverWrites.js` (`createTakeoverWrites`; se desestructura).
  - Mantenimiento (purge/diagnostics/backup) → `maintenance.js` (`createMaintenanceStore`).
  El store de blobs `./attachments.js` (init/store/close) queda intacto.
  `worker.js` **2887 → 1835 LOC (−36%)**; `dispatch` sigue como fachada.
  Se dejan fuera, a propósito, `recoveryCheckpoint` (grande y muy acoplado),
  `pauseMaintenance` (estado del módulo), captura Telegram, ediciones de mensajes,
  subdominio `resume` e import/cutover: bajo valor / alto acoplamiento.
- **U3 (parcial, pausada) — Dividir `sessionApi.js`.** Extraídos:
  - Helpers puros de cursor/SSE → `sessionApiStream.js` (`createStreamHelpers`).
  - Sub-router `/v1/ai/*` → `sessionApiAi.js` (`createAiRouter`).
  - Sub-router de perfiles → `sessionApiProfiles.js` (`createProfilesRouter`).
  `sessionApi.js` 1526 → 1321 LOC. **Pausada aquí**: el router de conversaciones
  (~500 LOC, lo más acoplado) queda para una unidad dedicada (U3b).
- **U3b (hecha) — Router de conversaciones de `sessionApi.js`.** Extraídos:
  - Stream SSE `/v1/events` → `sessionApiEvents.js` (`createEventStream`).
  - Router de conversaciones (adjuntos, bandeja, detalle, assistance, mensajes,
    control/takeover, conciliación de salidas, búsqueda, lectura, operaciones) →
    `sessionApiConversations.js` (`createConversationsRouter`).
  `sessionApi.js` 1321 → 514 LOC (−61%). Los helpers de proyección
  (`contactProjection`, `projectConversation`, `capabilityFor`) se quedan en
  `sessionApi.js` (los importan tests) y se inyectan al router.
- **U4 (parcial) — Separar transporte y rutas en `internalBus.js`.** U4a extrae
  dominios cohesivos de bajo acoplamiento:
  - Tail SSE de logs → `internalBusLogs.js` (`streamLogs`, `findActiveLogFile`).
  - Dominio de contactos → `internalBusContacts.js` (`createContactStore`).
  `internalBus.js` 1264 → 1057 LOC (−16%). **Pausada aquí**: el corte
  transporte/rutas (`routeApi`, ~387 LOC) y la máquina de estado pairing/QR
  (setSock/handleConnectionUpdate/`/qr/refresh`) quedan para U4b por su alto
  acoplamiento y criticidad (camino WhatsApp).
- **U5 (hecha) — Descomponer páginas grandes del panel.** Extracciones seguras
  (selectores/formatters puros y subcomponentes presentacionales; el estado y
  los refs de `React.memo` se mantienen):
  - `system/systemFormat.ts` (tipos + helpers puros + constantes) y
    `system/FactoryResetModal.tsx` (modal destructivo). `SystemPage.tsx`
    826 → 723 LOC.
  - `inbox/inboxSelectors.ts` (`mergeMessages`, `mergeVisibleMessages`,
    `latestInboundSeq`, `asError`). `InboxPage.tsx` 840 → 824 LOC.
- **U5b (hecha) — Resto de páginas grandes.** Extracciones de helpers puros y
  subcomponentes presentacionales (estado/refs intactos):
  - `inbox/threadFormat.ts`, `inbox/ErrorPanel.tsx`,
    `inbox/ContactDetailsDrawer.tsx`, `inbox/MessageSearchPanel.tsx`.
    `ConversationThread.tsx` 815 → 712 LOC.
  - `providers/providersFormat.ts`. `ProvidersPage.tsx` 793 → 653 LOC.
  - `settings/settingsFormat.ts`. `SettingsPage.tsx` 758 → 693 LOC.
- **U6 (parcial) — Dividir `brain/main.py`.** Extraído `models.py` con los 12
  esquemas Pydantic (contrato HTTP intacto; `main.py` los reexporta). `main.py`
  1041 → 966 LOC.
- **U6b (hecha) — Singleton/lock.** Extraído `singleton.py` autocontenido
  (logger/puerto/lock propios; ensure_singleton/handle_shutdown_signal/
  read/write/remove_lock). `main.py` reexporta los nombres que usa
  `test_instance_lock.py` (actualizado para hacer monkeypatch sobre `singleton`).
  `main.py` 966 → 869 LOC.
- **U6c (hecha) — Rutas IA.** Extraídas a `routes_ai.py` (`create_ai_router(
  ai_store, audio_store)` → `APIRouter`; helpers IA como closures, endpoints
  `/ai/*`). `main.py` hace `app.include_router(...)`; imports IA sobrantes
  eliminados. `main.py` 869 → 607 LOC (−42% total desde 1041). Contrato HTTP
  intacto.
- **U7 (hecha) — Puertas de salud en CI.**
  - Duplicación: `jscpd` (devDep raíz) + `jscpd.json` (umbral 2%, min 6 líneas/60
    tokens, excluye tests/dist/estado). Script `npm run check:dup` y paso en el
    job `contracts` de CI. Actual **1.2%** → pasa hoy y bloquea regresiones.
  - Complejidad: regla `complexity` `warn` (umbral 40) en el ESLint del gateway
    como señal advisory de hotspots (no bloquea; máx actual 270 en el router de
    conversaciones).
  - `knip` (código muerto) se añade como **advisory** (`knip.json` con
    workspaces + script `check:deadcode` + paso CI no bloqueante). Afinado:
    `worker.js` y tests como entries (requeridos dinámicos / Vitest),
    `pino-roll`/`web-vitals` en `ignoreDependencies`, `deploy/**` ignorado.
    Baseline: **0 archivos sin uso** (se borró `SectionPlaceholder.tsx`),
    56 exports y 39 tipos sin uso (advisory); 0 deps sin uso, 0 imports sin
    resolver.

## 4. U1 — Detalle y verificación

- Nuevo `apps/panel/web/src/lib/http.ts`:
  - `isRecord`, `jsonInit`.
  - `requestJson(pathname, init, { signal, timeoutMs, makeError, validateBody })`
    con `AbortSignal.timeout` + `AbortSignal.any`, clasificación
    `timeout|network|invalid_json|http|invalid_body` y `makeError` por feature.
- Migrados: `settings`, `assistant`, `providers`, `system`, `channels`.
  Comportamiento observable intacto (clases de error, códigos y mensajes).
- Verificación: Panel lint/typecheck/build verdes; **Panel 140/140**;
  `cd apps/gateway && npm run check` con Gateway **664/664**.

## 5. Criterios de aceptación de las unidades siguientes

- Sin cambio observable de contratos ni de mensajes de error.
- Suite existente verde (mismo número o más pruebas).
- Una unidad por commit, con evidencia en `SESSION-STATE.md`.
- No mover credenciales, sesiones, JSON, SQLite ni locks (inventario intacto).

## 6. Consolidación (cierre de la auditoría V1)

- **U1** cliente HTTP del panel; **U2** `worker.js` −36% (12 dominios);
  **U3+U3b** `sessionApi.js` 1526 → 514 (−66%, 5 submódulos);
  **U4a** `internalBus.js` −16% (logs + contactos);
  **U5** panel (selectores/formatters puros + `FactoryResetModal`);
  **U6** `brain/main.py` → `models.py` (1041 → 966);
  **U7** puertas CI (jscpd duplicación 2% + complejidad advisory).
- Verificación final: Panel **140/140**, Gateway **670/670** (exit 0),
  Brain **111/111**, Contratos **20/20**, lint/typecheck/build verdes;
  `main` sincronizado. `gateway` redesplegado en el cierre de U3b (resto de
  unidades son refactor puro/tooling, sin cambio de runtime).
- Follow-ups explícitos (fuera de V1): **U4b** (`routeApi` + máquina pairing/QR
  de `internalBus.js`), **U5b** (`ConversationThread`/`ProvidersPage`/
  `SettingsPage`), **U6b** (singleton/rutas IA de `main.py`), **knip** (código
  muerto) como gate.
- Los submódulos nuevos siguen el patrón de inyección de dependencias; no se
  movieron credenciales, sesiones, JSON, SQLite ni locks.