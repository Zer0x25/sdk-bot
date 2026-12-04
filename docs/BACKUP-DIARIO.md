# Respaldo diario y restauración aislada

Fecha: 2026-12-04. Host Linux de producción local, Docker Compose con el
override `compose.local.yml`. La sesión de WhatsApp se conservó.

## Implementación

- `deploy/backup/sdk-bot-backup.sh`: captura completa del volumen
  `sdk-bot-production-state` con `gateway` y `brain` detenidos. El panel no
  monta el volumen de estado y permanece arriba.
- Cifrado GPG AES256 con frase secreta en
  `~/.config/sdk-bot/backup-passphrase` (modo 0600, fuera del directorio de
  backups). Checksum, listado del tar, descifrado y comparación de hash antes
  de rotar.
- `deploy/backup/install-systemd.sh` y `deploy/backup/systemd/`: servicio y
  temporizador de usuario. Corre todos los días a las 04:15 local, con
  `Persistent=true` y `Linger=yes`.
- `deploy/backup/README.md`: instalación, operación, restauración de ensayo y
  límites. `deploy/backup/backup.env.example` documenta la configuración.
- `apps/gateway/runtime.js`: el cierre normal tiene un límite de 20 s para no
  quedar colgado esperando un recurso del proveedor; un borrado de fábrica
  conserva su espera sin límite.

## Verificación real

| Comprobación | Resultado |
| --- | --- |
| `--dry-run` | Preflight correcto; volumen 12.280 KiB; imagen auxiliar `alpine@sha256:00bf...`; sin detener servicios. |
| Primer respaldo manual | `sdk-bot-state-20261204T025940Z`; 12.280 KiB; 120 s de parada por el panel; cifrado y checksum OK. |
| Respaldo con escritores reales | `sdk-bot-state-20261204T030243Z`; 19 s totales; panel arriba; gateway/brain healthy; WhatsApp reconectó. |
| Ejecución vía systemd | `sdk-bot-state-20261204T030306Z`; 24 s; `status=0/SUCCESS`; checksum y cifrado OK. |
| Rotación | Retención 7; los tres artefactos y sus `.sha256` verifican. |
| Restauración aislada | Se descifró y extrajo `20261204T030306Z` en `sdk-bot-restore-test-20261204T030339Z`; `createArchive({restore:true})` devolvió schema **17**, `seq=69`, **40 mensajes**, `integrity=ok`; el volumen de ensayo se eliminó después. |

La API y el panel siguieron respondiendo después de cada reinicio. El gateway
reconectó WhatsApp con la sesión guardada y no se ejecutó reset ni se inició un
segundo dueño del canal.

## Operación

```bash
# Instalar/actualizar el temporizador:
COMPOSE_FILES="$PWD/deploy/docker/compose.yml:$PWD/deploy/docker/compose.local.yml" \
  bash deploy/backup/install-systemd.sh

# Ejecutar ahora:
systemctl --user start sdk-bot-backup.service

# Estado:
systemctl --user list-timers sdk-bot-backup.timer
journalctl --user -u sdk-bot-backup.service -n 80 --no-pager
```

## Límites

- La copia local vive en el mismo disco que el volumen. La réplica externa
  (`BACKUP_RCLONE_REMOTE`) está implementada pero no configurada en este host;
  el artefacto se cifra antes de subirlo. El 2026-12-04 el operador decidió no
  activar `gdrive:` por ahora, así que el respaldo es solo local.
- La frase secreta debe guardarse en un gestor de contraseñas. Sin ella no se
  puede restaurar.
- El ensayo valida checksum, descifrado, extracción e integridad SQLite. No es
  la puerta F8.4/F9.4 de paridad contra una fuente detenida ni promueve el
  snapshot a producción.
- El RPO de 24 h queda cubierto mientras el temporizador se ejecute y el host
  esté encendido; `Persistent=true` recupera la ejecución si estuvo apagado.
