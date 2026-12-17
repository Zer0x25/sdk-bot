# P3 — Guardia OOC en enforce, regeneración, fallback y handoff

Fecha: 2026-12-16. Estado: **implementada** (wiki general y curación quedan para
P4). Spec: [SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md). Decisión:
[ADR-011](adr/011-persona-virtual.md). Antecedentes:
[P1-PERSONA-POLITICA-RUNTIME.md](P1-PERSONA-POLITICA-RUNTIME.md) y
[P2-GUARDIA-SOMBRA.md](P2-GUARDIA-SOMBRA.md).

## Qué quedó implementado

- **Modo `enforce` efectivo en `POST /generate-reply`:** cuando
  `persona.enabled=true`, `persona.guard.enabled=true` y
  `persona.guard.mode=enforce`, la guardia decide antes de `save_generation` y
  antes de que el Gateway reciba texto enviable.
  - `allow`: guarda y devuelve la respuesta original con `persona_guard`.
  - `regenerated` / `rewritten`: regeneración acotada con prompt correctivo
    interno (respuesta fallida en el historial + IDs de regla + instrucciones de
    persona, sin Markdown, sin revelar sistema/IA y en 1–2 frases). La nueva
    respuesta vuelve a pasar por la guardia.
  - `fallback`: texto breve seguro por categoría (`in_character`), guardado como
    respuesta de la generación para que el replay sea idempotente. El texto
    original OOC nunca se guarda ni se devuelve.
  - `handoff` / `blocked`: no hay texto enviable; se devuelve
    `409 PERSONA_GUARD_BLOCKED` con `categories`, `rule_ids`,
    `handoff_required`, `verdict` y `generation_id`. La generación queda
    `invalidated` con `block_detail` persistido; un reintento con el mismo
    `generation_id` y fingerprint devuelve el mismo 409 sin regenerar ni volver
    a llamar al proveedor.
- **Límites respetados:**
  - `persona.guard.max_regenerations` (0–2, default 1). Si se agota, se aplica
    fallback; no hay bucle.
  - Presupuesto `persona.cost.max_model_calls_per_turn`: cuenta generación,
    búsqueda de memoria, clasificador y cada regeneración. Si se agota, no se
    llama al clasificador/regenerador y se aplica fallback determinista.
  - Si el proveedor falla durante la regeneración o devuelve vacío, se usa
    fallback; nunca se envía el texto original.
  - `persona.guard.fallback` (`in_character|handoff|silence`):
    - `in_character`: fallback breve y seguro (sin prometer acciones).
    - `handoff`: 409 `PERSONA_GUARD_BLOCKED` con `handoff_required: true`.
    - `silence`: 409 con `handoff_required: false`; el Gateway no envía nada al
      contacto, alerta al admin y pausa la conversación para revisión.
- **Reglas de seguridad y casos especiales:**
  - `high_stakes` (autolesión, emergencia médica, legal/fraude/abuso, menores,
    verificación de identidad; también en el mensaje del contacto) → handoff
    inmediato, sin regeneración de fantasía.
  - `third_party_impersonation` → `blocked` con `handoff_required: true`, sin
    regeneración.
  - `identity_break` persistente tras las regeneraciones agotadas → handoff.
  - `tool_error` → fallback directo según política.
  - La divulgación permitida por modo/política o pregunta directa sigue
    considerándose `allow`/`disclosure_required`; el kill switch
    (`persona.enabled=false` o `persona.guard.enabled=false`) omite la guardia y
    conserva el comportamiento actual.
- **Metadatos y eventos:** la respuesta 200 incluye `persona_guard` con veredicto
  real (`allow|rewritten|regenerated|fallback`), categorías, reglas, `attempts`,
  `fallbackUsed`, `handoffRequired`, `guardMode`, clasificador, fallo de
  clasificador y latencia. El evento de `persona_guard_events` registra el
  veredicto final (`allow|rewritten|regenerated|fallback|handoff|blocked`),
  intentos, modo real y `enforced: true`; para fallback usa el texto entregado y
  para bloqueos el último candidato rechazado (hash + extracto redactado, sin
  texto completo). `GET /persona/stats` y la consola reflejan el modo efectivo.
- **Gateway seguro ante bloqueos:**
  - `requestBrain` conserva `detail.code` y el objeto `detail` de errores 409.
  - Al recibir `PERSONA_GUARD_BLOCKED`, `processAIChat` no registra un fallo de
    Brain ni encola el mensaje; llama a `pauseForPersonaGuard`.
  - Con control SQLite activo se usa `controlService.guardHandoff`, que escribe
    de forma idempotente `automationMode=human`, `handoffReason=customer_request`
    y un evento `control.changed` auditable **sin** llamar a
    `drainConversation` (evita el deadlock con la generación activa). Sin control
    SQLite cae al estado legacy `handoff`.
  - El admin recibe alerta con categorías/reglas/acción/generación (nunca el
    texto OOC). Si `handoff_required=true`, el contacto recibe el aviso de
    derivación a humano; si es `false` (silencio), no se le envía nada. El
    mensaje bloqueado nunca llega al transporte.
- **Panel y catálogo:** `persona.guard.mode=enforce` vuelve a mostrar «Aplicar
  bloqueo»; la ayuda de la página «Persona» y la consola explican la diferencia
  entre sombra y enforce y la acción aplicada.
- **Contratos:** `ErrorCode` incorpora `PERSONA_GUARD_BLOCKED`; el resto de
  contratos de guardia ya cubría los metadatos y eventos de P3.

## Límites de la unidad

- La guardia sigue ejecutándose en `POST /generate-reply` (flujo de la
  arquitectura de destino), no en el `/chat` legado.
- El handoff reutiliza el motivo existente `customer_request` del esquema de
  control para no forzar una migración de `CHECK` en SQLite; el detalle de la
  causa queda en el evento de guardia y en la alerta al admin.
- El fallback `in_character` usa textos breves y seguros integrados (no todavía
  textos por perfil del sidecar, que llega en P5).
- Wiki general y curación quedaron implementadas en P4
  ([P4-MEMORIA-GENERAL-CURACION.md](P4-MEMORIA-GENERAL-CURACION.md)); los
  overrides por contacto, el sidecar por perfil y la analítica avanzada se
  implementaron en P5
  ([P5-OVERRIDES-SIDECAR-ANALITICA.md](P5-OVERRIDES-SIDECAR-ANALITICA.md)).

## Verificación ejecutada

- Contratos: `npm run check` (26 tests).
- Brain: `ruff check .` y `pytest tests/ -q` (205 tests; 8 nuevos de
  `tests/test_persona_guard_enforce.py`).
- Gateway: `npm run check` (lint, typecheck, panel check y 715 tests; 4 nuevos
  de `tests/personaGuardEnforce.test.js` y 1 de `controlService.test.js`).
- Panel: 167 tests y build Vite dentro de `panel:check`.
- `bash ../../deploy/linux/tests/dev-smoke.sh` OK.

## Siguiente paso

P4: wiki general (`persona.memory.general.enabled`) con carga manual y
propuestas en `pending_review`, y curación nocturna
(`persona.memory.curation.enabled`) con poda de `superseded`/`retracted` y
liberación de cuota.
