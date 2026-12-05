# Plan de mejora — Ajustes (`/inbox/settings`)

Fecha: 2026-12-04
Estado: U1–U6 implementadas; pendiente despliegue autorizado
Alcance: UI/UX y robustez de la configuración en vivo del panel React.

## 1. Resumen ejecutivo

La página funciona y está protegida por `admin:write`, pero hoy es una tabla de
48 claves técnicas: no hay etiquetas humanas, unidades, búsqueda, validación
inline ni protección real del borrador. Los dos riesgos principales son:

1. **Pérdida de cambios sin aviso** (navegar, recargar, un `409` o aplicar un
   preset descartan el borrador).
2. **Cambios que parecen permanentes y no lo son**: los overrides viven en
   memoria y desaparecen al reiniciar el Gateway, pero la página no lo advierte
   con suficiente claridad.

La propuesta se divide en seis unidades revisables. La prioridad es primero
**no perder trabajo** y después **hacer comprensible y seguro** el cambio.

## 2. Qué hay hoy (evidencia)

- Ruta: `/inbox/settings`, componente
  `apps/panel/web/src/features/settings/SettingsPage.tsx`.
- API: `GET/PATCH /api/v1/config` y `GET /api/v1/config/audit`; contrato en
  `packages/contracts/schema.json` y semántica en
  `docs/U4-CONFIGURACION-API.md`.
- Inventario real consultado en la página en vivo: **48 claves**, versión **1**,
  **45 numéricas, 2 booleanas, 1 de texto**; las 48 con `source: "tuning"`.
- **32 claves dinámicas** y **16 con `restartRequired: true`**
  (`GATEWAY_AI_MAX_CONCURRENCY`, `GATEWAY_PRELOAD_*`, `GATEWAY_QR_*`,
  `GATEWAY_PAIRING_*`, `STT_*`).
- Los overrides, la versión y la auditoría son **en memoria**; al reiniciar
  vuelven a versión 1 y se vacían (`docs/U4-CONFIGURACION-API.md`, líneas
  141-155).
- La UI los agrupa por regex en cuatro bloques (`presets.ts`) y muestra la clave
  técnica como única etiqueta (`SettingsPage.tsx`, líneas 187-195).
- Ya existe un patrón de protección de borrador en `AppShell.tsx` (contexto
  `AssistantDraftGuard`), pero Ajustes no lo usa.

En este entorno, `127.0.0.1:5201` lo sirve el contenedor `docker-panel-1`
(`PANEL_CONVERSATIONS_UI_ENABLED=true`), no el panel de `dev.sh`. Esto importa
para verificar el despliegue: hay que reconstruir la imagen/build del panel, no
solo recargar el proceso local.

## 3. Diagnóstico

### 3.1 Intuitividad

| ID | Hallazgo | Impacto | Evidencia |
| --- | --- | --- | --- |
| U-01 | La etiqueta visible es la clave técnica (`GATEWAY_AFK_PROB`). | El operador no sabe qué ajusta sin leer código o documentación. | `SettingsPage.tsx` 187-195; captura de la página. |
| U-02 | No hay descripción, unidad ni rango visible. | `180000` exige convertir mentalmente a 3 min; `0,03` no se lee como 3 %. | Mismos campos; claves `*_MS` y `*_PROB`. |
| U-03 | `GATEWAY_PRELOAD_SOURCE` es texto libre aunque solo admite `baileys`/`brain`. | Valores inválidos solo se descubren por comportamiento. | `configRegistry.js` 61; `ConfigField` usa `type="text"`. |
| U-04 | No hay búsqueda ni filtros; 48 filas en una sola página. | Encontrar una clave concreta es lento y propenso a error. | UI sin toolbar de búsqueda. |
| U-05 | `tuning` se repite en todas las filas y los códigos `env`/`runtime`/`default` no se explican. | Ruido visual y jerga sin leyenda. | `SettingsPage.tsx` 191-195. |
| U-06 | Las claves con reinicio se ven como inputs deshabilitados, no como solo lectura. | El usuario intenta editar algo que no puede cambiar y no entiende por qué. | Grupo «Requieren reinicio»; `disabled={locked}`. |
| U-07 | El botón Guardar está solo al final del formulario. | Tras editar una clave arriba, hay que bajar 48 filas para guardar. | `SettingsPage.tsx` 202-206. |
| U-08 | Los presets se aplican con un clic en toda la tarjeta. | Un clic accidental cambia ~21 claves de comportamiento. | `SettingsPage.tsx` 152-160. |
| U-09 | No hay vista previa ni diff de lo que hará un preset. | El usuario no sabe qué va a cambiar antes de aplicarlo. | `applyPreset` llama a `patchMutation` directamente. |
| U-10 | El estado «activo» del preset no se deriva de la configuración. | Puede marcar «Ágil» aunque los valores ya no coincidan. | `activePreset` solo cambia al hacer clic o editar. |
| U-11 | La auditoría muestra clave y valores crudos, sin agrupar por petición ni actor legible. | Difícil reconstruir «quién cambió qué» en un preset de 21 claves. | `SettingsPage.tsx` 216-226; solo se muestran 30 entradas. |
| U-12 | No se explica que los cambios en vivo son temporales. | El operador cree que dejó la configuración fija y al reiniciar vuelve todo atrás. | `U4-CONFIGURACION-API.md` 141-155; subtítulo «en vivo». |

### 3.2 Robustez

| ID | Hallazgo | Impacto | Evidencia |
| --- | --- | --- | --- |
| R-01 | Un `409 VERSION_CONFLICT` limpia el borrador y recarga. | Se pierden los cambios manuales justo cuando hay conflicto. | `SettingsPage.tsx` 77-84. |
| R-02 | Navegar a otra sección o recargar no avisa si hay cambios. | Pérdida silenciosa del borrador. | No hay guard en `SettingsPage`; `AppShell` solo protege Asistente. |
| R-03 | Editar un número, borrarlo y guardar conserva el valor anterior. | La UI muestra el campo vacío pero el PATCH envía el valor previo. | `ConfigField`: con `raw === ''` no llama a `onChange`; el draft anterior queda. |
| R-04 | Aplicar un preset con cambios manuales pendientes descarta el borrador. | Se pierden ediciones sin confirmación. | `patchMutation.onSuccess` hace `setDraft({})`. |
| R-05 | La validación de rangos es solo del servidor y el error es genérico. | El usuario no sabe qué campo ni qué límite falló; `422` no trae detalle por clave. | `configRegistry.js` 204-212; `sessionApi.js` 727-731. |
| R-06 | No se validan invariantes entre claves (`MIN <= MAX`). | Se puede guardar una configuración incoherente (p. ej. pausa mínima > máxima). | Solo hay `min/max` por clave aislada. |
| R-07 | No hay «restaurar valor por defecto» ni deshacer. | Un override erróneo solo se corrige a mano si se conoce el valor original. | No hay endpoint de reset; el `source` runtime no guarda el valor base. |
| R-08 | El borrador no se reconcilia con una recarga del servidor. | Un refetch puede dejar drafts obsoletos sin indicarlo. | `configQuery` puede refrescar; el draft no se invalida. |
| R-09 | No hay detección de cambios de otro administrador hasta el `PATCH`. | Se trabaja sobre una versión vieja y el conflicto aparece al final. | Solo `expectedVersion` en el envío. |
| R-10 | La auditoría se corta en 30 entradas y es en memoria. | Se pierde evidencia al reiniciar y no se ve el histórico completo. | `slice(0, 30)`; `U4-CONFIGURACION-API.md` 150-152. |

## 4. Objetivos y criterios de éxito

Objetivo: que un operador pueda **entender, cambiar y revertir** un ajuste sin
conocer la clave técnica, y que ningún cambio se pierda o se aplique a medias.

Criterios medibles:

- 100 % de las claves con etiqueta humana, descripción y unidad.
- 0 escenarios de pérdida de borrador en pruebas: navegación, recarga, `409`,
  refetch y preset con cambios pendientes.
- 100 % de valores inválidos bloqueados antes del `PATCH`, con error inline y
  foco en el primer campo inválido.
- Todo preset exige vista previa y confirmación; su estado activo se deriva de
  los valores efectivos.
- La página explica de forma visible que los overrides son temporales y cómo
  fijarlos en `.env.tuning`.
- `/inbox/settings` incluida en el barrido axe, sin violaciones graves, y
  navegable solo con teclado.

## 5. Diseño propuesto

### 5.1 Estructura de la página

```
Ajustes                         v1 · 32 editables · 16 solo lectura   [Buscar…] [Filtros]
Los cambios en vivo se aplican ya; se pierden al reiniciar. [Cómo fijarlos]

Presets
[Natural] [Ágil] [Personalizado]        → Abre vista previa, no aplica directo

Conversación
  Ritmo de respuesta
  Presencia y buffers
Operación
Audio y STT (solo lectura)
Avanzado (requiere reinicio, solo lectura)
Auditoría

[ 3 cambios sin guardar ]  [Descartar]  [Guardar cambios]   ← barra sticky
```

### 5.2 Anatomía de cada campo

- **Etiqueta humana** grande; clave técnica pequeña en mono, copiable.
- **Descripción** de una línea: qué efecto tiene y en qué parte del flujo.
- **Unidad explícita**:
  - duraciones: input + selector `ms / s / min / h` (se guarda siempre en ms);
  - probabilidades: `0–100 %` (se guarda `0–1`);
  - bytes: `KiB / MiB`;
  - conteos: entero con `min/max`;
  - `PRELOAD_SOURCE`: select `baileys | brain`;
  - booleanos: switch con texto «Activado/Desactivado».
- **Indicador de cambio** (punto/“modificado”) y acción **Restaurar** por campo.
- **Badges solo cuando aportan**: `runtime` (temporal), `env` (anulado),
  `requiere reinicio`; no repetir `tuning` en cada fila.
- **Ayuda contextual** con `aria-describedby` y, si hace falta, un desplegable
  «¿Qué hace?».

### 5.3 Presets seguros

- La tarjeta no aplica: abre un **diálogo de vista previa**.
- El diálogo muestra `clave / etiqueta`, `valor actual → valor nuevo`, número de
  cambios, claves omitidas por entorno y advertencia de temporalidad.
- Botones: `Cancelar` y `Aplicar N cambios`.
- Si hay un borrador manual, preguntar: `Combinar`, `Descartar borrador` o
  `Cancelar`. Nunca descartar en silencio.
- El preset activo se calcula comparando los valores efectivos con cada preset;
  si no coincide ninguno, se muestra «Personalizado».
- Después de aplicar, ofrecer **Deshacer** si la versión no cambió desde
  entonces (inverso del diff) o, como mínimo, un enlace a la auditoría.

### 5.4 Borrador y conflictos

- Estado `base` (última respuesta del servidor) + `draft` (solo claves distintas)
  + `dirtyKeys`.
- `Guardar` envía solo `draft` con `expectedVersion`.
- `Descartar` vuelve a `base`; `Restaurar` por campo elimina esa clave del draft.
- **Vaciar un número equivale a descartar ese cambio**, no a conservar el valor
  anterior. Si el campo queda vacío al perder foco, se restaura el valor base.
- Al salir con cambios: diálogo accesible («Hay cambios sin guardar») y
  `beforeunload` para recarga/cierre. Reutilizar/generalizar el guard de
  `AppShell` en vez de crear otro sistema.
- En `409`: **no limpiar el draft**. Mostrar «La configuración cambió en el
  servidor (v4 → v5)», conservar los cambios y ofrecer:
  - `Revisar y reaplicar` (diff contra la versión nueva; avisar si otra persona
    tocó la misma clave);
  - `Descartar y recargar`.
- Si un refetch trae una versión nueva, no pisar el draft: mostrar un aviso
  «Hay una versión nueva» con las mismas opciones.
- El botón Guardar se deshabilita si no hay cambios, hay errores inline o hay
  un `PATCH` en curso.

### 5.5 Solo lectura y temporalidad

- Las claves con `restartRequired` no se muestran como inputs deshabilitados:
  se muestran como **valor + candado + explicación**:
  «Se lee al arrancar. Para cambiarla, edita `.env.tuning` o la variable de
  entorno y reinicia el Gateway».
- Las claves `env` muestran «Anulada por `NOMBRE_VAR`» y no se editan.
- Banner permanente y visible: «Los cambios de esta pantalla viven en memoria;
  al reiniciar el Gateway se pierden. [Copiar fragmento para `.env.tuning`]».
- La auditoría lleva la misma nota: «Se vacía al reiniciar».

### 5.6 Auditoría

- Agrupar por `requestId`: «hace 5 min · Operador · 3 claves».
- Mostrar etiqueta humana y valores formateados (`3 min → 5 min`,
  `3 % → 0 %`), no solo `180000 → 300000`.
- Expandir por grupo; filtro por clave/actor; cargar hasta las 500 entradas.
- Estado vacío claro: «Todavía no hay cambios en esta ejecución».

### 5.7 Accesibilidad y responsive

- Etiquetas visibles y `aria-describedby` para descripción/error.
- Switch con `role="switch"` y estado textual.
- Errores con `aria-live`, foco en el primer campo inválido y resumen arriba.
- Diálogos con foco atrapado, `Escape` para cerrar y retorno de foco.
- Barra sticky con `padding-bottom` para no tapar contenido.
- Una columna por debajo de ~720 px; probar 320/390/1440 y zoom 200 %.

## 6. Roadmap por unidades

### U1 — Edición segura (P0)

Objetivo: eliminar las pérdidas de trabajo y los conflictos silenciosos.

Cambios:

- Extraer `useConfigDraft` (base, draft, dirty, reset, discard, applyServer).
- Corregir el caso «editar → vaciar → guardar» (R-03).
- Barra sticky con `N cambios`, `Descartar` y `Guardar`.
- Guard de navegación/recarga reutilizando el patrón de `AppShell`.
- En `409`, conservar el draft y ofrecer reaplicar/descartar.
- No pisar drafts en refetch; avisar de versión nueva.
- Deshabilitar Guardar si hay errores o no hay cambios.

Aceptación:

- Tests de: vaciar tras editar, navegar con cambios, recargar, `409` con draft
  preservado y reaplicación, refetch sin pérdida.
- Sin cambios de API ni de contrato.
- `npm test` y build del panel verdes.

### U2 — Comprensión (P0)

Objetivo: que la página se entienda sin conocer las claves.

Cambios:

- `configCatalog.ts` con etiqueta, descripción, unidad, grupo y formato para las
  48 claves (tabla del anexo).
- Componentes `DurationInput`, `PercentInput`, `BytesInput`, `SwitchField`,
  `EnumField` y `ConfigField` con error inline.
- Buscador por etiqueta/clave/descripción y filtros (`Todos`, `Con cambios`,
  `Solo lectura`, `Anulados por entorno`).
- Grupos por tarea (Conversación, Operación, Audio/STT, Avanzado), no por regex
  de prefijos.
- Leyenda de fuentes y badges solo para excepciones.
- Sección de solo lectura con candado y explicación.
- Banner de temporalidad + acción «Copiar fragmento `.env.tuning`».
- Test de cobertura: toda clave del API tiene entrada de catálogo y toda entrada
  tiene etiqueta única.

Aceptación:

- 100 % de claves con etiqueta/descripción/unidad; búsqueda y filtros funcionan.
- Duraciones y porcentajes se editan en unidades humanas y se envían en la
  unidad canónica (ms / fracción).
- axe y teclado pasan en `/inbox/settings`.

### U3 — Presets seguros (P1)

Objetivo: que un preset no sea una acción irreversible de un clic.

Cambios:

- `PresetPreviewDialog` con diff y confirmación.
- Reglas para combinar/descartar/cancelar si hay draft.
- Estado activo derivado de los valores efectivos.
- Mostrar claves omitidas por entorno antes de aplicar.
- Deshacer si la versión no cambió (inverso del diff).

Aceptación:

- Ningún preset hace `PATCH` sin confirmación.
- El diálogo lista todos los cambios y las omisiones.
- Aplicar con draft pendiente nunca lo descarta sin preguntar.
- Tests de preview, cancelación, combinación y estado activo.

### U4 — Metadatos y validación única (P1)

Estado: implementada y verificada en pruebas aisladas. El catálogo local se
conserva únicamente como compatibilidad con gateways anteriores y tiene una
prueba de igualdad con el catálogo publicado por el gateway. Los consumidores
con el esquema anterior estricto deben actualizarse antes del gateway.

Objetivo: dejar de duplicar metadatos en el frontend y validar igual en ambos
lados.

Cambios de contrato/API:

- Ampliar `ConfigItem` (campos opcionales, compatibles):
  `label`, `description`, `kind` (`duration_ms`, `percent`, `integer`, `bytes`,
  `boolean`, `text`, `enum`), `unit`, `min`, `max`, `step`, `integer`, `enum`,
  `group`, `defaultValue`, `advanced`.
- `GET /v1/config` devuelve esos metadatos; el panel cae a la clave si faltan
  (compatibilidad durante el despliegue).
- `PATCH` devuelve `details: [{ field, reason }]` (ya existe en
  `ErrorResponse`) para errores por clave; el panel los mapea a cada campo.
- Validación de invariantes en el gateway: `MIN <= MAX` para AFK, BUSY, NORMAL,
  pausas, lectura y tecleo; `integer` para conteos; `enum` para
  `PRELOAD_SOURCE`.
- Regenerar contratos (`npm run contracts:generate`) y actualizar tipos.

Aceptación:

- El panel valida antes de enviar y muestra el error del servidor en el campo.
- Un `422` identifica la clave y el motivo; no hay mensajes genéricos.
- Configuraciones incoherentes (`min > max`) se rechazan en servidor y cliente.
- Tests de contrato, gateway y panel verdes.

### U5 — Auditoría y operación (P1/P2)

Objetivo: que el histórico sea útil y que se pueda fijar o revertir un valor.

Cambios:

- Auditoría agrupada por `requestId`, con actor, hora relativa, etiquetas y
  valores formateados; hasta 500 entradas.
- Aviso de versión nueva al recuperar foco/refetch, con recarga no destructiva.
- `Restaurar valor por defecto` por clave/grupo (nuevo endpoint o acción de
  `PATCH` con `reset`), auditado como `reset` y con subida de versión.
- Copiar/descargar fragmento `.env.tuning` con los overrides actuales.
- Nota visible de que auditoría y overrides son en memoria.

Aceptación:

- Se puede reconstruir un preset de 21 claves como una sola operación.
- Reset de una clave vuelve al valor de tuning/default y queda auditado.
- El fragmento copiado es válido y no incluye secretos.

### U6 — Durabilidad y verificación (P2)

Estado: implementada; ver ADR-007. Overrides y auditoría efímeros, explícitos en UI.

Objetivo: decidir si los cambios deben sobrevivir al reinicio y cerrar la
verificación end-to-end.

Decisiones:

- **Corto plazo (recomendado):** mantener overrides en memoria, pero hacerlo
  explícito y ofrecer el fragmento `.env.tuning`. No fingir persistencia.
- **Si se quiere persistencia:** ADR nueva para un store durable (JSON/SQLite
  atómico, carga al arrancar, precedencia `env > store > tuning > default`,
  inventario en `factoryReset`, retención de auditoría). No hacerlo dentro de
  una unidad de UI.
- **Claves con reinicio:** mantenerlas solo lectura; no prometer edición staged
  sin un diseño de configuración pendiente y aplicación al arranque.

Verificación:

- Añadir `/settings` al barrido axe (`accessibility.spec.ts`).
- E2E de búsqueda, edición de duración, conflicto, preview de preset y móvil.
- Build del panel + despliegue Docker/Termux; comprobar `/inbox/settings` 200,
  sin errores de consola y con la API real.
- No probar guardados en producción sin consentimiento; usar mocks/E2E o un
  Gateway local de pruebas.

## 7. Prioridad recomendada

1. **U1** — evita pérdida de datos; es el mayor riesgo actual.
2. **U2** — hace la página usable sin documentación.
3. **U3** — evita cambios accidentales de comportamiento.
4. **U4** — consolida metadatos y validación; elimina duplicación.
5. **U5** — auditoría, reset y operación diaria.
6. **U6** — decisión de durabilidad y verificación final.

Cada unidad debe cerrar con tests, build del panel y commit local. El push se
hace solo cuando se pida explícitamente.

## 8. Decisiones pendientes

1. ¿Persistimos los overrides o los mantenemos efímeros? Recomendación:
   efímeros ahora, explícitos en UI; persistencia en ADR aparte.
2. ¿Permitimos editar claves con `restartRequired`? Recomendación: no hasta
   tener configuración staged durable; mostrar valor y cómo fijarlo.
3. ¿Metadatos en backend o catálogo frontend? Recomendación: backend como
   fuente única en U4; catálogo frontend solo como puente en U2.
4. ¿Reset por clave o por grupo? Recomendación: ambos, empezando por clave.
5. ¿La auditoría debe sobrevivir al reinicio? Recomendación: sí si se aprueba
   el store durable; mientras tanto, decirlo claramente.

## 9. Anexo — catálogo propuesto de las 48 claves

Convenciones: `Duración` se muestra con selector ms/s/min/h y se guarda en ms;
`%` se muestra 0–100 y se guarda 0–1; `Entero` no acepta decimales.
«No (reinicio)» significa solo lectura en la UI actual.

### Presencia y buffers (4)

| Clave | Etiqueta propuesta | Tipo/unidad | Editable |
| --- | --- | --- | --- |
| `GATEWAY_TYPING_TTL_MS` | Duración del estado «escribiendo» | Duración | Sí |
| `GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS` | Frecuencia de limpieza de presencias | Duración (mín. 1 s) | Sí |
| `GATEWAY_PRESENCE_MAX_AGE_MS` | Antigüedad máxima de una presencia | Duración | Sí |
| `GATEWAY_BUFFER_MAX_AGE_MS` | Antigüedad máxima de un buffer de mensajes | Duración | Sí |

### Ritmo de conversación (22)

| Clave | Etiqueta propuesta | Tipo/unidad | Editable |
| --- | --- | --- | --- |
| `GATEWAY_AFK_PROB` | Probabilidad de pausa AFK | % | Sí |
| `GATEWAY_AFK_MIN_MS` | Pausa AFK mínima | Duración | Sí |
| `GATEWAY_AFK_MAX_MS` | Pausa AFK máxima | Duración | Sí |
| `GATEWAY_BUSY_PROB` | Probabilidad de pausa por ocupado | % | Sí |
| `GATEWAY_BUSY_MIN_MS` | Pausa por ocupado mínima | Duración | Sí |
| `GATEWAY_BUSY_MAX_MS` | Pausa por ocupado máxima | Duración | Sí |
| `GATEWAY_NORMAL_SHORT_MIN_MS` | Espera mínima para mensajes cortos | Duración | Sí |
| `GATEWAY_NORMAL_SHORT_MAX_MS` | Espera máxima para mensajes cortos | Duración | Sí |
| `GATEWAY_NORMAL_SHORT_MAX_LEN` | Longitud máxima de un mensaje corto | Entero (caracteres) | Sí |
| `GATEWAY_NORMAL_LONG_MIN_MS` | Espera mínima para mensajes largos | Duración | Sí |
| `GATEWAY_NORMAL_LONG_MAX_MS` | Espera máxima para mensajes largos | Duración | Sí |
| `GATEWAY_BUBBLE_MAX_CHARS` | Tamaño máximo de cada globo | Entero (caracteres) | Sí |
| `GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS` | Pausa mínima entre globos | Duración | Sí |
| `GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS` | Pausa máxima entre globos | Duración | Sí |
| `GATEWAY_READ_DELAY_MIN_MS` | Retardo de lectura mínimo | Duración | Sí |
| `GATEWAY_READ_DELAY_MAX_MS` | Retardo de lectura máximo | Duración | Sí |
| `GATEWAY_READ_DELAY_JITTER_MS` | Variación del retardo de lectura | Duración | Sí |
| `GATEWAY_TYPING_MS_PER_CHAR_MIN` | Velocidad de tecleo mínima | ms/carácter | Sí |
| `GATEWAY_TYPING_MS_PER_CHAR_MAX` | Velocidad de tecleo máxima | ms/carácter | Sí |
| `GATEWAY_TYPING_MIN_MS` | Duración mínima del tecleo | Duración | Sí |
| `GATEWAY_TYPING_MAX_MS` | Duración máxima del tecleo | Duración | Sí |
| `GATEWAY_TYPING_JITTER_MS` | Variación del tecleo | Duración | Sí |

### Operación (7)

| Clave | Etiqueta propuesta | Tipo/unidad | Editable |
| --- | --- | --- | --- |
| `GATEWAY_AI_MAX_CONCURRENCY` | Llamadas simultáneas a la IA | Entero | No (reinicio) |
| `GATEWAY_ADMIN_CMD_MAX_PER_MIN` | Comandos de administración por minuto | Entero/min | Sí |
| `GATEWAY_SAVE_DELAY_MS` | Retardo de guardado en disco | Duración | Sí |
| `GATEWAY_TTL_ENRICHMENT_MS` | Refresco de foto y bio de contactos | Duración | Sí |
| `GATEWAY_PROFILES_CACHE_TTL_MS` | Caché de perfiles del Brain | Duración | Sí |
| `GATEWAY_BRAIN_ALERT_THROTTLE_MS` | Throttle de alertas de Brain caído | Duración | Sí |
| `GATEWAY_BROADCAST_CONFIRMATION_TTL_MS` | Ventana para confirmar un broadcast | Duración | Sí |

### Audio y STT (3, solo lectura)

| Clave | Etiqueta propuesta | Tipo/unidad | Editable |
| --- | --- | --- | --- |
| `STT_TIMEOUT_MS` | Timeout de transcripción | Duración | No (reinicio) |
| `STT_MAX_SECONDS` | Duración máxima de audio | Segundos | No (reinicio) |
| `STT_MAX_UPLOAD_BYTES` | Tamaño máximo de subida | Bytes | No (reinicio) |

### Avanzado: precarga y pairing (12, solo lectura)

| Clave | Etiqueta propuesta | Tipo/unidad | Editable |
| --- | --- | --- | --- |
| `GATEWAY_PRELOAD_ENABLED` | Precarga de historial al escribir | Booleano | No (reinicio) |
| `GATEWAY_PRELOAD_TTL_MS` | Duración de la precarga | Duración | No (reinicio) |
| `GATEWAY_PRELOAD_ONLY_DIRECT` | Precargar solo chats 1 a 1 | Booleano | No (reinicio) |
| `GATEWAY_PRELOAD_SOURCE` | Fuente de la precarga | Enum `baileys`/`brain` | No (reinicio) |
| `GATEWAY_PRELOAD_MAX_MESSAGES` | Mensajes máximos precargados | Entero | No (reinicio) |
| `GATEWAY_PRELOAD_MAX_TOKENS` | Tokens máximos precargados (0 = sin límite) | Entero | No (reinicio) |
| `GATEWAY_PRELOAD_MAX_PER_CHAT` | Mensajes por chat en RAM | Entero | No (reinicio) |
| `GATEWAY_PRELOAD_CHAT_TTL_MS` | TTL del historial por chat | Duración | No (reinicio) |
| `GATEWAY_PRELOAD_CLEANUP_MS` | Frecuencia de limpieza de precarga | Duración | No (reinicio) |
| `GATEWAY_QR_TTL_MS` | Vigencia del QR | Duración | No (reinicio) |
| `GATEWAY_PAIRING_CODE_TTL_MS` | Vigencia del código de enlace | Duración | No (reinicio) |
| `GATEWAY_PAIRING_CODE_TIMEOUT_MS` | Tiempo máximo para pedir el código | Duración | No (reinicio) |

## 10. Archivos previstos

- `apps/panel/web/src/features/settings/SettingsPage.tsx` (contenedor).
- `apps/panel/web/src/features/settings/configCatalog.ts` (metadatos UI).
- `apps/panel/web/src/features/settings/useConfigDraft.ts` (estado/validación).
- `apps/panel/web/src/features/settings/ConfigField.tsx` (campos tipados).
- `apps/panel/web/src/features/settings/PresetPreviewDialog.tsx`.
- `apps/panel/web/src/features/settings/presets.ts` (grupos y diff).
- `apps/panel/web/src/features/settings/api.ts` (detalles de error).
- `apps/panel/web/src/app/AppShell.tsx` (guard de borrador reutilizable).
- `apps/gateway/services/configRegistry.js` (metadatos, invariantes, reset).
- `apps/gateway/services/sessionApi.js` (detalles de error).
- `packages/contracts/schema.json` + `generated.d.ts` (metadatos opcionales).
- Tests: `SettingsPage.test.tsx`, `presets.test.ts`, `configCatalog.test.ts`,
  `configRegistry.test.js`, `web/tests/e2e/settings.spec.ts`,
  `web/tests/e2e/accessibility.spec.ts`.
- Docs: `docs/U4-CONFIGURACION-API.md`, este plan y `docs/SESSION-STATE.md`.

## 11. Estado de implementación

### U1 — Edición segura (implementada, 2026-12-04)

Sin cambios de API ni de contrato. El panel pasa a distinguir entre el valor
efectivo del servidor y un borrador local, y protege ese borrador:

- Barra sticky con `N cambio(s) sin guardar`, `Descartar` y `Guardar`.
- El borrador se calcula contra el valor efectivo: volver al valor base deja de
  marcar la clave como modificada.
- Vaciar un campo numérico ya no conserva el valor anterior: mientras está vacío
  no se envía nada y al perder el foco se restaura el valor efectivo.
- Guard compartido con Asistente/Proveedores (`useDraftGuard`) para la navegación
  lateral, `beforeunload` para recarga/cierre y un manejador de `popstate` para
  el botón Atrás del navegador.
- Un `409` conserva el borrador, muestra la versión nueva y permite
  `Reaplicar mis cambios` o `Descartar y recargar`; no se guarda hasta resolverlo.
- Un `Actualizar` manual que trae otra versión conserva el borrador y avisa.
- Aplicar un preset con cambios pendientes pide confirmación antes de descartar
  el borrador.

Evidencia: `apps/panel` typecheck, lint, build y 94 tests de componente; 3 tests
E2E de Ajustes (preset, conflicto 409 y campo numérico vaciado) con la API
mockeada. Desplegado en el panel Docker local (`docker-panel-1`) reconstruyendo
solo la imagen del panel; verificado contra la API real editando y descartando
un valor sin enviar `PATCH`. Queda pendiente para U3 convertir los presets en
vista previa con diff y para U2/U4 la validación inline y los metadatos humanos.

### U2 — Comprensión (implementada, 2026-12-04)

Sin cambios de API ni de contrato. La página deja de exponer solo claves
técnicas y añade una capa de presentación:

- `configCatalog.ts` describe las 48 claves de `configRegistry.js` con etiqueta
  única, descripción, grupo por tarea (`Ritmo de respuesta`, `Presencia y
  mensajes`, `Operación`, `Audio y transcripción`, `Avanzado`, `Otros`), tipo y
  unidad. Un test compara el catálogo contra la lista blanca real del gateway.
- Campos tipados: duración con selector `ms/s/min/h`, porcentaje 0–100 que se
  envía como fracción, bytes `B/KiB/MiB`, entero, segundos, `ms/carácter`,
  booleano con switch, enum para `GATEWAY_PRELOAD_SOURCE` y texto libre.
- Buscador por etiqueta, clave o descripción (sin acentos ni mayúsculas) y
  filtros `Todos`, `Editables`, `Solo lectura`, `Con cambios` y `Anulados`.
- Las claves con `restartRequired` o `source=env` se muestran con candado,
  valor formateado y explicación de por qué no se editan; los grupos completos
  de solo lectura llevan una insignia. Los badges de fuente se reservan para
  excepciones (`runtime`, `env`, `default`, reinicio).
- Banner de temporalidad con acción para copiar un fragmento `.env.tuning` con
  los overrides en vivo y el borrador actual.
- La auditoría usa el mismo formato humano para el valor anterior y el nuevo.

Evidencia: `apps/panel` lint, typecheck, build y 107 tests de componente; E2E de
Ajustes 4/4 con la API mockeada (preset, 409, vaciado y búsqueda/filtros), más
la prueba de teclado en `a11y-keyboard`; axe 4/4 en 390/1440, light/dark.
Contra la API real: 48 filas, 32 editables, 16 solo lectura, búsqueda `STT` con
3 resultados y 0 `PATCH` emitidos. Desplegado solo en `docker-panel-1`.

### U3 — Presets seguros (implementada, 2026-12-04)

Sin cambios de API ni de contrato. Un preset ya no es un `PATCH` de un clic:

- `presetPreview` separa cambios reales, valores ya iguales, claves anuladas por
  entorno, claves con `restartRequired` y claves que el API ya no expone.
- `PresetPreviewDialog` lista cada cambio con valor actual → propuesto y formato
  humano, y muestra las omisiones antes de aplicar. Se abre con foco en cerrar,
  cierra con `Escape`, clic fuera o `Cancelar`, y devuelve el foco a la tarjeta.
- Con borrador pendiente el diálogo obliga a elegir `Combinar` o `Descartar`;
  al combinar, en una clave compartida gana el valor manual y el resto lo
  completa el preset. Aplicar nunca descarta el borrador sin confirmación.
- El perfil activo se deriva de los valores efectivos (`matchingPresetId`), no
  del último clic. Los valores anulados por entorno no cuentan.
- Tras aplicar, se guarda el inverso del diff y aparece `Deshacer preset`; solo
  está disponible si la versión no cambió y no hay borrador pendiente. Un
  guardado manual posterior invalida el deshacer.

Evidencia: `apps/panel` lint, typecheck, build y 115 tests de componente; E2E de
Ajustes 5/5 funcionales más teclado 1/1; axe 4/4 en 390/1440, light/dark.
Contra la API real: perfil efectivo Natural, diálogo Ágil con 18 cambios, 0
`PATCH` al cancelar. Desplegado solo en `docker-panel-1`.
