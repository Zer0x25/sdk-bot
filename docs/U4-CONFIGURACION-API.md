# U4 — Configuración en vivo: API y contratos

API autenticada para consultar y cambiar los tunables del Gateway sin editar
archivos de entorno. La interfaz React está en `/inbox/settings`.

## Frontera y permisos

Las rutas públicas cuelgan del panel (`/api/v1/...`) y el proxy las firma hacia
el bus interno del Gateway (`/v1/...`). Las tres exigen la capacidad
`admin:write` de la sesión:

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/api/v1/config` | Valores efectivos, origen, versión y flags de reinicio |
| `PATCH` | `/api/v1/config` | Cambios en memoria para trabajos nuevos |
| `GET` | `/api/v1/config/audit` | Últimas 500 entradas de auditoría |

Sin sesión: `401`. Con sesión sin `admin:write`: `403 FORBIDDEN`. La lista
blanca solo contiene claves `GATEWAY_*` / `STT_*` (48 claves); nunca expone
secretos ni escribe `.env`, `.env.tuning` ni ningún archivo.

## GET /api/v1/config

Cada elemento incluye metadatos de presentación desde
`packages/contracts/config-catalog.json`, `defaultValue` y, cuando corresponde,
`min`, `max`, `integer`, `enum` o `atMostKey`, procedentes del registro que
valida el PATCH.
Estos campos son opcionales en el contrato nuevo, por lo que acepta respuestas
de gateways anteriores. Los consumidores con validadores antiguos estrictos
(`additionalProperties: false`) deben actualizarse antes que el gateway: no
aceptarán campos adicionales. El panel utiliza los metadatos de presentación y
valida `min`, `max`, `integer`, `enum` y los pares `atMostKey` antes de guardar,
aplicar un preset o deshacer. Si faltan metadatos, usa el catálogo local de
compatibilidad y delega las restricciones no disponibles al gateway. Una prueba
comprueba que el catálogo de compatibilidad y el del gateway no diverjan. El
gateway continúa validando siempre.

```bash
curl -s -b 'sdkbot_session=<cookie>' http://127.0.0.1:5201/api/v1/config
```

Respuesta (`200`):

```json
{
  "items": [
    { "key": "GATEWAY_AFK_PROB", "value": 0.03, "source": "tuning", "restartRequired": false },
    { "key": "GATEWAY_BUSY_PROB", "value": 0.1, "source": "env", "restartRequired": false },
    { "key": "STT_TIMEOUT_MS", "value": 60000, "source": "default", "restartRequired": true }
  ],
  "configVersion": 1
}
```

`source` es una de `env`, `runtime`, `tuning` o `default` y describe de dónde
viene el **valor efectivo**, no el cambio. `restartRequired: true` significa que
el valor se leyó al arrancar y no cambiará con un `PATCH`.

## PATCH /api/v1/config

Se envía la versión leída en el `GET` y la lista de cambios. La validación es
atómica: si una entrada falla, no se aplica ninguna.

El registro rechaza claves duplicadas, conteos no enteros, valores de
`GATEWAY_PRELOAD_SOURCE` distintos de `baileys` y `brain`, y pares mínimo/máximo
invertidos. Los pares se comprueban sobre el estado efectivo proyectado,
respetando la precedencia de entorno, y solo cuando el PATCH toca el par.
Los rechazos por valores de claves conocidas incluyen en `422
VALIDATION_ERROR` una lista `details` con `field` y `reason`. Para un rango
invertido se identifican ambos extremos. Las claves desconocidas y los cuerpos
inválidos conservan el error genérico y no reflejan valores recibidos. El panel
muestra los motivos válidos junto a las claves conocidas, conserva el borrador
y limpia los filtros si ocultaban los campos. Al editar o descartar el borrador
retira los errores anteriores; el servidor sigue siendo la autoridad.

```bash
curl -s -X PATCH -b 'sdkbot_session=<cookie>' \
  -H 'content-type: application/json' \
  -d '{
        "expectedVersion": 1,
        "updates": [
          { "key": "GATEWAY_AFK_PROB", "value": 0 },
          { "key": "GATEWAY_BUBBLE_MAX_CHARS", "value": 180 }
        ]
      }' \
  http://127.0.0.1:5201/api/v1/config
```

Respuesta (`200`): la misma forma que el `GET`, con `configVersion` incrementado
y un campo adicional `envOverrides`:

```json
{
  "items": [ "…" ],
  "configVersion": 2,
  "envOverrides": [
    { "key": "GATEWAY_BUSY_PROB", "value": 0.1, "source": "env" }
  ]
}
```

`envOverrides` señala las claves parcheadas que `process.env` anula por
precedencia: el cambio quedó registrado pero **no surte efecto**. La UI muestra
esta señal para no dar un falso éxito.

### Errores

| Estado | Código / causa |
| --- | --- |
| `401` / `403` | Sesión ausente o sin `admin:write` |
| `409 VERSION_CONFLICT` | `expectedVersion` obsoleta; el error incluye `currentVersion` |
| `422 VALIDATION_ERROR` | JSON malformado, `UNKNOWN_KEY`, `INVALID_VALUE`, `VALUE_TOO_LOW`, `VALUE_TOO_HIGH` o cuerpo inválido |

Tras un `409`, vuelve a hacer `GET` y reintenta con la versión nueva. Si el
valor enviado es idéntico al efectivo, la operación es idempotente: no sube la
versión ni genera auditoría.

Ejemplo de cuerpo inválido (fuera de rango):

```bash
curl -i -X PATCH -b 'sdkbot_session=<cookie>' \
  -H 'content-type: application/json' \
  -d '{"expectedVersion":1,"updates":[{"key":"GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS","value":0}]}' \
  http://127.0.0.1:5201/api/v1/config
# 422 VALIDATION_ERROR — el mínimo de ese intervalo es 1000 ms
```

## GET /api/v1/config/audit

```bash
curl -s -b 'sdkbot_session=<cookie>' http://127.0.0.1:5201/api/v1/config/audit
```

```json
{
  "items": [
    {
      "actorId": "11111111-1111-4111-8111-111111111111",
      "action": "update",
      "key": "GATEWAY_AFK_PROB",
      "oldValue": 0.03,
      "newValue": 0,
      "timestamp": "2026-11-29T05:40:00.000Z",
      "requestId": "9b1f…"
    }
  ]
}
```

Se devuelven como máximo las **últimas 500** entradas, de antigua a reciente,
para cumplir el `maxItems` del contrato `ConfigAuditResponse`. No contienen
secretos.

## Precedencia y versionado

La configuración efectiva se resuelve, en orden:

1. `process.env` del proceso Gateway.
2. Overrides de runtime (los que envía `PATCH`).
3. `.env.tuning` del repositorio.
4. Defaults del registro.

`configVersion` empieza en `1` y se incrementa **una vez por `PATCH` que cambia
al menos un valor**. El `expectedVersion` evita que dos administradores se
pisen cambios: el primero gana y el segundo recibe `409`.

## Reinicio y persistencia real

- **32 claves son dinámicas** (`restartRequired: false`). Cada consumidor toma
  `getEffectiveSnapshot()` al iniciar un trabajo y mantiene ese snapshot
  inmutable durante el trabajo; un `PATCH` afecta al trabajo siguiente sin
  reiniciar.
- **16 claves requieren reinicio** (`restartRequired: true`):
  `GATEWAY_AI_MAX_CONCURRENCY`, `GATEWAY_PRELOAD_*`, `GATEWAY_QR_*`,
  `GATEWAY_PAIRING_*` y `STT_*`. Se leen al arrancar y la UI bloquea su edición.
- **Los cambios de `PATCH` no son persistentes.** Los overrides viven en un
  `Map` en memoria, igual que `configVersion` y el log de auditoría. Al
  reiniciar el Gateway, la versión vuelve a `1`, el auditoría se vacía y los
  overrides desaparecen. Para fijar un valor de forma permanente, edita
  `.env.tuning` o define la variable en el entorno del proceso; la API nunca
  escribe esos archivos.
- `GATEWAY_PRESENCE_CLEANUP_INTERVAL_MS` tiene un mínimo de `1000` ms en la
  validación y un acotamiento adicional en el consumidor, de modo que un valor
  inseguro desde entorno o tuning tampoco provoca un bucle de temporizadores.

## Presets de la UI

- **Natural**: ritmo equilibrado (defaults del registro).
- **Ágil**: sin AFK/BUSY, pausas y tiempos de tecleo reducidos.
- **Personalizado**: edición manual clave por clave.

Los presets solo envían claves dinámicas que no estén anuladas por `process.env`
y que difieran del valor efectivo.

Se pueden guardar hasta tres presets personalizados con nombre (máximo 40
caracteres, sin nombres vacíos o duplicados). Guardan los valores editables del
borrador actual en `localStorage` del navegador; no se envían al Gateway ni
persisten como configuración operativa. Se conservan al recargar en ese mismo
navegador, se pueden eliminar y, al aplicarlos, usan la misma vista previa y
confirmación que los presets integrados.

## Módulos relacionados

La configuración de proveedores/modelos de IA y su cascada tiene persistencia
propia y no reutiliza estos overrides volátiles: ver
[U4-IA-PROVEEDORES.md](U4-IA-PROVEEDORES.md).
