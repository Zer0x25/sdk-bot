# P7 — Auditoría de la página Persona y mejoras de alcance e interfaz

Fecha: 2026-12-17. Estado: **implementada**. Página auditada:
`/inbox/persona` (`apps/panel/web/src/features/persona/`). Antecedentes:
[P1](P1-PERSONA-POLITICA-RUNTIME.md), [P2](P2-GUARDIA-SOMBRA.md),
[P3](P3-GUARDIA-ENFORCE.md), [P4](P4-MEMORIA-GENERAL-CURACION.md),
[P5](P5-OVERRIDES-SIDECAR-ANALITICA.md), [P6](P6-CALIBRACION-PERSONA-EVAL.md).

## Hallazgos de la auditoría

La página era una sola columna con 7 bloques siempre expandidos (política con
6 grupos y ~29 claves, consola de guardia, memoria, sidecar de 19 campos,
overrides por contacto, analítica y auditoría al final), sin índice ni
búsqueda. Hallazgos concretos, con evidencia en el código previo:

| # | Hallazgo | Impacto |
|---|---|---|
| 1 | Sin navegación interna: para llegar a «Auditoría» había que recorrer toda la página | La información más reciente (auditoría) quedaba enterrada tras ~6 secciones |
| 2 | Cada fila de política mostraba la clave técnica (`persona.guard.timeout_ms`) como chip visible, además del badge de origen y su leyenda arriba | Ruido visual; la clave solo sirve como tooltip de soporte |
| 3 | Sin búsqueda en la política (Ajustes sí la tiene): encontrar una clave exigía recorrer 6 grupos | Operar límites concretos era lento |
| 4 | Métricas duplicadas: la consola de guardia mostraba 10 contadores por veredicto y la «analítica avanzada» repetía los mismos totales con periodo | Dos números distintos para lo mismo, sin saber cuál mirar |
| 5 | Eventos de guardia: siempre los primeros 20, sin filtro y sin usar el `nextCursor` que la API ya devolvía | Los eventos antiguos eran inalcanzables desde la UI |
| 6 | Sidecar: 19 campos planos sin agrupar, sin indicador de cambios sin guardar y sin confirmar al cambiar de perfil (el formulario se reseteaba en silencio) | Riesgo de perder ediciones sin aviso |
| 7 | `guard.blockedCategories` del sidecar no era editable (límite honesto ya declarado en P5) | Alcance incompleto: solo API |
| 8 | Overrides por contacto: se guardaban mostrando solo el UUID recortado, aunque el nombre del contacto ya se conocía (datalist); con el gate apagado tampoco se podía eliminar un override | Identificar contactos era difícil; limpieza bloqueada sin motivo |
| 9 | Analítica: la tabla diaria renderizaba hasta 90 filas siempre visibles | Peso visual innecesario |
| 10 | El modal de preset no cerraba con Escape | Fricción de teclado |

Lo que ya estaba bien y se conservó: barra de guardado sticky con conteo de
cambios, guarda de borrador (`beforeunload`/`popstate`), conflictos de versión
409 con recarga explícita, errores 422 por campo, RBAC `admin:write` con aviso
de solo lectura, y resúmenes de estado efectivo en los encabezados.

## Mejoras implementadas (P7)

- **Índice de secciones fijo** (`<nav class="persona-index">`): anclas a
  Política, Guardia (con conteo de falsos positivos si hay), Memoria, Perfiles,
  Por contacto, Analítica y Auditoría, con `scroll-margin-top` para no tapar
  los encabezados.
- **Búsqueda y filtro de la política**: buscador por etiqueta/clave/tema
  (insensible a acentos) y casilla «Solo cambios sin guardar». Enter no guarda
  el formulario desde el buscador. La clave técnica salió del cuerpo de la fila
  y quedó en el `title` de la etiqueta (sigue disponible para soporte).
- **Métricas sin duplicar**: la consola de guardia ahora muestra solo falsos
  positivos, latencia p50/p95 y retención, con enlace a la analítica por
  periodo (única fuente del detalle por veredicto).
- **Eventos navegables**: filtros Todos/OOC/Falsos positivos con conteos y
  botón «Mostrar más eventos» que pagina con el cursor de la API (deduplicado
  por ID); los filtros no alteran el marcado de falsos positivos.
- **Sidecar agrupado y seguro**: fieldsets Identidad / Voz textual / Guardia /
  Respaldos y derivación; indicador «Cambios sin guardar» (guardar deshabilitado
  sin cambios), confirmación al cambiar de perfil con cambios pendientes, y
  **checkboxes de `guard.blockedCategories`** con «suplantación de tercero» y
  «alto riesgo» fijas y obligatorias (sin selección = se evalúan todas).
- **Overrides legibles**: el listado muestra el nombre del contacto cuando se
  conoce (con el UUID completo al lado) y el formulario lo anuncia al elegirlo;
  eliminar ya funciona con el gate apagado (la edición sigue bloqueada).
- **Memoria**: el encabezado resume hechos activos y propuestas en revisión.
- **Analítica**: la evolución diaria vive en un `<details>` cerrado por defecto.
- **Modal de preset**: cierra con Escape.

## Diferido (con motivo)

- **Tabs por sección en vez de anclas**: se descartó por ahora; desmontar
  secciones perdería estados locales (borrador del sidecar, consola de
  guardia). Las anclas + índice logran la navegación sin ese riesgo.
- **Colapsar los 6 grupos de política en acordeones**: los formularios de
  política quedan siempre visibles para no ocultar campos con errores 422 ni
  romper la edición por teclado; la búsqueda cumple la función de foco.
- **Selector de perfil en la consola de guardia y selector de versión
  anterior en el sidecar**: la API ya acepta `profileKey` en la consola; se
  deja como extensión menor.
- **Formulario de hechos siempre visible cuando ya hay hechos**: se mantiene
  por simplicidad; el historial ya está en `<details>`.

## Verificación ejecutada

- Panel: `npm run check` (lint, typecheck web+servidor, **19 tests de
  PersonaPage** — 15 previos + 4 nuevos: índice/búsqueda, filtro de eventos,
  categorías bloqueadas con obligatorias fijas, nombre de contacto en
  overrides — build Vite).
- Gateway: `npm run check` exit 0 (lint, typecheck, panel check y **725
  tests**).
- En vivo (stack local): imagen `docker-panel` reconstruida y recreada sola;
  el bundle servido contiene la página nueva y `/inbox/persona` responde 200.
  Sin cambios en Brain, Gateway, contratos ni en el servidor `zer0x-a1`.

## Cierre

La página Persona pasa de columna única interminable a espacio navegable con
búsqueda, sin duplicar métricas y con el alcance de P5 completado en la UI
(categorías bloqueadas). Audio/TTS, video o avatares siguen fuera de alcance
y requieren spec/ADR nueva.
