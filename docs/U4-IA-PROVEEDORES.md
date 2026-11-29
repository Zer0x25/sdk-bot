# U4-IA — Proveedores, modelos y cascada

El navegador nunca contacta a un proveedor ni al Brain directamente:

```
React (/inbox/assistant) → Panel (sesión/API v1) → Gateway firmado → Brain → proveedor
```

Groq, OpenRouter y Gemini conservan su cascada y fallback heredados. Se añade un
proveedor `openai_compatible` con URL configurable, modelos manuales y
descubrimiento opcional.

## Persistencia y secretos

- Todo vive en **un único archivo privado** `ai_providers.json` (ruta
  `BRAIN_PROVIDERS_CONFIG_PATH`, por defecto bajo `SDK_BRAIN_STATE_DIR`).
- Contiene `schemaVersion`, `configVersion`, proveedores, cascada y últimas 500
  auditorías. Escritura atómica: temporal `0600` en el mismo directorio,
  `flush`/`fsync`, `os.replace`. No se usa cifrado casero: el volumen y sus
  backups se tratan como secretos, igual que `brain/.env`.
- Si el archivo **no existe**, se usa la configuración legacy de entorno y
  `.env.tuning`. Si existe pero está corrupto, el sistema **falla cerrado**:
  no hay llamadas IA ni fallback silencioso.
- La primera mutación importa una imagen completa de la configuración legacy.
  Desde entonces el archivo es la autoridad; reimportar es una acción explícita.
- El DTO público nunca incluye claves: solo `secretConfigured` y `secretSource`
  (`env`, `runtime` o `none`). La clave se envía como
  `{action:"set", value:"..."}` o `{action:"clear"}` y se limpia del estado
  local del formulario al guardar o probar. No entra en React Query,
  `localStorage`, logs ni auditoría.

## API v1 (todas exigen `admin:write`)

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/api/v1/ai/config` | Proveedores saneados, cascada, versión y deadline |
| `POST` | `/api/v1/ai/providers` | Alta |
| `PATCH` | `/api/v1/ai/providers/:id` | Edición con `expectedVersion` |
| `DELETE` | `/api/v1/ai/providers/:id?expectedVersion=N` | Borrado; 409 si está en cascada |
| `PUT` | `/api/v1/ai/routing` | Sustituye la cascada con `expectedVersion` |
| `POST` | `/api/v1/ai/routing/reimport` | Restaura la importación legacy |
| `GET` | `/api/v1/ai/providers/:id/models?query=&offset=&limit=` | Página de 50 modelos |
| `POST` | `/api/v1/ai/providers/:id/models/refresh` | Redescubrimiento |
| `POST` | `/api/v1/ai/provider-test` | Prueba `models` o `generation` de borrador o guardado |
| `GET` | `/api/v1/ai/audit` | Últimas 500 entradas saneadas |

Errores: `401`/`403` sesión o permiso, `404` proveedor desconocido, `409`
versión obsoleta o proveedor en uso, `422` validación, `503` configuración
inválida o Brain no disponible. Un fallo del proveedor durante una prueba
devuelve `ok:false` con código acotado, nunca el cuerpo upstream.

La respuesta de configuración no devuelve catálogos completos: los modelos se
paginan de 50 en 50 y todas las respuestas v1 caben en el límite de 64 KiB del
proxy. La UI usa `nextOffset` real para avanzar, pide confirmación antes de
eliminar un proveedor, bloquea el tipo al editar y avisa de borradores sin
guardar al cambiar de proveedor, recargar o navegar (incluidos enlaces y
atras/adelante). La clave se mantiene en estado local del formulario y no se
pasa como variable a las mutaciones de TanStack Query; se limpia al guardar o
probar. Hay prueba sintética de generación y la cascada se reordena con
botones o arrastrando.

## Cascada, snapshot y deadline

Cada generación toma un snapshot inmutable de proveedores y cascada. Editar la
configuración afecta a la siguiente generación; nunca cambia URL, modelo ni
clave a mitad de una cascada. El deadline total es
`BRAIN_PROVIDER_DEADLINE_MS` (por defecto 85 s, topado en 85 s para quedar por
debajo de los 90 s del Gateway). Cada intento usa
`min(timeoutDelProveedor, tiempoRestante)`; no se suman 25 + 25 + 40 s.

## Red y secreto

- Solo `http`/`https`, sin credenciales, query ni fragmento en la URL.
- Sin redirects. Se construyen únicamente `/models` y `/chat/completions`; nunca
  se siguen URLs devueltas por el proveedor.
- Se bloquean **siempre**, incluso con `allowPrivateNetwork: true`, los nombres
  de metadata (`metadata`, `metadata.google.internal`) y las direcciones
  link-local, multicast, unspecified y reservadas (incluidas
  `169.254.169.254`, `100.100.100.200` y su equivalente IPv4-mapeado).
  `loopback` y redes privadas requieren `allowPrivateNetwork: true` explícito.
- El nombre se resuelve y se valida antes de la petición, y la **IP validada se
  fija en el socket real** mediante un transporte que conserva el hostname para
  SNI. Así un cambio de DNS posterior no desvía la conexión. Un nombre que no
  resuelve se rechaza con `DNS_UNAVAILABLE`.
- La política de proxies es explícita: `trust_env=False`, sin proxies del
  entorno y sin redirecciones. No se siguen URLs devueltas por el proveedor.
- Verificación TLS siempre activa; una CA privada se configura en despliegue,
  nunca con `skip verify`. El cliente HTTP se declara explícitamente
  (`httpx2`) y se crea con `follow_redirects=False` para todos los adapters.
- Con `auth: none` no se envía ninguna cabecera `Authorization`; con Bearer se
  envía solo cuando hay secreto configurado.
- Producción o Brain no-loopback exigen `BRAIN_API_KEY` para administración.
- Riesgo residual: DNS rebinding y una cuenta `admin:write` maliciosa. Se
  mitiga con destinos fijos, sin redirects y bloqueo de metadata.

## Operación

- Docker comparte `/var/lib/sdk-bot/ai_providers.json` entre Brain y Gateway
  mediante `BRAIN_PROVIDERS_CONFIG_PATH`. El reset de fábrica incluye ese
  archivo; un Brain detenido no lo recrea (solo se crea al mutar).
- El backup del volumen contiene claves: mantener el mismo tratamiento secreto,
  sin exportaciones separadas ni valores en logs/checksums.

## Omnirouter: pendiente concreto para activarlo live

El módulo general, el adapter OpenAI-compatible, los modelos manuales y las
pruebas con servidor falso están listos. **No se afirma compatibilidad live con
Omnirouter**: no hay datos verificados de su endpoint/protocolo. Antes de
habilitarlo como proveedor real hay que comprobar:

1. URL base alcanzable desde el Brain/contenedor y si ya incluye `/v1`.
2. Autenticación real: sin clave o Bearer son las cubiertas; otro esquema
   requiere adapter específico.
3. Si existe `GET /models`, su forma `{data:[{id}]}` y límites; si no existe,
   se ingresan IDs manuales y no bloquea.
4. Que `POST /chat/completions` acepte `model`, mensajes con roles
   `system/user/assistant`, `temperature`, `top_p`, `max_tokens`, `stream=false`
   y qué parámetro de límite admite realmente.
5. Que devuelva texto en `choices[0].message.content` y cómo informa
   400/401/403/404/429/5xx.
6. TLS/CA, redirects y latencia. No asumir `/health`, streaming, JSON mode,
   tools, visión ni otras capacidades.

La aceptación live es: descubrir o registrar un modelo manual y ejecutar una
generación mínima con prompt sintético y sin historial. Si exige otro payload,
streaming o auth, se implementa un adapter específico; eso bloquea solo
Omnirouter, no a los proveedores clásicos.
