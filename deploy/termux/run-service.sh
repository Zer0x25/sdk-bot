#!/usr/bin/env bash
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export NODE_ENV=development
export BRAIN_PORT="${BRAIN_PORT:-5100}" BRAIN_HOST="${BRAIN_HOST:-127.0.0.1}"
export STATUS_HOST=127.0.0.1 INTERNAL_BUS_HOST=127.0.0.1 ADMIN_WEB_HOST=127.0.0.1
export STATUS_PORT="${STATUS_PORT:-5300}" INTERNAL_BUS_PORT="${INTERNAL_BUS_PORT:-5400}" ADMIN_WEB_PORT="${ADMIN_WEB_PORT:-5201}"
export BRAIN_API_BASE="http://127.0.0.1:$BRAIN_PORT" GATEWAY_INTERNAL_URL="http://127.0.0.1:$INTERNAL_BUS_PORT"
# Termux no ejecuta STT (solo Docker): se desactiva explícitamente para que el
# gateway no intente transcribir ni reintente contra un servicio inexistente.
export STT_ENABLED="${STT_ENABLED:-0}" AUDIO_STT_ENABLED="${AUDIO_STT_ENABLED:-0}"
# Prioriza una clave existente del panel y usa la generada para este deploy si no hay una.
SDK_PANEL_GATEWAY_SECRET="$(node - "$REPO/gateway/panel/.env" "$REPO/gateway/panel/termux-secret" <<'JS'
const fs = require('fs');
const [config, fallback] = process.argv.slice(2);
const match = fs.existsSync(config) && fs.readFileSync(config, 'utf8').match(/^[ \t]*SDK_PANEL_GATEWAY_SECRET[ \t]*=[ \t]*(.*?)[ \t]*\r?$/m);
const secret = match ? match[1].replace(/^["']|["']$/g, '') : '';
process.stdout.write(secret || fs.readFileSync(fallback, 'utf8').trim());
JS
)"
export SDK_PANEL_GATEWAY_SECRET
case "${1:-}" in
 brain) cd "$REPO/apps/brain"; export SDK_BRAIN_STATE_DIR="$REPO/brain"; node "$REPO/deploy/termux/prepare-lock.js" "$REPO/brain/.brain.lock" "$REPO/brain/.brain.lock.termux-owner" "$$" "$BRAIN_PORT"; exec "$REPO/brain/venv/bin/python" main.py ;;
 gateway) cd "$REPO/apps/gateway"; export SDK_ADMIN_WEB_ENABLED=0; node "$REPO/deploy/termux/prepare-lock.js" "$REPO/gateway/.gateway.lock" "$REPO/gateway/.gateway.lock.termux-owner" "$$" "$STATUS_PORT" "$INTERNAL_BUS_PORT"; exec node index.js ;;
 panel) cd "$REPO/apps/panel"; export NODE_PATH="$REPO/apps/gateway/node_modules"; exec node index.js ;;
 *) echo 'Uso: run-service.sh brain|gateway|panel' >&2; exit 2 ;;
esac
