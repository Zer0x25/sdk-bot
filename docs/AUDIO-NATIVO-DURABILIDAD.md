# Durabilidad del audio nativo

Fecha: 2026-12-04. Unidad 5 del endurecimiento del flujo de audio. Hace
explícito y observable el contrato de entrega del audio nativo (sin STT) frente
al audio normalizado por STT, y lo fija con tests.

## Matriz de durabilidad

| Ruta | Fila `legacy_dispatch` | Replay del pump F2D | Semántica de entrega |
| --- | --- | --- | --- |
| Texto / caption | `pending` | Sí | At-least-once (sobrevive a caída entre captura y handler) |
| Audio con STT (`AUDIO_STT_ENABLED=1`) | `waiting` → `pending` al `completed` | Sí | At-least-once; una transcripción `failed` la `skipped` |
| Audio nativo (STT apagado, p. ej. Termux) | **No se crea** | **No** | **At-most-once (live)** |

El audio nativo se emite en vivo con `StandardMessage.audio` y el runtime lo
procesa directo (`stdMsg.archiveMessageId && !stdMsg.audio` es falso), por lo que
**no pasa por el pump durable**. El mensaje sí queda archivado en la conversación
(historial), pero si el proceso cae entre la captura y que `processAIChat`
termine, **la respuesta se pierde** (el registro no).

## Por qué el nativo no entra al outbox

`buildLegacyDispatch` (adapters WA/TG) devuelve `null` para audio sin texto
cuando STT está apagado: no hay transcripción que esperar y el sobre del outbox
guarda solo enrutado + contacto (no el crudo del proveedor ni los bytes del
audio, que pueden llegar a 8 MB). Meter el audio en `legacy_dispatch` rompería
ese límite de diseño.

## Contrato explícito y observabilidad

- **`GET /status` → `audio`** expone `native | stt | fallback | dropped`.
  `dropped` incrementa cuando el nativo falla y no hay STT (el caso Termux): el
  hueco deja de ser silencioso y es medible en producción.
- **`captureFailure(...)`** ya registra el fallo de captura del nativo.
- El nativo es **a-lo-más-una-vez** por diseño; no se reintenta a ciegas.

## Límite aceptado y siguiente paso

La durabilidad *crash-safe* del nativo (replay tras caída) exige descargar el
audio en el momento de la captura o un ledger de intenciones/idempotencia de
salidas. Eso es trabajo de **F5** (BUG-050 / ledger de intenciones), no de esta
unidad: sería un rediseño con riesgo de doble respuesta. Hasta entonces, el
contrato es el de la tabla: nativo = live at-most-once, STT = durable.

## Verificación

`gateway/tests/nativeAudioDurability.test.js` fija el contrato:

- STT apagado → `buildLegacyDispatch` devuelve `null` (sin fila durable).
- STT encendido → `waitForTranscription: true`, `isAudio: true`, `text: ''`.
- Un `ingestBatch` de audio nativo archiva el mensaje pero deja
  `legacyDispatchPending = 0` y `legacyDispatchWaiting = 0`: el pump no lo reenvía.
- `audioRouting` cuenta `dropped` y lo expone en `/status`.