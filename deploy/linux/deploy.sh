#!/usr/bin/env bash
# Despliegue Linux en contenedores (Docker Compose). NO usa sudo en ningun paso:
# el usuario debe pertenecer al grupo `docker`; el daemon lo administer sin
# privilegios de root.
#
# Uso:
#   bash deploy/linux/deploy.sh up          # levanta brain, stt, gateway y panel
#   bash deploy/linux/deploy.sh down        # detiene los contenedores (conserva estado)
#   bash deploy/linux/deploy.sh restart     # rebuild + up -d
#   bash deploy/linux/deploy.sh status      # estado y salud de los servicios
#   bash deploy/linux/deploy.sh logs [svc]  # logs (svc: brain|stt|gateway|panel)
#   bash deploy/linux/deploy.sh psql        # shell psql en el contenedor del brain
#
# Requisitos:
#   - Docker >= 24 con Compose v2 (`docker compose`).
#   - El usuario en el grupo `docker` (comprobado al inicio, sin sudo).
#   - `gateway/panel/.env` y `brain/.env` existentes (se crean si faltan con
#     secretos aleatorios locales; los secretos de IA se copiarán a mano).
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="$REPO/deploy/docker/compose.yml"
OVERRIDE_FILE="$REPO/deploy/docker/compose.local.yml"
PANEL_ENV_FILE="$REPO/gateway/panel/.env"
BRAIN_ENV_FILE="$REPO/brain/.env"
SECRET_DIR="${SDK_BOT_DEPLOY_SECRET_DIR:-$HOME/.config/sdk-bot}"
COMPOSE_ENV_FILE="$SECRET_DIR/compose.env"
PANEL_PORT="${PANEL_PORT:-5201}"

log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# --- Comprobaciones previas (sin sudo) ---------------------------------------
require_docker() {
    command -v docker >/dev/null 2>&1 || die "docker no está instalado."
    docker compose version >/dev/null 2>&1 || die "docker compose v2 no está disponible."
    docker info >/dev/null 2>&1 || die "No hay acceso al daemon de Docker. Tu usuario debe estar en el grupo 'docker' (no hace falta sudo)."
}

# El estado local (`.env` del panel) es la fuente de SDK_PANEL_GATEWAY_SECRET.
# Compose lo exige como variable de entorno; se extrae a un archivo privado
# fuera del repositorio para no versionar ni imprimir el valor.
ensure_compose_env() {
    mkdir -p "$SECRET_DIR"
    chmod 700 "$SECRET_DIR" 2>/dev/null || true
    local secret=""
    [ -f "$PANEL_ENV_FILE" ] && secret="$(grep '^SDK_PANEL_GATEWAY_SECRET=' "$PANEL_ENV_FILE" 2>/dev/null | cut -d= -f2- | tr -d '\r')"
    if [ -z "$secret" ]; then
        secret="$(openssl rand -hex 32)"
        log "ℹ️  No había SDK_PANEL_GATEWAY_SECRET; se generó uno nuevo en $PANEL_ENV_FILE"
    fi
    ( umask 077; printf 'SDK_PANEL_GATEWAY_SECRET=%s\n' "$secret" > "$COMPOSE_ENV_FILE" )
    chmod 600 "$COMPOSE_ENV_FILE" 2>/dev/null || true
}

ensure_panel_env() {
    if [ -f "$PANEL_ENV_FILE" ]; then
        log "✅ gateway/panel/.env presente"
        return 0
    fi
    mkdir -p "$(dirname "$PANEL_ENV_FILE")"
    ( umask 077
      {
        printf 'PANEL_SESSION_SECRET=%s\n' "$(openssl rand -hex 32)"
        printf 'SDK_PANEL_GATEWAY_SECRET=%s\n' "$(openssl rand -hex 32)"
        printf 'PANEL_PUBLIC_URL=http://127.0.0.1:%s\n' "$PANEL_PORT"
        printf 'PANEL_REQUIRE_AUTH=false\n'
        printf 'PANEL_DEV_ACTOR=true\n'
        printf 'PANEL_ACTOR_GRANTS={"dev:local":["conversations:read","messages:send","control:write","conversations:write","admin:write"]}\n'
      } > "$PANEL_ENV_FILE" )
    chmod 600 "$PANEL_ENV_FILE" 2>/dev/null || true
    log "✅ gateway/panel/.env creado (modo 600) con secretos locales"
}

ensure_brain_env() {
    if [ -f "$BRAIN_ENV_FILE" ]; then
        log "✅ brain/.env presente; configura nuevos proveedores desde el panel"
        return 0
    fi
    mkdir -p "$(dirname "$BRAIN_ENV_FILE")"
    ( umask 077; printf 'BRAIN_API_KEY=%s\n' "$(openssl rand -hex 32)" > "$BRAIN_ENV_FILE" )
    chmod 600 "$BRAIN_ENV_FILE" 2>/dev/null || true
    log "✅ brain/.env creado (modo 600). Configura nuevos proveedores desde el panel; claves antiguas se importan una vez."
}

# El stack de desarrollo y los contenedores no pueden coexistir: ambos abren
# la sesión de WhatsApp y el mismo puerto. Se detiene el dev primero (sin sudo).
stop_dev_stack() {
    if [ -f "$REPO/deploy/linux/dev.sh" ]; then
        bash "$REPO/deploy/linux/dev.sh" down >/dev/null 2>&1 || true
    fi
}

compose() {
    docker compose -f "$COMPOSE_FILE" -f "$OVERRIDE_FILE" --env-file "$COMPOSE_ENV_FILE" "$@"
}

cmd_up() {
    require_docker
    ensure_panel_env
    ensure_brain_env
    ensure_compose_env
    stop_dev_stack
    log "🐳 Levantando contenedores (sin sudo)…"
    compose up -d
    cmd_status
}

cmd_down() {
    require_docker
    log "🛑 Deteniendo contenedores (el estado en volúmenes se conserva)…"
    compose down
}

cmd_restart() {
    require_docker
    ensure_panel_env
    ensure_brain_env
    ensure_compose_env
    stop_dev_stack
    log "🐳 Reconstruyendo y levantando contenedores…"
    compose build
    compose up -d
    cmd_status
}

cmd_status() {
    require_docker
    compose ps
    log ""
    for svc in brain stt gateway panel; do
        state="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "docker-${svc}-1" 2>/dev/null || echo 'ausente')"
        printf '  %-8s %s\n' "$svc" "$state"
    done
    log ""
    log "Panel local: http://127.0.0.1:${PANEL_PORT}"
}

cmd_logs() {
    require_docker
    compose logs -f --tail 60 "${1:-}"
}

cmd_psql() {
    require_docker
    docker exec -it docker-brain-1 bash
}

case "${1:-up}" in
    up)      cmd_up ;;
    down)    cmd_down ;;
    restart) cmd_restart ;;
    status)  cmd_status ;;
    logs)    cmd_logs "${2:-}" ;;
    psql)    cmd_psql ;;
    *)       printf 'Uso: bash deploy/linux/deploy.sh {up|down|restart|status|logs|psql}\n' >&2; exit 1 ;;
esac
