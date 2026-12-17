# P10 — Muestreo/estilo del Brain en el catálogo de persona y `.env.tuning` en caliente

Fecha: 2026-12-17. Estado: **implementada**. Cierra los diferidos de
[P8](P8-VARIABLES-EN-CALIENTE-Y-REINICIO.md). Relacionado:
[P9-TABS-ACORDEONES-Y-SELECTORES.md](P9-TABS-ACORDEONES-Y-SELECTORES.md).

## Migración al catálogo de persona (grupo «Generación»)

Las constantes legacy del Brain `BRAIN_TEMPERATURE`, `BRAIN_TOP_P`,
`BRAIN_MAX_OUTPUT_TOKENS` y `BRAIN_STYLE_GLOBAL` (leídas una vez al importar
`config.py`) pasan a ser claves del catálogo de persona, con la **misma
variable de entorno como semilla**:

| Clave de persona | Tipo | Semilla | Default |
|---|---|---|---|
| `persona.generation.temperature` | number 0–2 | `BRAIN_TEMPERATURE` | 0.7 |
| `persona.generation.top_p` | number 0–1 | `BRAIN_TOP_P` | 0.9 |
| `persona.generation.max_output_tokens` | integer 0–128000 | `BRAIN_MAX_OUTPUT_TOKENS` | 0 |
| `persona.generation.style_global` | text ≤512 | `BRAIN_STYLE_GLOBAL` | texto actual de WhatsApp |

El catálogo suma los tipos `number` (float validado con rango, semilla float)
y `text` (string acotado sin NUL) en Brain, contrato (`kind` + nuevo grupo
`generation` en `PersonaPolicyItem`) y panel (campo numérico con paso libre y
campo de texto). Un override guardado desde Persona gana sobre la semilla y
aplica a la **siguiente generación**, sin reiniciar el Brain.

Consumo migrado (lectura efectiva por generación, con respaldo a las
constantes de entorno ante cualquier fallo):

- `provider_registry`: temperatura/top-p/tope de salida de los adapters
  OpenAI-compatible, Anthropic (solo tope) y Gemini leen
  `_generation_sampling()` por llamada; un `max_output_tokens` explícito del
  llamador (guardia, audio nativo) sigue mandando.
- `profiles`: el estilo global inyectado en el prompt sale de
  `persona.generation.style_global` efectivo.

`.env.tuning` documenta en las secciones de muestreo y estilo que esos valores
son ahora semilla re-sembrada al reiniciar el Brain, con el panel como vía
en caliente. Las variables siguen activas en el archivo con los mismos valores.

## `.env.tuning` en caliente (Gateway)

`tuning.js` ya no cachea el archivo para siempre: cada lectura compara el
`mtime` y re-lee si cambió (y limpia la caché si el archivo desaparece). La
prioridad no cambia (proceso > archivo > default) y contratos tampoco: el
registro del Gateway y los consumidores por `num()` ven la edición en la
próxima lectura, sin reiniciar el proceso. Ruta sobreescribible con
`SDK_TUNING_PATH` (mismo patrón que el resto de rutas `SDK_*`), usado por la
prueba nueva. Lo que un módulo haya capturado en una constante al importar
sigue siendo semilla de arranque, como siempre.

Límite honesto (lado Brain): `config.py` carga el `.env.tuning` con
`load_dotenv` al importar, así que editar el archivo a mano re-siembra las
semillas de persona solo al reiniciar el Brain; la vía en caliente en el Brain
es el override del panel (runtime store), no el archivo.

## Verificación

- Brain: `ruff` limpio; suite completa **223 tests** (nuevo
  `test_generation_sampling_and_style_are_hot_policy_keys`: semilla env,
  override en caliente, validaciones 422 por tipo y restauración a la semilla).
- Contratos: regenerados + `npm ci` en Gateway/Panel (28 tests).
- Gateway: focalizados registro/persona/tuning 44/44; `npm run check` exit 0
  con **728 tests** (nuevo `tuningReload.test.js` con temporal y
  `SDK_TUNING_PATH`).
- Panel: incluido en el check del Gateway; PersonaPage **22 tests** (nuevo de
  campos Generación number/text guardando en caliente).
- En vivo (stack local): brain/gateway/panel reconstruidos; `/persona/policy`
  expone las 33 claves con las 4 de Generación sembradas desde el entorno
  (`source: env`, `restartRequired: false` en todas), `/inbox/persona` 200 y
  WhatsApp/Telegram `open`.

## Cierre

Con P9 y P10 quedan cerrados los diferidos de interfaz y de variables de
arranque: el panel es la vía en caliente del Gateway y del Brain, el arranque
siembra solo lo estructural, y `.env.tuning` editado a mano ya no exige
reiniciar el Gateway. Pendiente operativo sin cambios: calibración de persona
en sombra con tráfico real y, cuando se pida, push + redeploy en `zer0x-a1`.
