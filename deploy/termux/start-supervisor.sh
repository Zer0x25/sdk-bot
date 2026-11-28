#!/usr/bin/env bash
set -euo pipefail
SVDIR="${SDK_BOT_SERVICE_DIR:-$HOME/.local/share/sdk-bot/service}"
STATE="$HOME/.local/state/sdk-bot"
mkdir -p "$STATE"
command -v runsvdir >/dev/null
command -v flock >/dev/null
# El bloqueo permanece en manos de runsvdir durante toda su vida.
# Una llamada repetida no crea otro supervisor para este despliegue.
nohup flock -n "$STATE/runsvdir.lock" runsvdir -P "$SVDIR" >> "$STATE/runsvdir.log" 2>&1 </dev/null &
