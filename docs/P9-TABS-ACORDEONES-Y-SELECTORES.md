# P9 — Tabs por sección, acordeones y selectores en Persona

Fecha: 2026-12-17. Estado: **implementada**. Cierra los diferidos de interfaz
de [P7](P7-AUDITORIA-PERSONA-UI.md). Página: `/inbox/persona`.

## Qué cambió

- **Tabs por sección** (Política, Guardia, Memoria, Perfiles, Por contacto,
  Analítica, Auditoría) en una tablist fija con navegación por flechas y
  `aria-selected`. Todas las secciones permanecen **montadas** y solo se
  ocultan por clase CSS: el borrador de la política, el sidecar y la consola no
  se pierden al cambiar de pestaña (por eso no se usó desmontaje). La pestaña
  Política muestra «· N sin guardar» cuando hay borrador y la de Guardia el
  conteo de falsos positivos. El enlace «Analítica avanzada» de la consola
  ahora cambia de pestaña en vez de anclar.
- **Acordeones en los grupos de política**: cada grupo (Activación, Identidad,
  Contexto, Memoria, Guardia, Costo — y Generación desde P10) se colapsa con
  un botón `aria-expanded` que muestra el conteo de ajustes y de cambios sin
  guardar. Por defecto solo Activación está abierto; un grupo con cambios en
  el borrador se expande solo para no ocultar lo que se está editando.
- **Selector de perfil en la consola de guardia**: la prueba puede enviar
  `profileKey` (opción «Sin perfil» = política global, comportamiento actual)
  para evaluar con el sidecar del perfil, igual que el turno real; los
  sidecars corruptos se marcan en la lista.
- **Selector de versión anterior en el sidecar**: la restauración ya no es
  solo «la anterior» — un desplegable lista el historial (versión, fecha,
  autor) y restaura la elegida como versión nueva. Backend:
  `targetVersion` opcional en `PersonaProfileSidecarRollbackRequest`
  (contrato actualizado); sin él se conserva el comportamiento previo. Una
  versión destino fuera del historial responde 404
  `TARGET_VERSION_NOT_FOUND`. La semántica de historial se mantiene lineal:
  la versión destino sale del historial y la versión actual entra como
  snapshot, igual que en el rollback simple.

## Verificación

- Brain: `test_persona_profiles.py` 6/6 (caso nuevo de rollback a versión
  elegida intermedia y destino inexistente 404).
- Contratos: regenerados + `npm ci` en Gateway/Panel (28 tests).
- Gateway: `personaProfiles.test.js` 5/5.
- Panel: `npm run check` exit 0; PersonaPage **21 tests** (3 nuevos: tabs +
  acordeón, consola con perfil, restauración de versión elegida).

## Siguiente

P10 migra los tunables legacy del Brain (muestreo y estilo global) al catálogo
de persona y hace recargar `.env.tuning` en caliente en el Gateway.
