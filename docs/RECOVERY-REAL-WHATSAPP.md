# Recuperación real de sdk-bot (una sola instancia)

Fecha: 2026-12-04. Aplica al despliegue Docker de este host. Objetivo: restaurar
el volumen de estado desde un snapshot cifrado y volver a operar **una sola**
instancia de WhatsApp, sin reset y sin segundo dueño del canal.

Este procedimiento es manual y operado por una persona. No automatiza una
promoción: decide la parada, la restauración y la reconexión.

## Antes de empezar

- Confirmar que no hay otro gateway/local con las mismas credenciales.
- Tener a mano:
  - `~/.config/sdk-bot/backup-passphrase`
  - `~/.config/sdk-bot/compose.env`
  - `brain/.env` y `gateway/panel/.env` (o el kit de recuperación).
- Elegir el snapshot por nombre y verificar su checksum:
  ```bash
  BACKUP_DIR="$HOME/backups/sdk-bot"
  BACKUP_NAME=sdk-bot-state-YYYYMMDDTHHMMSSZ
  (cd "$BACKUP_DIR" && sha256sum -c "$BACKUP_NAME.sha256")
  ```
- Anunciar la ventana de indisponibilidad. El panel puede seguir arriba, pero
  el gateway/brain se detienen.

## 1. Detener producción de forma ordenada

```bash
cd /home/zer0x/Proyectos/sdk-bot
COMPOSE_FILES="$PWD/deploy/docker/compose.yml:$PWD/deploy/docker/compose.local.yml"
COMPOSE_ENV_FILE="$HOME/.config/sdk-bot/compose.env"

docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml \
  stop gateway brain
```

Comprobar que no quedan escritores del volumen:

```bash
docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml ps
```

No continuar si `gateway` o `brain` siguen `Up`.

## 2. Preparar la restauración

Restaurar en un volumen **nuevo** y validar antes de tocar producción. El
ensayo aislado `deploy/backup/restore-drill.sh` cubre este paso sin conectar
canales. Para una recuperación real, crear el volumen de destino y extraer:

```bash
RESTORE_VOLUME="sdk-bot-recovery-$(date -u +%Y%m%dT%H%M%SZ)"
HELPER_DIGEST="$(docker image inspect --format '{{index .RepoDigests 0}}' alpine:latest)"
docker volume create "$RESTORE_VOLUME"

gpg --batch --quiet --pinentry-mode loopback \
  --passphrase-file "$HOME/.config/sdk-bot/backup-passphrase" \
  --decrypt "$BACKUP_DIR/$BACKUP_NAME.tar.gz.gpg" \
  | docker run --rm -i --network none \
      --mount "type=volume,source=$RESTORE_VOLUME,target=/target" \
      "$HELPER_DIGEST" sh -ec 'tar -xzf - -C /target'
```

Validar SQLite y los archivos obligatorios en el volumen restaurado:

```bash
docker run --rm --network none \
  --mount "type=volume,source=$RESTORE_VOLUME,target=/var/lib/sdk-bot" \
  --entrypoint node \
  --env SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
  docker-gateway -e '
    const { createArchive } = require("./services/conversations");
    (async () => {
      const archive = createArchive({ path: "/var/lib/sdk-bot/conversations.db", restore: true });
      try {
        const ready = await archive.ready;
        const d = await archive.diagnostics();
        if (d.integrity !== "ok" || d.foreignKeys !== 0) throw new Error("ARCHIVE_CHECK_FAILED");
        process.stdout.write(JSON.stringify({ schemaVersion: ready.schemaVersion,
          dataEpoch: d.dataEpoch, seq: d.seq, messages: d.messages, integrity: d.integrity }) + "\n");
      } finally { await archive.close(); }
    })().catch(() => { process.stderr.write("ARCHIVE_RESTORE_STAGE_FAILED\n"); process.exitCode = 1; });
  '
```

Si la validación falla, detenerse y conservar el volumen para revisión.

## 3. Promover el volumen restaurado

La promoción es una decisión operativa explícita. No se restaura sobre el
volumen activo con escritores vivos.

1. Renombrar el volumen actual para conservarlo:
   ```bash
   docker volume inspect sdk-bot-production-state >/dev/null
   # No borrar el volumen actual: sirve para comparar el delta posterior.
   ```
2. Crear/usar `sdk-bot-production-state` con el contenido restaurado. Si el
   volumen destino ya existe, extraer el snapshot en él con el mismo comando de
   `docker run ... tar -xzf -` del paso 2, confirmando que `gateway` y `brain`
   siguen detenidos.
3. Conservar `.gateway.lock`, `.brain.lock` y `.reset-journal.json` del
   snapshot restaurado; el bootstrap los interpreta como dueños previos.

## 4. Arranque controlado sin canales

Primero arrancar solo `brain` y `gateway` con `SDK_GATEWAY_CHANNELS=""` para
validar archivo/control sin abrir transportes:

```bash
docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml \
  run --rm -e SDK_GATEWAY_CHANNELS="" gateway
```

Esperar `/ready` y comprobar el archivo:

```bash
curl -sS -m 5 http://127.0.0.1:3640/ready
```

Si `/ready` no llega a 200, revisar logs y no continuar:

```bash
docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml logs --tail 100 gateway brain
```

## 5. Reconectar una sola instancia

Solo cuando el arranque sin canales esté sano:

```bash
docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml up -d
```

Comprobar:

```bash
docker compose --env-file "$COMPOSE_ENV_FILE" \
  -f deploy/docker/compose.yml -f deploy/docker/compose.local.yml ps
curl -sS -m 10 http://127.0.0.1:5201/api/v1/accounts
```

Aceptar la reconexión solo si `whatsapp` aparece `connected` y no hay un
segundo proceso. Si aparece `standby`/`logged_out`, revisar el estado de la
sesión restaurada antes de insistir; no ejecutar reset.

## 6. Verificación y cierre

- Revisar conversaciones recientes y el último `controlVersion`.
- Confirmar que no hay envíos inciertos pendientes de reconciliar.
- Anotar el snapshot restaurado, la hora y el resultado.
- Conservar el volumen anterior y el snapshot hasta cerrar la revisión del delta.

## Criterios de parada

- Otro gateway activo o lock que no corresponda al proceso esperado.
- `integrity != ok`, `foreignKeys != 0` o falta de archivos obligatorios.
- `/ready` no llega a 200 en el arranque sin canales.
- WhatsApp queda en `standby` con `logged_out` o cambia de número.
- Cualquier duda sobre envíos inciertos o control: no promover y revisar.

## Límites

- Este runbook no prueba el envío real ni la continuidad del canal; la
  reconexión es una operación controlada con producción detenida.
- El delta posterior al snapshot no se recupera automáticamente. Conservar el
  volumen anterior y revisar mensajes/control antes de decidir.
- Sin copia externa, la pérdida del disco/host no está cubierta; este documento
  asume que el snapshot y la frase siguen disponibles.