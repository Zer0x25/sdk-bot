# F11 — Cierre de la memoria contextual por contacto (F11.2–F11.5) + operación

Actualización: 2026-12-10. Decisión: [ADR-010](adr/010-memoria-contextual-tres-capas.md).
Especificación: [SPEC-MEMORIA-CONTEXTUAL-V1.md](SPEC-MEMORIA-CONTEXTUAL-V1.md).
F11.1 (contratos, tablas, repositorios y epoch): [F11.1-MEMORIA-CONTEXTUAL.md](F11.1-MEMORIA-CONTEXTUAL.md).

## Resultado

La memoria contextual por contacto quedó integrada en el turno de respuesta,
con activación gradual apagada por defecto. Todo el trabajo se hizo con
fixtures temporales y proveedores simulados; no se usaron cuentas, canales ni
proveedores reales, y no se migraron archivos runtime.

## F11.2 — Mantenimiento coalescido y resumen vivo

- **Brain `POST /memory/maintenance`** (`apps/brain/main.py`): recibe el delta
  canónico (`MemoryMaintenanceRequest`), hace **una** llamada al modelo que
  devuelve `{summary, fact_mutations}`, valida esquema, fuentes (pertenencia
  y copia exacta contra el delta), epoch y claves, y aplica en una
  transacción vía el repositorio de F11.1. Salida inválida → 502 sin escribir
  nada; la respuesta al cliente nunca depende del mantenimiento.
- **Gateway `services/contextMemoryScheduler.js`**: acumula mensajes
  elegibles (`customer|ai|operator`, con contenido y fecha canónica) por
  `(accountId, contactId)`, coalesce duplicados por id y dispara al alcanzar
  el umbral (8) o por inactividad (20 s). Resuelve epoch/revisión contra
  `GET /memory/scope|snapshot`, usa clave de idempotencia derivada del
  alcance + último mensaje, reintenta fallos transitorios (máx. 3) y descarta
  con log si se agotan o si el brain responde 503 (memoria desactivada).
  Se alimenta desde `brainService.js` tras una respuesta IA entregada, con la
  ventana aceptada del archivo; nunca bloquea el turno.
- `aiContext` (worker) ahora devuelve además `contactId`, `accountId` y
  `throughArchiveSeq`, y cada mensaje lleva su `archiveSeq`, para que el
  ancla del delta sea la real y no un marcador.

## F11.3 — Wiki con FTS5, evidencia y cuotas

- **FTS5/BM25**: tabla virtual `memory_facts_fts` (unicode61,
  `remove_diacritics 2`) sincronizada por triggers sobre hechos y fuentes
  (incluye el texto de la evidencia). `search_facts` conserva su firma:
  candidatos por MATCH con términos literales entrecomillados (la consulta
  nunca es sintaxis FTS), ranking BM25, impulso de coincidencia exacta de
  clave por delante y `fact_id` como desempate determinista. Sin
  coincidencias en el índice, se conserva el scoring por tokens de F11.1.
- **Evidencia expirada**: `expire_fact_evidence` (repo) y
  `context_expire_evidence` (memory.py) marcan un hecho `expired` solo
  cuando **todas** sus fuentes están en el conjunto declarado expirado por
  el Gateway; el hecho persiste, sigue buscable y usable, con epoch
  validado (`MEMORY_EPOCH_STALE` si no). Endpoint:
  `POST /memory/expire-evidence`.
- **Cuotas**: ya forzosas en F11.1 (`MEMORY_FACT_QUOTA_EXCEEDED` /
  `MEMORY_CATEGORY_QUOTA_EXCEEDED`, sin escritura parcial); se agregó la
  prueba de frontera (en el tope, +1 rechazado y estado intacto).

## F11.4 — `memory.search` en el turno

- `GenerateReplyRequest` acepta el alcance opcional `memory_bot_id` /
  `memory_contact_id` (cuenta y contacto canónico UUID del archivo, que el
  gateway incluye desde `aiContext`). Sin alcance válido, el turno es
  exactamente el anterior: una llamada, sin memoria.
- Con alcance y `BRAIN_CONTEXT_ENABLED=1`: se inyecta la capa 2 fijada
  (snapshot del epoch vigente) como evidencia no confiable; el modelo puede
  responder normalmente o pedir **una** búsqueda `memory.search`
  (JSON estricto, límite 1–5). El brain la ejecuta sobre su memoria
  derivada y hace la llamada final con la evidencia marcada como no
  confiable. Máximo: 1 búsqueda y 2 llamadas por respuesta; si la llamada
  final volviera a pedir búsqueda, se responde reconociendo que el dato no
  está confirmado, sin inventarlo.
- **Reanudable (M-11)**: el plan de búsqueda se persiste en
  `memory_search_plans` ligado a `generationId + fingerprint`; si el proceso
  muere entre plan y final, el reintento reanuda desde la búsqueda local
  sin repetir la llamada del plan.
- `POST /memory/search`: lectura interna de solo lectura con el mismo
  presupuesto (epoch resoluble, máx. 5 hechos).

## F11.5 — Inspección, métricas, evaluaciones y activación gradual

- `GET /memory/stats`: conteos de la memoria derivada (incluye
  `expiredFacts`) y métricas de proceso (`maintenance_ok/failed`,
  `search_requests`, `search_hits`, `generations_with_memory_search`).
  `GET /memory/snapshot` y `GET /memory/scope` para inspección/ancla.
- **Evaluaciones sintéticas versionadas** `f11-eval-v1`
  (`apps/brain/tests/test_context_memory_evals.py`): M-03 (dato inexistente),
  M-07 (inyección como dato, no comando), M-12/M-13 (evidencia expirada
  usable), M-15 (cuota sin escritura parcial), M-16 (fallo de mantenimiento
  no degrada el estado previo) y M-19 (presupuestos por contrato). M-01/M-02
  y M-11 están en `test_context_memory_endpoints.py`; M-06 en
  `test_context_memory.py`; M-17 en `tests/contextMemoryScheduler.test.js`.
- **Activación gradual**: `BRAIN_CONTEXT_ENABLED` (default `0`) en
  `apps/brain/config.py`, leído como el resto de tunables. Para activar:
  `BRAIN_CONTEXT_ENABLED=true` en el entorno del brain o en `.env.tuning`
  (raíz) y reiniciar el brain. Con el flag apagado, el gateway descarta los
  deltas tras un 503 y los turnos no usan memoria. Recomendado: activar en
  una instalación, observar `/memory/stats` y las evaluaciones, recién ahí
  generalizar.

## Operación: backup/restore y salud

- `cd apps/gateway && npm run ops:backup-drill [-- --db /ruta/conversations.db]`:
  snapshot `VACUUM INTO` desde una conexión de solo lectura, `integrity_check`,
  conteos de tablas núcleo y restore simulado sobre un segundo temporal con
  igualdad de conteos. Nunca escribe la DB viva; imprime un JSON resumen.
  Complementa (no reemplaza) la puerta offline `conversations:restore-check`.
- `cd apps/gateway && npm run ops:health`: sonda brain (`/health`), STT
  (`/health`), panel y DB local (existencia, tamaño y espacio libre del
  directorio) en paralelo con timeout por sonda. Sale 0 solo si brain, STT y
  DB están bien; el panel es obligatorio solo con `OPS_PANEL_URL` explícita.
  Pensado para correr tras un deploy/reinicio y en monitoreo periódico.

## Verificación

- Brain: `ruff check .` limpio y suite completa en verde (incluye 31 pruebas
  de `test_context_memory.py`, 7 de endpoints F11.2–F11.4 y 6 evaluaciones
  `f11-eval-v1`). Véase el cierre de sesión para el conteo exacto del día.
- Gateway: eslint sin errores en los archivos tocados (quedan warnings de
  complejidad preexistentes), typecheck limpio y suite completa en verde,
  incluidos los 5 tests nuevos del scheduler y los 4 de ops
  (`opsScripts.test.js`).

## Límites registrados

- **La expiración de evidencia ya tiene emisor**: la purga de retención
  captura los ids expirados por `(accountId, contactId)` antes de borrar los
  cuerpos (`expiredEvidence`) y `retention.js` los emite al brain
  (`POST /memory/expire-evidence`, epoch resuelto por alcance) sin cortar el
  sweep si el brain falla.
- El scheduler se alimenta desde turnos IA con contexto explícito; los
  mensajes de un operador en modo `human` entran a la memoria cuando el hilo
  vuelve a generar con IA (aparecen en la ventana aceptada), no en el momento
  del envío humano.
- `botId` es el `account_id` interno del archivo (estable por cuenta), no el
  teléfono del administrador como en etapas previas del `/chat` legacy.
- La activación queda **apagada por defecto** (F11.5): encenderla es una
  decisión operativa posterior a esta evidencia.
- No se probó con proveedores reales: la calidad del JSON de mantenimiento
  depende del modelo configurado; ante salida inválida el sistema degrada a
  capa 1 sin romper respuestas.
