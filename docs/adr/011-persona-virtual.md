# ADR-011 — Persona virtual, política runtime y guardia de salida

Estado: **implementada** (2026-12-17). P1 (política runtime, activadores,
presets, API y página «Persona») está implementada con evidencia en
[P1-PERSONA-POLITICA-RUNTIME.md](../P1-PERSONA-POLITICA-RUNTIME.md). P2
(guardia determinista + clasificador en sombra, eventos, métricas y consola)
está implementada con evidencia en
[P2-GUARDIA-SOMBRA.md](../P2-GUARDIA-SOMBRA.md). P3 (enforce, regeneración
acotada, fallback y handoff/block idempotente) está implementada con evidencia
en [P3-GUARDIA-ENFORCE.md](../P3-GUARDIA-ENFORCE.md). P4 (wiki general por
cuenta, propuestas revisadas y curación determinista) está implementada con
evidencia en
[P4-MEMORIA-GENERAL-CURACION.md](../P4-MEMORIA-GENERAL-CURACION.md). P5
(sidecar por perfil con voz textual, overrides por contacto y analítica
avanzada) está implementada según
[SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md](../SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md)
con evidencia en
[P5-OVERRIDES-SIDECAR-ANALITICA.md](../P5-OVERRIDES-SIDECAR-ANALITICA.md). P6
(calibración sintética `persona-eval-v1` contra los umbrales de la spec §13 y
correcciones de familias de reglas) está implementada con evidencia en
[P6-CALIBRACION-PERSONA-EVAL.md](../P6-CALIBRACION-PERSONA-EVAL.md);
TTS/clonación de voz queda fuera de alcance. Esta ADR fija las decisiones de
arquitectura necesarias para
[SPEC-PERSONA-VIRTUAL-V1.md](../SPEC-PERSONA-VIRTUAL-V1.md). Mantiene ADR-001,
ADR-002, ADR-003, ADR-004, ADR-005 y ADR-010.

## Contexto

El bot actual usa perfiles SOUL en Markdown, un prompt de sistema y una ventana
de contexto construida desde el archivo del Gateway. La humanización de entrega
(tiempos de lectura/escritura, burbujas, presencia) ya existe en el Gateway, pero
no hay una política de persona que:

1. Sostenga un personaje o un doble digital durante conversaciones largas.
2. Permita editar límites de contexto, memoria, salida y guardia desde el panel
   sin reiniciar el Brain.
3. Detecte respuestas que rompen la persona (autorrevelación de IA, meta,
   errores de herramientas, contradicción de identidad) antes de enviarlas.
4. Distinga memoria general de la cuenta, memoria privada de cada contacto y
   ventana reciente, sin filtrar datos entre contactos.
5. Tenga una política de divulgación explícita para un doble que representa a
   una persona real.

Los límites actuales son rígidos: la capa 1 usa `BRAIN_MEMORY_*` y un tope de
300/500 mensajes en el Gateway; la capa 2 está fijada en el modelo Pydantic; la
wiki tiene cuotas por contacto pero no límite global ni curación; la
configuración runtime del panel solo cubre claves `GATEWAY_*`/`STT_*`. No existe
guardia de salida.

## Decisión

1. **Autoridad de persona en el Brain.** El Brain es dueño de la política de
   persona, la guardia y los límites de memoria. El Gateway sigue siendo dueño
   del contexto de archivo, la entrega y el transporte. El panel ofrece una
   vista agregada “Persona” y escribe en cada autoridad mediante una fachada;
   no se crea una tercera autoridad.

2. **Política runtime versionada.** La política vive en el Brain como documento
   versionado y auditado (`brain/persona_policy.json`), no solo en variables de
   entorno. Precedencia: política runtime > semilla de entorno/.env.tuning >
   default. Las variables como `BRAIN_PERSONA_ENABLED=0` solo aportan el valor
   inicial; la UI puede encender o apagar la persona y «Restaurar» vuelve a la
   semilla. Los cambios de contexto, memoria, guardia y salida aplican al
   siguiente turno; solo los límites de transporte/proveedor pueden exigir
   reinicio. La UI muestra el origen efectivo.

3. **Límites suaves y techos duros.** Los límites de contexto, memoria, salida,
   guardia y costo son editables dentro de rangos seguros. El techo duro de
   contexto es 64.000 tokens y el límite efectivo es el menor entre ese techo y
   la ventana del modelo activo menos la reserva de salida. No son editables la
   ventana del proveedor, la retención del archivo, las reglas de seguridad ni
   el presupuesto global. Los presets (`recepcionista`, `conversacional`,
   `doble_virtual`) son puntos de partida, no cuotas.

4. **Guardia antes de guardar y antes de enviar.** El Brain evalúa el texto
   candidato antes de persistir la generación y antes de devolverlo al Gateway.
   La guardia combina reglas deterministas multilingües y, solo si hace falta,
   un clasificador acotado que usa el mismo modelo y proveedor que la generación
   principal. Decide permitir, reescribir, regenerar, usar fallback, derivar a
   humano o bloquear. El Gateway nunca recibe texto OOC enviable. Un bloqueo es
   idempotente por `generation_id`; no se reintenta con otra generación. Los
   eventos de guardia se retienen 90 días por defecto (configurable 7–180) y no
   guardan el texto completo.

5. **Modos y divulgación.** Se separan `assistant`, `persona`, `double` y
   `hybrid`. La divulgación es una política explícita (`always`,
   `on_direct_question`, `never_except_safety`). Para `double` el default es
   `on_direct_question` y no hay aviso en el primer contacto: el doble arranca
   en personaje y divulga si el contacto pregunta directamente o si se activa
   una excepción de seguridad. `double` requiere verificación y consentimiento
   del dueño; `never_except_safety` en `double` exige revisión legal y no es el
   preset recomendado. Las excepciones de seguridad (crisis, menores, alto
   riesgo) pueden romper la persona y derivar a humano.

6. **Memoria por alcances.** Se mantiene la memoria por contacto de ADR-010 y se
   añade un alcance general de cuenta (`persona`) para hechos del dueño/negocio.
   El alcance general se puede poblar manualmente desde el panel o mediante
   propuestas automáticas que quedan en `pending_review`; ninguna propuesta se
   publica ni se inyecta hasta revisión y autorización del dueño/admin, con
   saneamiento y auditoría. La experiencia de un contacto no se comparte con
   otro; solo se comparte lo explícitamente general y aprobado. La curación
   nocturna/por tamaño es idempotente, auditable y con dry-run; no sobrescribe en
   silencio.

7. **Activación gradual.** `persona.enabled=false` por defecto (semilla
   `BRAIN_PERSONA_ENABLED=0`). La guardia arranca en `shadow` (solo registra),
   luego `enforce`. La memoria general tiene su propio activador. El kill switch
   (`persona.enabled=false` o `BRAIN_PERSONA_ENABLED=0` sin override runtime)
   restaura el comportamiento actual sin migración.

8. **Presupuesto en llamadas, no monetario (2026-12-17, P6).** El costo por
   turno se acota con `persona.cost.max_model_calls_per_turn` (default 4,
   rango 1–5), compartido por generación, memoria, clasificador y
   regeneración. No se añade un tope monetario configurable en v1: los precios
   son por proveedor/modelo y el registry de proveedores no guarda pricing,
   así que un límite en dinero sería ficticio. Se revisita solo si el registry
   incorpora costo por modelo, mediante spec/ADR nueva. La calibración de
   umbrales usa el set sintético `persona-eval-v1` y, para clasificador/costo
   reales, el periodo en sombra con la analítica de guardia.

## Consecuencias

- Nuevos contratos en `packages/contracts`: `PersonaPolicy`, `PersonaGuardInfo`,
  `PersonaGuardEvent`, `PersonaPreset`, `PersonaGuardTest`, y metadata opcional
  en `GenerateReply`.
- Nuevas tablas/estado en el Brain para política, eventos de guardia y auditoría;
  no se toca el archivo operativo del Gateway.
- Nuevas claves `PERSONA_*` en `configRegistry.js` para contexto de archivo,
  burbujas y tiempos; el resto de límites queda en el Brain.
- Nueva página “Persona” en el panel con RBAC, versiones, auditoría y consola de
  prueba.
- Una llamada adicional al modelo solo cuando la guardia lo necesita; el
  presupuesto por turno queda limitado y visible.
- Riesgo de falsos positivos y de latencia; se mitiga con shadow mode,
  evaluación sintética y fallback/handoff.
- Riesgo legal/ético en `double`; se mitiga con consentimiento, divulgación
  configurable, revisión legal y excepciones de seguridad.

## Alternativas consideradas

- **Guardia en el Gateway:** se descarta. El Gateway ya tiene el transporte y el
  control; duplicar la autoridad de persona haría que un replay o una ruta
  legacy pudiera enviar texto no validado. La guardia pertenece al Brain, que es
  quien genera y persiste el borrador.
- **Límites solo en `.env.tuning`:** se descarta. Exige reinicio, no tiene
  versión/auditoría y el panel no puede mostrar el valor efectivo ni el costo.
- **Una wiki por conversación:** se descarta en v1. Los hechos ya guardan
  `conversationId`; multiplicar wikis fragmenta la memoria y las cuotas.
- **Un solo alcance de memoria con etiquetas de visibilidad:** se descarta por
  ahora. Añade un modelo de audiencias y riesgo de fuga; v1 usa general vs
  contacto, con promoción explícita.

## Referencias

- [P1-PERSONA-POLITICA-RUNTIME.md](../P1-PERSONA-POLITICA-RUNTIME.md)
- [P2-GUARDIA-SOMBRA.md](../P2-GUARDIA-SOMBRA.md)
- [P3-GUARDIA-ENFORCE.md](../P3-GUARDIA-ENFORCE.md)
- [P4-MEMORIA-GENERAL-CURACION.md](../P4-MEMORIA-GENERAL-CURACION.md)
- [SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md](../SPEC-PERSONA-P5-OVERRIDES-SIDECAR-ANALITICA.md)
- [P5-OVERRIDES-SIDECAR-ANALITICA.md](../P5-OVERRIDES-SIDECAR-ANALITICA.md)
- [P6-CALIBRACION-PERSONA-EVAL.md](../P6-CALIBRACION-PERSONA-EVAL.md)
- [SPEC-PERSONA-VIRTUAL-V1.md](../SPEC-PERSONA-VIRTUAL-V1.md)
- [ADR-002 — Procesos y planos](002-procesos-y-planos.md)
- [ADR-004 — Resiliencia de la interacción](004-resiliencia-interaccion.md)
- [ADR-005 — Plataforma de conversaciones](005-plataforma-conversaciones.md)
- [ADR-010 — Memoria contextual en tres capas](010-memoria-contextual-tres-capas.md)
- [SPEC-MEMORIA-CONTEXTUAL-V1.md](../SPEC-MEMORIA-CONTEXTUAL-V1.md)
- [U4-CONFIGURACION-API.md](../U4-CONFIGURACION-API.md)
