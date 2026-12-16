# P1 — Política runtime de persona y controles desde el panel

Fecha: 2026-12-16. Estado: **implementada** (sin guardia OOC efectiva, que
corresponde a P2/P3 de [SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md)).
Decisión de arquitectura: [ADR-011](adr/011-persona-virtual.md).

## Qué quedó implementado

- **Autoridad runtime en el Brain:** `apps/brain/persona.py` guarda
  `brain/persona_policy.json` de forma atómica (modo 0600), con
  `schemaVersion`, `policyVersion`, valores y auditoría acotada a 500 entradas.
  El archivo admite override de ruta por `BRAIN_PERSONA_CONFIG_PATH` para tests.
- **Activadores editables desde la UI:** `persona.enabled`, `persona.mode`,
  `persona.disclosure`, `persona.double.consent`, `persona.double.legal_review`,
  `persona.guard.enabled`, `persona.memory.enabled`,
  `persona.memory.general.enabled` y `persona.memory.curation.enabled` se
  guardan en la política. Las variables de entorno (por ejemplo
  `BRAIN_PERSONA_ENABLED=0`) son solo semilla cuando no hay override runtime:
  un valor guardado desde el panel las reemplaza en caliente sin reiniciar.
  «Restaurar» elimina el override y vuelve a la semilla/predeterminado.
- **Validación atómica:** tipo, rangos, enums, duplicados, claves desconocidas,
  `expectedVersion` (409 en conflicto), relación
  `facts_per_category <= facts_per_contact`, consentimiento obligatorio para
  `double` y revisión legal para `never_except_safety` en `double`. Un PATCH
  inválido no aplica ninguna clave ni incrementa versión.
- **Presets:** `recepcionista`, `conversacional` y `doble_virtual` se ofrecen
  desde la API y la UI; cargan cambios en el borrador con vista previa y no se
  aplican hasta guardar.
- **Efecto en el siguiente turno:**
  - `persona.enabled` + `persona.mode` + `persona.disclosure` añaden las
    instrucciones de identidad/divulgación al prompt de `/chat` y
    `/generate-reply`; con la persona apagada el prompt no cambia.
  - `persona.memory.enabled` sustituye en caliente a `BRAIN_CONTEXT_ENABLED`
    para `/memory/*` y `memory.search`; `/memory/stats` refleja el valor efectivo.
  - `persona.context.max_tokens`, `persona.context.max_messages` y
    `persona.context.window_hours` recortan el contexto del Brain; el Gateway
    consulta `/persona/policy/context` (caché corta de 30 s, último valor conocido
    si falla) y aplica `context.max_messages` al contexto del archivo.
  - `persona.memory.facts_per_contact`, `facts_per_category` y
    `revisions_kept` se aplican como overrides runtime en las cuotas de
    `context_memory.py`.
- **API firmada y RBAC:** rutas de solo Brain
  `GET/PATCH /persona/policy`, `GET /persona/policy/context`,
  `GET /persona/presets` y `GET /persona/audit`; expuestas al panel solo con
  `admin:write` a través de `GET/PATCH /v1/persona/policy`,
  `GET /v1/persona/presets` y `GET /v1/persona/audit`. El Gateway no persiste
  la política; reenvía actor y `requestId` para auditoría.
- **Panel:** nueva página `/inbox/persona` en «Persona», con tarjetas para
  elegir modo, interruptores de activación, edición de límites, divulgación,
  presets con vista previa, restauración de valores runtime, auditoría y
  avisos de conflicto de versión. Incluye manejo de permisos y de errores 422
  por campo.
- **Reset/backup:** `persona_policy.json` es configuración preservada por el
  reset de fábrica (protegida en el inventario y en el wipe de runtime), igual
  que `ai_providers.json`; no se incluye en el borrado de estado.

## Contratos

Se añadieron a `packages/contracts`:

- `PersonaPolicyResponse`, `PersonaPolicyItem`, `PersonaPolicyValue`,
  `PersonaPolicySource`, `PersonaPolicyOption`.
- `PersonaPolicyPatchRequest`.
- `PersonaPolicyAuditEntry`, `PersonaPolicyAuditResponse`.
- `PersonaPreset`, `PersonaPresetValue`, `PersonaPresetsResponse`.

`generated.d.ts` y OpenAPI se regeneraron con `npm run contracts:generate`.

## Límites de la unidad

- La guardia OOC **no bloquea todavía** respuestas: `persona.guard.*` queda
  validado, guardado y visible. P2 ya conecta la evaluación determinista y el
  clasificador en modo sombra con eventos, métricas y consola (ver
  [P2-GUARDIA-SOMBRA.md](P2-GUARDIA-SOMBRA.md)); la regeneración, el fallback y
  el bloqueo efectivo llegan en P3.
- La wiki general, la curación nocturna y los overrides por perfil/contacto
  quedan para fases posteriores (P4+); sus interruptores ya se guardan.
- Los límites de entrega (tamaño de globo y ritmo) siguen en Ajustes
  (`GATEWAY_BUBBLE_MAX_CHARS` y claves de `humanSim`); `max_bubbles` no se
  expuso en P1.

## Verificación ejecutada

- Brain: `ruff check` y `pytest tests/ -q` (164 tests).
- Contratos: `npm run contracts:generate`, `npm run check --workspace=@sdk-bot/contracts`.
- Gateway: `npm run typecheck`, `npm run lint` y pruebas nuevas de
  `sessionApi`/proxy/presets; pruebas de integración existentes ajustadas para
  el endpoint interno `/persona/policy/context`.
- Panel: `npm run typecheck`, `node --test` de la página Persona (7 casos) y
  suite del panel/build en `npm run check`.

## Siguiente paso

P2: guardia determinista OOC en modo sombra sobre `generate-reply` (reglas
multilingües, eventos de auditoría con la retención ya editable y métricas),
sin bloquear todavía; después P3 con regeneración/fallback/handoff.
