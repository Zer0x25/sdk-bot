#!/usr/bin/env bash
# Instalación local de prueba: brain, gateway y panel supervisados por runit.
set -euo pipefail
REPO="${SDK_BOT_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
SVDIR="${SDK_BOT_SERVICE_DIR:-$HOME/.local/share/sdk-bot/service}"
for cmd in python node npm git runsvdir sv flock; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "Falta $cmd. Instala en Termux: pkg install python nodejs-lts git rust runit" >&2
        exit 1
    fi
done
node -e 'if (+process.versions.node.split(".")[0] < 22 || (+process.versions.node.split(".")[0] === 22 && +process.versions.node.split(".")[1] < 13)) process.exit(1)' || { echo 'Se requiere Node >= 22.13' >&2; exit 1; }
[ -f "$REPO/apps/brain/requirements-termux.txt" ] || { echo "Repositorio no encontrado: $REPO" >&2; exit 1; }

# Detener procesos supervisados antes de sustituir dependencias compartidas.
for service in brain gateway panel; do
    if [ -d "$SVDIR/sdk-$service" ]; then
        SVDIR="$SVDIR" sv down "sdk-$service" >/dev/null 2>&1 || true
    fi
done

# Rechaza puertos ocupados por procesos ajenos; nunca mata otras instancias.
node <<'JS'
const net = require('net');
const ports = ['BRAIN_PORT', 'STATUS_PORT', 'INTERNAL_BUS_PORT', 'ADMIN_WEB_PORT'].map((name, i) => [name, Number(process.env[name] || [5100, 5300, 5400, 5201][i])]);
(async () => {
    for (const [name, port] of ports) {
        await new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once('error', () => reject(new Error(`${name}: puerto ${port} ocupado o no disponible`)));
            server.listen(port, '127.0.0.1', () => server.close(resolve));
        });
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
JS

if [ ! -x "$REPO/brain/venv/bin/python" ]; then
    python -m venv "$REPO/brain/venv"
fi
"$REPO/brain/venv/bin/python" -m pip install -r "$REPO/apps/brain/requirements-termux.txt"
(cd "$REPO/apps/gateway" && npm ci)
(cd "$REPO/apps/panel" && npm ci && npm run build)

umask 077
mkdir -p "$REPO/gateway/panel" "$SVDIR" "$HOME/.local/state/sdk-bot"
# El secreto se comparte por entorno; no se sobreescribe la configuración del panel.
SECRET_FILE="$REPO/gateway/panel/termux-secret"
if [ ! -s "$SECRET_FILE" ]; then
    node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))" > "$SECRET_FILE"
fi
chmod 600 "$SECRET_FILE"
if [ ! -f "$REPO/brain/.env" ]; then
    printf '# Configura proveedores IA desde el panel local: /assistant/providers.\n' > "$REPO/brain/.env"
    chmod 600 "$REPO/brain/.env"
fi
for service in brain gateway panel; do
    mkdir -p "$SVDIR/sdk-$service"
    printf '#!/bin/sh\nexec bash %s %s\n' "$(printf '%q' "$REPO/deploy/termux/run-service.sh")" "$service" > "$SVDIR/sdk-$service/run"
    chmod 700 "$SVDIR/sdk-$service/run"
done
if ! SVDIR="$SVDIR" sv status sdk-brain >/dev/null 2>&1; then
    SDK_BOT_SERVICE_DIR="$SVDIR" bash "$REPO/deploy/termux/start-supervisor.sh"
    sleep 2
fi
SVDIR="$SVDIR" sv up sdk-brain sdk-gateway sdk-panel
SVDIR="$SVDIR" sv status sdk-brain sdk-gateway sdk-panel
printf '\nPanel local: http://127.0.0.1:5201\nConfigura proveedores IA desde /assistant/providers.\n'
