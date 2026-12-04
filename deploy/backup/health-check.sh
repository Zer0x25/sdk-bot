#!/usr/bin/env bash
# Chequeo operativo del respaldo local de sdk-bot.
#
# No sustituye una copia externa ni un webhook. Detecta:
# - una alerta local de fallo pendiente de revisar;
# - snapshots ausentes, más antiguos que BACKUP_MAX_AGE_HOURS o sin checksum válido;
# - un kit de recuperación ausente, inválido o desactualizado respecto a sus fuentes;
# - que backup, kit y frase sigan solo en este host.
#
# Uso: deploy/backup/health-check.sh [--json]

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
CONFIG_FILE="${SDK_BOT_BACKUP_CONFIG:-$HOME/.config/sdk-bot/backup.env}"

if [[ -r "$CONFIG_FILE" ]]; then
    # shellcheck source=/dev/null
    . "$CONFIG_FILE"
fi

BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/sdk-bot}"
BACKUP_STATE_DIR="${BACKUP_STATE_DIR:-$HOME/.local/state/sdk-bot-backup}"
BACKUP_PASSPHRASE_FILE="${BACKUP_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/backup-passphrase}"
COMPOSE_ENV_FILE="${COMPOSE_ENV_FILE:-$HOME/.config/sdk-bot/compose.env}"
RECOVERY_KIT_DIR="${RECOVERY_KIT_DIR:-$HOME/recovery-kit}"
RECOVERY_KIT_PASSPHRASE_FILE="${RECOVERY_KIT_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/recovery-kit-passphrase}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-26}"
BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
BACKUP_ALERT_WEBHOOK="${BACKUP_ALERT_WEBHOOK:-}"

JSON=0
while (($# > 0)); do
    case "$1" in
        --json) JSON=1; shift ;;
        -h|--help)
            sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
            printf '\nUso: %s [--json]\n' "$0"
            exit 0
            ;;
        *) printf 'Argumento desconocido: %s\n' "$1" >&2; exit 2 ;;
    esac
done

command -v python3 >/dev/null || { printf 'ERROR: python3 no está disponible.\n' >&2; exit 1; }
[[ "$BACKUP_MAX_AGE_HOURS" =~ ^[1-9][0-9]*$ ]] || { printf 'ERROR: BACKUP_MAX_AGE_HOURS debe ser un entero >= 1.\n' >&2; exit 1; }

FAILURES=()
WARNINGS=()
add_failure() { FAILURES+=("$1"); }
add_warning() { WARNINGS+=("$1"); }

latest_backup() {
    find "$BACKUP_DIR" -maxdepth 1 -type f -name 'sdk-bot-state-*.tar.gz.gpg' -printf '%T@\t%f\n' 2>/dev/null \
        | sort -nr | head -1 | cut -f2-
}

latest_kit() {
    find "$RECOVERY_KIT_DIR" -maxdepth 1 -type f -name 'sdk-bot-recovery-*.tar.gz.gpg' -printf '%T@\t%f\n' 2>/dev/null \
        | sort -nr | head -1 | cut -f2-
}

# --- Alerta local pendiente ------------------------------------------------

ALERT_FILE="$BACKUP_STATE_DIR/last-failure.json"
ALERT_PENDING=false
ALERT_CREATED=""
if [[ -f "$ALERT_FILE" ]]; then
    ALERT_PENDING=true
    ALERT_CREATED="$(python3 - "$ALERT_FILE" <<'PY'
import json
import sys
try:
    with open(sys.argv[1], encoding="utf-8") as fh:
        print(json.load(fh).get("created_at", "unknown"))
except Exception:
    print("unknown")
PY
)"
    add_failure "alerta local pendiente de revisar en $ALERT_FILE (fallo a las $ALERT_CREATED; revisa journalctl --user -u sdk-bot-backup.service)"
fi

# --- Snapshots -------------------------------------------------------------

LATEST_BACKUP="$(latest_backup || true)"
BACKUP_AGE_HOURS=null
if [[ -z "$LATEST_BACKUP" ]]; then
    add_failure "no hay snapshots .tar.gz.gpg en $BACKUP_DIR"
else
    BACKUP_NAME="${LATEST_BACKUP%.tar.gz.gpg}"
    BACKUP_EPOCH="$(stat -c %Y "$BACKUP_DIR/$LATEST_BACKUP")"
    NOW_EPOCH="$(date +%s)"
    BACKUP_AGE_HOURS=$(( (NOW_EPOCH - BACKUP_EPOCH) / 3600 ))
    if (( BACKUP_AGE_HOURS > BACKUP_MAX_AGE_HOURS )); then
        add_failure "el snapshot más reciente $LATEST_BACKUP tiene ${BACKUP_AGE_HOURS} h (máximo ${BACKUP_MAX_AGE_HOURS} h)"
    fi
    if [[ ! -f "$BACKUP_DIR/$BACKUP_NAME.sha256" ]]; then
        add_failure "falta el checksum $BACKUP_NAME.sha256"
    elif ! (cd "$BACKUP_DIR" && sha256sum -c "$BACKUP_NAME.sha256" >/dev/null 2>&1); then
        add_failure "el checksum de $LATEST_BACKUP no coincide"
    fi
fi

# --- Kit de recuperación ---------------------------------------------------

LATEST_KIT="$(latest_kit || true)"
KIT_FILES=0
KIT_STALE=false
KIT_STALE_FILES=()
if [[ -z "$LATEST_KIT" ]]; then
    add_failure "no hay kit de recuperación .tar.gz.gpg en $RECOVERY_KIT_DIR"
else
    KIT_NAME="${LATEST_KIT%.tar.gz.gpg}"
    if [[ ! -f "$RECOVERY_KIT_DIR/$KIT_NAME.sha256" ]]; then
        add_failure "falta el checksum $KIT_NAME.sha256"
    elif ! (cd "$RECOVERY_KIT_DIR" && sha256sum -c "$KIT_NAME.sha256" >/dev/null 2>&1); then
        add_failure "el checksum de $LATEST_KIT no coincide"
    fi

    KIT_TMP="$(mktemp -d "$BACKUP_STATE_DIR/kacheck.XXXXXX")"
    KIT_OK=true
    if [[ -r "$RECOVERY_KIT_PASSPHRASE_FILE" ]] && command -v gpg >/dev/null; then
        if ! gpg --batch --quiet --pinentry-mode loopback \
            --passphrase-file "$RECOVERY_KIT_PASSPHRASE_FILE" --decrypt "$RECOVERY_KIT_DIR/$LATEST_KIT" \
            | tar -xzf - -C "$KIT_TMP" 2>/dev/null; then
            add_failure "el kit $LATEST_KIT no se pudo descifrar/extraer"
            KIT_OK=false
        elif ! (cd "$KIT_TMP" && sha256sum -c SHA256SUMS >/dev/null 2>&1); then
            add_failure "los hashes internos del kit $LATEST_KIT no coinciden"
            KIT_OK=false
        fi
    else
        add_failure "no se puede descifrar el kit: falta $RECOVERY_KIT_PASSPHRASE_FILE o gpg"
        KIT_OK=false
    fi

    if [[ "$KIT_OK" == true ]]; then
        while IFS= read -r -d '' path; do
            rel="${path#"$KIT_TMP"/}"
            case "$rel" in
                config/sdk-bot/compose.env) src="$COMPOSE_ENV_FILE" ;;
                config/sdk-bot/backup.env) src="$CONFIG_FILE" ;;
                config/sdk-bot/backup-passphrase) src="$BACKUP_PASSPHRASE_FILE" ;;
                config/systemd/user/*) src="$HOME/.config/systemd/user/${rel##*/}" ;;
                repo/brain/.env) src="$REPO_ROOT/brain/.env" ;;
                repo/gateway/panel/.env) src="$REPO_ROOT/gateway/panel/.env" ;;
                *) continue ;;
            esac
            if [[ ! -f "$src" ]]; then
                KIT_STALE_FILES+=("$rel (fuente ausente: $src)")
            elif ! cmp -s "$path" "$src"; then
                KIT_STALE_FILES+=("$rel")
            fi
        done < <(find "$KIT_TMP" -type f ! -name SHA256SUMS ! -name MANIFEST.json ! -name RESTORE.md ! -name SOURCES.txt -print0)
        if (( ${#KIT_STALE_FILES[@]} > 0 )); then
            KIT_STALE=true
            add_failure "el kit $LATEST_KIT está desactualizado: ${KIT_STALE_FILES[*]}"
        fi

        KIT_FILES="$(python3 - "$KIT_TMP/MANIFEST.json" <<'PY'
import json
import sys
try:
    with open(sys.argv[1], encoding="utf-8") as fh:
        print(len(json.load(fh).get("files", [])))
except Exception:
    print(0)
PY
)"
    fi
    rm -rf -- "$KIT_TMP"
fi

# --- Cobertura -------------------------------------------------------------

LOCAL_ONLY=true
if [[ -n "$BACKUP_RCLONE_REMOTE" ]]; then
    LOCAL_ONLY=false
fi
if [[ "$LOCAL_ONLY" == true ]]; then
    add_warning "backup y kit siguen solo en este host; configura BACKUP_RCLONE_REMOTE o copia los artefactos a un medio externo"
fi
if [[ -z "$BACKUP_ALERT_WEBHOOK" ]]; then
    add_warning "BACKUP_ALERT_WEBHOOK vacío: los fallos solo quedan en last-failure.json y journalctl"
fi

STATUS=0
if (( ${#FAILURES[@]} > 0 )); then
    STATUS=1
fi

if (( JSON == 1 )); then
    python3 - "$STATUS" "$LATEST_BACKUP" "$BACKUP_AGE_HOURS" "$LATEST_KIT" "$KIT_FILES" "$KIT_STALE" "$LOCAL_ONLY" "$ALERT_PENDING" "$ALERT_CREATED" "${FAILURES[@]}" -- "${WARNINGS[@]}" <<'PY'
import json
import sys

status = int(sys.argv[1])
latest_backup, age, latest_kit, kit_files, kit_stale, local_only, alert_pending, alert_created = sys.argv[2:10]
split = sys.argv.index("--")
failures = [x for x in sys.argv[10:split] if x]
warnings = [x for x in sys.argv[split + 1:] if x]
print(json.dumps({
    "status": "ok" if status == 0 else "fail",
    "latest_backup": None if latest_backup in (None, "None", "") else latest_backup,
    "backup_age_hours": None if age in (None, "None", "null", "") else int(age),
    "latest_kit": None if latest_kit in (None, "None", "") else latest_kit,
    "kit_files": int(kit_files or 0),
    "kit_stale": kit_stale == "true",
    "local_only": local_only == "true",
    "failure_marker_pending": alert_pending == "true",
    "failure_marker_created_at": None if alert_created in (None, "None", "") else alert_created,
    "failures": failures,
    "warnings": warnings,
}, ensure_ascii=False, sort_keys=True))
PY
else
    printf 'estado=%s\n' "$([[ $STATUS -eq 0 ]] && echo ok || echo fail)"
    printf 'snapshot=%s edad=%sh\n' "${LATEST_BACKUP:-ninguno}" "$BACKUP_AGE_HOURS"
    printf 'kit=%s archivos=%s desactualizado=%s\n' "${LATEST_KIT:-ninguno}" "$KIT_FILES" "$KIT_STALE"
    printf 'solo_local=%s alerta_pendiente=%s\n' "$LOCAL_ONLY" "$ALERT_PENDING"
    if (( ${#FAILURES[@]} > 0 )); then
        printf 'fallos:\n'
        printf ' - %s\n' "${FAILURES[@]}"
    fi
    if (( ${#WARNINGS[@]} > 0 )); then
        printf 'avisos:\n'
        printf ' - %s\n' "${WARNINGS[@]}"
    fi
fi

exit "$STATUS"