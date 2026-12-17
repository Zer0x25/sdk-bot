# SPEC-PERSONA-P5 — Sidecar por perfil, overrides por contacto y analítica

Fecha: 2026-12-17. Estado: **implementada**. Complementa
[SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md) y
[ADR-011](adr/011-persona-virtual.md). Evidencia:
[P5-OVERRIDES-SIDECAR-ANALITICA.md](P5-OVERRIDES-SIDECAR-ANALITICA.md).

## 1. Alcance

P5 cierra las piezas de personalización que quedaron aplazadas en la spec v1:

1. **Sidecar estructurado por perfil SOUL** (`brain/profiles/<key>.persona.json`)
   con validación completa, escritura atómica, versión, historial y rollback.
2. **Overrides por contacto** limitados a `guardStrictness` y `disclosure`,
   guardados en el Brain con versión y auditoría, y activados explícitamente
   por el dueño.
3. **Voz textual del perfil**: registro, brevedad, emojis, notas y firma que se
   inyectan en el prompt cuando la persona está activa.
4. **Analítica avanzada de guardia**: periodo configurable, evolución diaria,
   perfiles, categorías, latencia, clasificador, bloqueos, handoff y falsos
   positivos.

**No objetivo de P5:** síntesis de audio, TTS, clonación de voz, video o
avatares. La spec v1 (§2.2) excluye esos medios; cualquier integración de voz
sintetizada requiere una spec propia con proveedor, consentimiento y costos.
«Voz» en P5 es configuración de estilo textual del perfil.

## 2. Sidecar de perfil

### 2.1 Documento y validación

Archivo `brain/profiles/<key>.persona.json` (misma carpeta de perfiles SOUL,
protegida y conservada por el reset de fábrica):

```json
{
  "schemaVersion": 1,
  "mode": "persona",
  "displayName": "Lucía",
  "disclosure": "never_except_safety",
  "relationship": "Asistente personal del dueño",
  "voice": {
    "register": "warm",
    "brevity": "short",
    "emojis": "none",
    "signature": "— Lucía",
    "notes": "Usa voseo y frases cortas"
  },
  "guard": {
    "enabled": true,
    "strictness": "high",
    "classifier": "on_suspicion",
    "maxRegenerations": 1,
    "fallback": "in_character",
    "blockedCategories": ["ai_self_disclosure", "tool_error", "third_party_impersonation", "high_stakes"]
  },
  "fallbacks": {
    "tool_error": "Dame un momento con eso.",
    "identity_break": "Eso te lo aclaro yo en un momento.",
    "handoff": "Prefiero que esto te lo cuente directamente."
  },
  "handoff": { "mode": "owner", "notifyAdmin": true }
}
```

Reglas duras:

- `schemaVersion` es obligatorio y solo se acepta `1`.
- Todos los campos salvo `schemaVersion` son opcionales; un campo ausente
  hereda la política global. Campos desconocidos se rechazan (`UNKNOWN_FIELD`),
  igual que enums inválidos, enteros fuera de rango o textos demasiado largos.
- `displayName` ≤ 80, `relationship` ≤ 200, `voice.signature` ≤ 80,
  `voice.notes` ≤ 400, `fallbacks.*` ≤ 500 caracteres.
- `voice.register` ∈ `neutral|warm|formal|playful`; `brevity` ∈
  `short|medium|long`; `emojis` ∈ `none|sparing|frequent`.
- `guard.maxRegenerations` 0–2; `fallback` ∈ `in_character|handoff|silence`.
- `guard.blockedCategories` es la lista de categorías OOC que la guardia
  evalúa para ese perfil (lista vacía u omitida = todas). Debe incluir siempre
  `third_party_impersonation` y `high_stakes`; intentar excluirlas devuelve
  422 `HARD_SAFETY_REQUIRED`.
- Textos libres (displayName, relationship, voice, fallbacks) no pueden
  contener secretos, URLs, instrucciones de sistema/herramientas ni
  caracteres de control; se rechazan con 422 `UNSAFE_TEXT`.
- `mode: "double"` exige el consentimiento global del dueño; si la divulgación
  resultante es `never_except_safety`, exige también revisión legal global.
- Un archivo corrupto o inválido **no se aplica parcialmente**: el listado lo
  marca con `error: "SIDECAR_CORRUPT"`, el turno usa la política global y el
  panel permite reemplazarlo con `expectedVersion: 0` o un sidecar válido.

### 2.2 Persistencia, versión y rollback

- Escritura atómica en la carpeta de perfiles con modo `0600`, temporal en el
  mismo directorio + `fsync` + `replace`.
- Cada PUT exige `expectedVersion`; conflicto devuelve 409 `VERSION_CONFLICT`
  con `currentVersion`. Un cambio válido incrementa la versión y guarda el
  sidecar anterior en `history` (máximo 10 versiones).
- El rollback restaura la versión anterior válida como una **versión nueva**
  (no reescribe el historial) y conserva el sidecar actual en `history`; si no
  hay versión anterior devuelve 422 `NO_ROLLBACK`.
- Cada cambio registra actor, `requestId` y timestamp en la auditoría interna
  del documento (`audit`, máximo 200 entradas); la API expone versión,
  `updatedBy`, `updatedAt` y `history` para la UI.

### 2.3 Precedencia y aplicación

Precedencia de un turno:

`override de contacto > sidecar del perfil > política runtime global > semilla de entorno > default`

- `persona.enabled` y el interruptor global `persona.guard.enabled` son el
  **kill switch maestro**: si están apagados, el sidecar no enciende la
  persona ni la guardia. `guard.enabled=false` en el sidecar sí puede apagar
  la guardia para ese perfil.
- Si el sidecar fija `mode` sin `disclosure`, se usa la divulgación por defecto
  de ese modo (`assistant=always`, `persona=never_except_safety`,
  `double/hybrid=on_direct_question`); para conservar una divulgación global
  explícita debe declararse en el sidecar.
- El sidecar aplica a `/chat`, `/generate-reply` y `POST /persona/guard/test`
  (perfil indicado en `profileKey`).
- `fallbacks` se usan cuando la guardia en enforce elige el respaldo en
  personaje: texto de la categoría correspondiente o `generic`, con los textos
  seguros integrados como fallback final. El `handoff` del sidecar no cambia
  la barrera de envío ni el control humano existente.
- La voz textual se añade al prompt de identidad como bloque
  `[Perfil de persona]` solo cuando la persona está activa.

## 3. Overrides por contacto

- Archivo `brain/persona_contact_overrides.json` (override de ruta
  `BRAIN_PERSONA_OVERRIDES_PATH` para tests/despliegue), escritura atómica
  `0600`, `schemaVersion: 1`, `version`, `overrides` por UUID canónico de
  contacto y `audit` (máximo 200).
- Campos permitidos del override: `guardStrictness` (`low|medium|high`),
  `disclosure` (`always|on_direct_question|never_except_safety`) y `note`
  opcional ≤ 200 sin secretos ni caracteres de control. Al menos uno de
  `guardStrictness` o `disclosure` debe ser no nulo (`EMPTY_OVERRIDE`).
- El documento tiene versión única; PUT y DELETE exigen `expectedVersion` y
  devuelven el documento completo (`version`, `enabled`, `items`). Un
  conflicto devuelve 409 `VERSION_CONFLICT` con `currentVersion`; DELETE de un
  contacto inexistente devuelve 404.
- Los overrides guardados **solo se aplican** si la política global
  `persona.overrides.contact.enabled` está activa (default `false`, semilla
  `BRAIN_PERSONA_CONTACT_OVERRIDES_ENABLED`). Mientras está apagado se
  conservan y auditan, pero el turno no los usa; la UI lo indica y bloquea la
  edición.
- Se aplican a `/generate-reply` cuando el turno tiene `memory_contact_id`
  canónico (turnos archivados). `/chat` legado no tiene UUID canónico y no
  aplica overrides. El override de `disclosure` se refleja en el prompt y en
  la guardia; `guardStrictness` se refleja en la evaluación de reglas.
- Un archivo corrupto falla cerrado (503 `OVERRIDES_CORRUPT`) y no se aplica.
- El archivo está protegido en el inventario de reset de fábrica como
  configuración, igual que `persona_policy.json`.

## 4. Analítica avanzada

`GET /persona/analytics?days=1..90` (default 30): agrega `persona_guard_events`
de los últimos N días UTC, con tope de 50.000 eventos más recientes. No
devuelve textos ni extractos. Campos:

- `days`, `from`, `to`.
- Totales por veredicto (`total`, `allow`, `rewritten`, `regenerated`,
  `fallback`, `handoff`, `blocked`), `falsePositiveReported`,
  `falsePositiveRate` y latencia `latencyP50Ms`/`latencyP95Ms`.
- Uso del clasificador (`classifierModel`, `classifierDeterministic`,
  `classifierOff`, `classifierFailed`) y ejecución (`enforced`, `shadow`).
- `byDay` (fecha UTC, máx. 90), `byProfile` (máx. 200 perfiles, con tasa FP y
  p95), `topCategories` (máx. 20 categorías de la guardia).
- `days` fuera de rango, no numérico, duplicado o con parámetros extra devuelve
  422.

## 5. API y contratos

Brain (interno, protegido por la misma frontera administrativa que P1):

- `GET /persona/profiles`
- `PUT /persona/profiles/{profileKey}/sidecar`
- `POST /persona/profiles/{profileKey}/sidecar/rollback`
- `GET /persona/contact-overrides`
- `GET /persona/contact-overrides/audit`
- `PUT /persona/contact-overrides/{contactId}`
- `DELETE /persona/contact-overrides/{contactId}`
- `GET /persona/analytics`

Gateway (`/v1/persona/*`, `admin:write`, validación de contrato y actor
firmado): mismas rutas con prefijo `/v1`. Contratos nuevos en
`packages/contracts`: `PersonaMode`, `PersonaDisclosure`,
`PersonaGuardStrictness`, `PersonaOocCategory`, `PersonaProfileSidecar*`,
`PersonaProfileEntry`, `PersonaProfilesResponse`, `PersonaContactOverride*`,
`PersonaAnalytics*` (204 definiciones en `schema.json`), OpenAPI y
`generated.d.ts` regenerados.

## 6. Panel «Persona»

- **«Sidecar por perfil y voz textual»**: selector de perfil, versión actual y
  error de corrupción visible, edición de modo/divulgación/nombre/relación,
  voz textual, guardia por perfil, fallbacks y handoff; guardar con versión
  esperada y restaurar versión anterior.
- **«Ajustes de guardia y divulgación por contacto»**: aviso y bloqueo si el
  interruptor global está apagado; alta/edición por UUID canónico con
  sugerencias de conversaciones, lista de overrides con eliminar, y auditoría
  reciente.
- **«Analítica avanzada de guardia»**: selector 7/30/90 días, métricas
  agregadas, evolución diaria, perfiles y categorías frecuentes.
- La UI existente de política muestra el nuevo interruptor
  `persona.overrides.contact.enabled` y permite activarlo/restaurarlo.

## 7. Aceptación

- Un sidecar válido afecta prompt, voz, fallbacks y guardia del perfil sin
  reiniciar; un sidecar inválido o corrupto nunca se aplica parcialmente y es
  visible en el panel.
- Un PUT con versión obsoleta devuelve 409 y no pisa cambios; rollback crea una
  versión nueva y conserva historial.
- Los overrides por contacto solo aplican con el interruptor activo, quedan
  auditados y no pueden contener secretos ni textos libres largos.
- La analítica respeta el periodo solicitado, valida la query y coincide con
  los eventos registrados.
- `BRAIN_PERSONA_ENABLED=0` o `persona.enabled=false` conserva el
  comportamiento actual; audio/TTS queda fuera de alcance.
