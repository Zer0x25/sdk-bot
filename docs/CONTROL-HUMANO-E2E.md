# Control humano real de extremo a extremo

Fecha: 2026-12-04. Prueba sobre el despliegue Docker de producción local
(`compose.yml` + `compose.local.yml`), con la sesión de WhatsApp existente. No se
ejecutó reset ni se inició un segundo gateway.

## Alcance

- Cuenta WhatsApp `59b29faf-521b-4dd4-bcf9-ce410b2a0bf8` (número del bot
  `56994768656`).
- Conversación `25f00f85-4478-48ee-bb80-921a46dd1a5f`, contacto Jaime O. Mella V.
  (`56926426947`), política `allowed`.
- Actor de prueba: `71563e8a-7a90-8441-8156-7156b0f4ea85` (panel de desarrollo,
  OAuth deshabilitado en este host).
- El contacto respondió voluntariamente durante la ventana de control. El
  mensaje de prueba se envió solo a esa conversación.

## Recorrido y evidencia

| Paso | Resultado |
| --- | --- |
| Estado inicial | `automationMode=ai`, `ownerId=null`, `controlVersion=19`. |
| Takeover desde la UI/API | HTTP 200; `automationMode=human`, propietario el actor de prueba, `controlVersion=21`, `takenAt=2026-12-04T03:07:49.805Z`. La cabecera mostró «Atención humana · a tu cargo». |
| Envío humano | HTTP 202; `messageId=def9a356-96ae-459d-8928-3e4c8545aeb2`, `clientMessageId=377da4e6-aeb6-4e82-9f6d-1313433264be`, `providerMessageId=3EB0B49DDBAD73BBC59E67`, `deliveryStatus=sent`, `occurredAt=2026-12-04T03:07:55.000Z`. |
| Segundo envío operador | «ok», `occurredAt=2026-12-04T03:08:33.000Z`, procedencia `operator`, `deliveryStatus=sent`; permaneció en el hilo durante el control humano. |
| Entrada del cliente con control humano | «Ok», `occurredAt=2026-12-04T03:52:31.000Z`, `authorKind=customer`, `deliveryStatus=received`, `inboundSeq=8`. El log del gateway registró `🙈 [HANDOFF ACTIVO] IA pausada para esta conversación.` No hubo salida IA entre el takeover y el release. |
| Cola de reanudación | `candidateCount=1`, `truncated=false`, `excludedPendingDispatchCount=0`, `excludedUnprocessableCount=0`, `uncertainOutboundCount=0`; candidato `7924b727-852e-4400-aad0-e8d891991e1c`, `selectionVersion=0318128bbbc01ef356714f648bbc7d463d3fc3071fdf16670c3ed734ea38c36c`. |
| Release con `process_pending` | Ejecutado desde el panel seleccionando la única entrada elegible; `automationMode=ai`, `ownerId=null`, `controlVersion=22`. |
| Respuesta IA | `external_self` «ok», `occurredAt=2026-12-04T03:53:52.000Z`, `providerMessageId=3EB04EE3C42E193D64211A`, `deliveryStatus=sent`. El gateway registró generación de 2 caracteres y la simulación de escritura. `lastActivityAt` de la conversación quedó en ese instante. |

## Comprobaciones

- La IA no respondió mientras `automationMode=human`; la entrada quedó archivada
  y pendiente, y el release la procesó exactamente una vez.
- El hilo mostró los mensajes del operador como «Equipo» y la respuesta IA como
  «Enviado desde el canal», sin duplicados.
- La conversación quedó en `automationMode=ai`, `controlVersion=22`, sin
  propietario y sin revisión pendiente.
- El panel y la API siguieron respondiendo; el gateway conservó la sesión de
  WhatsApp y no se reinició el canal durante la prueba.

## Límites

- Es una sola conversación y una sola cuenta; no mide concurrencia, carga ni
  múltiples operadores.
- El panel estaba abierto en modo desarrollo (`PANEL_REQUIRE_AUTH`/OAuth
  deshabilitados). No valida el flujo OAuth ni grants de producción.
- La prueba usó un actor de desarrollo con grants completos; no valida subroles
  ni permisos parciales.
- El release seleccionó explícitamente una entrada; no valida lotes grandes,
  entradas truncadas ni reconciliación de salidas inciertas.
- No se promovió ningún snapshot ni se alteró la autoridad de control.
