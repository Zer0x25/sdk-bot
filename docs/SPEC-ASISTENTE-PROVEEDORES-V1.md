# SPEC-ASISTENTE-PROVEEDORES-V1 — Asistente, proveedores y fallback

Estado: implementada (U-A1..U-A4, 2026-12-05).
Alcance: `/inbox/assistant`, `/inbox/assistant/providers` y
`/inbox/assistant/routing`.
No implementa cambios ni autoriza llamadas a proveedores, guardados o
despliegues.

## 1. Problema

Las tres pantallas ya cubren funciones avanzadas, pero el recorrido actual
mezcla conceptos y obliga al administrador a entender detalles internos:

- Perfiles se administran como archivos Markdown; no queda claro qué perfil
  global se usará, qué contactos tienen override ni qué pasará al eliminar uno.
- Proveedores mezcla alta, descubrimiento, prueba, clave, timeout, audio y
  activación en una sola pantalla.
- Cascada permite agregar pares arbitrarios y, al activar un modelo, puede
  retirar automáticamente pasos deshabilitados o una reserva elegida.
- “Configurado”, “descubierto”, “probado” y “activo” se presentan con el mismo
  peso visual.
- La auditoría técnica es visible pero no explica el efecto operativo.

La mejora debe hacer el flujo predecible sin cambiar la autoridad: Brain sigue
siendo dueño de `ai_providers.json`, Gateway del control por conversación y
SQLite del archivo operativo.

## 2. Objetivo

Un administrador con `admin:write` debe poder:

1. Entender y cambiar el comportamiento global del asistente.
2. Ver qué perfil efectivo recibirá cada conversación y por qué.
3. Crear/editar un proveedor con validación y diagnóstico acotado.
4. Descubrir, registrar y probar modelos sin confundir disponibilidad con
   compatibilidad.
5. Ordenar una cascada explícita de hasta 10 intentos.
6. Saber, antes de guardar, qué salidas dejará de usar IA y qué conversaciones
   conservan override.
7. Revisar cambios recientes en lenguaje operativo, con detalle técnico
   disponible.

Fuera de alcance: atención por Telegram, efectos externos, herramientas IA,
cambiar proveedores/claves automáticamente y migración de datos runtime.

## 3. Modelo conceptual

### 3.1 Perfil

- `default`: perfil base; no se puede eliminar.
- Perfil global: valor efectivo del sistema cuando una conversación no tiene
  override.
- Override por conversación: perfil asignado a un contacto; conserva prioridad
  sobre el global.
- Herencia: una conversación sin override hereda el perfil global; cambiar el
  global afecta solo a esas conversaciones y debe invalidar su contexto IA.
- Un perfil eliminado no puede quedar como referencia activa. Si está en uso,
  la operación se bloquea o exige reasignación explícita; nunca se sustituye
  silenciosamente.

### 3.2 Proveedor y modelo

- Proveedor: configuración privada de un endpoint y sus modelos guardados.
- Modelo guardado: ID que puede seleccionarse para la cascada.
- Modelo descubierto: ID publicado por el catálogo; no implica compatibilidad.
- Modelo probado: una generación sintética real terminó correctamente; su
  resultado puede ser durable por proveedor/modelo para que la UI no lo pierda
  al recargar.
- Modelo activo: aparece en la cascada; el primero es el principal.
- Audio nativo verificado: un probe real aceptó audio y devolvió texto. Sin
  ese resultado, audio continúa por STT.

### 3.3 Cascada

- Lista ordenada, sin duplicados, de pares `proveedor/modelo`.
- El paso 1 es el principal; los siguientes son reservas.
- Un proveedor deshabilitado, sin clave o con modelo no guardado no puede
  formar una cascada válida.
- Guardar una cascada es una decisión explícita. Activar un modelo no debe
  podar reservas válidas de forma oculta.
- Si la cascada está llena (10), el usuario elige qué paso reemplazar; el
  sistema muestra el impacto antes de confirmar.
- Cada generación toma un snapshot inmutable; editar la cascada afecta solo a
  la siguiente generación.

## 4. Unidades de entrega

### U-A1 — Asistente: resumen y herencia

Pantalla `/inbox/assistant` reorganizada en:

1. **Comportamiento global**: perfil global actual, descripción y estado.
2. **Perfiles**: tarjetas/lista con nombre, clave, descripción, uso y estado.
3. **Herencia y overrides**: tabla o panel que muestre conversaciones con
   override, perfil efectivo y acción para quitar/asignar override.
4. **Editor**: Crear, importar, editar, exportar, ver prompt compilado y
   eliminar, conservando las protecciones actuales.

Reglas:

- El resumen distingue `global`, `override` y `heredado`.
- Al cambiar el perfil global, la UI advierte cuántas conversaciones heredan y
  que su contexto IA se invalidará; no envía mensajes.
- Eliminar un perfil usado devuelve error de conflicto con lista/contador y
  enlace a herencia; no borra contactos.
- `default` no se puede eliminar ni dejar vacío.
- El editor puede seguir mostrando Markdown, pero el resumen no exige conocer
  el formato para entender el comportamiento.
- Borradores sin guardar conservan las guardas de cambio, recarga y navegación.

Aceptación U-A1:

- Cambio global y override muestran el mismo perfil efectivo esperado.
- Perfil en uso no queda como referencia rota.
- Prompt compilado corresponde al perfil seleccionado.
- Borradores sobreviven a navegar/cambiar de perfil solo si el usuario acepta;
  nunca se descartan en silencio.
- Sesión de solo lectura ve únicamente metadatos permitidos.

### U-A2 — Proveedores: alta y verificación

Pantalla `/inbox/assistant/providers` dividida en:

1. **Proveedores guardados**: tarjetas con tipo, estado, clave configurada,
   modelos, uso en cascada y último resultado de prueba.
2. **Editor de proveedor**: tipo, nombre, URL/auth cuando aplique, timeout,
   habilitación y clave write-only.
3. **Descubrir modelos**: catálogo paginado o entrada manual.
4. **Verificación**: botón único para probar el modelo seleccionado y, por
   separado, probar audio nativo.
5. **Impacto**: aviso de qué conversaciones/cascada se verán afectadas si se
   deshabilita o cambia un modelo.

Reglas:

- La clave nunca se devuelve, cachea, registra ni incluye en auditoría.
- Cambiar URL de un custom conserva la clave solo si el usuario la vuelve a
  ingresar; no se reutiliza una clave para otro host.
- Tipo del proveedor es inmutable al editar.
- Deshabilitar o borrar un proveedor usado exige confirmación y explica que
  primero debe retirarse de la cascada.
- Probar un borrador no lo guarda; guardar no activa el modelo.
- Errores de proveedor muestran código acotado y acción sugerida, nunca cuerpo
  upstream.
- `available` del catálogo no se presenta como compatibilidad de generación.
- Modelos guardados, descubiertos y probados tienen badges distintos.

Aceptación U-A2:

- Alta sin modelo no avanza; alta válida no cambia la cascada.
- Descubrimiento paginado conserva `offset`/`nextOffset` y no pierde la clave.
- Prueba sintética exitosa/fallida se refleja sin mutar proveedor.
- Proveedor en cascada no se elimina; aviso enlaza a Cascada.
- Timeout, clave inválida, DNS, TLS y 4xx/5xx producen diagnósticos acotados.
- Ninguna prueba llama a un destino privado sin `allowPrivateNetwork`.

### U-A3 — Cascada y fallback explícito

Pantalla `/inbox/assistant/routing` centrada en:

1. **Principal**: tarjeta destacada con proveedor/modelo y último estado.
2. **Reservas ordenadas**: lista 2..N con subir/bajar/quitar.
3. **Agregar reserva**: selector de pares válidos no presentes.
4. **Impacto y validación**: errores antes de guardar.
5. **Auditoría operativa**: qué cambió, quién, cuándo y versión.

Reglas:

- No agregar un par si el proveedor está deshabilitado, no tiene clave o el
  modelo no está guardado.
- No permitir mover/eliminar el principal sin dejar explícito el nuevo orden.
- Al llegar a 10, reemplazo de reserva se elige y confirma; no se podan pasos
  válidos automáticamente.
- Guardar exige `expectedVersion`; conflicto 409 obliga a recargar.
- La UI muestra una vista previa legible del orden resultante antes de guardar.
- Snapshot inmutable por generación: no se cambia URL/modelo/clave a mitad.

Aceptación U-A3:

- Reordenar y guardar produce exactamente el orden confirmado.
- Cascada de 10 exige elegir reemplazo y conserva los no seleccionados.
- Proveedor inválido no entra; quitar principal requiere confirmación.
- Conflicto de versión no sobrescribe cambios ajenos.
- Auditoría permite reconstruir el cambio sin secretos.

### U-A4 — Contratos, API y persistencia

Cambios de contrato necesarios (evitar duplicar tipos):

- Perfil: `ProfileSummary` v1 con `key`, `name`, `description` y `usage`
  (`global|override|unused`); endpoint de herencia paginado con `profileKey` y
  `effectiveProfileKey` por conversación.
- Proveedor/modelo: añadir estado de verificación por modelo
  (`configured|discovered|tested|failed`) y `lastTest` acotado y durable; no
  exponer secreto.
- Cascada: respuesta de validación/impacto con `valid`, `errors[]`,
  `replacedStep` y `affectedConversations` (conteo, no identidades).
- Auditoría: campos operativos `summary`, `impact` y `details` acotados.

La API v1 sigue firmada y exige `admin:write` para mutaciones. Panel no lee
SQLite ni `ai_providers.json`; Gateway no importa Brain; Brain no habla canales.

Persistencia:

- Proveedores/cascada permanecen en `ai_providers.json`, atómico y privado.
- Perfiles permanecen en `brain/profiles/*.md`; `default` protegido.
- El resultado durable de la prueba de generación se guarda en
  `ai_providers.json` por proveedor/modelo; nunca contiene la clave.
- Overrides de perfil siguen en control SQLite; herencia no crea un segundo
  estado.
- Auditoría de proveedores sigue acotada a 500; perfil/control conserva su
  retención.

Aceptación U-A4:

- Contratos raíz y tipos generados pasan; panel/gateway validan respuestas.
- 401/403/404/409/422/503 y errores de proveedor cumplen contrato.
- Ningún DTO/log/auditoría contiene claves, tokens o cuerpos upstream.
- Reinicio conserva proveedores, cascada y overrides; corrupto falla cerrado.

## 5. UX y accesibilidad

- Una tarea primaria por pantalla; acciones destructivas separadas y con
  confirmación.
- Estados vacío/carga/error/readonly explícitos y reintento acotado.
- Foco visible, navegación por teclado y labels asociados.
- Badges con texto, no solo color.
- En móvil, secciones apiladas; editor y cascada usables a 320 px.
- Sin envío de mensajes ni llamadas automáticas al navegar.

## 6. Seguridad y límites

- No exponer catálogos completos: paginar 50 y respetar 64 KiB del proxy.
- No seguir redirects; destinos fijos; metadata/link-local siempre bloqueados.
- Loopback/red privada solo con `allowPrivateNetwork`.
- No reutilizar clave al cambiar host; no registrar secretos.
- Fallos de proveedor no bloquean captura ni respuesta humana.
- No declarar compatibilidad de audio/GPT/tools por catálogo; solo probe real.
- No crear otra sesión WhatsApp/Telegram ni resetear para probar.

## 7. Plan de pruebas

Por unidad:

- Unitarias de dominio/validación y contrato.
- Vitest de componentes con API simulada.
- Node tests de gateway/worker con SQLite temporal y Brain/transportes falsos.
- Un recorrido E2E de UI: crear/editar proveedor, descubrir/probar, ordenar
  cascada, cambiar perfil global y comprobar herencia.
- Verificación live opcional solo con autorización explícita y sin terceros.

Criterios globales:

- `npm run check` raíz y `cd apps/gateway && npm run check`.
- Brain Ruff/pytest si cambia Python.
- Sin secretos en fixtures, logs o evidencia.
- Cerrar con commit local y actualizar ROADMAP/SESSION-STATE/BACKLOG; publicar
  es acción separada.

## 8. Decisiones cerradas (2026-12-05)

1. **Herencia**: el resumen muestra solo conversaciones abiertas/no resueltas
   (`lifecycle=open`); el total de overrides se expone como contexto.
2. **Borrado de perfil en uso**: se bloquea hasta reasignar. Si el perfil es el
   global o está asignado a conversaciones, `DELETE /profiles/{key}` responde
   `409 PROFILE_IN_USE` con el contador; nunca se sustituye silenciosamente.
3. **`lastTest`**: no expira; se conserva hasta una nueva prueba y la UI muestra
   la antigüedad.
4. **Perfil por conversación**: se mantiene en `/inbox/contacts`; el asistente
   enlaza a Contactos en lugar de duplicar la edición.