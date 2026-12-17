# P5 — Sidecar por perfil, overrides por contacto y analítica avanzada

Fecha: 2026-12-17. Estado: **implementada**. Spec:
[SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md](SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md).
Decisión: [ADR-011](adr/011-persona-virtual.md). Antecedente:
[P4-MEMORIA-GENERAL-CURACION.md](P4-MEMORIA-GENERAL-CURACION.md).

## Qué quedó implementado

- **Sidecar por perfil** en `apps/brain/persona_profiles.py`:
  - `brain/profiles/<key>.persona.json` con `schemaVersion: 1`, modo,
    divulgación, `displayName`, `relationship`, `voice` textual, `guard`
    (enabled, strictness, classifier, maxRegenerations, fallback,
    blockedCategories), `fallbacks` y `handoff`.
  - Validación completa y atómica: campos desconocidos, enums, rangos,
    hard safety obligatoria en `blockedCategories` (`HARD_SAFETY_REQUIRED`),
    textos sin secretos/URLs/instrucciones de sistema (`UNSAFE_TEXT`), y
    consentimiento/revisión legal global para `double`.
  - Escritura atómica `0600`, versión con `expectedVersion`, historial de 10
    versiones, auditoría interna y rollback que crea una versión nueva.
  - Sidecar corrupto no se aplica parcialmente: `error: "SIDECAR_CORRUPT"` en
    el listado, el turno cae a la política global y puede reemplazarse desde
    versión 0.
  - Precedencia aplicada en `/chat`, `/generate-reply` y `/persona/guard/test`:
    override de contacto > sidecar > política global > semilla > default. El
    bloque `[Perfil de persona]` añade nombre, relación y voz textual cuando la
    persona está activa; los `fallbacks` del perfil alimentan el respaldo
    `in_character` de la guardia.
- **Overrides por contacto** en `persona_profiles.py`:
  - `brain/persona_contact_overrides.json` (ruta override
    `BRAIN_PERSONA_OVERRIDES_PATH`), `0600`, versión única global, items por
    UUID canónico con `guardStrictness`, `disclosure`, `note` opcional y
    auditoría de altas/cambios/bajas (actor, requestId, timestamp, versión).
  - Gate `persona.overrides.contact.enabled` (default `false`, semilla
    `BRAIN_PERSONA_CONTACT_OVERRIDES_ENABLED`); los overrides se conservan y
    auditan aunque esté apagado, pero no se aplican.
  - Aplicación en `/generate-reply` con `memory_contact_id`: disclosure afecta
    prompt y guardia; guardStrictness afecta reglas. `/chat` legado no tiene
    UUID canónico y no aplica overrides.
  - Archivo corrupto falla cerrado (503 `OVERRIDES_CORRUPT`).
- **Voz textual (no audio):** registro, brevedad, emojis, notas y firma por
  perfil dentro del sidecar, inyectados como instrucciones de estilo. No se
  implementa síntesis/clonación de voz ni TTS; la spec v1 lo deja fuera de
  alcance y requiere una spec aparte.
- **Analítica avanzada** en `apps/brain/memory.py`:
  - `GET /persona/analytics?days=1..90` (default 30) sobre
    `persona_guard_events` en ventana UTC (tope 50.000 eventos recientes).
  - Totales por veredicto, tasa de falsos positivos, latencia p50/p95, conteo
    de clasificador (modelo/reglas/off y fallos), enforce/sombra, `byDay`,
    `byProfile` (con p95 y FP) y `topCategories`; sin textos ni extractos.
  - Query validada por contrato (días inválidos, duplicados o extra → 422).
- **API Brain + Gateway** (`admin:write`): listado y PUT/rollback de sidecar,
  GET/PUT/DELETE/auditoría de overrides y GET de analítica; `sessionApiPersona`,
  `sessionApi`, `brainService`, `internalBus` y `panel/proxy.js` conectados.
- **Contratos:** nuevos `PersonaProfileSidecar*`, `PersonaProfileEntry`,
  `PersonaProfilesResponse`, `PersonaProfileSidecarWriteRequest/RollbackRequest`,
  `PersonaContactOverride*`, `PersonaContactOverridesResponse`,
  `PersonaContactOverrideAudit*`, `PersonaAnalytics*` (204 definiciones en
  `schema.json`), OpenAPI, `generated.d.ts` y `npm ci` en Gateway/Panel.
- **Panel «Persona»:**
  - «Sidecar por perfil y voz textual» con selector de perfil, versión/error,
    edición de campos, guardado con versión y restauración de versión anterior.
  - «Ajustes de guardia y divulgación por contacto» con aviso/bloqueo si el
    interruptor global está apagado, alta/edición con sugerencias de
    conversaciones, eliminación y auditoría reciente.
  - «Analítica avanzada de guardia» con periodo 7/30/90 días, métricas,
    evolución diaria, perfiles y categorías frecuentes.
- **Reset/backup:** el sidecar vive dentro de `profiles/` (protegido por el
  inventario); `persona_contact_overrides.json` se añadió como configuración
  protegida en `resetInventory.js` y `runtimeResetWipe.js`, igual que
  `persona_policy.json`.

## Límites honestos

- No hay TTS, síntesis ni clonación de voz; «voz» es estilo textual del perfil.
- El panel edita los campos principales del sidecar; `guard.blockedCategories`
  se valida y aplica vía API (la UI de checkboxes de categorías queda como
  extensión).
- Los overrides por contacto solo aplican a turnos archivados con UUID
  canónico (`/generate-reply`); no aplican al `/chat` legado sin contacto
  canónico.
- La analítica agrega hasta 50.000 eventos recientes del periodo; no es un
  almacén histórico sin límite.
- El historial del sidecar conserva las últimas 10 versiones; la auditoría
  interna del documento guarda las últimas 200 entradas.
- La consola de prueba acepta `profileKey` (aplica sidecar), pero no un
  `contactId` de override; los overrides se verifican en el turno real.

## Verificación ejecutada

- Contratos: `npm run check` (28 tests; nueva prueba de sidecar, overrides y
  analítica; 204 definiciones).
- Brain: `ruff check .` y `pytest tests/ -q` (218 passed; 6 nuevos en
  `tests/test_persona_profiles.py`).
- Gateway: `npm run check` (lint, typecheck, panel check y 725 tests; 5 nuevos
  en `tests/personaProfiles.test.js`).
- Panel: `npm run check` (lint, typecheck, 173 tests y build Vite; 15 tests de
  `PersonaPage`, 4 nuevos de P5).
- `bash ../../deploy/linux/tests/dev-smoke.sh` OK (gateway + panel up/down).

## Cierre

Con P5 quedan implementadas P1–P5 de [SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md).
Cualquier trabajo futuro de audio/TTS, video o avatares requiere nueva spec y
ADR propia.
