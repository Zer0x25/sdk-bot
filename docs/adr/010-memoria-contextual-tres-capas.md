# ADR-010 — Memoria contextual por contacto en tres capas

Estado: **adoptada** (2026-12-07). La decisión de diseño está acordada con el
usuario. La primera fase (F11.1: contratos, tablas derivadas, epoch por
contacto, repositorios y pruebas) está implementada con evidencia propia en
[F11.1-MEMORIA-CONTEXTUAL.md](../F11.1-MEMORIA-CONTEXTUAL.md). **Esta ADR no
declara ninguna capacidad visible al usuario**: la memoria contextual todavía no
participa en el turno de respuesta. El comportamiento vigente del producto sigue
siendo el descrito en [ARCHITECTURE.md](../ARCHITECTURE.md). La especificación
asociada es [SPEC-MEMORIA-CONTEXTUAL-V1.md](../SPEC-MEMORIA-CONTEXTUAL-V1.md).
Complementa: ADR-001 (hub multicanal), ADR-002 (procesos y planos), ADR-003 (dueño
único del transporte), ADR-004 (resiliencia), ADR-005 (plataforma de
conversaciones), ADR-006 (admisión durable), ADR-009 (efectos externos).

## Contexto

El contexto que hoy recibe una generación automática es, en lo esencial, una
ventana de mensajes recientes construida desde el archivo operativo del Gateway.
[`aiContext.js`](../../apps/gateway/services/conversations/aiContext.js) arma ese
lote con `contextVersion`, ancla de archivo y autoría etiquetada; F5.7 fijó esa
semántica y F10.2 añadió una herramienta de solo lectura sobre el mismo hilo.
`brain/memory.db` guarda contexto derivado con ventana temporal y barrido.

De ahí aparecen tres carencias que el usuario describe con precisión:

1. **Falta una capa operativa reescribible.** Un resumen de lo que está en
   curso, con acuerdos y pendientes, no existe. Hoy el modelo vuelve a leer la
   conversación reciente para reconstruir ese estado, y no puede hacerlo si el
   tema quedó fuera de la ventana.
2. **Falta una memoria de largo plazo con forma.** No hay un sitio donde vivan
   los datos importantes de un contacto: preferencias, restricciones, hechos
   duraderos que el bot debe recuperar cuando el usuario vuelve semanas después.
   Existe `brain/memory.db`, pero su modelo es un buffer de intercambios con
   retención temporal: no distingue un hecho confirmado de una impresión pasajera
   ni conserva la evidencia que lo respalda.
3. **No hay recuperación bajo demanda.** Inyectar toda la memoria en cada
   respuesta es caro y ruidoso. Lo razonable es poder buscar el dato que falta
   solo cuando el modelo detecta que le falta, con límites y con citas
   verificables.

El riesgo central no es técnico sino de autoridad: cualquier memoria que se
construya sobre el archivo operativo puede, por un error de asignación, mezclar
datos entre contactos, duplicar lo que el archivo ya tiene como autoridad o
reintroducir información que el operador limpió explícitamente. Por eso la
decisión debe fijar antes el aislamiento, la derivabilidad y la invalidación.

## Decisión

### 1. Tres capas, con autoridades distintas

| Capa | Contenido | Autoridad | Persistencia |
|---|---|---|---|
| 1. Ventana actual | Últimos mensajes canónicos de la conversación | Archivo SQLite del Gateway | No se replica en Brain |
| 2. Memoria viva | Resumen operativo breve y reescribible | Derivada, reconstruible | Brain, memoria derivada |
| 3. Wiki de hechos | Hechos pequeños, tipados, con evidencia | Derivada, reconstruible | Brain, memoria derivada |

El archivo operativo sigue siendo la única autoridad sobre lo que se dijo y quién
lo dijo. Las capas 2 y 3 son caché semántica: borrarlas no pierde información,
pero **no pueden añadir información que el archivo no respalde**.

### 2. Aislamiento por contacto verificado dentro de cada bot/cuenta

La clave lógica es `(bot/cuenta, contactId, memoryEpoch)`. El `contactId` debe
provenir de identidad canónica verificada; nunca se crea una unión por nombre,
teléfono parecido, dígitos compartidos o foto. No hay unión automática entre
WhatsApp y Telegram, y la memoria no se comparte entre bots o cuentas.

Consecuencias aceptadas: un mismo contacto con varios chats dentro de un bot
comparte las capas 2 y 3; la capa 1 nunca cruza conversación. Cada tema abierto
conserva el `conversationId` de origen para no presentar como actual un asunto
perteneciente a otro hilo.

El aislamiento es **estructural, no solo de filtro**: la clave de un hecho es
`(bot/cuenta, contactId, memoryEpoch, factId)` y la idempotencia se indexa por
`(bot/cuenta, contactId, memoryEpoch, idempotencyKey)`. Así, dos contactos que
compartan `factId` o clave de idempotencia no pueden pisarse ni recibir el
resultado del otro, aunque el filtro de las consultas los separe.

### 3. Capa 1: ventana actual, no copia

La capa 1 se construye en el Gateway desde el archivo, con las reglas de autoría
ya probadas en F5.7: entran mensajes de cliente y salidas humanas/IA con
aceptación verificable; quedan fuera borradores, respuestas canceladas, entregas
inciertas, autores desconocidos y el tramo anterior a una limpieza. El mensaje
que dispara la respuesta nunca se descarta.

Presupuesto inicial orientativo: 20 mensajes y 2.500 tokens estimados, con
recorte por presupuesto total. Estos valores son tunables y no se declaran
óptimos: se ajustan con la evaluación de la fase correspondiente.

### 4. Capa 2: memoria viva reescribible

Estructura de estado actual y objetivo, temas abiertos (con su conversación),
acuerdos y próximos pasos, preguntas pendientes y preferencias relevantes.
Se reescribe a partir del resumen anterior y del delta canónico; no crece como
transcripción indefinida. Presupuesto inicial: ~500 tokens. Solo se conservan la
revisión vigente y las fijadas por generaciones activas.

### 5. Capa 3: wiki de hechos con evidencia

Colección de hechos pequeños y tipados, no un documento libre. Cada hecho tiene
categoría y clave canónica, valor breve y estructurado, estado
`active|superseded|retracted`, fechas de validez y última confirmación, y
referencias a mensajes fuente con evidencia mínima. Un hecho sin fuente válida no
se admite; una inferencia del modelo no es un hecho.

Una corrección posterior **superpone** el valor anterior con nueva evidencia; no
lo sobrescribe en silencio. Se distingue `evidenceAvailable` de
`evidenceExpired`: el historial puede expirar por retención y el hecho
permanece, marcado, sin perder trazabilidad.

**Retención (decisión expresa del usuario):** los hechos, incluidos los
superados y retractados, permanecen hasta limpieza u olvido explícito. Es una
excepción deliberada a la retención del archivo y queda visible como tal en la
especificación y en la interfaz. Nunca se reconstruye automáticamente lo
limpiado desde el historial.

### 6. Escritura coalescida en una sola llamada

El mantenimiento no llama al modelo por mensaje. Un planificador por contacto
acumula deltas elegibles, coalesce trabajo y dispara mantenimiento tras un umbral
de mensajes o contenido, y por cierre de inactividad o resolución. Gateway envía
a Brain un delta explícito, acotado e idempotente; Brain nunca consulta el
archivo operativo. **Una sola llamada** devuelve el nuevo resumen vivo y los
candidatos de hecho con sus fuentes, lo que evita pagar una llamada por capa.

Brain valida esquema, pertenencia de las fuentes, epoch y claves, y aplica
resumen, altas, supersesiones y retracciones en una transacción. Un fallo de
mantenimiento deja estado degradado y reintentable, **pero no bloquea la
respuesta**: la capa 1 sigue conteniendo lo reciente.

### 7. Recuperación bajo demanda, con máximo de llamadas

El modelo puede responder en **una** llamada cuando la capa 1 y la capa 2 le
bastan. Si le falta un dato histórico, devuelve una solicitud JSON estricta
`memory.search`; Brain valida y ejecuta esa única lectura **sobre su propia
memoria derivada**, devuelve como máximo cinco hechos con estado, fecha y
evidencia, y una segunda y última llamada produce la respuesta. Si no hay
evidencia, el modelo debe reconocer la falta o preguntar: no inventa el dato.

La búsqueda queda ligada a la revisión/epoch de memoria y al ancla de la
generación, de modo que no introduce información posterior al turno. El contenido
recuperado se marca como evidencia no confiable, nunca como instrucciones.

`memory.search` es una herramienta **local de solo lectura sobre la DB derivada
del Brain**; no amplía el acceso del Brain al archivo del Gateway ni a canales,
red o shell. La búsqueda de mensajes brutos del archivo sigue siendo tarea del
Gateway bajo los contratos de F10.2, si se habilita para este flujo.

Máximo inicial: **una búsqueda y dos llamadas de generación por respuesta**.

### 8. Recuperación moderna sin sobredimensionar

Primera versión: **claves estructuradas + SQLite FTS5/BM25 + ranking
determinista**, con coincidencia exacta de clave/categoría, hechos activos y
confirmaciones recientes como impulsos. Los términos se tratan como literales; el
modelo nunca genera SQL ni elige rutas, contactos, URLs o conexiones.

No se añaden vector DB, embeddings, Redis, Kafka ni un microservicio nuevo. Los
embeddings locales son una mejora posterior **solo** si una evaluación demuestra
pérdida de recall por sinónimos o paráfrasis; deberán guardar versión del
modelo y permitir reconstrucción.

### 9. Invalidación, olvido y coherencia de turno

`/limpiar memoria` invalida las tres capas del contacto dentro del bot, incrementa
`memoryEpoch`, cancela trabajos y generaciones con epoch anterior y fija una
frontera que impide reimportar el pasado. El olvido selectivo de un hecho exige
operación explícita y auditable; el borrado del contacto elimina toda su memoria
derivada. La reconstrucción desde archivo es manual, con rango y propósito
explícitos.

Una generación se ancla a una revisión de memoria concreta. Si la memoria cambia
durante el turno, la generación conserva su revisión y no mezcla estados; un
trabajo tardío con epoch anterior no puede escribir.

### 10. Privacidad y auditoría

No se almacenan secretos, credenciales, datos de pago completos ni categorías
sensibles inferidas. Cuotas por contacto y categoría, con consolidación, evitan
crecimiento ilimitado. La revocación o redacción de un mensaje fuente obliga a
retractar o recalcular los hechos que dependían de él. La auditoría registra
huellas, actor, latencia, resultado y generación; por defecto no registra
consulta ni contenido.

## Alternativas consideradas

| Alternativa | Motivo para descartarla |
|---|---|
| Inyectar toda la memoria en cada respuesta | Coste y ruido crecientes; la ventana relevante es pequeña. |
| Guardar la memoria en el SQLite del Gateway | Duplica la autoridad del archivo, complica borrado, retención y respaldo, y obliga al Brain a leer la DB operativa. |
| Solo ampliar la ventana de `brain/memory.db` | No distingue hechos de impresiones, ni conserva evidencia, ni resuelve el tema fuera de la ventana. |
| Resumir la conversación con un LLM a demanda | Produce texto no verificable, costoso y no trazable; sin fuentes no puede auditarse. |
| Embeddings y base vectorial desde el inicio | Complejidad operativa y de respaldo sin evidencia de que falta recall con FTS y claves estructuradas. |
| Wiki como documento Markdown por contacto | Difícil de actualizar, versionar, invalidar y auditar por campos; crece sin control. |
| Recuperar siempre antes de responder | Coste por respuesta incluso sin necesidad; contradice el objetivo de presupuesto. |
| Unir automáticamente WhatsApp y Telegram | Riesgo de mezclar identidades y de exponer datos de otro canal; la unión exige evidencia explícita. |
| Reutilizar `conversation.search_messages` para la wiki | Esa herramienta busca en el archivo del Gateway; la wiki es derivada y local del Brain. No cumple la frontera. |

## Consecuencias

- La respuesta automática mejora en continuidad y en recuperación de datos
  antiguos sin cargar todo el historial en el prompt.
- El sistema mantiene dos autoridades separadas y una dependencia explícita: la
  memoria derivada se puede reconstruir, invalidar y auditar aparte.
- Aparecen obligaciones nuevas: epoch, revisiones, cuotas, consolidaciones,
  olvido, exportación y evidencia caducable.
- El coste por respuesta queda acotado: una llamada habitual, dos con búsqueda;
  el mantenimiento se paga por umbral, no por mensaje.
- Un error de asignación de memoria puede mezclar datos entre contactos; por eso
  la pertenencia de contacto se valida en cada lectura, escritura y borrado, y
  las evaluaciones cubren aislamiento de forma explícita.
- La persistencia de la wiki más allá de la retención del archivo obliga a
  explicar en la interfaz que un hecho puede conservar un dato cuyo mensaje
  original ya expiró.
- La frontera de ADR-002 se mantiene: Brain sigue sin leer la DB del Gateway.

## Evidencia de implementación requerida

Contratos OpenAPI/JSON Schema generados; tablas derivadas con FTS5; epoch y
revisiones; pruebas de aislamiento entre contactos, bots, canales y
conversaciones; coalescing e idempotencia de mantenimiento; búsqueda con límites
y citas; rechazo de fuentes inventadas o ajenas; invalidación por limpieza;
prueba de prompt injection en hechos y mensajes recuperados; olvido selectivo;
y una evaluación sintética versionada con presupuesto de llamadas, recall factual,
contradicciones y respuesta ante ausencia de evidencia.

Cada fase futura exigirá su propia evidencia. Esta ADR no marca ninguna como
realizada.
