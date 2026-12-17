# P4 — Wiki general de la cuenta y curación determinista de memoria

Fecha: 2026-12-17. Estado: **implementada**. Spec:
[SPEC-PERSONA-VIRTUAL-V1.md](SPEC-PERSONA-VIRTUAL-V1.md). Decisión:
[ADR-011](adr/011-persona-virtual.md). Antecedente:
[P3-GUARDIA-ENFORCE.md](P3-GUARDIA-ENFORCE.md).

## Qué quedó implementado

- **Wiki general por cuenta (`account_id`)** en `brain/memory.db` mediante
  `apps/brain/persona_memory.py`:
  - `persona_wiki_facts`: hechos del dueño/negocio con `status`
    (`active|superseded|retracted`), categoría/clave/valor acotados, origen
    (`manual|owner_content|conversation|promotion`), actor que crea/aprueba/
    actualiza, fecha de aprobación y `sanitized`. Índice único parcial impide
    dos hechos activos para la misma `(account_id, category, key)`.
  - `persona_wiki_proposals`: `pending_review` por defecto; guarda origen,
    contacto de referencia opcional, extracto redactado (≤200 caracteres),
    resultado de saneamiento y revisión (actor, fecha, nota, hecho aprobado).
    Las propuestas **nunca** se inyectan ni se publican sin aprobación explícita.
  - Aislamiento por cuenta: la wiki de una cuenta no se mezcla con otra.
- **Flujo de revisión y saneamiento:**
  - Crear/editar un hecho manual es explícito: si la clave ya tiene un hecho
    activo, el cliente debe enviar `supersedeFactId` (el panel muestra una
    confirmación de reemplazo); sin eso devuelve `409 WIKI_FACT_ACTIVE_EXISTS`
    con el `activeFactId`. El anterior pasa a `superseded` y conserva historial.
  - Retirar un hecho activo lo pasa a `retracted` sin borrarlo; la curación lo
    poda después según retención.
  - Las propuestas aceptan origen `owner_content`, `conversation` o
    `contact_promotion` (esta última exige `sourceContactRef`). Se redactan
    emails/teléfonos/URLs del extracto almacenado y se marcan issues de
    saneamiento (`email|phone|url`); secretos (`sk-`, `ghp_`, `AIza`, `Bearer`,
    `password`, `api_key`, etc.) se rechazan con `WIKI_PROPOSAL_UNSAFE`.
  - Aprobar exige `confirmSanitized: true` (contrato y backend), registra
    `reviewedBy/reviewedAt/note`, crea el hecho con actor/fuente y puede
    reemplazar un activo solo con `supersedeFactId` explícito. Rechazar deja la
    propuesta en `rejected` sin tocar la wiki activa.
  - Cuota separada `persona.memory.general_facts` (default 200, 20–1000);
    superar la cuota devuelve `422 WIKI_GENERAL_QUOTA_EXCEEDED`.
- **Inyección en los turnos:** con `persona.memory.general.enabled=true`, se
  añade al prompt de `/chat` y `/generate-reply` un bloque de solo hechos
  `active` de la cuenta (`memory_bot_id` o `bot_id`), marcado como evidencia no
  confiable y con presupuesto acotado (~1400 caracteres / ~350 tokens, hasta 80
  hechos ordenados por categoría/clave). Las propuestas pendientes y el
  historial no se inyectan.
- **Curación determinista:**
  - Poda `memory_facts` con estado `superseded`/`retracted` y `updated_at`
    anterior al corte (`persona.memory.curation.retention_days`, 30–720 días),
    borrando también sus fuentes y liberando la cuota histórica de contacto.
  - Poda `persona_wiki_facts` históricos vencidos y propuestas `rejected`
    antiguas; los hechos activos nunca se borran por antigüedad sin revisión.
  - `POST /persona/curation/run {dryRun}` y `GET /persona/curation/runs`:
    dry-run calcula contadores sin modificar datos; apply borra en una
    transacción; ambas dejan recibo en `persona_curation_runs` (trigger, modo,
    actor, ventana, contadores, scopes acotados a 100). Repetir apply es
    idempotente (0 borrados). Devuelve `422 CURATION_DISABLED` si
    `persona.memory.curation.enabled=false`.
  - Disparo por **umbral de cuota**: antes de aplicar el techo de cuota de un
    contacto (`_enforce_quotas`) o al crear un hecho general, si la ocupación
    alcanza `quota_threshold` (%), se poda el histórico vencido de ese alcance y
    se registra una corrida `trigger=threshold`. Si no hay histórico vencido,
    la cuota sigue fallando cerrada.
  - Disparo **nocturno**: bucle del Brain (`BRAIN_PERSONA_CURATION_TICK_SECONDS`,
    default 60 s) comprueba `curation.hour` UTC y ejecuta una vez al día
    (`trigger=schedule`) si la curación está activada; la marca de “ya ejecutada
    hoy” se consulta en `persona_curation_runs`, por lo que sobrevive reinicios.
- **API firmada (`admin:write`) y contratos:** Brain expone
  `GET/POST /persona/wiki/general`, `POST /persona/wiki/general/{factId}/retract`,
  `GET/POST /persona/wiki/general/proposals`,
  `POST .../proposals/{proposalId}/approve|reject`, `POST /persona/curation/run`
  y `GET /persona/curation/runs`. Gateway los publica como `/v1/persona/*` con
  `sessionApiPersona.js`, `brainService.js` e `internalBus.js`; los conflictos
  wiki (`WIKI_FACT_ACTIVE_EXISTS`, `WIKI_FACT_NOT_ACTIVE`,
  `WIKI_PROPOSAL_CONFLICT`) se preservan en el contrato de error. Nuevos
  schemas `PersonaWiki*` y `PersonaCuration*` en `packages/contracts` (+
  OpenAPI, `generated.d.ts` y `npm ci`).
- **Panel «Persona»:** sección «Memoria de la cuenta» con selector de cuenta
  (de `/v1/accounts`), alta/reemplazo explícito/retiro de hechos generales,
  listado de activos e historial, propuestas pendientes con checkbox de
  confirmación de revisión/saneamiento y aprobar/rechazar, alta de propuestas
  con origen, y botones de dry-run/aplicar curación con historial auditado.

## Límites de la unidad

- La wiki general se conserva como configuración/conocimiento aprobado; el reset
  de fábrica de memoria no la borra (igual que la política runtime), pero la
  curación puede podar su historial.
- No se implementa consolidación semántica con LLM (opcional y acotada en la
  spec); la primera pasada determinista es la implementada.
- La vista de “uso por contacto (solo lectura) y olvidar” del panel queda como
  extensión de UX; los endpoints internos de memoria contextual existentes
  siguen disponibles.
- Sigue sin implementarse la interfaz de “promover hecho de contacto” desde la
  vista de contacto: la API de propuestas acepta `contact_promotion` con
  `sourceContactRef` y el panel permite crear propuestas con ese origen.
- Overrides por contacto, sidecar por perfil, voz/TTS y analítica avanzada
  siguen en P5.

## Verificación ejecutada

- Contratos: `npm run check` (27 tests).
- Brain: `ruff check .` y `pytest tests/ -q` (212 tests; 7 nuevos de
  `tests/test_persona_wiki.py`).
- Gateway: `npm run check` (lint, typecheck, panel check y 720 tests; 5 nuevos
  de `tests/personaWiki.test.js`).
- Panel: 169 tests y build Vite (11 tests de `PersonaPage`).
- `bash ../../deploy/linux/tests/dev-smoke.sh` OK.

## Siguiente paso

P5 quedó implementada en
[P5-OVERRIDES-SIDECAR-ANALITICA.md](P5-OVERRIDES-SIDECAR-ANALITICA.md):
sidecar `persona.json` por perfil con voz textual, overrides por contacto y
analítica avanzada. TTS/clonación de voz queda fuera de alcance y requiere spec
propia.
