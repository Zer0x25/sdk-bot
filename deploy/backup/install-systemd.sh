#!/usr/bin/env bash
# Instala el respaldo diario como unidades de usuario de systemd.
# No requiere root. Es idempotente y no sobrescribe la configuración ni la
# frase secreta existentes.

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/sdk-bot"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
CONFIG_FILE="$CONFIG_DIR/backup.env"
KEY_FILE="$CONFIG_DIR/backup-passphrase"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/sdk-bot}"

log() {
    printf '%s\n' "$*"
}

die() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

command -v systemctl >/dev/null || die "systemctl no está disponible."
command -v openssl >/dev/null || die "openssl no está disponible para generar la frase secreta."
command -v docker >/dev/null || die "docker no está disponible."
command -v gpg >/dev/null || die "gpg no está disponible."

mkdir -p "$CONFIG_DIR" "$UNIT_DIR" "$BACKUP_DIR"
chmod 700 "$CONFIG_DIR" "$UNIT_DIR" "$BACKUP_DIR"

if [[ ! -f "$CONFIG_FILE" ]]; then
    if [[ -n "${COMPOSE_FILES:-}" ]]; then
        COMPOSE_FILES_VALUE="$COMPOSE_FILES"
    else
        COMPOSE_FILES_VALUE="$REPO_ROOT/deploy/docker/compose.yml"
    fi
    cat > "$CONFIG_FILE" <<EOF
BACKUP_DIR="$BACKUP_DIR"
BACKUP_RETAIN=7
BACKUP_VOLUME="sdk-bot-production-state"
COMPOSE_FILES="$COMPOSE_FILES_VALUE"
COMPOSE_ENV_FILE="\$HOME/.config/sdk-bot/compose.env"
BACKUP_SERVICES="gateway brain"
BACKUP_ENCRYPT=true
BACKUP_PASSPHRASE_FILE="\$HOME/.config/sdk-bot/backup-passphrase"
BACKUP_RCLONE_REMOTE=""
BACKUP_REQUIRE_REMOTE=true
BACKUP_HELPER_IMAGE="alpine:latest"
BACKUP_STOP_TIMEOUT=120
BACKUP_HEALTH_TIMEOUT=240
BACKUP_WAIT_WHATSAPP=true
BACKUP_STATE_DIR="\$HOME/.local/state/sdk-bot-backup"
BACKUP_ALERT_WEBHOOK=""
BACKUP_ALERT_WEBHOOK_FORMAT="json"
BACKUP_ALERT_TIMEOUT=10
RECOVERY_KIT_DIR="\$HOME/recovery-kit"
RECOVERY_KIT_PASSPHRASE_FILE="\$HOME/.config/sdk-bot/recovery-kit-passphrase"
RECOVERY_KIT_RETAIN=0
BACKUP_MAX_AGE_HOURS=26
EOF
    chmod 600 "$CONFIG_FILE"
    log "Configuración creada: $CONFIG_FILE"
else
    log "Configuración existente conservada: $CONFIG_FILE"
fi

# Añade solo claves nuevas que aún no existan; nunca sobrescribe valores.
ADDED_KEYS=()
ensure_config_key() {
    local key="$1"
    local value="$2"
    if ! grep -q "^${key}=" "$CONFIG_FILE"; then
        printf '%s=%s\n' "$key" "$value" >> "$CONFIG_FILE"
        ADDED_KEYS+=("$key")
    fi
}
ensure_config_key BACKUP_ALERT_WEBHOOK '""'
ensure_config_key BACKUP_ALERT_WEBHOOK_FORMAT '"json"'
ensure_config_key BACKUP_ALERT_TIMEOUT '10'
ensure_config_key RECOVERY_KIT_DIR '"$HOME/recovery-kit"'
ensure_config_key RECOVERY_KIT_PASSPHRASE_FILE '"$HOME/.config/sdk-bot/recovery-kit-passphrase"'
ensure_config_key RECOVERY_KIT_RETAIN '0'
ensure_config_key BACKUP_MAX_AGE_HOURS '26'
if (( ${#ADDED_KEYS[@]} > 0 )); then
    log "Claves nuevas añadidas a $CONFIG_FILE: ${ADDED_KEYS[*]}"
fi

if [[ ! -f "$KEY_FILE" ]]; then
    openssl rand -base64 48 > "$KEY_FILE"
    chmod 600 "$KEY_FILE"
    log "Frase secreta generada: $KEY_FILE"
    log "IMPORTANTE: guárdala en tu gestor de contraseñas. Sin ella no se pueden restaurar los backups."
else
    chmod 600 "$KEY_FILE"
    log "Frase secreta existente conservada: $KEY_FILE"
fi

sed "s|@REPO_ROOT@|$REPO_ROOT|g" \
    "$SCRIPT_DIR/systemd/sdk-bot-backup.service.in" \
    > "$UNIT_DIR/sdk-bot-backup.service"
sed "s|@REPO_ROOT@|$REPO_ROOT|g" \
    "$SCRIPT_DIR/systemd/sdk-bot-backup-alert.service.in" \
    > "$UNIT_DIR/sdk-bot-backup-alert.service"
cp "$SCRIPT_DIR/systemd/sdk-bot-backup.timer" "$UNIT_DIR/sdk-bot-backup.timer"
chmod 644 "$UNIT_DIR/sdk-bot-backup.service" "$UNIT_DIR/sdk-bot-backup-alert.service" "$UNIT_DIR/sdk-bot-backup.timer"

systemctl --user daemon-reload
systemctl --user enable --now sdk-bot-backup.timer

log "Temporizador instalado."
systemctl --user --no-pager list-timers sdk-bot-backup.timer
log "Prueba en seco: SDK_BOT_BACKUP_CONFIG=$CONFIG_FILE $REPO_ROOT/deploy/backup/sdk-bot-backup.sh --dry-run"
log "Kit de recuperación: $REPO_ROOT/deploy/backup/recovery-kit.sh"
log "Alerta de fallo: configura BACKUP_ALERT_WEBHOOK en $CONFIG_FILE (sin webhook queda registro local)."
