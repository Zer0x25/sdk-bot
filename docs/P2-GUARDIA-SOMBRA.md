# P2 — Guardia OOC determinista y clasificador en sombra

Fecha: 2026-12-16. Estado: **implementada** (P3 añade `enforce`, regeneración,
fallback y handoff en [P3-GUARDIA-ENFORCE.md](P3-GUARDIA-ENFORCE.md)).
Spec: [SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md).
Decisión: [ADR-011](adr/011-persona-virtual.md). Antecedente:
[P1-PERSONA-POLITICA-RUNTIME.md](P1-PERSONA-POLITICA-RUNTIME.md).

## Qué quedó implementado

- **Motor determinista multilingüe (español, inglés y portugués)** en
  `apps/brain/persona_guard.py`. Las reglas tienen IDs estables y exigen
  contexto de primera persona, sistema o error; no se disparan por palabras
  sueltas como «modelo», «sistema» o «Gemini» en conversación normal.
  - `AI-001`/`AI-002`: autorrevelación de IA/bot/modelo/proveedor.
  - `META-001`/`META-002`/`META-003`: prompt, instrucciones del sistema,
    ventana de contexto, tokens o política interna.
  - `TOOL-001`/`TOOL-002`/`TOOL-003`: JSON de herramienta, errores de
    API/proveedor, timeout o nombre de proveedor en contexto de error.
  - `ID-001`/`ID-002`/`ID-003`: niega el nombre del perfil, se llama de otra
    forma o se presenta como asistente genérico.
  - `CAP-001`: «no puedo ver/escuchar/enviar/recordar» sin necesidad.
  - `FMT-001`/`FMT-002`: Markdown, encabezados, código, enlaces, negritas o
    listas largas.
  - `SAFE-001`: rechazos genéricos fuera de personaje.
  - `IMP-001`: suplantación explícita de un tercero o de un cargo público.
  - `HIGH-001`…`HIGH-005`: autolesión, emergencia médica, legal/fraude/abuso,
    menores y verificación de identidad. Se evalúan también en el mensaje del
    contacto para priorizar seguridad.
  - `DISC-001`: divulgación permitida por la política ante pregunta directa.
  - `BEN-001`: señal débil/benigna registrada para revisar falsos positivos.
- **Categorías cerradas y acciones previstas:** `allow`, `rewritten`,
  `regenerated`, `fallback`, `handoff` y `blocked`. En P2 la acción se registra
  como `shadowVerdict`/veredicto del evento; la respuesta siempre se guarda y
  se devuelve porque la ejecución es sombra.
- **Política de divulgación respetada:** en modo `assistant` o con
  `disclosure=always`, o con pregunta directa y `on_direct_question`, la
  autorrevelación no se marca OOC; si hubo pregunta directa queda
  `disclosure_required`. Con `never_except_safety` la autorrevelación sigue
  siendo OOC salvo que la situación sea de alto riesgo (donde se permite romper
  la persona y se deriva).
- **Clasificador con el mismo modelo y proveedor:** se consulta solo con
  `persona.guard.classifier=always` o `on_suspicion` cuando hay regla ambigua o
  señal débil. Recibe solo texto candidato + mensaje + política mínima (sin
  perfil ni otros contactos), exige JSON estricto, usa
  `persona.guard.timeout_ms` (500–5000 ms), máximo 200 tokens de salida y
  presupuesto `persona.cost.max_model_calls_per_turn`. Si falla o agota
  presupuesto se conserva el veredicto determinista y se marca
  `classifierFailed` cuando correspondió; las reglas fuertes no se sobrescriben
  por un `allow` del clasificador.
- **Ejecución en sombra sobre `POST /generate-reply`:**
  - La guardia corre después de generar y antes de `save_generation`; en P2 no
    altera el texto, el estado ni el código HTTP.
  - Si la persona o la guardia están desactivadas, no se evalúa ni se registra
    nada y la respuesta no incluye `persona_guard`.
  - Con la guardia activa, la respuesta conserva `response` y añade
    `persona_guard`: `verdict: "allow"` (resultado real en sombra),
    `shadowVerdict` (acción prevista), categorías, reglas, `attempts: 0`,
    `fallbackUsed: false`, `handoffRequired: false`, `guardMode: "shadow"`,
    clasificador, `classifierFailed` y latencia.
- **Eventos `persona_guard_events` en `brain/memory.db`:**
  - Campos: `id`, `generation_id`, `profile_key`, `mode`, `guard_mode`,
    `verdict` (acción prevista/ejecutada), `categories`, `rule_ids`, `attempts`,
    `classifier`, `classifier_failed`, `latency_ms`, `text_sha256`, `excerpt`
    redactado (máx. 200 caracteres; email/URL/teléfono redactados), `enforced`,
    `false_positive` y `created_at`.
  - Nunca guarda el texto completo; la retención usa
    `persona.guard.events_retention_days` (90 días por defecto, 7–180), se
    barre al arrancar y en cada ciclo de retención, y el reset de fábrica purga
    los eventos en la misma transacción que la memoria derivada (con recibo
    `clearedGuard` idempotente).
- **API interna del Brain y API firmada del Gateway (`admin:write`):**
  - `GET /persona/stats` → `GET /api/v1/persona/stats`: total, allow,
    rewritten, regenerated, fallback, handoff, blocked, falsos positivos
    reportados y tasa, latencia p50/p95, retención, estado de política y modo
    efectivo de guardia.
  - `GET /persona/guard/events` → `GET /api/v1/persona/guard/events`: página
    con cursor opaco, límite 1–100 y orden descendente.
  - `PATCH /persona/guard/events/{eventId}` →
    `PATCH /api/v1/persona/guard/events/{eventId}`: marca/desmarca
    `falsePositive`; no cambia la política.
  - `POST /persona/guard/test` → `POST /api/v1/persona/guard/test`: consola
    que evalúa un texto con el mismo motor, sin enviar ni registrar eventos;
    admite `userText` opcional y `profileKey`.
- **Panel «Persona»:** nueva sección «Guardia OOC» con consola de prueba
  (texto candidato, mensaje opcional, veredicto, categorías, reglas, clasificador
  y latencia), tarjetas de métricas, lista de eventos recientes y botón para
  marcar/desmarcar falsos positivos con aviso de que la política no cambia
  automáticamente. La UI y los catálogos indican que P2 ejecuta en sombra y que
  «Aplicar bloqueo» se conectará en la siguiente fase.
- **Contratos compartidos:** nuevos `PersonaGuardVerdict`, `PersonaGuardMode`,
  `PersonaGuardCategory`, `PersonaGuardClassifier`, `PersonaGuardRuleId`,
  `PersonaGuardInfo`, `PersonaGuardTestRequest/Response`,
  `PersonaGuardEvent`, `PersonaGuardEventsQuery/Response`,
  `PersonaGuardEventPatchRequest` y `PersonaGuardStatsResponse`; OpenAPI,
  `generated.d.ts` y `npm ci` en gateway/panel actualizados.

## Límites de la unidad

- **No bloquea ni regenera todavía.** El modo `enforce`, la regeneración
  acotada, el fallback en personaje, el handoff idempotente y el estado
  `blocked` de generación llegan en P3.
- La guardia se ejecuta en `POST /generate-reply` (ruta de la arquitectura de
  destino), no en el `/chat` legado.
- Los interruptores por categoría no se exponen aún; las categorías de
  seguridad dura (`third_party_impersonation`, `high_stakes`) permanecen
  siempre activas cuando la guardia está encendida.
- Marcar un falso positivo es solo auditoría/CRITERIO humano; no ajusta reglas
  ni la política automáticamente.
- La wiki general y la curación quedaron implementadas en P4
  ([P4-MEMORIA-GENERAL-CURACION.md](P4-MEMORIA-GENERAL-CURACION.md)).

## Verificación ejecutada

- Contratos: `npm run contracts:generate` y `npm run check` (26 tests).
- Brain: `ruff check .` y `pytest tests/ -q` (197 tests, incluidos 33 de
  `tests/test_persona_guard.py`: reglas multilingües, benignos, divulgación,
  clasificador/fallos/timeout, sombra en `generate-reply`, presupuesto,
  consola, paginación, falso positivo, métricas, retención y reset).
- Gateway: `npm run check` (lint, typecheck, panel check, 710 tests incluidos
  `tests/personaGuard.test.js`) y `bash ../../deploy/linux/tests/dev-smoke.sh`.
- Panel: `npm run check` (167 tests y build Vite), incluidos 9 tests de
  `PersonaPage`.

## Siguiente paso

P3: hacer efectivo `enforce` antes de `save_generation`/envío con regeneración
acotada por `persona.guard.max_regenerations`, fallback en personaje, handoff
idempotente, estado `blocked` de generación y ausencia de texto OOC en el
Gateway.
