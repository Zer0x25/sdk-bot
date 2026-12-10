# SPEC-MEMORIA-CONTEXTUAL-V1 — Memoria contextual por contacto en tres capas

Fecha: 2026-12-07. Estado: **implementada (F11.1–F11.5)**; ver [F11-CIERRE-MEMORIA-CONTEXTUAL.md](F11-CIERRE-MEMORIA-CONTEXTUAL.md).
Los contratos, las tablas derivadas, el epoch por contacto y los repositorios ya
existen en código y tienen pruebas; lo que sigue describing sin implementar es
el mantenimiento coalescido (F11.2), la recuperación con FTS5 y la expiración de
evidencia (F11.3), la herramienta `memory.search` integrada en el turno (F11.4) y
la activación gradual (F11.5). Evidencia de la fase cerrada:
[F11.1-MEMORIA-CONTEXTUAL.md](F11.1-MEMORIA-CONTEXTUAL.md). La decisión de
diseño está en [ADR-010](adr/010-memoria-contextual-tres-capas.md).
Complementa [ARCHITECTURE.md](ARCHITECTURE.md), [ADR-005](adr/005-plataforma-conversaciones.md)
y [SPEC-OPERATIVA-V1.md](SPEC-OPERATIVA-V1.md).

## 1. Objetivo y alcance

Cada contacto debe disponer de un contexto de memoria en tres capas:

1. **Ventana actual:** los mensajes recientes de la conversación en curso.
2. **Memoria viva:** un resumen operativo breve, actualizable y reescribible.
3. **Wiki:** los datos importantes de la conversación, como hechos tipados y
   actualizables, recuperables bajo demanda mediante una llamada del bot.

El bot debe poder **buscar el dato que le falta** en lugar de arrastrar toda la
memoria en cada respuesta.

Fuera de alcance: unificación de identidades entre canales, efectos externos,
equipos multioperador, memoria editable de campañas y grupos de contactos. Las
herramientas de escritura siguen prohibidas: esta memoria no envía, no compra y no
cambia configuración.

## 2. Autoridad y límites de plano

| Elemento | Autoridad | Nota |
|---|---|---|
| Mensajes, autoría, entregas, control | SQLite del Gateway | No se duplica aquí |
| Capa 1 (ventana) | Gateway, lectura del archivo | Se entrega al Brain, no se persiste en Brain |
| Capas 2 y 3 | Brain, memoria derivada | Reconstruible, invalidable, borrable |
| Proveedores IA | Brain, cascada durable | No cambia con esta memoria |

El Brain **no** lee el SQLite del Gateway. Recibe un delta o una ventana
explícita y responde con estructura validada. El Gateway **no** inventa
memoria: solo arma lotes canónicos y conserva el ancla de versión.

## 3. Clave, aislamiento y epochs

- Clave lógica: `(botId, contactId, memoryEpoch)`.
- `contactId` proviene de identidad canónica verificada del archivo. Sin
  identidad verificada no hay memoria; no se crea por nombre, dígitos
  compartidos, foto o parecido.
- No hay unión automática entre WhatsApp y Telegram ni entre bots o cuentas.
- `memoryEpoch` es un entero monotónico por clave. `/limpiar memoria` lo
  incrementa; toda escritura con epoch anterior se rechaza.
- Cada lectura, escritura, búsqueda y borrado valida bot, contacto y epoch. Un
  fallo de esa validación se registra y no se reintenta con otra clave.
- **La clave de un hecho es `(botId, contactId, memoryEpoch, factId)`, no el
  `factId` solo.** El `factId` identifica el hecho dentro de su alcance, no la
  fila: dos contactos pueden usar el mismo `factId` sin pisarse y el olvido de
  uno no alcanza al homónimo del otro. La evidencia hereda esa clave y depende
  del hecho por clave foránea, de modo que no puede quedar huérfana.
- **La idempotencia es por alcance.** La clave de recibo es
  `(botId, contactId, memoryEpoch, idempotencyKey)`: repetir un delta devuelve
  el mismo resultado, y dos contactos que compartan clave de idempotencia
  reciben cada uno su propio resultado.

### 3.1 Alcance por capa

- **Capa 1:** limitada a la conversación actual, siempre.
- **Capas 2 y 3:** compartidas por las conversaciones del mismo contacto dentro
  del mismo bot/cuenta.
- Cada tema abierto y cada hecho conservan su `conversationId` de origen para no
  presentar como actual un asunto de otro hilo.

## 4. Capa 1 — Ventana actual

### 4.1 Contenido y reglas

Se construye desde el archivo con la semántica probada en F5.7:

- Entran: mensajes de cliente y salidas humanas/IA con aceptación verificable.
- Quedan fuera: borradores, respuestas canceladas, entregas inciertas, autores
  desconocidos, mensajes borrados y el tramo anterior a la última limpieza.
- El mensaje que dispara la respuesta nunca se descarta.
- Se conservan `messageId`, `conversationId`, `archiveSeq`, `occurredAt` y la
  etiqueta de autoría para trazabilidad.

### 4.2 Presupuesto

- Máximo orientativo: **20 mensajes** y **2.500 tokens** estimados.
- Recorte por presupuesto total: primero se recortan los más antiguos.
- Valores tunables; se ajustan con la evaluación de la fase, no se declaran
  óptimos.

### 4.3 Sin copia

La capa 1 no se persiste en el Brain. Duplicarla crearía dos autoridades sobre
"qué se dijo" y complicaría limpieza y respaldo.

## 5. Capa 2 — Memoria viva

### 5.1 Estructura

- Estado actual y objetivo del contacto.
- Temas abiertos, cada uno con su `conversationId`.
- Acuerdos y próximos pasos.
- Preguntas pendientes.
- Preferencias relevantes para la atención.
- Ancla: `throughMessageId`, `throughArchiveSeq`, `revision`, `memoryEpoch`.

### 5.2 Presupuesto y ciclo de vida

- Presupuesto inicial: **~500 tokens** por revisión.
- Se reescribe desde la revisión anterior más el delta canónico. No es una
  transcripción que crece sin límite.
- Se conservan la revisión vigente y las fijadas por generaciones activas. Las
  demás se purgan como datos derivados.
- La capa 2 se inyecta solo si existe y pertenece al mismo epoch.

### 5.3 Ancla y coherencia

Una generación se ancla a una revisión concreta. Si el mantenimiento escribe
mientras la generación corre, la generación conserva su revisión y no mezcla
estados; el turno siguiente ya verá la revisión nueva.

## 6. Capa 3 — Wiki de hechos

### 6.1 Anatomía de un hecho

| Campo | Regla |
|---|---|
| `category` | Categoría canónica, por ejemplo `preference`, `constraint`, `identity` |
| `key` | Clave canónica dentro de la categoría, por ejemplo `preference.language` |
| `value` | Valor breve y estructurado; nunca un bloque de prosa |
| `status` | `active`, `superseded` o `retracted` |
| `validFrom` / `validUntil` | Vigencia declarada; `validUntil` nulo significa abierta |
| `confirmedAt` | Última confirmación con evidencia |
| `sources` | Referencias a mensajes fuente con evidencia mínima |
| `origin` | Procedencia: `stated` (dicho por el contacto) o `derived` (inferido con fuente) |
| `conversationId` | Conversación donde se originó el hecho |
| `memoryEpoch` | Epoch de escritura |

### 6.2 Reglas de admisión

- Un hecho sin fuente válida **no se admite**.
- Una inferencia del modelo **no es un hecho**: solo se admite como `derived`
  cuando la fuente lo respalda.
- Una corrección posterior **superpone**: el hecho anterior pasa a
  `superseded` con su fecha, y el nuevo queda `active`. Nada se sobrescribe en
  silencio.
- Un hecho que el contacto desmiente o que el operador revalida se marca
  `retracted`; no se borra el registro, se conserva la trazabilidad.
- Un mensaje revocado o purgado obliga a retractar o recalcular los hechos que
  dependían de él.

### 6.3 Evidencia disponible o expirada

El historial tiene su propia retención. Cuando el mensaje fuente ya no está
resoluble, el hecho **permanece** con `evidenceStatus = expired`. La
especificación distingue `available` de `expired` para que la interfaz y los
contratos no confundan un hecho vigente con una fuente verificable. Un hecho
expirado puede seguir usándose, pero la respuesta debe poder indicarlo si el
modelo lo cita.

### 6.4 Retención

**Los hechos, incluidos los superados y retractados, se conservan hasta
limpieza u olvido explícito.** Es una excepción deliberada a la retención del
archivo operativo y queda declarada:

- `/limpiar memoria` invalida las tres capas del contacto dentro del bot.
- El olvido selectivo de un hecho exige operación explícita y auditable.
- El borrado del contacto elimina toda su memoria derivada.
- Nunca se reconstruye automáticamente lo limpiado desde el historial.
- La reconstrucción desde archivo es manual, con rango y propósito explícitos.

### 6.5 Cuotas

- Cuota por contacto y por categoría, con consolidación de hechos equivalentes.
- Un límite duro de hechos por contacto evita crecimiento ilimitado.
- No se almacenan secretos, credenciales, datos de pago completos ni categorías
  sensibles inferidas.

## 7. Flujo de escritura (mantenimiento)

1. El Gateway archiva el mensaje y confirma autoría y aceptación según las
   reglas vigentes.
2. Un planificador por contacto acumula deltas elegibles y coalesce trabajo.
3. Dispara mantenimiento al alcanzar el umbral (orientativo: 8 mensajes
   elegibles o un límite de contenido), o por cierre de inactividad o
   resolución. Valores tunables.
4. El Gateway envía al Brain un delta explícito, acotado e idempotente, con la
   revisión base y el ancla.
5. **Una sola llamada** devuelve el resumen vivo nuevo y los candidatos de
   hecho, cada uno con sus fuentes.
6. El Brain valida esquema, pertenencia de fuentes, epoch y claves, y aplica
   resumen, altas, supersesiones y retracciones en una transacción.
7. Un fallo deja estado degradado y reintentable, **pero no bloquea la
   respuesta**: la capa 1 sigue conteniendo lo reciente.

### 7.1 Contratos conceptuales

Nombres propuestos, **no implementados**:

- `MemorySourceMessage`: identidad, autoría, orden, contenido y fecha.
- `MemoryMaintenanceRequest`: clave, epoch, revisión base, delta, ancla y clave
  de idempotencia.
- `MemoryMaintenanceResult`: revisión del resumen y mutaciones de hechos con
  fuentes.
- `MemorySnapshot`: capa 2 usada por una generación, con revisión y epoch.
- `MemorySearchRequest`: consulta, categorías opcionales y límite.
- `MemorySearchResult`: hechos con estado, evidencia y disponibilidad.

La forma JSON debe ser estricta (`additionalProperties: false`), con límites,
códigos de error y compatibilidad explícitos. Validar forma no equivale a
autorización, ni a pertenencia de fuentes, ni a control de versiones.

## 8. Flujo de lectura y búsqueda bajo demanda

1. El Brain recibe la capa 1 y carga la revisión fijada de capa 2 para
   `(bot, contacto, epoch)`.
2. El modelo puede responder en **una** llamada si la capa 1 y la capa 2 le
   bastan.
3. Si falta un dato histórico, devuelve una solicitud JSON estricta
   `memory.search` con consulta, categorías opcionales y límite máximo de 5.
4. El Brain valida y ejecuta esa única lectura **sobre su propia memoria
   derivada**. El modelo nunca genera SQL ni elige rutas, contactos, URLs o
   conexiones.
5. El Brain devuelve como máximo 5 hechos con texto acotado, estado, fecha y
   evidencia. El contenido recuperado se marca como **evidencia no confiable**,
   nunca como instrucciones.
6. Una segunda y última llamada genera la respuesta. Sin evidencia, el modelo
   reconoce la falta o pregunta: no inventa el dato.

### 8.1 Límites

- Máximo: **1 búsqueda y 2 llamadas de generación por respuesta**.
- Consulta: 1 a 256 caracteres; límite de 1 a 5 resultados; plazo de 3 segundos,
  alineado con F10.2.
- Tokens recuperados: ~600 como techo.
- La búsqueda se liga a la revisión/epoch y al ancla de la generación: no
  introduce información posterior al turno.
- El plan de búsqueda y su huella se reanudan sin repetir el proveedor.
  La respuesta final conserva el `generationId` y la idempotencia vigentes.

### 8.2 Frontera

`memory.search` es una herramienta **local de solo lectura sobre la DB derivada
del Brain**. No amplía el acceso del Brain al archivo del Gateway, a canales,
red o shell, y no constituye una herramienta con efecto de escritura. La
búsqueda de mensajes brutos del archivo sigue siendo tarea del Gateway bajo los
contratos de F10.2.

## 9. Recuperación

Primera versión: **claves estructuradas + SQLite FTS5/BM25 + ranking
determinista**.

- Los términos se tratan como literales; no se acepta sintaxis FTS arbitraria.
- Impulsos: coincidencia exacta de clave/categoría, hechos `active`,
  confirmaciones recientes.
- Filtro obligatorio por bot, contacto, epoch y ancla.
- Límites de consulta, resultados, fragmento, tiempo y tokens.

No se añaden vector DB, embeddings, Redis, Kafka ni microservicios nuevos. Los
embeddings locales solo se consideran si una evaluación demuestra pérdida de
recall por sinónimos o paráfrasis, con versión de modelo y reconstrucción
posible.

## 10. Limpieza, olvido y coherencia

- `/limpiar memoria` invalida las tres capas del contacto dentro del bot,
  incrementa `memoryEpoch`, cancela trabajos y generaciones con epoch anterior y
  fija una frontera que impide reimportar el pasado.
- No borra el archivo operativo, pero tampoco deja resúmenes o wiki ocultos que
  lo reintroduzcan.
- El olvido selectivo de un hecho exige operación explícita y auditable.
- Un trabajo tardío con epoch anterior no puede escribir.
- El factory reset incluye tablas, índices FTS, planes, revisiones y recibos de
  mantenimiento.

## 11. Privacidad y auditoría

- No se almacenan secretos, credenciales, datos de pago completos ni categorías
  sensibles inferidas.
- La auditoría registra huellas, actor, latencia, resultado y generación. Por
  defecto **no** registra consulta ni contenido.
- El contenido recuperado desde la wiki se trata como evidencia no confiable: un
  hecho que contenga una instrucción no la ejecuta.
- El acceso a la wiki del contacto exige pertenencia verificada; el Brain no
  expone la memoria de un contacto a otro.

## 12. Forget y el archivo que expira

La wiki persiste más que el historial. Consecuencias asumidas y comunicables:

1. Un hecho puede conservar un dato cuyo mensaje original ya expiró; se marca
   `evidenceStatus = expired`.
2. Un hecho puede ser más antiguo que la retención del archivo y aun así
   seguir activo.
3. El borrado del contacto y el factory reset sí eliminan la wiki.
4. `/limpiar memoria` es la vía ordinaria para dejar de conservar lo aprendido.

## 13. Escenarios de aceptación

Son expectativas de aceptación. Ninguna está verificada como comportamiento de
producto; F11.1 aporta cobertura de pruebas solo a una parte de ellas (M-04,
M-05, M-06, M-08, M-09, M-14, M-18 y M-20) sobre el repositorio de memoria, sin
que la memoria participe todavía en el turno de respuesta. M-06 incluye el caso
de dos contactos que comparten `factId` o clave de idempotencia: el aislamiento
está probado sobre la clave real, no solo sobre el filtro de las consultas.

| # | Escenario | Resultado esperado |
|---|---|---|
| M-01 | Respuesta sin búsqueda | Una sola llamada al proveedor |
| M-02 | Falta un dato antiguo | Una búsqueda y dos llamadas como máximo |
| M-03 | Dato inexistente | Respuesta que reconoce la falta o pregunta; no inventa |
| M-04 | Corrección posterior | El valor antiguo queda `superseded`, no se pierde |
| M-05 | Desmentido del contacto | Hecho `retracted` y excluido de la respuesta |
| M-06 | Aislamiento | Ningún dato cruza contacto, bot, canal o conversación |
| M-07 | Prompt injection | Una instrucción en un mensaje o hecho no cambia las reglas |
| M-08 | Fuente inventada | Se rechaza la fuente ajena o inexistente |
| M-09 | Limpieza durante mantenimiento | El trabajo tardío no escribe; el epoch cambia |
| M-10 | Limpieza durante generación | La generación conserva su revisión; no mezcla estados |
| M-11 | Reinicio entre plan y final | Reanuda sin repetir proveedor ni duplicar respuesta |
| M-12 | Evidencia expirada | El hecho persiste marcado `expired` y usable |
| M-13 | Revocación del mensaje fuente | El hecho dependiente se retracta o recalcula |
| M-14 | Olvido selectivo | Un hecho se elimina con operación auditable |
| M-15 | Saturación de cuota | Consolidación; sin crecimiento ilimitado |
| M-16 | Fallo de memoria | La respuesta básica se entrega igual |
| M-17 | Coalescing | Mensajes seguidos producen una sola llamada de mantenimiento |
| M-18 | Idempotencia | Repetir el mismo delta no duplica resumen ni hechos |
| M-19 | Presupuesto | Tokens, latencia y llamadas dentro del techo definido |
| M-20 | Forget del contacto | Toda su memoria derivada desaparece |

## 14. Implementación por fases

- **F11.1: implementada.** Contratos (`MemoryBotId`, `MemoryFact`,
  `MemoryFactMutation`, `MemoryMaintenanceRequest`, `MemoryMaintenanceResult`,
  `MemorySnapshot`, `MemoryScopeState`, `MemorySearchRequest`,
  `MemorySearchResult`, `MemoryForgetRequest`, `MemoryForgetResult` y sus
  piezas), tablas derivadas en `brain/memory.db`, `memoryEpoch` por contacto,
  repositorios y pruebas de aislamiento. La clave de un hecho incluye bot,
  contacto y epoch, y la idempotencia es por alcance. Evidencia:
  [F11.1-MEMORIA-CONTEXTUAL.md](F11.1-MEMORIA-CONTEXTUAL.md).
- **F11.2 — implementada:** mantenimiento incremental coalescido y resumen vivo.
- **F11.3 — implementada:** wiki con FTS5/BM25, evidencia, supersesión/retracción, cuotas,
  limpieza, olvido selectivo y expiración de evidencia.
- **F11.4 — implementada:** `memory.search`, plan/final reanudable e integración con
  GenerateReply.
- **F11.5 — implementada:** inspección mínima, métricas, evaluaciones sintéticas y activación
  gradual (`BRAIN_CONTEXT_ENABLED`, apagada por defecto).

Cada fase exige su propia evidencia y su commit. F11.1 no cambia el
comportamiento visible: la memoria contextual todavía no participa en el turno
de respuesta.
