# Producción con Docker Compose

La producción Linux usa cuatro contenedores: `brain`, `stt`, `gateway` y `panel`.
El código es el mismo que en desarrollo; Docker aporta aislamiento, reinicio
automático y persistencia mediante volúmenes.

## Preparar Y Arrancar

1. Crea `brain/.env` con las API keys. No lo versiones.
2. Configura `gateway/panel/.env` con OAuth. Proporciona a Compose la variable
   `SDK_PANEL_GATEWAY_SECRET` (secreto servidor >=32 bytes, diferente del de cookie
   y de claves IA) mediante el entorno del servicio o un archivo de entorno privado
   pasado con `--env-file`. Compose la exige y la inyecta a gateway/panel; definirla
   solo en el env_file del panel no la entrega al gateway. No versionar secretos.
3. Desde la raíz ejecuta:

```bash
docker compose -f deploy/docker/compose.yml build
docker compose -f deploy/docker/compose.yml up -d
docker compose -f deploy/docker/compose.yml ps
docker compose -f deploy/docker/compose.yml logs -f gateway
```

Compose sirve el panel en `:3005` interno a través de la red externa `proxy_net`
para Caddy; no publica puertos del panel, brain, bus ni status en el host.
El panel ejecuta `node /app/apps/panel/index.js`, sin abrir otra sesión de
WhatsApp. Gateway y panel instalan contracts desde `packages/contracts` como
dependencia local, sin instalar el workspace raíz en la imagen. Configuración y límites:
[frontera F1B](../../docs/FRONTERA-AUTENTICADA-V1.md).

La nueva base React/Vite se construye en una etapa Docker separada y el mismo
proceso del panel puede servirla en `/inbox`. Para verla durante esta transición,
define `PANEL_CONVERSATIONS_UI_ENABLED=true` en el entorno de Compose; por defecto
permanece apagada y la interfaz legacy sigue en `/`. La bandeja ya incluye
historial, envío y control humano; para que el takeover funcione, el volumen debe
tener autoridad SQLite (ver la sección siguiente).

## Activar control de conversaciones

Un volumen nuevo o recreado conserva `control_authority.mode=legacy`; la bandeja
responde `CONTROL_AUTHORITY_NOT_ACTIVE` al intentar takeover. La activación es
deliberada y exige revisar el dry-run. Con una sola instancia y el Gateway
detenido:

```bash
docker stop docker-gateway-1

# 1) Revisión de solo lectura: debe responder cutoverAllowed=true y sin blockers.
docker run --rm --volumes-from docker-gateway-1 \
  -e SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
  -e SDK_CONTACTS_DB_PATH=/var/lib/sdk-bot/contacts_db.json \
  -e SDK_SETTINGS_DB_PATH=/var/lib/sdk-bot/settings_db.json \
  -e SDK_BRAIN_PROFILES_DIR=/app/brain/profiles \
  -e SDK_GATEWAY_LOCK_PATH=/var/lib/sdk-bot/.gateway.lock \
  -w /app/apps/gateway --entrypoint node docker-gateway \
  scripts/control-import-dry-run.js --exclude-no-conversation

# 2) Staging y corte (solo si el informe anterior está listo).
docker run --rm --volumes-from docker-gateway-1 \
  -e SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
  -e SDK_CONTACTS_DB_PATH=/var/lib/sdk-bot/contacts_db.json \
  -e SDK_SETTINGS_DB_PATH=/var/lib/sdk-bot/settings_db.json \
  -e SDK_BRAIN_PROFILES_DIR=/app/brain/profiles \
  -e SDK_GATEWAY_LOCK_PATH=/var/lib/sdk-bot/.gateway.lock \
  -w /app/apps/gateway --entrypoint node docker-gateway \
  scripts/control-import.js --apply --cutover --exclude-no-conversation

docker start docker-gateway-1
```

No ejecutar el corte con el Gateway activo ni sin revisar `blockers`; guarda una
copia de `conversations.db`, contactos y settings antes de aplicar. El nombre de
imagen/contenedor puede variar según el proyecto de Compose; ajústalo si no es
`docker-gateway-1`/`docker-gateway`. Detalle, recuperación y rollback:
[F5.3](../../docs/F5.3-STAGING-CUTOVER.md).

## Estado Y Operación

- `sdk-bot-production-state` conserva la sesión de WhatsApp, agenda, settings,
  cola, broadcasts y memoria SQLite.
- `brain/profiles/` se monta desde el repositorio para que los perfiles SOUL
  editados por el panel no desaparezcan al recrear la imagen.
- Los volúmenes `sdk-bot-production-gateway-logs` y
  `sdk-bot-production-brain-logs` conservan los logs que consume el panel.
- `sdk_bot_stt_models` conserva el modelo faster-whisper usado por el servicio
  `stt` interno; no publica el puerto 9000 en el host y solo lo consume gateway
  a través de la red Docker.
- Para detener sin borrar datos: `docker compose -f deploy/docker/compose.yml down`.
- Para actualizar: `docker compose -f deploy/docker/compose.yml build --pull && docker compose -f deploy/docker/compose.yml up -d`.
- `docker compose down -v` es destructivo: borra el estado persistente y exige
  volver a vincular WhatsApp.

El modo desarrollo no usa Compose: arranca brain, gateway y panel con
`bash deploy/linux/dev.sh up all` (o por componente `up brain`, `up gateway panel`).

## Despliegue local sin `sudo`

`bash deploy/linux/deploy.sh up` hace el mismo trabajo que el Compose manual
pero sin pedir contraseña de administrador: comprueba el acceso al daemon de
Docker como usuario normal, crea `brain/.env` y `gateway/panel/.env` con
secretos aleatorios locales si faltan, extrae `SDK_PANEL_GATEWAY_SECRET` a un
archivo privado fuera del repositorio (`~/.config/sdk-bot/compose.env`) y
detiene el stack de desarrollo para no duplicar la sesión de WhatsApp.

Añade `deploy/docker/compose.local.yml` como override: publica el panel solo en
`127.0.0.1:5201` y desactiva OAuth, que requiere credenciales de Google. En
un servidor expuesto usa el compose de producción sin ese override: el panel
debe quedar solo en la red interna de Caddy, con `PANEL_GOOGLE_CLIENT_ID` y
`PANEL_GOOGLE_CLIENT_SECRET` reales.

# Journal de reset

Compose configura `SDK_RESET_JOURNAL_PATH=/var/lib/sdk-bot/.reset-journal.json` en el volumen `sdk_bot_state`. El bootstrap exige el montaje esperado y consulta el journal antes de cargar el Gateway. Si entra en recovery, `/health` responde con `status: recovery` y `ready: false`. Los archivos `.gateway.lock.guard` y `.brain.lock` quedan en el volumen para conservar la exclusión entre arranques y compartir la identidad del lock de Brain. Si se cambia la ubicación del journal, hay que inventariar y reconciliar cualquier registro anterior antes de usar la nueva.

La imagen de Gateway compila el helper Linux de wipe en una etapa de build independiente y lo copia a `/usr/local/libexec/sdk-bot/reset-wipe-linux`, root-owned y modo `0555`; el runtime no incluye el compilador. El puente del inventario está conectado al coordinador con las rutas de los volúmenes, pero `FACTORY_RESET_DISABLED` continúa bloqueando el reset. La matriz J4 también comprueba la identidad y permisos del helper empaquetado.

## Matriz aislada de recovery J4

Desde la raíz, con Docker local y una imagen de prueba construida desde el repo:

```bash
docker build -f deploy/docker/gateway.Dockerfile -t sdk-bot-j4-test:local .
SDK_J4_TEST_IMAGE=sdk-bot-j4-test:local node --test deploy/docker/tests/reset-journal.test.cjs
```

La matriz crea volúmenes y contenedores desechables con `--network none`. Usa
el entrypoint real, un journal sintético y consultas locales firmadas. Comprueba
la recreación tras cada transición, los cortes durante la finalización, el
doble arranque y el rechazo de un directorio sin montaje o sobre `tmpfs`.

## Matriz aislada del volumen de logs

Desde la raíz, con las dependencias de Gateway instaladas, Docker local y un
compilador C con soporte de enlazado estático:

```bash
npm ci --prefix apps/gateway
SDK_RESET_LOG_TEST_IMAGE=sdk-bot-j4-test:local node --test deploy/docker/tests/reset-log-volume.test.cjs
```

La prueba usa la imagen local para ejecutar Node y `flock`, el código actual
del Gateway en un montaje de solo lectura y dos volúmenes desechables. Ejecuta
el logger y el helper reales con un recibo Brain sintético y sin red. Comprueba
el drenaje del logger, las rotaciones, la preservación de archivos ajenos y la
recreación tras un borrado parcial. El caso de error de cierre inyecta un fallo
de drenaje.
