#!/usr/bin/env bash
# Actualiza main y vuelve a instalar el despliegue sin tocar estado ni secretos.
set -euo pipefail
REPO="${1:-${SDK_BOT_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}}"
SVDIR="${SDK_BOT_SERVICE_DIR:-$HOME/.local/share/sdk-bot/service}"
cd "$REPO"
if [ -n "$(git status --porcelain)" ]; then
    echo 'Hay cambios locales; resuélvelos antes de actualizar.' >&2
    exit 1
fi
git pull --ff-only origin main
SDK_BOT_REPO="$REPO" bash "$REPO/deploy/termux/setup-termux.sh"
SVDIR="$SVDIR" sv restart sdk-brain sdk-gateway sdk-panel
