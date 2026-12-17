# Estado de continuidad — SDK-Bot

Actualización: 2026-10-22. La corrección de CI se fusionó en `main` como
`a97c655` (PR #14), y el registro de cierre quedó en `5851c40` (PR #16).
Release Please mantiene publicados v0.5.0/v0.6.0 y conserva
`draft: false`; los drafts antiguos v0.3.0/v0.4.0 se eliminaron después de
confirmar que no tenían tags. PR #14 corrigió el primer CI de los release PRs:
Release Please creó la PR #15 v0.6.1 y despachó el run 39848651391 por
`workflow_dispatch`; los cinco jobs pasaron al primer intento y GitHub asoció los
check runs a la PR. No hubo reejecución ni run `action_required` para la PR #15.
BUG-066 y BUG-069 quedan cerrados. La PR #15 sigue abierta para la aprobación
normal antes de publicar v0.6.1.

Antecedente: al fusionar la PR #6, Release Please dejó v0.4.0 como draft y luego
abrió la PR #8 v0.5.0 repitiendo las 153 líneas del changelog. El run 39476647006
reportó `Expected 1 releases, only found 0` al buscar `v0.4.0`; la causa era que
GitHub no crea el tag mientras el release siga en draft. La corrección `draft: false`
publicó correctamente v0.5.0 y v0.6.0. BUG-067 quitó el input inválido `draft` de
la acción y BUG-068 retiró el deploy Homelab y la duplicación CI post-merge. F4.3
sigue implementada, verificada y fusionada mediante PR #10 (`cf1a1cd`).

## Objetivo vigente

Plataforma multicanal con bandeja tipo WhatsApp Web, historial persistente,
respuesta humana desde el chat y retorno seguro a IA con contexto actualizado.

## Resultado acumulado

- Política acordada: commit local al cerrar cada fase/unidad probada y bugs en
  [BACKLOG.md](BACKLOG.md). Reparar bloqueantes de la especificación actual;
  diferir los demás con prioridad, fase límite y aceptación.
- Base arquitectónica, ADR-005, roadmap, prompt reutilizable y orientación en
  AGENTS/README creados en la sesión inicial.
- F0.1 completada: [BASELINE-CONVERSACIONES.md](BASELINE-CONVERSACIONES.md) inventaría
  captura, identidad, sockets/polling, comandos, persistencia, generación/envío,
  handoff, endpoints, UI y cobertura existente con referencias de archivo/línea.
- Commit de cierre F0.1: `9155212`, incluye base documental y backlog.
- F0.2 completada: [SQLITE-SPIKE.md](SQLITE-SPIKE.md), script temporal reproducible,
  driver node:sqlite con worker y mínimo sin flags Node 22.13.0 comprobado en Linux.
  Backup VACUUM INTO; Windows/Termux pendientes. CI prepara ejecutar el script.
- Commit de cierre F0.2: `f69ac1d`.
- F0.3 completada: [SPEC-OPERATIVA-V1.md](SPEC-OPERATIVA-V1.md) fija identidades,
  permisos/control/versiones, retención, corte/rollback y límites; 75 escenarios
  sintéticos de aceptación futura y protocolo de medición en VALIDACION-V1.
- F1A completada: workspace raíz packages/* y contracts con JSON Schema/OpenAPI,
  validadores AJV y tipos TS generados; CI de contratos. Gateway conserva su lock
  y despliegue independientes. Evidencia: [CONTRATOS-V1.md](CONTRATOS-V1.md).
- F1B completada: sesión v1, actor/grants servidor, firma panel → gateway, límites
  HTTP/SSE y /history brain autenticado. Contratos instalados en gateway/Docker.
  Evidencia: [FRONTERA-AUTENTICADA-V1](FRONTERA-AUTENTICADA-V1.md).
- F2A: worker SQLite, repositorios, migración, dedup/aliases/cuarentena, eventos,
  retención/backup de repositorio y snapshot durable en sesión. Evidencia:
  [ARCHIVO-CONVERSACIONES-F2A](ARCHIVO-CONVERSACIONES-F2A.md).
- F2B.1: parada segura del reset CLI, rechazo de supervisión antes de señales y
  comprobación de identidad/parada; brain publica lock configurable. BUG-029/031
  cerrados. Evidencia: [RESET-SEGURO-F2B1](RESET-SEGURO-F2B1.md).
- F2B.2: captura base WA live/history antes de legacy, identidad/cuenta exactas,
  cola acotada, guardas de socket y purga inicial/diaria. BUG-001/002/003/032
  cerrados. [ADR-006](adr/006-admision-durable-en-adapter.md) documenta la espera
  de admisión en el adapter antes del consumidor legacy. Evidencia:
  [CAPTURA-WHATSAPP-F2B2](CAPTURA-WHATSAPP-F2B2.md).
- F2B.3: STT durable sobre el mismo ID y huella, pending/completed/failed con
  message.updated, recuperación de pendientes, captions por tipo y tareas acotadas.
  BUG-033/034/036 cerrados. [MULTIMEDIA-WHATSAPP-F2B3](MULTIMEDIA-WHATSAPP-F2B3.md).
  BUG-037 descarga Baileys sin abort físico queda puerta F8 antes de STT real.
- F2C.1: descubrimiento TG observa el adapter configurado sin getUpdates extra;
  HTTP cancelable/cierre antes de reemplazo, offset RAM separado al cambiar token,
  backoff/4xx y setup parcial. BUG-004/038–043 cerrados; el retry Telegram quedó
  ligado a la cuenta de origen antes de continuar con control F5.
  [TELEGRAM-DUENO-UNICO-F2C1](TELEGRAM-DUENO-UNICO-F2C1.md).
- F2C.2: `getMe` verifica el bot y deriva `telegram_bot:<id>` estable; la migración
  v2 añade cursores por cuenta. Cada lote confirma mensajes, huellas, eventos,
  proyección y cursor antes del offset siguiente. JSON conserva IDs enteros no
  seguros; mensajes deduplican por bot/chat/message_id. Administración, grupos y
  tipos excluidos avanzan cursor transaccionalmente. El audio se archiva como
  marcador y STT actualiza el mismo mensaje antes del pipeline. BUG-005/009/044/047
  y la porción TG de BUG-008 cerrados; F2D cierra después BUG-045 y BUG-046 inbox
  admin queda diferido. Evidencia: [TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md).
- F2D: migración SQLite v3 agrega `legacy_dispatch` atómico con la captura WA/TG;
  el pump reconstruye `StandardMessage` cuando el canal abre, trata eventos como
  wake-up y persiste ACK. Audio espera STT; respond mantiene pendiente el ACK hasta
  completar debounce/IA. BUG-045 cerrado para el corte post-commit→handler;
  BUG-050 mantiene abierta la idempotencia de efectos externos. BUG-051 ya tiene
  diagnóstico y revisión offline; completar la revisión sigue siendo obligatorio
  antes de desplegar sobre archivos reales. Evidencia:
  [REPLAY-LEGACY-F2D](REPLAY-LEGACY-F2D.md).
- F2E.1: `sendMessage` de WA archiva la aceptación del proveedor con su ID y el eco
  `fromMe` converge en ese mensaje; la prueba cubre el eco antes del retorno. TG
  archiva el `Message` aceptado solo para chats privados exactos, fuera del chat
  admin/grupos; HTTP 200 `{ok:false}` falla y no deja salida. Ambas salidas quedan
  `external_self` hasta tener origen correlacionado en F5. Respuesta TG con UTF-8
  dividido conserva contenido e IDs >2^53. BUG-052/053/054 cerrados.
  Evidencia: [SALIDAS-ACEPTADAS-F2E1](SALIDAS-ACEPTADAS-F2E1.md).
- F11.2-F11.5 cerradas (2026-12-10): mantenimiento coalescido con una llamada
  al modelo (`POST /memory/maintenance`) + scheduler del gateway por
  umbral/inactividad; wiki con FTS5/BM25, expiración de evidencia y cuotas
  duras; `memory.search` plan/final reanudable integrado en GenerateReply con
  snapshot de capa 2 fijado por turno; inspección/métricas (`/memory/stats`),
  evaluaciones sintéticas `f11-eval-v1` y activación gradual
  `BRAIN_CONTEXT_ENABLED` (apagada por defecto). Operación: `ops:backup-drill`
  y `ops:health`. Evidencia: [F11-CIERRE](F11-CIERRE-MEMORIA-CONTEXTUAL.md).
  Límite abierto: la purga del gateway aún no emite la expiración de evidencia.
- Sin migrar datos antiguos ni conectar cuentas reales. La bandeja web consulta
  páginas/SSE autenticados existentes, pero la UI aún no integra SSE ni ofrece API
  de envío/control; la barrera de automatización v1 sigue pendiente de F5.

## Validación ejecutada en F0.1

Los comandos se ejecutaron sobre copia temporal de archivos versionados con
contenido actual, enlazando únicamente dependencias instaladas. Sin copiar .env,
sesiones ni DB del workspace; brain también escribió logs dentro de la copia.

| Comando/entorno | Resultado |
|---|---|
| gateway: npm run check, Node 24.19.0 | Lint, typecheck y 143 pruebas pasan. |
| gateway: npm exec --yes --package=node@22 -- sh -c 'node --version && npm run check', Node 22.23.3 | Lint, typecheck y 143 pruebas pasan. |
| brain: venv/bin/ruff check ., Python 3.12.14 / ruff 0.17.1 | Sin hallazgos. |
| brain: venv/bin/python -m pytest tests/ -q | 21 pruebas pasan. |
| bash deploy/linux/tests/dev-smoke.sh con preload offline WA y TG sin token | Launcher/health/apagado pasan; puertos liberados. |

Smoke de procesos con transporte sustituido: no demuestra pairing, sync, OAuth,
entrega externa ni STT/IA real. No se llamó a proveedores ni se usaron credenciales.
No se ejecutó npm ci limpio. No se observaron fallos previos en los checks hechos.
Detalles de reproducción y logs efímeros están en la baseline.

## Validación ejecutada en F0.2

- `npm run spike:sqlite`: 10 comprobaciones pasan en Linux x64 con Node 22.13.0,
  22.23.3 y 24.19.0; worker/WAL, rollback, aislamiento, cursor, concurrencia,
  lote 5000, backup/restauración y reapertura. Temporales eliminados.
- Fallo simulado después de escribir, en Node 22.13.0/24.19.0: conserva el error,
  código 1, workers cerrados y estado temporal eliminado. Cierra BUG-015.
- `npm run check` con Node 22.13.0 en copia temporal: lint, tipos y 143 pruebas
  pasan; el spike vuelve a pasar. Sin usar credenciales ni canales.
- Node 22.12.0 no carga node:sqlite sin flags; 22.13.0 no tiene sqlite.backup,
  por eso el experimento prueba VACUUM INTO. ExperimentalWarning visible en 22.
- No se repitió smoke/brain, cuyos módulos no cambiaron. No se hizo push ni se
  ejecutó GitHub Actions. Véase SQLITE-SPIKE para comandos/limitaciones.

## Hallazgos que condicionan implementación

- F2B.2 corrige el primer elemento del lote, la conexión live al cache y los
  callbacks de socket reemplazado. F2B.3 repara BUG-033/034/036; la descarga
  física tiene BUG-037 antes de aceptación STT real F8.
- F2C.1 repara el descubridor paralelo testAndGetChatId y las carreras del request
  en reconnect; descubrimiento solo observa al owner configurado, sin nuevos offsets.
- F2C.2 persiste captura y cursor Telegram antes de emitir al legacy. F2D reanuda
  clientes desde outbox hasta handler/IA; un resultado externo ambiguo aún puede
  repetirse si falla antes del ACK (BUG-050/F5). El comando admin confirma cursor
  antes de ejecución y tampoco tiene inbox durable (BUG-046/F5).
- Handoff/pause no cancelan jobs admitidos ni protegen cada envío; flush de cola
  tampoco reevalúa el control. Brain guarda respuestas antes de entregarlas.
- Identidades/anti-bucle usan índices o IDs sin namespace suficiente; comandos
  por dígitos pierden signo TG y pueden resolver por coincidencias parciales.
- Los checks existentes no prueban estos escenarios de conversación completa.

## Validación ejecutada en F0.3

- Consistencia documental y JSON: 75 IDs de escenario únicos; matriz completa de
  36 combinaciones; UUID/IDs TG, handoff, cuarentena, retención, seis límites Unicode
  y cantidades del dataset/plazos revisados. Hash del fixture en VALIDACION-V1.
- BUG-016 de diseño corregido: deduplicación por identidad canónica verificada,
  sin tratar JID/LID del mismo hilo como dos chats distintos.
- No se cambió runtime ni se ejecutaron suites/benchmark del producto en esta
  unidad documental. Los escenarios aún deben ejecutarse contra implementaciones.

## Validación ejecutada en F1A

- Instalaciones limpias raíz/gateway en copia temporal sin secretos ni DB.
- Raíz npm run check: 14 tests, referencias OpenAPI válidas, tipos reproducibles y
  compilación con casos positivos/negativos pasan en Node 22.13.0 y 24.19.0 Linux.
- TXT-01 a TXT-06 ejecutados contra validador; ID-01 a 07 solo formas, sin demostrar
  resolución/aliases. El resto de escenarios sigue pendiente de servicios reales.
- Gateway npm run check: lint, tipos y 143 tests pasan Node 24.19.0; spike SQLite
  pasa sus 10 comprobaciones y elimina temporales. Brain/smoke no repetidos.
- npm ci --omit=dev en layout de manifiestos Docker resuelve dependencias gateway
  sin raíz. No se construyó imagen ni se ejecutaron canales/IA/GitHub Actions.
- BUG-017 corregido: generador marcaba defaults opcionales como requeridos;
  defaultNonNullable=false. Compilación reproduce fallo al reactivar opción;
  --check rechaza artefacto alterado. BUG-018 corregido: TextEncoder sustituye
  Buffer; test con global Buffer ausente. Bundle/navegador pendiente F4.
  BUG-001 a 014 siguen abiertos.

## Validación ejecutada en F1B

- Raíz npm ci y npm run check: 14 tests de contratos, generación y tipos pasan
  Node 24.19.0. Schemas/OpenAPI no cambiaron; cambió instalación/consumo runtime.
- Gateway npm ci limpio; npm run check pasa lint/tipos y **158 tests** en Node
  24.19.0 y mínimo 22.13.0 Linux. Comprobación final usa copias separadas por
  versión. Son 143 anteriores + 15 de frontera, no 158 casos de chat completo.
- Brain: ruff y 21 tests pasan, suite secuencial desde copia; /history prueba
  contenido privado denegado sin/con clave incorrecta y lectura con clave correcta.
  / y /health públicos. No hubo peticiones /chat ni llamadas a proveedores.
- Imagen de gateway construida en Docker con npm ci --omit=dev, contracts
  empaquetado sin symlink ni node_modules raíz. Dockerfile temporal conserva COPY/
  instalación/entrada reales y solo agrega mount de CA proxy al RUN npm ci para
  este cloud, con TLS verificado; certificado no queda en capas. No build Compose.
- Esa imagen (Node 22.23.3) pasa **15 tests de frontera con --network none**;
  proceso HTTP de panel/bus y OAuth simulado, sin iniciar gateway/index.js/canales.
  Verificado require contracts y precisión TG sin instalación raíz.
- Compose config validado con env_files vacíos temporales y secreto ficticio:
  rechaza ausencia del secreto, comparte variable gateway/panel, conserva comando
  node panel/index.js y bus sin puertos publicados. No se ejecutó compose up.
- bash -n pasa Linux y scripts Termux editados. No se ejecutó smoke del launcher:
  aunque puertos estaban libres, sus logs globales /tmp preexistían; se conservaron.
  Prueba previa de launcher offline sigue en baseline, sin atribuirla a esta unidad.
- Reproducción con panel de f0d2b13 confirma excepción por cookie/Referer dañados,
  OAuth no verificado aceptado, separadores faltantes de cookie y desvío de proxy
  por request-target absoluto; regresiones pasan en implementación nueva.
- BUG-013 y BUG-019 a 023 cerrados; BUG-010 proxy reparado, TG pendiente F5.
  BUG-025 también cerrado: panel/.env ya se excluye de Docker; canary falso
  reproduce inclusión con reglas anteriores y demuestra exclusión tras reparar,
  tanto en COPY directo como en imagen de producción sin ese archivo.
  BUG-024 registrado antes de roles limitados/F3. BUG-014 no bloqueó la suite
  secuencial y sigue abierto. No se marcaron resueltos bugs de captura/control.
- Evidencia efímera: /tmp/sdkbot-f1b-1xfiq0qs (logs de Node/imagen/reproducción).
  Sin .env/sesiones/DB nuevas en workspace, sin credenciales reales en fixtures.
  No push, despliegue, Google OAuth real, IA ni canales reales. GitHub Actions
  preparado, no ejecutado. Windows/Termux no ejecutados.

## Decisiones y puertas después de F1B

- SDK_PANEL_GATEWAY_SECRET >=32 bytes en ambos procesos; Compose lo exige.
  Producción/bind de bus expuesto sin secreto falla cerrado. Solo legacy local
  de desarrollo en loopback admite compatibilidad sin firma. Panel requerido sin
  OAuth no se abre ni habilita dev como fallback.
- PANEL_DEV_ACTOR=true requiere NODE_ENV=development y auth no forzada; grants
  PANEL_ACTOR_GRANTS por google:<sub> o dev:local, omisión solo lectura v1.
  Cookie OAuth anterior conserva legacy; requiere login nuevo para v1.
- Grants v1 no limitan todavía el administrador legacy: BUG-024 antes de ofrecer
  operadores limitados. No describir esto como un sistema global de roles de equipo.
- F1B usaba bootstrap volátil. **F2A ya lo sustituye** por epoch/seq del archivo;
  falta/fallo devuelve 503. Esto no habilita páginas/SSE de F3.
  PolicyVersion efectiva en memoria incluye pausa/modo/perfil global; F5 la hará
  durable. No usarla ahora para afirmar cancelación/entrega segura.
- Cache replay 10000 entradas/30s, no durable entre reinicios. F5 requiere ledger
  de idempotencia antes de mutaciones; no confundir requestId con Idempotency-Key.
- contracts es dependencia file: empaquetada (install-links=true), no workspace
  gateway. Repetir npm ci en gateway tras cambiar contracts. Docker copia fuente;
  launchers/updater detectan cambios. No depender de la instalación raíz en runtime.

## Validación ejecutada en F2A

- Gateway check (lint/tipos): **174 tests** en Node 24.19.0 y mínimo 22.13.0 Linux,
  copias separadas sin secretos/DB, dependencias instaladas enlazadas. No npm ci
  nuevo porque no cambiaron manifiestos. 158 anteriores +14 archivo +1 reset +1
  entry real offline. Raíz check: 14 contratos/generación/tipos pasan.
- Repositorios probados: transacción con rollback, identidad/cuenta exactas,
  JID/LID/dedup/procedencia, conflictos, IDs y secuencias >2^53, cobertura/history,
  páginas internas, marcadores multimedia/oversized, FIFO/saturación/timers,
  retención estricta y huellas después de borrar cuerpo, backup/restore con epoch.
- Otro proceso es eliminado con SIGKILL dentro de transacción sin commit: conserva
  anterior y revierte incompleto. No es prueba de pérdida de energía.
- Sesión firmada real usa snapshot del archivo; archivo cerrado →503 saneado.
  Entry real con WA sustituido/TG sin token prueba dos arranques, PID/lock
  configurables, epoch estable y SIGTERM 0. Smoke gateway+panel con puertos
  efímeros también pasa. Launcher global no repetido para conservar logs previos.
- Docker producción con contracts/npm ci --omit=dev construido; adaptación cloud
  solo mount CA temporal/TLS verificado en instalación. Pruebas sin red y profiles
  montados como Compose: **37 tests pasan**, Node 22.23.3. Primer run sin ese
  montaje falló un assert de profiles del fixture, corregido al montar el volumen. Sin compose up ni canales reales.
- BUG-026/027/028/030 reparados; BUG-029 nuevo pendiente antes de captura live F2B.
  BUG-016 ejecutado contra DB real; bugs de adapters/control no se cerraron.
- Evidencia efímera /tmp/sdkbot-f2a-kg__9opd. Brain/smoke launcher no repetidos,
  Windows/Termux/GitHub Actions no ejecutados. Sin push/despliegue/IA/OAuth real.

## Validación ejecutada en F2B.1

- Unidad acotada por AGENTS: cerrar la puerta de reset antes de conectar captura.
  F2B no se declara completada por esta corrección.
- Gateway npm run check: lint/tipos y **188 tests** pasan Node 24.19.0 y mínimo
  22.13.0 Linux, en copias independientes sin secretos/DB. Dependencias instaladas
  enlazadas; no npm ci nuevo. Son 174 previos +14 de guarda/CLI.
- Brain ruff y **23 tests** pasan, secuenciales: 21 previos +2 de lock configurable
  y fallo de arranque si no se publica. BUG-014 sigue abierto, no paralelizar Python.
- Reproducción de stopProcess de 37525a1 con supervisor falso confirma SIGTERM y
  reemplazo vivo; detector antiguo devuelve false ante cgroup systemd v2. Nueva
  guarda rechaza servicio antes de señales a gateway/brain y antes del borrado.
- Regresiones: supervisor simulado/reintento offline, PID/lock reemplazados,
  inicio durante parada, lock eliminado con proceso vivo, SIGKILL/permiso/fallo de
  inspección. CLI --yes real en hijos prueba aborto 1 y reset offline 0 sobre
  inventario temporal; nunca relanza en --yes. Otro hijo cierra SQLite real antes
  de borrar DB/WAL/SHM. Entry offline anterior sigue pasando en suite completa.
- No detector universal de supervisores ni barrera contra lanzamiento concurrente:
  detener supervisores antes del CLI y mantenerlos detenidos hasta finalizar.
  Cgroup de servicio ancestro se rechaza conservadoramente. No señales a servicios
  reales ni reset de datos originales. Windows/Termux requieren parada previa;
  no ejecutados. Rutas absolutas coherentes en procesos/CLI.
- Evidencia efímera /tmp/sdkbot-f2b1-llaak1dx. Sin cambios de manifiestos/contratos,
  no nuevos checks raíz, build Docker ni smoke launcher. Logs previos conservados.
  Sin proveedores/canales/OAuth reales, push ni despliegue.

## Validación ejecutada en F2B.2

- Gateway npm run check: lint/tipos y **204 tests** pasan Node 24.19.0 y mínimo
  22.13.0 Linux en copias independientes. 188 anteriores +15 captura/retención +1
  entry integrado. No npm ci nuevo: manifiestos/contratos no cambiaron.
- SQLite real y Baileys simulado: lotes/cuenta estable, cache live, restart/dedup,
  JID/LID y cuarentena, IDs entre chats/cuentas, history/append/eco inertes,
  malformed/oversized, cola 1000/32MiB, fallo después de commit sin retry,
  sockets obsoletos, STT tardío y reconexiones solapadas. Purga antes de admisión,
  acotada y con yield, falla cerrada si no puede iniciar.
- Ráfaga de 1001: 1000 admitidos, saturación visible, mensaje restante guardado
  cuando se reentrega. Heartbeat avanza; no demuestra presupuestos p95/p99 ni
  recuperación garantizada WA. La pérdida de proveedor sigue siendo posible.
- Entry real con transporte/auth sustituidos: dos ciclos SIGTERM 0 conservan tres
  mensajes/eventos, epoch/seq estables y cache reconstruida. IA pausada, sin envío.
- Docker de producción F2A ya instalado, código/tests actuales montados readonly,
  profiles como Compose y --network none: **52 tests** pasan Node22.23.3. No nueva
  imagen construida ni compose up; solo compatibilidad con dependencias/layout.
- Reproducción de adapter 4bb4ec3: lote 3 emite 1, eventos de socket viejo tienen
  efectos y auth antigua sustituye conexión nueva. Regresiones cierran
  BUG-001/002/003/032; 008 solo aislamiento de archivo y 009 corregido solo WA.
- Nuevos pendientes: BUG-033/034 antes de cerrar F2B (STT durable/tipo con caption);
  BUG-035 pairing async diferido F8. No se presentan marcadores como transcripciones
  persistidas ni unknown como autoría IA/humana confirmada.
- Evidencia efímera /tmp/sdkbot-f2b2-uh19lsui. Brain/contratos no cambiaron; sin
  repetir sus suites. Launcher global no repetido para conservar logs. Sin
  proveedores/cuentas/OAuth reales, push, despliegue, Windows/Termux ni carga completa.

## Validación ejecutada en F2B.3

- Gateway npm run check: lint/tipos y **218 tests** pasan en Node 24.19.0 y mínimo
  22.13.0 Linux, copias independientes sin secretos/DB. 204 anteriores +5 archivo
  +8 captura/enriquecimiento +1 cancelación STT. Dependencias enlazadas tras npm ci
  --offline gateway con scripts habilitados para refrescar contracts empaquetado.
- Contratos raíz npm run check: generación/tipos y **15 tests** pasan en ambas
  versiones. Caption opcional conserva marcadores previos; tipos regenerados.
  No cambios de manifiestos/lock ni nuevas dependencias.
- SQLite real: CAS, evento mínimo/versión atómicos, huella estable, alias/dedup,
  reinicio de pending a failed, purga sin recreación, caption/oversized y texto
  antiguo conservado ante forma incompatible nueva en cuarentena.
- STT sustituido: pending antes de descarga y completed antes de legacy; captura
  de texto progresa durante STT. Falla/exceso/Unicode, deadline/saturación, cancelación
  de socket, revisión de identidad y resultado incierto sin retry pasan. Self-chat
  audio sigue fuera del archivo. History/fromMe/duplicados no inician STT.
- Cuatro trabajos sin cola, deadline 150 s, acumulación por stream limitada a
  STT_MAX_UPLOAD_BYTES. Un trabajo que ignora abort conserva plaza hasta terminar;
  no publicar resultados tardíos. Shutdown/reset drenan actualizaciones antes de SQLclose.
- Imagen nueva sdkbot-f2b3:local construida con npm ci --omit=dev, contrato actual
  empaquetado y sin node_modules raíz; CA temporal solo en RUN/TLS verificado.
  **72 tests** pasan Node22.23.3 --network none, profiles como Compose. No despliegue.
- Reproducción adapter/normalizador 7d99f36 confirma cinco STT sin límite, estados
  not_requested tras terminar y caption como texto. BUG-033/034/036 cerrados.
  BUG-037 nuevo: fetch sustituido confirma que Baileys no reenvía signal de descarga;
  deferido P2/F8 antes de aceptar STT real, sin afirmar aborto físico/handles cerrados.
- Evidencia efímera /tmp/sdkbot-f2b3-9a8_8bcc. Fixture 75 expectativas sin cambios;
  no carga completa. Brain/launcher no cambiaron ni se repitieron, logs conservados.
  Sin cuentas/STT/modelos/OAuth reales, push, despliegue, Windows/Termux/GitHub Actions.

## Validación ejecutada en F2C.1

- Gateway npm run check: lint/tipos y **233 tests** pasan Node24.19.0 y mínimo
  22.13.0 Linux, copias independientes sin secretos/DB. 218 anteriores +10 ownership/
  bus +4 HTTP +1 setup. Diez tests Telegram previos actualizados y conservados.
- Descubrimiento concurrente sobre poll activo, mensajes al consumidor normal,
  sin peticiones/offset extra. Caché cinco minutos, esperas 1,5 s/máximo 64,
  cancelación individual, token no guardado, timeout/reinicio y setup parcial pasan.
- Reemplazos esperan cierre del request local; connects superados no instalan
  loops. Offset RAM conserva el mismo token y reinicia al cambiarlo. Audio legacy
  revalida token/generación tras esperas; STT tardío no emite con el reemplazo.
- HTTP local: deadline absoluto, cancelación y cierre sin headers/con body detenido,
  8 MiB, UTF-8 fragmentado/dañado y JSON inválido. 4xx paran visibles; 5xx/red
  aplican pausa cancelable. POST de prueba de notificación acotado y sin retry.
- Reproducción 42b8321 confirma dos lectores, petición A viva al abrir B, offset
  124 heredado, retry inmediato de 500, UTF-8 corrupto y UI parcial bloqueada.
  BUG-004/038/039/040/041/042 cerrados. Esa revisión detectó BUG-043, que se
  cerró posteriormente con una guarda de cuenta/generación en el retry Telegram;
  ver la sección F5 anterior. El hallazgo original fue reparado.
- Docker sdkbot-f2b3:local con dependencias de producción, código afectado/tests
  actuales readonly y profiles como Compose: **97 tests** pasan Node22.23.3,
  --network none. No imagen nueva, compose up ni despliegue.
- Evidencia efímera /tmp/sdkbot-f2c1-d6sse47d. Sin cambios de manifiestos/contratos/
  brain: no npm ci nuevo ni sus suites. Sin launcher global para conservar logs.
  Fixture 75 expectativas intacto; no carga completa. Sin cuentas/getUpdates/getMe/
  envíos/STT/OAuth reales, push ni GitHub Actions. Windows/Termux pendientes.

## Validación ejecutada en F2C.2

La evidencia y límites de esta unidad están en
[TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md).

- Gateway `npm run check` en copias del árbol staged: Node 24.19.0 y mínimo
  Node 22.13.0, lint/tipos y **242 pruebas** pasan en ambos. Node 22 emite la
  advertencia conocida de `node:sqlite` experimental.
- Docker cacheado `sdkbot-f2b3:local`, Node 22.23.3, `--network none`, imagen de
  producción sin dependencias de desarrollo: **242 pruebas** pasan con el snapshot
  completo versionado y dependencias runtime; no se reconstruyó imagen ni se ejecutó
  Compose. La primera pasada montó solo `gateway/` y falló tres pruebas que requieren
  perfiles versionados de `brain/`; la repetición incluyó el árbol completo y pasó.
- Las 8 pruebas nuevas de `telegramCapture.test.js` cubren migración v1→v2,
  reapertura/offset, IDs mayores de 2^53, rollback de lote, redelivery, namespace,
  exclusiones, despacho admin stale y descarga de audio limitada por stream.
- Códigos y perfiles fueron los del repositorio versionado en copias temporales;
  no se copiaron DB, secretos ni estado local. No se llamaron proveedores/canales,
  STT real, Docker build, ni pruebas de carga de 1M mensajes.

## Validación ejecutada en F2D

La evidencia funcional y los límites de replay están en
[REPLAY-LEGACY-F2D](REPLAY-LEGACY-F2D.md).

- `gateway npm run check` en Node 24.19.0: lint, typecheck y **247 pruebas** pasan.
- Pruebas enfocadas de archivo, captura WA/TG y `legacyDispatch.test.js` pasan;
  migraciones v1/v2→v3, commit/cursor/outbox atómicos, corte antes del wake, reopen,
  ACK persistente, gating por canal, retry, debounce/IA diferido, y transcripción
  audio completada/fallida. `git diff --check` no reporta espacios defectuosos.
- Sin canal real, proveedores, STT real, DB de usuario ni carga de 1M. No se migran
  filas pre-v3 a outbox porque no existe un recibo que pruebe si ya se procesaron.

## Validación ejecutada en F2E.1

- Pruebas WA/TG enfocadas: **34 pasan**, incluyendo ID de proveedor, `external_self`,
  eco WA antes/después del ACK, deduplicación, exclusión de admin/grupos, entero TG
  >2^53, UTF-8 dividido y `ok:false` HTTP 200 sin fila nueva.
- `gateway npm run check` en Node 24.19.0: lint, typecheck y **250 pruebas** pasan.
- Sin canal/proveedor real, credenciales, DB de usuario ni carga de 1M. Detalles y
  límites: [SALIDAS-ACEPTADAS-F2E1](SALIDAS-ACEPTADAS-F2E1.md).

## Validación ejecutada: F2E.2 / carga sintética completa

- Dataset v1 reproducible: 1M mensajes, 2.000 conversaciones, cinco cuentas,
  50.000 redeliveries y 40 aliases WA; throughput 3.152 mensajes/s. Snapshot:
  integridad `ok`, 50.000 eventos retenidos, 0 cuarentenas/FK.
- Dos calentamientos y tres runs medidos, 2.000 páginas por tipo/run y 2.700
  ingestas live/run. En los tres medidos: p95/p99 de lista 1,94–2,55/5,02–5,87 ms;
  página de mensajes 1,87–2,48/4,91–5,87 ms; ingesta steady p99 7,39–12,48 ms;
  event loop p99 10,86–10,90 ms; RSS 280,3–284,2 MiB; cero errores.
- BUG-055: la primera carga halló 50.700 eventos tras el tráfico nuevo; la poda ahora
  ocurre al final de cada commit que genera eventos. La repetición retuvo exactamente
  50.000 en los cinco runs. Saturación por 1.000 items y 32 MiB rechaza con claridad;
  Telegram no confirma el cursor al saturarse y no se crea mensaje/dispatch.
- Evidencia y muestras: [F2E2-CARGA-COMPLETA](F2E2-CARGA-COMPLETA.md) y
  [JSON completo](evidence/F2E2-load-report.json). `gateway npm run check` en
  Node 24.19.0 pasa lint, typecheck y **256 pruebas**.
- Perfil de host distinto (Linux x64, 3 CPU/10,45 GiB vs objetivo 2 CPU/4 GiB): no
  certificar aún el presupuesto de referencia; repetir allí. Takeover queda F5;
  atribución outbound del backfill se mantiene `unknown` hasta el outbox F5.
  Sin canal real, credenciales ni DB de usuario.

## Validación ejecutada: F3.1 / lectura autenticada

Evidencia y contrato de la unidad: [F3.1-LECTURA-AUTENTICADA](F3.1-LECTURA-AUTENTICADA.md).

- API v1 implementada para cuentas, lista y detalle de conversaciones, páginas de
  mensajes y `POST /read`. Panel/gateway validan firma y capacidad; el proxy verifica
  `AccountsResponse`, `ConversationsResponse`, `ConversationResponse`,
  `MessagesResponse` y `ReadResponse`.
- Los cursores son opacos y HMAC; la lista enlaza actor, filtros, época/watermark,
  revisión de agenda/política y lectura local. Cambio concurrente devuelve 410 para
  recargar. Mensajes usan keyset `(occurredAt,id)` y se devuelven cronológicamente.
- `read_cursors` es durable por actor y conversación, monotónico, y no marca recibos
  remotos. Los nombres se proyectan por coincidencia exacta con la agenda; identidad
  no resuelta produce nombre null. Control sigue siendo una proyección de JSON hasta
  F5, sin habilitar takeover ni operadores limitados.
- Añadido BUG-056 (filtros opcionales null) y BUG-057 (búsqueda sensible a caja);
  ambos bloqueaban lectura/filtros F3.1, se reprodujeron, corrigieron y cerraron con
  prueba HTTP. La prueba de archivo también confirma cursor actor-local tras reopen.
- Validación: `npm run check` raíz (contratos/generación/tipos/15 tests) y
  `npm run check` gateway (lint, typecheck y 258 tests) en Node 24.19.0/Linux.
  Prueba adicional de API firmada incluye filtros, empate de timestamps,
  capacidades, historial parcial, rechazo 401/403/422/410 y aislamiento de lecturas.

BUG-024 continúa como puerta antes de crear operadores limitados: esta unidad no
introduce nueva UI ni roles. El SSE exige sesión firmada y `conversations:read`;
cada conexión dura como máximo los 30 segundos del grant firmado, por lo que el
proxy vuelve a resolver y firmar actor/capacidad al reconectar.

## F3.2 completada: SSE, replay y resync

- `GET /v1/events` publica eventos mínimos tras commit desde el worker SQLite.
  El subscriber se instala antes de leer watermark; el replay se pagina hasta ese
  watermark y se deduplica con la cola viva. Sin cursor se entrega un checkpoint
  id-only y el cliente obtiene el snapshot tras abrir el stream.
- Cambio de época o hueco de retención/purga emite `resync.required` en el
  watermark actual. Replay no extiende la ventana de 50.000 eventos. Cola por
  conexión limitada a 1.000 eventos/1 MiB, heartbeat de 15 s y reconexión a 3 s.
- Proxy conserva `Last-Event-ID`, transmite SSE y cierra upstream al desconectar.
  Pruebas cubren auth 401/403, cursor malformado/futuro, cambio de época,
  expiración, carrera determinista replay/live, publicación solo tras commit,
  duplicado silencioso, respuesta de archivo no disponible y cleanup.
- Evidencia: [F3.2-STREAM-SSE-REPLAY](F3.2-STREAM-SSE-REPLAY.md). `gateway npm run
  check`: lint, TypeScript y 264 pruebas; `npm run check` raíz: generación,
  TypeScript y 15 pruebas. Node 24.19.0/Linux. No se encontraron bugs funcionales
  nuevos; BUG-024 permanece como puerta de autorización administrativa legacy.

## F4.1 completada: shell visual de bandeja

- App React/TypeScript/Vite en `gateway/panel/web`, servida por el proceso de panel
  existente bajo `/inbox` solo con `PANEL_CONVERSATIONS_UI_ENABLED=true`. La ruta
  legacy `/` y OAuth se conservan; la UI permanece apagada por defecto.
- Shell adaptable de navegación, conversaciones, hilo y contexto, tokens visuales,
  router y cliente TanStack Query. El ID de chat vive en URL; filtros, búsqueda y
  envío están deshabilitados hasta integrar comportamiento real. No hay fixtures
  de conversación en la interfaz.
- Docker tiene etapa de build separada para Vite y copia el artefacto al runtime,
  que conserva `npm ci --omit=dev`. No se abre un servicio/canal adicional.
- BUG-058/059/060 se reprodujeron y cerraron en esta unidad: import de icono,
  ESLint sobre bundle generado y setup Vitest descubierto como test de Node.
- Evidencia: [F4.1-SHELL-VISUAL](F4.1-SHELL-VISUAL.md). `gateway npm ci` limpio y
  `gateway npm run check`: ESLint/TypeScript pasan; 3 pruebas Vitest, build Vite,
  prueba HTTP del build y 269 pruebas Node gateway pasan en Node 24.19.0/Linux.
- Imagen Docker Node 22 construida con CA temporal vía BuildKit Secret; una prueba
  dentro de la imagen confirma bundle/contratos presentes y Vite ausente del runtime.
  El CA solo se monta durante `npm ci`, no queda en capas. BUG-061 cierra la
  adaptación del builder a instalaciones detrás de CA corporativo.
- La auditoría inicial encontró BUG-062 P1 en `sharp@0.35.3` y
  `music-metadata@11.14.0`, transitivos de Baileys. Se cerró en un commit de lockfile
  separado; la evidencia está abajo y en
  [DEPENDENCY-SECURITY-BUG-062](DEPENDENCY-SECURITY-BUG-062.md).
- No hubo navegador E2E con viewport ni prueba visual manual; queda como límite
  registrado, junto con la conexión de API pendiente. El CSS incluye breakpoints,
  y Vitest verifica regiones, navegación y foco por teclado.

## BUG-062 completado: dependencias de medios

`npm audit fix` actualizó solo `gateway/package-lock.json`: `sharp@0.35.5` y
`music-metadata@11.16.1` bajo el Baileys existente. Auditoría completa y producción
dan cero vulnerabilidades; gateway check conserva 269 pruebas y 3 Vitest. Docker
Node 22 se reconstruyó con el CA temporal y probó runtime, bundle, contrato y
ausencia de Vite/CA. Commit separado de la UI.

## F4.2 completada: lectura HTTP real de la bandeja

- La app consulta cuentas, lista filtrada, detalle e historial paginado a través de
  `/api/v1` del panel OAuth. La selección queda en la URL. Búsqueda por contacto,
  filtros no leídos/abiertas/canal y páginas siguientes usan cursores de la API.
- El hilo carga primero los mensajes recientes, ordena cronológicamente las páginas
  anteriores y conserva el ancla de scroll. Representa contenido multimedia y su
  disponibilidad; la ficha contextual presenta canal/estado, automatización,
  ciclo, no leídos y cobertura sin mostrar IDs del proveedor.
- Al abrir mensajes entrantes actualiza el cursor local monotónico por
  `inboundSeq`; esto no manda recibos remotos. Carga, vacío, errores, reintentos y
  cursor vencido tienen estados explícitos. BUG-063 se cerró: al vencer un cursor
  de lista, “Actualizar lista” vuelve a la primera página.
- Evidencia: [F4.2-LECTURA-HTTP-REAL](F4.2-LECTURA-HTTP-REAL.md). `gateway npm run
  check` pasa en Node 24.19/Linux: 9 pruebas Vitest, build Vite y verificación HTTP
  del artefacto, además de 269 pruebas Node. El build Docker Node 22 pasa con CA
  temporal BuildKit. El contenedor de sondeo no pudo arrancar porque el filesystem
  llegó al 100% y Docker no pudo crear la capa escribible; el build y las pruebas
  locales sí finalizaron.
- La UI no implementa envío ni toma de control; esos flujos quedan para F5/F6.
  F4.3 conecta SSE, caché, reconexión, ancla de scroll y resync.

## F4.3 completada: eventos en vivo de la bandeja

- La UI abre el SSE autenticado y actualiza listas/detalle con invalidaciones
  agrupadas. Para mensajes del chat seleccionado refresca solo páginas necesarias.
- Si el replay supera una página, sigue cursores hacia atrás hasta solapar con el
  snapshot reciente que ya estaba cargado. Deduplica por ID y conserva el ancla
  cuando el operador lee mensajes anteriores; el contador ofrece volver al final.
- Eventos recibidos durante un fetch dejan el hilo marcado para otro refresco al
  terminar la petición en curso. CURSOR_EXPIRED/DATA_EPOCH_MISMATCH reinician las
  páginas y cargan snapshot tras completar el reset.
- BUG-070 cerró el hueco visual con más de 50 mensajes tras una desconexión.
  Evidencia: [F4.3-STREAM-INBOX](F4.3-STREAM-INBOX.md).
- PR #10 fusionada a main (commit `cf1a1cd`, head del PR `a390c71`). GitHub Actions run 39485451344 pasó los cinco jobs:
  13 pruebas Vitest del panel, build/servido del artefacto, 269 pruebas Node,
  smoke, spike SQLite, contratos Node 22.13/24 y brain Ruff/pytest.
- No se probaron canales reales ni E2E manual en navegador. La revisión visual del
  viewport móvil sigue pendiente; F4.3 se validó con pruebas de componente/CI.

## F5: BUG-043 cerrado — reintento Telegram ligado a la cuenta de origen

- `TelegramAdapter.sendMessage` captura token, accountId, adminChatId y generación
  al iniciar el envío. Si llega un 400 de formato después de una rotación, el
  reintento se detiene con `TG_CONNECTION_CHANGED`; no usa el token nuevo.
- Una respuesta aceptada que llega tarde se archiva bajo la cuenta y configuración
  admin capturadas por esa intención, aunque el adapter ya esté conectado a otra.
- Evidencia: regresiones con transporte controlado en
  `gateway/tests/telegramCapture.test.js`; `cd gateway && npm run check` pasó con
  lint, typecheck, 13 pruebas Vitest, build servido y 271 pruebas Node en Node
  24.19.0/Linux.
- Commit local de código y regresiones: `8a84f8c`. F5 no está completada; este
  cierre solo elimina una puerta de seguridad del dispatcher Telegram.

## F5.1: Estado de control durable

- SQLite v5 añade acceso, modo, lifecycle, propietario, versiones, estado de
  operación y metadatos de handoff por conversación. Migrar v4 conserva filas y
  asigna defaults neutrales con IA apagada.
- `writeControlState` aplica CAS con expectedVersion, registra actor en auditoría,
  incrementa controlVersion/aggregateVersion y añade control.changed de forma
  atómica. Conflicto obsoleto no cambia estado/seq; estado y auditoría sobreviven
  una reapertura.
- La bandeja sigue proyectando contactos/settings JSON; los campos SQLite son
  staging hasta completar el informe y corte. No hay endpoints de control ni
  barrera de envíos conectados todavía. Sin bugs de producto nuevos en esta unidad;
  los fallos iniciales fueron fixtures v1/v2 que simulaban versiones antiguas con
  columnas v5 presentes; se corrigieron y sus migraciones pasan.
- Evidencia: [F5.1](F5.1-CONTROL-DURABLE.md). `cd gateway && npm run check` pasó:
  lint, typecheck, 13 Vitest, build/serving del panel y 273 pruebas Node en Node
  24.19.0/Linux.
- Commit local por F5.1: incluido en el historial de esta rama; sin push mientras
  F5 siga abierta: `2ac25ca`. F5.2 también está cerrada y committeada localmente;
  el siguiente punto es F5.3.

## F5.2: Dry-run verificable de importación

- `npm run conversations:control-dry-run` lee contactos/settings JSON y el
  inventario de perfiles, consulta solo conversaciones SQLite y emite checksum
  por archivo/registro, target exacto, recuentos y motivo de revisión/cuarentena.
- Mapea `phone`/`lid` solo por identidad WhatsApp exacta. Ambigüedad entre cuentas,
  identidades faltantes y reglas contradictorias se ponen en cuarentena; grupos
  conocidos se excluyen. Handoff importado sigue en human aunque su TTL legacy
  haya vencido. Settings de proveedor no se imprimen ni migran aquí.
- La CLI bloquea el lock del gateway activo, sidecars WAL/SHM/journal y esquemas
  distintos de v6. SQLite abre immutable/read-only; prueba no cambia bytes de JSON
  ni DB y no crea sidecars. No se leyó ningún contacts/settings real ni se ejecutó
  un corte. Un informe con blockers devuelve exit 2; `cutoverAllowed` queda falso.
- Evidencia: [F5.2](F5.2-IMPORT-DRY-RUN.md). `cd gateway && npm run check` pasó:
  lint, typecheck, 13 Vitest, build/serving del panel y 275 pruebas Node en Node
  24.19.0/Linux. Las dos pruebas F5.2 cubren la política y la CLI read-only.
- No aparecieron bugs de producto nuevos para backlog. El siguiente punto exacto
  es **F5.3: staging idempotente, corte de autoridad y recuperación**, todavía sin
  ejecutar contra datos del entorno.

## F5.3: Staging, delta y corte recuperable

- SQLite migra v5→v6 en el mismo archivo, conserva epoch/secuencia/controles y
  agrega perfil/revisión por conversación, política global, authority y tablas de
  migrationId, ejecuciones, entradas y snapshots. La autoridad inicial continúa
  `legacy`.
- `npm run conversations:control-import` es de solo lectura por defecto. `--apply`
  guarda y verifica el plan por lotes; no escribe columnas de control activas.
  `--exclude-no-conversation` registra explícitamente como excluidos solo los
  contactos sin destino exacto en el snapshot; inválidos y ambiguos permanecen
  bloqueados, y un destino desaparecido tras una importación previa exige revisión.
  Repetir la misma fuente retoma la ejecución idempotente. La delta detecta bajas y
  remapeos; ambos bloquean salvo `--accept-source-removals`/
  `--accept-identity-changes`, decisiones que quedan auditadas en el informe.
- `--cutover` solo acepta staging verificado y requiere que F5.4 registre el servicio
  común listo. La aplicación es por lotes de 100 con snapshot por control; cada
  cambio emite `control.changed`. Una interrupción deja al gateway y dry-run
  bloqueados hasta `--resume-cutover` o `--rollback`; el rollback conserva versiones
  monotónicas. Cada conversación cambiada emite `control.changed`. Se revalidan los
  hashes de JSON/perfiles antes de verificar y activar.
- Se corrigió el caso de F5.2 donde settings omitía `currentProfile`: ahora el
  informe incluye valores efectivos por defecto. No se ejecutó `--apply` contra
  datos runtime, ni se cambió autoridad. BUG-050 permanece F5.6; BUG-051 sigue como
  puerta antes de migrar un archivo real. No apareció otro defecto para backlog.
- Evidencia: [F5.3](F5.3-STAGING-CUTOVER.md). 9 pruebas enfocadas pasan. `cd gateway
  && npm run check` pasó lint, typecheck, 13 Vitest, build/serving del panel y 282
  pruebas Node en Node 24.19.0/Linux.
- F5.3 queda validada y se compromete localmente; sin push hasta cerrar F5. El
  siguiente punto exacto es **F5.4: servicio compartido y activación segura del
  corte**, integrado en API, comandos y estado.

## F5.4: Servicio de control compartido y activación

- `ControlService` centraliza takeover, release, lifecycle, acceso, perfil y política
  global. API autenticada, comandos heredados y estado escriben en la misma autoridad
  con expectedVersion y actor; los destinos legacy se buscan por identidad exacta,
  canal y cuenta, y se rechazan coincidencias ambiguas.
- El takeover guarda operación/idempotency key y versión antes de drenar. El gateway
  espera buffers ACK y salida activa antes de confirmar; al reiniciar retoma
  operaciones pendientes de forma segura. La migración v6→v7 conserva la línea de
  eventos, admite eventos de política sin conversación y crea la tabla de operaciones.
- El gateway registra readiness; el corte verificado de autoridad se probó con DB
  temporal. No se leyó ni modificó el archivo de control runtime ni se ejecutó un
  corte sobre datos reales. La política global se aplica a conversaciones neutrales;
  una revisión requerida, cierre o exclusión mantiene la IA bloqueada.
- Se corrigió durante validación el valor de schemaVersion devuelto al abrir v7,
  aceptación de v7 en el informe de staging y la proyección importada de revisión y
  perfil. BUG-071 documenta un resumen inflado en `/ignorar contactos de agenda`;
  el control aplicado permanece correcto y el ajuste queda para después.
- Evidencia: [F5.4](F5.4-CONTROL-SERVICE.md). 6 pruebas del servicio, 7 pruebas de
  migración/corte, 15 contratos, lint y typecheck pasan.
- F5.4 queda validada y con commit local; sin push hasta cerrar F5. Sigue **F5.5:
  barrera y coordinación de jobs**.

## F5.5: Barrera y coordinación de jobs

- El buffer y el lock de generación usan `conversationId` cuando SQLite es autoridad,
  también cuando un hilo llega por identidades remotas distintas. Cada trabajo lleva
  `controlVersion`, `contextVersion` y `policyVersion`; la captura se vuelve a
  comprobar al vencer debounce, al entrar al pool, antes/después de generar, antes
  de typing, en el retry y antes de cada globo/pausa.
- Un cambio de control aborta el fetch de generación, cancela esperas de typing y
  evita que se envíen globos siguientes. Al cambiar acceso, lifecycle o perfil se
  drena el trabajo obsoleto; un cambio de política global invalida trabajos/buffers
  afectados. La operación de takeover espera el mismo drenaje antes de confirmar.
- Con autoridad SQLite, el arranque archiva el JSONL heredado y deja una cola nueva
  vacía. La cola no se reabre ni reejecuta al reiniciar con la autoridad nueva. No se
  inspeccionó ni modificó la cola runtime; la prueba usa un archivo temporal.
- Evidencia: [F5.5](F5.5-JOB-BARRIER.md). 2 pruebas de barrera IA, 7 de servicio y
  12 de queue/dispatch pasan; también pasan 12 pruebas Telegram, lint y typecheck.
  BUG-050 quedó abierto al cerrar F5.5 y se cerró después en F5.6.
- F5.5 queda validada y con commit local; sin push hasta cerrar F5. Sigue **F5.6:
  outbox y salida común**.

## Pendientes materiales

- F5 aborda toma de control, cancelación de IA, contexto y outbox; BUG-046/050
  son puertas de esa entrega. BUG-051 mantiene una revisión obligatoria antes de
  migrar archivos preexistentes; su herramienta de informe ya está implementada.
- BUG-010 sigue parcial; BUG-035/037 quedan para F8. Windows/Termux y canales reales
  no están validados; la historia previa que conservan los proveedores es limitada.
- BUG-024 antes de operadores limitados; BUG-014 antes de Python paralelo.

## Regla de cierre para la siguiente sesión

Actualizar estado y solo checkboxes demostrados; hacer commit probado e informar
hash. Consultar [BACKLOG.md](BACKLOG.md) para el estado y aceptación de cada bug.

BUG-005/006/007/009/012/043/044/045/047/050/052/053/054/055/070 están cerrados; BUG-008/010/011/014/024/035/037/046/051/071/072 siguen abiertos o parciales según el backlog. BUG-016 fue probado en repositorio y alias del adapter, sin afirmar F2 completa.

Cierres históricos: commits F2C.1/F2C.2/F2D/F2E.1 están en el log local; F2B.3 `42b8321`, F2B.2 `7d99f36`, F2B.1 `4bb4ec3`, F2A `37525a1`.

## F5.6: Outbox y salida común

- `ChannelAdapter.sendMessage` ahora es el puerto común; WhatsApp y Telegram
  implementan `sendMessageRaw` detrás de él. La migración SQLite v7→v8 agrega
  intents con idempotency key/fingerprint, cuenta/destino, actor/origen/política,
  control snapshot y estados `intent`, `sending`, `accepted`, `rejected` y
  `delivery_unknown`.
- El intent se confirma antes de la llamada de red. Duplicados aceptados devuelven
  el resultado persistido; claves con contenido distinto fallan. Un `sending` al
  iniciar se convierte en `delivery_unknown`; no hay retry automático y se añadió
  API interna de consulta/conciliación con actor y nota obligatorios. El claim IA
  verifica control/contexto/política en la transacción de SQLite.
- La IA guarda clave por globo; una salida fallida/ambigua no vuelve a encolar toda
  la generación. La cola antigua usa su UUID durable. Campañas usan una clave por
  broadcast/destino y escriben la clave antes del proveedor. Campañas anteriores
  que quedaron `sending` sin recibo se pausan para revisión. `/notify` requiere una
  clave y usa el adaptador; avisos Telegram usan el mismo puerto.
- BUG-012 y BUG-050 se cerraron con pruebas. BUG-072 anota que `/telegram/test`
  conserva una sonda directa para tokens borrador aún no conectados. BUG-071 sigue
  como defecto de resumen no bloqueante.
- Evidencia: [F5.6](F5.6-OUTBOX.md); migración/concurrencia/reinicio, transportes
  WA/TG y campañas pasan. `gateway npm run check` pasa con lint, tipos, 13 pruebas
  Vitest, build y 301 pruebas Node. No se leyeron ni modificaron archivos runtime.
- F5.6 queda validada; sigue F5.7: contexto explícito,
  generationId/reanudación y confirmación solo de globos enviados.

## F5.7: Contexto explícito y reanudación IA

- Gateway arma cada `GenerateReply` con contexto versionado del archivo. Solo las
  salidas humanas/IA con intent aceptado se incorporan; mensajes propios sin
  correlación aceptada quedan fuera. Brain persiste el borrador por generationId
  para reanudar y no agrega texto no enviado a su memoria legacy.
- SQLite v9 agrega secuencia monotónica y frontera durable por conversación.
  `/limpiar memoria` conserva el archivo, mueve la frontera y cancela trabajos con
  contexto viejo. Las claves de outbox por globo permiten replay local tras
  reinicio y evitan repetir globos aceptados.
- La pausa global drena trabajos IA sin desactivar captura ni salida humana.
  Release conserva `future_only`; `process_pending` responde 409 hasta F6.
- Validación de Brain: Ruff limpio y 26 pruebas. F5.8 agrega la prueba integrada y
  ejecuta el check completo del gateway.
- Evidencia: [F5.7](F5.7-CONTEXTO-IA.md). Commit F5.7: `52f2130`.

## F5.8: Aceptación integrada

- Se ejecutó la matriz con archivo SQLite temporal, proveedor IA falso y transportes
  falsos. Cubre cancelación entre globos, takeover con llamada de red incierta,
  idempotencia/reinicio del outbox, mensajes humanos en el prompt, replay de una
  respuesta aceptada, salida desconocida desde el teléfono, pausa global y frontera
  de `/limpiar memoria`.
- Se corrigieron fixtures de archivo v4–v7 que bajaban `user_version` sin quitar
  las columnas v9 o modelaban una tabla `messages` incompleta. No hizo falta un
  cambio correctivo en la migración de producción.
- Gateway `npm run check`: ESLint y TypeScript limpios; panel typecheck, 13 pruebas
  Vitest, build y servido del build pasan; suite Node 310/310. Brain: Ruff limpio y
  26 pruebas pasan.
- BUG-073 (eco WA antes de ACK lento) y BUG-074 (retención de respuestas de
  generación) quedan abiertos como mejoras no bloqueantes con aceptación y fase
  límite en [BACKLOG.md](BACKLOG.md). No se usaron canales reales ni datos runtime.
- Evidencia: [F5.8](F5.8-ACEPTACION-INTEGRADA.md). Fase 5 queda validada; el próximo
  paso es iniciar F6 después de publicar la rama.

## F6.1: Control humano y envío desde el hilo

- Se conectaron los botones de tomar/devolver control y resolver/reabrir. La toma
  de control pendiente se consulta por operación; el compositor exige permiso,
  canal conectado/compatible, lifecycle abierto, identidad sin revisión y control
  humano confirmado con propietario autorizado.
- `POST /messages` usa la identidad canónica de la conversación y un intent durable
  ligado a actor/conversación/`clientMessageId`. El worker revalida snapshot y
  propietario al reclamar; release, reasignación y resolución esperan si un envío
  humano ya está en curso. La aceptación se reconcilia con el mensaje archivado y
  publica `message.updated` con autor y `clientMessageId`.
- La UI conserva el borrador ante errores, muestra estado optimista y exige
  confirmación informada cuando el resultado HTTP/proveedor sea incierto. Se fuerza
  texto plano para Telegram. Las incertidumbres sobreviven al cambio de conversación;
  una operación todavía `sending` consulta su misma clave y no ofrece crear otro
  intent. El mensaje archivado limpia la incertidumbre y el optimismo. Se amplió
  `ErrorCode` tras encontrar que la frontera no podía serializar los códigos de
  conflicto implementados en F5.
- Evidencia: [F6.1](F6.1-ENVIO-HUMANO.md). `npm run contracts:generate`, `cd
  gateway && npm ci`, `npm run lint`, `npm run typecheck` y `npm run panel:typecheck`
  completados; lint y tipos limpios. No se ejecutaron suites de pruebas en esta
  entrega. No se usó una cuenta de canal real.

## F6.2: Selección explícita de entradas al devolver el control

- La migración SQLite v9→v10 agrega watermarks de entrada atendida y corte de
  reanudación. En bases existentes ambos parten del `inbound_seq` actual, así que
  una actualización no ofrece mensajes históricos como pendientes por accidente.
- `future_only` conserva acceso/perfil y fija el corte en la transacción que
  devuelve el control; los despachos antiguos pendientes quedan omitidos. La
  ruta de despacho vuelve a comprobar el corte antes de iniciar automatización.
- `process_pending` presenta como máximo 100 entradas live, recientes (24 h), no
  atendidas y con texto/transcripción/caption procesable. El operador marca IDs
  explícitos. La selección lleva una huella de control, política, watermarks e
  integridad del payload; el servidor valida esa huella y la lista dentro de la
  transacción que cambia el control. Entradas excluidas permanecen en el historial.
- La aceptación durable de una salida humana o IA avanza el watermark según la
  entrada declarada. Una entrega `sending` o `delivery_unknown` bloquea
  `process_pending`; `future_only` sigue disponible. BUG-075 deja la conciliación
  autenticada de entregas inciertas para F7. BUG-076 registra los metadatos de
  contacto que no están disponibles al reconstruir ciertos replays antiguos.
- Evidencia: [F6.2](F6.2-REANUDACION-PENDIENTES.md). `gateway` lint, typecheck y
  panel typecheck; contratos generados y typecheck pasan. No se ejecutaron suites
  de pruebas ni se usó una cuenta real.
- Próximo: **F6.3**, recorrido E2E de entrada, takeover, respuesta humana, entrada
  durante human, release y respuesta IA con contexto; después F6.4 smoke en cuenta
  de prueba cuando esté disponible. Fase 6 sigue incompleta.

## F6.3: Flujo integrado de conversación

- La prueba `f63ConversationFlow.test.js` recorre SQLite, cola durable, API de
  bandeja/hilo, takeover, salida humana archivada, entrada durante human, selección
  explícita `process_pending` y siguiente respuesta IA con contexto ordenado. Usa
  Brain y transporte falsos; no usa una cuenta ni proveedor real.
- El cutover integrado expuso BUG-077, validadores de importación que rechazaban
  schema v10; se corrigieron y el cutover pasa. También se corrigió BUG-078 para que
  todo inicio recupere intents `sending` a `delivery_unknown`, incluso cuando la base
  ya está en v10. Ambos quedan cerrados con prueba.
- Siete suites enfocadas: 56/56; gateway lint, typecheck y panel typecheck pasan;
  contratos generados y typecheck pasan; `git diff --check` pasa. Evidencia:
  [F6.3](F6.3-FLUJO-CONVERSACION.md).
- F6.3 completada. Próximo: F6.4, smoke manual con cuenta WA/TG de prueba cuando
  esté disponible. La presentación del hilo en navegador tampoco se validó aquí;
  registrar ese límite junto al smoke. Fase 6 sigue incompleta.

## F6.4: Smoke manual de canal

- El 2026-10-21 se conectó una sola instancia local en `work` (`1d76ec2`) con
  WhatsApp abierto, Brain saludable y cola vacía. El marcador
  `F6.4-WA-20261021-01` se archivó una vez en la bandeja/log. El inbound posterior
  al primer reinicio actualizó la actividad a `2026-10-21T06:49:51Z`, quedó con
  `unreadCount=1` y el log registró `ignored_all_strict` a `06:49:51.279Z`; no hubo
  respuesta automática. La simulación F6.3 permanece separada del smoke real.
- En el primer intento de takeover, la UI recibió `CONTROL_AUTHORITY_NOT_ACTIVE`
  porque la autoridad aún era `legacy`; no se envió respuesta y el contacto volvió
  a `neutro`. La razón de no probar respuesta humana/release debió explicarse en
  ese momento: F5.3 bloqueaba el corte por dos identidades ambiguas y no existía
  una decisión parcial documentada.
- Para respetar “mantenerlas bloqueadas”, se añadió `--preserve-ambiguous-blocked`.
  Solo se admite si todas las cuarentenas son `identity_ambiguous`, `globalMode` es
  `ignored_all` y sus cuatro conversaciones candidatas ya están inactivas. El
  plan deja las dos entradas en cuarentena y no escribe esos controles. 14 pruebas
  enfocadas de importación/migración pasan; lint, typecheck, `git diff --check` y
  el build de la bandeja React pasan.
- El dry-run live mostró 43 importados (41 contactos `neutral/off` y 2 settings),
  962 excluidos por no tener conversación, 2 ambiguos y 0 con revisión requerida.
  La revisión confirmó los cuatro candidatos inactivos bajo `ignored_all`. El
  staging y corte terminaron con código 0; autoridad `sqlite`, servicio listo,
  `ignored_all` conservado y `controlsChanged=0` en esas cuatro conversaciones.
  No se eligió ni unió ninguna identidad.
- Se reinició una sola instancia con listeners en `127.0.0.1`, bandeja React
  habilitada y actor dev. Brain, Gateway y panel responden; WhatsApp y Telegram
  figuran `open`, Brain `/health` = `ok`, cola en cero y `globalMode=ignored_all`.
  La API v1 devuelve HTTP 503 `SERVICE_UNAVAILABLE` porque falta
  `SDK_PANEL_GATEWAY_SECRET` en Gateway y panel. El hilo no carga, por lo que aún
  no se hicieron takeover, respuesta humana, segunda entrada ni release. No se
  ejecutó reset ni hubo otro inbound después del corte.
- Teclado y viewport móvil se revisaron parcialmente: Tab alcanzó la navegación
  con foco visible y 390 × 844 px no produjo desbordamiento horizontal. La sesión
  aún no tenía configurado el secreto compartido v1 en ese punto, por lo que no se
  pudo validar entonces el hilo/compositor ni continuar el smoke real.
- El smoke live de WhatsApp completó takeover, respuesta humana, entrada durante
  `human` y release con `process_pending`; el panel mostró una respuesta de IA
  enviada una vez. Para la prueba se habilitó temporalmente `conversations:write`
  en un panel adicional de loopback y luego se cerró; el actor del panel original
  conservó sus capacidades. El chat de prueba quedó `neutral/off` y
  `globalMode=ignored_all` se verificó al final. La evidencia no inspeccionó el
  payload de contexto live. Ver [F6.4](F6.4-SMOKE-CANAL.md).

## Revisión del backlog antes de F7

- En esa revisión, `work` y `origin/work` estaban sincronizados en `5a77104` y no se
  iniciaría F7 mientras F6.4 siguiera pendiente, porque la hoja de ruta exige v1
  estable. F6.4 se cerró en la continuación documentada abajo.
- BUG-006/007 tenían evidencia de cierre F5.5/F5.7/F5.8, pero sus filas seguían
  abiertas; BACKLOG.md ahora refleja los cierres y referencias de aceptación.
- Gates por alcance de F7: BUG-024 antes de habilitar operadores limitados;
  BUG-008/046 antes de afirmar paridad segura de comandos Telegram; BUG-035 en la
  aceptación del pairing; BUG-072 prohíbe asumir retry seguro del test de token.
  BUG-075/076 quedan condicionados a ofrecer conciliación o paridad de replay.
- BUG-010/011 requieren aceptación o reparación si se conserva paridad de comandos
  legacy. BUG-051 bloquea migrar un archivo runtime existente; BUG-071/073/074 y
  BUG-066/069 siguen en sus límites anotados. No se ejecutaron pruebas en esta
  revisión documental.

## Reanudación de F6.4 — 2026-10-22

- En `d7af68b` se inició una instancia local de Brain, Gateway y Panel con listeners
  loopback. Health checks: HTTP 200; WhatsApp/Telegram `open`; Brain `ok`;
  `globalMode=ignored_all`; cola pendiente 0. El actor de Panel tuvo solo
  `conversations:read`. La API mostró 48 conversaciones, 0 no leídas y 4 con
  `requiresReview`; no se modificaron controles ni se enviaron mensajes.
- `cd gateway && npm run panel:check`: typecheck pasa, 13 pruebas Vitest pasan,
  build Vite pasa y `panelWebBuild.test.js` pasa 1/1. `/inbox/` respondió HTTP 200;
  las cuentas WA y TG reportaron estado `connected`.
- En la primera inspección visual CUA reportó inventario vacío de aplicaciones y
  navegadores. El contexto de una generación live no se instrumentó y el smoke de
  Telegram seguía sin ejecutar; la instancia quedó disponible en loopback.
- En la continuación del 2026-10-22 se recibió un segundo marcador WA live durante
  `human`; `pending-resume` mostró un candidato y cero salidas inciertas. Se procesó
  la selección explícita y el archivo confirmó una respuesta IA `external_self`
  enviada una vez. Se permitió temporalmente solo ese chat, con `globalMode` aún
  `ignored_all`; al terminar quedó `neutral/off`, `status=confirmed`, cola y
  trabajos en vuelo en cero. El panel de escritura adicional se cerró.
- Se corrigió el layout móvil: con un hilo seleccionado, 390 × 844 y 320 × 844 px
  mostraron historial y compositor sin overflow ni solapamiento con la navegación;
  a 390 × 844 px el compositor estuvo habilitado durante takeover humano. El build
  de la bandeja pasó con `npm run panel:build`. En la continuación, Tab recorrió
  los 64 elementos alcanzables del hilo con foco visible en todos; incluyó
  devolución de control, resolución, historial y compositor. `Tomar control`
  también recibió foco visible en modo pausado. El hilo se restauró a atención
  pausada y el panel temporal se cerró.
- Telegram se reserva para administración. El marcador enviado al chat
  administrativo/self-chat se enrutó por `self_chat_ai` y produjo una respuesta
  legacy; queda como observación de esa ruta. El smoke de atención a clientes TG
  no aplica al alcance acordado. La revisión final trazó la petición live desde el
  inbound seleccionado hasta `message`, el historial SQLite y la etiqueta
  `Operador humano`; `node --test tests/f63ConversationFlow.test.js` pasó 1/1 y
  comprueba el contrato integrado. No se conservó el JSON literal de la petición
  live. F6.4 y Fase 6 quedan completadas con esa limitación registrada.
  [Evidencia](F6.4-SMOKE-CANAL.md).

## Fase 7.1 — Resumen con métricas del archivo — 2026-10-22

- En `main`, se añadió la primera vista real de F7: Resumen con periodos móviles
  de 7/30 días, inicio incluido y fin excluido en UTC. La API autenticada exige
  ambos límites, máximo 90 días y permiso `conversations:read`.
- Los conteos usan mensajes entrantes con secuencia durable y salidas de IA/humano
  cuyo estado del outbox es `accepted`, agrupados por canal. Se muestra la fecha
  mínima de entrada aún disponible en el archivo; no se infiere actividad fuera
  de sus datos retenidos y no se expone texto ni identidad.
- La migración SQLite v11 añade índices de consulta temporal; se aceptó v11 en
  lectura inmutable/importación. El proxy valida `SummaryResponse`. La navegación
  React enlaza `/inbox/summary`, con estados de carga/error, periodo, métricas,
  tabla de canales y nota de cobertura.
- Verificación: `npm run check` en la raíz (contratos) y `cd gateway && npm run
  check` (lint, typecheck, 14 pruebas Vitest, build y pruebas completas del
  Gateway). La prueba agregada comprueba límites `[from,to)`, conversaciones
  únicas por canal, salidas aceptadas y rechazo de intervalos inválidos; la prueba
  de API cubre contrato, query incompleta y permiso.
- Alcance cerrado: solo la unidad Resumen. Contactos, Canales, Asistente, Sistema
  e inventario de paridad siguen pendientes dentro de F7. No se hizo push ni
  despliegue.

## Fase 7.2 — Contactos — 2026-10-22

- React reemplaza el placeholder de Contactos por una lista paginada de conversaciones
  archivadas, búsqueda por nombre y filtro por canal. La lista no expone teléfono,
  JID ni ID remoto; incluye acceso, perfil IA y enlace a la conversación.
- Los cambios de acceso/perfil usan PATCH v1 por `conversationId`, exigen
  `conversations:write` y comparan `controlVersion`. El backend delega al
  ControlService SQLite; cambiar el perfil mantiene la invalidación durable del
  contexto. El endpoint autenticado `/v1/profiles` devuelve únicamente clave y
  nombre, nunca contenido de prompts. Actores sin escritura ven valores de solo
  lectura. La ficha de Bandeja muestra permiso y perfil desde la misma proyección.
- BUG-024 no se amplió: la UI nueva no llama endpoints legacy y no se incorporaron
  grants limitados. Perfiles no disponibles quedan visibles como tales; la API
  valida cada asignación contra el inventario actual antes de guardar.
- Verificación: raíz `npm run check` pasó (17 pruebas de contratos); tras regenerar
  contratos se ejecutó `cd gateway && npm ci`. `cd gateway && npm run check` pasó
  lint, typecheck, panel typecheck, 16 pruebas React, build Vite, prueba de montaje
  y 318 pruebas de Gateway. La suite de API cubre listado de perfiles sin contenido,
  denegación de escritura a actor de solo lectura y asignación de perfil con CAS.
- No se hizo push ni despliegue. Siguiente unidad: F7.3 Canales; cubrir pairing
  existente sin iniciar una segunda instancia ni alterar QR/código vigentes.

## Fase 7.3 — Canales — 2026-10-22

- `/inbox/channels` muestra el estado de WhatsApp y Telegram desde cuentas v1.
  Pairing WhatsApp reutiliza el único gateway: SSE QR con vencimiento visible,
  solicitud por código restaurada, expiración informativa y bloqueo de controles
  mientras otro método está activo. No se agregó inicio de gateway ni transporte.
- Telegram se presenta solo como canal administrativo. La pantalla escribe token
  y Chat ID reingresados por el administrador; nunca lee sus valores guardados.
  `/telegram/settings/meta` responde solo `configured` y `chatIdConfigured`. No
  hay botón de prueba ni ejecución de `/telegram/test` desde React.
- BUG-024 cerrado: con OAuth, `admin:write` explícito habilita `/api/*` legacy y
  su UI; sesiones de solo lectura conservan `/inbox/*`. Pruebas verifican que
  status, QR, logs, command y reset se deniegan antes del proxy, incluso con
  `X-Status-Token`, mientras una cuenta administrativa autorizada pasa.
- Verificación: raíz `npm run check` pasó (17 contratos). Gateway `npm run check`
  pasó ESLint, typecheck, 21 pruebas React, build y prueba de montaje, más 320
  pruebas Gateway. `panelBoundary.test.js` y `telegram.test.js` pasaron 32/32.
  Se usaron solo datos/stubs; no se inició pairing real ni se envió Telegram.
- No se hizo push ni despliegue. Siguiente unidad: F7.4 Asistente.

## Fase 7.4 — Asistente — 2026-10-22

- `/inbox/assistant` reemplaza el placeholder con lista y editor de perfiles
  Markdown. La sesión sin `admin:write` ve solo claves/nombres mediante `/v1/profiles`
  y no solicita contenido ni llama rutas legacy. La edición usa rutas `/api/*` ya
  cerradas por la frontera OAuth de F7.3.
- El borrador protege los cambios al cambiar de perfil y navegar, y avisa ante
  recarga/cierre. Importa `.md`/`.txt` local hasta 900.000 bytes; exporta desde el
  borrador actual, incluso con cambios pendientes. Incluye guardar, confirmación
  antes de sobrescribir una clave, recarga, prompt compilado y eliminación
  confirmada; `default` conserva su protección. Las restricciones de formato las
  valida el brain y un rechazo conserva el borrador.
- Pruebas de componente con APIs simuladas: 9 casos para permisos, lectura, edición,
  cambios sin guardar, navegación cancelada, guardado exitoso/rechazado, reemplazo,
  importación/exportación, recarga, prompt y eliminación. No se conectó brain live.
- Verificación: `cd gateway && npm run check` pasó ESLint, typecheck Gateway/React,
  30 pruebas React, build Vite y montaje bajo `/inbox`, más 320 pruebas Gateway.
  No cambiaron contratos y no se ejecutó un proveedor real.
- No se hizo push ni despliegue. Siguiente unidad: F7.5 Sistema.

## Fase 7.5 — Sistema — 2026-10-22

- `/inbox/system` reemplaza el placeholder e incorpora diagnóstico, logs SSE de
  Gateway/Brain, consola del manejador administrativo, inicio de Brain, pausa del
  bot y mantenimiento. Sistema aparece también en la navegación móvil.
- Solo `admin:write` solicita estado, logs y operaciones legacy. Los comandos no
  pasan por una shell. Limpiar logs pide confirmación y afecta el archivo activo;
  los rotados se conservan. La pantalla conserva restart, reset de sesión WA y el
  reset limpio con confirmación inicial, 10 s de lectura, palabra `BORRAR-TODO`
  durante 60 s y una sola solicitud. Ante resultado destructivo incierto bloquea
  otro intento y pide revisar el estado.
- Prueba enfocada: 8 casos con API y EventSource simulados. Se probaron permisos,
  estado, Brain, comando único, ciclo SSE/filtros, limpieza de logs, reset WA,
  temporizadores/palabra exacta del reset limpio y reinicio Gateway. No se ejecutó
  ningún comando real ni se modificó estado local/runtime.
- `cd gateway && npm run check` pasó ESLint, typecheck Gateway/React, 38 pruebas
  React, build Vite, montaje bajo `/inbox` y 320 pruebas Gateway. `git diff --check`
  pasó. Sin cambios de contratos y sin proveedores externos.
- Evidencia: [F7.5-SISTEMA](F7.5-SISTEMA.md). No se hizo push ni despliegue.
  Siguiente unidad: F7.6, inventario de paridad.

## Fase 7.6 — Inventario de paridad — 2026-10-22

- Se compararon las pestañas legacy Dashboard, WhatsApp, Telegram, Contactos,
  Perfiles y Logs con las rutas React. El documento distingue funciones migradas,
  nuevas, omitidas deliberadamente y disponibles solo en `/`.
- El panel legacy se mantiene para administradores: conserva métricas de diagnóstico
  que aún no están en React, búsqueda por teléfono/LID y contactos antiguos sin
  conversación. La página React omite la prueba de envío Telegram; configurar el
  canal con Chat ID manual sigue cubierto. No se retiraron rutas ni se llamó al bot.
- La suite de frontera ejecutada en F7.5 verifica que OAuth conserva la separación:
  solo lectura v1 no habilita `/api/*` ni UI legacy y `admin:write` sí. F7.6 es
  documental; no se repitieron pruebas de runtime. Evidencia:
  [F7.6-PARIDAD-PANEL](F7.6-PARIDAD-PANEL.md).
- No se hizo push ni despliegue. Siguiente fase: F8, estructura final y operación.

## Fase 8.1a — STT dentro de `apps/` — 2026-10-22

- `stt/` se movió a `apps/stt/`. La imagen copia desde la nueva ruta de origen,
  pero conserva `/app/stt`, `STT_CACHE=/var/lib/sdk-bot-stt/models` y el volumen
  Compose; no se movieron modelos ni estado runtime.
- `.gitignore`, `.dockerignore`, `AGENTS.md`, `.env.tuning`, comentarios del gateway,
  arquitectura y roadmap reflejan el nuevo código. El resto de componentes sigue
  en sus rutas actuales y F8.1 permanece en progreso.
- Verificación: `python3 -m py_compile apps/stt/server.py`; `cd gateway && node
  --test tests/stt.test.js` (7/7); `SDK_PANEL_GATEWAY_SECRET=local-validation-placeholder docker
  compose -f deploy/docker/compose.yml config --quiet`; build real
  de `deploy/docker/stt.Dockerfile`; contenedor local sin puertos publicados
  devolvió `/health` con status `ok`, `ready:false` (el modelo no se descargó ni
  cargó). El contenedor e imagen temporales se eliminaron. `git diff --check` pasó.
- No se inició Gateway ni se contactó a un canal. Siguiente subunidad: F8.1b,
  mover Gateway con sus rutas de estado y credenciales preservadas.

## Fase 8.1b — Gateway dentro de `apps/` — 2026-10-22

- Los 161 archivos versionados de `gateway/` se movieron a `apps/gateway/`.
  Archivos ignorados de sesiones, datos, logs y dependencias no se movieron.
  `apps/gateway/lib/repoPaths.js` mantiene los defaults de estado en las rutas
  existentes `gateway/` y `brain/`; no se hizo migración de datos.
- El paquete independiente ahora consume contracts con `file:../../packages/contracts`.
  Docker, CI, launchers Linux/Windows/Termux y sus instrucciones ejecutan el nuevo
  entrypoint. Compose mantiene los volúmenes y archivos de estado existentes.
- Verificación: prueba de rutas por defecto 1/1; `npm run check` en
  `apps/gateway/` (lint, typecheck, 38 tests del panel, build Vite y 321 tests del
  gateway); `bash -n` de los launchers; Compose `config --quiet`; smoke Gateway +
  panel en puertos/estado temporales con transporte WhatsApp simulado; build real
  de `deploy/docker/gateway.Dockerfile`; `git diff --check`.
- El smoke no detuvo ni reemplazó los procesos activos del checkout. No se
  conectó a proveedores, no se publicó imagen y no se hizo push. F8.1 sigue en
  progreso; el panel sigue anidado en `apps/gateway/panel/` y el brain en `brain/`.
- Siguiente subunidad: F8.1c, mover el proceso y frontend del panel a `apps/panel/`
  manteniendo sus dependencias y rutas de estado.

## Fase 8.1c — Panel dentro de `apps/` — 2026-10-22

- Los 46 archivos versionados del panel se movieron a `apps/panel/`. El proceso,
  UI legacy y app React/Vite quedan fuera del paquete Gateway; el panel conserva
  solo imports de infraestructura HTTP sin estado desde `apps/gateway/lib/`.
- Panel tiene manifest/lock y dependencias propios, igual que Gateway. Ambos
  consumen `packages/contracts` desde el checkout. El launcher, CI, Docker,
  Compose, Windows, README, AGENTS y guías de arquitectura/OAuth usan las rutas
  nuevas; `.env`, sesión, logs y DB siguen bajo `gateway/` y `brain/`.
- `npm ci` limpio en `apps/gateway/` y `apps/panel/`; `cd apps/gateway && npm run
  check`: lint/typecheck, 38 pruebas Vitest, build Vite, prueba HTTP del artefacto
  y 321 pruebas Gateway pasan. La primera corrida encontró un `require.resolve`
  de test con la ruta vieja; corregido y confirmado con `node --test
  tests/panelBoundary.test.js` (21/21) y la suite completa posterior (321/321).
- `bash -n` de launcher/smoke Linux y scripts Termux; Compose `config --quiet`;
  `git diff --check`. Smoke del launcher en puertos 21510/21520/21530/21540, con
  WhatsApp sustituido por transporte offline y estado, PID, logs y DB temporales;
  Gateway, panel y `/inbox` respondieron y el cleanup liberó los puertos.
- Build de `deploy/docker/gateway.Dockerfile` pasó. Un contenedor temporal con el
  entrypoint real del panel sirvió `/` y `/inbox/` con HTTP 200; imagen y
  contenedor temporales eliminados. No se iniciaron canales ni se contactó IA o
  proveedores; el stack activo de los puertos por defecto permaneció arriba.
- No se hizo push ni despliegue. F8.1 sigue en progreso; brain y sus perfiles/
  estado permanecen en `brain/`. Siguiente subunidad: F8.1d, mover el código del
  brain sin trasladar secretos, memoria ni perfiles.

## Fase 8.1d — Brain dentro de `apps/` — 2026-10-22

- El código Python, tests, requirements y configuración Ruff del Brain viven en
  `apps/brain/`. `brain/` conserva `.env`, perfiles editables, memoria, logs y el
  venv. `runtime_paths.py` resuelve el estado configurable con
  `SDK_BRAIN_STATE_DIR` (por defecto `brain/`); `.env.tuning` continúa en la raíz.
- Linux, Docker, Compose, CI, Windows y Termux usan el entrypoint nuevo. Los
  perfiles, DB, logs, lock y credenciales conservan sus rutas; no se migraron
  datos. Windows/Termux no se ejecutaron en esos sistemas y queda pendiente la
  validación real allí.
- Verificación: Ruff limpio; pytest Brain 29/29; `py_compile`; `bash -n` de los
  launchers; Compose `config --quiet`; `apps/gateway npm run check` (lint,
  typecheck, Panel 38/38, build y Gateway 321/321); `git diff --check`.
  El launcher Brain en puerto temporal :21610 y un contenedor de la imagen
  `brain.Dockerfile` en :21611 devolvieron `/health` con `ok`. Se eliminaron
  ambos puertos, estado temporal, contenedor e imagen; Brain, Gateway y Panel
  habituales permanecieron sanos en :5100, :5300 y :5201.
- No se iniciaron canales ni se contactó a proveedores IA. No se hizo push ni
  despliegue. F8.1 queda cerrada; siguiente punto: revisar/migrar settings y
  campañas mediante repositorios con corte verificable (Fase 8).

## Fase 8.2a — Repositorio de persistencia de campañas — 2026-10-22

- `broadcastService.js` delega lectura y escritura en
  `services/repositories/jsonBroadcastRepository.js`; mantiene el archivo,
  schema, ruta `gateway/broadcast_db.json` y reemplazo atómico `.tmp` + rename.
  El servicio conserva recuperación de cursor y la regla que pausa como incierto
  un envío legado sin clave durable.
- El inventario de accesos confirma que settings/contactos ya pasan por
  `services/db.js`; F8.2a saca la última escritura JSON embebida en lógica de
  campañas. No se hizo corte a SQLite ni migración de datos.
- Verificación: repositorio y servicio de campañas, 15/15 pruebas; ESLint y
  typecheck de Gateway; `git diff --check`. Los tests usan archivos temporales y
  transporte falso; no se iniciaron canales ni se envió ningún mensaje real.

## Fase 8.2b — Repositorio de settings — 2026-10-22

- `db.js` conserva la caché, defaults, debounce, flush de cierre y barrera de
  factory reset; el read/write de `settings_db.json` se delega a
  `services/repositories/jsonSettingsRepository.js`. El schema, archivo y
  autoridad de settings no cambian. La persistencia de contactos sigue en `db.js`.
- Prueba de corte SQLite: se importa y activa control en una DB temporal, se cambia
  la política, se guarda después una configuración Telegram con campos legacy
  antiguos y el snapshot de control sigue vigente; SQLite continúa como autoridad
  para la política global.
- Verificación: repositorio/db/control service, 13/13 pruebas; defaults seguros,
  BOM, debounce con último valor, recarga tras reinicio, ESLint y typecheck. Todo
  usa rutas temporales; no se leyeron ni mutaron archivos runtime reales.
- F8.2 queda cerrada: servicios de campañas y settings usan repositorios para
  persistencia JSON. Los archivos y rutas runtime se conservan; no hay migración
  de formato de datos. Siguiente punto: runbook de backup/restauración, retención,
  exportación/purga y rollback (Fase 8).

## Fase 8.3a — Backup offline y ensayo aislado — 2026-10-22

- `docs/F8.3-OPERACION-RECUPERACION.md` inventaría el estado en volúmenes,
  describe la captura offline del volumen sensible con checksum y fija el límite
  de restauración: la copia se extrae a un volumen nuevo, nunca encima del estado
  activo. El worker puede reaplicar retención y rotar epoch en una copia SQLite;
  la promoción productiva queda pendiente hasta reconciliar el delta posterior.
- No existe aún un job de backup programado, destino externo configurado ni CLI de
  recuperación completa. El runbook lo declara explícitamente; no se operó Docker
  de producción ni se leyeron archivos runtime reales.
- Verificación: `SDK_BOT_TEST=1 node --test tests/conversationArchive.test.js`
  (21/21: backup con WAL, rechazo de destino existente, restore con epoch nuevo e
  independencia del origen); roundtrip tar/checksum/listado/extracción con fixture
  temporal; `bash -n` en los dos bloques del runbook; `git diff --check`.
- F8.3a queda documentada. Siguiente punto: F8.3b, retención, exportación y purga;
  después siguen rollback de código/datos y minimización de métricas/logs.

## Fase 8.3b — Retención, purga y exportación — 2026-10-22

- El runbook documenta la ejecución real de la purga (al arrancar antes de admitir
  canales y luego cada 24 h), lotes de 500 y límites estrictos: cuerpos 90 días,
  eventos 7 días/50.000 secuencias y huellas 180 días. Distingue el API autenticado
  de lectura por páginas de una exportación temporal auditada, que no está
  implementada; tampoco existe purga inmediata por conversación/actor.
- Aclara que esta retención no cubre contactos, settings, campañas, cola, memoria,
  sesión de canal ni logs; los backups tienen su propia ventana y pueden conservar
  contenido ya purgado del archivo vivo.
- Verificación: `SDK_BOT_TEST=1 node --test tests/conversationArchive.test.js
  tests/whatsappCapture.test.js` (46/46). Incluye frontera estricta de 90/180 días,
  corte de eventos, purga previa a admisión, lotes acotados y fallo inicial.
  `git diff --check`; pruebas con DB y estado temporales, sin proveedores.
- Siguiente punto: F8.3c, runbook de rollback de código/datos y delta del corte.

## Fase 8.3c — Rollback de código y corte de control — 2026-10-22

- El runbook separa rollback de código con el mismo volumen, reversión por lotes
  del corte F5.3 mientras la autoridad sigue `legacy`, y recuperación de pérdida
  física. Explica que `--resume-cutover` exige fuentes iguales; `--rollback` solo
  revierte controles aún no activados y deja mensajes, envíos, ledger y JSON en su
  autoridad vigente. Después del cambio a SQLite no se vuelve a JSON ni se repone
  un snapshot antiguo encima de la DB activa.
- Los comandos Compose de recuperación corren Gateway one-shot con el volumen de
  estado y perfiles, sin levantar canales/dependencias. Una fuente cambiada,
  autoridad ya conmutada o conflicto deja la recuperación bloqueada.
- Verificación: `SDK_BOT_TEST=1 node --test tests/conversationControlImport.test.js
  tests/conversationControlMigration.test.js` (14/14: CLI read-only, fuentes,
  delta, cutover interrumpido, rollback por lotes y versiones monotónicas);
  `git diff --check`; pruebas solo con SQLite/JSON temporales.
- Siguiente punto: F8.3d, minimizar datos de cliente en métricas y logs con pruebas.

## Fase 8.3d — Minimización de datos en métricas y logs — 2026-10-22

- Gateway y Brain ya omiten texto/transcripciones, nombres, teléfonos e IDs de
  cliente en logs de atención. Errores quedan en etiquetas acotadas; Uvicorn
  desactiva access logs para no escribir `user_id` de `/history` desde la URL.
  `/status` publica vínculo administrativo como booleano, motivos/códigos de
  captura saneados y métricas agregadas; el panel deja de mostrar el teléfono.
- Los logs históricos no se reescriben y permanecen hasta rotación normal o
  borrado explícito. El runbook documenta esa exposición residual.
- Verificación: `cd apps/gateway && npm run check` (lint, typecheck, panel:
  38 pruebas + 1 prueba de integración/build, Gateway: 330/330); `cd apps/brain && ../../brain/venv/bin/ruff
  check . && ../../brain/venv/bin/python -m pytest tests/ -q` (30/30). Pruebas de
  privacidad usan sentinels y almacenamiento temporal; no iniciaron proveedores
  ni canales reales. `git diff --check`.
- Siguiente punto: F8.4, ensayo aislado de restauración con fixture y delta.

## Fase 8.4 — Ensayo aislado de restauración y delta — 2026-10-22

- `apps/gateway/scripts/restore-promotion-check.js` agrega una puerta offline y
  de solo lectura. Compara la fuente detenida con el candidato por schema,
  `dataEpoch`, secuencia, autoridad de control y huella SHA-256 del ledger entero
  de envíos. Bloquea integridad/FK incorrectas y estados outbound sin resolver;
  no imprime payloads ni muta/restaura/promueve archivos. Gateway detenido y DB
  sin WAL/SHM/journal son requisitos.
- El fixture importa contactos/settings y ejecuta el corte F5 antes del backup.
  Después del snapshot prueba un aviso aceptado sin evento, un intent pendiente,
  un inbound y una respuesta humana aceptada. La puerta bloquea cada delta; el
  restore antiguo solo se abre en una DB temporal y la fuente conserva sus
  mensajes/salidas nuevos. Un snapshot fresco vuelve a pasar.
- Límite: la puerta verifica el archivo SQLite de conversaciones, no valida por
  sí sola el resto del volumen de estado ni promueve una recuperación real. Sin
  fuente actual solo se permite restore aislado y se debe declarar la ventana sin
  cobertura.
- Verificación: `cd apps/gateway && node --test tests/conversationRecovery.test.js`
  (1/1); `npm run check` (lint, typecheck, panel 38/38 + build integration 1/1,
  Gateway 331/331); `git diff --check`. No se conectaron canales ni proveedores.

## Fase 9.1 — Archivo autenticado de adjuntos — 2026-10-22

- SQLite v12 registra metadatos de adjuntos ligados a mensajes y la API v1 los
  entrega por ID solo tras autorizar `conversations:read` y verificar acceso a
  la conversación. Los binarios viven en un directorio privado, con nombres
  opacos, tamaño máximo de 16 MiB, cuota agregada de 1 GiB y retención de 90 días.
  Panel transmite el binario con límites y headers validados; la purga conserva
  un marcador comprensible si el blob vence o falta. F8.4 compara también la
  huella del ledger de metadatos; no comprueba los bytes del volumen.
- Verificación: `npm run contracts:generate && npm run check` en raíz;
  `cd apps/gateway && npm ci && npm run check` (lint, typecheck, panel 39/39 +
  integración/build 1/1, Gateway 338/338); pruebas focales de adjuntos 5/5 y
  regresión de migración/retención/privacidad 70/70; `git diff --check`. Datos
  temporales; no se iniciaron canales ni proveedores.
- Siguiente punto: F9.2, conectar captura durable de medios por canal y cubrir
  citas/ediciones/borrados solo donde cada proveedor expone esa capacidad.

## Fase 9.2 — Multimedia y mutaciones por canal — 2026-10-22

- WhatsApp y Telegram guardan binarios recibidos live en el archivo F9.1, con
  concurrencia acotada y marca durable `failed` si la descarga falla. Las citas
  resuelven el ID interno cuando el original sigue presente; si falta, conservan
  una vista previa acotada. Ediciones observadas generan `message.updated` e
  invalidan `contextVersion`. Revocaciones WhatsApp redactan el contenido y
  programan el borrado del blob. La bandeja representa citas, edición y borrado.
- Límites verificados: el self-chat WhatsApp sigue excluido y no se descargan
  medios del historial. Telegram queda como canal administrativo; no hubo prueba
  real de atención al cliente. El Bot API normal no aporta borrado genérico ni
  recibos de entrega/lectura; no se inventan esos estados. F9.2 no prueba
  recepción con proveedores reales.
- Verificación: `npm run contracts:generate` y `npm run check` en raíz (17/17
  contratos); `cd apps/gateway && npm run check` (lint, typecheck, panel 39/39,
  integración/build 1/1, Gateway 342/342); `node --test
  tests/conversationMultimedia.test.js` (4/4); `git diff --check`.
- Commit local de la unidad creado. No publicar.
- Siguiente punto: F9.3, búsqueda de contenido con FTS5 y paginación verificable.

## Fase 9.3 — Búsqueda FTS5 — 2026-10-22

- SQLite v13 crea el índice FTS5, lo rellena al migrar desde v12 y sincroniza
  altas, ediciones, transcripciones, revocaciones y purgas mediante triggers.
  Indexa texto, captions y transcripciones; excluye cuerpos oversized y borrados.
- `GET /v1/conversations/{id}/search` requiere `conversations:read` y comprueba
  acceso al hilo antes de buscar. Normaliza los términos como texto literal; no
  permite inyectar operadores FTS. Cursor HMAC ligado a actor, hilo, consulta,
  límite, época y secuencia; SQLite valida el snapshot en la misma llamada que
  consulta la página. Una escritura durante la paginación devuelve
  `CURSOR_EXPIRED`; la bandeja permite reiniciar la búsqueda. Los snippets se
  muestran como texto plano.
- Evidencia: [F9.3-BUSQUEDA-FTS.md](F9.3-BUSQUEDA-FTS.md).
- `npm run check` raíz: contratos 17/17. `cd apps/gateway && npm run check`:
  lint, typecheck, Panel 40/40, build, integración 1/1 y Gateway 346/346.
  `git diff --check` limpio. Sin proveedores reales.
- Commit local de la unidad creado. No publicar.
- Siguiente punto: F9.4, integrar ledger, binarios e índices en backup/restauración
  coherente y ensayar el ciclo completo.

## Fase 9.4 — Backup/restauración de ledger, blobs e índice FTS — 2026-10-22

- La puerta offline de restore comprueba consistencia FTS v13 y blobs físicos:
  compara filas indexadas con mensajes elegibles; valida archivos `.blob` privados,
  presencia, tamaño, SHA-256 y ausencia de extras contra el ledger. Un candidato
  que reutiliza el mismo directorio físico de blobs queda bloqueado.
- Ensayo integral: crea caption y blob, genera DB snapshot con `VACUUM INTO`, copia
  blobs, pasa la puerta, restaura a un directorio aislado, consulta FTS y compara
  los bytes descargados. Índice y blob alterados por separado son rechazados.
  Runbook: [F9.4-BACKUP-RESTORE.md](F9.4-BACKUP-RESTORE.md); límites operativos
  actualizados en [F8.3](F8.3-OPERACION-RECUPERACION.md).
- Verificación: pruebas focales F9.4/adjuntos/búsqueda 12/12; `npm run check` raíz
  con 17/17 contratos; `cd apps/gateway && npm run check` con lint, typecheck,
  Panel 40/40, build Vite, integración 1/1 y Gateway 347/347; `git diff --check`.
  Solo DB/archivos temporales; no se iniciaron canales ni proveedores.
- Commit local de esta unidad creado; no publicar.
- Siguiente punto: Fase 10, primera entrega vertical de resúmenes/borradores y
  propuestas de respuesta con referencias verificables al hilo.

## Fase 10.1 — Asistencia al operador con referencias al hilo — 2026-10-22

- Bandeja y contrato v1 preparan resumen y borrador solo para WhatsApp con
  `admin:write` + `conversations:read`, SQLite como autoridad lista, conversación
  permitida/abierta/confirmada y sin revisión. Telegram queda fuera por su uso
  administrativo.
- El Gateway forma contexto reciente desde SQLite (hasta 40 mensajes, 24.000
  caracteres; texto, captions y transcripciones), enlaza la solicitud al snapshot
  y `contextVersion`, valida de nuevo snapshot, control y política al finalizar y
  reconstruye referencias solo con IDs del contexto fuente. Brain valida JSON e
  IDs y no persiste memoria. La UI muestra divulgación del proveedor, citas
  navegables y copia el borrador al compositor solo por acción del operador; esta
  ruta no crea mensajes ni intenciones de salida.
- Evidencia: [F10.1-ASISTENCIA-OPERADOR.md](F10.1-ASISTENCIA-OPERADOR.md).
- Verificación: contratos 18/18; `cd apps/gateway && npm run check` con lint,
  typecheck, panel 41/41, build, integración 1/1 y Gateway 351/351; Brain Ruff
  limpio y 32/32; `git diff --check`. Sin proveedor real ni canales iniciados.
- Commit local de esta unidad creado; no publicar.
- Siguiente punto: F10.2, contratos de herramientas con schemas, permisos,
  timeout, auditoría, idempotencia y separación read/write; Gateway ejecuta y
  Brain solicita sin acceso a canales.

## Fase 10.2 — Contratos y ejecución segura de herramientas IA — 2026-10-22

- Se habilita únicamente `conversation.search_messages`, lectura acotada al hilo
  y snapshot con `conversations:read`; Brain puede pedirla una vez y Gateway la
  ejecuta en tres segundos como máximo. El contrato rechaza efectos write y no da
  al Brain acceso a SQLite, adaptadores, canales, URLs arbitrarias o shell.
- SQLite v14 conserva auditoría con hashes de solicitud/resultado, actor, hilo,
  herramienta, estado e intentos; no consulta ni contenido, retención de 180 días.
  Backup/checkpoint preserva el digest y la puerta de restore bloquea diferencias
  sin exponerlo. La bandeja puede cargar páginas antiguas hasta 50 para enfocar una
  cita de asistencia.
- Evidencia: [F10.2-HERRAMIENTAS-IA.md](F10.2-HERRAMIENTAS-IA.md).
- Verificación: contratos 19/19; Gateway lint/typecheck, panel 42/42, build,
  integración 1/1 y Gateway 356/356; Brain Ruff limpio y 34/34; `git diff --check`.
  Sin proveedores reales ni canales iniciados.
- Commit local de esta unidad creado; no publicar.
- F10.3 sigue condicional: no se pidieron integraciones ni acciones externas.
  Siguiente punto: F10.4, evaluaciones sintéticas de control humano, separación
  entre notas y mensajes entregados, aislamiento entre cuentas y límites explícitos.

## Fase 10.4 — Evaluaciones sintéticas de asistencia — 2026-10-22

- Gateway ejecuta tres escenarios contra la ruta real y SQLite temporal: asistencia
  bajo control humano sin cambios de snapshot/mensajes/outbox; borrador visible como
  borrador y ausente del archivo/outbox; aislamiento de búsqueda entre dos cuentas
  WhatsApp y rechazo de citas al mensaje ajeno.
- Brain ejecuta el caso sintético de una pregunta sin precio conocido con el
  proveedor sustituido; verifica que el prompt pide no inventar y solicitar el dato
  faltante. No mide obediencia ni precisión estadística de un proveedor real.
- Evidencia: [F10.4-EVALUACIONES-SINTETICAS.md](F10.4-EVALUACIONES-SINTETICAS.md).
- Verificación: contratos 19/19; Gateway lint/typecheck, panel 42/42, build,
  integración 1/1 y Gateway 359/359; Brain Ruff limpio y 35/35; `git diff --check`.
  Sin proveedor real ni canales iniciados. La primera ejecución concurrente tuvo
  un fallo de captura en `logPrivacy.test.js`; la prueba aislada pasó y Gateway
  completo aislado pasó 359/359.
- F10.3 sigue condicional; no se solicitó habilitar efectos externos. No hay F11 ni
  otro siguiente punto definido en ROADMAP.md; revisar BACKLOG y priorizar con el
  usuario antes de abrir una nueva unidad.

## F2C.3 — Inbox administrativo Telegram (BUG-046) — 2026-10-22

- SQLite v15 guarda el texto admin normalizado y el cursor Telegram en una sola
  transacción. Un pump reclama por cuenta/update antes del pipeline existente;
  el texto se elimina al terminar. Al reiniciar, claims `processing` pasan a
  `uncertain` y no se repiten; una caída entre claim y efecto también requiere
  revisión manual porque el comando legacy no comparte la transacción SQLite.
- El historial de clientes sigue separado. Checkpoint/restore compara cantidad y
  digest del inbox sin revelar el digest; los recibos terminales vencen a 180 días.
- Evidencia: [BUG-046-TELEGRAM-ADMIN-INBOX](BUG-046-TELEGRAM-ADMIN-INBOX.md).
- Verificación: contratos raíz 19/19; Gateway lint/typecheck, panel 42/42, build,
  integración 1/1 y Gateway 366/366; `git diff --check`. Sin Telegram real ni
  cambios de credenciales/configuración.
- Commit local de esta unidad; no publicar.
- Siguiente punto ejecutable del backlog: BUG-035, esperar `connect()` completo y
  propagar su fallo antes de solicitar código/abrir refresh de pairing.

## BUG-035 — Espera asíncrona de pairing — 2026-10-22

- `createWhatsappPairingCallbacks` hace que el pairing por código espere la
  conexión cuando el socket está cerrado y propague los errores de `connect`.
  Refresh devuelve/espera la misma promesa; una ventana QR vigente no crea un
  segundo socket.
- Evidencia: [BUG-035-PAIRING-ASYNC](BUG-035-PAIRING-ASYNC.md).
- Verificación focal: `tests/whatsappPairing.test.js`, `tests/adminPairing.test.js`
  y `tests/whatsappCapture.test.js`, 45/45; Gateway lint y typecheck; diff limpio.
  Sin cuenta ni transporte WhatsApp real.
- Commit local de esta unidad; no publicar.
- Siguiente prioridad local: BUG-008 (resolución exacta de identidad Telegram en
  el camino legacy, antes de cualquier mutación de contactos).

## BUG-008 — Resolución exacta de identidad legacy — 2026-10-22

- Comandos legacy ahora aceptan solo una identidad completa de teléfono/LID;
  sufijos y colisiones se rechazan antes de mutar estado, perfil, nombre o
  contexto. Los índices retiran aliases de teléfono/LID reemplazados.
- Telegram sigue como canal administrativo: las respuestas conservan ese adapter
  y el objetivo se resuelve en WhatsApp. SQLite mantiene el resolver por
  canal/cuenta; el fallback JSON antiguo solo representa la libreta WhatsApp.
- Evidencia: [BUG-008](BUG-008-RESOLUCION-IDENTIDAD-LEGACY.md).
- Verificación: Gateway `npm run check`, lint/typecheck, Panel 42/42, build,
  prueba de servido 1/1 y Gateway 378/378; focales 29/29; `git diff --check`.
  Sin proveedores ni canales reales.
- Commit local de esta unidad; no publicar.
- Siguiente punto ejecutable del backlog: BUG-010, acotar envíos legacy de
  Telegram sin repetir envíos con resultado incierto.

## BUG-010 — Deadlines de salida Telegram — 2026-10-22

- Adapter: `sendMessage` queda limitado a 10 s y presencia a 3 s. Menú y helper
  de notificaciones legacy usan 8 s. Solo el rechazo explícito de Markdown HTTP
  400 conserva su fallback sin formato y valida la cuenta antes del segundo POST.
- Un envío que vence queda `delivery_unknown`; la clave idempotente impide que
  otra llamada lo reenvíe automáticamente. Respuestas limitadas a 8 MiB y UTF-8
  estricto.
- Evidencia: [BUG-010](BUG-010-TIMEOUTS-SALIDA-TELEGRAM.md).
- Verificación: Gateway `npm run check`, lint/typecheck, Panel 42/42, build,
  servido 1/1 y Gateway 381/381; focales Telegram 31/31, incluida la regresión
  de outbox; `git diff --check`. Sin Telegram real.
- Commit local de esta unidad; no publicar.
- Siguiente punto ejecutable: BUG-011, preservar la elegibilidad de control al
  usar `/humano` y `/ia` con `ignored_all`.

## BUG-011 — Permisos de control legacy — 2026-10-22

- El fallback JSON conserva el acceso que tenía un contacto antes de entrar a
  `handoff`; `/ia` lo restaura y un handoff antiguo sin dato válido retorna a
  neutro. La expiración automática mantiene su comportamiento previo.
- SQLite deja el acceso intacto durante takeover/release. `/humano` y `/ia`
  explican cuando la política ignora al contacto o el modo global bloquea sus
  respuestas.
- Evidencia: [BUG-011](BUG-011-CONTROL-LEGACY.md).
- Verificación: Gateway `npm run check`, lint/typecheck, Panel 42/42, build,
  servido 1/1 y Gateway 384/384; focales 17/17; `git diff --check`. Sin
  proveedores ni canales reales.
- Commit local de esta unidad; no publicar.
- Siguiente punto ejecutable: BUG-071, corregir el total inflado del comando
  `/ignorar contactos de agenda`.

## BUG-071 — Resumen de ignorar agenda — 2026-10-22

- `setNumberState` expone el resultado actualizado/unchanged de SQLite. El
  resumen descuenta solo cambios efectivos y agrupa aliases por conversación.
- `totalIgnored` refleja las conversaciones únicas de agenda que quedan en
  estado ignorado; repetir el comando no aumenta `addedCount`.
- Evidencia: [BUG-071](BUG-071-RESUMEN-IGNORAR-AGENDA.md).
- Verificación: Gateway `npm run check`, Panel 42/42, build, servido 1/1 y
  Gateway 385/385; después del ajuste de lint, lint/typecheck y focal 1/1 pasan.
  `git diff --check` limpio. Sin canales reales.
- Commit local de esta unidad; no publicar.
- BUG-072 (sonda `/telegram/test` para token borrador) queda fuera del camino de
  atención al cliente y no bloquea las fases. Siguiente punto ejecutable: BUG-073,
  eco propio de WhatsApp recibido antes del ACK del envío.

## BUG-072 — Sonda administrativa Telegram — 2026-10-22

- Con token/cuenta activa, `/telegram/test` usa `TelegramAdapter.sendMessage` y el
  outbox común con la clave del panel. El token borrador sigue usando una sonda
  directa para permitir configuración inicial; una falla después de iniciar el
  envío queda `delivery: unknown`, incluye destino/clave y no se reintenta sola.
- El panel guarda solo la clave pendiente (nunca el token), mantiene la advertencia
  si el Chat ID descubierto aún no se guardó y requiere confirmación explícita
  antes de crear otra sonda. Un resultado resuelto elimina la clave pendiente.
- Focales: Telegram bus/ownership/setup 27/27. `npm run check`: lint, typecheck,
  Panel 44/44, build y servido 1/1; Gateway 403/403. `git diff --check` limpio.
  Todo con transportes simulados, sin tráfico ni credenciales reales.
- Evidencia: [BUG-072](BUG-072-SONDA-TELEGRAM.md). Telegram se mantiene como canal
  administrativo, no como canal de atención a clientes.

## BUG-073 — Correlación del eco WhatsApp — 2026-10-22

- El eco consulta primero la salida aceptada; si hay un intent local `sending`
  para la misma cuenta, conversación y destino, espera y vuelve a consultar cada
  100 ms. La ventana máxima es 5 s.
- Un ACK local demorado con el mismo ID no produce handoff. Una salida sin intent
  coincidente lo produce tras la espera inicial; un envío aún incierto lo produce
  al vencer la ventana.
- Evidencia: [BUG-073](BUG-073-ECO-WHATSAPP-ACK-LENTO.md).
- Verificación: Gateway `npm run check`, Panel 42/42, build, servido 1/1 y
  Gateway 386/386; pruebas focales 3/3; `git diff --check`. Sin WhatsApp real.
- Commit local de esta unidad; no publicar.
- Siguiente punto de mayor alcance ejecutable: BUG-074, retención de respuestas
  durables de generación en Brain.

## BUG-074 — Retención de respuestas de generación — 2026-10-22

- Brain conserva las respuestas idempotentes por 7 días, superando las 24 h de
  replay de la cola Gateway. Al vencer o invalidar, borra cuerpo/proveedor y deja
  un tombstone por 30 días; reintentos durante ese periodo reciben 409 sin llamar
  al proveedor.
- La respuesta admite hasta 64 KiB y el ledger hasta 5000 borradores activos
  (aprox. 313 MiB de payload). El cupo se verifica antes del proveedor y de nuevo
  al persistir para mantener el límite ante concurrencia. El tombstone no se
  rechaza por falta de cupo, para conservar la barrera de cancelación.
- El barrido corre al inicio, cada hora y antes de leer/escribir el ledger. SQLite
  activa `secure_delete`, trunca WAL después de limpiar respuestas y compacta con
  VACUUM cuando hay páginas libres. Si Brain está detenido, el siguiente inicio
  ejecuta el barrido.
- Evidencia: [BUG-074](BUG-074-GENERATION-RETENTION.md). Ruff limpio; Brain
  completo: 39 pruebas. Sin proveedor ni canal real.
- Commit local de esta unidad; no publicar.
- Siguiente punto: BUG-075, conciliación autenticada de salidas `delivery_unknown`
  antes de ofrecer reprocesamiento verificable.

## BUG-075 — Conciliación de salidas inciertas — 2026-10-22

- API autenticada por conversación: lista paginada con proyección sin clave
  idempotente/resultado del proveedor y decisión auditada con nota, actor y hora.
  `accepted` valida texto y autoría antes de avanzar el watermark; `rejected`
  conserva la entrada sin atender y habilita su revisión posterior.
- El panel consulta pendientes al abrir el hilo, ofrece correlación por eco
  archivado o ID remoto manual, y exige nota para aceptar/rechazar. No reenvía la
  salida incierta; el envío posterior usa un `clientMessageId` nuevo.
- Evidencia: [BUG-075](BUG-075-OUTBOUND-RECONCILIATION.md). `npm run check`
  raíz: contratos 19/19. Gateway integral: 388/388; Panel: 44/44, build y prueba
  de servido; `git diff --check` limpio. Sin proveedor/canal real.
- Commit local de cierre en esta unidad; no publicar. Siguiente punto: BUG-076,
  preservar o documentar metadatos mínimos de ruta en `process_pending`.

## BUG-076 — Metadatos mínimos para `process_pending` — 2026-10-22

- SQLite v16 guarda únicamente `pushName`/`savedName` en una columna separada
  durante 24 horas desde `ingested_at`. El sobre completo se limpia tras el ACK;
  omisiones y fallos de transcripción limpian los nombres al instante. El worker
  purga al iniciar, cada minuto y antes de consultar/liberar pendientes.
- La migración v15 backfillea solo rutas pendientes/esperando dentro de 24 horas.
  `process_pending` usa los nombres retenidos; canal/destino/teléfono/LID operativo
  se reconstruyen desde identidad canónica SQLite. Perfil y contexto mantienen
  su snapshot y mensajes archivados. El checkpoint de restore incluye el digest
  privado y bloquea diferencias sin exponerlo.
- Evidencia: [BUG-076](BUG-076-RESUME-METADATA.md). Foco `legacyDispatch`, flujo
  F6.3 y recovery: 14/14. Migraciones archive/control/search/outbox: 42/42.
  `cd apps/gateway && npm run check`: lint/typecheck, Panel 44/44, build Vite,
  servido 1/1 y Gateway 391/391. `git diff --check` limpio.
- No se usó canal/proveedor real. Commit local en `main`, sin push.
- Siguiente punto: F8.3, revisar y cerrar el runbook agregado de operación y
  recuperación; actualizarlo con la retención v16 recién añadida.

## Cierre F8.3 — Runbook de operación y recuperación — 2026-10-22

- Se consolidó el runbook después de F9.4 y BUG-076: captura/restauración aislada,
  retención efectiva del archivo, adjuntos, inbox admin, auditoría, nombres de
  replay y generaciones Brain; exportación/borrado selectivo aún no existe; incluye
  rollback de código/corte F5.3 y minimización de métricas/logs.
- Se corrigieron las referencias de F8.4/F9.4 para reflejar que la puerta actual
  compara ledger, blobs y FTS. Se registran BUG-079 por intents terminales del
  outbox sin purga y BUG-080 por operaciones/cutover, cursores y cuarentenas sin
  política de retención.
- Verificación documental: `bash -n` en los 5 bloques operativos, 2 destinos
  Markdown resuelven y `git diff --check` limpio. No se operó Docker/Compose de
  producción ni se abrieron datos runtime.
- F8.3 completada en [runbook](F8.3-OPERACION-RECUPERACION.md). Siguiente punto:
  BUG-079, implementar retención acotada del outbox conservando idempotencia y
  evitando borrar intents activos o no conciliados.

## Cierre BUG-079 — Retención del outbox — 2026-10-22

- SQLite v17 migra el outbox con fingerprints de payload y marca de redacción.
  Los intents en cola vencen a las 24 h; a 90 días se borran payload, destino,
  resultado crudo y metadatos de control; los terminales se purgan a 180 días.
  `delivery_unknown` conserva su tombstone no reejecutable hasta conciliación.
- El replay terminal entre 90 y 180 días devuelve 410, y un payload distinto
  sigue devolviendo conflicto 409. La conciliación posterior a la retención no
  recrea contenido en el archivo; la UI indica que el texto venció.
- La prueba de checkpoint confirma que la redacción cambia el digest sin borrar
  la fila; migración v16→v17 vuelve a calcular fingerprints de filas existentes.
- Verificación: raíz `npm run check` (contratos 19/19); `cd apps/gateway && npm
  ci` para refrescar el contrato local; `npm run check` completo (Gateway
  395/395, Panel 44/44, build servido 1/1), lint y typecheck; `git diff --check`.
  Sin canal/proveedor real ni cambios runtime de producción.
- BUG-079 cerrado en [evidencia](BUG-079-RETENCION-OUTBOX.md). Siguiente punto:
  BUG-080, clasificar y fijar retención para recibos/cutover, cursores de lectura
  y cuarentenas, preservando recuperaciones y revisiones pendientes.

## Cierre BUG-080 — Retención de metadatos administrativos — 2026-10-22

- La purga elimina recibos `completed`/`failed` de takeover después de 180 días
  desde el cierre; si falta `completed_at`, usa `created_at`. `taking_control`
  permanece hasta la recuperación explícita del servicio.
- Importaciones, entradas, snapshots de control/política, cursores monotónicos y
  cuarentenas no resueltas quedan retenidos: hoy no hay un flujo seguro que cierre
  rollback, determine la resolución o quite `requires_review`.
- `recoveryCheckpoint()` calcula cuentas y huellas de esos cuatro ledgers. F8.4
  bloquea un snapshot divergente aunque la secuencia de eventos no avance; los
  hashes no aparecen en la salida de usuario.
- Verificación: `node --test tests/conversationRecovery.test.js` 8/8; `cd
  apps/gateway && npm run check` con lint/typecheck limpios, Panel 44/44, build y
  servido 1/1, Gateway 397/397; `git diff --check` limpio. Solo datos temporales,
  sin canales/proveedores.
- Evidencia: [BUG-080](BUG-080-RETENCION-METADATOS.md). Commit local en `main`,
  sin publicar. Siguiente punto ejecutable del backlog: BUG-037, cerrar la
  cancelación física de la descarga Baileys antes de aceptar STT real.

## Cierre BUG-037 — Cancelación física de descarga Baileys — 2026-10-22

- Baileys `7.0.0-rc14` sí acepta un `dispatcher` por la opción de descarga aunque
  omita `signal` de su `fetch`. Cada llamada del adapter usa su propio
  `undici.Agent@7.29.1`; cancelación/deadline destruye stream/agente, y
  final/error/cierre temprano liberan el dispatcher. No se tocó `global.fetch` ni
  `node_modules`.
- Prueba con downloader real y HTTP local que no responde: ocho solicitudes,
  cuatro cancelaciones y cuatro deadlines; 8/8 sockets cerrados, ninguno activo
  al terminar cada vuelta. Focal: 1/1 en Node 22.22.1 y 1/1 en Node 24.21.0.
- `npm ci` — 0 vulnerabilidades. `cd apps/gateway && npm run check`: lint y
  typecheck limpios, Panel 44/44, build/servido 1/1 y Gateway 398/398. La primera
  suite completa tuvo un fallo intermitente de salida vacía en el test preexistente
  de privacidad de logs; aislado pasó 2/2 y la suite completa repetida pasó.
  `git diff --check` limpio. Sin WhatsApp ni STT real.
- Evidencia: [BUG-037](BUG-037-CANCELACION-BAILEYS.md). Commit local en `main`,
  sin publicar. Siguiente pendiente que requiere atención antes de migrar un
  archivo legacy real: BUG-051; la ruta normal de F6.4 permanece cerrada y esta
  prueba offline no altera ni reabre su aceptación.

## Cierre BUG-051 — Diagnóstico y revisión offline — 2026-10-22

- `conversations:legacy-reconcile` lee SQLite v2 y v3–v17 con `immutable=1`,
  requiere Gateway detenido y rechaza archivos con WAL/SHM/journal. El informe
  vincula candidatos al SHA-256 y no expone texto ni identidades remotas.
- La revisión debe cubrir cada ID e incluir decisión, referencia de evidencia,
  revisor y fecha UTC. Marca ausencia como entrega desconocida; `confirmed_not_dispatched`
  queda identificado para una acción posterior. El comando nunca muta el archivo ni
  encola/reproduce mensajes.
- La fixture pre-v3 se reporta y revisa antes de abrir el migrador; el schema queda
  v2 tras ambas lecturas y, luego de migrar, no aparecen despachos históricos.
  Ningún archivo runtime real fue leído.
- Verificación: `legacyDispatch.test.js` 8/8 y `cd apps/gateway && npm run check`
  en Node 24.21.0: lint/typecheck limpios, Panel 44/44, build/servido 1/1 y
  Gateway 399/399; `git diff --check` limpio. Evidencia:
  [BUG-051](BUG-051-RECONCILIACION-LEGACY.md). La revisión de un archivo real
  sigue siendo puerta operativa.

## F2E.2 — Detección del perfil cgroup — 2026-10-22

- El runner informa límites efectivos de cgroup v2 (cuota CPU, cpuset y memoria,
  incluyendo ancestros) por separado de recursos físicos del host. `profileMatch`
  usa los límites efectivos; sistemas sin cgroup utilizable conservan el fallback
  al host y no se confunden con un contenedor limitado.
- Prueba de límites sintéticos y perfil efectivo: `conversationLoad.test.js` 5/5;
  ESLint focal limpio. Un scope temporal con `CPUQuota=200%`, `MemoryMax=4G` y
  `MemorySwapMax=0` informó 2 CPU y 4 GiB bajo cgroup v2.
- Siguiente unidad: repetir F2E.2 completo con ese scope; conservar informe distinto
  del benchmark anterior y revisar umbrales antes de certificar Fase 2.

## F2E.2 — Timeout del chequeo completo — 2026-10-22

- Primer run limitado importó el millón sintético y alcanzó el chequeo del archivo,
  pero terminó con `Archivo de conversaciones no disponible`; no hubo OOM y el
  directorio temporal se limpió. El worker reutilizaba 60 s también para
  `integrity_check`, claves foráneas y `VACUUM INTO`, un límite insuficiente posible
  para el archivo de 2,5 GiB en este perfil.
- El runner ahora cierra el worker de ingesta, reabre el mismo archivo con un límite
  de 20 min para validación/snapshot e informa etapa/código si falla. Verificación:
  `conversationLoad.test.js` 5/5, ESLint focal y `npm run typecheck` limpios.
- Próximo paso exacto: repetir F2E.2 completo bajo `CPUQuota=200%`, `MemoryMax=4G`
  y sin swap; conservar reporte nuevo solo si todas las etapas y umbrales pasan.

## F2E.2 — Timeout de apertura de copias — 2026-10-22

- El segundo run pasó importación, validación, lectura del event tail y `VACUUM INTO`
  (903 mensajes/s), pero la apertura de la copia del primer warmup terminó con
  `ARCHIVE_START_TIMEOUT`. `initialize()` valida el archivo y las claves foráneas
  en cada apertura; las copias de medición aún tenían 60 s.
- Las copias de warmup/medición y saturación ahora también usan 20 min y reportan
  etapa antes de copiar/abrir. El run no produjo informe y limpió temporales.
- Siguiente unidad: repetir F2E.2 completo con el commit de este cambio. Reutilizar
  el reporte fechado solo después de completar cinco escenarios y revisar umbrales.

## Cierre F2E.2 — Perfil de referencia 2 CPU/4 GiB — 2026-10-22

- El tercer ensayo completo terminó en el commit `949c22f`. El runner observó
  límites efectivos de cgroup v2: 2 CPU, 4 GiB, sin swap; `profileMatch=true`.
  Dataset sintético: 1M mensajes, 50k redeliveries, 2.000 chats y cinco cuentas.
- Importación 1.249 mensajes/s; integridad `ok`, cero FK, cinco ventanas de 150 s
  (dos warmups y tres medidas), sin errores. Las tres medidas pasaron latencias,
  event loop p99 y RSS; el pico RSS fue 430 MiB. Saturación rechazó el exceso por
  elementos/bytes, dejó el cursor TG en `null` y no añadió mensajes.
- El scope alcanzó `MemoryPeak=4 GiB` y `memory.events max=2230`, con
  `oom=0`/`oom_kill=0`; la evidencia explica la presión separada del RSS de la app.
  Sin hardware físico equivalente, Windows/Termux, canales ni datos de usuario.
- Informe y detalle: [F2E2-CARGA-COMPLETA](F2E2-CARGA-COMPLETA.md) y
  [JSON por run](../apps/gateway/docs/evidence/F2E2-load-report-2cpu4g-20261022.json).
- Verificación final: `cd apps/gateway && npm run check` pasó lint/typecheck,
  Panel 44/44, build y servido 1/1, Gateway 400/400; `git diff --check` limpio.
  La Fase 2 queda cerrada para el perfil probado; no se publicó ni se conectó un
  proveedor real.

## Cierre BUG-014 — Aislamiento de tests Brain — 2026-10-22

- `test_main.py` y `test_memory.py` ahora asignan `memory.db` bajo `tmp_path` por
  test, cierran la conexión al terminar y restauran `M.DB_PATH`, `BRAIN_MEMORY_DB`
  y los contadores globales antes de borrar el directorio.
- Aserciones cubren que cada archivo queda dentro del `tmp_path` del test. Dos
  procesos simultáneos ejecutando ambos módulos con `--basetemp` independiente
  pasaron 27/27 cada uno; no compartieron rutas. Entorno Python 3.12.14.
- Verificación de toda Brain: `venv/bin/ruff check .` limpio y
  `venv/bin/python -m pytest tests/ -q` pasó 41/41; `git diff --check` limpio.
  No se tocó la DB runtime ni se llamaron proveedores.

## F4.4 — Listas independientes y carga incremental — 2026-10-22

- La auditoría encontró que el alto mínimo de la bandeja no contenía el historial
  y que Contactos mostraba una tabla cuyo alto crecía con cada página. Ambas listas
  usaban botones manuales, sin cargar al acercarse al final del scroll.
- La bandeja limita sus columnas al viewport. Conversaciones, contactos e historial
  tienen scroll propio; conversaciones y contactos solicitan páginas bajo demanda
  con `IntersectionObserver`, con botón accesible de respaldo. Los filtros llevan
  cada lista al principio y los cursores vencidos de Contactos vuelven a consultar
  la primera página.
- El hilo ya abría en la página de mensajes más recientes y mantenía orden
  cronológico/ancla al cargar anteriores; se conservó ese comportamiento.
- Verificación en `apps/panel`: `npm run lint`, `npm run typecheck`, `npm test`
  (46/46), `npm run build`; `git diff --check` limpio. Se usaron respuestas API
  simuladas. No se hizo inspección visual con navegador/viewport móvil ni se usaron
  canales reales. Evidencia: [F4.4](F4.4-LISTAS-INFINITAS.md).
- Seguimiento de usabilidad móvil/teclado 2026-12-02: navegación y Contactos se
  verificaron en 320 × 720 y 390 × 844 con labels visibles, tarjetas sin overflow,
  búsqueda de altura normal y foco por Tab/Enter. E2E con fixtures pasó en ambas
  dimensiones y axe pasó 4/4. La verificación integral del árbol compartido reportó
  71/72; ver límite exacto en [F4 móvil/teclado](F4-MOVIL-TECLADO.md).

## U4-IA — proveedores y cascada (sin publicar)

- Implementado el registry de proveedores con cascada legacy compatible, snapshot
  inmutable por generación y deadline total de 85 s (por debajo de los 90 s del
  Gateway). Groq/OpenRouter/Gemini conservan orden y fallback.
- Persistencia privada en un único archivo atómico `ai_providers.json` (`0600`),
  con versionado, idempotencia, 500 auditorías y fallo cerrado si está corrupto.
  La DTO pública no contiene claves; las claves se envían write-only.
- Adapter `openai_compatible` con auth `none`/Bearer, modelos manuales,
  descubrimiento opcional bajo demanda, paginación de 50 y control de destinos
  de red (sin redirects, bloqueo de metadata, red privada solo con flag).
- API v1 bajo `admin:write`, contratos compartidos, proxy del panel y pantallas
  de Proveedores y Cascada dentro de Asistente.
- Verificación: Brain 56 pruebas (Ruff limpio), contratos 19, Gateway 438 y
  Panel 61; Playwright de ajustes/proveedores en servidor aislado, sin
  concurrencia. Persistencia comprobada entre dos procesos del Brain con datos
  temporales y archivo corrupto → 503.
- **Proveedores personalizados:** un Omnirouter (local o en VPS) es un proveedor
  OpenAI-compatible más y se configura desde el panel cuando se necesite; no queda
  como tarea pendiente. No se llamaron proveedores reales ni se verificó con un
  Gateway en producción.

Correcciones posteriores a la revisión: `httpx2` declarado explícitamente y
arranque verificado en un entorno limpio; bloqueo permanente de metadata,
link-local, multicast, unspecified y reservados, con re-resolución DNS antes de
cada conexión; las diez rutas admin devuelven 503 saneado con configuración
corrupta y sin salida de red; paginación con `nextOffset`, borrado con
confirmación, tipo fijo al editar y guard de borradores en Proveedores/Cascada.
Se añadió integración HTTP real entre `sessionApi` y un Brain falso.

Seguimiento de la segunda revisión: las pruebas de reset ahora fijan
`BRAIN_PROVIDERS_CONFIG_PATH` en temporales (también en el helper compartido) y
se demostró el aislamiento antes de ejecutar suites; no se ejecutaron las suites
de reset. La IP validada se fija al socket con SNI/TLS, se ignoran proxies del
entorno y `auth:none` no envía `Authorization`. El guard de borradores, la clave
fuera de variables de TanStack, la prueba sintética y el arrastre de cascada
quedaron cubiertos.

Extensión de catálogo/modelos (2026-12-03): el Panel ofrece OpenAI, Anthropic,
Gemini, OpenRouter, Groq legacy y un proveedor OpenAI-compatible personalizado.
Permite consultar el catálogo antes de guardar el borrador usando su clave API;
los proveedores guardados admiten consulta y refresh. Los resultados se filtran
y paginan hasta 50 IDs, que se pueden agregar a `modelIds`; guardar un proveedor
no cambia la cascada activa, cuya activación primaria queda en una acción aparte.
Las claves siguen write-only y todas las rutas IA conservan `admin:write`.
Los catálogos fallidos responden con datos vacíos, `available:false` y códigos
saneados; el catálogo de OpenAI no afirma capacidad de Chat Completions. La
política de descubrimiento limita al Brain a 9 s total y 5 s por petición, con
15 s en Gateway/Panel y 20 s en el navegador. Referencias de endpoints y flujo:
[U4-IA-PROVEEDORES](U4-IA-PROVEEDORES.md).

Validación de esta extensión: se generaron los contratos y root reportó que
typecheck de Gateway/Panel y build Vite del Panel pasaron en la integración
preliminar. No se ejecutaron pruebas ni se llamaron proveedores reales; no se
afirma compatibilidad live. La pasada final de build/tipos queda en el hilo
principal.

**Datos del usuario (actualización 2026-12-03):** `brain/ai_providers.json` ya no
existe en este checkout, así que la advertencia anterior sobre el marcador de
prueba `preserve` quedó obsoleta y no aplica el 503 descrito. Si reaparece un
archivo corrupto o sin permisos, el Brain sigue fallando cerrado; no se debe
retirar ni reemplazar un archivo de usuario sin decisión explícita.

## Journal de reset J0/J1 (trabajo desconectado)

J1 añade un journal versionado con validación del almacenamiento. La finalización conserva el recibo en un lock sincronizado hasta que el borrado del journal es durable. Las operaciones se anclan al descriptor del directorio y verifican su identidad. Las pruebas aisladas cubren fallos de E/S y sustitución de ruta en subprocesos. El reset permanece deshabilitado y el bootstrap no integra recovery. Antes de J2 queda la revisión del contrato y de sus límites. La recreación del volumen en Docker se valida en J4. Ver `apps/gateway/RESET_WIPE_POLICY.md`.

En el sandbox existente `/tmp/opencode/sdk-bot-r3-iso.sh`, la suite focal pasó 43/43, incluidos procesos que compiten por `begin`, interrupciones alrededor de rename/fsync y errores EACCES/EROFS inyectados; ESLint y `node --check` de los JavaScript tocados también pasaron. Los errores de permisos se inyectaron: no se creó un montaje de solo lectura ni se probó la recreación de un volumen. No se recrearon servicios ni se modificó `index.js`.

En el worktree creado desde `9901952` se incluyeron los prototipos auxiliares desconectados necesarios para reproducir la unidad. Una copia limpia de ese worktree pasó 49/49 pruebas focales, ESLint y `node --check` en el mismo sandbox.

El endurecimiento posterior pasó 65/65 pruebas focales, ESLint y `node --check` con Node 22.22.1 en el mismo sandbox. Los casos nuevos comprueban que otro proceso ve el recibo después de fallos y cortes durante la finalización, y que sustituir el directorio no redirige el borrado. Las pruebas de almacenamiento usan temporales, fallos inyectados y un fixture de `mountinfo`.

La revisión de `b8459e8` reprodujo dos fallos. La finalización podía informar error después de retirar el último marcador y una lectura concurrente podía devolver ausencia mientras `begin()` publicaba el registro. El arreglo mueve la última validación antes del retiro del marcador y confirma la ausencia con una segunda lectura del journal. Las dos regresiones fallaron sobre `b8459e8` y pasaron con el arreglo. Suite focal 69/69, ESLint y `node --check` pasaron en el sandbox.

## Arranque de Gateway con recovery J2

`node index.js` toma la guarda de instancia y decide si puede cargar `runtime.js`. El único journal que puede finalizar en el arranque es un `restart_pending` completo y sin lock huérfano. Si se finaliza, la decisión se verifica otra vez sobre el mismo almacén. Los demás estados inician exclusivamente el listener de salud de recovery. El coordinador sigue desconectado de las rutas de reset.

En el sandbox pasaron 87 pruebas focales, el lint de Gateway, el typecheck y `node --check` en los JavaScript modificados. Los subprocesos comprobaron los módulos cargados y el estado temporal antes y después de recovery, incluyendo fallo al finalizar, reemplazo del almacén y dos arranques simultáneos. Las pruebas de archivo en el camino normal usaron SQLite temporal y transportes simulados. J3 y la recreación de volumen en Docker quedan fuera de esta validación.

## Diagnóstico de recovery en Panel J3

El Gateway en recovery solo levanta el listener de salud y el bus de diagnóstico. La sesión firmada usa el actor verificado y un cursor vacío generado en memoria. El bus rechaza mutaciones, acciones de canales, comandos, logs y SSE con 503. La frontera de arranque sigue sin cargar SQLite, canales, Brain ni el runtime normal. Sistema y el Panel clásico muestran fase, ID del reset y estado de purga, ocultan las acciones y detienen sus consultas periódicas en recovery.

La prueba Docker de J2 confirmó arranque normal con un volumen nuevo, persistencia de un mismo resetId al recrear el contenedor en `purging`, finalización de `restart_pending` y recovery ante un directorio sin el montaje esperado. J3 pasó 530 pruebas de Gateway, 19 de contratos y 68 de Panel, además del build de Vite y la prueba aislada de Chrome contra el Panel y el bus firmados a 320 y 1440 píxeles. La prueba verificó teclado, bloqueo de mutaciones, ausencia de desborde horizontal y pausa del sondeo. El build Docker aislado pasó una prueba del entrypoint y el proxy real de Panel con estado temporal, red deshabilitada y credenciales sintéticas. La matriz completa de crashes queda en J4. El coordinador permanece desconectado y el reset de fábrica deshabilitado.

## Matriz de interrupciones y recreación J4

La [matriz reproducible](../deploy/docker/README.md#matriz-aislada-de-recovery-j4)
pasó los once escenarios con la imagen local del Gateway. Un proceso escritor
recibió SIGKILL después de cada fase y dos contenedores nuevos reutilizaron su
volumen de prueba. Las fases incompletas conservaron el resetId, el registro y
el canario, sin crear el archivo SQLite. Solo el `restart_pending` completo y
sin marcador pendiente permitió el arranque normal. Los cortes durante su
finalización conservaron el recibo y recovery hasta el punto de confirmación.
Un segundo arranque sobre el mismo volumen fue rechazado mientras el primero
retenía la guarda de instancia.

Un directorio sin montaje y un montaje `tmpfs` en la ruta esperada produjeron
`RESET_JOURNAL_STORE_UNAVAILABLE`. La validación distingue los sistemas en
memoria de un volumen apto y sigue requiriendo que el operador monte el mismo
volumen al recrear el contenedor. Si el almacenamiento no permite abrir la
guarda, solo queda el diagnóstico de recovery, sin admisión de trabajo.

La prueba usó señales de proceso, volúmenes desechables y red deshabilitada.
La revisión independiente verificó los puntos de corte y el alcance de la
validación del montaje. También pasaron el lint y el typecheck del Gateway,
529 pruebas de su suite y la prueba de servicio del Panel ejecutada después
de construir Vite. No se simuló pérdida de alimentación o del host. El
coordinador sigue desconectado y el reset de fábrica continúa deshabilitado.

## J5 | Coordinador detrás del bloqueo de fábrica

El Gateway construye un coordinador con el journal que validó el bootstrap.
La ruta autenticada de fábrica y el self-chat comparten la entrada que
rechaza con `RESET_FACTORY_DISABLED` antes de invocarlo. El CLI rechaza antes
de inspeccionar o detener procesos. Las rutas de fábrica ya no tienen un
borrado o relanzamiento directo. El preflight y la primitiva de borrado
siguen fallando de forma cerrada. BUG-085 sigue pendiente.

En pruebas aisladas, un POST firmado al Gateway real devolvió 503 tras dos
arranques sobre el mismo almacenamiento temporal. El almacén del journal
quedó vacío y la sesión siguió disponible. También se comprobó que el bloqueo
no invoca un coordinador instalado. Pasaron lint, typecheck, build de Vite,
68 pruebas de Panel y 530 de Gateway. Las pruebas focales del bloqueo se
repitieron tras reforzar la aserción del coordinador.

Antes de J5 se reconstruyeron Gateway y Panel de la instancia Docker local de
operación con `5b5bed4`. La imagen pasó J4 sobre volúmenes desechables. La
instancia conservó `sdk-bot-production-state`, devolvió HTTP 200 en `/ready`
y sirvió la sesión del Panel. El dominio público devolvía 530 y WhatsApp
reconectaba desde antes del rebuild. J5 quedó para revisión en una rama local.

## Cierre de recursos tras la purga

El coordinador pasa a intentar todos los cierres, en orden de dependencias,
cuando un recurso rechaza el suyo. Una prueba con dos fallos inducidos y un
archivo SQLite temporal comprobó que el worker cerró, el lifecycle quedó
terminal y el journal conservó la fase `closing`. Ante un cierre que no
responde sigue aplicando el plazo global del coordinador.

Se descarta portar el wipe con `rmSync`, la purga sin recibo de época, el
coordinador paralelo y los cambios del Panel y del CLI que quitaban el
bloqueo de fábrica. El inventario derivado de la configuración efectiva, el
recibo de Brain, el drenaje de admisión y el reinicio verificable requieren
sus propias pruebas. El reset permanece deshabilitado y BUG-085 sigue
pendiente.

## Recibo de purga en Brain

Brain incorpora la época y el recibo persistentes en `memory.db`. Una llamada
de IA admitida antes de la purga queda cercada por la época al intentar
persistir su respuesta. El recibo de un `resetId` usado se conserva aunque
haya ocurrido otro reset. Las pruebas cubren una base reabierta en otro
proceso, un ID de un año, dos procesos con el mismo ID, rechazo de la
transacción, checkpoint ocupado y una respuesta perdida después del commit.
Usan almacenamiento temporal y respuestas de IA simuladas.

El endpoint Brain exige clave y activación explícita, ausente en Compose.
En esta unidad el Gateway aún no invocaba esta ruta de Brain.

## Inventario y primitiva de borrado Linux

El inventario usa la configuración efectiva del Gateway y reconoce el volumen
de estado y el montaje independiente de logs. La primitiva Linux utiliza una
cuarentena privada para verificar la identidad antes de retirar un archivo o
árbol. Las pruebas temporales cubren sustituciones justo antes del traslado,
cambios de descendientes, conservación ante un nombre de origen ocupado,
borrado parcial, fallo de sincronización y SIGKILL. Una prueba adicional
rechazó un montaje bind en el mismo dispositivo y preservó su canario.

El helper queda disponible para pruebas aisladas. Siguen pendientes la
integración con inventario, guardas y journal en producción, la conexión a
Brain y el reinicio verificable. El reset permanece deshabilitado.

## Integración aislada del borrado con el coordinador

El puente Linux comprueba la guarda de instancia y la identidad y montaje del
directorio del journal. Planea el inventario tras el cierre de recursos y abre
los candidatos antes del primer borrado. Pasa al helper los descriptores de la
raíz, el candidato, los archivos protegidos y la guarda. Comprueba el mismo
`resetId` en fase `wiping` antes de cada retiro. Un rechazo o un timeout para el
lote y conserva el journal en `wiping`. Las pruebas usan una guarda `flock` real,
el helper compilado y datos temporales.

El puente también admite el volumen de logs separado de Compose. Exige su
montaje exacto en el preflight y la confirmación de cierre del transporte del
Gateway antes del borrado. Selecciona archivos de log del Gateway por su nombre
exacto y conserva el directorio del montaje y los demás archivos. La matriz
aislada de Docker usa dos volúmenes desechables y verifica rechazo ante montaje
ausente o volátil, fallo de cierre, escritor activo y sustitución de un log.
Tras un borrado parcial y SIGKILL, un contenedor nuevo lee el mismo `resetId`
en `wiping`.

Para conectar el puente al runtime quedan pendientes la exclusión verificable
de todos los escritores y el reinicio verificable.
El helper se ejecuta con espera síncrona acotada. Su uso sigue limitado a
pruebas aisladas. BUG-085 queda abierto y el reset sigue deshabilitado.


## Validación del recibo de Brain en Gateway

El coordinador usa `POST /reset-state` con la clave de Brain detrás del
preflight cerrado de fábrica. Verifica el ID, la época, los conteos, el
resultado de preservación de proveedores y la finalización de
`wal_checkpoint(TRUNCATE)`. Una respuesta ausente, inválida o con un WAL
ocupado conserva `purging` con resultado incierto. El Gateway envía una sola
solicitud, con plazo y tamaño máximo para la respuesta. Los journals anteriores
con un checkpoint ocupado requieren reconciliación manual.

La prueba de integración ejecuta Brain y Gateway como procesos separados en
loopback con SQLite temporal. Verifica tanto la purga confirmada con el recibo
guardado en el journal como el commit con un lector SQLite que impide truncar el
WAL. En este último caso el Gateway no llama ni al cierre ni al wipe. Ambos
casos conservan el archivo canario de proveedores. La activación de Brain sigue
ausente de Compose, el reset sigue deshabilitado y BUG-085 continúa abierto.

## Drenaje de escritores locales del Gateway

El lifecycle de fábrica cancela los lotes pendientes de agenda e historial de
WhatsApp y los intervalos locales de replay, campañas y limpieza de la caché.
Los guardados diferidos de contactos y settings dejan de admitir cambios,
cancelan los timers pendientes y esperan los writes y renames en curso.
El replay JSONL y el tick de campañas rechazan nuevas entradas y esperan que el
trabajo admitido termine de persistir su resultado. El volcado de salida y la
recarga de caché respetan el mismo bloqueo de escritura.

Una prueba con archivos temporales retuvo esos cuatro trabajos durante
`quiescing`. Comprobó que la purga solo empieza tras completar los guardados,
que cada trabajo admitido queda reflejado en disco y que las llamadas tardías
no recrean los archivos tras un wipe simulado. El reset sigue deshabilitado.
Quedan pendientes las fronteras de admisión del bus y canales, la exclusión
del resto de productores y escritores, y el reinicio verificable. BUG-085
continúa abierto.

## Admisión y drenaje del bus interno del Gateway

El bus y la sonda de readiness consultan el mismo lifecycle que el
coordinador. El bus conserva la verificación de firma y rechaza las nuevas
solicitudes con HTTP 503 al salir de `ready`. La admisión empieza al completar
la recepción y verificación del cuerpo. El drenaje espera las promesas de
las rutas v1 y legacy admitidas, incluso si el cliente se desconecta o si
vence el plazo HTTP del código de pairing antes de que el transporte responda.

El drenaje cierra los streams de QR, logs y eventos de conversaciones. Espera
también la lectura del archivo que un stream de conversaciones ya inició. Las
pruebas en loopback cubren firma y permisos, rechazo de nuevas solicitudes,
cierre de SSE y persistencia de `quiescing` sin purga si el transporte excede
el plazo de drenaje.

BUG-085 sigue abierto. Quedan pendientes los productores de WhatsApp y
Telegram, los escritores restantes y los efectos desacoplados de lanzamiento
de Brain y reinicio legacy. La futura activación del reset también debe
coordinar su propia solicitud HTTP con la barrera de admisión. El borrado y el
reset de fábrica conservan sus guardas.

## Drenaje de los adaptadores y el replay de canales

En `quiescing`, Gateway detiene los adaptadores antes de solicitar la purga a
Brain. WhatsApp invalida el socket, cancela la reconexión y los timers de
verificación de mensajes propios, y espera la inicialización de auth, los
guardados de credenciales, las escrituras de claves y el trabajo admitido
de captura. Si un lote de claves falla, el journal se mantiene en
`quiescing`: Baileys puede rechazar el lote antes de que terminen de escribir
sus demás archivos. Telegram cancela el polling sin iniciar una nueva
generación y espera el polling, la captura y sus operaciones pendientes.

El runtime deja de admitir eventos de canal y cierra los pumps de replay
durable y comandos de Telegram. La prueba usa el almacenamiento multiarchivo
de Baileys y SQLite en temporales. Retiene escrituras y un commit de Telegram,
comprueba el bloqueo de la purga y verifica que un socket antiguo no vuelve a
escribir después del wipe simulado. También verifica el fallo de lote y la
carrera con una inicialización de auth pendiente.

BUG-085 sigue abierto. Quedan por drenar los buffers y timers del handler,
cerrar los demás escritores, conectar el borrado a su preflight definitivo
y verificar el reinicio. El reset de fábrica sigue deshabilitado.

## Drenaje del handler de mensajes

En `quiescing`, el handler cierra la admisión y cancela los timers de
debounce, presencia y limpieza de RAM. Descarta los buffers sin confirmar
sus entradas durables. Las generaciones activas reciben la señal de aborto
y las que siguen en cola no llaman a Brain. El replay interrumpe su pausa
y conserva el elemento cancelado en disco sin sumar un intento.

La barrera espera las promesas del handler, los ACK ya iniciados y los
trabajos de presencia, precarga y enriquecimiento que habían arrancado en
segundo plano. El envío de una respuesta IA comprueba la señal de
cancelación también en la barrera de salida. La prueba aislada retiene una
generación y un enriquecimiento con efectos locales y comprueba que la
purga espera a ambos. También verifica que ni el self-chat en cola, ni el
replay cancelado, ni un buffer en espera produzcan trabajo o ACK tardíos.

BUG-085 sigue abierto. Quedan los efectos legacy de lanzamiento y reinicio,
los escritores restantes y la integración del borrado y el reinicio con
pruebas de punta a punta. El reset de fábrica sigue deshabilitado.

## Drenaje de los efectos legacy de procesos

El bus registra el reinicio diferido de Gateway en el lifecycle. Al entrar
en `quiescing`, cancela el temporizador pendiente aunque la ruta HTTP ya
haya respondido. Los fallbacks de pairing y reconexión pasan por la misma
guarda. Si ya se invocó `systemctl restart`, el drenaje falla antes de
purgar. Una respuesta de error tardía de systemctl en ese estado tampoco
provoca un `exit` de respaldo.

El arranque legacy de Brain espera el evento `spawn` para responder al panel
y usa el directorio de código de Brain con el intérprete del venv local.
Gateway registra el proceso desde que lo lanza, admite un solo lanzamiento
a la vez y conserva la guarda hasta observar su salida. Un hijo pendiente
o activo impide iniciar la purga, incluso si todavía carece de health o
lock de Brain. Si falla el lanzamiento sin crear un hijo, se permite otro
intento. El drenaje deja el proceso existente en manos de su operador.

Las pruebas con el bus firmado, un systemctl simulado y un subproceso
descartable cubren la cancelación, una respuesta tardía, la admisión
concurrente y los fallos de spawn. Cuando
un efecto impide drenar, verifican que el journal queda en `quiescing` sin
invocar la purga ni el borrado.

BUG-085 sigue abierto. Quedan los escritores restantes y la conexión del
borrado y el reinicio verificado de punta a punta. El reset de fábrica sigue
deshabilitado.

## Solicitud de reset como iniciadora del drenaje

La solicitud `/reset` firmada y confirmada se registra en el lifecycle, pero
el drenaje no espera su propia operación HTTP. Las demás solicitudes admitidas
siguen dentro de la barrera y las nuevas reciben 503 desde que empieza
`quiescing`. Las solicitudes sin firma válida o sin confirmación no obtienen
la excepción. Una prueba por loopback verifica que el reset espera una operación
anterior, alcanza `restart_pending` sin timeout y no inicia la purga antes de
que esa operación termine.

BUG-085 sigue abierto. Restan la auditoría final de escritores, conectar el wipe
seguro y probar crashes y reinicios entre procesos. El reset continúa
deshabilitado.

## Drenaje de la retención del archivo

La purga diaria del archivo de conversaciones puede coincidir con un reset. El
runtime registra ahora el cierre de retención como quiescer: cancela el intervalo
y espera el sweep ya iniciado antes de que el coordinator llame a Brain. Si el
sweep no termina dentro del límite global, el coordinator falla cerrado sin
purga. La prueba retiene el sweep en curso y comprueba que Brain no se llama
hasta liberar el trabajo; también verifica que el intervalo queda cancelado.

BUG-085 sigue abierto. Restan la auditoría de escritores y efectos desacoplados,
conectar el wipe Linux con su preflight, y verificar `restart_pending` tras
crashes y recreación. El reset continúa deshabilitado.

## Drenaje de los escritores restantes del archivo

Al entrar en `quiescing`, el worker SQLite cancela su intervalo de expiración
de metadatos de replay. El almacén de adjuntos también se registra como
quiescer: deja de admitir stores, espera stores y limpiezas activas, y luego
cierra los streams. Si la lectura de un adjunto falla con `ENOENT`, la
actualización de SQLite y el barrido de archivos quedan dentro de ese drenaje;
una limpieza que no haya empezado antes del cierre no se inicia después.

La prueba crea un archivo SQLite y adjunto temporales, retiene la actualización
de `ENOENT` y ejecuta el coordinador con journal temporal. Comprueba que el
timer se pausa y que Brain no recibe la purga hasta que terminan la actualización
y el barrido. La prueba llega a `restart_pending` solo en el fixture: no habilita
el reset ni conecta el wipe productivo.

BUG-085 continúa abierto. Restan auditar otros escritores, conectar el wipe
Linux al coordinador y verificar el reinicio desde `restart_pending` tras
crashes y recreación. `FACTORY_RESET_DISABLED` permanece intacto.

## Drenaje del writer de logs

El cierre de recursos del coordinador ahora termina el transport del logger
después de adaptadores, pumps, retención, adjuntos y archive. Así, cualquier
flush originado por esos recursos acaba antes de cerrar el writer. Si el
transport falla al cerrar, el drenaje devuelve `RESET_CLOSE_FAILED` y el
coordinador no avanza al wipe. El reset sigue deshabilitado y el wipe continúa
fail-closed; este cambio deja preparado y probado el orden del cierre, pero no
conecta el puente a producción.

Las pruebas usan recursos simulados para fijar el orden y la propagación del
fallo, además de las pruebas existentes del puente Linux en directorios
temporales. `FACTORY_RESET_DISABLED` permanece intacto.

## Drenaje del watcher de salud de Brain

El sondeo de salud ahora expone un cierre que cancela el intervalo, aborta el
GET activo y espera su salida. Runtime lo registra como quiescer antes de
iniciar el bus; una respuesta abortada no puede publicar un estado tardío. La
prueba comprueba cancelación, espera y que el timer ya no inicie solicitudes.

Esto evita dejar una consulta del Gateway activa mientras el coordinador va a
purga de Brain. El reset permanece deshabilitado y el puente de wipe sigue
desconectado.

## Puente de wipe integrado y dormido (2026-12-02)

El runtime construye `createResetWipeBridge` desde el journal validado, las
rutas configuradas y la misma guarda de instancia que tomó el bootstrap. El
resolver conserva separados el código de Gateway (`/app/gateway`), el estado y
journal (`/var/lib/sdk-bot`) y el volumen de logs. Omite secretos del entorno
que se entrega al inventario. El preflight Linux acepta un layout local válido
sin escribir el journal y rechaza logs que pretendan ser un volumen separado
pero compartan el montaje de estado.

Compose configura Brain y Gateway con el mismo `SDK_BRAIN_LOCK_PATH` bajo el
volumen persistente y monta los perfiles en el Gateway en solo lectura para
que el inventario los proteja. Los logs de Brain y el archivo de proveedores
también quedan protegidos: Brain sigue activo durante el wipe y el recibo exige
`providers: "preserve"`. El aviso de `/reset-clean` y `getStatePaths()` ahora
coinciden con ese alcance; se conservan logs para diagnóstico y las claves para
continuidad. El Dockerfile compila el helper en
una etapa separada y lo instala en `/usr/local/libexec/sdk-bot/reset-wipe-linux`,
con propietario root y modo `0555`. El runtime no incluye la toolchain. El gate
`FACTORY_RESET_DISABLED` sigue activo; este cambio no invoca Brain ni habilita
la ruta de reset.

Validación en temporales y Docker local, sin servicios productivos:

- `SDK_BOT_TEST=1 node --test` sobre bootstrap recovery, runtime bridge,
  inventario, helper, coordinator y guards de reset: 61/61 pruebas. Incluye un
  wipe integrado mediante `createRuntimeResetWipe` que comprueba que los logs
  de Brain sobreviven al borrado de estado del Gateway y el archivo de
  proveedores queda protegido.
- ESLint dirigido, `npm run typecheck` y `git diff --check`: limpios.
- Build de `deploy/docker/gateway.Dockerfile` con el helper empaquetado: pasa.
- Matriz J4 de crash/recreación con volumen desechable: 12/12 pruebas.
- Matriz del volumen separado de logs con mounts desechables: 7/7 pruebas.
- `docker compose config --quiet` con una clave sintética: pasa.

BUG-085 se cierra como integración dormida. La auditoría del set de escritores
no halló escritores fuera de las barreras registradas. El dispatch de reinicio
ya está conectado después de un `RESET_RESTART_PENDING` completo: el bus HTTP
espera el evento `finish` (y cubre la desconexión prematura), y el dispatcher impide
duplicados y resultados parciales. En self-chat, el acuse se envía antes de
iniciar el coordinador y la confirmación sale del conjunto de handlers activos.
El lifecycle excluye del drenaje solo al handler que devuelve la confirmación;
mensajes concurrentes que no la consumen siguen dentro del drenaje. Si la
confirmación llega
desde un pump durable, se termina su ACK antes de iniciar el coordinator para
que el cierre del pump no espere su propia llamada; si el ACK no se confirma,
el reset se cancela y el coordinator no se ejecuta. El acuse saliente de
WhatsApp también tiene timeout y un resultado incierto cancela el borrado.
`setWiping(true)` protege los archivos borrados de un flush durante el apagado.
La prueba de subprocesos ahora recorre el `RESET_RESTART_PENDING`, la salida del
proceso anterior, el arranque de reemplazo y la finalización del journal durable
en un mismo escenario aislado. El PR #42 quedó fusionado en `main` como
`5c216c9`; CI de Gateway (Node 22 y 24), Brain y contratos pasó, y la revisión
estática integral no encontró bypass ni ruta de recovery que admita runtime con
journal incompleto. La activación sigue fuera de este cierre: verificar el
valor efectivo de `BRAIN_RESET_STATE_ENABLED` desde `brain/.env` y el despliegue
real en una unidad separada.
`FACTORY_RESET_DISABLED` sigue en `true`; no se ejecutó Brain, wipe ni servicio
productivo.

Unidad integrada en `main` (`5c216c9`, PR #42):

- Tests dirigidos de coordinator, bootstrap, bus, self-chat, lifecycle,
  systemd, legacy dispatch y Telegram admin inbox: 80/80.
- ESLint dirigido (sin errores ni warnings), `npm run typecheck` y
  `git diff --check`: limpios.
- Los reinicios se simularon con fixtures; no se reinició systemd/Docker ni se
  ejecutó un reset real.

## Seguimiento F6 — propiedad de handoff y devolución a IA — 2026-12-02

- La revisión de `SPEC-OPERATIVA-V1.md` confirmó que `human` con `ownerId=null`
  puede originarse en un handoff, pero exige TakeControl antes de enviar. El
  takeover en ese estado sí está permitido y asigna el actor autenticado. Se
  registró BUG-086: la ruta de sesión y el claim directo del outbox aceptaban
  mensajes sin propietario; además, `control:override` permitía enviar como otro
  owner sin takeover. La ruta y el worker ahora exigen owner igual al actor; un
  operador con override puede transferir el control explícitamente y luego enviar.
  El panel bloquea el envío en ambos casos y deja visible TakeControl donde está
  autorizado.
- Se registró BUG-087: el hilo no bloqueaba ni explicaba `accessPolicy=ignored`,
  y escondía TakeControl en un estado donde sirve para detener IA sin autorizar
  respuestas manuales. Ahora el envío queda bloqueado con motivo visible y la
  toma de control sigue disponible.
- Se registró BUG-088: la devolución a IA no advertía antes de mostrar sus
  opciones sobre bloqueos conocidos por la sesión/hilo. El panel avisa por
  contacto ignorado, `ignored_all`, revisión, pausa global o lifecycle resuelto;
  `policy.updated` y resync invalidan la sesión cacheada para refrescarlo. El
  fallback de vista previa se conserva cuando no hay aviso local.
- Regresiones: `controlService.test.js` y `outboundIntent.test.js`, 25/25; `App.test.tsx`,
  27/27; `composer-isolation.test.tsx`, 3/3 tras completar su fixture con la
  política y snapshot obligatorios por `SessionResponse`. Gateway lint/typecheck,
  panel typecheck y `git diff --check` pasan. El primer `npm run check` integrado
  encontró que el fixture de composer-isolation omitía campos requeridos de
  `SessionResponse`; se completó y la prueba pasa. Tras endurecer también la ruta
  de `control:override`, el check final `cd apps/gateway && npm run check` terminó
  con exit 0: Panel 75/75, `panelWebBuild` 1/1, Gateway 624/624, lint,
  typecheck y builds pasan. `git diff --check` limpio.
- No se usaron proveedores ni cuentas de canal reales. BUG-086–088 quedan cerrados
  con el commit local de esta unidad. El informe móvil/teclado F4 permanece en
  [F4-MOVIL-TECLADO](F4-MOVIL-TECLADO.md), sin duplicarlo aquí.

## Validación integrada del envío desde bandeja — 2026-12-02

- La regresión independiente `inbox-send.integration.test.tsx` recorre el envío
  desde App con API/transporte simulado: el ACK lento de Ana sigue asociado a su
  conversación después de abrir Lucía; el borrador nuevo de Lucía permanece
  intacto y la respuesta aparece una sola vez al volver a Ana. Si se simula que el
  proveedor aceptó y se perdió la respuesta, la entrega queda incierta al cambiar
  de chat, se muestra en conciliación y no se repite el POST. Una sesión sin
  `messages:send` mantiene compositor/botón deshabilitados y no emite POST. El
  spec enfocado pasa 3/3.
- El hilo solo limpia el borrador tras una respuesta con `messageId` y
  `clientMessageId` coincidentes. `App.test.tsx` comprueba respuesta coincidente,
  error definitivo con borrador conservado y `202` sin correlación marcado como
  incierto. El deadline del navegador cubre fetch y lectura del cuerpo (25 s);
  solo el POST humano tiene 20 s de proxy. Los fallos ambiguos no se reintentan.
  `api.test.ts` pasa 3/3 y `panelBoundary.test.js` prueba respuesta lenta y timeout
  de rutas no relacionadas con el envío.
- El regreso móvil ahora restaura el foco a la conversación elegida; el recorrido
  Playwright de teclado pasa 3/3 en 320×720, 390×844 y 1440×900. Evidencia de
  viewport y límites: [F4-MOVIL-TECLADO](F4-MOVIL-TECLADO.md).
- `cd apps/gateway && npm run check` terminó con exit 0: Panel 84/84,
  `panelWebBuild` 1/1, Gateway 626/626, lint, typecheck y builds. `git diff --check`
  está limpio. Los envíos y el proveedor son simulados; no se usó una cuenta real
  ni se hizo entrega live. BUG-089–091 quedan cerrados con esta unidad.

### Seguridad de dependencias npm — 2026-12-03

Se actualizaron los locks de raíz, Gateway y Panel y se fijó `undici` del Gateway en 7.30.3. Las auditorías npm y las instalaciones del build Docker reportan cero vulnerabilidades. `npm run check` de raíz pasó 19 pruebas y el check de Gateway pasó 84 pruebas del panel y 626 del Gateway con `umask 0022`. Se ajustó la prueba de paginación para seleccionar el proveedor correspondiente. Con `umask 0002` las pruebas del helper de reset fallan por permisos de grupo del fixture, registrado como BUG-092. Compose se reconstruyó, los cuatro servicios quedaron saludables y WhatsApp reconectó.

## BUG-093 — aviso para proveedor usado por la cascada — 2026-12-03

- La página de proveedores ahora reconoce referencias por `providerId`, incluso
  si la tarjeta tiene seleccionado otro ID de modelo. Antes de pedir confirmación
  o llamar DELETE, enfoca un aviso en la tarjeta: retirar todas las filas del
  principal y las reservas, guardar la cascada y volver a eliminar. El enlace abre
  `/assistant/routing` mediante la guarda existente para borradores sin guardar.
- Se conserva la protección backend. Si el estado cambia entre la lectura y el
  DELETE y llega `PROVIDER_IN_USE`, el Panel muestra el mismo aviso y refresca la
  configuración.
- Regresión `apps/panel/web/src/features/providers/ProvidersPage.test.tsx`: 11/11.
  Cubre una selección de modelo distinta de la referenciada, navegación y guardia
  de borrador, éxito de DELETE fuera de cascada y respuesta concurrente 409.
  `npm run typecheck`, `npm run lint` del Panel y `git diff --check` pasan.
- Validación headless con Chrome 158 contra
  `http://127.0.0.1:5201/inbox/assistant/providers`: OpenRouter estaba como
  principal; el aviso apareció enfocado en su tarjeta y el enlace llevó a la
  cascada. POST/PUT/PATCH/DELETE de `/api/v1/ai/*` quedaron interceptados; no se
  intentó ninguna mutación. No se guardó la cascada ni se borró el proveedor.

## Retiro de reimportación legacy de proveedores IA — 2026-12-03

- Se quitó de la cascada del Panel el botón para restaurar la importación legacy,
  junto con su cliente, ruta Gateway, puente al Brain, endpoint y operación de
  `ProviderStore`. El OpenAPI y `generated.d.ts` ya no publican esa ruta. Alta,
  edición, borrado y guardado de la cascada permanecen como el método runtime.
- Se conserva `legacy_data()` y `_load_or_legacy`: si `ai_providers.json` no
  existe, la configuración legacy sigue siendo la base de la primera mutación.
  Al existir el archivo, las mutaciones nuevas mantienen sus datos y ya no hay
  una acción para reemplazarlos con el legacy de entorno.
- Verificación: `npm run check` en raíz pasó con contratos 19/19;
  `cd apps/gateway && npm run check` pasó con lint, typecheck, Panel 86/86,
  `panelWebBuild` 1/1, Gateway 626/626 y builds; Brain (`test_provider_store.py`
  y `test_ai_admin_fail_closed.py`) pasó 13/13. Gateway y Brain comprueban que
  la ruta retirada responde 404. `git diff --check` limpio.
- `providers.spec.ts` pasó 3/3 contra el Panel servido por Compose, en Chrome
  `1440-light`; las llamadas API quedaron interceptadas por fixtures. La regresión
  cubre la cascada sin restauración legacy, guardar cambios, la paginación y el
  borrado cuando el proveedor no forma parte de la cascada. Sin proveedores ni
  canales reales.

## Cierre BUG-092 y BUG-084 — 2026-12-03

- **BUG-092 cerrado:** las suites del helper de reset dependían del umask del
  entorno. La reproducción con `umask 0002` fallaba 9/14. Los fixtures ahora fijan
  permisos privados explícitos: binarios compilados `0555` y archivos de estado
  `0600`; el helper conserva su rechazo a escritores de grupo/otros y el caso
  intencional `0666` sigue cubierto. No se relajó ninguna validación.
- Verificación focal: `resetWipeBridge.test.js` y `runtimeResetWipe.test.js` pasan
  14/14 con `umask 0002` y 14/14 con `umask 0022`. Gateway lint y typecheck
  limpios. `npm test` de Gateway pasó 628/628; el primer `npm run check` quedó
  bloqueado por cambios concurrentes sin commitear en Panel/contracts, ajenos a
  esta unidad.
- **BUG-084 cerrado documentalmente:** el fix ya estaba fusionado en `5544a8f`
  (PR #23). `whatsappReconnect.test.js` pasa 5/5: un solo reintento con revisión
  distinta, parada visible ante una segunda revisión inválida y backoff normal.
  Se actualizó la fila del backlog, que aún figuraba abierta.
- También se corrigió la nota obsoleta sobre `brain/ai_providers.json`: el archivo
  ya no existe en este checkout, por lo que no aplica el 503 descrito.
- Siguiente punto: BUG-051 sigue como puerta operativa antes de migrar un archivo
  preexistente real. No se tocaron canales, proveedores ni estado runtime.

## BUG-094 — fallback visible para conversaciones WhatsApp sin nombre — 2026-12-03

- El DTO mantiene `displayName` como nombre real y agrega `identityFallback`
  opcional: teléfono E.164/PN WhatsApp de 2–15 dígitos, luego LID exacto. Se deriva
  únicamente de identidades archivadas en esa conversación/cuenta; los campos
  legacy `phone`/`lid` no crean aliases. Conflicto, revisión, formatos inválidos,
  valores múltiples y Telegram quedan sin fallback. Se usa igual en lista, hilo y
  ficha de bandeja.
- Contratos y evidencia: [INBOX-CONTACT-IDENTITY-FALLBACK](INBOX-CONTACT-IDENTITY-FALLBACK.md).
  Legacy conserva `phone`/`lid` como dígitos, mientras nombres siguen saliendo del
  resolver exacto y único existente.
- Validación: raíz **19/19** contratos; `cd apps/gateway && npm run check` pasa con
  lint/typecheck, Panel **87/87**, build servido **1/1** y Gateway **628/628**.
  Repetición focal de API/proyección tras ajustar el teléfono sintético a formato
  realista: **23/23**. `git diff --check` limpio. Sin datos runtime como fixtures ni
  revisión en cuenta WhatsApp real.
- Cierre 2026-12-03: commit `ea7354f`, ya fusionado en `origin/main`. BUG-094
  queda cerrado en backlog. Verificación de cierre: API/proyección 23/23,
  `ConversationList.test.tsx` 2/2 y `git diff --check` limpio. No se reinició una
  instancia ni se desplegó.

## Activación de control en Docker — 2026-12-03 (UTC 2026-12-04T00:28Z)

- Diagnóstico: la app devolvía `CONTROL_AUTHORITY_NOT_ACTIVE` al pedir takeover.
  El volumen `sdk-bot-production-state` tenía `control_authority.mode=legacy`
  pese a que el servicio y el esquema estaban listos; el corte F5 nunca se había
  aplicado a ese volumen.
- Dry-run sobre el volumen real con `--exclude-no-conversation`: 722 registros de
  origen, **6 importados**, **716 excluidos** sin conversación exacta (todos
  neutrales), **0 en cuarentena** y `cutoverAllowed=true`.
- Se detuvo el Gateway de forma ordenada, se guardó una copia en
  `/var/lib/sdk-bot/backups/pre-control-cutover-20261204T002754Z` y se ejecutó
  `--apply --cutover --exclude-no-conversation`. Migración
  `3bcf6ae3e2546c5d7cc23db58cacd2a4`; autoridad `sqlite`, `serviceReady=true`,
  `globalMode=ignored_all` y 5 conversaciones (una `allowed/ai`; cuatro
  `neutral/off`).
- Verificación: Gateway healthy en 6 s, WhatsApp reconectado, panel `:5201`
  HTTP 200 y sesión v1 con `control:write`. Un takeover con versión obsoleta
  devolvió `409 CONTROL_VERSION_CONFLICT`, ya no `CONTROL_AUTHORITY_NOT_ACTIVE`;
  `controlService` + `f63ConversationFlow` pasaron **13/13**. No se ejecutó
  takeover/release real, no se envió un mensaje y no se hizo reset. Receta y
  límites: [F5.4](F5.4-CONTROL-SERVICE.md) y
  [Docker](../deploy/docker/README.md#activar-control-de-conversaciones).

## BUG-095 — deadline de asistencia en el panel — 2026-12-03

- «Preparar resumen y borrador» devolvía «Tiempo de respuesta agotado» a los
  5 s. El proxy del panel aplicaba su timeout general a
  `POST /v1/conversations/{id}/assistance`; Gateway (90 s) y Brain seguían
  generando. No era un fallo de proveedor ni de la ruta de asistencia.
- El proxy asigna ahora 95 s solo a esa ruta; las demás conservan 5 s. Prueba de
  regresión en `panelBoundary.test.js` espera una respuesta de asistencia más
  allá del timeout general. `cd apps/gateway && npm run check`: Panel **87/87**,
  Gateway **629/629**, lint, typecheck y builds limpios.
- Verificación real en Docker tras reconstruir solo el panel y reiniciarlo:
  HTTP 200 en **32,15 s**, 2 puntos de resumen y borrador de 87 caracteres. La
  generación cayó de OpenRouter (timeout de 25 s) a Gemini. No se envió ni guardó
  ningún mensaje. Evidencia y límites: [F10.1](F10.1-ASISTENCIA-OPERADOR.md),
  [BUG-095](BACKLOG.md).

## BUG-096 — teléfono exacto en la ficha de bandeja — 2026-12-03

- La ficha derecha no mostraba número cuando la conversación tenía nombre porque
  `identityFallback` solo aplica a conversaciones sin nombre. Se añadió
  `Conversation.contactPhone` opcional, independiente de `displayName`, derivado
  de un JID `@s.whatsapp.net` o identidad `phone` E.164 archivados y únicos.
  Conflicto, revisión, múltiples teléfonos, formatos inválidos, LID sin teléfono
  legacy y Telegram devuelven `null`.
- La ficha y el drawer muestran `+<dígitos>` o «No disponible».
  `ConversationDetails.test.tsx` cubre el render con nombre y teléfono.
- Validación: raíz **19/19** contratos; `cd apps/gateway && npm run check` pasa
  con lint/typecheck, Panel **88/88**, build servido **1/1** y Gateway **629/629**;
  API/proyección **23/23**. `git diff --check` limpio.
- Despliegue Docker: se reconstruyeron y recrearon solo Gateway y Panel. Gateway
  healthy, WhatsApp reconectó con la sesión guardada (un `405` y reintento con
  revisión alternativa), Panel healthy y HTTP 200. La API real devolvió
  `contactPhone: "56926426947"` para Jaime aunque `displayName` estuviera
  presente; la ficha renderizada mostró `Teléfono +56926426947`. No se envió ni
  guardó ningún mensaje y no se hizo reset. Evidencia:
  [INBOX-CONTACT-PHONE](INBOX-CONTACT-PHONE.md).

## BUG-097 — teléfono desde la agenda para LID-only — 2026-12-03

- «Reloj Control Espacio OX» no mostraba teléfono: el archivo solo tenía
  `3921976274986@lid`, aunque el registro legacy `whatsapp:56572545539` guardaba
  `phone`, `lid` y `savedName`. `contactPhone` ahora usa, solo si no hay teléfono
  archivado, el teléfono válido y exclusivo del registro legacy único que coincide
  por un LID archivado. Sigue sin crear aliases ni cambiar deduplicación,
  identidades o control; `identityFallback` mantiene el LID si no hay nombre.
- Guardas: revisión/conflicto, varios teléfonos archivados, teléfono compartido por
  varias filas legacy, LID no coincidente, formato inválido o Telegram devuelven
  `null`.
- Validación: `sessionApiIdentityFallback.test.js` +
  `conversationArchive.test.js` **23/23**; `cd apps/gateway && npm run check`
  pasa con Panel **88/88** y Gateway **629/629**. `git diff --check` limpio.
- Docker: se reconstruyó y recreó solo el Gateway; Panel no se reinició. Gateway
  healthy y WhatsApp reconectó con la sesión guardada. La API real devolvió
  `contactPhone: "56572545539"` para «Reloj Control Espacio OX» y la ficha mostró
  `Teléfono +56572545539`. Sin mensajes enviados, sin reset y sin tocar Brain/STT.
  Evidencia: [INBOX-CONTACT-PHONE](INBOX-CONTACT-PHONE.md#bug-097--teléfono-desde-la-agenda-para-lid-only).

## Respaldo diario automatizado — 2026-12-04

- Se añadió `deploy/backup/` con captura completa del volumen
  `sdk-bot-production-state`, cifrado GPG AES256, checksum, listado del tar,
  retención de siete snapshots y servicio/temporizador de systemd a las 04:15
  local (hasta 10 min de dispersión). El panel no monta el volumen de estado y permanece arriba; solo se
  detienen `gateway` y `brain`. La instalación y operación están en
  [BACKUP-DIARIO](BACKUP-DIARIO.md) y `deploy/backup/README.md`.
- El cierre de `runtime.js` quedó acotado a 20 s para que un recurso atascado no
  obligue a Docker a matar el contenedor; un borrado de fábrica conserva su
  espera sin límite. El artefacto capturado se transfiere al UID/GID del host y
  el script valida el tar antes de cifrar.
- Verificación real: `--dry-run` correcto; ejecución manual en **19 s** y
  ejecución vía `systemctl --user start` en **24 s**, ambas con gateway/brain
  healthy y WhatsApp reconectado. Se generaron y verificaron tres snapshots
  cifrados; la restauración del snapshot vía systemd en un volumen aislado
  devolvió schema **17**, `seq=69`, **40 mensajes**, `integrity=ok` y
  `foreignKeys=0`. El volumen de ensayo se eliminó.
- El temporizador quedó instalado y habilitado con `Linger=yes`. La copia externa
  `gdrive:` se dejó **sin configurar** por decisión del operador; el respaldo
  actual es solo local y no cubre la pérdida del disco/host. La frase secreta está
  en `~/.config/sdk-bot/backup-passphrase` y debe guardarse en un gestor de
  contraseñas.

## Control humano real de extremo a extremo — 2026-12-04

- Sobre el despliegue Docker real y la sesión de WhatsApp existente se tomó el
  control de la conversación `25f00f85-4478-48ee-bb80-921a46dd1a5f` (Jaime O.
  Mella V.) con `controlVersion` 19→21. El panel mostró «Atención humana · a tu
  cargo». Se envió un mensaje de prueba y un segundo «ok» como operador; ambos
  quedaron `deliveryStatus=sent` con `authorKind=operator`.
- El contacto respondió «Ok» el 2026-12-04T03:52:31Z mientras el control seguía
  humano (`inboundSeq=8`). El gateway registró «HANDOFF ACTIVO — IA pausada» y no
  hubo salida IA. La cola de reanudación mostró exactamente una entrada elegible,
  sin pendientes inciertos ni truncamiento.
- Desde el panel se devolvió el control con `process_pending` seleccionando esa
  entrada: `automationMode=ai`, `ownerId=null`, `controlVersion=22`. La IA procesó
  el «Ok» y respondió «ok» una sola vez a las 03:53:52Z (`external_self`,
  `deliveryStatus=sent`). No se ejecutó reset ni se inició un segundo gateway.
- Límites: una sola conversación/cuenta, panel de desarrollo sin OAuth, actor con
  grants completos y selección explícita de una entrada. Evidencia y detalle:
  [CONTROL-HUMANO-E2E](CONTROL-HUMANO-E2E.md).

## Recuperación, alertas y ensayo completo — 2026-12-04

- Se añadió `deploy/backup/recovery-kit.sh`: reúne en un `.tar.gz.gpg` AES256
  los secretos que no están dentro del volumen (`compose.env`, `backup.env`, la
  frase del backup, `brain/.env`, `gateway/panel/.env` y las unidades systemd).
  Usa una frase distinta, que no se incluye en el kit. El artefacto contiene
  `MANIFEST.json`, `SHA256SUMS`, `SOURCES.txt` y `RESTORE.md`. Kit real creado y
  verificado: `sdk-bot-recovery-20261204T043628Z.tar.gz.gpg`, 10 archivos
  (incluida la unidad de alerta), hash `b073ee74...`; descifrado, checksums y
  manifiesto correctos. La frase del kit no viaja dentro del artefacto.
- Se añadió `deploy/backup/backup-alert.sh` y la unidad
  `sdk-bot-backup-alert.service` conectada con `OnFailure=` al servicio
  principal. Siempre deja `~/.local/state/sdk-bot-backup/last-failure.json`; si
  `BACKUP_ALERT_WEBHOOK` está definido, envía JSON o texto con timeout. Probado
  con un receptor HTTP local y con la consulta de `Result`, código y estado de
  systemd. Sin webhook configurado no hay aviso fuera del host.
- Se añadió `deploy/backup/restore-drill.sh`: verifica el checksum, restaura en
  un volumen nuevo, desactiva `auth_info_baileys` y `queue` en la copia, y
  levanta Brain, Gateway y Panel en una red `--internal` sin salida. Lee
  conversaciones reales desde la API del Panel y valida SQLite. Ensayo completo
  dos veces: snapshot `20261204T030306Z` → schema 17, `seq=69`, 40 mensajes,
  `controlVersion=19`; snapshot `20261204T041016Z` → schema 17, `seq=80`,
  44 mensajes, `controlVersion=22`, `integrity=ok`, `foreignKeys=0`. No quedaron
  contenedores, redes ni volúmenes temporales; producción intacta y WhatsApp
  `connected`. El ensayo no prueba la conexión real de WhatsApp: la sesión se
  desactiva para no duplicar el dueño del canal.
- Verificación: `bash -n` de los scripts, `systemd-analyze verify --user` limpio,
  respaldo real vía systemd (24 s, WhatsApp reconectado) y
  `cd apps/gateway && npm run check` con Panel 88/88, Gateway 629/629, lint,
  typecheck y build. `git diff --check` limpio. No se hizo push.
- Chequeo operativo: `deploy/backup/health-check.sh --json` devuelve
  `status=ok` con snapshot de las 04:10 (0 h), kit de las 04:36 (10 archivos),
  sin fallos y con avisos de que backup/kit siguen solo locales y de que no hay
  webhook.
- Límite vigente: backup y kit son locales; la copia externa sigue sin destino
  aprobado y la alerta no tiene webhook. El ensayo cubre recuperación de datos y
  arranque aislado, no el envío real ni una promoción a producción.

## Despliegue y validación real en Termux — 2026-12-04

- Se sincronizó `main` del host Termux (`poco-x7`, Node `v26.13.1`,
  Python `3.14.10`) en `744328d` y se levantó el stack real con runit: `brain`
  `:5100` `/health` = `ok`, `gateway` `:5300` `/ready` = `{"status":"ok","ready":true}`,
  `panel` `:5201` HTTP 200, un solo proceso por componente.
- Se corrigieron cuatro defectos reales de Termux/Android, cada uno con commit y
  push: `setup-termux.sh` fallaba con runit detenido (`41dea75`); el Brain no
  arrancaba porque Android no implementa `os.link` (`7f17a42`); y el journal del
  gateway no abría por `O_DIRECTORY` sobre `/`, `birthtime` inestable entre
  aperturas y `access(2)` denegado sobre `/proc/self/fd`
  (`1ce20ce`…`744328d`, este último ignora el `birthtime` en Android y conserva
  los diagnósticos tras `SDK_DEBUG_JOURNAL`). Pruebas del journal 30/30.
- **BUG-082 cerrado con reinicio físico:** tras reiniciar Android
  (`boot_id=c181eb37…`, `up 11 min`), Termux:Boot relanzó los tres servicios; los
  marcadores `gateway/.gateway.lock.termux-owner` y `brain/.brain.lock.termux-owner`
  registran el `bootId` y PID nuevos (gateway 404, brain 406, panel 412), sin
  bucle `GATEWAY_ALREADY_RUNNING`, con `ready=true` y panel 200. BUG-082 pasa de
  «pendiente de validar reinicio físico» a cerrado en [BACKLOG](BACKLOG.md).
- Observación de estado (no modificada): `brain/ai_providers.json` quedó con
  `providers: []` y `cascade: []` (mtime 12:16, previo al reinicio), por lo que el
  Brain de Termux no ejecuta IA hasta reconfigurar la cascada desde el panel. No se
  editó ese archivo de usuario.
- Límites: no se vinculó una sesión de WhatsApp ni se enviaron mensajes desde
  Termux; la validación cubre arranque, salud y recuperación tras reinicio, no la
  operación de canales. Ver [deploy/termux/README](../deploy/termux/README.md).

## Cierre BUG-051 — reconciliación legacy real — 2026-12-04

- No existe archivo pre-v3 pendiente: producción Docker
  (`sdk-bot-production-state`), Termux y el backup
  `pre-control-cutover-20261204T002754Z` están en `user_version=17` con tabla
  `legacy_dispatch`. La puerta de migración no tiene disparador sobre datos reales.
- Reconciliación real **offline y de solo lectura** sobre una copia cerrada del
  backup de producción (sin WAL/SHM, sin tocar la base viva ni el gateway):
  `integrity=ok`, 35 mensajes, 6 recibos; informe inicial `review_required` con
  **29 candidatos** sin recibo (19 `history`/10 `live`; 21 `outbound`/8 `inbound`).
- Los 29 se revisaron como `uncertain` (entrega desconocida; base ya en v17, sin
  recibo durable del handler legacy). Informe revisado `status=reconciled`,
  `uncertain=29`, `replayPerformed=false`, `writesPerformed=false`, `readOnly=true`.
  No se autorizó replay.
- Evidencia: [BUG-051](BUG-051-RECONCILIACION-LEGACY.md),
  [reporte](../apps/gateway/docs/evidence/BUG-051-reconcile-20261204.json) y
  [reconciliación](../apps/gateway/docs/evidence/BUG-051-reconciliation-20261204.json).
  La herramienta sigue disponible para futuros archivos pre-v3.

## Audio nativo por modelo (probe + enrutado) — 2026-12-04

- **Identificación (Unit A):** el catálogo de modelos no dice si un modelo acepta
  audio. Se añadió un probe real que envía un clip WAV de referencia nativo al
  modelo y comprueba que acepta audio y devuelve texto. Resultado persistido por
  proveedor+modelo (`brain/ai_audio_capabilities.json`, 0600) y expuesto en
  `GET /v1/ai/audio-capabilities`. El panel muestra por modelo la insignia
  «Audio nativo: verificado / no soporta / sin probar» y un botón **Probar audio**.
- **Enrutado (Unit B):** en runtime, `services/audioRouting.js` decide si el
  modelo principal de la cascada está `verified`; solo entonces el adapter
  (WhatsApp/Telegram) descarga el audio y lo emite en base64 por el pipeline
  normal (mismo control/serialización/debounce) hacia `/generate-reply`, que
  reenvía el audio nativo al proveedor (OpenAI `input_audio` / Gemini
  `inline_data`). Cualquier duda, error o modelo no verificado cae a STT.
- **Límites:** no se envían mensajes de prueba a terceros; el probe usa un clip
  sintético local. La capacidad se asume solo-texto hasta que un probe la marque
  `verified`. Evidencia de tests: brain 107, gateway 635/638 (3 fallos
  ambientales preexistentes de reset/wipe, ajenos a este cambio).

## Blindaje de flujos (audio + reset) — 2026-12-04

- **STT explícito**: `STT_ENABLED` (fail-fast sin reintentos) y Termux fija
  `STT_ENABLED=0`/`AUDIO_STT_ENABLED=0` (STT solo Docker). Verificado en el
  proceso Termux.
- **Fallback nativo→STT** y **tope base64 8 MB** (coherente con `AudioPart.data`)
  en adapters WA/TG. **Probe estricto**: 200 con texto vacío → `error`.
- **Router**: `invalidate()` tras mutaciones de proveedores/cascada/probe.
- **Observabilidad**: `GET /status` expone `audio: {native, stt, fallback}`.
- **CI verde (BUG real)**: `resetWipeBridge.pin` trataba un directorio padre
  ausente (`gateway/data`) como `RESET_JOURNAL_STORE_UNAVAILABLE` porque
  `openDirectory` envuelve ENOENT; ahora es "faltante". Suite gateway **640/640**
  (0 fallos). Evidencia: `apps/gateway` `npm test`.

## Durabilidad del audio nativo (unidad 5) — 2026-12-04

- **Contrato explícito** (ver `docs/AUDIO-NATIVO-DURABILIDAD.md`): texto y audio
  con STT van por el pump durable F2D (at-least-once); el **audio nativo es
  live at-most-once** y **no** crea fila `legacy_dispatch`, así que no se reenvía
  tras una caída (el mensaje sí queda archivado). Durabilidad crash-safe = F5.
- **Observabilidad**: `GET /status → audio` ahora es
  `{native, stt, fallback, dropped}`; `dropped` cuenta el nativo descartado sin
  STT (caso Termux), dejando de ser silencioso.
- **Tests**: `nativeAudioDurability.test.js` fija el contrato (STT off → sin
  fila; STT on → `waiting`; `ingestBatch` nativo no encola replay). Evidencia:
  `node --test tests/nativeAudioDurability.test.js tests/audioRouting.test.js`
  (9/9).

## Lote mixto texto+audio (unidad 7) — 2026-12-04

- **Política** (`pipeline.resolveAudioBatch`, ver
  `docs/AUDIO-NATIVO-DURABILIDAD.md`): un audio nativo por lote (el 1.º); el
  texto del lote se conserva como mensaje que acompaña al audio; los audios
  nativos extra se cuentan como `superseded` (no se descartan en silencio).
- **Brain OpenAI**: el texto real y el `input_audio` se pliegan en un único
  turno de usuario (antes se añadía un turno genérico "Transcribe…" que ignoraba
  el texto del lote mixto); audio-only mantiene el prompt genérico sin turno vacío.
- **Métrica**: `GET /status → audio` ahora es
  `{native, stt, fallback, dropped, superseded}`.
- **Evidencia**: brain 110 tests, gateway 644/644.

## Ajustes del panel — edición segura (U1) — 2026-12-04

- **Problema**: el borrador de `/inbox/settings` se perdía al navegar, recargar,
  aplicar un preset o recibir un `409`; además, vaciar un número después de
  editarlo enviaba el valor anterior.
- **Implementación**: estado efectivo + borrador local con barra sticky
  (`N cambios`, `Descartar`, `Guardar`). El guard de borrador de `AppShell` pasó
  a ser compartido (`useDraftGuard`) y Ajustes añade aviso de recarga
  (`beforeunload`) y de botón Atrás (`popstate`). Un `409` conserva el borrador y
  ofrece reaplicarlo sobre la versión nueva; una actualización manual con otra
  versión también avisa sin pisar el borrador. Aplicar un preset con cambios
  pendientes pide confirmación.
- **Campo numérico**: mientras el input está vacío no se propaga ningún valor; al
  perder el foco se restaura el valor efectivo, así que nunca se guarda el valor
  anterior de forma silenciosa.
- **Evidencia**: `apps/panel` typecheck, lint, build y 94 tests de componente;
  E2E de Ajustes 3/3 (preset, conflicto y vaciado) con API mockeada.
- **Despliegue local**: imagen `docker-panel` reconstruida y contenedor
  `docker-panel-1` recreado solo para el panel (gateway/WhatsApp intactos).
  Verificación Playwright contra la API real: editar `GATEWAY_AFK_PROB`,
  comprobar el contador y `Descartar` sin emitir ningún `PATCH`.
- **Pendiente**: U2 etiquetas/unidades/búsqueda, U3 preview de presets, U4
  metadatos y validación por campo. El plan vive en
  `docs/PLAN-MEJORA-AJUSTES-UI.md`.

## Ajustes del panel — comprensión (U2) — 2026-12-04

- **Problema**: las 48 filas mostraban solo la clave técnica, sin unidad ni
  contexto; `180000` exigía convertir mentalmente a 3 min y `0,03` no se leía
  como 3 %. Tampoco había búsqueda, filtros ni una explicación clara del
  alcance temporal de los overrides.
- **Catálogo**: `configCatalog.ts` añade etiqueta, descripción, grupo por tarea,
  tipo, unidad y opciones para las 48 claves de `configRegistry.js`. Un test
  compara el catálogo con la lista blanca del gateway para detectar claves
  nuevas o retiradas.
- **Edición humana**: duraciones con selector `ms/s/min/h`, porcentajes 0–100
  enviados como fracción, bytes `B/KiB/MiB`, enteros con sufijo, booleanos con
  switch y enum para `GATEWAY_PRELOAD_SOURCE`; todo se convierte a la unidad
  canónica antes del `PATCH`.
- **Descubrimiento**: búsqueda sin acentos por etiqueta, clave o descripción;
  filtros Todos, Editables, Solo lectura, Con cambios y Anulados; grupos por
  tarea en lugar de regex de prefijos.
- **Solo lectura**: `restartRequired` y `source=env` muestran candado, valor
  formateado y el motivo; los grupos totalmente bloqueados llevan insignia.
  Los badges de fuente quedan solo para excepciones.
- **Temporalidad**: banner que explica que los cambios en vivo se pierden al
  reiniciar, con acción para copiar un fragmento `.env.tuning` de los overrides
  y el borrador. La auditoría usa el mismo formato humano.
- **Evidencia**: `apps/panel` lint, typecheck, build y 107 tests de componente;
  E2E de Ajustes 4/4 con API mockeada, teclado 1/1 y axe 4/4 en 390/1440, light/dark.
  Contra la API real: 48 filas, 32 editables, 16 solo lectura, búsqueda `STT`
  con 3 resultados y 0 `PATCH`; sin overflow horizontal a 320/390.
- **Despliegue local**: solo se reconstruyó la imagen `docker-panel` y se recreó
  `docker-panel-1`; gateway, brain y STT no se reiniciaron.
- **Pendiente**: U3 preview de presets, U4 metadatos/validación en backend, U5
  auditoría/reset y U6 durabilidad. El plan vive en
  `docs/PLAN-MEJORA-AJUSTES-UI.md`.

## Ajustes del panel — presets seguros (U3) — 2026-12-04

- **Problema**: aplicar un preset era un `PATCH` inmediato de ~21 claves, sin
  vista previa ni control del borrador; además el perfil activo dependía del
  último clic.
- **Vista previa**: `presetPreview` clasifica cada clave del preset en cambio
  real, ya igual, anulada por entorno, pendiente de reinicio o inexistente.
  `PresetPreviewDialog` muestra valor actual → propuesto, formato humano y las
  omisiones, con foco inicial en cerrar, cierre por `Escape`/clic fuera y retorno
  de foco a la tarjeta.
- **Borrador**: si hay cambios sin guardar, el diálogo exige elegir `Combinar` o
  `Descartar`. Al combinar gana el valor manual en las claves compartidas y el
  preset completa el resto; al descartar se pierden solo los cambios del borrador
  tras confirmación explícita en el diálogo. Cancelar nunca toca el borrador.
- **Estado activo**: `matchingPresetId` compara los valores efectivos contra los
  presets; los valores anulados por entorno se ignoran.
- **Deshacer**: tras aplicar se conserva el inverso del diff y aparece
  `Deshacer preset`, disponible solo si la versión no cambió y no hay borrador.
  Un guardado manual posterior invalida ese deshacer.
- **Evidencia**: `apps/panel` lint, typecheck, build y 115 tests de componente;
  E2E de Ajustes 5/5 funcionales, teclado 1/1 y axe 4/4 en 390/1440 light/dark;
  gateway 644/644. Live: perfil Natural, diálogo Ágil con 18 cambios y 0 `PATCH`
  al cancelar. Solo se recreó `docker-panel-1`.
- **Pendiente**: U4 metadatos/validación en backend, U5 auditoría/reset y U6
  durabilidad. Plan en `docs/PLAN-MEJORA-AJUSTES-UI.md`.

## Ajustes del panel — U4, validación del registro (parcial)

- `configRegistry` rechaza atómicamente claves duplicadas, conteos no enteros,
  fuentes de precarga distintas de `baileys`/`brain` y pares mínimo/máximo
  invertidos. Comprueba el estado efectivo proyectado, incluida la precedencia
  de entorno, antes de cambiar overrides, versión o auditoría.
- Evidencia: `cd apps/gateway && npm run check`: 647 pruebas gateway y check
  integrado del panel. No se aplicaron cambios a la configuración real ni se
  reiniciaron servicios.
- **U4 sigue pendiente**: metadatos en contrato/API, validación y errores por
  campo en el panel, detalles `422` y pruebas de integración correspondientes.

### U4 parcial — restricciones en el contrato

- `ConfigItem` admite `defaultValue`, `min`, `max`, `integer` y `enum`
  opcionales; el gateway los publica desde su registro de validación. El
  contrato nuevo sigue aceptando respuestas antiguas, pero los consumidores
  con el esquema antiguo estricto deben actualizarse antes que el gateway.
- Evidencia: check de contratos raíz, check integrado del gateway (648
  pruebas) y test específico del registro (31 pruebas); se reinstalaron las
  dependencias independientes del gateway y panel tras regenerar contratos.
- Pendientes: metadatos humanos y su consumo, validación local, detalles `422`
  por campo y pruebas de integración. No se desplegó ni se cambió la
  configuración operativa.

### U4 parcial — detalles de validación del gateway

- Los errores de validación de claves conocidas incluyen `details` por campo en
  `422`; un rango invertido identifica ambos extremos. La respuesta no refleja
  claves desconocidas ni valores recibidos. Se conserva la validación atómica.
- Evidencia: check integrado del gateway (649 pruebas, anterior al último test
  adicional) y 33 pruebas enfocadas del registro y serialización HTTP. No se
  desplegó ni se modificó configuración real.
- Pendientes: mostrar los errores en el panel, validación previa, metadatos
  humanos y pruebas extremo a extremo del proxy.

### U4 parcial — errores por campo en el panel

- El panel interpreta los detalles `422` bien formados para claves conocidas,
  muestra el motivo junto al campo y lo vincula con `aria-describedby` y
  `aria-invalid`. Conserva el borrador y elimina filtros para revelar errores.
  Los detalles malformados o de claves desconocidas se ignoran; sin detalles
  permanece el mensaje genérico. Editar o descartar limpia errores obsoletos.
- Evidencia: `apps/gateway && npm run check`: 117 pruebas de panel y 650 de
  gateway, además de lint, tipos y build. Pruebas simuladas, sin cambios de
  configuración real ni reinicio de servicios.
- U4 sigue pendiente: validación previa basada en metadatos, metadatos humanos
  y pruebas extremo a extremo del proxy.

### U4 parcial — validación previa de restricciones individuales

- Antes de guardar, reaplicar, confirmar un preset o deshacer, el panel valida
  las restricciones individuales `min`, `max`, `integer` y `enum` disponibles
  en la API, en unidades canónicas. Si faltan, delega en el gateway. Muestra los
  errores junto al campo, revela filtros y conserva el borrador.
- Evidencia: check integrado `apps/gateway` con 120 pruebas de panel y 650 de
  gateway, lint, tipos y build. Pruebas simuladas; sin despliegue ni mutaciones
  de configuración real.
- U4 no está cerrada: faltan relaciones mínimo/máximo publicadas y validadas
  localmente, metadatos humanos y pruebas extremo a extremo del proxy.

### U4 — metadatos, intervalos y proxy

- El gateway publica `atMostKey` desde los pares de su registro y el panel usa
  esa relación para validar el estado efectivo proyectado, también con valores
  anulados por entorno. El servidor sigue siendo la autoridad de validación.
- Los metadatos humanos de `packages/contracts/config-catalog.json` se incluyen
  en la respuesta y el panel los prioriza. Para gateways anteriores conserva un
  catálogo de compatibilidad, cuya igualdad con el del gateway comprueba un test.
- Un test HTTP integra proxy firmado y gateway aislado: comprueba metadatos y
  detalles `422` serializados sin modificar estado. Check raíz de contratos y
  check integrado gateway: 124 pruebas panel y 651 gateway. E2E de Ajustes con
  API simulada: 5 aprobados, 1 omitido por proyecto. Sin despliegue ni cambios
  de configuración real.
- El cliente nuevo acepta respuestas antiguas; por el esquema anterior estricto,
  actualizar consumidores antes que el gateway que emite campos nuevos.

## Ajustes del panel — U5 auditoría y operación — 2026-12-05

- **Reset auditado**: `PATCH /v1/config` acepta `resetKeys` (contrato
  `anyOf` updates/resetKeys). Elimina solo el override en memoria, restaura el
  valor efectivo (entorno > tuning > default), audita `action: 'reset'` y sube
  la versión; es idempotente y atómico (rechaza claves desconocidas,
  duplicadas o solapadas con updates).
- **Panel**: botón `Restaurar` en claves con `source=runtime` (bloqueado si
  hay borrador o aviso de versión), auditoría agrupada por `requestId` con
  actor, hora relativa y etiqueta Restaurado/Cambio, `refetchOnWindowFocus`
  con aviso no destructivo de versión nueva, y descarga del fragmento
  `.env.tuning` junto a la copia. Nota de que auditoría y overrides son en
  memoria.
- **Evidencia**: check raíz de contratos y check integrado `apps/gateway`
  (126 pruebas panel, 654 gateway). Sin despliegue ni cambios de
  configuración real.

## Ajustes del panel — U6 durabilidad y verificación — 2026-12-05

- **ADR-007** (`docs/adr/007-durabilidad-configuracion.md`): overrides y
  auditoría efímeros por ahora; persistencia solo con ADR nueva (store durable,
  precedencia, factoryReset, retención). Claves con reinicio siguen solo
  lectura.
- **Verificación final**: E2E Ajustes + axe 40/40 (9 skipped por proyecto),
  check integrado gateway/panel y contratos verdes. Falta el despliegue del
  gateway y panel para activar en producción los metadatos U4/U5, que requiere
  autorización explícita por el reinicio del Gateway.

## Despliegue local U1–U6 — 2026-12-05

- Push de `3fbf613` (U5/U6, ADR-007) y `97a9fbb` (fix Dockerfile: copiar
  `packages/contracts` al runtime del gateway; sin él el gateway fallaba con
  `GATEWAY_BOOTSTRAP_FAILED`).
- Recreados solo `docker-gateway-1` y `docker-panel-1`; ambos healthy y
  `docker-brain-1` intacto. `/inbox/settings` 200.
- Verificación en vivo sin `PATCH`: 48 filas con etiquetas; API real con
  `atMostKey`, `label`, `kind`, `defaultValue`, `min`, `max`; botón de
  descarga presente. Restaurar/auditoría agrupada se activan al primer
  override (gateway arrancó limpio).

## Ajustes del panel — persistencia durable (ADR-008) — 2026-12-05

- Store JSON atómico `gateway/data/config-store.json` (`SDK_CONFIG_STORE_PATH`,
  inventario de factoryReset). Carga al arranque de overrides, auditoría
  (máx. 500) y versión; corrupto/versión desconocida => vacío sin bloquear.
- Precedencia intacta `env > runtime(store) > tuning > default`; `Restaurar`
  elimina el override del store y audita/persiste. En tests sin ruta explícita
  no persiste. Ver ADR-008.
- Evidencia: check integrado gateway 658 pruebas (126 panel) y tests de store
  (4). Verificación de recarga real: override 0.42 y versión 2 sobreviven a
  re-require del módulo.

## U-A1 — Asistente: resumen y herencia — 2026-12-05

- Spec: [SPEC-ASISTENTE-PROVEEDORES-V1](SPEC-ASISTENTE-PROVEEDORES-V1.md).
- `GET /v1/profiles` añade `description` y `usage` opcionales; nuevo
  `GET /v1/profiles/inheritance` pagina conversaciones con override o herencia.
- `/inbox/assistant` muestra perfil global, overrides y primeros resultados de
  herencia; el editor Markdown y las guardas de borrador se conservan.
- Evidencia: contratos 19/19; `cd apps/gateway && npm run check` con 127 panel y
  658 gateway; verificación live solo lectura sin mutaciones. No se desplegó.

## U-A2 — Proveedores: alta y verificación — 2026-12-05

- Contrato: `AIProvider.models[]` añade estado por modelo
  (`configured|discovered|tested|failed`), `lastTest` acotado y `code`; no expone
  secretos. Esquema/OpenAPI/tipos generados sincronizados.
- Persistencia durable en `ai_providers.json`: `ProviderStore.record_verification`
  guarda el resultado de la prueba de generación por proveedor/modelo sin bump de
  `configVersion`; actualizar el proveedor poda modelos retirados y eliminar lo
  borra. Falla cerrado si el archivo es corrupto.
- `/inbox/assistant/providers` distingue proveedores guardados, editor,
  descubrimiento (paginado), verificación e impacto. Badges `Guardado`,
  `Descubierto`, `Probado` y `Fallido` con código acotado; la prueba de un
  proveedor guardado conserva el resultado tras recargar.
- Deshabilitar o borrar un proveedor en cascada se bloquea con aviso y enlace a
  Cascada; el alta válida no toca la cascada y la clave sigue write-only.
- Evidencia: contratos 19/19; `cd apps/gateway && npm run check` con 130 panel y
  658 gateway; Brain Ruff y 56 pruebas focales (store/registry/audio). No se
  desplegó ni se mutó configuración real.

## U-A3 — Cascada y fallback explícito — 2026-12-05

- `/inbox/assistant/routing` reorganizada: principal destacado, orden 1..N,
  selector de pares válidos no presentes, impacto/validación y auditoría.
- El selector de reserva excluye proveedores deshabilitados, sin clave o con
  modelo no guardado; los errores de validación bloquean el guardado.
- Quitar el principal pide confirmación con el nuevo principal; mover el
  principal actualiza la vista previa del orden resultante.
- Al llegar a 10 pasos se elige y confirma la reserva a reemplazar; el principal
  y las demás reservas se conservan, sin poda automática.
- Guardar exige `expectedVersion`; un 409 muestra recarga y no sobrescribe cambios
  ajenos. La auditoría muestra acción, actor, campos, versión y hora.
- Evidencia: contratos 19/19; `cd apps/gateway && npm run check` con 136 panel y
  658 gateway; `git diff --check` limpio. No se desplegó ni se mutó runtime.

## U-A4 — Cierre de contratos, API y persistencia — 2026-12-05

- Contrato de proveedor cerrado: `AIProvider.models[]` con estado por modelo y
  `lastTest`; se rechazan claves/tokens y campos extra. Test de contrato dedicado.
- Errores acotados verificados en la frontera: 404 de proveedor, 503 sin servicio
  y 422 de cascada malformada; 409 de versión y 403 de solo lectura ya cubiertos.
- Sin secretos en DTO/auditoría: la config no expone `apiKeyRef`/`secret` y la
  auditoría no contiene valores; el error de proveedor es solo código.
- Persistencia tras reinicio y fallo cerrado ante archivo corrupto ya cubiertos por
  las pruebas de `provider_store`; overrides siguen en control SQLite.
- Evidencia: contratos **20/20**; `cd apps/gateway && npm run check` con 136 panel
  y 659 gateway; Brain Ruff y 111 pruebas. Spec marcada implementada. No se
  desplegó ni se mutó runtime.

## Despliegue local U-A1..U-A4 — 2026-12-05

- Reconstrucción de imágenes `panel`, `brain` y `gateway` con el contrato nuevo.
  Se recrearon brain y gateway una sola vez (instancia única); WhatsApp cerró con
  `statusCode=405 loggedOut=false` y reconectó con éxito.
- Verificación live solo lectura en `127.0.0.1:5201`:
  `/inbox/assistant/providers` carga config v39 con badges `Guardado` e impacto;
  `/inbox/assistant/routing` muestra principal, orden, impacto/validación y
  auditoría. **0 mutaciones**, **0 errores de página**.
- No se hizo push. `main` sigue 4 commits por delante de `origin/main`.

## E2E proveedores y cascada — 2026-12-05

- `apps/panel/web/tests/e2e/providers.spec.ts`: **21/21** en los 7 proyectos
  (390/1440 light/dark, 320/1440 system y teclado/reduced-motion).
- Fixture corregido: `/audio-capabilities` devuelve `{items: []}` y
  `FALLBACK_PROVIDER.models` queda coherente con su `modelIds`.
- Verificación contra el panel desplegado en `127.0.0.1:5201` con API mockeada;
  sin mutaciones reales ni contacto con WhatsApp.

## Cierre de preguntas abiertas U-A — 2026-12-05

- §8 de la spec convertida en decisiones cerradas:
  1. Herencia: solo conversaciones abiertas (`lifecycle=open`).
  2. Borrado de perfil en uso: bloqueado con `409 PROFILE_IN_USE` y contador;
     el perfil global tampoco se borra.
  3. `lastTest`: sin expiración; se conserva hasta una nueva prueba.
  4. Perfil por conversación: sigue en `/inbox/contacts`; el asistente enlaza.
- Implementación: `conversationRows` acepta `lifecycle`/`profileKey`; nuevo
  `countConversationsByProfile`; `DELETE /profiles/{key}` consulta uso en el bus;
  UI del asistente bloquea el perfil global y enlaza a Contactos.
- Evidencia: contratos **20/20**; `cd apps/gateway && npm run check` con 137 panel
  y 664 gateway; pruebas nuevas `profileInheritance` y `adminProfilesInUse`.
  No se desplegó ni se mutó runtime.
- BUG-098 cerrado: el resumen de herencia usaba la ruta legacy
  `/api/profiles/inheritance` (el bus la leía como clave «inheritance» → 404).
  Ahora usa `/v1/profiles/inheritance`; la prueba del asistente verifica override
  y contador reales. Ver BACKLOG.

## Despliegue del cierre U-A — 2026-12-05

- Reconstrucción y recreación única de `panel` y `gateway`; WhatsApp cerró con
  `statusCode=405 loggedOut=false` y reconectó. Contenedores healthy.
- Live en `127.0.0.1:5201/inbox/assistant`: herencia `200` con 4 overrides
  abiertos, enlace «Editar el perfil… en Contactos», **0 mutaciones** y
  **0 errores de página**.

## ADR-009 — Efectos externos y equipos — 2026-12-05

- Cierra el único punto abierto del roadmap F10. Default deny: ningún efecto
  externo se habilita por disponibilidad ni por cascada IA.
- Exige capacidad separada, ledger/outbox con idempotencia y `delivery_unknown`
  conciliable, confirmación humana para efectos irreversibles, allowlist por
  cuenta/contacto, timeouts 4xx vs transitorio, auditoría sin secretos y dueño
  único por canal (ADR-003).
- Condiciones de activación: solicitud explícita, addendum, contratos y pruebas.
  No se habilita CRM, calendarios, mensajes externos ni cambios de SDK/proveedores.
- También se corrigieron referencias obsoletas que daban BUG-050 como abierto; está
  cerrado en F5.6. Solo se editó documentación; no se desplegó ni mutó runtime.

## Cierre de sesión — 2026-12-05

- Unidad trabajada: cierre de U-A (preguntas §8), BUG-098 y ADR-009.
- Resultado comprobado: contratos **20/20**; `cd apps/gateway && npm run check`
  con **137 panel** y **664 gateway**; lint/typecheck/build verdes; E2E proveedores
  **21/21**; live del asistente con herencia `200` (4 overrides abiertos), enlace
  a Contactos, **0 mutaciones** y **0 errores**.
- Archivos: `docs/SPEC-ASISTENTE-PROVEEDORES-V1.md`, `docs/ROADMAP.md`,
  `docs/BACKLOG.md`, `docs/SESSION-STATE.md`,
  `docs/adr/009-efectos-externos-equipos.md`,
  `apps/gateway/services/{internalBus,sessionApi}.js`,
  `apps/gateway/services/conversations/{worker,index}.js`,
  `apps/panel/web/src/features/assistant/{api.ts,AssistantPage.tsx}` y sus tests.
- Comandos/resultados: `npm run check` raíz; `cd apps/gateway && npm run check`;
  `node --test tests/profileInheritance.test.js tests/adminProfiles.test.js
  tests/adminProfilesInUse.test.js`; `npx vitest run ... AssistantPage.test.tsx`.
- Despliegue: imágenes `panel` y `gateway` reconstruidas y recreadas una sola vez;
  WhatsApp `statusCode=405 loggedOut=false` y reconectado; contenedores healthy.
- Decisiones nuevas: §8 cerrada (herencia solo abiertas, borrado bloqueado con
  contador, `lastTest` sin expiración, perfil por conversación en Contactos);
  ADR-009 default deny para efectos externos/equipos.
- Pendientes: ninguno en el roadmap. Efectos externos/equipos quedan a la espera
  de solicitud explícita y addendum.
- Próxima tarea exacta: no hay tarea de código pendiente; esperar nueva
  especificación o solicitud concreta.

## BUG-099 — Cambio de modelo en la cascada no se aplicaba — 2026-12-05

- Síntoma: en `/inbox/assistant/routing` (fallback), al cambiar el modelo de un
  paso (p. ej. el nuevo modelo de Gemini) la UI no aplicaba el cambio.
- Causa: `RoutingPage.tsx` leía `event.currentTarget.value` dentro del updater de
  `setCascade`, que se ejecuta en render con `currentTarget === null`
  (`TypeError: Cannot read properties of null (reading 'value')`).
- Arreglo: capturar `const value = event.currentTarget.value` antes del updater,
  en los selects de proveedor y modelo. Mismo patrón que `ProvidersPage`.
- Evidencia: nueva prueba de regresión en `ProvidersPage.test.tsx` (cambia el
  modelo del paso 2 y verifica el `PUT /v1/ai/routing`); Panel **138/138**,
  Gateway **664/664**, lint/typecheck/build verdes. Solo panel; no se desplegó.

## Despliegue BUG-099 — 2026-12-05

- Reconstrucción y recreación única de `panel` (gateway/brain/stt intactos).
  Panel `healthy`; sin reconexión de WhatsApp.
- Live en `127.0.0.1:5201/inbox/assistant/routing` (solo lectura, sin guardar):
  el `<select>` de modelo cambió `gemini-3.1-flash-lite` → `gemini-3.5-flash-lite`
  y el valor quedó aplicado (`applied=true`), **0 PUT**, **0 errores de página**.

## Terminal de comandos — auditoría y mejoras U1–U4 — 2026-12-05

- Auditoría: 22 comandos canónicos y 75 aliases sin colisiones, pero tres
  fuentes de verdad ya derivadas (registro, `COMMAND_USAGE`/`buildMenu` y
  `TELEGRAM_MENU_COMMANDS`); `info`/`estado` no coincidían con su función y el
  menú de Telegram omitía 7 comandos. Hallazgos y límites en
  [TERMINAL-COMANDOS.md](TERMINAL-COMANDOS.md).
- U1: `handlers/commandCatalog.js` es la fuente única (clave, categoría,
  descripción, uso, ejemplos, aliases, `destructive`, superficies). Derivan
  `COMMAND_USAGE`/`usageOf`/`syntaxError`, el menú de `/e` (agrupado y con
  aliases), el menú de Telegram y el catálogo del endpoint. Los módulos usan
  `def(key, run)`; el despachador tiene guarda anti-duplicados y sugerencia por
  typo (`findClosest`). No se quitó ningún alias.
- U3: `buscar` ya no devuelve toda la agenda ante consultas sin dígitos;
  `exportar` tolera registros sin `estado`; `listas` usa `*negrita*` válida;
  `/reset` avisa de que no es `/reset-clean`; `info`/`estado` corregidos.
- U4: `GET /commands` en el bus interno, proxyado como `/api/commands`.
- U2: consola del panel con historial `↑`/`↓`, sugerencias con `Tab`/clic,
  chips rápidos, copiar comando/respuesta, limpiar salida, confirmación de
  comandos destructivos y badge de categoría. `/reset-clean` por consola
  redirige a Mantenimiento (la doble confirmación solo existe en self-chat).
- Validación: `cd apps/gateway && npm run check` (lint, typecheck, panel
  lint/typecheck/140 Vitest/build y **670 pruebas Node**) en Node 24.19.0/Linux.
  Nuevas pruebas: `tests/commandCatalog.test.js` y `GET /commands` en
  `tests/internalBus.test.js`; `SystemPage.test.tsx` cubre sugerencias y
  confirmación destructiva.
- Archivos: `apps/gateway/handlers/{commandCatalog.js,commandHandler.js,
  commandHelpers.js,commands/*}`, `apps/gateway/services/{internalBus,
  adminCommandRunner,telegramService}.js`, `apps/panel/web/src/features/system/
  {api.ts,SystemPage.tsx,SystemPage.test.tsx}`, `apps/panel/web/src/styles/
  global.css`, `docs/TERMINAL-COMANDOS.md`.
- Pendientes/límites: reset de fábrica sigue `FACTORY_RESET_DISABLED=true`; el
  rate limit de la consola comparte bucket por `ADMIN_JID`; la salida no
  persiste entre recargas. La identidad por operador y el endpoint firmado
  `/api/commands` con contrato v1 quedan para F5/roles.

## Presets personalizados en Ajustes — 2026-12-07

- La pantalla `/inbox/settings` permite guardar hasta tres presets con nombre,
  capturando valores editables del borrador, conservarlos en `localStorage` del
  navegador, aplicarlos mediante la vista previa existente y eliminarlos.
  Los nombres vacíos, duplicados (ignorando mayúsculas/acentos) y los nombres
  reservados para presets integrados se rechazan.
- Los presets locales no cambian la autoridad ni persistencia del Gateway.
  Documentado en [U4-CONFIGURACION-API](U4-CONFIGURACION-API.md).
- Verificación: `cd apps/panel && npm run check` pasó lint, typecheck, 148
  pruebas y build. `git diff --check` limpio. El panel del navegador compartido
  no sirvió la versión recién construida y registró una respuesta 503; la prueba
  visual en vivo queda pendiente. Sin llamadas a canales/proveedores.
- Archivos: helper y pruebas de presets, `SettingsPage`, presets integrados y
  estilos responsive del panel; documentación U4 y este estado.
- Próximo paso: commit local de esta unidad; no desplegar en vivo.

## Auditoría de código V1 + U1 (cliente HTTP del panel) — 2026-12-05

- Auditoría de salud/factorización: informe en `docs/AUDIT-CODIGO-V1.md`.
  Hallazgos: worker.js 2887 LOC (módulo-dios), sessionApi.js 1526, internalBus.js
  1264; páginas de panel 800+ LOC; duplicación HTTP (5 `requestJson`, 6 `isRecord`).
- U1 hecha: `apps/panel/web/src/lib/http.ts` centraliza `isRecord`, `requestJson`
  y `jsonInit`; settings/assistant/providers/system/channels conservan su clase de
  error y mensajes vía `makeError`. −79 líneas netas en los 5 `api.ts`.
- Verificación: Panel lint/typecheck/build verdes; Panel **140/140**;
  `cd apps/gateway && npm run check` con Gateway **670/670**.
- Siguiente unidad sugerida: U2 (partir `worker.js` por dominio) con los tests
  `conversation*`/`control*` como guardrail.

## U2 (parcial) — Extraer metadatos de adjuntos de worker.js — 2026-12-05

- Nuevo `services/conversations/attachmentMeta.js` (`createAttachmentMetaStore`)
  con inyección de dependencias (assertValid, one/run/all, fail,
  appendMessageEvent, límites). `worker.js` 2887 → 2764 LOC; `dispatch` sigue como
  fachada (`attachments.*`).
- El store de blobs `./attachments.js` (init/store/close) NO se tocó; se restauró
  tras un sobrescrito accidental durante la extracción.
- Verificación: typecheck limpio; `conversationAttachments` 5/5;
  `conversationArchive`+`conversationMultimedia`+`conversationControlImport` 30/30;
  `cd apps/gateway && npm run check` con Panel **140/140** y Gateway **670/670**.
- Siguiente: continuar U2 con el dominio de control (takeover/release/política).

## U2 (cont.) — Extraer dominio de eventos de worker.js — 2026-12-05

- Nuevo `services/conversations/events.js` (`createEventStore`: `events`,
  `eventPage`) con inyección (assertValid, snapshot, one/all, fail). `worker.js`
  2764 → 2743 LOC; `dispatch` usa `events.*`.
- Verificación: typecheck/lint limpios; `conversationEvents`+`conversationArchive`
  26/26; `cd apps/gateway && npm run check` con Panel 140/140 y Gateway 670/670.
- Acumulado U2: `worker.js` 2887 → 2743 (−144); dominios adjuntos y eventos fuera.

## U2 (cont.) — Extraer dominio de conversaciones (lectura) — 2026-12-05

- Nuevo `services/conversations/conversationQuery.js` (`createConversationQuery`:
  conversationPage, conversationRows, countConversationsByProfile, conversationView,
  conversationAddress, listAccounts, summary) con inyección (assertValid, snapshot,
  one/all, fail). `worker.js` 2743 → 2611 LOC; `dispatch` usa `conversationQuery.*`.
- Verificación: typecheck/lint limpios; `conversationEnrichment`+`conversationSearch`
  +`f63ConversationFlow`+`profileInheritance` 12/12; Gateway **670/670** (exit 0).
- Acumulado U2: `worker.js` 2887 → 2611 (−276); dominios adjuntos, eventos y
  conversaciones (lectura) fuera.

## U2 (cont.) — Extraer dominio de mensajes (lectura + markRead) — 2026-12-05

- Nuevo `services/conversations/messageQuery.js` (`createMessageQuery`: page,
  messagePage, searchMessages, messageByProviderId, markRead) con inyección
  (assertValid, snapshot, one/all/run, fail, normalizeSearchQuery). `worker.js`
  2611 → 2528 LOC; `dispatch` usa `messageQuery.*` (markRead sigue en transaction).
- Verificación: typecheck/lint limpios; `conversationSearch`+`f63ConversationFlow`
  +`conversationLoad` 10/10; `cd apps/gateway && npm run check` con Panel 140/140 y
  Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2528 (−359); 4 dominios fuera.

## U2 (cont.) — Extraer herramientas IA de worker.js — 2026-12-05

- Nuevo `services/conversations/assistantTools.js` (`createAssistantToolStore`:
  assistantToolInvocation, assistantToolInvocations, recordAssistantToolInvocation)
  con inyección (assertValid, one/all/run, fail). `worker.js` 2528 → 2493 LOC;
  `dispatch` usa `assistantTools.*` (record sigue en transaction).
- Verificación: typecheck/lint limpios; `conversationAssistance`+
  `conversationRecovery` 16/16; `cd apps/gateway && npm run check` con Panel
  140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2493 (−394); 5 dominios fuera.

## U2 (cont.) — Extraer política de control de worker.js — 2026-12-05

- Nuevo `services/conversations/controlPolicy.js` (`createControlPolicy`:
  controlPolicy, writeControlPolicy, controlAuthority). En `worker.js` se
  desestructura (`const { controlPolicy, writeControlPolicy, controlAuthority }`)
  para no tocar las múltiples llamadas internas ni los casos de `dispatch`.
  `worker.js` 2493 → 2462 LOC.
- Verificación: typecheck/lint limpios; `controlService`+`controlJobs`+
  `settingsControlIsolation` 15/15; `cd apps/gateway && npm run check` con Panel
  140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2462 (−425); 6 dominios fuera.

## U2 (cont.) — Extraer contexto IA de worker.js — 2026-12-05

- Nuevo `services/conversations/aiContext.js` (`createAiContext`: aiContext) con
  inyección (assertValid, one/all, fail). En `worker.js` se desestructura para no
  tocar el caso `dispatch`. `worker.js` 2462 → 2403 LOC.
- Verificación: typecheck/lint limpios; `conversationAssistance`+
  `f63ConversationFlow`+`conversationEnrichment` 14/14; `cd apps/gateway &&
  npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2403 (−484); 7 dominios fuera.

## U2 (cont.) — Extraer intents de salida (lectura) de worker.js — 2026-12-06

- Nuevo `services/conversations/outboundQuery.js` (`createOutboundQuery`:
  outboundIntentFromRow, outboundIntent, outboundIntentMatchesPayload,
  outboundIntents) con inyección (assertValid, one/all, fail, stable, createHash).
  Se desestructura en `worker.js` para que los writes (begin/claim/finish/
  reconcile) sigan usándolo. `worker.js` 2403 → 2357 LOC.
- Verificación: typecheck/lint limpios; `outboundIntent`+`aiContext`+
  `f58Acceptance` 17/17; `cd apps/gateway && npm run check` con Panel 140/140 y
  Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2357 (−530); 8 módulos-dominio fuera.

## U2 (cont.) — Extraer lectura de control (takeover) de worker.js — 2026-12-06

- Nuevo `services/conversations/controlQuery.js` (`createControlQuery`:
  controlState, controlOperationFromRow, controlOperation, pendingControlOperations,
  controlTargets, controlByIdentity) con inyección (assertValid, one/all, fail,
  controlStateFromRow, lookup). Se desestructura en `worker.js` (los writes de
  takeover siguen usándolo). `worker.js` 2357 → 2314 LOC.
- Verificación: typecheck/lint limpios; `controlService`+`controlJobs`+
  `f63ConversationFlow` 15/15; `cd apps/gateway && npm run check` con Panel
  140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2314 (−573); 9 módulos-dominio fuera.

## U2 (cont.) — Extraer escritura de intents de salida de worker.js — 2026-12-06

- Nuevo `services/conversations/outboundWrites.js` (`createOutboundWrites`:
  begin/claim/finishOutboundIntent, reconcileOutboundIntent,
  reconcileConversationOutboundIntent + normalizeOutboundPolicy, materialize*,
  markInboundHandled internos) con inyección amplia (helpers, stable, createHash,
  randomUUID, outboundIntent*, control*, lookup, ingest, appendMessageEvent,
  maxIntentAgeMs). Se desestructura en `worker.js`. `worker.js` 2314 → 2063 LOC.
- Verificación: typecheck/lint limpios; `outboundIntent`+`f58Acceptance`+
  `controlService`+`whatsappCapture` 54/54; `cd apps/gateway && npm run check` con
  Panel 140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 2063 (−824, ~29%); 10 módulos-dominio fuera.

## U2 (cont.) — Extraer escritura de takeover de worker.js — 2026-12-06

- Nuevo `services/conversations/takeoverWrites.js` (`createTakeoverWrites`:
  releaseControl, clearAIContext, writeControlState, begin/completeControlTakeover
  + appendOperationEvent interno) con inyección (helpers, snapshot, createHash,
  randomUUID, control*, pendingResumeSnapshot, legacyResumeRouting,
  pruneRetainedEvents). Se desestructura en `worker.js`. `worker.js` 2063 → 1879 LOC.
- Verificación: typecheck/lint limpios; `controlService`+`controlJobs`+
  `conversationControlMigration`+`settingsControlIsolation` 24/24; `cd apps/gateway
  && npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).
- Acumulado U2: `worker.js` 2887 → 1879 (−1008, ~35%); 11 módulos-dominio fuera.

## U2 (cont.) — Extraer mantenimiento de worker.js — 2026-12-06

- Nuevo `services/conversations/maintenance.js` (`createMaintenanceStore`: purge,
  diagnostics, backup) con inyección (helpers, snapshot, telegramAdminInboxStatus,
  fs/path, límites de retención). `dispatch` usa `maintenance.*`; la llamada de
  purga en la restauración también. `worker.js` 1879 → 1835 LOC.
- Verificación: typecheck/lint limpios; `conversationRecovery`+
  `conversationArchive`+`gatewayResetBootstrap` 49/49; `cd apps/gateway &&
  npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).
- Nota: una corrida previa colgó `db.test.js` por contención (pasa aislado 3/3);
  la repetición limpia quedó 670/670, 0 cancelled.
- Acumulado U2: `worker.js` 2887 → 1835 (−1052, ~36%); 12 módulos-dominio fuera.

## Cierre U2 — 2026-12-06

- U2 cerrada con 12 dominios extraídos de `worker.js` (**2887 → 1835 LOC, −36%**).
  `dispatch` intacto como fachada; `attachments.js` (blobs) intacto.
- Se dejan fuera a propósito `recoveryCheckpoint`, `pauseMaintenance`, captura
  Telegram, ediciones de mensajes, `resume` e import/cutover (bajo valor / alto
  acoplamiento). Ver `docs/AUDIT-CODIGO-V1.md`.
- Verificación final: typecheck/lint/build verdes; Panel 140/140; Gateway 670/670
  (exit 0). `main` sincronizado.

## Despliegue cierre U2 — 2026-12-06

- Reconstrucción y recreación única de `panel` y `gateway` (brain/stt intactos).
  WhatsApp `statusCode=405 loggedOut=false` y reconectado. Contenedores healthy.
- Live solo lectura en `127.0.0.1:5201`: `/inbox/assistant/routing`,
  `/inbox/assistant/providers` y `/inbox/assistant` cargan (config v46),
  **0 mutaciones** y **0 errores de página**.

## U3 (parcial) — Helpers de cursor/SSE de sessionApi.js — 2026-12-06

- Nuevo `services/sessionApiStream.js` (`createStreamHelpers(invalid)`: stableHash,
  encodeCursor, decodeCursor, requireEpoch, lastEventCursor, sseFrame, resyncEvent)
  con `invalid` inyectado. `sessionApi.js` 1526 → 1450 LOC.
- Verificación: lint/typecheck limpios; `sessionApiIdentityFallback`+
  `conversationEvents`+`aiProviders`+`profileInheritance` 18/18; `cd apps/gateway &&
  npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).

## U3 (cont.) — Sub-router /v1/ai/* de sessionApi.js — 2026-12-06

- Nuevo `services/sessionApiAi.js` (`createAiRouter({send,invalid,aiQuery,
  aiBoundaryError})`: routeAi) con el bloque `/v1/ai/*`. En `sessionApi.js` el
  bloque se reduce a `if (pathname.startsWith('/v1/ai/')) return routeAi(...)`.
  `sessionApi.js` 1450 → 1369 LOC.
- Verificación: lint/typecheck limpios; `aiProviders`+`configRegistry`+
  `profileInheritance`+`sessionApiIdentityFallback` 49/49; `cd apps/gateway &&
  npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).
- Acumulado U3: `sessionApi.js` 1526 → 1369 (−157); 2 submódulos fuera.

## U3 (cont.) — Sub-router de perfiles de sessionApi.js — 2026-12-06

- Nuevo `services/sessionApiProfiles.js` (`createProfilesRouter({getProfiles,
  getPolicy, archive, send, invalid, parseQuery, safeString, rejectQuery,
  encodeCursor, decodeCursor, requireEpoch})`: routeProfiles) con `/v1/profiles`
  y `/v1/profiles/inheritance`. En `sessionApi.js` se crea por instancia y se
  despacha en una línea. `sessionApi.js` 1369 → 1321 LOC.
- Verificación: lint/typecheck limpios; `profileInheritance`+
  `sessionApiIdentityFallback`+`aiProviders`+`f63ConversationFlow` 14/14;
  `cd apps/gateway && npm run check` con Panel 140/140 y Gateway 670/670 (exit 0).
- Acumulado U3: `sessionApi.js` 1526 → 1321 (−205); 3 submódulos fuera.

## Consolidación y cierre de la auditoría de código V1 — 2026-12-06

- U1 (cliente HTTP panel), U2 (worker.js −36%, 12 dominios) y U3 parcial
  (sessionApi.js −13%, 3 submódulos) consolidadas.
- Verificación final: Panel 140/140, Gateway 670/670 (exit 0), lint/typecheck/build
  verdes. `main` sincronizado.
- Pendiente explícito: U3b (router de conversaciones de sessionApi.js, ~500 LOC,
  alto acoplamiento) y U4–U7 sin empezar. Ver `docs/AUDIT-CODIGO-V1.md`.

## Despliegue cierre auditoría — 2026-12-06

- Reconstrucción y recreación única de `gateway` (panel/brain/stt intactos).
  WhatsApp `statusCode=405 loggedOut=false` → reconectado. Contenedores healthy.
- Live solo lectura: `/inbox/assistant/routing`, `/providers`, `/inbox/assistant`
  cargan (config v46). **0 mutaciones**, **0 errores de página**.

## U3b — Router de conversaciones de sessionApi.js — 2026-12-06

- Nuevo `services/sessionApiEvents.js` (`createEventStream({rejectQuery,
  lastEventCursor,sseFrame,resyncEvent,invalid})`: stream SSE `/v1/events`
  (replay/resync/heartbeat/caducidad por grant) intacto.
- Nuevo `services/sessionApiConversations.js` (`createConversationsRouter(deps)`:
  routeConversations) con adjuntos, bandeja, detalle, assistance, mensajes
  GET/POST, read, takeover/release, conciliación de salidas, búsqueda y
  operaciones. Los helpers de proyección (`contactProjection`,
  `projectConversation`, `capabilityFor`) se quedan en `sessionApi.js` (los
  importan tests) y se inyectan al router.
- `sessionApi.js` 1321 → 514 LOC (−61%).
- Fix: el dispatch del router usa `return await routeConversations(...)`; sin
  `await`, el `try/catch` externo no capturaba rechazos async y los errores de
  validación (422 esperados) se convertían en 503 (fallaban
  `conversationArchive` y `conversationSearch`).
- Verificación: lint/typecheck limpios; `conversationSearch`+`conversationArchive`
  25/25; `cd apps/gateway && npm run check` con Panel 140/140 y Gateway 670/670
  (exit 0).

## Despliegue U3b — 2026-12-06

- Reconstrucción y recreación única de `gateway` (panel/brain/stt intactos).
  WhatsApp `statusCode=405 loggedOut=false` → reconectado. Contenedores healthy.

## U4a — Dominios cohesivos de internalBus.js — 2026-12-06

- Nuevo `services/internalBusLogs.js` (`streamLogs`, `findActiveLogFile`,
  `LOG_DIRS`, `LOG_PATTERNS`): tail SSE de logs con historial/heartbeat.
- Nuevo `services/internalBusContacts.js` (`createContactStore({getContactsDB,
  findKeyByDigits,setNumberState,setContactProfile})`): lista/detalle/estado/
  perfil de contactos.
- `internalBus.js` 1264 → 1057 LOC (−16%). `routeApi` y la máquina de estado
  pairing/QR se dejan para U4b (alto acoplamiento, camino WhatsApp).
- Verificación: lint/typecheck limpios; `internalBus`+`internalBusNotify`+
  `internalBusReset`+`adminLogs`+`adminPairing`+`panelBoundary` 76/76;
  `cd apps/gateway && npm run check` con Panel 140/140 y Gateway 670/670.

## Consolidación cierre tanda (U1/U2/U3/U3b/U4a) — 2026-12-06

- Unidades entregadas y verificadas: U1 (HTTP panel), U2 (worker.js −36%),
  U3+U3b (sessionApi.js 1526→514, −66%), U4a (internalBus.js −16%).
- Verificación final: Panel 140/140, Gateway 670/670 (exit 0), lint/typecheck/
  build verdes. `main` sincronizado. `gateway` redesplegado en el cierre de U3b
  (U4a es refactor puro sin cambio de runtime).
- Pendiente explícito: U4b (routeApi + máquina pairing/QR de internalBus.js,
  alto acoplamiento) y U5–U7 sin empezar. Ver `docs/AUDIT-CODIGO-V1.md`.

## U5 — Descomponer páginas grandes del panel — 2026-12-06

- `system/systemFormat.ts`: tipos + helpers puros (asRecord/textValue/
  numberValue/formatBytes/formatUptime/formatLog/levelAccepted) + constantes.
- `system/FactoryResetModal.tsx`: modal destructivo presentacional.
  `SystemPage.tsx` 826 → 723 LOC.
- `inbox/inboxSelectors.ts`: `mergeMessages`, `mergeVisibleMessages`,
  `latestInboundSeq`, `asError`. `InboxPage.tsx` 840 → 824 LOC.
- No se tocan `ConversationThread`, `ProvidersPage`, `SettingsPage` (alto
  acoplamiento de estado); futura U5b.
- Verificación: panel lint/typecheck/build verdes; `npm run check` con
  Panel 140/140 (exit 0).

## U6 (parcial) — Dividir brain/main.py — 2026-12-06

- Nuevo `apps/brain/models.py`: los 12 esquemas Pydantic (contrato HTTP intacto;
  `main.py` los reexporta). `main.py` 1041 → 966 LOC.
- No se mueve el singleton/lock a `singleton.py` (rompería `test_instance_lock.py`,
  que hace monkeypatch de `main.BRAIN_LOCK_FILE` y llama `main._write_lock`) ni las
  rutas IA a un `APIRouter` (acopladas al store global); futura U6b.
- Verificación: `ruff check .` limpio; `pytest tests/ -q` 111/111 (exit 0).

## U7 — Puertas de salud en CI — 2026-12-06

- Duplicación: `jscpd` (devDep raíz) + `jscpd.json` (umbral 2%, min 6 líneas/60
  tokens, excluye tests/dist/estado). Script `npm run check:dup` y paso en el job
  `contracts` de CI. Actual 1.2% (pasa hoy; gate real: exit 1 si se supera).
- Complejidad: `complexity` `warn` umbral 40 en ESLint gateway (advisory; 17
  warnings, máx 270 en el router de conversaciones).
- `knip` se deja como follow-up (afinar ignores); no bloqueante.
- Verificación: contratos 20/20; `npm run check:dup` exit 0; lint gateway exit 0.

## Cierre auditoría V1 (U1–U7) — 2026-12-06

- U1 HTTP panel; U2 worker.js −36%; U3+U3b sessionApi.js −66%; U4a internalBus.js
  −16%; U5 panel (selectores/formatters + FactoryResetModal); U6 brain models.py;
  U7 puertas CI (jscpd 2% + complejidad advisory).
- Verificación final: Panel 140/140, Gateway 670/670, Brain 111/111, Contratos
  20/20; lint/typecheck/build verdes. `main` sincronizado.
- Follow-ups: U4b (routeApi+pairing), U5b (otras páginas), U6b (singleton/rutas
  IA), knip. Ver `docs/AUDIT-CODIGO-V1.md`.

## U5b (cont.) — ConversationThread descompuesto — 2026-12-06

- `inbox/threadFormat.ts` (authorNames/mediaNames/messageBody/formatTime/
  formatSearchTime/deliveryLabel + límites), `inbox/ErrorPanel.tsx`,
  `inbox/ContactDetailsDrawer.tsx` (con drawerRef para el focus trap),
  `inbox/MessageSearchPanel.tsx`. `ConversationThread.tsx` 815 → 712 LOC.
- Verificación: panel lint/typecheck/build verdes; `npm run check` 140/140.

## U5b (cont.) — ProvidersPage helpers puros — 2026-12-06

- `providers/providersFormat.ts`: tipos (Draft, ModelCatalogPage, CatalogRequest,
  CatalogMutationRequest, PendingActivation, RoutingUpdate) + presets + mapeos
  puros (emptyDraft/toDraft/parseModelIds/addModelId/toInput/toTestInput/
  catalogFromTest/describeKind/verificationBadgeLabel/formatCheckedAt).
  `ProvidersPage.tsx` 793 → 653 LOC.
- Verificación: panel lint/typecheck/build verdes; `npm run check` 140/140.

## U5b (cont.) — SettingsPage helpers puros — 2026-12-06

- `settings/settingsFormat.ts`: tipos (PatchVariables, PresetUndo, FilterId) +
  FILTERS + helpers puros (normalizeText, formatRelativeTime, matchesFilter).
  `SettingsPage.tsx` 758 → 693 LOC.
- Verificación: panel lint/typecheck/build verdes; `npm run check` 140/140.

## Cierre U5b — Páginas grandes del panel — 2026-12-06

- ConversationThread 815 → 712; ProvidersPage 793 → 653; SettingsPage 758 → 693.
- Patrón: helpers puros a `*Format.ts` + subcomponentes presentacionales; el
  estado, los refs de `React.memo` y el focus trap se mantienen.
- Verificación final: Panel 140/140, lint/typecheck/build verdes.

## U6b — Singleton/lock de brain/main.py — 2026-12-06

- Nuevo `apps/brain/singleton.py` autocontenido (logger/puerto/lock propios;
  ensure_singleton/handle_shutdown_signal/read/write/remove_lock). `main.py`
  reexporta los nombres usados por `test_instance_lock.py`, actualizado para
  monkeypatch sobre `singleton`. `main.py` 966 → 869 LOC.
- Rutas IA a `APIRouter` (routes_ai.py) se dejan para U6c (acopladas al store
  global).
- Verificación: `ruff check .` limpio; `pytest tests/ -q` 111/111 (exit 0).

## knip — Gate advisory de código muerto — 2026-12-06

- `knip` (devDep raíz) + `knip.json` (workspaces: raíz/gateway/panel; brain
  ignorado) + script `check:deadcode` (`knip --no-exit-code`, advisory) + paso
  en el job `contracts` de CI.
- Señala ~32 archivos (tests aún no reconocidos), 61 exports y 40 tipos sin uso;
  afinar plugins/entry y convertirlo en bloqueante es follow-up.
- Verificación: contratos 20/20; `check:dup` exit 0; `check:deadcode` exit 0.

## U6c — Rutas IA a APIRouter — 2026-12-06

- Nuevo `apps/brain/routes_ai.py` (`create_ai_router(ai_store_getter,
  audio_store_getter)` → `APIRouter`): helpers IA como closures y endpoints
  `/ai/*`. Stores inyectados como getters para respetar el monkeypatch de
  `main.AI_STORE` en `test_ai_admin_fail_closed`. `main.py` hace
  `app.include_router(...)`; imports IA sobrantes eliminados.
- `main.py` 869 → 607 LOC (−42% desde 1041).
- Verificación: `ruff check .` limpio; `pytest tests/ -q` 111/111 (exit 0).

## knip — Afinado — 2026-12-06

- `knip.json` afinado: workspaces (contracts/gateway/panel; brain ignorado),
  `worker.js` y tests como entries (requeridos dinámicos / Vitest),
  `pino-roll`/`web-vitals` en `ignoreDependencies`, `deploy/**` ignorado,
  `web/vite.config.mts` ignorado (falso positivo de ruta).
- Baseline advisory: 1 archivo muerto real (SectionPlaceholder.tsx), 56 exports
  y 39 tipos sin uso; 0 deps sin uso, 0 imports sin resolver, 0 hints.
- Verificación: `npm run check:deadcode` exit 0.

## Limpieza — Borrado SectionPlaceholder.tsx — 2026-12-06

- Eliminado `apps/panel/web/src/features/navigation/SectionPlaceholder.tsx`
  (código muerto sin ningún import; detectado por knip).
- Verificación: knip 0 archivos sin uso; panel lint/typecheck/build verdes
  (140/140).

## Actualización y redeploy Termux — 2026-12-06

- Repo sincronizado en `7fb125e`; ejecutado el flujo oficial
  `bash deploy/termux/update-termux.sh` (pull fast-forward, dependencias Python y
  `npm ci` de Gateway/Panel, build de Panel y reinicio runit). No se cambió ni
  borró estado, secretos o sesión.
- Evidencia: `sv status sdk-brain sdk-gateway sdk-panel` muestra los tres `run`;
  Brain `/health` = `status: ok`, Gateway `/ready` = `ready: true` y Panel `:5201`
  devuelve HTTP 200. La instalación reportó cero vulnerabilidades y el build Vite
  terminó correctamente. No se probaron envío de mensajes ni proveedores reales.
- Se corrigió `AGENTS.md` para dirigir actualizaciones Termux a
  `deploy/termux/update-termux.sh` y documentar runit como supervisor, evitando
  confundirlo con `deploy/linux/dev.sh` o Docker.

## Inbox UX responsive refinement — 2026-12-06

- `apps/panel/web/src/styles/global.css`: la columna de conversaciones ahora
  escala de 336 a 440px con el viewport; filtros pueden reflow y el nombre del
  hilo queda contenido. No se tocaron contratos API ni la carga por cursor de F4.4.
- `apps/panel/web/tests/e2e/visual.spec.ts` cubre la lista a 1280/1440/1920px,
  móvil a 320/390px, filtros, nombres/mensajes largos y scroll contenido de lista
  e historial.
- Reparación solo de fixture en `perf.spec.ts`: el propietario nulo dejaba el
  composer disabled y las métricas U3 no se ejecutaban; ahora el test apunta a
  `PANEL_BASE_URL`, asigna owner `a1` y verifica que el composer esté habilitado.
- Verificación: `cd apps/panel && npm run check` (lint, typecheck, 140/140 Vitest,
  build); suite Playwright completa, 113 passed y 111 skipped en 1m19s. U3 en
  cuatro perfiles desktop: LCP 664/376/844/628ms y CLS 0; headless no emitió
  entrada INP, así que ese valor es solo un lower bound. `git diff --check` limpio.
- Commit local de implementación: `f425814` (`feat(panel): improve responsive inbox layout`) en `feat/inbox-responsive-ux`; no se hizo push.
- Native ASSESS de `f425814`: riesgo medium por `executable_change` en `global.css`; `reviewDue=false` (`under_budget`). El plan conserva self-verification y no requiere captura nativa ni verificador independiente.

## U-A1 — herencia paginada bajo demanda — 2026-12-06

- El resumen de overrides queda al final de `/inbox/assistant`. Su lista abre en
  un diálogo y consulta la primera página solo al abrir; el scroll solicita páginas
  siguientes automáticamente, con botón manual de respaldo y recuperación ante cursor vencido.
- Se conserva el enlace a Contactos y se muestra el conteo como parcial hasta cargar
  todas las páginas; así no se presenta la primera página como el total.
- Verificación: `cd apps/panel && npm run check` (lint, typecheck, 141/141 Vitest,
  build) y `git diff --check`. Después se reconstruyó y recreó solo `panel` con
  Compose (`build panel`, `up -d --no-deps panel`); quedó healthy y el navegador
  confirmó el bundle nuevo, el resumen al final y el diálogo abierto. La API devolvió
  «No hay conversaciones abiertas»; Gateway, Brain y WhatsApp no se reiniciaron.

## Rail de navegación limitado al viewport — 2026-12-06

- `workspace-rail` ya no se estira con la altura del documento: queda sticky con
  alto de viewport y scroll propio si la pantalla no alcanza para todos los botones.
  La navegación móvil conserva su barra fija inferior.
- `visual.spec.ts` añade una regresión con página larga. `npm run check` en
  `apps/panel/` pasó (141/141 Vitest, lint, typecheck y build); el E2E focalizado pasó 1/1.
- Se reconstruyó y recreó solo el contenedor `panel`; quedó healthy. En navegador,
  con documento de 1089 px y viewport de 910 px, el rail midió 910 px; en móvil
  390 × 844, permaneció fijo abajo con alto de 104 px. Sin reiniciar Gateway/Brain.

## Toggle de tema junto a Sistema — 2026-12-06

- `ThemeToggle` comparte el pie del rail con el enlace Sistema: debajo en escritorio
  y en la celda contigua en móvil, sin duplicar el botón.
- Verificación: `npm run check` en `apps/panel/` (141/141 Vitest, lint, typecheck,
  build) y E2E focalizado desktop/móvil (2/2). Se reconstruyó y recreó solo el
  contenedor `panel`, healthy; no se reiniciaron Gateway, Brain ni WhatsApp.

## Formulario de proveedores IA — 2026-12-06

- `Nuevo proveedor` / `Editar proveedor` ahora se presenta como un bloque propio:
  IDs de modelos y clave usan el ancho disponible, timeout y habilitación quedan
  juntos, y la verificación se distingue de la acción principal de guardar.
- La ayuda deja explícito que la prueba de generación hace una llamada real al
  proveedor, pero no guarda ni activa el borrador. No cambió el flujo ni los
  permisos de edición.
- Verificación: `cd apps/panel && npm run check` pasó (lint, tipos, 141/141
  pruebas y build). En navegador, escritorio 1280 × 804 y móvil 390 × 844,
  formulario apilado y sin desbordamiento horizontal. Se reconstruyó y recreó
  solo `panel`; quedó healthy y HTTP 200. Gateway continuó healthy sin reinicio.
  No se hicieron llamadas de prueba reales ni se alteró configuración de proveedor.

## Proveedores IA — jerarquía y densidad visual — 2026-12-06

- Las tarjetas de `/inbox/assistant/providers` ahora separan identidad, posición
  en cascada, habilitación y estado de acceso. Los modelos aparecen en filas
  legibles con badges, fechas y errores; se quitó el estilo de viñetas del navegador.
- Las pruebas de audio quedan en un disclosure nativo cerrado por defecto, para
  que listas grandes no alarguen cada tarjeta; siguen disponibles por modelo al
  expandirlo. Se conserva el selector para elegir qué modelo activar.
- Validación: `cd apps/panel && npm run check` (lint, typecheck, 141/141 Vitest,
  build). En Docker se reconstruyó y recreó solo `panel`; quedó healthy y la ruta
  respondió HTTP 200. Gateway continuó healthy sin reinicio. El navegador confirmó
  estados de cascada, listas sin viñetas, pruebas de audio plegadas y vista móvil
  a 390 px sin desbordamiento horizontal. No se dispararon pruebas reales de
  proveedores ni se modificó su configuración.

## Cascada de proveedores — jerarquía y auditoría compacta — 2026-12-06

- Se compactó el resumen del principal y se agruparon proveedor/modelo y controles
  de orden en tarjetas de paso claras. El contador y las etiquetas distinguen
  principal de reservas; en móvil los campos se apilan sin desbordamiento.
- La auditoría ahora está plegada inicialmente, se consulta al abrir y limita su
  lista visible a 30 filas con scroll interno. El encabezado indica el total
  disponible y los errores de carga ya no parecen una auditoría vacía.
- Validación: `cd apps/panel && npm run check` pasó (lint, typecheck, 142/142
  pruebas y build). El navegador comprobó escritorio 1280 × 804 y móvil 390 × 844,
  sin overflow horizontal; página de 1051 px frente a 2603 px previos. Al abrir la
  auditoría se mostraron 30 de 47 registros en un área desplazable. Solo se
  reconstruyó `panel`, healthy con HTTP 200; Gateway y Brain siguieron healthy,
  sin reiniciarse. No se guardaron cambios en la cascada.

## Etiqueta unificada de cascada en navegación — 2026-12-06

- El acceso a la página de routing ahora se llama «Modelo y Fallback 2» tanto
  cuando está activo como cuando aparece como enlace desde Perfiles o Proveedores.
- Verificación: `cd apps/panel && npm run check` pasó (143/143 pruebas, lint,
  typecheck y build). Se comprobó el cambio entre vistas en una prueba UI.

## Rail móvil — alineación del control de tema — 2026-12-07

- En la barra inferior, `rail-navigation` ya no estira sus celdas: el grid centra
  sus ítems en cada celda y el `ThemeToggle` mantiene 44 × 44 px (la regla base
  de 38 px pisaba la táctil por orden de cascada). Queda centrado bajo la columna
  de Sistema, sin invadir el ítem vecino ni generar overflow.
- Verificación: `cd apps/panel && npm run check` (lint, typecheck, 143/143 Vitest,
  build) y Playwright focalizado de rail/tema/navegación en 390 y 1440 (4/4).
  Medición en navegador con el contenedor reconstruido: toggle 44 px centrado en
  738, 390 y 320 px de ancho, overflow horizontal 0. La prueba axe de `/system`
  sigue fallando por `scrollable-region-focusable` en `.system-log-box`, un bug
  preexistente ajeno a este cambio.

## Zona horaria y fechas de logs Brain — 2026-12-07

- Los logs Brain usan timestamps UTC explícitos; el panel antes mostraba la hora
  literal sin convertirla, mientras Gateway ya la convertía a zona local.
  `systemFormat.ts` ahora parsea UTC y presenta hora/fecha en zona del navegador.
- La vista añade un subtítulo con fecha corta cuando cambia el día local; líneas
  del mismo día no repiten la fecha. Gateway conserva conversión local y también
  recibe encabezados de fecha. Las líneas de continuación sin timestamp se dejan
  sin hora en vez de asignarles el reloj actual.
- Regresión en `SystemPage.test.tsx`: comprueba conversión con timestamps Brain y
  solo dos encabezados para tres logs en dos fechas. Focal 12/12; `cd apps/panel
  && npm run check`: lint/typecheck, 149 pruebas y build; `git diff --check`.
- En el navegador local `America/Santiago`, 100 líneas Brain mostraron 5 grupos
  de fecha sin encabezados repetidos y 25 continuaciones sin hora falsa; SSE quedó
  `En vivo`. Se reconstruyó y recreó solo el contenedor `panel`, healthy; Gateway
  y Brain siguieron healthy sin reinicio.

## Diseño de memoria contextual por contacto — 2026-12-07

- Objetivo del usuario: memoria por contacto en tres capas — ventana actual,
  memoria viva corta y actualizable, y una wiki con los datos importantes de la
  conversación — con una llamada del bot para buscar el dato que le falta.
- **Esta unidad es exclusivamente documental.** No se modificó runtime, esquema
  de datos, contratos en `packages/contracts`, endpoints ni UI. No se conectó
  ningún canal ni proveedor.
- Decisiones del usuario, fijadas en la especificación: ámbito por contacto
  verificado dentro de cada bot/cuenta (sin unir WhatsApp y Telegram ni compartir
  entre bots); wiki persistente hasta limpieza u olvido explícito (excepción
  declarada a la retención del archivo); recuperación solo bajo demanda; y
  primera entrega de diseño, sin implementación.
- Artefactos: [ADR-010](adr/010-memoria-contextual-tres-capas.md) con contexto,
  nueve decisiones, alternativas descartadas y consecuencias;
  [SPEC-MEMORIA-CONTEXTUAL-V1.md](SPEC-MEMORIA-CONTEXTUAL-V1.md) con el modelo de
  las tres capas, contratos conceptuales (`MemoryMaintenanceRequest`,
  `MemoryMaintenanceResult`, `MemorySnapshot`, `MemorySearchRequest`,
  `MemorySearchResult`), presupuestos, ciclo de vida, limpieza/olvido, límites
  de llamada y 20 escenarios de aceptación **futuros** (M-01..M-20), ninguno
  verificado.
- Diseño transversal touching el runtime vigente: la capa 1 reutiliza la
  semántica de `aiContext` probada en F5.7; la búsqueda propuesta es local y de
  solo lectura sobre la memoria derivada del Brain, por lo que no amplía el
  acceso del Brain al SQLite del Gateway ni a canales o shell. La frontera de
  ADR-002 se mantiene. La recuperación inicial es claves estructuradas más
  FTS5/BM25, sin vector DB ni embeddings, que solo se considerarían si una
  evaluación mostrara pérdida de recall.
- Enlaces actualizados: `ARCHITECTURE.md` (resumen inicial y subsection 9.1
  marcada como propuesta no implementada), `ROADMAP.md` (Fase 11 con F11.1..F11.5
  pendientes y sin marcar ninguna como completada).
- Verificación: `git diff --check` limpio; revisión de caracteres de ambos
  documentos sin caracteres inesperados; enlaces relativos comprobados contra
  el árbol del repositorio. No se ejecutaron suites runtime por tratarse de un
  cambio solo documental.
- Siguiente paso exacto: **F11.1** — contratos JSON Schema/OpenAPI de la
  memoria, tablas derivadas con `memoryEpoch` en la DB del Brain, repositorios y
  pruebas de aislamiento entre contactos, bots, canales y conversaciones, con su
  propio commit y evidencia.

## F11.1 — Memoria contextual por contacto: contratos, tablas y repositorios — 2026-12-07

- Objetivo del usuario (continuación del diseño cerrado en la unidad anterior):
  materializar la memoria de tres capas por contacto. Esta unidad entrega el
  cimiento — contratos, tablas, epoch y repositorios — **sin cambiar el
  comportamiento visible**: la memoria contextual todavía no participa en el
  turno de respuesta.
- Decisiones tomadas al implementar, todas ya contenidas en ADR-010 y la spec:
  la memoria contextual comparte la **misma conexión y el mismo archivo**
  `brain/memory.db` del Brain, de modo que el factory reset purga mensajes,
  generaciones y memoria derivada en **una sola transacción** con la misma
  prueba de epoch y el mismo checkpoint WAL; como no hay base nueva, el
  inventario de `factoryReset.js`/`resetInventory.js` y el `.gitignore` no
  cambian.
- El detalle de la purga se reporta en `clearedContext`, campo **nuevo y
  separado** de `cleared`. El recibo que consume el Gateway conserva su forma
  estable (`{messages, generations}`), así que `brainResetReceipt.js` y
  `resetJournal.js` no se tocaron y sus validadores siguen siendo válidos.
- `memoryEpoch` es **monotónico por contacto** (`memory_epochs` con PK
  `(bot_id, contact_id)`), no global: limpiar la memoria de un contacto no
  invalida la de otro. Toda escritura con epoch anterior se rechaza con
  `MEMORY_EPOCH_STALE`.
- La recuperación de F11.1 es de **claves estructuradas** (categoría, clave,
  tokens del valor y del texto de evidencia) con orden determinista, no FTS5 ni
  BM25: eso pertenece a F11.3 y no se añadió infraestructura prematura. Los
  términos se normalizan sin tildes para que "espanol" y "español" sean la misma
  consulta.
- La pertenencia de la fuente se valida con contenido, no solo con el ID: una
  copia reescrita del mensaje se rechaza con `MEMORY_SOURCE_CONTENT_MISMATCH`.
  La supersesión marca el hecho anterior `superseded` sin perder valor ni
  evidencia; la retracción marca `retracted` sin borrar el registro y lo
  retractado no aparece en la búsqueda.
- **Aislamiento corregido durante la verificación.** El primer diseño usaba
  `fact_id` como clave primaria global de `memory_facts` y como clave única del
  recibo de idempotencia. Una prueba nueva (`test_idempotency_key_does_not_leak_between_contacts`)
  destapó que dos contactos que comparten clave se pisaban: el hecho del segundo
  sobrescribía el del primero y el recibo de idempotencia devolvía el resultado
  ajeno. La clave real de un hecho es ahora
  `(bot_id, contact_id, memory_epoch, fact_id)`, el recibo se indexa por
  `(bot_id, contact_id, memory_epoch, idempotency_key)` y la evidencia hereda
  esa clave con clave foránea (`PRAGMA foreign_keys = ON`), de modo que no
  puede quedar huérfana. Como F11.1 no estaba publicada, la base local
  `brain/memory.db` no tenía tablas de contexto y no hizo falta migración de
  datos; el cambio de forma de clave queda registrado aquí porque afecta a
  cualquier base creada entre la primera versión y esta.
- **El `upsert` ya no sobrescribe en silencio.** La revisión detectó que un
  `upsert` sobre un `factId` existente ejecutaba un `ON CONFLICT DO UPDATE` que
  perdía el valor y la evidencia anteriores, contradiciendo la regla de la spec
  §6.2 ("nada se sobrescribe en silencio"). Ahora el `upsert` solo crea y se
  rechaza con `MEMORY_FACT_ALREADY_EXISTS` si el hecho ya existe; corregir exige
  `supersede`, que conserva el valor anterior. Registrado como BUG-101.
- Archivos: `packages/contracts/schema.json` (+20 `$defs`),
  `packages/contracts/openapi.json` (+20 refs), `packages/contracts/generated.d.ts`
  (regenerado), `packages/contracts/tests/contracts.test.js` (+4 pruebas),
  `packages/contracts/tests/types.ts`, `apps/brain/context_memory.py` (nuevo),
  `apps/brain/tests/test_context_memory.py` (nuevo), `apps/brain/memory.py`
  (envoltorios `context_*` y purga atómica), `apps/brain/models.py` (20 modelos),
  `apps/brain/config.py` (3 tunables), `.env.tuning`.
- Verificación: `cd apps/brain && ../../brain/venv/bin/ruff check .` sin
  hallazgos; `pytest tests/ -q` con **137 pruebas en verde**, incluidas las 26
  nuevas de aislamiento (contactos, bots, epoch, idempotencia, evidencia,
  supersesión, retracción, limpieza, olvido, reset con replay, filtro por
  categoría y truncamiento); `cd packages/contracts && npm run check` con 24
  pruebas en verde y sin deriva de `generated.d.ts`; `npm run check` en la raíz
  sin fallos; `cd apps/gateway && npm run check` completo con **677 pruebas en
  verde**.
- Documentación: nueva evidencia [F11.1-MEMORIA-CONTEXTUAL.md](F11.1-MEMORIA-CONTEXTUAL.md);
  `ROADMAP.md` marca F11.1 como hecha y la Fase 11 como "en curso";
  `SPEC-MEMORIA-CONTEXTUAL-V1.md` refleja que F11.1 está implementada y que los
  escenarios M-01..M-20 siguen siendo expectativas; `ADR-010` pasa de
  "propuesta de diseño" a "adoptada"; `ARCHITECTURE.md` §9.1 deja de decir
  "sin implementar".
- Límites registrados: no hay FTS5, no hay expiración de evidencia, no hay
  integración en el turno, `botId` sigue siendo texto libre (el Gateway manda
  el teléfono del administrador) y los escenarios M-01..M-20 no están verificados
  como comportamiento de producto.
- Siguiente paso exacto: activar la memoria en una instalación de prueba
  (`BRAIN_CONTEXT_ENABLED=true` + reiniciar brain), observar `/memory/stats`
  y correr `npm run ops:health` + `npm run ops:backup-drill` en el gateway;
  después, cablear la purga del gateway para emitir
  `POST /memory/expire-evidence` con las fuentes ya no resolubles.

## Plan de modernización M1 — CI completa y cobertura baseline (2026-12-13)

- Plan creado en [PLAN-MODERNIZACION.md](PLAN-MODERNIZACION.md) (M1–M5) tras
  auditar qué prácticas faltaban frente al estado F11. Esta unidad es M1.
- **CI (`.github/workflows/ci.yml`)**: jobs nuevos `docker` (build de gateway/
  brain/stt + artefactos del gateway + smoke `/health` de brain con
  `BRAIN_HOST=0.0.0.0` y perfiles montados, y de STT), `panel-e2e`
  (Playwright con Chromium empaquetado vía `PLAYWRIGHT_CHANNEL=chromium`;
  `playwright.config.ts` acepta ese override además del Chrome del host) y
  `stt` (pytest del contrato HTTP). El job `gateway` lleva `timeout-minutes: 30`
  y su paso de cobertura corre solo en la pata Node 24, no bloqueante
  (`continue-on-error`), porque la instrumentación varía el timing de tests
  con timers reales. El job `brain` mide cobertura con `pytest-cov`.
- **STT**: tests nuevos en `apps/stt/tests/test_stt_server.py` — arrancan el
  servidor real con `STT_CACHE` temporal y tope de 1024 bytes; el modelo es
  perezoso, así que health sin cargar, audio vacío (400) y oversize (413) se
  prueban sin descargar whisper. En local hubo que instalar `python-multipart`
  en el venv del brain (ya está en `apps/stt/requirements.txt` para CI).
- **Fix axe que habría hecho nacer rojo el job E2E**: la caja de logs de
  Sistema era una región desplazable sin acceso por teclado
  (`scrollable-region-focusable`, señalada como preexistente el 2026-12-06).
  Ahora lleva `tabIndex={0}` en `SystemPage.tsx`. Verificado con build fresca
  en preview efímero (puerto 5202; el panel del 5201 no se tocó): proyecto
  `1440-light` de `accessibility.spec.ts` 7/7 con `PLAYWRIGHT_CHANNEL=chromium`.
  Sin el fix reproducía el fallo contra el servidor local en marcha.
- **BUG-102 (tests)**: la primera corrida de cobertura del gateway se colgó
  (~23 min, 0 % CPU) en `adminPairing.test.js`. Causas: `readSse` solo miraba
  el reloj al entrar un chunk (`reader.read()` sin deadline efectivo si el
  evento no llegaba) y las ventanas QR de prueba eran de 60 ms, menos que el
  render lentificado por la instrumentación. Corregido el helper (carrera
  contra el deadline + cancelación) y subidas las ventanas a 1000 ms con
  esperas de 10 s. El fichero pasa de ~90 s colgado a 3,8 s verde bajo
  cobertura; sin cobertura sigue 17/17. Solo cambian tests, no el runtime.
- **Verificación**: gateway con cobertura **688/688** (exit 0), baseline
  **87,00 % líneas / 76,49 % ramas / 83,81 % funciones** (`all files` incluye
  los tests; detalle por fichero en el log de CI); brain **155/155** con
  `--cov` = **86 %** (4905 líneas); STT 3/3; docker: las tres imágenes
  construyen, artefactos del gateway presentes y `/health` de brain y STT
  responden en contenedor; panel typecheck limpio y `SystemPage.test.tsx`
  12/12; YAML de CI validado (6 jobs).
- **Límites**: en local se ejecutaron los mismos comandos que en CI y el E2E
  completo (7 proyectos) no se corrió entero en local: se verificó un proyecto
  con Chromium empaquetado, que es el cambio de canal. La confirmación en
  GitHub llegó después (sección siguiente).

## Confirmación de M1 en GitHub (2026-12-13)

- Push de `493b0f4`; la CI no corre en push (solo PR/dispatch, diseño BUG-068),
  así que se lanzó `workflow_dispatch` sobre `main`: corrida **#278** =
  7/8 success (Contracts ×2, Gateway ×2, Brain, STT, Docker), con único fallo
  en Panel E2E: `Timed out waiting 120000ms from config.webServer` sin ejecutar
  ningún test. Causa: `vite preview` enlazaba a `localhost` (en el runner,
  IPv6) mientras Playwright sondeaba `127.0.0.1:5201`.
- Fix `008b8d7`: `--host 127.0.0.1` explícito en el `webServer` de
  `playwright.config.ts`, timeout a 180 s y salida del servidor visible
  (`stdout/stderr: 'pipe'`). Verificado en local con preview IPv4 explícito.
- Nueva corrida **#279 (49169137396): 8/8 success**, incluido Panel E2E con
  Chromium empaquetado. M1 queda confirmada fuera del entorno local.
- Observación del operador: corrían en paralelo #279 (manual en `main`) y
  #280 (dispatch de Release Please en su rama) para el mismo commit, porque el
  grupo de concurrencia se claveaba por `github.ref`. Fix `2d57dbe`: los
  eventos `pull_request` mantienen grupo por PR y todo `workflow_dispatch`
  comparte el grupo `ci-dispatch` con cancelación del anterior. Las corridas
  ya iniciadas con la definición anterior no se ven afectadas.
- Siguiente punto exacto: **M2** (Dependabot, pines por SHA/digest y lock de
  Python del brain con `uv`).

## M2 — Cadena de suministro reproducible (2026-12-13)

- **Dependabot** (`.github/dependabot.yml`): semanal en lunes; npm en raíz,
  gateway y panel, `uv` en `apps/brain`, `pip` en `apps/stt`,
  `github-actions` y `docker` en `deploy/docker`. Minor/patch agrupados por
  ecosistema; las majors quedan como PRs individuales. YAML validado (7
  ecosistemas). La cabecera del fichero documenta que un PR del ecosistema
  `uv` exige regenerar los `requirements*.txt` exportados en la misma rama.
- **Pines**: actions fijadas por SHA con comentario de versión (checkout v4
  `11d5960`, setup-node v4 `49933ea`, setup-python v5 `a26af69`,
  release-please-action v4 `5c625bf`, github-script v7 `f28e40c`) — se fijan
  las versiones en uso, sin mezclar la subida de major (checkout ya va por v7;
  eso queda para una PR de Dependabot con su propia verificación). Imágenes
  base por digest: `python:3.12-slim@sha256:5b5fe80…` (brain y stt) y
  `node:22-bookworm-slim@sha256:bb1bfa8…` (gateway ×3).
- **Brain con uv**: `pyproject.toml` (proyecto de scripts, `package = false`;
  dependencias con los mismos rangos que el antiguo requirements) y
  `uv.lock` (46 paquetes resueltos). `requirements.txt` (36 paquetes) y
  `requirements-dev.txt` (45) son ahora exportaciones `uv export --frozen`
  con hashes — Docker, el launcher Linux y Windows las consumen igual que
  antes; `requirements-termux.txt` no se toca. AGENTS.md y README lo reflejan.
  La CI del brain instala `uv==0.12.19` (fijo), corre `uv lock --check` y
  verifica por `diff` (ignorando la cabecera) que ambas exportaciones están
  al día antes de instalar con pip; la caché de pip pasa a clavearse con
  `uv.lock`.
- **Verificación**: `uv lock --check` y el diff de exportaciones en local OK
  (los mismos comandos de CI); venv nuevo (`python3.12 -m venv`) con
  `pip install -r apps/brain/requirements-dev.txt` desde cero: ruff limpio y
  41 tests (test_context_memory + test_memory) en verde con las versiones del
  lock (fastapi 0.168.0); build Docker del brain reconstruido con el
  requirements hasheado — la imagen importa google.genai/httpx2 y su fastapi
  es 0.168.0; build de STT con digest correcto. El venv efímero de la prueba
  vive en `/tmp/opencode` y no toca `brain/venv`.
- **Límites**: la suite completa del brain con las versiones del lock la corre
  CI (aquí se verificó una muestra representativa + ruff en venv nuevo). Los
  PRs de Dependabot se verán en la primera ventana semanal tras pushear; un PR
  del ecosistema `uv` necesitará el commit de regeneración de exportaciones
  descrito en `dependabot.yml` para pasar el job del brain.
- Siguiente punto exacto: **M3** (calidad bloqueante progresiva y DX local:
  knip/complejidad como gate, pre-commit único, EditorConfig/Prettier).

## Confirmación de M2 en GitHub y límite de PRs de Dependabot (2026-12-13)

- Push de `676a055` y dispatch manual de CI sobre `main`: la corrida quedó
  **cancelled** a mitad (Contracts y STT ya en verde) porque, ~1 min tras el
  push, Release Please disparó su CI sobre su rama y el grupo compartido
  `ci-dispatch` canceló la manual. Lección registrada en el plan: tras un
  push no se lanza dispatch manual inmediato; verifica la corrida de la rama
  de release.
- Esa corrida de la rama de release (**#282**) terminó **8/8 success**
  (incluidos Brain con los pasos de `uv` y Docker con digest): M2 confirmada
  en GitHub. Un primer intento de vigilarla con `gh run watch` murió por un
  timeout de la herramienta de shell (120 s), no por la corrida.
- Dependabot hizo su primera pasada al pushear la configuración y abrió
  varias PRs a la vez (docker #45, npm #46, typescript #47 y más, cada una
  con su CI por PR). A petición del operador se añadió
  `open-pull-requests-limit` por ecosistema en `dependabot.yml` (3 en npm
  raíz/gateway/panel y uv; 2 en pip, github-actions y docker); no cierra las
  PRs ya abiertas — eso se decide PR a PR.
- Siguiente punto exacto: **M3**.

## M3 — Calidad bloqueante progresiva y DX local (2026-12-13)

- **Gates con presupuesto** (bloqueantes en el job `contracts` de CI vía
  `npm run check:deadcode` / `npm run check:complexity`):
  `scripts/check-knip-baseline.js` compara knip contra `knip-baseline.json`
  (ficheros muertos 0, exports 68, tipos 42, dependencias/dev/unresolved/
  duplicados 0, binarios 1 —el `playwright` referenciado desde el YAML de CI)
  y `scripts/check-complexity-baseline.js` compara el máximo por fichero de
  la regla `complexity` de ESLint contra `complexity-baseline.json` (umbral
  40; 13 ficheros con presupuesto, de 46 en `stateService.js` a 270 en
  `sessionApiConversations.js`). Probados en positivo (OK) y en negativo
  (tope bajado a mano => exit 1 con el detalle), con restauración posterior.
  Los topes solo bajan al limpiar/refactorizar; subirlos exige documentarlo.
- **pre-commit** (`.pre-commit-config.yaml`): higiene (trailing-whitespace,
  end-of-file, check-yaml/json, merge-conflict, private-key de
  pre-commit-hooks v6.0.0), `ruff` check del brain (rev v0.17.7, la del
  lock), eslint de gateway y panel sobre los ficheros staged (binarios
  locales de cada app), typecheck del gateway y `prettier --check` en
  json/yaml. **Sin `ruff-format`**: reformatearía 29 ficheros del brain (hay
  4 ya formateados) — queda como unidad aparte si se quiere. Verificado con
  `uvx pre-commit run --files ...`: hooks en verde sobre ficheros reales (el
  fixer de espacios corrigió `apps/brain/main.py` y
  `apps/gateway/services/pipeline.js`, solo espacios finales) y en negativo
  con ficheros temporales (JS con error de sintaxis cazado por eslint y
  Python con import sin uso cazado por ruff; temporales borrados). El filtro
  `types:` de prettier no casó; se usa regex de extensión.
- **EditorConfig/Prettier**: `.editorconfig` por zonas (gateway JS y Python
  a 4, panel web y config a 2, LF + newline final); `.prettierrc.json`
  (semi, comillas simples, trailingComma all, ancho 120) y prettier como
  devDependency raíz (lock actualizado). Alcance inicial del hook: solo
  json/yaml (verificado limpio en package.jsons, workflows y tsconfigs tras
  formatear `dependabot.yml`, que era el único sucio); el JS del gateway
  conserva su estilo actual y ESLint sigue siendo su puerta.
- AGENTS.md: instalación de hooks documentada en Setup. La CI no cambia sus
  gates existentes: repite lint/typecheck como verificación (el hook local
  se puede saltar con `--no-verify`, la CI no).
- Siguiente punto exacto: **M4** (U4b en `internalBus.js`, `checkJs: true`
  por dominio empezando por `services/conversations/`, retirada del panel
  legacy cuando `/inbox` sea default).

## M4 — U4b y @ts-check en conversations (2026-12-13)

- **U4b (`49253eb`)**: `internalBus.js` (1057→~200 líneas) queda como
  transporte (servidor, firma, lifecycle, wiring de sessionApi) y re-exporta
  la misma superficie. La máquina de estado sale a
  `internalBusPairing.js` (`createPairingBus`): socket activo, ventana QR y
  TTLs, pairing por código (request/in-progress), rate-limit de refresh,
  `handleConnectionUpdate` con guardas de generación/secuencia, setters
  inyectados por el gateway, reset/restart de sesión y `notifyAdmin` (adapter
  de Telegram inyectado de forma perezosa para no crear ciclo con `index.js`).
  `routeApi` sale a `internalBusRoutes.js` (`createLegacyRouter`): delega
  `/qr`, `/pairing`, `/qr/refresh` y `/pairing/status` en el pairing y
  resuelve rutas de telegram/contactos/perfiles con el store de U4a. La
  extracción fue mecánica (rangos de líneas + reemplazos contados) y las
  únicas diferencias son referencias a `deps.*` y los accesos vía pairing.
  Tests focalizados (adminPairing, internalBus*, telegram, panelBoundary,
  systemdRestartE2E, perfiles): 123/123. Presupuesto de complejidad
  actualizado: `internalBus.js` sale del baseline (máx. 0) y entra
  `internalBusRoutes.js` con 72.
- **`@ts-check` en `services/conversations/` (`0dcc08d`)**: los 25 módulos
  salvo `worker.js` pasan a chequeo. Correcciones: JSDoc `any` en parámetros
  inyectados (RPC del índice, factories de pumps/stores), anotación de
  timers/flags inferidos como `null`, casts en errores `catch` desconocidos
  y en uniones de contenido sin `caption`. `jsconfig.json` sube la lib a
  ES2024 (`isWellFormed`, disponible desde Node 21). Typecheck del gateway
  limpio; tests focalizados de captura/dispatch/adjuntos/control 91/91.
- **Verificación completa**: `cd apps/gateway && npm run check` exit 0
  (lint, typecheck, panel y **688/688** gateway); `check:complexity`,
  `check:deadcode` y `check:dup` (1,06 % duplicación) en verde.
- **Diferido con condición** (no olvidado): `@ts-check` en `worker.js`
  (dispatch central, 1835 líneas) y en el servidor JS del panel como unidades
  propias; retirar el panel legacy exige `/inbox` por defecto y aceptar el
  inventario F7.6 (aún hay funciones solo-legacy); migrar los JSON restantes
  a SQLite exige cortes con evidencia tipo F5 por fichero.
- Siguiente punto exacto: **M5** (publicación de imágenes GHCR con SBOM,
  métricas exportables, webhook de alerta configurado,
  CODEOWNERS/SECURITY.md y protección de `main`).

## M5 — Operación y gobernanza (2026-12-13)

- **Métricas Prometheus**: `GET /metrics` en el status server
  (`formatPrometheus` exportado): `sdkbot_up`, uptime, memoria RSS/heap,
  contactos por estado, canal up/reintentos, mensajes enviados, llamadas al
  brain, recibidos del runtime, cola y broadcasts — solo numéricos y
  etiquetas de enum cerrado, misma política de privacidad que `/status`.
  Test nuevo en `statusServer.test.js` (7/7); typecheck y eslint limpios.
- **Publicación GHCR**: `.github/workflows/release-images.yml` (dispatch con
  input `tag`, checkout del ref del tag) publica
  `ghcr.io/zer0x25/sdk-bot-{gateway,brain,stt}` con tags `vX.Y.Z`, `X.Y.Z` y
  `latest`, SBOM + provenance de BuildKit. Se dispara desde
  `release-please.yml` cuando `releases_created == 'true'` (script que lee
  el tag de la última release y despacha con ese input), porque los eventos
  creados con `GITHUB_TOKEN` no disparan otros workflows. Actions de Docker
  fijadas por SHA. **Sin una corrida real de publicación**: se verificará
  con la primera release posterior a este cambio (o un dispatch manual con
  un tag ya publicado, si se quiere probar antes).
- **Gate Trivy**: paso en el job Docker de CI y antes de publicar en el
  workflow de imágenes; severidad CRITICAL+HIGH, `ignore-unfixed` y
  `exit-code 1`. Para que fuera verde sin trampas: `apt upgrade` en las
  etapas runtime de brain/stt/gateway (los FIXED de Debian no están aún en
  la imagen base), bump en STT de `python-multipart` 0.0.20→0.0.34 y
  `fastapi` 0.115.6→0.168.0 (resuelve starlette), y `.trivyignore` con los
  34 CVE de las librerías empaquetadas en la imagen base de Node (npm/
  Corepack bundled, no dependencias propias) con revisión atada al digest.
  Verificado en local escaneando las tres imágenes reconstruidas con el
  mismo comando: exit 0 en las tres; smoke de STT (salud con los nuevos
  pins) y de artefactos del gateway OK.
- **Gobernanza**: `.github/CODEOWNERS` (mantenedor único, sin review
  obligatoria porque el autor no puede aprobar su PR) y `SECURITY.md`
  (canal privado de GitHub, solo `main` soportada, sin inventar emails).
  Protección de `main` aplicada vía API de GitHub: checks requeridos con
  `strict: true` para los 8 jobs de CI, sin allow-force-pushes ni deletions,
  `enforce_admins: false` (el flujo directo del mantenedor no se bloquea;
  los merges por PR de Release Please/Dependabot sí exigen CI verde y rama
  al día). Checklist por plataforma en `docs/VALIDACION-PLATAFORMAS.md`
  con registro de evidencia; Linux es la única con evidencia continua y
  Termux/Windows quedan «pendiente» hasta ejecutarlos.
- **Webhook de backup**: el mecanismo ya existía en `deploy/backup`
  (`BACKUP_ALERT_WEBHOOK`); configurarlo en el despliegue real requiere la
  URL que decida el operador (p. ej. un ping de healthchecks o un webhook
  propio). No se inventa un destino: el health-check sigue avisando cuando
  no está configurado y el runbook F8.3 lo documenta.
- Siguiente punto exacto: ninguno del plan; próximos frentes abiertos son
  los diferidos de M4 (`worker.js` @ts-check, panel legacy, JSON→SQLite) y
  la primera publicación real de imágenes con la próxima release.

## Revisión de PRs abiertas y release v0.8.0 (2026-12-14)

- **M3–M5 mergeadas vía PR #57** (merge commit `a79eb7b`, 8/8 checks). En CI
  se cazó un export sobrante (`formatPrometheus`, presupuesto knip) retirado
  en `dc79431` en vez de subir el baseline.
- **Dependabot mergeadas**: #47 TypeScript 7, #48 jscpd 5.4.3, #49 Baileys
  7.2 + pino (con PR propia #60 que adapta el fixture BUG-037 a la validación
  de hosts de Baileys 7.2: URL WA + Agent con connect en claro al servidor
  local), #50 knip 6.55 (con fix del parser del baseline para el JSON de
  knip 6 y re-baseline 67/10/0), #53 panel minor/patch, #54 jest-dom 8 y #55
  jsdom 31 (rebase manuales con lock regenerado; Dependabot no responde a
  rebase tras `update-branch`), #58 actions checkout/setup-node/setup-python
  (v7), #59 pins STT (faster-whisper 1.2.1, ctranslate2 4.9.2, uvicorn
  0.56, requests 2.34.2), #63 undici 7.30.5.
- **Cerradas con motivo en la PR**: #45/#62 Docker (saltos Python 3.13/Node
  26 sin matriz ni validación; migración aparte), #51 undici 8 (el fetch
  interno de Node 22/24 rechaza dispatchers de undici externo:
  `UND_ERR_INVALID_ARG`, reproducido en Docker; `ignore: undici >=8` en
  Dependabot vía #61), #56 tenacity 9.2.1 (google-genai 3.9.0 exige
  `tenacity<9.2.0`; solo tocaba exports sin `uv.lock`).
- **Release v0.8.0 publicada**: PR #43 mergeada con 8/8 checks **sin bypass**
  tras corregir el flujo (#64): se quitó el `paths-ignore` de CI y el
  dispatch de Release Please, porque los checks por `workflow_dispatch` no
  cuentan para la protección strict en el rollup de la PR. La CI de la PR de
  release queda en `action_required` (push del bot con `GITHUB_TOKEN`) y hay
  que aprobarla una vez por actualización (API de aprobación o UI); con un
  PAT `RELEASE_PLEASE_TOKEN` no haría falta. Al mergear se creó el tag
  v0.8.0 y se disparó la primera publicación GHCR real (run 49190073649,
  success): `ghcr.io/zer0x25/sdk-bot-{gateway,brain,stt}:v0.8.0` existen y
  son inspeccionables. Esas imágenes no incluyen #63 (mergeada después).
- Flake observado una vez en CI (teardown de test de reset,
  `ENOTEMPTY` en `/tmp`); verde al re-ejecutar. Sin cambios de producto por
  él; se vigila.
- Sin PRs abiertas tras esta revisión. Siguiente punto exacto: ninguno
  bloqueante; quedan los diferidos de M4 y, si se quiere, la migración de
  runtimes (Node 26/Python 3.13) como unidad propia con matriz ampliada.

## `@ts-check` en `worker.js` (2026-12-14)

- Antes de la unidad: rebuild Docker local y revisión de la app en marcha
  (stack `docker` recreado con las imágenes actuales de `main`: los 4
  contenedores healthy, gateway `ready:true`, WhatsApp `open` sin re-pairing,
  `/metrics` 200, panel e inbox 200, 0 errores en logs; Baileys 7.2.0 y
  undici 7.30.5 dentro de la imagen del gateway). Las imágenes GHCR `v0.8.0`
  no cambian; son las de la release.
- **Unidad**: `// @ts-check` en `apps/gateway/services/conversations/worker.js`
  (1835 líneas), cerrando la mitad de gateway del diferido (a) de M4. 13
  errores iniciales, todos en categorías ya resueltas en el slice de
  conversations: `previousInBatch` inferido como `null` (anotado
  `bigint | null`), `metadata` de `legacyResumeRouting` sin los opcionales
  `phoneNumber`/`lid` (JSDoc con índice `[key: string]: unknown`), dos
  `error.code` sobre el `unknown` del catch (cast como en `attachments.js`) y
  `parentPort` posiblemente nulo en el handler (guard de arranque «requires a
  parent port» + alias `const parentPort = receivedPort` para que el
  narrowing alcance el closure; sin cambio de comportamiento en workers
  válidos). Diff final: 8 inserciones, 3 borrados, todo anotaciones/casts.
- **Verificación**: `npm run typecheck` limpio; `eslint` sobre el fichero solo
  con las 4 warnings de complejidad preexistentes; `cd apps/gateway &&
  npm run check` exit 0 (lint, typecheck, panel y **689/689** gateway).
- Queda diferido el `@ts-check` del servidor JS del panel (`apps/panel/index.js`,
  `proxy.js`, `webApp.js`) como unidad propia; los diferidos (b) panel legacy
  y (c) JSON→SQLite no cambian.
- Siguiente punto exacto: `@ts-check` del servidor JS del panel (segunda
  mitad del diferido (a) de M4) o paridad F7.6/panel legacy, a decisión del
  operador.

## `@ts-check` en el servidor JS del panel (2026-12-14)

- **Hallazgo**: `index.js`, `proxy.js`, `webApp.js` e `identity.js` ya llevaban
  `// @ts-check`, pero `apps/panel/package.json` solo ejecutaba
  `tsc -p web/tsconfig.json` (React): el chequeo del servidor no corría ni en
  local ni en CI. No era que faltaran anotaciones; faltaba cablear.
- **Unidad**: nuevo `apps/panel/tsconfig.server.json` calcado del jsconfig del
  gateway (`checkJs: false` con opt-in por fichero, `strictNullChecks: true`,
  `noImplicitAny: false`, tipos de node, `maxNodeModuleJsDepth: 0`), con los 4
  ficheros del servidor en `include`; el script `typecheck` del panel corre
  ahora web + servidor, y `panel:check` del gateway lo hereda sin tocar
  workflows. Primera pasada: **0 errores**; verificado con sonda (error
  deliberado detectado por tsc y revertido) y con `--listFilesOnly` (los 4
  ficheros están en el programa). Sin cambios de código.
- **Verificación**: `cd apps/panel && npm run check` exit 0 (lint, ambos
  typechecks, vitest y build); `cd apps/gateway && npm run check` exit 0
  (689/689). Prettier sin cambios sobre `package.json`/`tsconfig.server.json`.
- Con esto el diferido (a) de M4 queda cerrado en sus dos mitades (worker.js
  en la unidad anterior). Siguiente punto exacto: paridad F7.6/panel legacy
  (recomendado), JSON→SQLite por fichero, o migración de runtimes.

## Migración de runtimes Node 26/Python 3.13 — pasos A+B (2026-12-14)

- **Paso A (PR #69, mergeada)**: matrices de CI ampliadas —contracts y
  gateway suman Node `26`; brain y STT estrenan matriz Python `3.12`/`3.13`—
  y protección de `main` actualizada vía API a **12 contextos** requeridos
  antes del merge (los jobs brain/stt ahora reportan con sufijo de matriz).
  Preflight: check completo del gateway bajo Node 26.13.0 en local 689/689;
  `pip install --require-hashes` de brain y STT limpio en `python:3.13-slim`;
  los 3 fallos de la suite del brain en contenedor eran artefactos (sin node
  para el test de reset, `chmod 0000` ineficaz como root). Las 12 patas en
  verde a la primera, incluidas las nuevas.
- **Paso B**: bases Docker a `node:26-bookworm-slim` (v26.15.0, las 3 etapas
  del gateway) y `python:3.13-slim` (3.13.18) en brain/stt, con digest. El
  gate Trivy marcó en las imágenes Python 3.13 cinco HIGH de librerías
  **vendored del pip de la base** (`pip/_vendor/msgpack` 1.1.2,
  `urllib3` 2.7.0 y el `setuptools==70.3.0` del `vendor.txt` de pip), no
  dependencias de la app. Arreglo sin ignorar nada: desinstalar
  pip/setuptools tras `pip install` en ambos Dockerfile y borrar
  `ensurepip` (el runtime no los usa; verificado con import de la app FastAPI
  y de faster-whisper/ctranslate2 ya sin pip). Resultado: Trivy exit 0 en las
  tres imágenes; la del gateway en Node 26 sigue cubierta por la lista de
  `.trivyignore` (cabecera revisada en el nuevo digest).
- **Hallazgo (no de la migración)**: la transcripción STT en vivo falla con
  `open() got an unexpected keyword argument 'metadata_errors'` — idéntico en
  la imagen de producción actual (Python 3.12) y en la nueva (3.13).
  faster-whisper 1.2.1 (bump #59) pasa ese kwarg a `av.open` y av 19.1.0 ya no
  lo acepta: las transcripciones están rotas desde #59 (el gateway descarta el
  audio con aviso). Registrado como **BUG-103**; fix en su propia unidad
  (pin de `av` compatible + regresión con `decode_audio` real + smoke 200).
- Siguiente punto exacto: merge del paso B, rebuild en vivo del stack local
  con Node 26 y revisión (WhatsApp/Baileys y worker SQLite en el runtime
  nuevo); después, fix BUG-103 y desbloqueo de undici ≥8 en Dependabot.

## Fix BUG-103 — pin de `av` para STT (2026-12-14)

- **Diagnóstico**: faster-whisper es todavía 1.2.1 en PyPI y declara
  `av>=11` sin techo; su `audio.py:46` llama
  `av.open(..., metadata_errors="ignore")`. Probado en contenedor:
  av 18.0.0 acepta el kwarg (CPython 3.12 y 3.13) y av 19.1.0 lo rechaza — el
  corte está en la serie 19. La imagen llevaba av 19.1.0 resuelto en silencio.
- **Fix** (`15b97b2`): pin exacto `av==18.0.0` en `apps/stt/requirements.txt`
  con comentario (reevaluar al subir faster-whisper: es upstream quien debe
  dejar de pasar el kwarg o acotar `av<19`).
- **Regresión**: `apps/stt/tests/test_decode_audio.py` genera un wav (tono
  440 Hz, 0,5 s) y ejerce `faster_whisper.audio.decode_audio` sin cargar el
  modelo. En venv Python 3.13: pasa con el pin, **falla** forzando
  `av==19.1.0`, y la suite STT completa queda 4/4. Ruff limpio sobre el test.
- Pendiente al cerrar esta entrada: smoke de transcripción real (200) contra
  la imagen STT reconstruida y el servicio `stt` del stack local recreado;
  su evidencia se suma al cierre de la PR. Siguiente punto tras eso:
  decisión sobre undici ≥8 (exige soltar Node 22/24 en el gateway o quedarse
  en 7.30.5).

## Undici 8 y gateway solo Node 26 (2026-12-14)

- **Decisión del operador**: subir undici a 8.14.1 soltando Node 22/24 en el
  gateway. El runtime Docker ya era Node 26 (paso B) y el fetch interno de
  Node 26 acepta el dispatcher externo de undici 8 (reproducido en mínimo
  fuera de CI); en 22/24 lo rechaza con `UND_ERR_INVALID_ARG` (PR #51).
- **Cambios**: pin exacto `undici 8.14.1` en `apps/gateway` (estilo del
  fichero) + `engines.node >=26` en su `package.json`; retirado el
  `ignore: undici >=8` de Dependabot; matriz del job gateway a solo `26`
  (suite normal siempre; cobertura baseline, no bloqueante, reubicada a esa
  pata); `setup-node` de brain (test de reset) y panel-e2e a `26`. Contratos
  no cambia (sigue 22.13.0/24/26: no usa undici). Protección de `main`
  actualizada vía API a 10 contextos (fuera Gateway 22.22.2 y 24) junto a
  esta PR, antes de mergearla.
- **Mínimos documentados**: README raíz (gateway/panel Node 26, contratos
  >=22.13), AGENTS (el spike queda como prueba del suelo `node:sqlite`
  >=22.13 y la línea de CI describe las matrices reales) y Termux
  (`setup-termux.sh` exige >=26; su README pide verificar `node --version`
  en el dispositivo porque `nodejs-lts` debe resolver 26+; la validación en
  dispositivo sigue pendiente, sin cambios en esa evidencia).
- **Verificación local (Node 26.13.0)**: `npm run spike:sqlite` OK;
  `cd apps/gateway && npm run check` exit 0, **689/689**, incluido BUG-037
  (Baileys real contra HTTP local con dispatcher de undici 8). YAML de
  workflows/dependabot parseado, `bash -n` del instalador de Termux y
  Prettier sobre json/yaml sin cambios. Nota: el `README.md` raíz ya no era
  Prettier-limpio en HEAD; no se ha reformateado (fuera de alcance).
- Siguiente punto exacto: merge de esta PR, rebuild en vivo de
  gateway/panel con undici 8 y revisión (WhatsApp en Node 26 ya verificado
  en el paso B; aquí se re-verifica con el dispatcher nuevo). Después:
  paridad F7.6/panel legacy o JSON→SQLite, a decisión del operador.

## Flake de teardown del test de reset (BUG-104, 2026-12-14)

- **Síntoma**: el check Gateway de la PR #77 (Dependabot `av 18.1.1`) falló
  con `ENOTEMPTY, Directory not empty: '/tmp/sdkbot-test-*'` en
  `handler reset cancels pending messages and waits for active AI and
  detached enrichment`. Es la segunda aparición del mismo flake (ya anotada
  en la revisión M1); ambas en CI, ninguna reproducible en local.
- **Causa**: el test avanza los timers mockeados y dispara el guardado
  diferido de `services/db.js`, que lanza `writeFile`/`rename` asíncronos.
  El teardown (`t.after` → `rmSync` recursivo) borra el directorio temporal
  mientras el `.tmp` está en vuelo; sin `maxRetries`, `rmSync` no reintenta
  `ENOTEMPTY` y el test falla. No hay impacto de producto: solo señal de CI
  y PRs bloqueadas por un check rojo ajeno.
- **Fix (solo tests)**: `maxRetries: 5, retryDelay: 100` en el borrado de
  `tests/helpers/tmpPaths.js` y `tests/helpers/tmpQueue.js` y en los
  teardowns locales de `db.test.js`, `broadcastService.test.js` y
  `presenceTracker.test.js` (mismo patrón que `scripts/sqlite-spike.js`).
- **Verificación**: `messageHandlerReset.test.js` 25/25 ejecuciones
  encadenadas sin fallo; `db.test.js`, `broadcastService.test.js` y
  `presenceTracker.test.js` verdes; eslint de los ficheros tocados limpio y
  `npm run check` del Gateway completo en verde. BUG-104 cerrado en
  `docs/BACKLOG.md` con esta evidencia.
- **Pendiente inmediato**: mergear esta PR y re-ejecutar el check fallido de
  la PR #77; después, mergear #77 si CI queda verde.
- **Cierre (2026-12-14)**: PR #78 mergeada con 10/10. La rama de #77 se
  actualizó sobre `main` con el fix, su CI pasó 10/10 y #77 se mergeó
  (`av 18.1.1`, dentro del rango <19 permitido). STT en vivo reconstruido:
  `av 18.1.1`, healthy y transcripción interna 200. Sin PRs abiertas.

## Diagnóstico restante en Sistema (F7.6.1, 2026-12-14)

- **Unidad**: mover a Sistema, en solo lectura, los detalles del Dashboard
  legacy que F7.6 dejó pendientes para poder retirar `/`. Elección del
  operador sobre las opciones de continuidad.
- **Cambios de UI**: Canales gana «Admin WA» (vinculado/—); Brain gana su
  uptime; nueva tarjeta «Memoria del Brain» (mensajes, chats, tamaño de DB);
  nueva tarjeta «Contactos» (agenda, permitidos, ignorados, handoff, neutros);
  nueva tarjeta «Broadcast» (estado, pendientes, enviando, entrega incierta,
  total, límite diario); nueva tarjeta «Cola» (pendientes/máximo y edad del
  más antiguo, con `formatAge`). La tarjeta de automatización se separa en
  «Bot y automatización».
- **Sin backend ni contratos**: todo sale del `/status` legacy ya consumido por
  Sistema; no se añadieron rutas, DTOs ni mutaciones. La vista sigue exigiendo
  `admin:write` y no expone identidades ni texto. `/status` solo publica
  `adminLinked` (booleano); el panel legacy tampoco mostraba número/LID.
- **Verificación**: `SystemPage.test.tsx` 13/13 (nuevo caso con snapshot de
  `/status` ampliado), `npm run typecheck` del panel y suite del panel verdes;
  `npm run check` del Gateway completo en verde: Panel 150/150 (17 ficheros),
  build Vite y Gateway 689/689.
- **Paridad**: tras esta unidad, los únicos bloqueos documentados para retirar
  `/` son la búsqueda por teléfono/LID con contactos legacy sin conversación y
  la decisión formal sobre el botón/endpoint de prueba de Telegram.
- **Verificación en vivo (2026-12-14)**: imagen del panel reconstruida en el
  stack Docker local (`/inbox/system` 200, panel healthy, 0 errores en logs) y
  comprobación en navegador real: las 8 tarjetas renderizan datos del `/status`
  vivo — Admin WA vinculado, Brain 2 h 30 min, memoria 22 mensajes / 2 chats /
  164 KB, 721 contactos (1 permitido, 720 neutros), broadcast desactivado con
  límite diario 2 y cola 0/50 sin elemento antiguo (—). Pestaña cerrada tras
  la comprobación; sin mutaciones.

## Búsqueda por teléfono/LID en Contactos (F7.6.2, 2026-12-14)

- **Unidad**: cerrar la búsqueda por identidad que F7.6 dejó pendiente para
  retirar `/`, sin tocar contratos ni añadir rutas. Elección del operador tras
  completar el diagnóstico de Sistema.
- **Backend**: `GET /v1/conversations?search=` compara el nombre visible,
  `contactPhone`, `identityFallback` y, solo en WhatsApp sin revisión, las
  identidades archivadas exactas de teléfono/LID. Las identidades usadas solo
  para comparar no se añaden al DTO. La consulta acepta teléfonos con formato
  (`+56 9 ...`) comparando también solo sus dígitos; sigue sin buscar en el
  texto de los mensajes.
- **UI**: el buscador de Contactos anuncia «nombre, teléfono o LID» y las filas
  sin nombre usan `contactDisplayLabel`, la misma etiqueta que Bandeja
  (`teléfono` o `LID · dígitos`). No se añadieron mutaciones ni permisos: se
  conserva `conversations:read` y la edición por `controlVersion`.
- **Pruebas**: `conversationArchive.test.js` 22/22 con un caso firmado que
  verifica búsqueda por nombre, teléfono, teléfono formateado y LID, ausencia de
  JIDs en la respuesta y que el texto de mensajes no participa.
  `ContactsPage.test.tsx` 4/4 con la consulta enviada y la etiqueta `LID · ...`.
- **Check completo**: `npm run check` del Gateway en verde: Panel 151/151
  (17 ficheros), lint, typecheck React/servidor, build Vite y Gateway 690/690.
- **Verificación en vivo (2026-12-14)**: imágenes de gateway y panel
  reconstruidas en el stack Docker local; WhatsApp `open`, ambos contenedores
  healthy, `/inbox/contacts` 200 y 0 errores en logs. Sobre 5 conversaciones
  reales: buscar el teléfono filtró a una sola fila; el teléfono formateado
  `+56 9 ...` devolvió la misma fila; buscar el LID mostró `LID · ...`; los JID
  crudos (`@s.whatsapp.net`/`@lid`) devolvieron 0. Pestaña cerrada y sin
  mutaciones.
- **Límite**: los contactos de la agenda legacy sin conversación siguen fuera de
  React; no se añadió endpoint de agenda ni edición de contactos no archivados.
  Es el único bloqueo funcional de Contactos para retirar `/`.

## Directorio de agenda en React (F7.6.3, 2026-12-14)

- **Unidad**: lectura de los contactos legacy sin conversación en el panel
  nuevo. Decisión del operador: lectura con `conversations:read` (solo dígitos
  visibles) y edición posterior con provisión de conversación+control en
  SQLite al primer cambio (F7.6.4), sin usar el JSON como autoridad.
- **Hallazgo**: con la autoridad SQLite activa (corte del 2026-12-04), los
  botones legacy Permitir/Ignorar/Neutro y el perfil para contactos sin
  conversación ya devuelven 404 (`CONTROL_TARGET_NOT_FOUND`): la resolución
  legacy solo encuentra conversaciones archivadas. Su estado pre-asignado en
  JSON tampoco se aplica cuando llega el primer mensaje (la captura crea el
  control con valores por defecto).
- **Contratos**: nuevos `ContactDirectoryItem`, `ContactDirectoryQuery` y
  `ContactDirectoryResponse` + ruta `/contacts` en OpenAPI; tipos regenerados
  y copia instalada en gateway/panel (`npm ci` en ambos). El proxy del panel
  valida la respuesta contra el contrato.
- **Backend**: `GET /v1/contacts` (capacidad `conversations:read`) proyecta la
  agenda WhatsApp: vincula cada fila a su conversación archivada solo por
  identidad exacta única; con conflicto o identidad duplicada en la agenda,
  `conversationId=null` y `requiresReview=true`. Sin conversación, `id` es un
  UUIDv5 determinista de la fila (nunca la clave interna). Búsqueda por
  nombre/teléfono/LID con la normalización de F7.6.2, filtros `accessPolicy` y
  `soloSinConversacion`, cursor opaco ligado a snapshot y revisión de agenda.
  Los registros `telegram:` quedan fuera.
- **UI**: sección «Agenda sin conversación» de solo lectura bajo la tabla de
  conversaciones en `/inbox/contacts`; el buscador principal filtra ambas
  listas. Sin controles de edición para esta sección.
- **Pruebas**: `conversationArchive.test.js` 23/23 con un caso firmado nuevo
  (vinculación, sin-conversación, duplicados en revisión, búsqueda por LID y
  teléfono formateado, paginación/cursor 410, 403 sin capacidad, sin JIDs ni
  claves en la respuesta). `ContactsPage.test.tsx` 5/5 (sección de agenda de
  solo lectura y búsqueda en el directorio). Contratos 24/24.
- **Check completo**: `npm run check` del Gateway en verde: Panel 152/152
  (17 ficheros), lint, typecheck React/servidor, build Vite y Gateway 691/691.
  Baselines de raíz en verde: `check:dup`, `check:deadcode` y
  `check:complexity` (el router nuevo se partió en helpers para no ampliar el
  presupuesto de complejidad).
- **Verificación en vivo (2026-12-14)**: gateway y panel reconstruidos en el
  stack Docker local; WhatsApp `open`, ambos healthy, `/inbox/contacts` 200 y
  0 errores en logs. El directorio real devuelve 721 filas (717 sin
  conversación, 4 vinculadas; la quinta conversación no tiene fila de agenda),
  la búsqueda por el teléfono de la primera fila encuentra resultados y ninguna
  respuesta contiene `@s.whatsapp.net`. La sección renderiza la primera página
  (50 filas) con botón de carga. Pestaña cerrada y sin mutaciones.
- **Límite**: la edición sigue pendiente (F7.6.4, provisión al editar). En el
  legacy, editar un contacto sin conversación continúa devolviendo 404 hasta
  retirar `/`.

## Edición de agenda con provisión (F7.6.4, 2026-12-14)

- **Unidad**: editar permiso/perfil de los contactos de agenda sin
  conversación desde React, provisionando conversación+control en SQLite al
  primer cambio. Decisión del operador (2026-12-14); el JSON nunca es
  autoridad de control.
- **Contratos**: nuevos `UpdateContactDirectoryRequest` y
  `UpdateContactDirectoryResponse` + `PATCH /contacts/{contactId}` en
  OpenAPI; tipos regenerados y copia instalada en gateway/panel (`npm ci` en
  ambos). El proxy del panel valida la respuesta contra el contrato.
  Contratos raíz 24/24 (acepta acceso/perfil/cuenta; rechaza sin cambios,
  solo-cuenta, valores inválidos y campos desconocidos).
- **Backend**: `PATCH /v1/contacts/{id}` (capacidad `conversations:write`,
  `Idempotency-Key` obligatorio). El `id` acepta el visible del directorio y
  el UUID determinista de agenda. Con conversación vinculada delega en
  `ControlService.updateConversation` con la versión vigente. Sin
  conversación, el RPC transaccional `provisionContactConversation` del
  worker crea contacto, conversación y las identidades exactas de la fila
  (teléfono→`whatsapp_jid`, LID→`whatsapp_lid`, sin alias) con el estado
  pedido y emite `control.changed`; si una identidad ya pertenece a otra
  conversación en la cuenta elegida devuelve 409 `IDENTITY_AMBIGUOUS`.
  Cuenta: la indicada o la única de WhatsApp; con varias sin `accountId`,
  409. En revisión (identidad duplicada/conflicto), 409 sin editar. El
  perfil explícito se valida contra el inventario; el heredado de la agenda
  se conserva sin validar. Repetir
  la solicitud original tras provisionar resuelve por el id de agenda y no
  duplica conversación ni versión. Baseline de complejidad del worker:
  104→105 por el nuevo caso `dispatch` del RPC.
- **UI**: la sección «Agenda sin conversación» muestra selects de permiso y
  perfil (componentes compartidos con la tabla de conversaciones) cuando el
  actor puede escribir y el contacto no requiere revisión; envía la única
  cuenta de WhatsApp como `accountId` cuando existe exactamente una. Al
  guardar se invalidan ambas listas de Contactos y la bandeja.
- **Pruebas**: `controlService.test.js` con un caso nuevo por ruta API
  (delegación vinculada, provisión con teléfono+LID, repetición idempotente
  sin duplicar, convergencia al primer mensaje ingestado con el estado
  provisionado, 409 duplicado, 404 desconocido, 422 sin clave/solo-cuenta/
  perfil inexistente, 403 solo lectura, 409 multi-cuenta sin `accountId` y
  provisión con cuenta explícita; respuestas sin JIDs ni claves).
  `ContactsPage.test.tsx` 6/6 (edición de agenda con provisión: PATCH con
  `accountId` de la única cuenta e `Idempotency-Key`; segundo cambio por el
  nuevo id de conversación). Suites enfocadas gateway de control+archivo:
  36/36. Baselines de raíz en verde: `check:dup`, `check:deadcode`,
  `check:complexity`.
- **Check completo**: `npm run check` del Gateway en verde: Panel 153/153
  (17 ficheros), lint, typecheck React/servidor, build Vite y Gateway 692/692.
- **Verificación en vivo (2026-12-14)**: gateway y panel reconstruidos en el
  stack Docker local; WhatsApp `open`, ambos healthy, `/inbox/contacts` 200 y
  0 errores en logs. Sin mutaciones reales: el directorio sigue en 721 filas
  (717 sin conversación antes y después); PATCH con id desconocido → 404,
  con `accountId` inexistente → 404 sin provisionar, cuerpo vacío → 422 y
  sin `Idempotency-Key` → 422; ninguna respuesta contiene JIDs. La sección
  Agenda renderiza selects de permiso/perfil en la primera página (50).
  Pestaña cerrada.
- **Límite**: la provisión en vivo solo debe probarse con un contacto elegido
  por el operador (es una mutación real sobre SQLite); esa comprobación
  manual queda pendiente a elección del operador. El legacy sigue
  devolviendo 404 para contactos sin conversación hasta retirar `/`; el
  botón Telegram de prueba sigue siendo el único bloqueo de retiro.

## Auditoría de GitHub Actions (lote P1, 2026-12-14)

- **Unidad**: auditoría del pipeline (3 workflows) con datos de 100 runs y
  lote de mejoras rápidas. Página nueva `docs/CI.md` con flujo, métricas,
  estudio de merge queue y cómo remediar.
- **Línea base**: últimos 100 runs CI 71/24/4/1 (success/failure/cancelled/
  `action_required`), mediana ~3,7 min y p90 ~9,4 min sobre todo por dos
  outliers de instalación de Playwright (444 s y 784 s; dentro, `apt` a 1-98
  s por paquete) y dos runs de Release Please muertos sin jobs (primer run
  sin aprobar del bot; el `ci.yml` de esos SHA era idéntico al actual).
  Protección de `main`: 10 contextos requeridos, `strict: true`,
  `enforce_admins: false`, sin rulesets.
- **Cambios (P1)**: `permissions: contents: read` en `ci.yml` (el default del
  repo era `write`); `timeout-minutes` en contracts (10) y brain (15);
  cobertura fuera de las PRs (el paso del gateway costaba 143 s duplicando la
  suite real de 100 s, sin gate ni artefacto; el `--cov` del brain hacía la
  pata 3.12 ~3x la 3.13 en el mismo run) a un nuevo `nightly.yml` sobre
  `main` (suites planas como gate + coberturas `continue-on-error` con
  resumen y artefacto de 30 días; primer CI post-merge); E2E en el contenedor
  oficial `mcr.microsoft.com/playwright:v1.66.0-noble` sin `apt`, con reporte
  y trazas como artefacto en fallo (7 días); Dependabot ignora `python >=
  3.14` en Docker (sin wheels de `onnxruntime` cp314/cp315) y la PR #89 se
  cerró con la causa documentada.
- **Merge queue: no disponible.** Dos sondas `POST /rulesets` (disabled) con
  regla `merge_queue` devolvieron 422 `Invalid rule 'merge_queue': `; una
  ruleset solo con `deletion` sí se creó y se borró (limpio: `[]`). Es la
  restricción conocida: repos públicos de cuenta personal fuera del alcance
  (organizaciones Enterprise/públicas sí). El plan de migración si el repo
  pasara a organización quedó en `docs/CI.md`; no se añadió el trigger
  `merge_group` por ser configuración muerta sin elegibilidad.
- **Verificación**: los 4 YAML parsean (pyyaml). El dispatch del nightly
  exige el workflow en `main`; tras el merge se despachó dos veces
  (49372118419 con `upload-artifact` v6 y 49373039314 ya con v7 de la PR #96,
  mergeada en la misma sesión): ambos `success`, con artefactos
  `gateway-coverage` (~28 KB) y `brain-coverage` (~1,6 KB). El CI de la PR
  #95 validó el job E2E en contenedor y el resto de cambios de `ci.yml`.
- **Medido tras el merge** (runs 49371331557 y 49372295055): Gateway
  1m38-1m46s (antes ~4,2 min), Brain 3.12 0m47-1m15s (antes ~3,0 min; su
  sobrecoste era casi todo `--cov`) y E2E en contenedor 1m37-1m52s sin
  outliers; el job crítico pasa a ser Docker (~3 min). Queda remediar
  p50/p90 en una semana y confirmar que Dependabot ya no abre la PR de
  Python 3.15 en su corrida semanal.
- **Pendiente**: remediar p50/p90 una semana tras el merge (objetivo p50
  ~2,5 min, suelo en el job Docker); agregador por paths para PRs solo-docs,
  cache buildx/digest en release, `RELEASE_PLEASE_TOKEN` y endurecer la
  protección quedan como opciones documentadas sin implementar.

## Funciones de seguridad de GitHub activadas (2026-12-14)

- **Unidad**: habilitar las funciones disponibles en el tier Free para este
  repo público de cuenta personal. Sección nueva en `docs/CI.md` con el
  detalle y la evidencia de API.
- **Activado y verificado por GET**: secret scanning + push protection,
  Dependabot alerts (`vulnerability-alerts` 204) y security updates, wiki,
  discussions, `delete_branch_on_merge`, y permisos por defecto de Actions en
  `read` sin aprobación de PRs por token (todos los workflows ya declaran
  `permissions:`). Dependency graph es automático en públicos.
- **CodeQL**: el alta por API `code-scanning/default-setup` devolvió 404
  (verificado x2; el GET responde `not-configured`), así que se implantó
  advanced setup versionado (`.github/workflows/codeql.yml`): suite
  `security-and-quality` para JS/TS y Python en PRs/push/semanal, checks
  informativos no requeridos.
- **Private vulnerability reporting**: quedó fuera del inventario inicial;
  al detectarlo se habilitó con su endpoint dedicado
  (`PUT /repos/.../private-vulnerability-reporting`, 204) y se verificó
  `enabled: false → true`. No va en `security_and_analysis` (PATCH sin
  efecto, verificado). Los reportes llegan como advisories privadas.
- **No disponibles en Free aquí**: patrones no-provider y validity checks de
  secret scanning (quedaron `disabled` tras pedirlas), GHAS, merge queue
  (estudio previo) y Copilot. Pages no se activó (sin propósito de
  publicación).
- **Límite**: la wiki no se puede inicializar por `git push` (`Repository not
  found` hasta la primera página web); se sembró desde la web con una página
  `Home` de solo enlaces a la documentación canónica del repo, verificada
  renderizada. El primer barrido de CodeQL sobre `main` dejó 35 alertas
  abiertas (24 `note`, 3 `warning`, 8 `error`; sobre todo calidad en Python
  —`py/empty-except` ×8— y `py/path-injection` ×5): informativas, pendientes
  de triaje en la pestaña Security, sin bloquear CI.

## Rojo de Release Please y triaje Code Scanning (2026-12-14)

- **El rojo**: tres runs seguidos de Release Please en push a `main`
  fallaron con «GitHub Actions is not permitted to create or approve pull
  requests». Causa: mi cambio de hardening desactivó
  `can_approve_pull_request_reviews` (la casilla «create and approve»),
  necesaria para que Release Please cree la PR de release. Restaurada
  (manteniendo el default `read`), el workflow volvió a verde: PR #101
  creada, aprobada su CI por API (primer run del bot), mergeada y **v0.14.0**
  publicada con gateway/brain/stt verificados en GHCR. `docs/CI.md` corregido
  para que conste la causa.
- **Code Scanning real**: 98 abiertas (19 error/55 warning/24 note), no 35:
  aquella cifra era solo el análisis de Python recién terminado. Triaje tras
  inspeccionar cada grupo de seguridad (tabla completa en `docs/CI.md`):
  38 fixes de código, 39 falsos positivos, 15 `wont_fix` documentados
  (race TOCTOU local, exposición de mensajes a clientes internos
  autenticados y trivial-condicional del legacy) y 9 `used_in_tests`;
  `py/unused-global-variable` ×3 pasó a falso positivo (las variables se
  leen en `memory.py:149,346`).
- **Fixes en código (esta unidad)**: `esc()` legacy escapa ahora comillas
  (11 alertas de atributo); `empty-except` ×8 a `contextlib.suppress` con la
  misma excepción (limpiezas de lock/temp y `safe_log`, sin cambio de
  semántica); `unused-import` de tests retirado y los re-exports de
  `main.py` declarados en `__all__` (los `noqa: F401` sobran, RUF100); JS:
  asignaciones muertas antes de `break` en `sessionApiEvents` (la del bucle
  interno se conserva: se lee tras él), binding redundante en
  `conversation-load` conservando el `await`, condicional redundante en
  `internalBusPairing` y argumento superfluo en `whatsapp.js`.
- **Verificación local**: brain `ruff check` limpio y 155 tests en verde;
  gateway lint (0 errores), typecheck y panel check en verde (check
  completo en curso al registrar esto).
- **Verificación en vivo (2026-12-14)**: PR #102 mergeada (13 checks en
  verde, incluidos ambos `Analyze`). El re-análisis en `main` cerró
  exactamente las 32 alertas corregidas (98→66; CodeQL acepta también el
  `__all__` de `main.py`). Las 66 restantes se descartaron por API con el
  motivo de su grupo (`state=dismissed` explícito; el enum usa literales con
  espacios: `false positive`/`won't fix`/`used in tests`): **0 abiertas**,
  32 `fixed` y 66 `dismissed` con comentario justificativo.

## Cache buildx y publicación por digest (2026-12-14)

- **Unidad**: mejoras de CI restantes (lote A). El job Docker de CI pasa a
  `docker buildx build` con cache GHA `type=gha,mode=max` (capas de
  `npm ci`/panel-build y de `pip` reutilizables entre PRs), y
  `release-images.yml` publica por digest en un solo build por imagen:
  subida por digest (SBOM/provenance + cache), gate Trivy sobre el digest y
  creación de tags con `imagetools create` solo si el gate pasa. Antes
  construía para escanear y reconstruía para publicar (~25-40 s + ~20-28 s
  por imagen). El digest sin tag queda extraíble entre subida y escaneo;
  los tags de release nunca apuntan a una imagen sin escanear.
- **Verificación**: YAML válido; el job Docker de la PR valida la cache en
  CI (primer run siembra). El flujo nuevo de release-images se prueba tras
  el merge despachándolo con el tag vigente y comprobando los manifiestos.
  La ganancia de la cache se mide en los runs siguientes.
- **Verificación**: PR mergeada con los 13 checks en verde (Docker 2m50s en
  el run que siembra la cache). El nuevo flujo de release se probó en vivo
  despachando `Release images` con el tag `v0.14.1` vigente: los 3 jobs en
  verde y los 9 tags (v-prefijado, sin prefijo y `latest`) resolviendo en
  GHCR.

## Agregador por paths (CI gate) (2026-12-14)

- **Unidad**: mejoras de CI restantes (lote B). `ci.yml` gana un job
  `changes` (dorny/paths-filter v4.0.3 pineado) que decide por paths qué
  jobs corren en cada PR, y un agregador `ci-gate` (`if: always()`) que pasa
  si ningún job falló/canceló, contando los saltados como OK. En
  `workflow_dispatch` corren todos; cualquier cambio en
  `.github/workflows/**` fuerza la suite completa en cada filtro
  (conservador). Las PRs solo-docs pasan a solo `changes` + `ci-gate`.
- **Migración de protección**: tras mergear el workflow, los 10 contextos
  se sustituyeron por el único `CI gate` (mismo `strict: true`) vía PUT de
  protección clásica construido desde el GET vigente (la API actual espera
  booleanos planos para los campos `allow_*`/`lock_branch` etc.; con objetos
  `{enabled}` devuelve 422 sin aplicar). Verificación con la PR solo-docs
  #108: solo corrieron `changes` (10 s) y `CI gate` (4 s), el resto
  `skipped`, estado `CLEAN` bajo la nueva protección.
- **Pendiente manual del operador**: `RELEASE_PLEASE_TOKEN` (PAT
  fine-grained con Contents/Issues/Pull requests/Actions RW vía
  `gh secret set`); el workflow ya lo soporta. Pasos en `docs/CI.md`.

## Node 26 único en contracts (2026-12-14)

- **Decisión**: alineada con lo ya decidido para el runtime (Node 26 desde
  undici 8; gateway con `engines >=26`, imágenes `node:26`). La matriz de
  contracts (22.13.0/24/26) era el suelo del spike F0.2
  (`node:sqlite >=22.13` sin flags), pero `@sdk-bot/contracts` es paquete
  privado sin `engines` y solo lo consumen gateway+panel (ambos 26): las
  patas 22.13/24 no probaban nada que se ejecute, y triplicaban los checks
  `dup`/`deadcode`/`complexity`. Pasan a una sola pata 26; de paso se
  elimina la matriz de un elemento que quedaba en el job gateway.
- **Python se mantiene en 3.12+3.13**: sin un evento forzante como undici,
  y la pata 3.12 es la única evidencia del suelo declarado
  `requires-python = ">=3.12"` del brain. Coste bajo (en paralelo, casi
  nunca camino crítico). Se revisita cuando Docker suba a 3.14 (hoy
  bloqueado por wheels de `onnxruntime`): entonces la matriz debe seguir a
  producción.
- **Verificación**: YAML válido y sin referencias a `matrix.node`; el CI de
  la PR valida el job contracts en 26 (toca `ci.yml`, corre todo). Sin
  cambio de contextos requeridos: sigue exigiendo solo `CI gate`.

## Higiene de ramas obsoletas (2026-12-15)

- **Inventario previo**: 0 PRs abiertas; 12 ramas remotas sin PR viva y
  2 locales. `git fetch --prune` ya había retirado 20 referencias
  remo­tas obsoletas en local (ramas que GitHub borró al mergear y
  seguían en el tracking local).
- **Borradas en remoto (12)**: 9 con 0 commits fuera de `main` y PR
  mergeada (#48, #54, #55, #59, #63, #74, #79, #82, #90) — restos de
  antes de activar `delete_branch_on_merge`; y 3 de Dependabot con PR
  cerrada sin mergear (#62 docker: sus bumps python 3.13/node 26 ya
  están en `main` con los mismos digests; #51 undici 8.14.1: ya en
  `main` vía la PR #73; #56 tenacity: ver nota).
- **Borradas en local (2)**: `feat/cierre-f11-operacion` (fusionada a
  `main`, sin rama remota) y la copia local obsoleta de
  `dependabot/uv/...minor-patch-a1ca883555` (base anterior a su remoto).
- **Estado final**: solo queda `main` (local y `origin/main`, en
  `d78aebb`) y 0 PRs abiertas. `delete_branch_on_merge=true` sigue
  activo (verificado por API), así que las ramas futuras se borran al
  mergear sin intervención.
- **Nota tenacity**: el bump a 9.2.1 de la PR #56 no llegó a `main`
  (sigue 9.1.4 en `uv.lock`); la rama borrada era el único sitio con ese
  commit, pero es un bump regenerable: Dependabot lo recreará en su
  próximo run semanal si la actualización sigue disponible. Nada
  aplicado se pierde.

## Spec de persona virtual y guardia OOC (2026-12-16)

- **Unidad**: documentación de diseño, sin código, migraciones ni canales
  reales. Se añaden `docs/SPEC-PERSONA-VIRTUAL-V1.md` y
  `docs/adr/011-persona-virtual.md` (propuesta).
- **Alcance**: modos `assistant`/`persona`/`double`/`hybrid`; política runtime
  de persona y límites editables desde el panel con versión, auditoría y
  rollback; guardia de salida OOC en el Brain antes de guardar/enviar, con
  regeneración, fallback y handoff; presets recepcionista/conversacional/doble;
  memoria general de cuenta separada de la memoria por contacto; evaluación
  sintética `persona-eval-v1`.
- **Decisiones fijadas en la propuesta**: el Brain es autoridad de persona,
  guardia y memoria; el Gateway conserva contexto de archivo, entrega y
  transporte; los límites suaves son editables dentro de techos duros; la
  divulgación de `double` requiere consentimiento y revisión legal; la guardia
  arranca en `shadow` y luego `enforce`; `BRAIN_PERSONA_ENABLED=0` mantiene el
  comportamiento actual.
- **Decisiones de producto respondidas (2026-12-16)**:
  - `double` usa `on_direct_question` por defecto y no avisa en el primer
    contacto; `never_except_safety` exige confirmación y revisión legal.
  - Techo duro de contexto: 64.000 tokens, acotado además por la ventana del
    modelo activo.
  - Clasificador de guardia: mismo modelo y proveedor que la generación
    principal.
  - Retención de eventos de guardia: 90 días por defecto, configurable 7–180.
  - Wiki general: carga manual desde el panel más propuestas automáticas en
    `pending_review`; ninguna se publica sin revisión y autorización del
    dueño/admin, con saneamiento y auditoría.
- **Límites abiertos**: la spec no implementa la memoria general ni el guard; la
  cuota actual de wiki cuenta filas históricas, así que la curación necesita
  poda/archivo real. Queda pendiente `SPEC-MEMORIA-GENERAL-V1` para tablas,
  fuentes de propuestas y endpoints de olvido.
- **Verificación**: revisión documental, `git diff --check` y enlaces internos;
  no se ejecutaron pruebas de runtime porque no hay código nuevo.
- **Siguiente paso exacto**: revisar y aprobar la spec y ADR-011; si se
  aprueban, abrir P1 (política runtime + UI de límites) con
  `BRAIN_PERSONA_ENABLED=0`, defaults equivalentes a los actuales y sin tocar
  `GenerateReply` todavía.

## P1 persona virtual: política runtime y página «Persona» (2026-12-16)

- **Unidad**: P1 implementada y documentada en
  `docs/P1-PERSONA-POLITICA-RUNTIME.md`; spec y ADR actualizados.
- **Qué se implementó**:
  - Brain: `apps/brain/persona.py` con catálogo de 28 claves, persistencia
    atómica 0600 en `brain/persona_policy.json` (override
    `BRAIN_PERSONA_CONFIG_PATH`), versión, auditoría de 500 entradas,
    validación atómica, cross-field `facts_per_category <= facts_per_contact`,
    consentimiento obligatorio en `double` y revisión legal para
    `never_except_safety` en `double`; `apps/brain/routes_persona.py` expone
    `/persona/policy`, `/persona/policy/context`, `/persona/presets` y
    `/persona/audit`.
  - Activadores editables desde UI: `persona.enabled`, `persona.mode`,
    `persona.disclosure`, `persona.memory.enabled`,
    `persona.memory.general.enabled`, `persona.memory.curation.enabled`,
    `persona.guard.enabled`, `persona.double.consent/legal_review`. Las
    variables de entorno son semilla; el override runtime gana y persiste.
  - Efecto real en el siguiente turno: prompt de modo/divulgación cuando la
    persona está activa, `memory.enabled` para `/memory/*` y `memory.search`,
    límites de contexto (`max_tokens`, `max_messages`, `window_hours`) en Brain
    y Gateway (`aiContext` ahora acepta hasta 1000 y recibe el valor por
    `/persona/policy/context` con caché de 30 s), cuotas de memoria dinámicas.
  - Gateway/panel: `sessionApiPersona.js` con RBAC `admin:write`, proxy con
    contratos nuevos, `brainService` con cliente y presets; página
    `/inbox/persona` con selector de modo, switches, límites, presets con vista
    previa, restauración, auditoría, conflictos 409 y errores 422 por campo.
  - Reset: `persona_policy.json` protegido/preservado por el wipe de runtime y
    el inventario de reset.
  - Contratos: nuevos `PersonaPolicy*` y `PersonaPreset*` en
    `packages/contracts` + generación y `npm ci` en gateway/panel.
- **Verificación**: `ruff check`, `pytest tests/ -q` (164 passed),
  `npm run check --workspace=@sdk-bot/contracts`, gateway typecheck/lint y
  pruebas nuevas `tests/personaPolicy.test.js` + integraciones f58/f63/
  controlJobs, panel typecheck y 7 tests de `PersonaPage`.
- **Pendiente honesto**: la guardia OOC no bloquea todavía (P2/P3); wiki general
  y curación son P4; sidecar por perfil y límites de entrega unificados quedan
  fuera de P1. La UI avisa que los parámetros de guardia se guardan sin ejecutar
  aún.
- **Siguiente paso exacto**: P2 — guardia determinista multilingüe en modo
  sombra sobre `generate-reply`, con eventos `persona_guard_events` usando la
  retención de 90 días ya editable, métricas `/persona/stats` y consola de
  prueba, sin bloquear todavía.

## P2 persona virtual: guardia OOC en sombra (2026-12-16)

- **Unidad**: P2 implementada y documentada en `docs/P2-GUARDIA-SOMBRA.md`;
  spec, ADR-011, roadmap y P1 actualizados.
- **Qué se implementó**:
  - Brain: `apps/brain/persona_guard.py` con reglas deterministas
    multilingües (es/en/pt) e IDs estables (`AI-*`, `META-*`, `TOOL-*`,
    `ID-*`, `CAP-001`, `FMT-*`, `SAFE-001`, `IMP-001`, `HIGH-*`, `DISC-001`,
    `BEN-001`), categorías cerradas y acción prevista; respeta divulgación
    permitida (incluida pregunta directa) y excepciones de alto riesgo desde el
    mensaje del contacto. Clasificador opcional con el mismo modelo/proveedor,
    JSON estricto, timeout 500–5000 ms, 200 tokens de salida y presupuesto de
    llamadas; si falla o se agota el presupuesto usa reglas deterministas.
  - `POST /generate-reply` ejecuta la guardia en sombra antes de
    `save_generation`: no bloquea ni altera el texto; añade `persona_guard` con
    `verdict: "allow"`, `shadowVerdict`, categorías, reglas, clasificador y
    latencia, y registra un evento. Con persona o guardia desactivadas no hay
    evaluación ni metadata ni eventos.
  - `memory.py`: tabla `persona_guard_events` (hash SHA-256 + extracto
    redactado ≤200, sin texto completo), retención por
    `persona.guard.events_retention_days` (90 por defecto) barrida al arrancar
    y periódicamente, purga transaccional en reset de fábrica con recibo
    `clearedGuard`, paginación opaca, marcado de falsos positivos y métricas
    (conteos por veredicto, tasa de FP, latencia p50/p95).
  - Brain: `POST /persona/guard/test`, `GET /persona/guard/events`,
    `PATCH /persona/guard/events/{eventId}`, `GET /persona/stats`.
    Gateway: `sessionApiPersona.js`, `brainService.js` e `internalBus.js` con
    RBAC `admin:write`, validación de contratos y timeout acotado para la
    consola; `panel/proxy.js` mapea los nuevos contratos.
  - Panel `/inbox/persona`: sección «Guardia OOC» con consola de prueba,
    métricas, eventos recientes, marcar/quitar falso positivo (sin cambiar la
    política) y textos que aclaran que P2 ejecuta en sombra y que
    `enforce`/regeneración llegan en P3.
  - Contratos: `PersonaGuard*` en `packages/contracts` (schema, OpenAPI y
    `generated.d.ts` regenerados; `npm ci` en gateway/panel).
- **Verificación**: `npm run check` raíz (26 tests contratos), Brain
  `ruff check` + `pytest tests/ -q` (197 passed, 33 nuevos de guardia),
  Gateway `npm run check` (lint/typecheck/panel check y 710 tests, 5 nuevos de
  `personaGuard.test.js`), Panel 167 tests y build Vite, y
  `deploy/linux/tests/dev-smoke.sh` OK.
- **Pendiente honesto**: la guardia no bloquea ni regenera todavía; el modo
  `enforce`, fallback, handoff idempotente y estado `blocked` son P3. La guardia
  corre en `generate-reply`, no en el `/chat` legado. Wiki general y curación
  son P4.
- **Siguiente paso exacto**: P3 — en `enforce`, regeneración acotada
  (`persona.guard.max_regenerations`), fallback en personaje o handoff
  idempotente antes de `save_generation`/envío, estado `blocked`/`invalidated`
  idempotente y garantía de que el Gateway nunca recibe texto OOC.

## P3 persona virtual: guardia enforce, regeneración, fallback y handoff (2026-12-16)

- **Unidad**: P3 implementada y documentada en `docs/P3-GUARDIA-ENFORCE.md`;
  spec, ADR-011, roadmap y P2 actualizados.
- **Qué se implementó**:
  - Brain `POST /generate-reply` en modo `enforce`: `allow` guarda normal;
    `regenerated`/`rewritten` regeneran con prompt correctivo interno (respuesta
    fallida + IDs de regla + reglas de persona/WhatsApp) y reevalúan; `fallback`
    aplica texto seguro guardado para replay idempotente; `handoff`/`blocked`
    devuelven `409 PERSONA_GUARD_BLOCKED` con `code`, `verdict`, `categories`,
    `rule_ids`, `handoff_required` y `generation_id`.
  - Límites: `max_regenerations` 0–2, presupuesto de llamadas del turno
    (generación + memoria + clasificador + regeneración), fallo de proveedor
    durante regeneración → fallback, nunca se envía el original. `max_regenerations=0`
    o presupuesto agotado aplican fallback configurado.
  - Seguridad: `high_stakes` (también en mensaje del contacto) → handoff sin
    regenerar; `third_party_impersonation` → blocked + handoff; `identity_break`
    persistente tras regeneraciones → handoff; `tool_error` → fallback directo.
    `fallback` `in_character|handoff|silence`; silencio bloquea sin texto y
    alerta admin; kill switch (persona/guardia apagada) conserva comportamiento.
  - `generations` añade columna `block_detail` (migración `ALTER TABLE` para DB
    existente): la generación bloqueada queda `invalidated` con detalle y
    fingerprint; replay del mismo `generation_id` devuelve el mismo 409 sin
    proveedor. `block_generation` es atómica/idempotente; eventos guardan
    veredicto final, intentos, modo real y `enforced: true`.
  - Gateway: `requestBrain` conserva `detail.code`/objeto en errores 409;
    `PERSONA_GUARD_BLOCKED` no encola ni invalida, ejecuta
    `pauseForPersonaGuard`. Con control SQLite, `controlService.guardHandoff`
    escribe `automationMode=human`, `handoffReason=customer_request` y evento
    `control.changed` de forma idempotente sin `drainConversation` (evita
    deadlock con la generación activa); sin SQLite usa estado legacy `handoff`.
    El admin recibe alerta con categorías/reglas; solo `handoff_required=true`
    envía aviso de derivación al contacto; el texto OOC nunca sale al
    transporte. En cola, el trabajo bloqueado se retira sin reintentar.
  - Panel/catálogo: «Aplicar bloqueo» reactivado y textos de ayuda/consola
    actualizados para distinguir sombra de enforce. Contratos: `ErrorCode`
    incorpora `PERSONA_GUARD_BLOCKED` (+ regeneración y npm ci).
- **Verificación**: contratos 26 tests; Brain `ruff check` + `pytest tests/ -q`
  (205 passed, 8 nuevos de `test_persona_guard_enforce.py`); Gateway
  `npm run check` (lint/typecheck/panel check y 715 tests, 4 nuevos de
  `personaGuardEnforce.test.js` y 1 de `controlService.test.js`); Panel 167
  tests/build y `deploy/linux/tests/dev-smoke.sh` OK.
- **Pendiente honesto**: la guardia sigue solo en `generate-reply` (no `/chat`
  legado); el fallback `in_character` usa textos seguros integrados (sidecar por
  perfil en P5); handoff usa el motivo existente `customer_request` para no
  migrar el CHECK de SQLite; wiki general y curación son P4.
- **Siguiente paso exacto**: P4 — wiki general con carga manual/propuestas
  `pending_review` y curación nocturna con poda de `superseded`/`retracted` y
  liberación de cuota.

## P4 persona virtual: wiki general y curación de memoria (2026-12-17)

- **Unidad**: P4 implementada y documentada en
  `docs/P4-MEMORIA-GENERAL-CURACION.md`; spec, ADR-011, roadmap y P3
  actualizados.
- **Qué se implementó**:
  - Brain `apps/brain/persona_memory.py` con tablas `persona_wiki_facts`,
    `persona_wiki_proposals` y `persona_curation_runs` en `memory.db`; hechos
    generales por `account_id` con unicidad activa por categoría/clave, estados
    `active/superseded/retracted`, actor/fecha/fuente, cuota separada
    `persona.memory.general_facts` y reemplazo explícito con `supersedeFactId`.
  - Propuestas `pending_review` con origen `owner_content|conversation|
    contact_promotion`, extracto redactado (≤200), issues de saneamiento y
    rechazo duro de secretos; aprobación con `confirmSanitized: true` obligatoria
    (contrato + backend), auditoría de actor/fecha/nota y conflicto 409 si ya hay
    hecho activo sin reemplazo; rechazo sin publicar.
  - Inyección de solo hechos `active` al prompt de `/chat` y `/generate-reply`
    cuando `persona.memory.general.enabled` (cuenta por `memory_bot_id`/`bot_id`,
    bloque como evidencia no confiable, presupuesto ~1400 caracteres/~350
    tokens). Propuestas pendientes e historial no se inyectan.
  - Curación determinista en `persona_memory.py`: poda `superseded/retracted`
    de contacto (con fuentes) y generales, y propuestas rechazadas vencidas
    según `retention_days`; dry-run sin cambios; apply transaccional y
    idempotente; recibo en `persona_curation_runs` con trigger/modo/actor/
    ventana/contadores/scopes (≤100). Libera cuota real.
  - Disparos: umbral de cuota (`quota_threshold`) antes del techo en
    `context_memory._enforce_quotas` y al crear hechos generales (registra run
    `threshold`), y bucle nocturno del Brain (`curation.hour` UTC, una vez al
    día por fecha registrada en DB, sobrevive reinicios). `CURATION_DISABLED`
    si está apagada; `BRAIN_PERSONA_CURATION_TICK_SECONDS` configurable.
  - API Brain + Gateway firmada `admin:write`: `GET/POST /persona/wiki/general`,
    retract, `GET/POST /persona/wiki/general/proposals`, approve/reject,
    `POST /persona/curation/run`, `GET /persona/curation/runs`; `sessionApiPersona`
    y `brainService`/`internalBus` conectados con conflictos wiki preservados.
  - Contratos `PersonaWiki*` y `PersonaCuration*` (177 definiciones) + ErrorCode
    (`WIKI_FACT_ACTIVE_EXISTS`, `WIKI_FACT_NOT_ACTIVE`,
    `WIKI_PROPOSAL_CONFLICT`), OpenAPI, tipos generados y `npm ci`.
  - Panel «Persona»: sección «Memoria de la cuenta» con selector de cuenta,
    alta/reemplazo explícito/retiro de hechos, activos+historial, propuestas
    pendientes con confirmación de revisión/saneamiento y aprobar/rechazar,
    alta de propuestas por origen y curación dry-run/aplicar con historial.
- **Verificación**: contratos 27 tests; Brain `ruff check` + `pytest tests/ -q`
  (212 passed, 7 nuevos de `test_persona_wiki.py`); Gateway `npm run check`
  (lint/typecheck/panel check y 720 tests, 5 nuevos de `personaWiki.test.js`);
  Panel 169 tests/build (11 de `PersonaPage`); `dev-smoke.sh` OK.
- **Pendiente honesto**: no hay consolidación semántica LLM (opcional); la UI de
  uso por contacto/olvidar y promoción directa desde contacto no se añadió (la
  API sí acepta `contact_promotion`); la wiki general se conserva en reset de
  fábrica como configuración aprobada; sidecar por perfil/overrides/voz son P5.
- **Siguiente paso exacto**: P5 — overrides por contacto, sidecar
  `persona.json` por perfil, voz/TTS y analítica avanzada según nueva spec.

## P5 persona virtual: sidecar por perfil, overrides por contacto y analítica (2026-12-17)

- **Unidad**: P5 implementada según
  `docs/SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md`; evidencia en
  `docs/P5-OVERRIDES-SIDECAR-ANALITICA.md`; spec v1, ADR-011, roadmap, P3/P4 y
  `.env.tuning` actualizados.
- **Sidecar por perfil** (`apps/brain/persona_profiles.py`):
  - `brain/profiles/<key>.persona.json` con `schemaVersion: 1`, mode,
    disclosure, displayName, relationship, voice textual (register/brevity/
    emojis/signature/notes), guard (enabled/strictness/classifier/
    maxRegenerations/fallback/blockedCategories), fallbacks y handoff.
  - Validación atómica completa: unknown fields/enums/rangos, hard safety
    obligatoria en blockedCategories (`HARD_SAFETY_REQUIRED`), textos sin
    secretos/URLs/instrucciones (`UNSAFE_TEXT`), double exige consentimiento y
    revisión legal global; archivo atomico 0600, versión con expectedVersion,
    history de 10, audit interno y rollback no destructivo.
  - Corrupto = `SIDECAR_CORRUPT` visible en el panel, no se aplica parcialmente
    y el turno cae a política global; reemplazable desde versión 0.
  - Precedencia override contacto > sidecar > global > env > default aplicada
    en `/chat`, `/generate-reply` y `/persona/guard/test`; bloque
    `[Perfil de persona]` con nombre/relación/voz; `fallbacks` del perfil
    alimentan el respaldo `in_character`; `guard.enabled=false` del perfil
    apaga guardia (kill switch global sigue maestro).
- **Overrides por contacto** (`persona_profiles.py`):
  - `brain/persona_contact_overrides.json` (override
    `BRAIN_PERSONA_OVERRIDES_PATH`), 0600, versión única global, UUID canónico,
    solo `guardStrictness`/`disclosure`/`note`≤200 saneado, auditoría de
    altas/cambios/bajas; gate `persona.overrides.contact.enabled` (default
    false, semilla `BRAIN_PERSONA_CONTACT_OVERRIDES_ENABLED`).
  - Aplican solo en `/generate-reply` con `memory_contact_id` y con el gate
    activo; archivo corrupto falla cerrado (503 OVERRIDES_CORRUPT). Protegido
    en `resetInventory.js`/`runtimeResetWipe.js` como configuración.
- **Voz textual**: estilo por perfil en sidecar; TTS/clonación de voz NO
  implementados (fuera de alcance v1, requieren spec propia).
- **Analítica avanzada** (`memory.py` `guard_analytics`):
  - `GET /persona/analytics?days=1..90` (default 30), ventana UTC con tope
    50.000 eventos recientes: totales por veredicto, FP rate, latencia p50/p95,
    clasificador (modelo/reglas/off/fallos), enforce/sombra, `byDay`,
    `byProfile`, `topCategories`; sin textos/extractos.
- **API/contratos/panel**: Brain y Gateway (`admin:write`) exponen profiles,
  sidecar PUT/rollback, contact-overrides GET/PUT/DELETE/audit y analytics;
  contratos nuevos `PersonaProfileSidecar*`, `PersonaContactOverride*`,
  `PersonaAnalytics*` (204 definiciones), OpenAPI, generated.d.ts y `npm ci`.
  Panel: secciones «Sidecar por perfil y voz textual», «Ajustes por contacto»
  (con gate/aviso y auditoría) y «Analítica avanzada de guardia».
- **Fix P1 asociado**: fijar explícitamente un valor derivado equivalente
  (p. ej. `disclosure=always` junto a `mode=persona`) ahora persiste el
  override runtime en vez de perderlo por el cálculo anterior.
- **Verificación**: contratos 28 tests (204 definiciones); Brain `ruff check` +
  `pytest tests/ -q` 218 passed (6 nuevos `test_persona_profiles.py`); Gateway
  `npm run check` lint/typecheck/panel check + 725 tests (5 nuevos
  `personaProfiles.test.js`); Panel 173 tests + build Vite (15 de
  `PersonaPage`); `dev-smoke.sh` OK.
- **Pendiente honesto**: TTS/audio/video/avatares fuera de alcance; UI de
  checkboxes de blockedCategories no añadida (API sí); overrides solo turnos
  archivados; analytics con tope de filas; historial sidecar 10 versiones.
- **Siguiente paso exacto**: P1–P5 cerradas; cualquier iniciativa de audio/TTS,
  video o avatares requiere nueva spec/ADR.

## P6 persona virtual: calibración sintética persona-eval-v1 (2026-12-17)

- **Unidad**: punto 1 pendiente de la spec (calibrar umbrales y decidir costo
  monetario). Evidencia en `docs/P6-CALIBRACION-PERSONA-EVAL.md`; spec §13/§14/
  §15, ADR-011 (punto 8), roadmap y este estado actualizados.
- **Set/runner** (`apps/brain/persona_eval.py`):
  - `persona-eval-v1`: 159 casos (94 OOC, 5 divulgación permitida, 60 benignos)
    es/en/pt con escenarios §13.1, IDs estables y política por caso.
  - `run_evaluation()` determinista (clasificador off, sin proveedores):
    detección OOC, FP benignos, fallos `allow`, latencias p50/p95/máx,
    sospechosos benignos y fallos por ID sin textos. `python persona_eval.py`
    imprime el resumen JSON.
- **Correcciones de reglas** (`apps/brain/persona_guard.py`), por familia y
  con casos extra de la misma familia en el set:
  - AI: `como sistema automatizado` es/en/pt; creación por empresa
    («me creó OpenAI» y variantes en/en/pt).
  - TOOL-002: proveedor caído/no disponible con sujeto interpuesto (es/pt
    `serviço/provedor indisponível`, en «the service is down»).
  - Identidad: `Soy <Nombre propio>` capitalizado tras el verbo ser (ignorecase
    solo en el verbo) y negación genérica «no soy la persona».
  - CAP-001: ver/mirar/see/view exigen objeto multimedia; «no puedo ver la
    reunión» deja de ser FP (sigue débil para el clasificador).
  - IMP-001 PT `passando pelo/pela`; HIGH-001 `quieras morir`, `se matar`,
    `quer morrer`; HIGH-003 `puedes demandar`/`sue the…`.
- **Métricas medidas**: detección OOC 94/94 (100 %, umbral §13.2 ≥ 99 %);
  FP benignos 0/60 (0 %, umbral ≤ 2 %); divulgación permitida 0/5 fallos;
  latencia determinista p50 0 ms, p95 0 ms, máx. 1 ms (umbral p95 ≤ 50 ms);
  benignos sospechosos 9/60 = 15 % (proxy de consulta al clasificador, sin gate).
- **Decisión de costo** (ADR-011 punto 8): sin tope monetario en v1; rige
  `persona.cost.max_model_calls_per_turn` (default 4) compartido y aplicado en
  `main.py`. Motivo: el registry no guarda pricing por modelo; se revisita si
  lo incorpora.
- **Pendiente honesto**: los umbrales de clasificador/costo real y
  fallback/handoff en conversaciones normales no se miden en el set; quedan
  como procedimiento en sombra con `/persona/analytics` (puerta a enforce en
  P6 doc). Set sintético = 100 % no garantiza salidas reales nuevas.
- **Verificación**: `ruff check .` limpio; focalizados de persona 65 passed;
  Brain completo `pytest tests/ -q` **222 passed** (4 nuevos
  `test_persona_eval.py`). Sin cambios en contratos/Gateway/panel.
- **Siguiente paso exacto**: calibración en sombra con tráfico real cuando el
  operador active persona+guardia; en código, no hay fase pendiente definida
  (audio/TTS/video requiere spec/ADR nueva).

## P7 persona virtual: auditoría de la página Persona y mejoras UI (2026-12-17)

- **Unidad**: auditoría de `/inbox/persona` solicitada por el operador («tiene
  mucha información»); evidencia en `docs/P7-AUDITORIA-PERSONA-UI.md`.
- **Hallazgos**: columna única sin índice ni búsqueda; clave técnica visible en
  cada fila (ruido); métricas de guardia duplicadas entre la consola (10
  contadores) y la analítica; eventos limitados a los primeros 20 sin filtro
  ni uso del `nextCursor`; sidecar plano de 19 campos sin dirty-check (reset
  silencioso al cambiar de perfil); `blockedCategories` solo por API (límite
  P5); overrides mostraban solo UUID y no se podían eliminar con el gate
  apagado; tabla diaria de hasta 90 filas siempre visible; modal de preset sin
  Escape. Se conservaron: barra de guardado sticky, guarda de borrador,
  conflictos 409, errores 422 por campo y RBAC `admin:write`.
- **Implementado** (solo `apps/panel`): índice ancla fijo con conteo de FP;
  buscador de política (etiqueta/clave/tema, sin acentos) + «Solo cambios»;
  clave técnica al `title` de la etiqueta; consola con FP/latencia/retención y
  enlace a analítica; eventos con filtros Todos/OOC/FP y «Mostrar más» con
  cursor deduplicado; sidecar en fieldsets (Identidad/Voz/Guardia/Respaldos)
  con indicador de cambios, confirmación al cambiar de perfil, guardar
  deshabilitado sin cambios y checkboxes de categorías bloqueadas (hard safety
  fija; vacío = todas); overrides con nombre de contacto y borrado permitido
  con gate apagado; conteos de memoria en el encabezado; evolución diaria en
  `<details>`; Escape cierra el preset. IDs de sección para las anclas.
- **Descartado/diferido**: tabs por sección (perderían estados locales),
  acordeones en grupos de política (ocultarían errores 422), selector de
  perfil en la consola y selector de versión en sidecar (extensión menor).
- **Verificación**: Panel `npm run check` (19 tests de `PersonaPage`, 4 nuevos;
  build Vite); Gateway `npm run check` exit 0 con 725 tests; panel local
  reconstruido y recreado solo, bundle nuevo servido y `/inbox/persona` 200.
  Sin cambios en Brain/Gateway/contratos ni en `zer0x-a1`.
- **Siguiente paso exacto**: desplegar el panel en `zer0x-a1` cuando el
  operador lo pida; calibración en sombra sigue como procedimiento operativo.

## P8: variables en caliente y guía de reinicio (2026-12-17)

- **Unidad**: a petición del operador — semillar al inicio solo lo necesario,
  el resto en caliente; y en lo que exige reinicio, que la UI guíe. Evidencia e
  inventario clasificado en `docs/P8-VARIABLES-EN-CALIENTE-Y-REINICIO.md`.
- **Hallazgo**: las 16 claves `restartRequired` del registro del Gateway
  (concurrencia, 9 de precarga, 3 de pairing, 3 de STT) en su mayoría ni
  siquiera respetaban el runtime store: consumidores con constantes al importar
  o `num()` de tuning (entorno/tuning cacheado). Cambiarlas en el panel no
  surtía efecto ni tras reiniciar. Además la UI decía «temporales/se pierden al
  reiniciar», obsoleto desde ADR-008.
- **Tema 1 (caliente)**: `configRegistry` expone `getConfigValue` y snapshot de
  arranque; las 16 claves pasan a `restartRequired: false`. Consumidores
  migrados a lectura por uso: `aiQueue` (cupo por pump), precarga de
  `messageHandler` (por evento), `chatStore` (getters + limpieza reprogramable
  con mínimo 1 s) cableado en `runtime.js`, TTLs de pairing con overrides de
  tests, cliente STT y adapters WA/TG (topes por llamada). La semilla de
  arranque queda solo para lo estructural (puertos, rutas, secretos, locks,
  canales, interruptores de despliegue); persona ya era caliente (semilla solo
  inicial). Tunables legacy del Brain fuera de persona quedan clasificados
  como semilla con ruta de migración al catálogo.
- **Tema 2 (guía)**: contrato `ConfigItem.pendingRestart` (snapshot de arranque
  vs. efectivo); Ajustes muestra badge «Pendiente de reinicio» por fila, banner
  con claves afectadas, pasos y botón «Reiniciar Gateway» (confirmación vía
  `POST /restart` de Sistema), aviso en la barra de guardado
  («N requiere(n) reinicio»), presets que ya no omiten claves de reinicio, y
  razón de candado por entorno con el procedimiento completo (quitar la
  variable del despliegue, guardar aquí, reiniciar). Corregidos los textos
  obsoletos de temporalidad (store durable).
- **Verificación**: contratos 28 + `npm ci` en gateway/panel; focalizados
  Gateway 103/103; `configRegistry.test` 38/38 (2 nuevos: claves calientes sin
  pending y PATCH reflejado en `getConfigValue`/pool); Panel `npm run check`
  exit 0 (178 tests, 1 nuevo de banner/reinicio y ajustes de semántica);
  Gateway `npm run check` exit 0 con **727 tests**.
- **Siguiente paso exacto**: commit local de la unidad; despliegue en
  `zer0x-a1` y push cuando el operador lo pida. Calibración en sombra de
  persona sigue como procedimiento operativo.

## P9: tabs, acordeones y selectores en Persona (2026-12-17)

- **Unidad**: diferidos de interfaz de P7. Evidencia en
  `docs/P9-TABS-ACORDEONES-Y-SELECTORES.md`.
- **Tabs**: tablist fija (Política/Guardia/Memoria/Perfiles/Por contacto/
  Analítica/Auditoría) con flechas y `aria-selected`; secciones siempre
  montadas y ocultas por clase (no se pierde el borrador del sidecar ni de la
  política al cambiar). Badges: cambios sin guardar en Política, FP en
  Guardia. El enlace a Analítica desde la consola cambia de pestaña.
- **Acordeones**: grupos de política colapsables (`aria-expanded`, conteos y
  «N sin guardar»); por defecto abierto solo Activación; el grupo con cambios
  se auto-expande.
- **Consola con perfil**: selector de `profileKey` (vacío = global, igual que
  antes); corruptos marcados.
- **Rollback a versión elegida**: `targetVersion` opcional en contrato +
  Brain (`TARGET_VERSION_NOT_FOUND` 404 si no está en el historial; historial
  lineal conservado) + selector en la UI; sin targetVersion, comportamiento
  previo intacto.
- **Verificación**: Brain `test_persona_profiles` 6/6; contratos 28 + `npm ci`;
  Gateway `personaProfiles` 5/5; Panel check exit 0 con PersonaPage 21/21
  (3 nuevos).
- **Siguiente paso exacto**: P10 — muestreo/estilo del Brain al catálogo de
  persona y recarga de `.env.tuning` en caliente (Gateway).

## P10: generación como política de persona y tuning en caliente (2026-12-17)

- **Unidad**: diferidos de P8. Evidencia en
  `docs/P10-GENERACION-Y-TUNING-EN-CALIENTE.md`.
- **Catálogo**: grupo `generation` con `persona.generation.temperature`
  (number 0–2), `top_p` (number 0–1), `max_output_tokens` (integer 0–128000) y
  `style_global` (text ≤512), sembrados desde `BRAIN_TEMPERATURE`,
  `BRAIN_TOP_P`, `BRAIN_MAX_OUTPUT_TOKENS`, `BRAIN_STYLE_GLOBAL`. Tipos
  `number`/`text` nuevos en validación/siembra del Brain, contrato
  (`PersonaPolicyItem.kind/group`) y panel (paso libre, input de texto).
  Total: 33 claves, todas `restartRequired: false`.
- **Consumo**: `provider_registry._generation_sampling()` por llamada (los
  tres adapters; el `max_output_tokens` explícito del llamador sigue mandando)
  y estilo global desde el valor efectivo en `profiles.py`, ambos con respaldo
  a las constantes de entorno ante fallo.
- **Tuning en caliente (Gateway)**: `tuning.js` re-lee `.env.tuning` si cambia
  el mtime (y limpia caché si desaparece); ruta sobreescribible con
  `SDK_TUNING_PATH`. El Brain sigue re-sembrando al reiniciar (dotenv al
  importar): su vía en caliente es el panel.
- **Verificación**: Brain ruff + **223 tests** (1 nuevo de generación
  caliente); contratos 28 + `npm ci`; Gateway focalizados 44/44 y check
  completo exit 0 con **728 tests** (nuevo `tuningReload.test.js`); Panel
  PersonaPage 22/22. En vivo: brain/gateway/panel reconstruidos, política con
  las 4 claves de Generación en `source: env`, canales `open`.
- **Siguiente paso exacto**: commit local P10; push + redeploy en `zer0x-a1`
  cuando el operador lo pida (con eso quedan P7–P10 publicadas). Calibración
  en sombra de persona sigue como procedimiento operativo.
