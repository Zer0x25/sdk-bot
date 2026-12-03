# U4-IA — Proveedores, modelos y cascada

El navegador nunca contacta a un proveedor ni al Brain directamente:

```
React (/inbox/assistant) → Panel (sesión/API v1) → Gateway firmado → Brain → proveedor
```

La pantalla permite configurar OpenAI, Anthropic, Gemini, OpenRouter, Groq y
proveedores personalizados compatibles con OpenAI. Los proveedores conocidos
usan sus endpoints fijos; el compatible permite URL base propia, clave Bearer o
sin clave y, si se habilita expresamente, una dirección privada/local.

La lista de modelos se obtiene del catálogo que publica cada proveedor y se
filtra por los datos disponibles en ese catálogo. Esto no garantiza que toda
entrada permita una generación compatible con el adapter del Brain. En
particular, el catálogo de OpenAI publica IDs sin indicar si cada modelo admite
Chat Completions. El catálogo permite configurar un modelo; por sí solo no
garantiza que ese ID acepte todos los parámetros de generación del adapter.

## Persistencia y secretos

- Todo vive en **un único archivo privado** `ai_providers.json` (ruta
  `BRAIN_PROVIDERS_CONFIG_PATH`, por defecto bajo `SDK_BRAIN_STATE_DIR`).
- Contiene `schemaVersion`, `configVersion`, proveedores, cascada y últimas 500
  auditorías. Escritura atómica: temporal `0600` en el mismo directorio,
  `flush`/`fsync`, `os.replace`. No se usa cifrado casero: el volumen y sus
  backups se tratan como secretos, igual que `brain/.env`.
- Al iniciar Brain, si el archivo **no existe**, se realiza una única
  migración desde las variables antiguas de `brain/.env` y `.env.tuning` y se
  instala el archivo privado con escritura atómica sin reemplazar un archivo
  concurrente. Se conservan modelos, orden de cascada, timeouts y claves como
  valores runtime. Si el archivo existe pero está corrupto, el sistema
  **falla cerrado**.
- Si un archivo existente conserva referencias antiguas `env:VARIABLE`, la
  migración las convierte a claves runtime y conserva el resto del documento.
  Si falta una clave referenciada, falla cerrado sin modificar el archivo. Un
  archivo runtime existente nunca se reimporta desde el entorno.
- Después de la migración, el archivo es la única autoridad. No hay una acción
  para reimportar ni reemplazar la configuración runtime con valores de
  entorno. Proveedores y cascada se mantienen con las operaciones de alta,
  edición, borrado y guardado.
- El DTO público nunca incluye claves: solo `secretConfigured` y `secretSource`
  (`runtime` o `none`). La clave se envía como
  `{action:"set", value:"..."}` o `{action:"clear"}` y se limpia del estado
  local del formulario al guardar o probar. No entra en React Query,
  `localStorage`, logs ni auditoría.
- El caché de catálogos vive solo en memoria del Brain. Su clave combina tipo,
  URL base, autorización y una huella SHA-256 con sal de proceso de la clave
  resuelta; no conserva la clave original en la clave de caché.

## API v1 (todas exigen `admin:write`)

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/api/v1/ai/config` | Proveedores saneados, cascada, versión y deadline |
| `POST` | `/api/v1/ai/providers` | Alta |
| `PATCH` | `/api/v1/ai/providers/:id` | Edición con `expectedVersion` |
| `DELETE` | `/api/v1/ai/providers/:id?expectedVersion=N` | Borrado; 409 si está en cascada |
| `PUT` | `/api/v1/ai/routing` | Sustituye la cascada con `expectedVersion` |
| `GET` | `/api/v1/ai/providers/:id/models?query=&offset=&limit=` | Página de 50 modelos |
| `POST` | `/api/v1/ai/providers/:id/models/refresh` | Redescubrimiento |
| `POST` | `/api/v1/ai/provider-test` | Descubrimiento `models` del borrador o proveedor guardado; prueba sintética `generation` |
| `GET` | `/api/v1/ai/audit` | Últimas 500 entradas saneadas |

Antes de guardar un proveedor, la UI envía `mode: "models"` con los datos del
borrador, la clave write-only y `query`, `offset` y `limit` (hasta 50) en el
cuerpo. No se requiere ingresar un modelo ni se persiste el borrador. El Brain
consulta el catálogo y devuelve solo IDs; al guardar, el modelo elegido queda
en `modelIds`. Para un proveedor guardado, GET y refresh usan las rutas de la
tabla. La página del navegador tiene 20 s y los límites de Panel/Gateway son
15 s; el Brain cancela el descubrimiento a los 9 s (máximo 5 s por petición al
proveedor).

Agregar un ID al borrador y guardarlo no cambia la cascada activa. La pantalla
ofrece una acción separada para usar un modelo como principal, conservando las
reservas existentes. Si la cascada ya tiene sus diez pasos, la UI pide elegir
cuál reserva reemplazar antes de guardar el cambio.

Los errores de red, DNS, clave o catálogo no incluyen el cuerpo del proveedor:
devuelven HTTP 200 con `available: false`, `ok: false` en provider-test y un
código acotado, para que la UI pueda pedir revisar la URL o la clave. Un ID
inexistente da 404; una entrada o página inválida da 422; un archivo de
proveedores corrupto da 503.

## Catálogos externos

| Proveedor | Solicitud de catálogo implementada | Filtro/alcance |
| --- | --- | --- |
| OpenAI | `GET https://api.openai.com/v1/models` con Bearer | IDs publicados; no declara capacidad de Chat Completions |
| Anthropic | `GET https://api.anthropic.com/v1/models` con `x-api-key` y `anthropic-version` | IDs publicados por la clave |
| Gemini | `GET https://generativelanguage.googleapis.com/v1beta/models` con `x-goog-api-key` | Solo modelos que anuncian `generateContent`; usa `name` sin `models/` y recurre a `baseModelId` si `name` falta |
| OpenRouter | `GET https://openrouter.ai/api/v1/models` con Bearer | Solo modelos de texto con endpoint `/api/v1/chat/completions` |
| Groq | `GET https://api.groq.com/openai/v1/models` con Bearer | IDs que informa la API |
| Compatible custom | `GET {baseUrl}/models`, con Bearer o sin Authorization | Forma compatible `{data:[{id}]}`; el host y la autorización se validan antes de conectar |

Fuentes de referencia: [OpenAI Models](https://developers.openai.com/api/reference/resources/models/methods/list), [Anthropic List Models](https://platform.claude.com/docs/en/api/models/list), [Gemini Models](https://aistudio.google.com/api-reference/models), [OpenRouter List Models](https://openrouter.ai/docs/api/api-reference/models/get-models) y [Groq Models](https://console.groq.com/docs/models).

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
- Sin redirects. Los adapters construyen rutas fijas para `/models`,
  `/chat/completions`, Anthropic `/messages` y Gemini
  `/models/{id}:generateContent`; nunca se siguen URLs devueltas por el
  proveedor.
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
- El adapter custom con `auth: none` no envía `Authorization`; los providers
  configurados adjuntan sus claves por Bearer, `x-api-key` o `x-goog-api-key`
  según su contrato.
- Producción o Brain no-loopback exigen `BRAIN_API_KEY` para administración.
- Riesgo residual: DNS rebinding y una cuenta `admin:write` maliciosa. Se
  mitiga con destinos fijos, sin redirects y bloqueo de metadata.

## Operación

- Docker comparte `/var/lib/sdk-bot/ai_providers.json` entre Brain y Gateway
  mediante `BRAIN_PROVIDERS_CONFIG_PATH`. El reset coordinado conserva la
  configuración de proveedores. En una instalación nueva el archivo se crea
  al iniciar Brain, antes de aceptar tráfico.
- El backup del volumen contiene claves: mantener el mismo tratamiento secreto,
  sin exportaciones separadas ni valores en logs/checksums.

## Provider custom: validación live por destino

El adapter personalizado sigue limitado al contrato OpenAI-compatible. No se
afirma compatibilidad con un servicio custom hasta verificar su URL, catálogo,
autenticación y payload. Antes de habilitar un destino nuevo hay que comprobar:

1. URL base alcanzable desde el Brain/contenedor y si ya incluye `/v1`.
2. Autenticación real: sin clave o Bearer son las cubiertas; otro esquema
   requiere adapter específico.
3. Si existe `GET /models`, su forma `{data:[{id}]}` y límites; si no existe,
   se ingresan IDs manuales y no bloquea la generación.
4. Que `POST /chat/completions` acepte `model`, mensajes con roles
   `system/user/assistant`, `temperature`, `top_p`, `max_tokens`, `stream=false`
   y qué parámetro de límite admite realmente.
5. Que devuelva texto en `choices[0].message.content` y cómo informa
   400/401/403/404/429/5xx.
6. TLS/CA, redirects y latencia. No asumir `/health`, streaming, JSON mode,
   tools, visión ni otras capacidades.

La aceptación live es: descubrir o registrar un modelo manual y ejecutar una
generación mínima con prompt sintético y sin historial. Si exige otro payload,
streaming o auth, se implementa un adapter específico; eso bloquea solo ese
destino custom, no a los proveedores clásicos.

## Actualización 2026-12-03 — retiro de la reimportación legacy

La cascada y el registro runtime se administran mediante alta, edición, borrado
y guardado de cascada. Se quitó el botón y el endpoint que reemplazaban la
configuración guardada por los valores legacy. La importación inicial queda
disponible solo como bootstrap de una sola vez: si `ai_providers.json` no existe,
el inicio de Brain escribe la migración al archivo privado; después, las
variables de entorno ya no son fuente de configuración.

Verificación: contratos raíz 19/19; `cd apps/gateway && npm run check` con
Panel 86/86, prueba `panelWebBuild` 1/1 y Gateway 626/626; Brain, pruebas
`test_provider_store.py` y `test_ai_admin_fail_closed.py`, 13/13. La ruta retirada
devuelve 404 en las pruebas Gateway y Brain. `providers.spec.ts` de Playwright
pasó 3/3 en el Panel Compose (proyecto `1440-light`, API simulada). No se
conectaron proveedores ni canales reales.

## Actualización 2026-12-03 — diagnóstico seguro de fallos

Los fallos del proveedor ahora exponen códigos acotados en `code` y `message`.
Las respuestas HTTP incluyen status y categoría, por ejemplo
`HTTP_429_RATE_LIMITED`, `HTTP_401_AUTH_REJECTED` o
`HTTP_503_UPSTREAM_ERROR`. DNS, TLS, conexión y timeout tienen categorías
propias. El catálogo devuelve el mismo status/categoría cuando el endpoint
responde fuera de 200.

Brain registra el código al avanzar a la siguiente entrada de cascada. No
registra URL, headers, cuerpo upstream, mensaje de excepción ni clave. La
respuesta del error de generación conserva únicamente códigos internos
conocidos o la clasificación; no incluye el contenido recibido del proveedor.

Evidencia local: `cd apps/brain && ../../brain/venv/bin/python -m pytest tests/test_provider_registry.py -q` (20/20) y Ruff focal sobre
`provider_registry.py` y `tests/test_provider_registry.py`. Las pruebas usan un
servidor HTTP local y cuerpos canario; no contactan proveedores ni canales.

## Retiro del uso runtime de variables legacy

El primer inicio conserva una ventana de importación para instalaciones sin
`ai_providers.json`. El importador escribe las claves en el JSON con permisos
`0600`; no registra valores ni los devuelve por API. Solo promueve las
referencias antiguas `env:GROQ_API_KEY`, `env:OPENROUTER_API_KEY` y
`env:GEMINI_API_KEY`. Una referencia fuera de esa lista, una clave faltante o
un fallo de escritura detiene el inicio y conserva el archivo original.

Las variables de proveedor que quedan en `.env.tuning` y `brain/.env` son solo
fuente de migración mientras una instalación todavía no tenga archivo runtime.
Después de la primera migración, cambiarlas no cambia el provider ni la
cascada. No borrar esa fuente antes de confirmar la existencia del JSON en una
instalación antigua: allí puede estar la única copia de sus modelos y
timeouts.

Verificación focal: las pruebas de `provider_store.py` cubren importación de
claves sin fugas al DTO, autoridad permanente del JSON, promoción de referencias
`env:`, fallo cerrado si falta una clave y protección contra reemplazo
concurrente. No se ejecutó la migración contra volúmenes reales.
