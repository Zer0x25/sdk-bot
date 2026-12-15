# Backlog de bugs — SDK-Bot

Actualización: 2026-12-15. Fuente inicial:
[baseline F0.1](BASELINE-CONVERSACIONES.md). Esta lista registra defectos concretos;
las funciones nuevas y sus dependencias siguen en [ROADMAP.md](ROADMAP.md).

## Política de trabajo acordada

- Registrar cada bug al detectarlo: ID, evidencia, impacto, prioridad, estado,
  fase de reparación y prueba de aceptación. Inspección no equivale a reproducción.
- Si impide cumplir la especificación o pasar la aceptación de la unidad actual,
  reproducirlo con una prueba enfocada, repararlo y verificar antes de cerrar.
- Si no bloquea la unidad actual, dejarlo abierto y priorizado aquí. La fase
  indicada no puede cerrarse sin resolverlo o acordar explícitamente otro alcance.
- Cerrar con evidencia de la prueba y commit de reparación. No eliminar el registro.
- Hacer un commit local por fase o unidad entregable probada, después de revisar
  el diff y actualizar roadmap/estado/backlog. No incluir secretos ni cambios ajenos.
  La publicación y el despliegue son acciones separadas.

Prioridad: P1 = pérdida de mensajes/control/aislamiento; P2 = resiliencia o flujo
incorrecto de alcance acotado. Estado inicial: **abierto, inspección de código**,
salvo indicación contraria. La evidencia detallada y líneas están en la baseline.

## Registro

| ID | Prioridad | Bug e impacto | Evidencia | Fase límite y aceptación |
|---|---|---|---|---|
| BUG-105 | P2 | **Cerrado 2026-12-15 (commit local de esta unidad):** si Brain o Gateway reiniciaban dentro del mismo arranque después de una salida abrupta, su lógica interna podía recuperar el lock pero el marcador Termux conservaba el PID anterior. Tras el siguiente reinicio de Android, una reutilización del PID ya no coincidía con el marcador y bloqueaba la recuperación segura del lock. | `prepare-lock.js` solo reconciliaba locks de otro `boot_id`; no verificaba un dueño muerto del mismo arranque ni actualizaba su marcador. La regresión `termuxPrepareLock.test.js` cubre dueño muerto/libre, dueño vivo, puerto ocupado, identidad no coincidente y lock del arranque anterior con PID aún vivo. | Reparación Termux: elimina un lock de mismo arranque solo con identidad coincidente, PID muerto y puertos libres; comprueba otra vez lock, marcador y PID antes de borrarlo. `cd apps/gateway && node --test tests/termuxPrepareLock.test.js` pasa 5/5. No se simuló un reinicio físico adicional; la evidencia física existente de BUG-082 sigue aplicando al recorrido de arranque. |
| BUG-104 | P2 | **Cerrado 2026-12-14 (test-only):** el test `handler reset cancels pending messages and waits for active AI and detached enrichment` fallaba de forma intermitente en CI con `ENOTEMPTY, Directory not empty: '/tmp/sdkbot-test-*'` durante el teardown, tumbando el check Gateway de PRs ajenas (dos apariciones: revisión M1 y PR #77). Sin impacto de producto, pero rompe la señal de CI y bloquea merges. | El test avanza los timers mockeados (`t.mock.timers.tick(1000000)`), lo que dispara el guardado diferido de `services/db.js`: un timer que lanza `writeFile`/`rename` asíncronos y queda en vuelo al terminar el test. El `t.after` del helper borra el directorio temporal con `rmSync` mientras el `.tmp` existe; en Linux, entradas creadas durante el borrado recursivo producen `ENOTEMPTY` (no se reintenta sin `maxRetries`). | `fs.rmSync` del teardown usa `maxRetries: 5, retryDelay: 100` en los helpers `tests/helpers/tmpPaths.js` y `tests/helpers/tmpQueue.js` y en los teardowns locales de `db.test.js`, `broadcastService.test.js` y `presenceTracker.test.js` (mismo patrón ya usado en `scripts/sqlite-spike.js`). Aceptación: `messageHandlerReset.test.js` 25/25 ejecuciones encadenadas sin fallo, suites focales de db/broadcast/presence verdes y `npm run check` del Gateway completo en verde. |
| BUG-103 | P2 | **Cerrado 2026-12-14 (fix(stt) `15b97b2`):** toda transcripción STT fallaba con `open() got an unexpected keyword argument 'metadata_errors'`; el gateway descartaba el audio con aviso y el archivo quedaba sin transcript. Preexistente a la migración a Python 3.13 (reproducido idéntico en 3.12 y 3.13), posterior al bump de pins STT (#59). | faster-whisper 1.2.1 (`audio.py:46`) pasa `metadata_errors="ignore"` a `av.open(...)` y av 19.1.0 (resuelto sin pin desde faster-whisper) ya no acepta ese kwarg; av 18.0.0 sí (verificado en CPython 3.12 y 3.13). | Pin `av==18.0.0` en `apps/stt/requirements.txt` (reevaluar al subir faster-whisper) y regresión `tests/test_decode_audio.py` que ejerce el `decode_audio` real sobre un wav generado: falla forzando `av==19.1.0`, pasa con el pin; suite STT 4/4 en Python 3.13. Smoke de transcripción real en la imagen reconstruida: 200. |
| BUG-102 | P2 | **Cerrado 2026-12-13 (M1):** bajo `node --experimental-test-coverage`, el proceso de `adminPairing.test.js` quedaba colgado sin CPU: el helper `readSse` solo comprobaba su deadline al entrar un chunk, así que si el evento esperado no llegaba, `reader.read()` bloqueaba para siempre; y las ventanas QR de prueba de 60 ms expiraban antes de que terminara el render del PNG lentificado por la instrumentación, justo el caso que no producía el evento. | `readSse` corre ahora en carrera contra el deadline (`Promise.race` + `clearTimeout`) y cancela el reader al agotar el tiempo; las ventanas de expiración pasan a 1000 ms con esperas SSE de 10 s. | El fichero pasa de ~90 s colgado/fallando a 3,8 s verde (17/17) bajo cobertura y 17/17 sin cobertura; la suite completa con cobertura termina 688/688. Sin cambios de producto (solo el helper y constantes de `tests/adminPairing.test.js`). |
| BUG-101 | P1 | **Cerrado 2026-12-07 (F11.1):** un `upsert` de wiki sobre un `factId` que ya existía **sobrescribía el valor y su evidencia en silencio** (el `ON CONFLICT DO UPDATE` del alta), perdiendo el hecho anterior sin dejar rastro. Contradecía la regla de la spec §6.2 ("nada se sobrescribe en silencio"): una corrección debe superponerse, no pisar. Pérdida de trazabilidad del dato corregido. | El `upsert` ahora solo crea: si el hecho ya existe en el alcance se rechaza con `MEMORY_FACT_ALREADY_EXISTS` y el llamador debe usar `supersede`, que marca el anterior `superseded` conservando valor y evidencia. | `tests/test_context_memory.py` 26/26, incluida `test_upsert_cannot_silently_overwrite_an_existing_fact`; `pytest tests/ -q` del Brain con 137/137. Evidencia: [F11.1-MEMORIA-CONTEXTUAL](F11.1-MEMORIA-CONTEXTUAL.md). |
| BUG-100 | P1 | **Cerrado 2026-12-07 (F11.1):** la memoria contextual por contacto usaba `factId` como clave primaria **global** de `memory_facts` y como clave única del recibo de idempotencia. Dos contactos que compartieran `factId` se pisaban: el segundo sobrescribía el hecho del primero y perdía su evidencia, y el recibo de idempotencia devolvía el resultado del otro contacto en vez del propio. Es un fallo de aislamiento entre contactos, la misma clase que la clave de deduplicación canónica. | La clave real de un hecho es `(bot_id, contact_id, memory_epoch, fact_id)` y el recibo se indexa por `(bot_id, contact_id, memory_epoch, idempotency_key)`; la evidencia hereda la clave con FK (`PRAGMA foreign_keys = ON`) para no quedar huérfana. El aislamiento es estructural, no solo un filtro en las consultas. | `tests/test_context_memory.py` 25/25, incluidas `test_idempotency_key_does_not_leak_between_contacts`, `test_the_same_fact_id_in_two_contacts_stays_separate`, `test_forgetting_a_fact_in_one_contact_keeps_the_other_contact_copy` y `test_evidence_rows_do_not_outlive_their_fact`; `pytest tests/ -q` del Brain con 136/136 y `npm run check` del Gateway con 677/677. Evidencia: [F11.1-MEMORIA-CONTEXTUAL](F11.1-MEMORIA-CONTEXTUAL.md). |
| BUG-099 | P1 | **Cerrado 2026-12-05:** en la cascada (fallback), al cambiar el modelo (o el proveedor) de un paso, el `<select>` no aplicaba el cambio y la UI parecía confirmar en verde sin persistir. El manejador leía `event.currentTarget.value` dentro del updater de `setCascade`, que corre en la fase de render con `currentTarget` ya en `null` (`TypeError: Cannot read properties of null`). | `RoutingPage.tsx` captura `const value = event.currentTarget.value` de forma síncrona antes de `setCascade`; mismo patrón ya usado en `ProvidersPage`. Prueba de regresión que cambia el modelo del paso 2 y verifica el `PUT /v1/ai/routing`. | Panel `ProvidersPage.test.tsx` 22/22 (nueva prueba de cambio de modelo); `cd apps/gateway && npm run check` con Panel 138/138 y Gateway 664/664. |
| BUG-098 | P2 | **Cerrado 2026-12-05:** el resumen de herencia del asistente llamaba a la ruta legacy `/api/profiles/inheritance`; el bus la interpretaba como la clave de perfil «inheritance» y respondía `404`, por lo que la UI nunca cargaba los overrides. | `api.ts` usa `/v1/profiles/inheritance` (contrato `ProfileInheritanceResponse`); la prueba del asistente ahora verifica datos reales (override y contador), no solo los títulos. | Panel `AssistantPage.test.tsx` 12/12; `cd apps/gateway && npm run check` con Panel 137/137 y Gateway 664/664; verificación live del asistente con enlace a Contactos y 0 mutaciones. |
| BUG-097 | P2 | **Cerrado 2026-12-03:** «Reloj Control Espacio OX» no mostraba teléfono porque el archivo solo tenía su LID, aunque la agenda legacy guardaba `phone` y `lid` en el mismo registro. | `contactPhone` usa primero una identidad archivada. Si no hay ninguna y el registro legacy único coincide por el LID archivado, muestra su teléfono solo cuando es válido y exclusivo de ese registro. Sigue sin crear alias, no altera deduplicación/control y `identityFallback` conserva el LID si no hay nombre. | Focal API/proyección **23/23**; check Gateway **629/629** con Panel **88/88**. Docker real: API `contactPhone=56572545539` y ficha `+56572545539`; WhatsApp reconectado y sin reset. Evidencia: [INBOX-CONTACT-PHONE](INBOX-CONTACT-PHONE.md#bug-097--teléfono-desde-la-agenda-para-lid-only). |
| BUG-096 | P2 | **Cerrado 2026-12-03:** la ficha derecha de la bandeja no mostraba el teléfono de una conversación con nombre aunque existiera un JID de WhatsApp exacto. | `identityFallback` está reservado a conversaciones sin nombre. Se añadió `Conversation.contactPhone` opcional, independiente de `displayName`, derivado de una identidad WhatsApp exacta y única; conflicto, revisión, múltiples valores, formatos inválidos, LID sin teléfono legacy y Telegram devuelven `null`. BUG-097 amplía la fuente al registro legacy único que coincide por LID. La ficha y el drawer muestran `+<dígitos>` o «No disponible». | Raíz **19/19**; Gateway **629/629** con Panel **88/88**; focales API/proyección **23/23** y `ConversationDetails.test.tsx` **1/1**. Docker real: API `contactPhone=56926426947` para Jaime con `displayName`; UI `+56926426947`; Gateway/Panel healthy y WhatsApp reconectado sin reset. Evidencia: [INBOX-CONTACT-PHONE](INBOX-CONTACT-PHONE.md). |
| BUG-095 | P2 | **Cerrado 2026-12-03:** «Preparar resumen y borrador» fallaba a los 5 s con «Tiempo de respuesta agotado» aunque el Brain siguiera generando la asistencia. | El proxy aplicaba el deadline general de 5 s a `POST /v1/conversations/{id}/assistance`; Gateway y Brain ya permitían hasta 90 s. La ruta tiene ahora un deadline propio de 95 s, sin ampliar el resto de rutas. | `panelBoundary.test.js` 26/26, incluyendo espera real de asistencia más allá del timeout general; `cd apps/gateway && npm run check` pasa con Panel 87/87 y Gateway 629/629. Verificación real en Docker: la ruta devolvió 200 en 32,15 s con resumen y borrador, sin enviar ni guardar mensajes. |
| BUG-094 | P2 | **Cerrado 2026-12-03 (commit `ea7354f`, en `origin/main`):** conversaciones WhatsApp sin nombre mostraban el mismo texto genérico aunque el archivo tuviera un teléfono o LID exacto. | `Conversation.identityFallback` deriva solo de identidades archivadas; un teléfono legacy guardado junto a un LID no se trata como alias. Conflicto/revisión, valores inválidos/múltiples y Telegram no muestran fallback. | F7.2: root 19/19 contratos; check Gateway con Panel 87/87, `panelWebBuild` 1/1 y Gateway 628/628; regresión HTTP/proyección 23/23 repetida en el commit; `ConversationList.test.tsx` 2/2; `git diff --check` limpio. Evidencia: [INBOX-CONTACT-IDENTITY-FALLBACK](INBOX-CONTACT-IDENTITY-FALLBACK.md). |
| BUG-093 | P2 | **Cerrado 2026-12-03:** al borrar un proveedor usado por la cascada, la UI no explicaba cómo liberar todas sus filas; elegir otro modelo en la tarjeta podía ocultar que seguía en uso. | La tarjeta bloquea por `providerId`, enfoca el aviso y enlaza a Cascada usando la guarda de borradores. La UI muestra el mismo aviso si el backend responde `PROVIDER_IN_USE`; la protección del Brain permanece activa. | `ProvidersPage.test.tsx` 11/11; lint y typecheck del Panel; Chrome headless sobre el panel local con OpenRouter principal confirmó aviso/enlace y 0 mutaciones IA intentadas; `git diff --check` limpio. No se guardó la cascada ni se borró un proveedor. |
| BUG-092 | P2 | **Cerrado 2026-12-03:** las pruebas del helper de reset dependían del umask del entorno y fallaban con `0002`, aunque el helper rechazaba correctamente permisos de escritura de grupo. | Los fixtures ahora fijan permisos privados explícitos: binarios compilados `0555` y archivos de estado `0600`, sin tocar las validaciones del helper. La reproducción previa fallaba 9/14 con `umask 0002`; con el arreglo pasan ambas suites. | `resetWipeBridge.test.js` y `runtimeResetWipe.test.js`: 14/14 con `umask 0002` y 14/14 con `0022`; el rechazo intencional a un archivo `0666` sigue probado. |
| BUG-001 | P1 | Cerrado F2B.2: WA solo procesaba el primer elemento del lote. | Reproducción de 4bb4ec3 emite 1/3; adaptador actual captura todos los admitidos antes de legacy. | Lote, reinicio y ráfaga 1001 con saturación/redelivery probados; CAPTURA-WHATSAPP-F2B2. |
| BUG-002 | P1 | Cerrado F2B.2: cache RAM no recibía mensajes live. | index conecta archived_message a upsertMessage tras commit; entry real conserva SQLite y reconstruye cache al reentregar tras reinicio. | Dos ciclos reales offline con 3 mensajes, IDs/epoch/seq estables; CAPTURA-WHATSAPP-F2B2. |
| BUG-003 | P1 | Cerrado F2B.2: callbacks de sockets WA reemplazados seguían teniendo efectos. | Reproducción anterior emite mensaje/presencia obsoletos; nuevas guardas cubren mensajes, contactos, historia, presencia, credenciales y STT tardío. | Pruebas con dos sockets y STT suspendido; trabajo previamente admitido puede terminar commit, sin automatizar desde socket reemplazado. |
| BUG-004 | P1 | Cerrado F2C.1: descubrir Chat ID abría getUpdates en paralelo al adapter. | Reproducción de 42b8321 confirma dos lectores. Bus ahora inyecta discoverChatId del mismo adapter; telegramService elimina testAndGetChatId, sin fallback de red. | Pruebas de descubrimiento concurrente/bus activo y entrega normal, cancelación, TTL/límite y token borrador sin nueva lectura. TELEGRAM-DUENO-UNICO-F2C1. |
| BUG-005 | P1 | Cerrado F2C.2: cursor Telegram podía adelantarse sin archivo durable y los IDs JSON grandes perdían precisión. | La captura normaliza antes del worker; mensajes admitidos, evento/proyección y cursor se confirman en una transacción por bot. JSON conserva enteros inseguros como decimal; rollback y redelivery probados. | Migración/reapertura, IDs >2^53, lote inválido atómico y offset posterior al commit; [TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md). El replay cliente se cierra en F2D/BUG-045; el inbox admin sigue BUG-046. |
| BUG-006 | P1 | Cerrado F5.5/F5.8: handoff/pausa podían dejar jobs admitidos activos y enviar globos después del cambio de control. | La barrera valida snapshots en debounce, pool, Brain, typing y cada salida; la integración cubre takeover/cancelación entre globos y envío ya iniciado. | `controlJobs.test.js` y `f58Acceptance.test.js`: job obsoleto no llama Brain, salida incierta queda visible y no se envían globos posteriores. Evidencia: [F5.5](F5.5-JOB-BARRIER.md), [F5.8](F5.8-ACEPTACION-INTEGRADA.md). |
| BUG-007 | P1 | Cerrado F5.7/F5.8: una generación cancelada o una salida parcial podían añadir contexto que no se había enviado. | Brain conserva el borrador por `generation_id`, pero no lo añade al historial legacy antes de la entrega; el contexto conversacional se proyecta desde el archivo y solo incluye salidas aceptadas. | Brain y gateway prueban invalidación, replay idempotente y contexto tras una respuesta aceptada; F5.8 confirma que una cancelación/salida incierta no aparece como diálogo entregado. Evidencia: [F5.7](F5.7-CONTEXTO-IA.md), [F5.8](F5.8-ACEPTACION-INTEGRADA.md). |
| BUG-008 | P1 | Cerrado: la resolución legacy rechazaba sufijos y podía elegir la última fila de una colisión. | El resolver indexa identidades completas, informa colisiones/parciales y los comandos mutables fallan cerrado; Telegram administrativo conserva el adapter de respuesta y dirige objetivos a WhatsApp. | Legacy JSON limitado a identidad WhatsApp completa; el control SQLite sigue usando canal/cuenta exactos. Pruebas de sufijo, colisión, reemplazo de alias y comandos. Evidencia: [BUG-008](BUG-008-RESOLUCION-IDENTIDAD-LEGACY.md). |
| BUG-009 | P1 | Cerrado F2C.2: filtro global Telegram descartaba por `message_id` sin chat. | Se retiró el registro/filtro global del adapter; dedup usa cuenta, chat canónico y `message_id`. Regresión repite ID en dos chats y en el registro global heredado. | Evidencia: [TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md). |
| BUG-010 | P2 | Cerrado: envíos, presencia, menú y helper legacy podían esperar sin deadline. | El adapter aplica 10 s al envío y 3 s a presencia; menú/helper usan 8 s. Los sends durables vencidos quedan `delivery_unknown` y la misma clave no vuelve al proveedor. | Pruebas de timeout, cierre HTTP, ausencia de reintento y estado durable. Poll y `/telegram/test` conservan sus límites previos. Evidencia: [BUG-010](BUG-010-TIMEOUTS-SALIDA-TELEGRAM.md). |
| BUG-011 | P2 | **Cerrado:** `/humano` y `/ia` podían perder la elegibilidad previa o no explicar el bloqueo restante. | El control SQLite conserva acceso; el fallback JSON guarda/restaura el estado previo y usa `neutro` si un handoff antiguo no tiene dato válido. Los comandos explican acceso ignorado y `ignored_all`. | Pruebas de ambos comandos con autoridad JSON y SQLite, permiso permitido, ignorado y neutral. Evidencia: [BUG-011](BUG-011-CONTROL-LEGACY.md). |
| BUG-012 | P2 | Cerrado F5.6: `/notify` usaba el contrato legacy del socket sin clave durable. | El gateway inyecta un `ChannelAdapter`; la ruta conserva jid/mensaje y ahora pasa por `SendMessage`. | Prueba HTTP: rechaza llamadas sin clave, propaga `Idempotency-Key`, política notice y estado outbox aceptado. |
| BUG-013 | P1 | Cerrado F1B: /history del brain eximía API key aunque contenía contexto privado. | main.require_api_key ya exige credencial; test_main verifica denegación y lectura autorizada. | 401 sin/con clave incorrecta, 200 con correcta; health público. Ver registro de cierre. |
| BUG-014 | P2 | **Cerrado 2026-10-22:** tests Brain compartían almacenamiento por suite y podían dejar una conexión/ruta temporal en estado global. | `test_main` y `test_memory` ahora usan DB por caso, cierran SQLite y restauran `DB_PATH`, `BRAIN_MEMORY_DB` y contadores. | Aserciones fijan cada ruta dentro de `tmp_path`; dos procesos simultáneos pasaron 27/27 cada uno con `--basetemp` independiente; suite Brain 41/41 y Ruff limpio. |
| BUG-024 | P1 | **Cerrado en F7.3:** grants v1 no limitaban el administrador legacy. | OAuth ahora exige `admin:write` explícito para toda `/api/*` legacy y la UI legacy; una sesión solo lectura conserva `/inbox/*`. `panelBoundary.test.js` demuestra que status/QR/logs/command/reset no llegan al bus sin grant y que el grant abre status/UI. | Aceptación cumplida en F7.3; suites de panel/gateway y contrato. No hay subroles legacy: ese grant equivale a administración completa. |
| BUG-026 | P1 | Cerrado F2A: reset desde self-chat/panel podía borrar la nueva SQLite sin cerrar su worker. | Hook común prepareFactoryReset; test con DB real comprueba cierre antes de unlink y fallo sin borrado. | Reparado antes de activar archivo; detalle abajo. |
| BUG-027 | P2 | Cerrado F2A: RPC retenía referencias mutables mientras esperaba readiness, permitiendo cambiar payload después de admisión/presupuesto. | Copia JSON al admitir; regresión muta texto antes del dispatch y confirma contenido original. | Reparado en F2A; no usar objetos del caller como cola durable. |
| BUG-028 | P1 | Cerrado F2A: hash sensible al orden de propiedades y calculado sobre marcador oversized confundía contenidos diferentes del mismo tamaño. | Hash de contenido original con claves ordenadas; prueba redelivery con propiedades permutadas y conflicto de dos textos >64 KiB del mismo tamaño. | Reparado F2A antes de persistencia live. |
| BUG-029 | P1 | Cerrado F2B.1: CLI podía borrar tras matar un PID que systemd relanza; detector tampoco reconocía cgroups v2. | Reproducción de stopProcess de 37525a1 con supervisor falso deja vivo un reemplazo. Nueva guarda rechaza supervisión antes de señales/borrado y verifica parada manual. | 14 regresiones de guarda/CLI; cierre y límites en RESET-SEGURO-F2B1. |
| BUG-030 | P1 | Cerrado F2A: index ignoraba SDK_GATEWAY_LOCK_PATH aunque Compose/CLI/inventario lo usan; reset podía no encontrar el proceso vivo. | Smoke aislado reproduce ausencia del lock configurado antes del cambio; entry real ahora crea/borrar ese lock y conserva epoch tras reinicio. | Reparado para coherencia de rutas F2A; no cierra carrera de supervisor BUG-029. |
| BUG-031 | P1 | Cerrado F2B.1: brain ignoraba SDK_BRAIN_LOCK_PATH, ocultando el proceso al CLI con ruta configurada; errores de escritura del lock también se silenciaban. | Hijo Python verifica ruta/PID/remoción; ensure_singleton aborta si no puede publicar lock. | Reparado antes de captura live; dos regresiones, brain 23 tests pasan. Ver RESET-SEGURO-F2B1. |
| BUG-032 | P1 | Cerrado F2B.2: dos connect con loadAuth asíncrono podían instalar primero el socket nuevo y luego uno obsoleto. | Reproducción en 4bb4ec3 confirma sustitución; revisión monotónica de conexión descarta auth atrasado. | Test overlapping connect pasa; mismo commit de cierre F2B.2. |
| BUG-033 | P1 | Cerrado F2B.3: STT legacy no actualizaba el audio archivado. | Reproducción de 7d99f36 deja cinco audios not_requested tras terminar. Ahora se guarda pending/completed/failed y message.updated sobre el ID original antes de legacy. | Mismo ID/huella, redelivery JID/LID, fallo/exceso, purga sin recreación, restart y resultado incierto sin retry probados; MULTIMEDIA-WHATSAPP-F2B3. |
| BUG-034 | P2 | Cerrado F2B.3: caption se guardaba como texto perdiendo tipo de adjunto. | Reproducción de 7d99f36 confirma type=text. Caption opcional en contrato multimedia y normalización con wrappers; copia gateway refrescada. | Tipos/validadores Node22/24, captions literales, límite/oversized y dedup. Texto antiguo sigue legible; forma incompatible nueva se conserva en revisión, sin inventar el tipo perdido. |
| BUG-035 | P2 | Cerrado: el solicitante podía pedir pairing antes de que terminara `connect()`; el refresh QR también descartaba la promesa de conexión. | Callbacks de pairing esperan `connect()`, propagan fallos y preservan el socket durante una ventana QR vigente. | Auth suspendido prueba espera de socket/código y propagación de error; refresh espera conexión y no crea otro socket con QR activo. Sin pairing real. [Evidencia](BUG-035-PAIRING-ASYNC.md). |
| BUG-036 | P1 | Cerrado F2B.3: audios live iniciaban descargas/STT sin límite propio y bufferizaban el adjunto completo antes de validar tamaño. | Reproducción anterior inicia cinco transcripciones bloqueadas simultáneas. Coordinador actual limita cuatro trabajos sin cola, deadline 150 s y acumulación por stream hasta límite de bytes. | Timeout/saturación y proveedor que ignora abort conservando su plaza, exceso de stream sin STT, captura no bloqueada y desconexión probados. BUG-037 añade cancelación física del HTTP en la frontera de descarga; no acredita aceptación live de proveedor/STT. |
| BUG-037 | P2 | **Cerrado 2026-10-22:** Baileys 7.0.0-rc14 omitía `signal` al llamar `fetch`, dejando viva la descarga HTTP tras cancelar STT. | Cada descarga usa un `undici.Agent` privado pasado por la opción `dispatcher` admitida por Baileys; cancelación/deadline destruye el dispatcher y el stream. Final/error/cierre temprano liberan recursos sin tocar `global.fetch` ni `node_modules`. | `whatsappCapture.test.js`: downloader real de Baileys contra HTTP local que no envía headers/body; ocho cancelaciones/deadlines cierran sus ocho sockets y dejan cero activos en cada vuelta. Evidencia: [BUG-037](BUG-037-CANCELACION-BAILEYS.md). No equivale a aceptación live de proveedor/STT. |
| BUG-038 | P1 | Cerrado F2C.1: reconnect/disconnect invalidaban el loop pero dejaban vivo el request getUpdates anterior; audio tardío podía emitir con un ciclo/token sustituido. | Reproducción anterior deja A pendiente tras abrir B. Ciclo actual cancela y espera cierre local antes del siguiente; generación/token capturados y revalidados tras audio. | Connect superados, cierre demorado y STT suspendido probados, sin lectura solapada ni efecto tardío de entrada. No cierra el dispatcher común ni BUG-050/F5. |
| BUG-039 | P1 | Cerrado F2C.1: cambiar token conservaba lastUpdateId del bot anterior, pudiendo confirmar updates de otra cuenta. | Reproducción anterior pasa offset 124 de A a B. Ahora cambia a 1 al cambiar token y conserva RAM al reconectar el mismo. | Prueba A=900, reconnect A=901, B=1. Cursor durable/identidad de cuenta y rotación del mismo bot siguen F2C.2; no se usa token como accountId. |
| BUG-040 | P2 | Cerrado F2C.1: errores JSON de Bot API no-auth relanzaban getUpdates sin backoff, también 4xx. | Reproducción anterior de 500 abre otra consulta inmediatamente. Ahora 4xx paran en standby visible y red/timeout/5xx esperan recuperación cancelable. | 401/404/409 y error 500/red/desconexión probados; sin bucle inmediato ni retry de envío. |
| BUG-041 | P2 | Cerrado F2C.1: setup Telegram parcial borraba token visible al recargar y bloqueaba Chat ID/prueba tras guardar sin ID. | VM del código anterior confirma token parcial vacío, Chat ID readOnly y botón Probar oculto. | VM actual recorre guardar token vacío de ID, recarga, descubrimiento, guardado explícito y desconexión; no es aceptación visual/navegador real. |
| BUG-042 | P2 | Cerrado F2C.1: concatenar cada chunk HTTP como string corrompía caracteres UTF-8 divididos entre chunks. | Reproducción anterior convierte emoji en reemplazos. requestJson acumula bytes y decodifica UTF-8 estricto una vez, con límite 8 MiB. | HTTP local con bytes separados, UTF-8/JSON inválidos y respuesta excesiva; error no entrega lote al adapter. |
| BUG-043 | P1 | Cerrado F5: una respuesta de formato podía reintentar Markdown con el token mutable y enviar al bot reemplazante. | TelegramAdapter captura token, accountId, adminChatId y generación por envío; reintenta solo si esa misma sesión sigue activa. La aceptación tardía se archiva con la cuenta de origen. | Pruebas con transporte controlado rotan A→B antes del 400 y confirman `TG_CONNECTION_CHANGED` sin segundo POST; una aceptación tardía queda archivada en A aunque B cambie también el chat admin. `gateway npm run check`: lint, typecheck, 13 pruebas Vitest, build y 271 pruebas Node. Commit `8a84f8c`; regresiones en `gateway/tests/telegramCapture.test.js`. |
| BUG-044 | P2 | Cerrado F2C.2: descarga Telegram de audio usaba arrayBuffer completo sin límite propio. | Descarga ahora lee por stream, corta al superar STT_MAX_UPLOAD_BYTES y marca failed el mismo mensaje; audio excesivo no invoca STT. | Regresión de stream sobre el límite, estado durable y cero llamadas STT; [TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md). |
| BUG-045 | P1 | Cerrado F2D: el mensaje podía quedar archivado con cursor avanzado y no llegar al pipeline legacy si el proceso caía entre commit y emisión. | SQLite v3 inserta `legacy_dispatch` en la transacción de captura. El pump reanuda pendientes al abrir el canal; la rama respond mantiene pendiente el ACK hasta completar debounce/IA. | Prueba cierra proceso después del commit y antes del wake, reinicia, entrega una vez, persiste ACK y no redespacha tras otra reapertura. Error de handler queda pendiente con backoff. Evidencia: [REPLAY-LEGACY-F2D](REPLAY-LEGACY-F2D.md). At-least-once ante efectos/ACK ambiguos queda BUG-050. |
| BUG-046 | P1 | Cerrado F2C.3: el cursor del chat admin podía avanzar antes de que el comando llegara al pipeline, perdiéndolo ante una caída. | SQLite v15 guarda texto admin normalizado y cursor en la misma transacción; el pump reclama por cuenta/update antes del pipeline, persiste resultado y marca `processing` como `uncertain` al reiniciar, sin repetir efectos. El historial de clientes sigue separado. | Pruebas de reinicio antes del reclamo y tras efecto/antes del ACK, conflicto de identidad y rollback atómico. No es exactly-once: un claim incierto puede requerir revisión manual. [Evidencia](BUG-046-TELEGRAM-ADMIN-INBOX.md). |
| BUG-047 | P1 | Cerrado F2C.2: el adapter podía ejecutar dos veces un comando admin si recibía de nuevo un `update_id` ya confirmado. | La rama admin emitía aunque el archivo devolviera `stale`, mientras los mensajes cliente sí se filtraban por resultado. Regresión vuelve a entregar el mismo update tras el commit. | Solo se ejecutan comandos admin para updates no stale; repetición deja un único despacho. Evidencia en [TELEGRAM-CAPTURA-F2C2](TELEGRAM-CAPTURA-F2C2.md). El inbox durable/crash gap sigue en BUG-046. |
| BUG-050 | P1 | Cerrado F5.6: el replay podía repetir una salida si el proceso caía antes del ACK durable. | `SendMessage` guarda intent y clave en SQLite antes de red. Aceptados no vuelven a llamar al proveedor; `sending` tras reinicio pasa a `delivery_unknown`, que exige conciliación. Campañas viejas sin recibo se pausan. | Transportes falsos cubren timeout, respuesta aceptada, ACK/reinicio, dos claims concurrentes y clave con payload distinto. No es exactly-once del proveedor: su API no admite clave de idempotencia; ambigüedad queda explícita, sin reenvío ciego. [F5.6](F5.6-OUTBOX.md). |
| BUG-051 | P2 | **Cerrado 2026-12-04:** filas anteriores a SQLite v3 no tienen recibo y la migración no puede deducir si el handler legacy ya las vio. | `conversations:legacy-reconcile` genera un informe offline de candidatos sin texto ni identidades remotas. La reconciliación cubre todos los IDs, registra decisión, revisor, fecha UTC y referencia de evidencia, y coincide con el SHA-256 del archivo. | No hay archivo pre-v3 pendiente: producción Docker, Termux y el backup pre-corte están en v17. Reconciliación real offline sobre copia cerrada del backup de producción: 29 candidatos sin recibo, todos `uncertain` (entrega desconocida, sin replay), `status=reconciled`, `readOnly=true`. El informe no reencola ni reproduce. Evidencia: [BUG-051](BUG-051-RECONCILIACION-LEGACY.md). |
| BUG-052 | P2 | Cerrado F2E.1: `sendMessage` de Telegram resolvía una respuesta HTTP 200 `{ok:false}` como éxito, aunque el proveedor había rechazado el envío. | La rama anterior comprobaba únicamente status 200 y analizaba JSON sin verificar `ok`. | Transporte falso devuelve `{ok:false}` con HTTP 200: se rechaza con `TG_SEND_REJECTED` y no aparece fila en SQLite; salida `{ok:true}` queda archivada. Evidencia: [SALIDAS-ACEPTADAS-F2E1](SALIDAS-ACEPTADAS-F2E1.md). |
| BUG-053 | P2 | Cerrado F2E.1: la autoría de un eco WA dependía de si el retorno de `sendMessage` o el evento `fromMe` ganaba una carrera. | Una correlación `sentIds` solo existía después del retorno del socket y cambiaba authorKind a `unknown`; antes del retorno quedaba `external_self`. | El resultado aceptado y los ecos conservan `external_self`; prueba fuerza eco antes del retorno, comprueba una sola fila y el mismo contenido. No atribuye origen IA/operador; eso sigue F5. Evidencia: [SALIDAS-ACEPTADAS-F2E1](SALIDAS-ACEPTADAS-F2E1.md). |
| BUG-054 | P2 | Cerrado F2E.1: `sendMessage` Telegram decodificaba cada fragmento HTTP como texto y podía corromper Unicode dividido entre chunks. | La respuesta Bot API se concatenaba con `body += chunk`, distinto del parser acotado del polling. | El mock divide un emoji dentro de sus bytes UTF-8; el resultado archivado conserva texto exacto y el ID grande. Evidencia: [SALIDAS-ACEPTADAS-F2E1](SALIDAS-ACEPTADAS-F2E1.md). |
| BUG-055 | P2 | Cerrado F2E.2: el log superaba los 50.000 eventos recientes después del backfill bajo tráfico nuevo. | El primer run completo terminó con 50.700 eventos al ingresar 2.700 mensajes desde un snapshot de 50.000. La poda se movió al final de cada transacción que agrega eventos. | La repetición de 1M más dos calentamientos/tres mediciones conserva exactamente 50.000 eventos con watermark `1.002.700`; [evidencia](F2E2-CARGA-COMPLETA.md). F3 debe responder `resync.required` a cursores anteriores a la ventana retenida. |
| BUG-056 | P1 | Cerrado F3.1: los filtros opcionales de la lista llegaban como `null` al RPC y la lectura de todas las conversaciones respondía 503. | Prueba HTTP firmada reproduce la falla con `GET /v1/conversations?limit=20`; el archivo rechazaba `accountId:null` como ID inválido. La API pública omitía esos filtros, pero el objeto del RPC los conservaba. | El worker interpreta null opcional como ausencia; se probó lista sin filtros y con filtros de canal/cuenta, además de las suites de archivo/API. |
| BUG-057 | P2 | Cerrado F3.1: la búsqueda de nombres no coincidía si el operador escribía distinta capitalización. | Regresión HTTP `search=ana` no encontraba el nombre visible `Ana`; la expresión se construía sensible a caja. | Búsqueda Unicode insensible a caja devuelve el contacto correcto, sin buscar texto del mensaje ni exponer identidades. Prueba F3.1. |
| BUG-058 | P2 | Cerrado F4.1: el primer typecheck de la nueva bandeja encontró un icono de ficha sin importar en `InboxPage`. | `UsersRound` se usaba en el panel contextual, pero no estaba en la importación de `lucide-react`; el check TS falló antes del build. | Import agregado; `panel:typecheck`, pruebas Vitest y build Vite pasan. Es un defecto de compilación de la fase actual, cerrado antes del commit F4.1. |
| BUG-059 | P2 | Cerrado F4.1: el check global de ESLint fallaba después de compilar la bandeja. | El lint recorría `panel/web/dist` y analizaba el bundle ES module como CommonJS; también detectó escapes innecesarios en la prueba de servido del build. | Se excluyó el artefacto generado y se simplificó la expresión de prueba. `npm run check` completo y build Docker de la fase pasan. |
| BUG-060 | P2 | Cerrado F4.1: el runner Node incluía el setup de Vitest como si fuera otra prueba del gateway. | La carpeta `panel/web/src/test` hizo que `node --test` descubriera `setup.ts`, que solo instala matchers y generaba un warning de formato ESM. | El setup se movió a `src/vitestSetup.ts`; Vitest lo carga explícitamente y `node --test` deja de ejecutarlo como prueba. |
| BUG-061 | P2 | Cerrado F4.1: el build Docker fallaba al instalar paquetes detrás del CA de red de este entorno. | `npm ci` falló dentro de la imagen base con `Exit handler never called` a los 73 s, incluso serial; el host resuelve npm y confía en `NODE_EXTRA_CA_CERTS`, pero la imagen limpia no tiene ese CA. | El builder acepta un BuildKit secret opcional y lo asigna a `NODE_EXTRA_CA_CERTS` solo durante `npm ci`. Build se valida con TLS verificado y el cert no queda en capas ni en la imagen. |
| BUG-062 | P1 | Cerrado en unidad de seguridad después de F4.1: dependencias de medios transitivas de Baileys tenían avisos DoS/proceso-crash; `sharp@0.35.3` (high) y `music-metadata@11.14.0` (moderate). | `npm audit --omit=dev` y `npm ls` los ubicaron bajo `@whiskeysockets/baileys@7.0.0-rc14`; no los introdujo la UI. | `npm audit fix` movió solo el lockfile a `sharp@0.35.5` y `music-metadata@11.16.1` sin cambiar rangos directos. Auditoría completa y de producción limpias; suites y Docker verificadas. Evidencia: [DEPENDENCY-SECURITY-BUG-062](DEPENDENCY-SECURITY-BUG-062.md). |
| BUG-063 | P2 | Cerrado F4.2: reintentar una página con cursor vencido podía repetir el mismo 410 y dejar la lista sin salida. | Al rastrear los estados de paginación, la acción de error volvía a pedir `nextCursor`. | CURSOR_EXPIRED/DATA_EPOCH_MISMATCH ahora vuelven a leer la primera página; una prueba de UI simula 410 y verifica la recarga sin cursor. |
| BUG-064 | P2 | Cerrado durante la validación de PR #4: Gateway CI ejecutaba Vitest con Node 22.13 aunque `jsdom@30.1.3` requiere Node 22.22.2 y su `undici@8` no inicia en 22.13. | En la reejecución de Actions, Vitest no pudo iniciar el worker y `undici/lib/interceptor/decompress.js` lanzó `Cannot read properties of undefined (reading 'bind')`; los archivos de prueba no llegaron a ejecutarse. | Gateway CI usa Node 22.22.2/24; contratos conservan Node 22.13/24 y el mínimo del runtime no cambia. Lint, tipos, panel, SQLite, 269 pruebas y smoke pasan en Gateway con Node 22.22.2. |
| BUG-065 | P2 | Cerrado durante la validación de PR #4: una prueba de publicación durable dependía de que `setImmediate` cediera tiempo suficiente al worker. | Actions Node 24.22.0 falló 1/269 con `published=[]` tras el RPC; la notificación committedEvent llega en un mensaje distinto del worker. | La prueba espera la notificación real con timeout y usa un RPC posterior como barrera antes de comprobar el silencio de duplicados. Las 269 pruebas pasan en Node 24.22.0. |
| BUG-066 | P2 | **Cerrado 2026-10-22:** la primera ejecución de CI de una PR generada por Release Please quedaba `action_required` con 0 jobs. | PR #15 v0.6.1 fue creada después de fusionar la corrección en PR #14. Run 39848651391 se disparó una sola vez con `workflow_dispatch`; los cinco jobs terminaron `success` y GitHub asoció los check runs con PR #15. No hubo run `pull_request` en aprobación ni reejecución. | `ci.yml` ignora solo los dos archivos generados por Release Please en `pull_request`; `release-please.yml` despacha el CI completo en la rama de release. Verificado sin `RELEASE_PLEASE_TOKEN`. |
| BUG-067 | P2 | Cerrado en el seguimiento del release de F4.2: Release Please recibía `draft`, parámetro que la acción no acepta, y emitía una advertencia en cada ejecución. | Run 39417735553 advierte `Unexpected input(s) 'draft'`; la acción v4 acepta `token`, `config-file` y `manifest-file`, entre otros. `draft: true` era válido en la configuración del paquete. | Se eliminó el input inválido de la acción. BUG-069 registra la decisión posterior de publicar el release al fusionar su PR. |
| BUG-068 | P2 | Cerrado: cada merge ejecutaba CI en la PR y otra vez en `main`; además, el deploy automático seguía esperando un runner Homelab retirado. | PR #5 tuvo CI en PR (39419195197) y en `main` (39419533797); PR #2 repitió CI en PR (39419585612) y en `main` (39419950921). Deploy 39420078908 quedó en cola sobre `self-hosted`. | CI corre en PRs hacia `main` y permite ejecución manual; se quitó el trigger `push` de `main` y el workflow de deploy. Release Please conserva su trigger `push` para actualizar releases. |
| BUG-069 | P2 | **Cerrado 2026-10-22:** los borradores históricos v0.3.0 y v0.4.0 seguían visibles aunque v0.5.0 y v0.6.0 ya estaban publicadas. | La prevención `draft: false` está configurada; Releases API confirmó ambos drafts antiguos y `git ls-remote` confirmó que no tenían tags. Se eliminaron solo los drafts v0.3.0/v0.4.0, sin tocar tags ni releases publicadas. | Releases API ya no lista v0.3.0/v0.4.0; v0.5.0 y v0.6.0 siguen publicadas. La anomalía histórica de PR #6/#8 que originó los drafts queda reconciliada. |
| BUG-070 | P2 | Cerrado F4.3: el replay de más de 50 mensajes tras una desconexión podía dejar un hueco visible entre mensajes recientes e historial en caché. | La UI solo consultaba la página más reciente de 50 mensajes; el snapshot anterior quedaba más atrás. | F4.3 pagina el replay hasta solapar el snapshot cargado. Pruebas verifican 51 mensajes, ancla estable y un segundo evento durante un fetch activo. CI 39485451344, head del PR a390c71 (código f7c3acc). |
| BUG-071 | P2 | **Cerrado:** `/ignorar contactos de agenda` podía inflar el total con registros alias o controles ya ignorados. | El camino SQLite cuenta conversationId distintos y solo suma transiciones efectivas a `addedCount`; el total incluye conversaciones únicas que quedan ignoradas. | Archivo SQLite real: alias JID/LID, contacto previamente ignorado y segunda ejecución idempotente. Evidencia: [BUG-071](BUG-071-RESUMEN-IGNORAR-AGENDA.md). |
| BUG-072 | P2 | **Cerrado 2026-10-22:** `/telegram/test` podía duplicar una sonda después de una respuesta ambigua. | Con cuenta activa, la prueba usa `TelegramAdapter.sendMessage` y el outbox común. El token borrador conserva la sonda directa; `delivery: unknown` incluye destino/clave y el panel conserva la clave sin token y exige confirmación antes de otro envío. | Pruebas cubren selección del sender activo, respuesta ambigua, sonda directa de borrador y confirmación persistente tras recargar antes de guardar el Chat ID. La idempotencia del puerto común está cubierta en `outboundIntent.test.js`. [Evidencia](BUG-072-SONDA-TELEGRAM.md). Sin proveedor real ni atención a clientes por Telegram. |
| BUG-073 | P2 | **Cerrado F5.8:** el eco propio de WhatsApp podía marcarse como salida humana si el ACK tardaba más de 500 ms. | La observación queda pendiente mientras exista un envío local `sending` al mismo destino; consulta el ID aceptado o agota la ventana acotada de 5 s. | Pruebas cubren ACK a más de 500 ms, salida externa y timeout de la ventana. Evidencia: [BUG-073](BUG-073-ECO-WHATSAPP-ACK-LENTO.md). |
| BUG-074 | P2 | **Cerrado 2026-10-22:** respuestas durables de `generations` en Brain ya tienen retención y límite de payload activo. | Brain conserva el borrador 7 días, convierte la expiración en tombstone y lo mantiene 30 días más; el replay expirado devuelve 409 sin llamar al proveedor. | Máximo de 64 KiB por respuesta y 5000 respuestas activas; al llegar al cupo no se llama al proveedor. Barrido al inicio, cada hora y antes de acceder al ledger; `secure_delete`, checkpoint WAL y VACUUM periódico limpian páginas. Ruff y 39 pruebas Brain pasan, incluyendo replay dentro/fuera de ventana y poda. Evidencia: [BUG-074](BUG-074-GENERATION-RETENTION.md). |
| BUG-075 | P2 | **Cerrado 2026-10-22:** salidas `delivery_unknown` de IA/operador tienen consulta autenticada, decisión auditada y panel de conciliación sin reenvío. | La API expone solo la conversación del actor y no incluye idempotency key ni resultado crudo. `accepted` exige ID remoto, valida texto contra eco archivado cuando existe y materializa autoría antes de mover watermark; `rejected` deja entradas sin atender para nueva selección. Conflicto de owner devuelve 409. | Gateway cubre éxito, rechazo, mismatch, permisos/owner y no envío; UI cubre rechazo con nota y comprueba una sola llamada de envío. `future_only` no cambia; `process_pending` permanece bloqueado hasta resolver. Evidencia: [BUG-075](BUG-075-OUTBOUND-RECONCILIATION.md). Sin canal/proveedor real. |
| BUG-076 | P2 | **Cerrado 2026-10-22:** `process_pending` conserva los nombres de origen disponibles. | SQLite v16 mantiene `pushName`/`savedName` aparte del sobre de ruta hasta 24 h desde `ingested_at`; no guarda en esa columna teléfono, JID, LID ni otros metadatos. La identidad de replay sigue derivándose del archivo. | Migración v15 backfillea solo filas recientes aún pending/waiting; purga al iniciar, cada minuto, al consultar/liberar y al omitir. F6.3 integrado confirma nombres, contexto y perfil sin aceptar identificadores de ruta. Evidencia: [BUG-076](BUG-076-RESUME-METADATA.md). |
| BUG-077 | P1 | Cerrado F6.3: importación/cutover del control rechazaba archivos SQLite v10. | El flujo integrado creó reporte y snapshot con schemaVersion 10, pero `buildControlImportReport` y `beginControlImport` solo permitían hasta v9; la aceptación se detenía antes del cutover. | Ambos validadores aceptan v10. El flujo integrado F6.3 completa el cutover y el resto del recorrido; pruebas enfocadas de importación pasan. Evidencia: [F6.3](F6.3-FLUJO-CONVERSACION.md). |
| BUG-078 | P2 | Cerrado F6.3: intents de salida que quedaban en `sending` tras un crash no se recuperaban al iniciar una base ya migrada a v10. | La transición a `delivery_unknown` se ejecutaba solo durante la migración v9→v10; el siguiente reinicio de una base v10 dejaba el intent bloqueado en `sending`. | La recuperación se ejecuta al iniciar después de aplicar migraciones, para cualquier esquema actual. La prueba de reinicio verifica que pasa a `delivery_unknown` y exige conciliación explícita, sin reintentar el envío. Evidencia: [F6.3](F6.3-FLUJO-CONVERSACION.md). |
| BUG-079 | P1 | **Cerrado 2026-10-22:** el outbox retenía payload, destino y respuesta del proveedor indefinidamente. | SQLite v17 agrega huella de payload/redacción. Los intents sin iniciar vencen a 24 h; contenido/destino/resultado/control se redactan después de 90 días; terminales se purgan después de 180 y los inciertos conservan un tombstone no reejecutable hasta conciliación. El checkpoint incluye las filas completas. | `outboundIntent.test.js`: frontera 90/180 días, 410 sin reenvío, conflicto con payload distinto, protección/reconciliación de `delivery_unknown`, expiración antes del claim y migración v16→v17. Evidencia: [BUG-079](BUG-079-RETENCION-OUTBOX.md). |
| BUG-080 | P2 | **Cerrado 2026-10-22:** recibos de takeover, cortes/importaciones, cursores y cuarentenas ya tienen una política explícita. | La purga elimina recibos `completed`/`failed` a los 180 días desde su cierre (fallback a `created_at`); `taking_control` nunca vence automáticamente. Importaciones/snapshots de rollback, cursores monotónicos y cuarentenas sin resolver se conservan porque no existe un flujo seguro de poda/revisión. F8.4 compara los cuatro ledgers y bloquea divergencias sin exponer huellas. | `conversationRecovery.test.js`: límite exacto +1 ms, takeover pendiente conservado, metadatos antiguos preservados y cuatro bloqueos independientes de restore sin hashes. `cd apps/gateway && npm run check`; evidencia: [BUG-080](BUG-080-RETENCION-METADATOS.md). |
| BUG-081 | P2 | **Cerrado F4.4 2026-10-22:** al crecer conversaciones y contactos, el documento se alargaba y los resultados quedaban fuera de listas con scroll propio. | El layout de bandeja solo imponía una altura mínima; Contactos renderizaba páginas en una tabla sin límite vertical. Ambas vistas requerían pulsar un botón para pedir la página siguiente. | Bandeja e historial tienen altura limitada al viewport; conversaciones y contactos usan scroll propio y cargan por `IntersectionObserver`, conservando botón accesible y recuperación de cursores vencidos. Panel: lint, typecheck, 46 pruebas, build Vite y `git diff --check` pasan. No incluye revisión visual en navegador real. [F4.4](F4.4-LISTAS-INFINITAS.md). |
| BUG-084 | P1 | **Cerrado 2026-12-03 (fix fusionado en `5544a8f`, PR #23):** WhatsApp quedaba en reconexión continua tras un rechazo 405. | En Baileys rc14, una prueba de handshake con credenciales efímeras dio 405 con la revisión incluida y recibió QR con la revisión vigente de WhatsApp Web. | Tras un 405 el Gateway consulta una revisión web distinta con plazo de 8 s y reintenta una vez. Si falla, publica el motivo en el estado y conserva las credenciales. `whatsappReconnect.test.js` pasa 5/5: un solo reintento, parada en `standby` ante otra revisión inválida y backoff normal posterior. |
| BUG-086 | P1 | **Cerrado en el commit local de esta unidad:** un handoff `human` sin `ownerId` o asignado a otro operador podía aceptar un envío sin TakeControl explícito; `control:override` bastaba para enviar como el owner. | `SPEC-OPERATIVA-V1.md` §3–4 requiere propietario igual al actor antes de enviar; override sirve para reclamar/liberar, no para sustituir takeover en un envío. Ruta de sesión, claim del outbox y UI permitían las variantes sin dueño/otro dueño. | Ruta y worker exigen owner igual al actor incluso con override; la UI bloquea el envío y deja tomar control al owner vacío o al operador con permiso de override. `controlService.test.js` cubre bloqueo de envío directo, takeover normal y takeover explícito de override; `outboundIntent.test.js` rechaza owner vacío/ajeno con override (25/25 combinadas). `App.test.tsx` cubre owner ajeno (27/27). Check final `cd apps/gateway && npm run check`: Panel 75/75, `panelWebBuild` 1/1, Gateway 624/624, lint, typecheck y build pasan. |
| BUG-087 | P2 | **Cerrado en el commit local de esta unidad:** el hilo no explicaba ni bloqueaba el envío cuando la política individual era `ignored`, y ocultaba TakeControl aunque la especificación permite tomar el control para detener IA. | `SPEC-OPERATIVA-V1.md` §3 permite takeover con `ignored`, pero prohíbe el envío manual hasta quitar la regla; `App.test.tsx` reproducía el estado `ignored/human`. | La bandeja deshabilita el envío y el hilo explica el bloqueo; TakeControl permanece disponible. Regresión `App.test.tsx` 27/27; check final pasa con Panel 75/75 y Gateway 624/624. |
| BUG-088 | P2 | **Cerrado en el commit local de esta unidad:** la devolución a IA podía ofrecer opciones sin advertir que políticas visibles bloquearían la automatización; los cambios de política podían dejar la advertencia basada en sesión cacheada. | `SPEC-OPERATIVA-V1.md` §3–4 obliga a reevaluar acceso, `ignored_all`, pausa, revisión y ciclo; el aviso genérico previo dependía de cargar la vista previa de pendientes. | El panel presenta antes de ambas opciones los bloqueos locales conocidos (contacto ignorado, `ignored_all`, revisión, pausa global o chat resuelto); `policy.updated` y resync invalidan `panel-session`. `App.test.tsx` cubre advertencia con pausa global e invalidación por evento (27/27); check final pasa: Panel 75/75, Gateway 624/624, lint/typecheck/build. |
| BUG-089 | P2 | **Cerrado 2026-12-02:** la respuesta del hilo no vinculaba el borrado del borrador a la confirmación correlacionada del envío; el texto confirmado quedaba listo para duplicarse y un `202` sin `messageId`/`clientMessageId` coincidente podía mostrarse como enviado. | El callback de confirmación ahora valida ambos IDs y captura conversación/revisión del borrador. Un ACK de otra conversación no puede borrar texto recién escrito; errores definitivos y entregas inciertas conservan el borrador. | `App.test.tsx` cubre confirmación coincidente, error definitivo y respuesta sin correlación. `inbox-send.integration.test.tsx` cubre ACK lento después de cambiar de chat, respuesta perdida y permiso ausente; 3/3 enfocados. Check integrado: panel 84/84, `panelWebBuild` 1/1, Gateway 626/626, lint, typecheck y builds. Transporte simulado; sin entrega real. |
| BUG-090 | P2 | **Cerrado 2026-12-02:** el proxy aplicaba al envío humano el límite general de 5 s aunque el proveedor puede confirmar más lento; la llamada del navegador tampoco tenía deadline propio sobre fetch y lectura de respuesta. | El corte prematuro podía convertir una confirmación válida en incertidumbre. La API ahora limita la llamada completa a 25 s; el proxy deja 20 s solo para `POST /conversations/:id/messages` y mantiene 5 s en otras rutas. Timeout, fallo de red, respuesta inválida y 5xx no disparan reintento. | `panelBoundary.test.js` fuerza una respuesta lenta que pasa el plazo general y prueba que otras rutas siguen venciendo en 5 s; `api.test.ts` cubre deadline, 503 y ausencia de deadline en otros POST (3/3). Check integrado: panel 84/84, `panelWebBuild` 1/1, Gateway 626/626, lint, typecheck y builds. |
| BUG-091 | P2 | **Cerrado 2026-12-02:** en móvil, al entrar al hilo el foco quedaba en la fila de la lista que se desmonta y al volver no se restauraba a la conversación seleccionada. | `AppShell` conserva la conversación de retorno y transfiere el foco al botón de regreso y a la fila correspondiente; escritorio conserva el foco de la lista. | `focus.spec.ts` verifica apertura/regreso con teclado a 320×720, 390×844 y 1440×900 (3/3). El informe de viewports y límites está en [F4-MOVIL-TECLADO](F4-MOVIL-TECLADO.md); no se duplica aquí. |
| BUG-092 | P1 | **Cerrado en el commit `9ba6a87`:** `/ignorar agenda` (y el botón del panel) solo ignoraba a los contactos que ya tenían conversación en SQLite; el resto quedaba sin efecto y el resumen no lo advertía. Ojo: el número colisiona con el BUG-092 de permisos de reset de la línea 40; se conserva por historial y esta corrección posterior se registra como BUG-093. | Con el control SQLite activo, `ignoreAllAgendaContacts` proyectaba cada contacto con `setNumberState`, que resuelve el destino en el archivo y falla con `CONTROL_TARGET_NOT_FOUND` si no existe conversación; el catch descartaba el contacto en silencio. La rama legacy sin SQLite sí marcaba el JSON. | Ante `CONTROL_TARGET_NOT_FOUND`, la rama SQLite provisiona la conversación del contacto de agenda ya ignorada (`provisionAgendaContact` con las identidades exactas phone/lid, sin inventar alias), la misma vía que usa la página de Contactos para contactos sin charla. `ignoreAgendaContacts.test.js` suma un contacto de agenda sin conversación previa y exige `addedCount`/`totalIgnored` 2/2 con la segunda corrida idempotente; el conteo BUG-071 existente no cambia. Verificación en vivo: 721 contactos de agenda en el despliegue Docker local, 0 ignorados antes del arreglo. |
| BUG-093 | P1 | **Cerrado en el commit local de esta unidad:** la ficha Contactos de Sistema contaba solo `contacts_db.json` y mostraba 720 neutros / 0 ignorados aunque las conversaciones SQLite ya estaban ignoradas; además el panel solo permitía ignorar la agenda. | Con la autoridad SQLite activa, `buildStatus` contaba `estado` legacy y no la proyección efectiva de `/v1/contacts` (conversación vinculada o JSON sin conversación). | `/status` y `/metrics` usan `buildStatusEffective()` con la misma vinculación exacta de agenda v1 y fallback legacy si SQLite no responde; el selector Agenda del panel invoca `/quitar agenda`, `/permitir agenda` o `/ignorar agenda` (la línea de comandos sigue siendo la acción). `statusServer.test.js` cubre vinculado ignorado + no vinculado ignorado = 2; `ignoreAgendaContacts.test.js` cubre allowed/neutral masivos sin cambiar modo global. Check `apps/gateway`: 695/695. |

## Revisión previa a F7 — 2026-10-21

- F6.4 tiene evidencia parcial: captura WA inbound una vez; el takeover local
  devolvió `CONTROL_AUTHORITY_NOT_ACTIVE` porque el runtime conserva autoridad
  `legacy`. El contacto de prueba volvió a `neutro` y `ignored_all` no cambió. No
  iniciar F7 hasta completar el corte verificado y el smoke restante. El dry-run
  live inicial bloqueó el corte: 43/1007 registros importables, 962 sin destino
  exacto y 2 identidades ambiguas. Se añadió `--exclude-no-conversation` y una
  segunda ejecución clasificó explícitamente los 962 contactos sin destino como
  excluidos; siguen 2 ambigüedades teléfono/LID. No se aplicó staging ni corte;
  resolver ambas parejas explícitamente antes de reintentar. Evidencia:
  [F6.4](F6.4-SMOKE-CANAL.md) y [F5.3](F5.3-STAGING-CUTOVER.md).
- Antes de implementar contactos con operadores limitados, cerrar BUG-024 o dejar
  explícito que el primer alcance de F7 sigue siendo solo administrador.
- Antes de declarar paridad de comandos Telegram, resolver BUG-008 (resolución
  exacta en el camino legacy); BUG-046 ya se cerró en F2C.3. BUG-010/011 ya
  cierran sus fallos locales de salida/control legacy. Telegram sigue como canal
  administrativo y no se afirma aceptación de atención a clientes por ese canal.
- BUG-035 ya cierra la carrera async de pairing; la aceptación real de proveedor
  sigue sin probarse. BUG-072 permite solo un reintento manual tras advertencia y
  confirmación; no agrega reintentos automáticos. BUG-075 entra en F7
  solo si se expone conciliación de `delivery_unknown`; BUG-076 antes de exigir
  paridad de contexto para replays antiguos.
- BUG-006/007 ya están cerrados con evidencia F5.5/F5.7/F5.8; se corrigió su estado
  en esta revisión. BUG-074 se cerró con retención, límites y replay sin proveedor;
  los pendientes de CI/release quedan registrados para sus alcances. BUG-051 sigue
  siendo puerta antes de migrar un archivo runtime preexistente.
- Actualización 2026-10-22: F6.4 quedó completada con el recorrido live de
  WhatsApp, la revisión de contexto por traza de código y la regresión integrada
  F6.3 (1/1). No se conservó el cuerpo JSON literal de la petición live. Telegram
  de atención a clientes se excluye del alcance acordado; las identidades ambiguas
  siguen en cuarentena. Ver [F6.4](F6.4-SMOKE-CANAL.md).

## Clasificación para la unidad activa

F2C.1 cierra BUG-004/038/039/040/041/042. Evidencia en
[TELEGRAM-DUENO-UNICO-F2C1](TELEGRAM-DUENO-UNICO-F2C1.md). F2C.2 cierra
BUG-005/009/044/047 y la porción de archivo Telegram de BUG-008. La resolución
legacy de BUG-008 se cerró después con identidad completa y rechazo de parciales;
ver [evidencia](BUG-008-RESOLUCION-IDENTIDAD-LEGACY.md). F2D cierra BUG-045 para captura→handler. F2E.1 cierra
BUG-052/053/054 para respuestas aceptadas/eco; F2E.2 cierra BUG-055 y acota el log
reciente; F3 debe detectar cursores expirados; BUG-046 ya está cerrado en F2C.3.
BUG-043 está cerrado; BUG-050 está cerrado en F5.6; BUG-051 es puerta antes de migrar
un archivo preexistente. BUG-010 quedó cerrado después con deadlines para las
salidas legacy Telegram; ver [evidencia](BUG-010-TIMEOUTS-SALIDA-TELEGRAM.md).
F2B.3 conserva BUG-033/034/036/037 cerrados; BUG-037 valida cancelación HTTP local,
sin convertirla en aceptación live de proveedor/STT.
BUG-035 async pairing queda cerrado; aceptación real sigue pendiente. F3.1 cierra
BUG-056/057. BUG-024 sigue antes de
operadores limitados; BUG-014 antes de Python paralelo. F3.2 implementa replay SSE
y `resync.required` para cursores expirados sin retener el archivo sin límite. F4.1
cierra BUG-058/059/060 de UI y BUG-061 de instalación Docker detrás de CA. La
unidad de seguridad cerró BUG-062; F4.2 cierra BUG-063 al recuperar cursores de
lista vencidos. BUG-064 corrige el mínimo Node de las pruebas del panel en Gateway
CI y BUG-065 elimina una carrera en la prueba del evento durable. El perfil de carga completo
requiere repetición con 2 CPU/4 GiB;
el host medido tenía 3 CPU/10,45 GiB. No extrapolar archivo/polling a control, roles, salida durable
ni carga/aceptación completa F2.

F5.7/F5.8 implementan el contexto explícito y pasan aceptación integrada sintética.
BUG-073 y BUG-074 están cerrados con pruebas locales; los cierres no se basan en
canales ni archivos runtime.

## Cerrados

- **BUG-004/038–042 — F2C.1:** descubrimiento por observación del owner, ciclo HTTP
  sin solapamiento local, cursor RAM separado al cambiar token, backoff/4xx,
  setup parcial y UTF-8 fragmentado. Reproducciones de 42b8321; 233 tests gateway
  Node22/24 y 97 sobre dependencias Docker offline. Commit:
  `git log --grep="close F2C.1"`. [Evidencia](TELEGRAM-DUENO-UNICO-F2C1.md).

- **BUG-005/009/044 — F2C.2:** cursor e ingreso Telegram son atómicos por bot,
  IDs JSON conservan precisión, el filtro global por ID se elimina y la descarga
  STT se limita por bytes. Migración/reapertura, rollback/redelivery, namespace de
  mensajes y audio excesivo se prueban con fixtures. [Evidencia](TELEGRAM-CAPTURA-F2C2.md).

- **BUG-047 — F2C.2:** una redelivery stale del chat admin ya no reejecuta el
  comando heredado; la regresión vuelve a entregar el mismo update tras el commit y
  confirma un único despacho. BUG-046 cierra después el crash gap con el inbox
  separado de [F2C.3](BUG-046-TELEGRAM-ADMIN-INBOX.md).

- **BUG-033/034/036 — F2B.3:** actualizaciones durables de STT, captions por tipo
  y trabajos acotados. Reproducción anterior, 218 tests gateway/15 contratos en
  Node22/24 y 72 tests en imagen nueva de producción sin red. Commit:
  `git log --grep="close F2B.3"`. [Evidencia y límites](MULTIMEDIA-WHATSAPP-F2B3.md).

- **BUG-001/002/003/032 — F2B.2:** lotes y cache live tras commit, guardas de
  socket/reconexión solapada. Reproducción del adapter previo con transporte falso
  y regresiones contra SQLite/entry real. Gateway 204 tests Node22/24 y 52 en
  dependencias Docker sin red. Commit: `git log --grep="close F2B.2"`.
  [Evidencia y límites](CAPTURA-WHATSAPP-F2B2.md).

- **BUG-029 — cerrado (P1, F2B.1):** preflight de gateway y brain rechaza servicio
  supervisado o inspección no verificable antes de señales/borrado. Procesos
  manuales se comprueban por entrada/inicio de PID y parada efectiva; cambios de
  lock/PID abortan. Reproducción del código anterior y 14 tests de guarda/CLI,
  incluido worker SQLite real temporal. No se paró ningún supervisor real.
- **BUG-031 — cerrado (P1, F2B.1):** brain publica el lock configurado, crea padre,
  falla si no puede escribirlo y solo elimina el propio. Dos tests nuevos, suite
  secuencial de 23 pasa. No cambia memoria/proveedores. Commit de ambos cierres:
  `git log --grep="close F2B.1"`. Evidencia y límites de supervisión/plataformas:
  [RESET-SEGURO-F2B1](RESET-SEGURO-F2B1.md).

- **BUG-026 — cerrado (P1, F2A):** prepareFactoryReset registrado por el gateway
  espera cierre del archivo en panel y self-chat, antes del borrado. Fallo aborta
  sin tocar DB; la nueva regresión de reset usa SQLite real en temporal. No se
  hizo un reset de usuario. Commit de unidad: `git log --grep=BUG-026`.
- **BUG-027 — cerrado (P2, F2A):** copia inmutable de argumentos al admitir RPC;
  test cambia referencia original antes del dispatch y comprueba texto persistido.
  Commit de unidad: `git log --grep=BUG-027`.
- **BUG-028 — cerrado (P1, F2A):** fingerprint canónico previo a normalización
  oversized; redelivery con diferente orden deduplica, textos originales distintos
  del mismo tamaño se reportan en cuarentena. `git log --grep=BUG-028`.
- **BUG-030 — cerrado (P1, F2A):** index ahora usa SDK_GATEWAY_LOCK_PATH y crea
  directorio padre; prueba de entry real dos arranques, PID correcto, apagado 0 y
  lock eliminado. Reproducción anterior en evidencia de F2A. `git log --grep=BUG-030`.

Evidencia de estos cierres: [ARCHIVO-CONVERSACIONES-F2A](ARCHIVO-CONVERSACIONES-F2A.md).
BUG-016, cerrado en diseño F0.3, ahora tiene ejecución JID/LID contra repositorio
SQLite real en F2A; falta captura de aliases live antes de cerrar F2 completa.

- **BUG-025 — cerrado (P1, F1B):** Docker copiaba gateway completo y .dockerignore
  no excluía panel/.env, pudiendo incluir credenciales OAuth/cookie/servicio en la
  imagen. Inspección de COPY y exclusiones; se añadió gateway/panel/.env.
  Verificación con canary ficticio de build, sin archivos de usuario. Evidencia
  de exclusión en imagen en FRONTERA-AUTENTICADA-V1. Commit F1B:
  `git log --grep=BUG-025`.

- **BUG-013 — cerrado (P1, F1B):** /history estaba exento de API key. Se retiró la
  exención y se sustituyó la prueba que la exigía por lectura de contenido real
  con credencial y 401 sin/con clave incorrecta; / y /health continúan públicos.
  Ruff y 21 tests brain pasan en copia temporal, sin llamadas IA. Commit F1B:
  `git log --grep=BUG-013`. Evidencia: [FRONTERA-AUTENTICADA-V1](FRONTERA-AUTENTICADA-V1.md).

- **BUG-019 — cerrado (P2, F1B):** decodeURIComponent de cookie y parseo de Referer
  estaban fuera de try; datos dañados lanzaban excepción. Reproducido contra panel
  de f0d2b13. Ahora cookie inválida devuelve 401 y Referer inválido deniega origen.
  La cookie se busca por nombre exacto y se comprueba expiración finita. Regresiones
  panelBoundary pasan. Commit F1B: `git log --grep=BUG-019`.

- **BUG-020 — cerrado (P1, F1B):** OAuth aceptaba userinfo sin verificar ID estable,
  HTTP OK ni correo verificado; requests sin timeout y error crudo en respuesta.
  Versión anterior acepta fixture verified_email=false con 302/cookie. Ahora exige
  ID/correo confirmado, rechaza con 401, timeout explícito de 10s por fetch y error
  saneado. Test OAuth simulado valida rechazo/éxito/state de un uso, sin Google real.
  Commit F1B: `git log --grep=BUG-020`.

- **BUG-021 — cerrado (P1, F1B):** faltaban ';' entre cookieFlags y Expires/Max-Age;
  `Secure Expires=...` y `Secure Max-Age=0` no son atributos Secure válidos.
  Reproducido contra salida anterior; ahora se delimitan correctamente los atributos
  de login/logout. Regresión comprueba cookie HttpOnly/Lax/Path/Secure/Expires y
  logout Max-Age=0. Prueba HTTP Node, sin afirmar comportamiento de navegador real.
  Commit F1B: `git log --grep=BUG-021`.

- **BUG-022 — cerrado (P1, F1B):** request-target absoluto no perdía su host al
  reemplazar el prefijo /api; new URL lo usaba como upstream fuera del gateway.
  Reproducido: HTTP absolute-form al panel alcanza segundo servidor local.
  Reparación: usar pathname/query normalizados y permitir solo origen HTTP del
  gateway configurado en el proxy. Regresión alcanza interno y cero veces externo.
  Commit F1B: `git log --grep=BUG-022`.

- **BUG-023 — cerrado (P1, F1B):** producción/auth forzada sin OAuth caía al panel
  abierto; bus trataba red/loopback como autorización, incluso en bind expuesto.
  Ahora panel requerido sin credenciales devuelve 503; v1 no concede dev como
  fallback. Bus requiere firma en producción/bind no loopback y siempre para v1.
  Sin secreto solo persiste compatibilidad legacy de desarrollo en loopback.
  Test prueba ambas puertas y acceso local anterior. Compose exige secreto común.
  Commit F1B: `git log --grep=BUG-023`.

- **BUG-015 — cerrado (P2, F0.2):** el primer prototipo del experimento podía ocultar
  la excepción original con otra durante cleanup. Detectado por lint y corregido:
  errores agregados tras cerrar workers/temporales. Lint limpio; fallo simulado
  tras escribir conserva el error, termina con código 1 y no deja estado temporal,
  probado en Node 22.13.0 y 24.19.0. Evidencia: [SQLITE-SPIKE.md](SQLITE-SPIKE.md).
  Commit: `f69ac1d` (F0.2).

- **BUG-016 — cerrado en diseño (P1, F0.3):** la clave de deduplicación propuesta
  usaba rawChatId mientras el mismo hilo puede observarse por JID/LID. Un mismo
  providerMessageId con esos dos valores produciría dos claves. Reparación: usar
  canonicalIdentityId por cuenta, con aliases verificados y conflicto bloqueante;
  rawChatId queda como procedencia. ARCHITECTURE/ADR/SPEC alineados y escenario
  DEDUP-01 revisado (clave vieja distinta, clave canónica idéntica). No es una
  reparación de DB runtime: F2 debe ejecutar el caso contra captura/repositorio.
  Commit: cierre F0.3, identificado por `git log --grep=BUG-016`.

- **BUG-017 — cerrado (P2, F1A):** openapi-typescript convertía propiedades
  opcionales con default (overrideOwner/resumePolicy/limit) en obligatorias, mientras
  AJV aceptaba omitirlas. Reproducido con compilación de `{expectedVersion:'2'}`
  como ReleaseRequest. Reparación: defaultNonNullable=false; schema es autoridad,
  sin aplicar defaults ni mutar input. Regresión TS positiva de omisión y pruebas
  runtime con objetos congelados. Se ensayó reactivar la opción: typecheck falla;
  también se comprobó que --check rechaza un artefacto alterado. Evidencia:
  [CONTRATOS-V1.md](CONTRATOS-V1.md). Commit F1A: `git log --grep=BUG-017`.

- **BUG-018 — cerrado (P2, F1A):** el validador compartido de bytes dependía del
  global Buffer de Node y fallaba al faltar ese global, lo que impediría consumirlo
  en el frontend previsto. Reproducido: OutgoingText lanza TypeError en vez de
  validar. Reparación: TextEncoder estándar. Regresión sin Buffer acepta el límite
  Unicode y rechaza exceso UTF8. Es simulación del global ausente en Node, no prueba
  de bundle/navegador; esa integración sigue en F4. Evidencia:
  [CONTRATOS-V1.md](CONTRATOS-V1.md). Commit F1A: `git log --grep=BUG-018`.

BUG-005/009/012/043/044/045/047/050/052/053/054/055/066/069/072/084/092 están
cerrados. El pendiente activo de migración se limita a BUG-051 (revisión de un
archivo preexistente real). BUG-072 quedó cerrado
como herramienta administrativa y no prueba atención a clientes. La carga F2E.2
pasó con el perfil limitado Linux x64 de 2 CPU/4 GiB; no prueba hardware físico
equivalente ni Windows/Termux. Checks verdes no demuestran escenarios fuera de su
alcance.

## Cierre F2E.2 — Repetición bajo 2 CPU/4 GiB — 2026-10-22

- El ensayo completo bajo cgroup v2 terminó en el commit ejecutado
  `949c22f6f2396069a34f28b3e86306d548840bce`, con 2 CPU, 4 GiB y swap desactivado.
  Importó 1M mensajes a 1.249 msg/s y completó dos calentamientos, tres mediciones
  de 150 s, validación SQLite y saturación.
- Los tres runs medidos tuvieron cero fallos y cumplieron latencias, event loop p99
  y RSS (máximo 430 MiB). Saturación rechazó 100 de 1.100 consultas y 131 de 800
  solicitudes por bytes, sin adelantar cursor TG ni crear mensajes.
- El scope tocó el máximo de 4 GiB (`memory.events max=2230`, `oom=0`, `oom_kill=0`);
  el límite de memoria y la presión quedan explícitos en la evidencia. No se probó
  hardware físico equivalente, Windows/Termux, canales reales ni datos de usuario.
- Informe: [F2E2-CARGA-COMPLETA](F2E2-CARGA-COMPLETA.md) y
  [resultados por run](../apps/gateway/docs/evidence/F2E2-load-report-2cpu4g-20261022.json).
- Verificación: `cd apps/gateway && npm run check` (lint/typecheck limpios,
  Panel 44/44, build servido 1/1, Gateway 400/400) y `git diff --check` limpio.
  Fase 2 cerrada para el perfil medido; el trabajo queda en un commit local, sin push.


- **BUG-082 — cerrado (validado en reinicio físico Termux, 2026-12-04):** tras
  un reinicio, un PID de lock reutilizado por otra aplicación puede producir
  `EPERM` y bloquear brain o gateway. El launcher registra ID de arranque y
  PID; retira únicamente un lock coincidente de otro arranque y con puertos
  libres. Locks sin identidad comprobable requieren revisión. El supervisor
  arranca con `flock` para evitar instancias duplicadas. Se verificaron casos
  con fixtures de otro arranque, mismo arranque, PID distinto y puerto ocupado;
  además, reinicio de brain y respuestas HTTP locales. Validación física: tras
  reiniciar Android (`boot_id=c181eb37…`, `up 11 min`) Termux:Boot levantó los
  tres servicios; los marcadores `gateway/.gateway.lock.termux-owner` y
  `brain/.brain.lock.termux-owner` registran el `bootId` y PID nuevos, un solo
  proceso por componente (gateway pid 404, brain 406, panel 412), sin bucle
  `GATEWAY_ALREADY_RUNNING`, `ready=true` y panel HTTP 200. No se observó
  inestabilidad bajo batería en la ventana validada.

- **BUG-083 — corregido:** el gateway podía intentar reinicios interactivos de
  systemd cuando heredaba variables que no demostraban ser dueño de una unit.
  `systemdScope.js` detecta el ámbito y la propiedad de la unit antes de delegar;
  las órdenes incluyen `--no-ask-password`. Las pruebas usan fixtures de
  cgroups, locks y llamadas simuladas, sin reiniciar servicios del host.

- **BUG-085 — cerrado como integración dormida:** el journal persistente,
  recovery fail-closed, recibo durable de Brain y drenaje de escritores y
  procesos ya están integrados. La solicitud firmada y confirmada `/reset`
  queda fuera de la espera de drenaje sobre sí misma, mientras las operaciones
  anteriores todavía bloquean y las solicitudes nuevas reciben 503. La
  retención diaria del archivo ahora se cancela y drena dentro de `quiescing`,
  antes de purgar Brain. También se detiene el timer de limpieza de metadatos de
  SQLite y el cierre del almacén de adjuntos espera la limpieza asíncrona de
  archivos ausentes antes de permitir la purga. El cierre coordinado también
  drena el transport de logs al final y bloquea el wipe si ese cierre falla;
  el watcher de salud Brain cancela y drena su consulta en vuelo al entrar en
  `quiescing`. El runtime ya entrega al coordinador el inventario validado y
  la primitiva Linux; la imagen compila el helper en una etapa separada y lo
  instala root-owned en una ruta fija. Compose comparte el lock de Brain en el
  volumen de estado y expone los perfiles a Gateway en solo lectura. La guarda
  adquirida en bootstrap se conserva para el preflight y el wipe. Esto está
  integrado pero sigue dormido: `FACTORY_RESET_DISABLED` bloquea bus, CLI y
  confirmación de self-chat, y no se ha ejecutado Brain ni el borrado.
  Los logs de Brain y su configuración de proveedores/claves quedan protegidos;
  el aviso ahora dice que se conservan, porque Brain sigue activo y el recibo
  exige `providers: "preserve"`.
  La revisión del set de writers no encontró otro escritor fuera de las
  barreras registradas; J4 pasa 12/12 y la matriz de logs 7/7 en contenedores
  y volúmenes desechables. El dispatcher del reinicio ya acepta únicamente un
  `RESET_RESTART_PENDING` completo, espera el fin de la respuesta HTTP y es
  idempotente. Self-chat envía el acuse antes del drenaje y su handler deja la
  barrera de trabajo antes de invocar el coordinador. El lifecycle excluye del
  drenaje solo al handler que confirmó realmente el reset; otros mensajes
  concurrentes siguen drenándose. Si llega por un pump durable, el reset espera
  hasta que el pump confirme el ACK; un ACK incierto cancela el reset antes de
  purgar. El acuse saliente de WhatsApp también tiene timeout y cancela el
  borrado si su resultado queda incierto. El apagado omite flushes tras comenzar
  el reset. La prueba aislada proceso-a-proceso cubre el dispatch, la salida del
  proceso anterior y la finalización del journal por el bootstrap de reemplazo.
  El PR #42 se integró como `5c216c9`; CI de Gateway, Brain y contratos pasó, y
  la revisión estática integral no encontró bypass ni recovery que vuelva al
  runtime normal con journal incompleto. Mantener el reset deshabilitado. La
  activación queda fuera de BUG-085: antes habrá que comprobar el valor efectivo
  de `BRAIN_RESET_STATE_ENABLED` cargado desde `brain/.env` y revisar el entorno
  de despliegue en una unidad separada. No se ejecutó una purga real. Evidencia
  en `SESSION-STATE.md`.
