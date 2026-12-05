# ADR-009 — Efectos externos y equipos

Estado: aceptada (2026-12-05)
Complementa: ADR-003 (transporte único), ADR-004 (resiliencia),
ADR-005 (plataforma de conversaciones), ADR-007/008 (configuración durable)
y F10.2 (herramientas IA).

## Contexto

F10.2 separa herramientas de lectura y escritura, las ejecuta en el gateway y
deja que el brain solicite sin acceder a canales. Hoy no hay efectos externos
habilitados: no se envían mensajes por fuera del canal de origen, no se toca un
CRM/calendario y no se cambia la configuración de IA por disponibilidad.

La presión para añadirlos es previsible (CRM, calendarios, mensajes externos,
cambiar SDK/proveedores). Los riesgos son concretos:

- Un efecto irreversible o un envío no deseado no se puede deshacer.
- Un fallo o ACK ambiguo puede repetir el efecto; el proveedor externo no
  garantiza idempotencia (misma limitación que BUG-050/F5.6).
- Un actor puede alcanzar datos de otra cuenta o de otro equipo.
- Varias personas operando el mismo equipo pueden duplicar o pisar efectos.
- La auditoría puede filtrar secretos o contenido libre si no se acota.

## Decisión

1. **Default deny.** Ningún efecto externo se habilita por disponibilidad, por
   cascada IA ni por configuración de un proveedor. Se requiere solicitud
   explícita, un addendum a este ADR, contrato y pruebas.
2. **Capacidad separada.** Los efectos externos usan una capacidad propia
   (p. ej. `effects:write`), concedida por actor en servidor. No se deriva de
   `admin:write` ni de una cookie/body/header.
3. **Intención durable antes del efecto.** Toda salida externa pasa por un
   ledger/outbox con clave de idempotencia y estados
   `pending|sending|accepted|delivery_unknown|failed`, reutilizando la semántica
   de F5.6. `delivery_unknown` exige conciliación; nunca reenvío ciego.
4. **Confirmación humana para efectos irreversibles.** El control humano exige
   barrera explícita (takeover/cancelación y confirmación), no solo un estado
   visual. No se envía en modo human sin confirmación.
5. **Allowlist y alcance acotado.** Por cuenta/contacto y política, default
   deny; cada herramienta declara su alcance y no accede a datos de otra cuenta.
6. **Resiliencia acotada.** Todo `fetch` lleva timeout explícito; 4xx no
   reintenta, transitorio (red/timeout/5xx) hace 1 reintento con backoff. No se
   promete exactly-once del proveedor externo.
7. **Auditoría durable y sin secretos.** Actor, herramienta, efecto, objetivo
   (referencia acotada), clave de idempotencia y resultado; sin tokens, claves
   ni contenido libre. Retención acotada y configurable.
8. **Equipos.** Un efecto externo compartido declara dueño y coordinación; no se
   comparten sesión ni credenciales y el transporte sigue siendo dueño único por
   canal (ADR-003). La coordinación multi-operador que exija un nuevo contrato
   requiere otra ADR.
9. **Proveedores/SDK.** No se cambia la configuración de IA por disponibilidad.
   La cascada y el store durable (ADR-007/008) son la única vía, con versión y
   auditoría.

## Condiciones de activación

- Solicitud concreta y addendum con herramientas, schemas, capacidades,
  allowlist, retención y pruebas.
- Contratos OpenAPI/JSON Schema generados; validar forma no equivale a
  autorización ni a servicio implementado.
- Pruebas: 4xx vs transitorio, timeout, ACK ambiguo/reinicio, conciliación,
  allowlist, auditoría sin secretos y control humano.
- Verificación en vivo solo lectura; no activar efectos hasta cerrar la unidad.

## Consecuencias

- F10 no gana efectos externos: el sistema conserva el comportamiento actual.
- Cualquier activación futura es explícita, acotada, auditable y reversible en
  configuración (aunque el efecto externo ya ejecutado no lo sea).
- Se mantiene la promesa at-least-once, no exactly-once.
- La complejidad del ledger, la allowlist y la conciliación se añade solo
  cuando se solicite y se demuestre necesaria.