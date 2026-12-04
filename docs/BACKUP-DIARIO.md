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
  temporizador de usuario. Corre todos los días a las 04:15 local, con hasta
  10 minutos de dispersión, `Persistent=true` y `Linger=yes`.
- `deploy/backup/recovery-kit.sh`: reúne y cifra los secretos que no están en el
  volumen (`compose.env`, `backup.env`, la frase del backup, `brain/.env`,
  `gateway/panel/.env` y las unidades systemd) con una frase distinta. El kit
  incluye `MANIFEST.json`, `SHA256SUMS`, `SOURCES.txt` y `RESTORE.md`.
- `deploy/backup/backup-alert.sh` y `sdk-bot-backup-alert.service`: `OnFailure=`
  del servicio principal. Deja un marcador local y, si está configurado, envía
  un webhook JSON o de texto.
- `deploy/backup/restore-drill.sh`: ensayo completo en un volumen nuevo y una
  red Docker interna, con la sesión de WhatsApp y la cola desactivadas en la
  copia.
- `deploy/backup/health-check.sh`: chequeo operativo de snapshot, checksum, kit,
  alerta local pendiente y cobertura solo local.
- `deploy/backup/README.md`: instalación, operación, restauración de ensayo y
  límites. `deploy/backup/backup.env.example` documenta la configuración.
- `apps/gateway/runtime.js`: el cierre normal tiene un límite de 20 s para no
  quedar colgado esperando un recurso del proveedor; un borrado de fábrica
  conserva su espera sin límite. `SDK_GATEWAY_CHANNELS` permite arrancar el
  archivo/control sin conectar canales (vacío = ninguno).
- `docs/RECOVERY-REAL-WHATSAPP.md`: runbook manual de recuperación real con
  producción detenida, una sola instancia y criterios de parada.

## Verificación real

| Comprobación | Resultado |
| --- | --- |
| `--dry-run` | Preflight correcto; volumen 12.280 KiB; imagen auxiliar `alpine@sha256:00bf...`; sin detener servicios. |
| Primer respaldo manual | `sdk-bot-state-20261204T025940Z`; 12.280 KiB; 120 s de parada por el panel; cifrado y checksum OK. |
| Respaldo con escritores reales | `sdk-bot-state-20261204T030243Z`; 19 s totales; panel arriba; gateway/brain healthy; WhatsApp reconectó. |
| Ejecución vía systemd | `sdk-bot-state-20261204T030306Z`; 24 s; `status=0/SUCCESS`; checksum y cifrado OK. |
| Rotación | Retención 7; los cuatro snapshots y sus `.sha256` verifican. |
| Restauración aislada | Se descifró y extrajo `20261204T030306Z` en `sdk-bot-restore-test-20261204T030339Z`; `createArchive({restore:true})` devolvió schema **17**, `seq=69`, **40 mensajes**, `integrity=ok`; el volumen de ensayo se eliminó después. |
| Kit de recuperación | `sdk-bot-recovery-20261204T043628Z.tar.gz.gpg`; 10 archivos, incluida la unidad de alerta; hash `b073ee74...`; descifrado, `SHA256SUMS` y manifiesto OK; la frase del kit no está dentro. |
| Alerta de fallo | Marcador local con `Result`, código y estado de systemd; webhook JSON entregado a un receptor HTTP local. Sin webhook queda solo el registro local. |
| Ensayo completo con snapshot 03:03 | Volumen nuevo, red interna, Brain/Gateway/Panel arriba; Panel leyó 5 conversaciones; SQLite schema **17**, `seq=69`, **40 mensajes**, `integrity=ok`, `foreignKeys=0`. |
| Ensayo completo con snapshot 04:10 | Panel leyó la misma conversación con `controlVersion=22`; SQLite schema **17**, `seq=80`, **44 mensajes**, `integrity=ok`, `foreignKeys=0`; sin recursos temporales al terminar. |
| Chequeo operativo | `health-check.sh --json` → `status=ok`; snapshot 04:10 con 0 h; kit 04:36 con 10 archivos; sin fallos; avisos de solo local y sin webhook. |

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

# Kit de secretos fuera del volumen (crear/verificar):
deploy/backup/recovery-kit.sh --dry-run
deploy/backup/recovery-kit.sh

# Ensayo completo aislado (elige el snapshot más reciente):
deploy/backup/restore-drill.sh --dry-run
deploy/backup/restore-drill.sh

# Última alerta de fallo, si existe:
cat ~/.local/state/sdk-bot-backup/last-failure.json 2>/dev/null || true

# Chequeo operativo (snapshot, checksum, kit, alertas y cobertura local):
deploy/backup/health-check.sh
```

## Recuperación real — 2026-12-04

- Se añadió `SDK_GATEWAY_CHANNELS` en `apps/gateway/runtime.js`: lista de
  canales separada por comas; vacío = arrancar archivo/control/bus sin abrir
  transportes. El default sigue conectando WhatsApp y Telegram.
- `apps/gateway/tests/gatewayChannels.test.js` cubre el arranque con canales
  vacíos: el entrypoint real abre el lock, sirve `/health`, cierra en SIGTERM y
  no llama a `connect()` de WhatsApp/Telegram.
- `docs/RECOVERY-REAL-WHATSAPP.md` documenta la recuperación real: parada
  ordenada, restauración aislada, promoción explícita, arranque sin canales,
  reconexión de una sola instancia, verificación y criterios de parada.
- Validación: `node --test tests/gatewayChannels.test.js` 1/1 y
  `node --test tests/gatewayArchiveLifecycle.test.js tests/statusServer.test.js`
  8/8. No se ejecutó la promoción sobre producción; WhatsApp siguió
  `connected` y el stack quedó intacto.

## Límites

- La copia local vive en el mismo disco que el volumen. La réplica externa
  (`BACKUP_RCLONE_REMOTE`) está implementada pero no configurada en este host;
  el artefacto se cifra antes de subirlo. El 2026-12-04 el operador decidió no
  activar `gdrive:` por ahora, así que el respaldo es solo local.
- La frase secreta debe guardarse en un gestor de contraseñas. Sin ella no se
  puede restaurar. El kit de recuperación usa otra frase y tampoco incluye esa
  frase dentro; hay que guardar el `.gpg` y su frase en un medio separado.
- La alerta sin `BACKUP_ALERT_WEBHOOK` es solo local. No se envía nada a
  WhatsApp ni Telegram y no se asume ningún servicio externo.
- El ensayo completo valida datos, arranque y lectura, pero no la conexión real
  de WhatsApp ni el envío: la sesión y la cola se desactivan en la copia para no
  duplicar el canal. La recuperación real exige producción detenida y una
  promoción controlada; ver [RECOVERY-REAL-WHATSAPP](RECOVERY-REAL-WHATSAPP.md).
- El ensayo valida checksum, descifrado, extracción, arranque y SQLite. No es
  la puerta F8.4/F9.4 de paridad contra una fuente detenida ni promueve el
  snapshot a producción.
- El RPO de 24 h queda cubierto mientras el temporizador se ejecute y el host
  esté encendido; `Persistent=true` recupera la ejecución si estuvo apagado.
  Sin copia externa, la pérdida del disco o del host no está cubierta.
