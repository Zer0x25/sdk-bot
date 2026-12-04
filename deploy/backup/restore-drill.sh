#!/usr/bin/env bash
# Ensayo de restauración completo y aislado.
#
# Restaura el snapshot cifrado en un volumen NUEVO, levanta brain, gateway y
# panel en una red Docker interna (sin salida a Internet), comprueba salud y
# lectura real de conversaciones, y valida SQLite. No toca el volumen ni los
# contenedores de producción.
#
# La sesión de WhatsApp se desactiva en la copia (se renombra auth) y la cola
# heredada también, para que el ensayo no intente contactar al proveedor ni
# reenviar mensajes. Es una prueba de recuperación de datos y arranque, no una
# segunda instancia operativa.
#
# Uso: deploy/backup/restore-drill.sh [--backup NOMBRE] [--dry-run] [--keep]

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
BACKUP_PASSPHRASE_FILE="${BACKUP_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/backup-passphrase}"
COMPOSE_ENV_FILE="${COMPOSE_ENV_FILE:-$HOME/.config/sdk-bot/compose.env}"
COMPOSE_FILES="${COMPOSE_FILES:-$REPO_ROOT/deploy/docker/compose.yml}"
BACKUP_HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-alpine:latest}"
BACKUP_STATE_DIR="${BACKUP_STATE_DIR:-$HOME/.local/state/sdk-bot-backup}"

BACKUP_NAME=""
DRY_RUN=0
KEEP=0
while (($# > 0)); do
    case "$1" in
        --backup)
            [[ $# -ge 2 ]] || { printf 'Falta el valor de --backup.\n' >&2; exit 2; }
            BACKUP_NAME="$2"
            shift 2
            ;;
        --dry-run) DRY_RUN=1; shift ;;
        --keep) KEEP=1; shift ;;
        -h|--help)
            sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
            printf '\nUso: %s [--backup NOMBRE] [--dry-run] [--keep]\n' "$0"
            exit 0
            ;;
        *) printf 'Argumento desconocido: %s\n' "$1" >&2; exit 2 ;;
    esac
done

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
    log "ERROR: $*" >&2
    exit 1
}

command -v docker >/dev/null || die "docker no está disponible."
command -v flock >/dev/null || die "flock no está disponible."
command -v gpg >/dev/null || die "gpg no está disponible."
command -v sha256sum >/dev/null || die "sha256sum no está disponible."
command -v tar >/dev/null || die "tar no está disponible."

[[ -r "$BACKUP_PASSPHRASE_FILE" ]] || die "No se puede leer $BACKUP_PASSPHRASE_FILE."
[[ -r "$COMPOSE_ENV_FILE" ]] || die "No se puede leer $COMPOSE_ENV_FILE."
[[ -r "$REPO_ROOT/brain/.env" ]] || die "Falta brain/.env."
[[ -r "$REPO_ROOT/gateway/panel/.env" ]] || die "Falta gateway/panel/.env."

mkdir -p "$BACKUP_STATE_DIR"
chmod 700 "$BACKUP_STATE_DIR"
exec 9>"$BACKUP_STATE_DIR/restore-drill.lock"
if ! flock -n 9; then
    die "Ya hay otro ensayo de restauración en ejecución."
fi

compose() {
    local args=()
    local file
    local IFS=':'
    for file in $COMPOSE_FILES; do
        args+=(-f "$file")
    done
    docker compose --env-file "$COMPOSE_ENV_FILE" "${args[@]}" "$@"
}

if [[ -z "$BACKUP_NAME" ]]; then
    BACKUP_NAME="$(find "$BACKUP_DIR" -maxdepth 1 -type f \
        -name 'sdk-bot-state-*.tar.gz.gpg' -printf '%f\n' | sort | tail -1)"
    [[ -n "$BACKUP_NAME" ]] || die "No hay snapshots .tar.gz.gpg en $BACKUP_DIR."
fi
BACKUP_NAME="${BACKUP_NAME%.tar.gz.gpg}"
ARTIFACT="$BACKUP_NAME.tar.gz.gpg"
SHA_NAME="$BACKUP_NAME.sha256"
[[ -f "$BACKUP_DIR/$ARTIFACT" ]] || die "No existe $BACKUP_DIR/$ARTIFACT."
[[ -f "$BACKUP_DIR/$SHA_NAME" ]] || die "No existe $BACKUP_DIR/$SHA_NAME."

(cd "$BACKUP_DIR" && sha256sum -c "$SHA_NAME") >/dev/null \
    || die "El checksum del snapshot no coincide."

if ! docker image inspect "$BACKUP_HELPER_IMAGE" >/dev/null 2>&1; then
    log "Descargando imagen auxiliar $BACKUP_HELPER_IMAGE..."
    docker pull "$BACKUP_HELPER_IMAGE" >/dev/null
fi

mapfile -t IMAGES < <(compose config --images 2>/dev/null | sort -u)
GATEWAY_IMAGE="$(printf '%s\n' "${IMAGES[@]}" | awk '/gateway/ {print; exit}')"
BRAIN_IMAGE="$(printf '%s\n' "${IMAGES[@]}" | awk '/brain/ {print; exit}')"
[[ -n "$GATEWAY_IMAGE" ]] || die "No se pudo resolver la imagen del gateway."
[[ -n "$BRAIN_IMAGE" ]] || die "No se pudo resolver la imagen del brain."
docker image inspect "$GATEWAY_IMAGE" >/dev/null 2>&1 || die "La imagen $GATEWAY_IMAGE no existe; construye el stack primero."
docker image inspect "$BRAIN_IMAGE" >/dev/null 2>&1 || die "La imagen $BRAIN_IMAGE no existe; construye el stack primero."

# shellcheck disable=SC1090
set -a
. "$COMPOSE_ENV_FILE"
set +a
: "${SDK_PANEL_GATEWAY_SECRET:?Falta SDK_PANEL_GATEWAY_SECRET en $COMPOSE_ENV_FILE}"

if (( DRY_RUN == 1 )); then
    log "Dry-run: snapshot $BACKUP_NAME verificado; imágenes $BRAIN_IMAGE / $GATEWAY_IMAGE."
    log "El ensayo usaría un volumen y una red internos temporales; no se crean."
    exit 0
fi

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
RESTORE_VOLUME="sdk-bot-drill-volume-$RUN_ID"
NET_NAME="sdk-bot-drill-net-$RUN_ID"
BRAIN_NAME="sdk-bot-drill-brain-$RUN_ID"
GW_NAME="sdk-bot-drill-gateway-$RUN_ID"
PANEL_NAME="sdk-bot-drill-panel-$RUN_ID"
LABEL="sdk-bot.restore-drill=$RUN_ID"
API_JSON=""
DIAG_JSON=""
LOG_DIR=""
SUCCESS=0

cleanup() {
    local status=$?
    trap - EXIT INT TERM HUP
    if (( status != 0 )); then
        LOG_DIR="$BACKUP_STATE_DIR/drill-$RUN_ID"
        mkdir -p "$LOG_DIR"
        chmod 700 "$LOG_DIR"
        for name in "$PANEL_NAME" "$GW_NAME" "$BRAIN_NAME"; do
            docker logs "$name" > "$LOG_DIR/$name.log" 2>&1 || true
        done
        log "Falló el ensayo; logs en $LOG_DIR" >&2
    fi
    docker rm -f "$PANEL_NAME" "$GW_NAME" "$BRAIN_NAME" >/dev/null 2>&1 || true
    docker network rm "$NET_NAME" >/dev/null 2>&1 || true
    if (( KEEP == 1 )); then
        log "Conservado el volumen de ensayo: $RESTORE_VOLUME"
    else
        docker volume rm "$RESTORE_VOLUME" >/dev/null 2>&1 || true
    fi
    exit "$status"
}
trap cleanup EXIT INT TERM HUP

log "Restaurando $BACKUP_NAME en $RESTORE_VOLUME..."
docker volume create --label "$LABEL" "$RESTORE_VOLUME" >/dev/null
gpg --batch --quiet --pinentry-mode loopback \
    --passphrase-file "$BACKUP_PASSPHRASE_FILE" \
    --decrypt "$BACKUP_DIR/$ARTIFACT" \
    | docker run --rm -i --network none \
        --mount "type=volume,source=$RESTORE_VOLUME,target=/target" \
        "$BACKUP_HELPER_IMAGE" sh -ec 'tar -xzf - -C /target'

docker run --rm --network none \
    --mount "type=volume,source=$RESTORE_VOLUME,target=/target" \
    "$BACKUP_HELPER_IMAGE" sh -ec '
        set -eu
        cd /target
        test -s conversations.db
        test -s auth_info_baileys/creds.json
        rm -f .gateway.lock .brain.lock .reset-journal.json .reset-journal.lock
        if [ -e auth_info_baileys ]; then
            mv auth_info_baileys auth_info_baileys.drill-disabled
        fi
        if [ -e queue ]; then
            mv queue queue.drill-disabled
        fi
        echo preparado
    ' >/dev/null

docker network create --internal --label "$LABEL" "$NET_NAME" >/dev/null
INTERNAL="$(docker network inspect -f '{{.Internal}}' "$NET_NAME")"
[[ "$INTERNAL" == true ]] || die "La red $NET_NAME no quedó aislada."
log "Red interna: $NET_NAME (sin salida externa)."

log "Arrancando Brain restaurado..."
docker run -d --name "$BRAIN_NAME" --label "$LABEL" \
    --network "$NET_NAME" --network-alias brain \
    --env-file "$REPO_ROOT/brain/.env" \
    -e NODE_ENV=production \
    -e BRAIN_HOST=0.0.0.0 \
    -e BRAIN_PORT=3400 \
    -e SDK_BRAIN_STATE_DIR=/app/brain \
    -e SDK_BRAIN_PROFILES_DIR=/app/brain/profiles \
    -e SDK_BRAIN_LOCK_PATH=/var/lib/sdk-bot/.brain.lock \
    -e BRAIN_MEMORY_DB=/var/lib/sdk-bot/memory.db \
    -e BRAIN_PROVIDERS_CONFIG_PATH=/var/lib/sdk-bot/ai_providers.json \
    -e SDK_ADMIN_WEB_LOG_BRAIN=/app/brain/logs \
    --mount "type=volume,source=$RESTORE_VOLUME,target=/var/lib/sdk-bot" \
    --mount "type=bind,source=$REPO_ROOT/brain/profiles,target=/app/brain/profiles,readonly" \
    --tmpfs /app/brain/logs:rw,size=32m \
    "$BRAIN_IMAGE" >/dev/null

wait_exec() {
    local name="$1"
    shift
    local deadline=$((SECONDS + 180))
    while (( SECONDS < deadline )); do
        if docker exec "$name" "$@" >/dev/null 2>&1; then
            return 0
        fi
        if [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" != true ]]; then
            return 1
        fi
        sleep 2
    done
    return 1
}

wait_exec "$BRAIN_NAME" python -c \
    "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3400/health', timeout=3)" \
    || die "El Brain restaurado no respondió /health en 180 s."

log "Arrancando Gateway restaurado..."
docker run -d --name "$GW_NAME" --label "$LABEL" \
    --network "$NET_NAME" --network-alias gateway \
    --env-file "$COMPOSE_ENV_FILE" \
    -e NODE_ENV=production \
    -e BRAIN_API_BASE=http://brain:3400 \
    -e INTERNAL_BUS_HOST=0.0.0.0 \
    -e INTERNAL_BUS_PORT=3240 \
    -e STATUS_HOST=127.0.0.1 \
    -e STATUS_PORT=3640 \
    -e SDK_ADMIN_WEB_ENABLED=0 \
    -e SDK_BRAIN_STATE_DIR=/app/brain \
    -e SDK_BRAIN_PROFILES_DIR=/app/brain/profiles \
    -e SDK_BRAIN_LOCK_PATH=/var/lib/sdk-bot/.brain.lock \
    -e SDK_AUTH_DIR=/var/lib/sdk-bot/auth_info_baileys \
    -e SDK_CONTACTS_DB_PATH=/var/lib/sdk-bot/contacts_db.json \
    -e SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
    -e SDK_ATTACHMENT_DIR=/var/lib/sdk-bot/attachments \
    -e SDK_SETTINGS_DB_PATH=/var/lib/sdk-bot/settings_db.json \
    -e SDK_BROADCAST_DB_PATH=/var/lib/sdk-bot/broadcast_db.json \
    -e SDK_MESSAGE_QUEUE_PATH=/var/lib/sdk-bot/queue/pending_messages.jsonl \
    -e SDK_GATEWAY_LOCK_PATH=/var/lib/sdk-bot/.gateway.lock \
    -e SDK_RESET_JOURNAL_PATH=/var/lib/sdk-bot/.reset-journal.json \
    -e SDK_RESET_JOURNAL_DOCKER=1 \
    -e BRAIN_MEMORY_DB=/var/lib/sdk-bot/memory.db \
    -e BRAIN_PROVIDERS_CONFIG_PATH=/var/lib/sdk-bot/ai_providers.json \
    -e SDK_ADMIN_WEB_LOG_GATEWAY=/app/gateway/logs \
    -e SDK_ADMIN_WEB_LOG_BRAIN=/app/brain/logs \
    --mount "type=volume,source=$RESTORE_VOLUME,target=/var/lib/sdk-bot" \
    --mount "type=bind,source=$REPO_ROOT/brain/profiles,target=/app/brain/profiles,readonly" \
    --mount "type=bind,source=$REPO_ROOT/brain/.env,target=/app/brain/.env,readonly" \
    --tmpfs /app/gateway/logs:rw,size=64m \
    --tmpfs /app/brain/logs:rw,size=32m \
    "$GATEWAY_IMAGE" >/dev/null

wait_exec "$GW_NAME" node -e \
    "fetch('http://127.0.0.1:3640/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    || die "El Gateway restaurado no respondió /health en 180 s."

log "Arrancando Panel restaurado..."
docker run -d --name "$PANEL_NAME" --label "$LABEL" \
    --network "$NET_NAME" --network-alias panel \
    --env-file "$REPO_ROOT/gateway/panel/.env" \
    --env-file "$COMPOSE_ENV_FILE" \
    -e NODE_ENV=development \
    -e ADMIN_WEB_PORT=3005 \
    -e ADMIN_WEB_HOST=0.0.0.0 \
    -e GATEWAY_INTERNAL_URL=http://gateway:3240 \
    -e PANEL_CONVERSATIONS_UI_ENABLED=true \
    -e PANEL_REQUIRE_AUTH=false \
    -e PANEL_DEV_ACTOR=true \
    -e PANEL_PUBLIC_URL=http://127.0.0.1:5201 \
    -e PANEL_ACTOR_GRANTS='{"dev:local":["conversations:read","messages:send","control:write","conversations:write","admin:write"]}' \
    -e NODE_PATH=/app/apps/gateway/node_modules \
    --tmpfs /app/gateway/logs:rw,size=64m \
    --tmpfs /app/brain/logs:rw,size=32m \
    "$GATEWAY_IMAGE" node /app/apps/panel/index.js >/dev/null

wait_exec "$PANEL_NAME" node -e \
    "fetch('http://127.0.0.1:3005/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    || die "El Panel restaurado no respondió en 180 s."

API_JSON="$(docker exec "$PANEL_NAME" node -e '
const base = "http://127.0.0.1:3005/api/v1";
(async () => {
  const listResponse = await fetch(base + "/conversations?limit=5");
  if (!listResponse.ok) throw new Error("conversations " + listResponse.status);
  const list = await listResponse.json();
  const id = list.items?.[0]?.id ?? null;
  let detail = null;
  if (id) {
    const detailResponse = await fetch(base + "/conversations/" + encodeURIComponent(id));
    if (!detailResponse.ok) throw new Error("conversation " + detailResponse.status);
    detail = (await detailResponse.json()).conversation;
  }
  process.stdout.write(JSON.stringify({
    count: list.items?.length ?? 0,
    id,
    hasDisplayName: Boolean(detail?.displayName),
    controlVersion: detail?.control?.controlVersion ?? null
  }));
})().catch(error => {
  console.error(error.message);
  process.exit(1);
});
')" || die "El Panel restaurado no pudo leer conversaciones."

log "Panel restaurado leyó: $API_JSON"
log "Deteniendo el stack de ensayo para validar SQLite..."
docker stop -t 30 "$PANEL_NAME" "$GW_NAME" "$BRAIN_NAME" >/dev/null 2>&1 || true

DIAG_JSON="$(docker run --rm --network none \
    --mount "type=volume,source=$RESTORE_VOLUME,target=/var/lib/sdk-bot" \
    --workdir /app/apps/gateway \
    --entrypoint node \
    --env SDK_CONVERSATIONS_DB_PATH=/var/lib/sdk-bot/conversations.db \
    "$GATEWAY_IMAGE" -e '
      const { createArchive } = require("./services/conversations");
      (async () => {
        const archive = createArchive({ path: "/var/lib/sdk-bot/conversations.db", restore: true });
        try {
          const ready = await archive.ready;
          const d = await archive.diagnostics();
          if (d.integrity !== "ok" || d.foreignKeys !== 0) {
            throw new Error("ARCHIVE_CHECK_FAILED");
          }
          process.stdout.write(JSON.stringify({
            schemaVersion: ready.schemaVersion,
            dataEpoch: d.dataEpoch,
            seq: d.seq,
            messages: d.messages,
            integrity: d.integrity,
            foreignKeys: d.foreignKeys
          }));
        } finally {
          await archive.close();
        }
      })().catch(() => {
        process.stderr.write("ARCHIVE_RESTORE_STAGE_FAILED\n");
        process.exitCode = 1;
      });
    ')" || die "La validación SQLite del volumen restaurado falló."

python3 - "$BACKUP_STATE_DIR/last-restore-drill.meta" "$BACKUP_NAME" "$RUN_ID" "$BRAIN_IMAGE" "$GATEWAY_IMAGE" "$API_JSON" "$DIAG_JSON" <<'PY'
import json
import sys
from datetime import datetime, timezone

path, backup, run_id, brain_image, gateway_image, api_raw, diag_raw = sys.argv[1:8]
api = json.loads(api_raw)
diag = json.loads(diag_raw)
data = {
    "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "backup": backup,
    "run_id": run_id,
    "brain_image": brain_image,
    "gateway_image": gateway_image,
    "panel_conversations": api.get("count"),
    "panel_first_conversation": api.get("id"),
    "panel_has_display_name": api.get("hasDisplayName"),
    "panel_control_version": api.get("controlVersion"),
    "schema_version": diag.get("schemaVersion"),
    "data_epoch": diag.get("dataEpoch"),
    "seq": diag.get("seq"),
    "messages": diag.get("messages"),
    "integrity": diag.get("integrity"),
    "foreign_keys": diag.get("foreignKeys"),
}
with open(path, "w", encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False, indent=2, sort_keys=True)
    fh.write("\n")
PY
chmod 600 "$BACKUP_STATE_DIR/last-restore-drill.meta"
SUCCESS=1

log "Ensayo completado: $API_JSON"
log "SQLite verificado: $DIAG_JSON"
log "Metadatos: $BACKUP_STATE_DIR/last-restore-drill.meta"
