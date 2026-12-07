# F-EXTRA: Seguimiento de presencia (`/seguir`)

Observador **de solo lectura** que acumula *metadatos de actividad* de un
contacto WhatsApp elegido por el admin y envía informes al self-chat.
Nunca toca el pipeline de decisiones, la captura durable (F2B) ni los flujos IA.

## Comando

| Forma | Efecto |
|---|---|
| `/seguir <num>` | Alta (o renovación) del seguimiento. Snapshot inmediato + informe cada 24 h. |
| `/seguir <num> ahora` | Construye el informe de la ventana vigente y rola la ventana. |
| `/seguir <num> off` | Detiene el seguimiento y libera cupo. |
| `/seguir` (vacío) | Lista de seguimientos activos con último estado conocido. |
| cita + `/seguir` | El dispatcher ya extrae el número del mensaje citado. |

Aliases: `/sig`, `/vigilar`. Superficie: self-chat WhatsApp (consola del panel
incluida vía `commandHandler`). Telegram no entrega presencia de usuarios: si el
objetivo no es WhatsApp el tracker simplemente no recibe eventos.

## Arquitectura

```
runtime.js (presence_update)
  └─ messageHandler.handlePresenceUpdate ──► presenceTracker.recordPresence()
adapter (messages.upsert → StandardMessage)
  └─ messageHandler.processIncomingMessage ─► presenceTracker.recordInbound()
adapter (sendMessageRaw OK)
  └─ whatsappAdapter ──────────────────────► presenceTracker.noteOutbound()
commando /seguir ──► handlers/commands/tracking.js ──► services/presenceTracker.js
```

Todos los hooks están envueltos en `try/catch`: un fallo del observador jamás
altera el flujo del mensaje (misma disciplina que los demás servicios con efecto
secundario fuera del pipeline puro `services/pipeline.js`).

### Máquina de estados de ráfagas

- `composing`/`recording` abren (o extienden) una ráfaga `typing`/`voice`.
- `paused`/`available`/`unavailable` cierran la ráfaga abierta.
- Si un mensaje del cliente llega ≤60 s tras cerrar la ráfaga, ésta se empareja
  con el mensaje y alimenta la heurística de velocidad (~wpm).
- Ráfaga sin mensaje posterior tras `GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS`
  cuenta como **borrador abandonado** (heurística, marcada "aprox").

## Datos del informe

Tier 1 (observación directa):

- Ráfagas de teclado y de nota de voz (cantidad + minutos acumulados).
- Ratio voz/texto (% voz) — indica canal preferido del cliente.
- Mensajes recibidos (total, audios, caracteres) de la ventana.
- Calor por hora local (histograma 0–23 en bloques 00–11 / 12–23).
- Plataformas (`key.platform`: android/iphone/web/desktop) con %.
- Latencia aproximada entre nuestra última salida y su mensaje (mediana).
- Estado actual de presencia (`en línea`, `escribiendo`, `grabando`, …).

Tier 2 (heurísticas, marcadas "(aprox)" en el informe):

- Velocidad de tipeo estimada (caracteres de su mensaje / duración de la ráfaga).
- Borradores abandonados.

Limitaciones honestas (mismo espíritu que BUG-037/F2B3 — no afirmar durables
que no lo son): sin suscripción previa no hay eventos retained garantizados;
con mensajería efímera los históricos quedan truncados; latencia usa "mensajes
recibidos" como proxy del momento de lectura real.

## Identidad

Una identidad se guarda con los dígitos canónicos del teléfono. El índice
`candidateIndex` mapea candidatos (phone, LID, JID crudo) → tracker, de modo que
la presencia y los mensajes converjan aunque lleguen con sabores distintos de
JID (convención dual phone/LID del repo). La suscripción live usa
`sock.presenceSubscribe(jid)` para phone (`@s.whatsapp.net`) y LID (`@lid`),
re-emitida cada `GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS`.

## Retención y ciclo de vida

- Estado 100 % RAM, cupo `GATEWAY_PRESENCE_TRACK_MAX` (20).
- Tails capados: ≤`BURSTS_TAIL` ráfagas, ≤50 samples velocidad/latencia, ≤50 salidas.
- Expira por inactividad tras `GATEWAY_PRESENCE_TRACK_TTL_MS` (7 d) en el sweep
  del limpiador RAM existente (`runRamCleanup` → `sweepExpired`).
- `stopForReset` del handler llama `presenceTracker.stopAll()` (timers con
  `unref`, sin bloquear la barrera de reset).

## Knobs (`packages/contracts/config-catalog.json` + `configRegistry.js`)

| Clave | Default | Significado |
|---|---|---|
| `GATEWAY_PRESENCE_TRACK_MAX` | 20 | Cupo de contactos seguidos simultáneos |
| `GATEWAY_PRESENCE_TRACK_DIGEST_MS` | 24 h | Periodo del informe automático |
| `GATEWAY_PRESENCE_TRACK_TTL_MS` | 7 d | Caducidad por inactividad |
| `GATEWAY_PRESENCE_TRACK_SUB_REFRESH_MS` | 6 h | Re-emisión de presenceSubscribe |
| `GATEWAY_PRESENCE_TRACK_DRAFT_GAP_MS` | 2 min | Umbral de "borrador abandonado" |
| `GATEWAY_PRESENCE_TRACK_BURSTS_TAIL` | 400 | Ráfagas recordadas por contacto |

Todos son `restartRequired: false` y editables desde Ajustes del panel.

## Privacidad

Solo metadatos estructurales (horario, plataforma, duraciones, longitudes).
El contenido de los mensajes del cliente no se almacena, loguea ni reenvía:
el informe usa agregados (`charsIn`, `messagesIn`) sin texto.

## Tests

```bash
cd apps/gateway && node --test tests/presenceTracker.test.js
cd apps/gateway && node --test tests/commandCatalog.test.js
```

Cobertura: alta/cupo/cupos llenos, cierres de ráfaga typing/voice, plataformas,
pares de velocidad, latencia por salida propia, borradores, caducidad, índices
limpios al detener y `stopAll` en reset.
