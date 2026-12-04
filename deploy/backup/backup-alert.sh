#!/usr/bin/env bash
# Alerta local/remota cuando falla el respaldo diario.
#
# systemd invoca esta unidad mediante OnFailure= y le pasa SERVICE_RESULT,
# EXIT_CODE y EXIT_STATUS. Siempre deja un registro local; si
# BACKUP_ALERT_WEBHOOK está configurado, también envía el aviso.
#
# No incluye secretos en el mensaje ni en el registro.

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="${SDK_BOT_BACKUP_CONFIG:-$HOME/.config/sdk-bot/backup.env}"

if [[ -r "$CONFIG_FILE" ]]; then
    # shellcheck source=/dev/null
    . "$CONFIG_FILE"
fi

STATE_DIR="${BACKUP_STATE_DIR:-$HOME/.local/state/sdk-bot-backup}"
WEBHOOK="${BACKUP_ALERT_WEBHOOK:-}"
TIMEOUT="${BACKUP_ALERT_TIMEOUT:-10}"
FORMAT="${BACKUP_ALERT_WEBHOOK_FORMAT:-json}"
FAILED_UNIT="${FAILED_UNIT:-sdk-bot-backup.service}"
RESULT="${SERVICE_RESULT:-unknown}"
EXIT_CODE="${EXIT_CODE:-unknown}"
EXIT_STATUS="${EXIT_STATUS:-unknown}"

systemd_prop() {
    systemctl --user show "$FAILED_UNIT" -p "$1" --value 2>/dev/null || true
}

if [[ -z "$RESULT" || "$RESULT" == unknown ]]; then
    RESULT="$(systemd_prop Result)"
    RESULT="${RESULT:-unknown}"
fi
if [[ -z "$EXIT_CODE" || "$EXIT_CODE" == unknown ]]; then
    case "$(systemd_prop ExecMainCode)" in
        1) EXIT_CODE="exited" ;;
        2) EXIT_CODE="killed" ;;
        3) EXIT_CODE="dumped" ;;
        *) EXIT_CODE="$(systemd_prop ExecMainCode)"; EXIT_CODE="${EXIT_CODE:-unknown}" ;;
    esac
fi
if [[ -z "$EXIT_STATUS" || "$EXIT_STATUS" == unknown ]]; then
    EXIT_STATUS="$(systemd_prop ExecMainStatus)"
    EXIT_STATUS="${EXIT_STATUS:-unknown}"
fi

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
    log "ERROR: $*" >&2
    exit 1
}

[[ "$TIMEOUT" =~ ^[1-9][0-9]*$ ]] || die "BACKUP_ALERT_TIMEOUT debe ser un entero >= 1."
[[ "$FORMAT" == json || "$FORMAT" == text ]] || die "BACKUP_ALERT_WEBHOOK_FORMAT debe ser json o text."
command -v python3 >/dev/null || die "python3 no está disponible."
command -v curl >/dev/null || die "curl no está disponible."

mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"

NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
HOST="$(hostname)"
MESSAGE="sdk-bot: falló el respaldo en $HOST (unidad=$FAILED_UNIT, resultado=$RESULT, código=$EXIT_CODE, estado=$EXIT_STATUS, fecha=$NOW). Revisa: systemctl --user status $FAILED_UNIT"

PAYLOAD="$(python3 - "$NOW" "$HOST" "$FAILED_UNIT" "$RESULT" "$EXIT_CODE" "$EXIT_STATUS" "$MESSAGE" <<'PY'
import json
import sys

now, host, unit, result, exit_code, exit_status, message = sys.argv[1:8]
print(json.dumps({
    "event": "sdk-bot.backup.failed",
    "created_at": now,
    "hostname": host,
    "unit": unit,
    "result": result,
    "exit_code": exit_code,
    "exit_status": exit_status,
    "message": message,
}, ensure_ascii=False, sort_keys=True))
PY
)"

ALERT_FILE="$STATE_DIR/last-failure.json"
TMP_FILE="$STATE_DIR/.last-failure.$$"
printf '%s\n' "$PAYLOAD" > "$TMP_FILE"
chmod 600 "$TMP_FILE"
mv "$TMP_FILE" "$ALERT_FILE"

if [[ -z "$WEBHOOK" ]]; then
    log "Sin BACKUP_ALERT_WEBHOOK; alerta local en $ALERT_FILE"
    log "Configura BACKUP_ALERT_WEBHOOK en $CONFIG_FILE para recibir avisos fuera del host."
    exit 0
fi

if [[ "$FORMAT" == json ]]; then
    CONTENT_TYPE="application/json"
    BODY="$PAYLOAD"
else
    CONTENT_TYPE="text/plain; charset=utf-8"
    BODY="$MESSAGE"
fi

if ! curl --silent --show-error --fail --max-time "$TIMEOUT" \
    -X POST -H "Content-Type: $CONTENT_TYPE" \
    --data-binary "$BODY" "$WEBHOOK" >/dev/null; then
    log "ERROR: no se pudo entregar la alerta al webhook configurado." >&2
    exit 1
fi

log "Alerta entregada al webhook configurado."
