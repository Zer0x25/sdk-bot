# Respaldo diario del estado de sdk-bot

Este directorio implementa el trabajo diario que faltaba en
[F8.3](../F8.3-OPERACION-RECUPERACION.md): captura completa del volumen
`sdk-bot-production-state`, cifrado, checksum, retención de siete snapshots y
verificación. No sustituye la copia externa: esa ruta se configura aparte.

## Qué hace

1. Comprueba Docker, Compose, el volumen, el destino, el espacio libre y la
   frase secreta (incluida una prueba real de cifrado/descifrado).
2. Detiene `gateway` y `brain` con el timeout configurado. El panel no monta el
   volumen de estado (solo proxyfica al gateway y sirve archivos estáticos), así
   que puede seguir arriba durante la copia. Si algún escritor sigue activo,
   aborta la captura.
3. Copia el volumen completo a `sdk-bot-state-<UTC>.tar.gz` con la imagen
   auxiliar fijada por digest, sin red.
4. Reinicia los servicios y espera `healthy`; además observa la reconexión de
   WhatsApp con la sesión guardada.
5. Verifica el checksum y el listado del tar, exige `conversations.db` y
   `auth_info_baileys/creds.json`, cifra con GPG AES256, descifra para comparar
   el hash y elimina el tar plano.
6. Copia el artefacto cifrado y sus metadatos al destino remoto si está
   configurado.
7. Rota a los siete respaldos más recientes, solo después de que el nuevo
   artefacto y la copia remota (si aplica) estén verificados.

El archivo `.meta` registra commit desplegado, volumen, digest de la imagen
auxiliar, hash, cifrado y destino remoto. No incluye secretos.

## Instalación en este host

```bash
cd /home/zer0x/Proyectos/sdk-bot
COMPOSE_FILES="$PWD/deploy/docker/compose.yml:$PWD/deploy/docker/compose.local.yml" \
  bash deploy/backup/install-systemd.sh
```

Crea, si no existen:

- `~/.config/sdk-bot/backup.env` (configuración, modo 0600).
- `~/.config/sdk-bot/backup-passphrase` (frase secreta, modo 0600).
- `~/.config/systemd/user/sdk-bot-backup.service` y `.timer`.

El temporizador corre todos los días a las **04:15** hora local, con hasta
10 minutos de dispersión y `Persistent=true` (si el equipo estaba apagado,
systemd ejecuta el trabajo al volver). El usuario ya tiene `Linger=yes`, así que
el temporizador funciona sin sesión abierta.

En este host la configuración quedó **solo local** (`BACKUP_RCLONE_REMOTE`
vacío) por decisión del operador el 2026-12-04. El remoto `gdrive:` existe, pero
no recibe backups hasta que se autorice un destino. Evidencia de la ejecución
real: [BACKUP-DIARIO](../BACKUP-DIARIO.md).

**Guarda `backup-passphrase` en tu gestor de contraseñas.** Si se pierde, los
backups cifrados no se pueden restaurar. No la copies al directorio de backups.

## Configuración

`~/.config/sdk-bot/backup.env`:

| Variable | Efecto |
| --- | --- |
| `BACKUP_DIR` | Destino local, por defecto `~/backups/sdk-bot`. |
| `BACKUP_RETAIN` | Snapshots conservados; por defecto 7. |
| `BACKUP_VOLUME` | Volumen de estado; por defecto `sdk-bot-production-state`. |
| `COMPOSE_FILES` | Archivos Compose separados por `:`; en este host incluye `compose.local.yml`. |
| `COMPOSE_ENV_FILE` | Archivo con `SDK_PANEL_GATEWAY_SECRET`; por defecto `~/.config/sdk-bot/compose.env`. |
| `BACKUP_SERVICES` | Servicios que escriben el volumen y se detienen; por defecto `gateway brain`. |
| `BACKUP_ENCRYPT` | `true` para cifrar con GPG AES256. |
| `BACKUP_RCLONE_REMOTE` | Destino externo, por ejemplo `gdrive:Backups/sdk-bot`. Vacío = solo local. |
| `BACKUP_REQUIRE_REMOTE` | Si es `true`, un destino configurado pero inaccesible falla el trabajo. |
| `BACKUP_WAIT_WHATSAPP` | Espera la reconexión de WhatsApp después del reinicio. |
| `BACKUP_ALERT_WEBHOOK` | URL que recibe el aviso si falla el respaldo. Vacío = solo registro local. |
| `BACKUP_ALERT_WEBHOOK_FORMAT` | `json` (payload estructurado) o `text` (mensaje plano). |
| `BACKUP_ALERT_TIMEOUT` | Segundos máximos para entregar el aviso; por defecto 10. |
| `RECOVERY_KIT_DIR` | Directorio del kit de secretos; por defecto `~/recovery-kit`. |
| `RECOVERY_KIT_PASSPHRASE_FILE` | Frase que cifra el kit; debe ser distinta de la del backup. |
| `RECOVERY_KIT_RETAIN` | Kits conservados; `0` conserva todos y no borra automáticamente. |
| `BACKUP_MAX_AGE_HOURS` | Antigüedad máxima del snapshot más reciente para `health-check.sh`; por defecto 26. |

El trabajo usa un lock en `~/.local/state/sdk-bot-backup/backup.lock`: dos
ejecuciones simultáneas no pueden solaparse.

## Kit de recuperación

El backup de datos no incluye los secretos que viven fuera del volumen:
`compose.env`, la frase del backup, `brain/.env` y `gateway/panel/.env`. El kit
los reúne en un `.tar.gz.gpg` cifrado con una frase **distinta**:

```bash
# Validar rutas y archivos sin escribir nada:
deploy/backup/recovery-kit.sh --dry-run

# Crear y verificar el kit:
deploy/backup/recovery-kit.sh
```

La primera ejecución genera `~/.config/sdk-bot/recovery-kit-passphrase` con
permisos `0600`. El kit queda en `~/recovery-kit/` con `.sha256` y `.meta`.
**Guarda el `.gpg` y la frase del kit en un gestor de contraseñas o en un medio
externo separado.** La frase no se incluye dentro del kit. Si el kit y su frase
quedan solo en este host, no protegen ante la pérdida del disco.

El kit incluye un `RESTORE.md` con el orden de restauración y un `MANIFEST.json`
con hashes para detectar alteraciones. No contiene la frase que lo cifra.

## Alerta de fallo

El servicio principal tiene `OnFailure=sdk-bot-backup-alert.service`.
`backup-alert.sh` siempre escribe
`~/.local/state/sdk-bot-backup/last-failure.json` con host, unidad, resultado y
fecha. Si defines `BACKUP_ALERT_WEBHOOK`, también envía un POST:

```bash
# Ejemplo para un receptor JSON propio:
BACKUP_ALERT_WEBHOOK="https://alertas.example/sdk-bot"
BACKUP_ALERT_WEBHOOK_FORMAT="json"
```

Para ntfy u otro receptor de texto plano, usa `BACKUP_ALERT_WEBHOOK_FORMAT=text`.
Sin webhook no hay aviso push: la alerta queda en el estado local y en el
journal. No se envía nada a WhatsApp ni Telegram.

## Chequeo operativo

`health-check.sh` resume el estado del respaldo sin detener servicios:

```bash
deploy/backup/health-check.sh
deploy/backup/health-check.sh --json
```

Falla si hay una alerta local pendiente en `last-failure.json`, si el snapshot
más reciente supera `BACKUP_MAX_AGE_HOURS` o no valida su checksum, o si el kit
no existe, no descifra, no valida sus hashes internos o está desactualizado
respecto a sus archivos de origen. Deja como avisos que backup y kit sigan solo
en este host y que no haya webhook. El resultado es un código de salida 0/1, útil
para systemd, cron o un chequeo manual.

## Prueba y operación

```bash
# Validar configuración sin detener nada ni escribir un backup:
"$HOME/Proyectos/sdk-bot/deploy/backup/sdk-bot-backup.sh" --dry-run

# Ejecutar ahora (detiene gateway/brain unos segundos; el panel sigue arriba):
systemctl --user start sdk-bot-backup.service

# Ver resultado:
systemctl --user status sdk-bot-backup.service
journalctl --user -u sdk-bot-backup.service -n 80 --no-pager
ls -l ~/backups/sdk-bot

# Ver la última alerta local (si falló alguna ejecución):
cat ~/.local/state/sdk-bot-backup/last-failure.json 2>/dev/null || true
```

No ejecutar el script mientras otro proceso esté haciendo un backup o un reset.
El script falla cerrado si un servicio no se detuvo, si falta la frase secreta,
si no hay espacio o si el volumen no contiene los archivos obligatorios.

## Ensayo de restauración completo

`restore-drill.sh` automatiza el ensayo seguro: verifica checksum, restaura en
un volumen nuevo, desactiva la sesión de WhatsApp y la cola en la copia, y
levanta Brain, Gateway y Panel en una red Docker **interna sin salida**. Después
lee conversaciones reales desde el Panel y valida SQLite. No toca producción.

```bash
# Validar snapshot e imágenes sin crear nada:
deploy/backup/restore-drill.sh --dry-run

# Ensayo completo; elige el snapshot más reciente:
deploy/backup/restore-drill.sh

# Un snapshot concreto:
deploy/backup/restore-drill.sh --backup sdk-bot-state-20261204T030306Z
```

El resultado queda en `~/.local/state/sdk-bot-backup/last-restore-drill.meta`.
Si falla, los logs se guardan en `~/.local/state/sdk-bot-backup/drill-<run>/`.
`--keep` conserva el volumen de ensayo para inspección manual. El ensayo no
prueba la conexión real de WhatsApp: la sesión se desactiva a propósito para no
crear un segundo dueño del canal.

## Restauración manual de ensayo

Nunca extraer un snapshot sobre el volumen de producción. El procedimiento
completo está en
[F8.3](../F8.3-OPERACION-RECUPERACION.md#ensayo-de-restauración). Resumen:

```bash
set -euo pipefail
BACKUP_DIR="$HOME/backups/sdk-bot"
BACKUP_NAME=sdk-bot-state-YYYYMMDDTHHMMSSZ
RESTORE_VOLUME="sdk-bot-recovery-$(date -u +%Y%m%dT%H%M%SZ)"
HELPER="$(docker image inspect --format '{{index .RepoDigests 0}}' alpine:latest)"
GATEWAY_IMAGE="${GATEWAY_IMAGE:-docker-gateway}"

test -f "$BACKUP_DIR/$BACKUP_NAME.sha256"
(cd "$BACKUP_DIR" && sha256sum -c "$BACKUP_NAME.sha256")
docker volume create "$RESTORE_VOLUME"

# Copiar la frase secreta a un archivo temporal 0600 fuera del backup y
# borrarlo al terminar. Aquí se usa $KEY_COPY como marcador.
gpg --batch --quiet --pinentry-mode loopback \
  --passphrase-file "$KEY_COPY" \
  --decrypt "$BACKUP_DIR/$BACKUP_NAME.tar.gz.gpg" \
  | docker run --rm -i --network none \
      --mount "type=volume,source=$RESTORE_VOLUME,target=/target" \
      "$HELPER" sh -ec 'tar -xzf - -C /target'
```

El comando anterior es ilustrativo: la frase secreta no debe montarse desde el
directorio de backups. Después, validar el volumen aislado con la ruta
`restore: true` del worker:

```bash
docker run --rm --network none \
  --mount "type=volume,source=$RESTORE_VOLUME,target=/var/lib/sdk-bot" \
  --entrypoint node \
  --env SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
  "$GATEWAY_IMAGE" -e '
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

Esto valida la copia en aislamiento; no promueve el snapshot ni reconcilia el
delta posterior. Para una recuperación real se requiere la puerta F8.4/F9.4 y
una decisión operativa explícita.

## Límites

- El backup local vive en el mismo disco que el volumen. Si el disco falla, se
  pierden ambos. Configurar `BACKUP_RCLONE_REMOTE` para una copia fuera del
  host; el artefacto ya está cifrado antes de subirlo.
- La copia remota con `gdrive:` usa el cliente compartido de rclone, que según
  rclone se retira durante 2026. Crear un `client_id` propio antes de depender
  de ese destino.
- El backup conserva credenciales de WhatsApp y mensajes. Tratar el destino
  local y remoto como secreto. La frase secreta no se guarda dentro del
  backup; la frase del kit tampoco se guarda dentro del kit.
- El ensayo completo valida datos, arranque y lectura, pero no la conexión real
  de WhatsApp ni el envío: la sesión y la cola se desactivan en la copia para no
  duplicar el canal. La conexión real sigue siendo una operación de recuperación
  controlada, con producción detenida.
- La alerta sin `BACKUP_ALERT_WEBHOOK` es local. Para que un fallo llegue fuera
  del host hay que configurar un webhook; no se asume ningún servicio externo.
- La ventana de indisponibilidad es la parada y el arranque de gateway/brain;
  el panel sigue sirviendo su interfaz. El volumen actual mide ~12 MiB, pero el
  tiempo depende del tamaño de adjuntos y de la reconexión de WhatsApp. El RPO
  de 24 h solo queda cubierto mientras el temporizador se ejecute y el host siga
  encendido; sin copia externa, la pérdida del disco o del host no está cubierta.
