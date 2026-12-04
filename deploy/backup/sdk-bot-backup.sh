#!/usr/bin/env bash
# Respaldo completo y verificable del volumen de estado de sdk-bot.
#
# El volumen contiene la sesión de WhatsApp, contactos, settings, cola,
# memoria del Brain, conversations.db con sus sidecars y adjuntos. Por eso el
# respaldo se captura con gateway y brain detenidos: no se copia un volumen
# mientras sus escritores están activos. El panel no monta el volumen de estado
# y puede seguir sirviendo la interfaz.
#
# El artefacto final se cifra con GPG (AES256) usando una frase secreta que
# vive fuera del directorio de backups. La verificación incluye checksum,
# listado del tar, descifrado y comparación del contenido antes de rotar.
#
# Configuración: ~/.config/sdk-bot/backup.env (ver backup.env.example).
# No versionar la frase secreta ni los artefactos.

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
BACKUP_RETAIN="${BACKUP_RETAIN:-7}"
BACKUP_VOLUME="${BACKUP_VOLUME:-sdk-bot-production-state}"
BACKUP_HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-alpine:latest}"
BACKUP_STOP_TIMEOUT="${BACKUP_STOP_TIMEOUT:-120}"
BACKUP_HEALTH_TIMEOUT="${BACKUP_HEALTH_TIMEOUT:-240}"
BACKUP_ENCRYPT="${BACKUP_ENCRYPT:-true}"
BACKUP_PASSPHRASE_FILE="${BACKUP_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/backup-passphrase}"
BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
BACKUP_REQUIRE_REMOTE="${BACKUP_REQUIRE_REMOTE:-true}"
BACKUP_SERVICES="${BACKUP_SERVICES:-gateway brain}"
BACKUP_STATE_DIR="${BACKUP_STATE_DIR:-$HOME/.local/state/sdk-bot-backup}"
COMPOSE_ENV_FILE="${COMPOSE_ENV_FILE:-$HOME/.config/sdk-bot/compose.env}"
COMPOSE_FILES="${COMPOSE_FILES:-$REPO_ROOT/deploy/docker/compose.yml}"
BACKUP_REQUIRED_FILES="${BACKUP_REQUIRED_FILES:-conversations.db auth_info_baileys/creds.json}"
BACKUP_WAIT_WHATSAPP="${BACKUP_WAIT_WHATSAPP:-true}"

DRY_RUN=0
for arg in "$@"; do
    case "$arg" in
        --dry-run) DRY_RUN=1 ;;
        -h|--help)
            sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
            printf '\nUso: %s [--dry-run]\n' "$0"
            exit 0
            ;;
        *)
            printf 'Argumento desconocido: %s\n' "$arg" >&2
            exit 2
            ;;
    esac
done

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
    log "ERROR: $*" >&2
    exit 1
}

[[ "$BACKUP_RETAIN" =~ ^[1-9][0-9]*$ ]] || die "BACKUP_RETAIN debe ser un entero >= 1."
[[ "$BACKUP_ENCRYPT" == true || "$BACKUP_ENCRYPT" == false ]] || die "BACKUP_ENCRYPT debe ser true o false."
[[ "$BACKUP_REQUIRE_REMOTE" == true || "$BACKUP_REQUIRE_REMOTE" == false ]] || die "BACKUP_REQUIRE_REMOTE debe ser true o false."

command -v docker >/dev/null || die "docker no está disponible."
command -v flock >/dev/null || die "flock no está disponible."
command -v sha256sum >/dev/null || die "sha256sum no está disponible."
command -v tar >/dev/null || die "tar no está disponible."

mkdir -p "$BACKUP_STATE_DIR"
chmod 700 "$BACKUP_STATE_DIR"
exec 9>"$BACKUP_STATE_DIR/backup.lock"
if ! flock -n 9; then
    log "Ya hay otro respaldo en ejecución; se omite esta ejecución."
    exit 75
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

NAME="sdk-bot-state-$(date -u +%Y%m%dT%H%M%SZ)"
TAR_NAME="$NAME.tar.gz"
ARTIFACT="$TAR_NAME"
SHA_NAME="$NAME.sha256"
META_NAME="$NAME.meta"
SERVICES_STOPPED=0
REMOTE_OK=1
FINAL_STATUS=0
TAR_LIST=""

compose() {
    local args=()
    local file
    local IFS=':'
    for file in $COMPOSE_FILES; do
        args+=(-f "$file")
    done
    docker compose --env-file "$COMPOSE_ENV_FILE" "${args[@]}" "$@"
}

cleanup() {
    local status=$?
    trap - EXIT INT TERM HUP
    rm -f -- "$BACKUP_DIR/.$NAME".*.partial 2>/dev/null || true
    [[ -n "$TAR_LIST" ]] && rm -f -- "$TAR_LIST" 2>/dev/null || true
    if (( SERVICES_STOPPED == 1 )); then
        log "Reiniciando servicios tras la captura..."
        if ! compose up -d; then
            log "ERROR: no se pudo reiniciar Compose automáticamente; revisar manualmente." >&2
            status=1
        else
            SERVICES_STOPPED=0
        fi
    fi
    exit "$status"
}
trap cleanup EXIT INT TERM HUP

wait_healthy() {
    local deadline=$((SECONDS + BACKUP_HEALTH_TIMEOUT))
    local ids id state
    while (( SECONDS < deadline )); do
        ids="$(compose ps -q 2>/dev/null || true)"
        [[ -n "$ids" ]] || { sleep 2; continue; }
        local pending=0
        for id in $ids; do
            state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || true)"
            case "$state" in
                "running starting") pending=1 ;;
                "running unhealthy") return 1 ;;
                running*) ;;
                *) pending=1 ;;
            esac
        done
        (( pending == 0 )) && return 0
        sleep 3
    done
    return 1
}

wait_whatsapp() {
    local deadline=$((SECONDS + BACKUP_HEALTH_TIMEOUT))
    while (( SECONDS < deadline )); do
        if compose logs --since "$RESTART_MARK" gateway 2>/dev/null | grep -q 'Conectado a WhatsApp con éxito'; then
            return 0
        fi
        sleep 5
    done
    return 1
}

# --- Preflight ------------------------------------------------------------

docker info >/dev/null 2>&1 || die "No hay acceso al daemon de Docker."
docker volume inspect "$BACKUP_VOLUME" >/dev/null 2>&1 || die "No existe el volumen $BACKUP_VOLUME."
[[ -r "$COMPOSE_ENV_FILE" ]] || die "No se puede leer COMPOSE_ENV_FILE=$COMPOSE_ENV_FILE."
compose config --quiet >/dev/null || die "La configuración de Compose no es válida."

if ! docker image inspect "$BACKUP_HELPER_IMAGE" >/dev/null 2>&1; then
    log "Descargando imagen auxiliar $BACKUP_HELPER_IMAGE..."
    docker pull "$BACKUP_HELPER_IMAGE" >/dev/null
fi
HELPER_DIGEST="$(docker image inspect --format '{{index .RepoDigests 0}}' "$BACKUP_HELPER_IMAGE" 2>/dev/null || true)"
[[ "$HELPER_DIGEST" == *@sha256:* ]] || die "No se pudo fijar la imagen auxiliar por digest."

if [[ "$BACKUP_ENCRYPT" == true ]]; then
    command -v gpg >/dev/null || die "BACKUP_ENCRYPT=true pero gpg no está disponible."
    [[ -r "$BACKUP_PASSPHRASE_FILE" ]] || die "No se puede leer BACKUP_PASSPHRASE_FILE=$BACKUP_PASSPHRASE_FILE."
    key_test_dir="$(mktemp -d "$BACKUP_STATE_DIR/keytest.XXXXXX")"
    printf 'sdk-bot-backup-key-test\n' > "$key_test_dir/plain"
    if ! gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$BACKUP_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 \
        --output "$key_test_dir/encrypted" "$key_test_dir/plain" 2>/dev/null; then
        rm -rf "$key_test_dir"
        die "La frase secreta no pudo cifrar la prueba de clave."
    fi
    if ! gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$BACKUP_PASSPHRASE_FILE" --decrypt \
        --output "$key_test_dir/decrypted" "$key_test_dir/encrypted" 2>/dev/null \
        || ! cmp -s "$key_test_dir/plain" "$key_test_dir/decrypted"; then
        rm -rf "$key_test_dir"
        die "La frase secreta no pudo descifrar la prueba de clave."
    fi
    rm -rf "$key_test_dir"
fi

if [[ -n "$BACKUP_RCLONE_REMOTE" ]]; then
    command -v rclone >/dev/null || die "BACKUP_RCLONE_REMOTE está definido pero rclone no está disponible."
    if ! rclone lsd "$BACKUP_RCLONE_REMOTE" >/dev/null 2>&1; then
        if ! rclone mkdir "$BACKUP_RCLONE_REMOTE" >/dev/null 2>&1; then
            if [[ "$BACKUP_REQUIRE_REMOTE" == true ]]; then
                die "No se puede acceder ni crear el destino remoto $BACKUP_RCLONE_REMOTE."
            fi
            log "ADVERTENCIA: destino remoto inaccesible; se hará solo copia local."
            REMOTE_OK=0
        fi
    fi
fi

[[ ! -e "$BACKUP_DIR/$TAR_NAME" && ! -e "$BACKUP_DIR/$TAR_NAME.gpg" ]] \
    || die "Ya existe un artefacto con el nombre $NAME."

VOLUME_KB="$(docker run --rm --network none \
    --mount "type=volume,source=$BACKUP_VOLUME,target=/source,readonly" \
    "$HELPER_DIGEST" du -sk /source | awk '{print $1}')"
[[ "$VOLUME_KB" =~ ^[0-9]+$ ]] || die "No se pudo medir el volumen."
FREE_KB="$(df -Pk "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
REQUIRED_KB=$(( VOLUME_KB * 2 + 262144 ))
(( FREE_KB >= REQUIRED_KB )) || die "Espacio insuficiente en $BACKUP_DIR (libres ${FREE_KB} KiB, requeridos ${REQUIRED_KB} KiB)."

log "Respaldo $NAME: volumen ${VOLUME_KB} KiB, retención $BACKUP_RETAIN, cifrado=$BACKUP_ENCRYPT."
log "Imagen auxiliar: $HELPER_DIGEST"

if (( DRY_RUN == 1 )); then
    log "Dry-run: preflight correcto. No se detienen servicios ni se escribe un artefacto."
    exit 0
fi

# --- Captura con escritores detenidos ------------------------------------

log "Deteniendo servicios: $BACKUP_SERVICES (timeout ${BACKUP_STOP_TIMEOUT}s)."
SERVICES_STOPPED=1
compose stop --timeout "$BACKUP_STOP_TIMEOUT" $BACKUP_SERVICES

RUNNING="$(compose ps --status running --services 2>/dev/null || true)"
for service in $BACKUP_SERVICES; do
    if grep -qx "$service" <<<"$RUNNING"; then
        die "El servicio $service sigue en ejecución; se aborta sin copiar."
    fi
done

log "Capturando $TAR_NAME..."
docker run --rm --network none \
    --mount "type=volume,source=$BACKUP_VOLUME,target=/source,readonly" \
    --mount "type=bind,source=$BACKUP_DIR,target=/backup" \
    --env "BACKUP_NAME=$NAME" \
    --env "HOST_UID=$(id -u)" \
    --env "HOST_GID=$(id -g)" \
    "$HELPER_DIGEST" sh -ec '
        set -eu
        umask 077
        PARTIAL="/backup/.$BACKUP_NAME.tar.gz.partial"
        trap "rm -f \"$PARTIAL\"" EXIT
        test ! -e "/backup/$BACKUP_NAME.tar.gz"
        tar -C /source -czf "$PARTIAL" .
        chown "$HOST_UID:$HOST_GID" "$PARTIAL"
        mv "$PARTIAL" "/backup/$BACKUP_NAME.tar.gz"
        trap - EXIT
        sync
    '

log "Reiniciando servicios..."
RESTART_MARK="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
compose up -d
SERVICES_STOPPED=0

if ! wait_healthy; then
    log "ADVERTENCIA: algún servicio no alcanzó estado healthy dentro de ${BACKUP_HEALTH_TIMEOUT}s."
    FINAL_STATUS=1
fi
if [[ "$BACKUP_WAIT_WHATSAPP" == true ]]; then
    if wait_whatsapp; then
        log "WhatsApp reconectó con la sesión guardada."
    else
        log "ADVERTENCIA: no se observó la reconexión de WhatsApp en el plazo; revisar el gateway."
        FINAL_STATUS=1
    fi
fi

# --- Verificación, cifrado y rotación ------------------------------------

(cd "$BACKUP_DIR" && sha256sum "$TAR_NAME" > "$SHA_NAME")
TAR_HASH="$(cut -d' ' -f1 "$BACKUP_DIR/$SHA_NAME")"
TAR_LIST="$BACKUP_STATE_DIR/tar-list.$$"
tar -tzf "$BACKUP_DIR/$TAR_NAME" > "$TAR_LIST" || die "El tar generado no se puede listar."
for required in $BACKUP_REQUIRED_FILES; do
    grep -qx "./$required" "$TAR_LIST" || die "Falta $required dentro del respaldo."
done
rm -f -- "$TAR_LIST"
TAR_LIST=""
log "Tar verificado: $TAR_HASH"

if [[ "$BACKUP_ENCRYPT" == true ]]; then
    log "Cifrando $TAR_NAME con AES256..."
    gpg --batch --yes --quiet --pinentry-mode loopback \
        --passphrase-file "$BACKUP_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 \
        --output "$BACKUP_DIR/$TAR_NAME.gpg" "$BACKUP_DIR/$TAR_NAME"
    DECRYPTED_HASH="$(gpg --batch --quiet --pinentry-mode loopback \
        --passphrase-file "$BACKUP_PASSPHRASE_FILE" --decrypt "$BACKUP_DIR/$TAR_NAME.gpg" \
        | sha256sum | awk '{print $1}')"
    [[ "$DECRYPTED_HASH" == "$TAR_HASH" ]] || die "El descifrado no coincide con el tar original."
    rm -f -- "$BACKUP_DIR/$TAR_NAME"
    ARTIFACT="$TAR_NAME.gpg"
    (cd "$BACKUP_DIR" && sha256sum "$ARTIFACT" > "$SHA_NAME")
    log "Cifrado verificado: $(cut -d' ' -f1 "$BACKUP_DIR/$SHA_NAME")"
fi

cat > "$BACKUP_DIR/$META_NAME" <<EOF
name=$NAME
created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
hostname=$(hostname)
repo_commit=$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || printf 'unknown')
volume=$BACKUP_VOLUME
helper_image=$HELPER_DIGEST
artifact=$ARTIFACT
sha256=$(cut -d' ' -f1 "$BACKUP_DIR/$SHA_NAME")
encrypted=$BACKUP_ENCRYPT
remote=${BACKUP_RCLONE_REMOTE:-}
EOF
chmod 600 "$BACKUP_DIR/$META_NAME"

if [[ -n "$BACKUP_RCLONE_REMOTE" && "$REMOTE_OK" == 1 ]]; then
    log "Copiando a $BACKUP_RCLONE_REMOTE ..."
    if ! {
        rclone copyto "$BACKUP_DIR/$ARTIFACT" "$BACKUP_RCLONE_REMOTE/$ARTIFACT" --immutable &&
        rclone copyto "$BACKUP_DIR/$SHA_NAME" "$BACKUP_RCLONE_REMOTE/$SHA_NAME" --immutable &&
        rclone copyto "$BACKUP_DIR/$META_NAME" "$BACKUP_RCLONE_REMOTE/$META_NAME" --immutable &&
        rclone check --one-way --size-only "$BACKUP_DIR" "$BACKUP_RCLONE_REMOTE" --include "$NAME*"
    }; then
        log "ADVERTENCIA: falló la copia remota; se conserva el respaldo local y no se rota."
        REMOTE_OK=0
        FINAL_STATUS=1
    fi
fi

if (( REMOTE_OK == 1 )); then
    mapfile -t ARTIFACTS < <(find "$BACKUP_DIR" -maxdepth 1 -type f \
        \( -name 'sdk-bot-state-*.tar.gz' -o -name 'sdk-bot-state-*.tar.gz.gpg' \) \
        -printf '%f\n' | sort)
    REMOVE_COUNT=$(( ${#ARTIFACTS[@]} - BACKUP_RETAIN ))
    if (( REMOVE_COUNT > 0 )); then
        log "Rotando $REMOVE_COUNT respaldo(s) local(es) anteriores."
        for ((i = 0; i < REMOVE_COUNT; i++)); do
            old_artifact="${ARTIFACTS[$i]}"
            old_base="${old_artifact%.gpg}"
            old_base="${old_base%.tar.gz}"
            rm -f -- "$BACKUP_DIR/$old_artifact" "$BACKUP_DIR/$old_base.sha256" "$BACKUP_DIR/$old_base.meta"
        done
    fi

    if [[ -n "$BACKUP_RCLONE_REMOTE" ]]; then
        mapfile -t REMOTE_ARTIFACTS < <(rclone lsf --files-only "$BACKUP_RCLONE_REMOTE" 2>/dev/null \
            | grep -E '^sdk-bot-state-[0-9]{8}T[0-9]{6}Z\.tar\.gz(\.gpg)?$' | sort || true)
        REMOTE_REMOVE=$(( ${#REMOTE_ARTIFACTS[@]} - BACKUP_RETAIN ))
        if (( REMOTE_REMOVE > 0 )); then
            log "Rotando $REMOTE_REMOVE respaldo(s) remotos anteriores."
            for ((i = 0; i < REMOTE_REMOVE; i++)); do
                old_artifact="${REMOTE_ARTIFACTS[$i]}"
                old_base="${old_artifact%.gpg}"
                old_base="${old_base%.tar.gz}"
                rclone deletefile "$BACKUP_RCLONE_REMOTE/$old_artifact" >/dev/null 2>&1 || true
                rclone deletefile "$BACKUP_RCLONE_REMOTE/$old_base.sha256" >/dev/null 2>&1 || true
                rclone deletefile "$BACKUP_RCLONE_REMOTE/$old_base.meta" >/dev/null 2>&1 || true
            done
        fi
    fi
else
    log "Se omite la rotación porque la copia remota no está verificada."
fi

log "Respaldo completado: $BACKUP_DIR/$ARTIFACT ($(cut -d' ' -f1 "$BACKUP_DIR/$SHA_NAME"))"
if (( FINAL_STATUS != 0 )); then
    log "El respaldo local quedó válido, pero hubo advertencias; revisar la salida."
fi
exit "$FINAL_STATUS"
