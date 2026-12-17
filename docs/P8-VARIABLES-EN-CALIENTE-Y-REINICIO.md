# P8 — Variables al arranque: semilla mínima, resto en caliente y guía de reinicio

Fecha: 2026-12-17. Estado: **implementada**. Superficies: Ajustes del Gateway
(`apps/gateway/services/configRegistry.js`, panel «Ajustes»), Brain/persona
(`apps/brain/config.py`, `persona.py`) y entorno de despliegue. Antecedentes:
[ADR-007](adr/007-durabilidad-configuracion.md),
[ADR-008](adr/008-configuracion-durable.md), U2/U4/U5/U6 en
[SESSION-STATE](SESSION-STATE.md).

## Problema auditado

Había 16 claves del registro del Gateway marcadas `restartRequired: true`
(concurrencia IA, 9 de precarga, 3 de pairing/QR y 3 de STT) que la UI mostraba
como solo lectura con candado. Al trazar los consumidores se comprobó algo
peor: varias **ignoraban el store runtime del panel por completo** — leían
`num()` de `tuning.js` (entorno/.env.tuning cacheado al arrancar) o constantes
capturadas al importar el módulo (preload en `messageHandler`, TTLs de pairing,
topes STT, pool de IA). Es decir: cambiarlas desde el panel no surtía efecto
ni siquiera tras reiniciar. Además, el texto de la página decía que los
overrides eran «temporales» y se perdían al reiniciar, obsoleto desde ADR-008
(store durable `config-store.json`).

## Tema 1 — Semilla solo necesaria; el resto, en caliente

Inventario clasificado (qué se siembra al arrancar y qué se lee en cada uso):

| Grupo | Variables | Tratamiento |
|---|---|---|
| **Registro del Gateway (54 claves)** | `GATEWAY_*` / `STT_*` de `configRegistry` | **Todas en caliente.** Snapshot por trabajo (`getEffectiveSnapshot`) o lectura puntual (`getConfigValue`) en cada uso. Las 16 antes `restartRequired` pasan a `false` tras migrar sus consumidores |
| **Arranque del Gateway** | Puertos/hosts del bus y status, `SDK_PANEL_GATEWAY_SECRET`, rutas de estado (`SDK_*_PATH`, auth, locks), `SDK_GATEWAY_CHANNELS`, journal de reset | Bootstrap necesario: se leen una vez al arrancar el proceso; cambiarlos exige reiniciar el despliegue (entorno/compose). No son editables desde el panel |
| **Arranque del Brain** | `BRAIN_HOST`/`BRAIN_PORT`, `BRAIN_API_KEY`, rutas de estado/perfiles/lock, invariantes de retención de generaciones (validadas al importar) | Bootstrap necesario, igual que arriba |
| **Brain: tunables legacy fuera de la política de persona** | Temperatura, top-p, tokens de salida, estilo global, ventana de rate-limit, barrido de retención | Semilla por entorno/.env.tuning al arrancar (reinicio para cambiarlos). Candidatos a incorporarse al catálogo de persona si se quiere editarlos en caliente |
| **Persona (Brain)** | 29 claves del catálogo, 10 con semilla de entorno | Ya eran en caliente: la semilla solo aporta el valor inicial y el override runtime gana desde el siguiente turno |
| **Panel (servidor)** | OAuth (`PANEL_GOOGLE_*`), `PANEL_REQUIRE_AUTH`, secreto de cookie, puerto/host, URL pública | Bootstrap: se leen al arrancar el proceso del panel |
| **STT (servidor)** | Modelo, dispositivo, caché, puerto, idioma, tope del servidor | Bootstrap del servicio `stt` |
| **Interruptores de despliegue** | `AUDIO_STT_ENABLED`, `STT_ENABLED`, `BRAIN_PERSONA_CURATION_TICK_SECONDS`, `PAIRING_RATE_LIMIT_*` | Semilla de arranque por diseño (apagar STT es decisión de despliegue, p. ej. Termux) |

Consumidores migrados a lectura efectiva en cada uso:

- `aiQueue`: la concurrencia se resuelve en cada `pump()` (los trabajos en
  cola adoptan el nuevo cupo; los activos terminan con el suyo).
- Precarga (`messageHandler`): habilitación, TTL, solo-directos, fuente y
  topes se leen por evento; el store de chats (`chatStore`) acepta getters y
  su limpieza se reprograma tras cada pasada con el intervalo vigente
  (`GATEWAY_PRELOAD_CLEANUP_MS` en caliente, con mínimo de 1 s).
- Pairing (`internalBusPairing`): TTL de QR, TTL del código y timeout se
  resuelven al emitir cada QR/código (los setters de tests siguen mandando).
- STT cliente y adapters: topes por llamada vía `getConfigValue` (antes
  `num()` ignoraba el runtime store). `stt.js` conserva getters compatibles
  `MAX_AUDIO_BYTES`/`MAX_AUDIO_SECONDS`.

El registro expone `getConfigValue(key, fallback)` para lecturas puntuales y
captura un snapshot de arranque (`_bootValues`) con los valores efectivos
(incluidos overrides persistidos) en el momento de cargar el módulo.

## Tema 2 — Guía de reinicio en la UI cuando aplica

Como hoy ninguna clave del registro requiere reinicio, la guía cubre el
mecanismo y los bloqueos reales que quedan:

- **Mecanismo listo**: si una clave se marcara `restartRequired`, la API
  publica `pendingRestart` (valor guardado distinto del snapshot de arranque).
  La UI lo muestra como badge «Pendiente de reinicio» por fila, con razón en
  línea, y un **banner superior** que lista las claves, explica que el proceso
  actual sigue con el valor anterior y ofrece el botón **«Reiniciar Gateway»**
  (confirmación explícita; la sesión de WhatsApp y el historial se conservan,
  hay una desconexión breve) reutilizando el endpoint seguro de Sistema.
  La barra de guardado avisa «N requiere(n) reinicio para aplicar» cuando el
  borrador toca claves `restartRequired`. Los presets ya no omiten esas
  claves: se aplican y quedan pendientes (antes se descartaban).
- **Bloqueo por entorno (el candado que queda)**: las claves con
  `source=env` siguen de solo lectura, pero la razón ahora guía el procedimiento
  completo: quitar o ajustar la variable en el entorno del despliegue, guardar
  aquí el valor deseado y reiniciar el Gateway.
- **Corrección de textos obsoletos**: «temporales / se pierden al reiniciar /
  solo en memoria» (pre-ADR-008) se reemplazó por la semántica real: los
  overrides se guardan en el Gateway, sobreviven reinicios y aplican a trabajos
  nuevos; la semilla sigue siendo entorno → `.env.tuning` → predeterminado.

## Límites honestos

- Editar `.env.tuning` a mano sigue exigiendo reinicio: `tuning.js` cachea el
  archivo al arrancar y la precedencia lo trata como semilla. La vía en caliente
  es el panel (runtime store), no el archivo.
- Los tunables legacy del Brain fuera de la política de persona (sampling,
  estilo) no se hicieron editables en caliente en esta unidad: quedan
  clasificados como semilla de arranque con ruta de migración al catálogo de
  persona.
- `pendingRestart` se calcula contra el snapshot de arranque del proceso; un
  override guardado en una sesión anterior y ya aplicado tras reiniciar no
  figura como pendiente (correcto: ese proceso arrancó leyéndolo).

## Verificación ejecutada

- Contratos: `pendingRestart` opcional en `ConfigItem`; generado y `npm ci` en
  Gateway y Panel (28 tests).
- Gateway: focalizados de registro/STT/pairing/capturas/handler 103/103;
  `npm run check` exit 0 con **727 tests** (2 nuevos en `configRegistry.test.js`:
  las 16 claves ya calientes sin `pendingRestart`, y `getConfigValue` + pool de
  IA reflejando un PATCH sin reiniciar).
- Panel: `npm run check` exit 0 (lint, typechecks, 178 tests — nuevos para el
  banner de reinicio pendiente y la semántica de presets/grupos — y build Vite).
- En vivo (stack local): imágenes de gateway y panel reconstruidas y recreadas;
  el registro en ejecución muestra las claves antes bloqueadas como editables.

## Cierre

El arranque siembra solo lo estructural (puertos, rutas, secretos, locks,
interruptores de despliegue); todo lo del registro del Gateway y de la política
de persona se cambia en caliente, y cuando algo exige reinicio la UI lo dice,
lo lista y ofrece hacerlo. La calibración en sombra de persona sigue como
procedimiento operativo.
