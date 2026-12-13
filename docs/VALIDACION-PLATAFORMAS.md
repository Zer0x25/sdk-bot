# Validación por plataforma — checklist por release

Plan de modernización M5: la evidencia Linux (Docker) es continua; Windows
y Termux tienen launcher/runbook versionados pero su validación real es
manual. Esta checklist fija qué se ejecuta por release en cada plataforma
y dónde se anota la evidencia. **Ninguna fila se marca sin evidencia
fechada**: las celdas «pendiente» son el estado honesto hasta ejecutarla.

## Registro

| Plataforma | Tag/commit | Fecha | Host | Resultado | Evidencia |
|---|---|---|---|---|---|
| Linux (Docker) | v0.8.0 en preparación | — | — | pendiente de la publicación | runbook F8.3 + `docker compose ps`/health (ver abajo) |
| Termux (runit) | — | — | — | pendiente | `deploy/termux/README.md` |
| Windows (bat) | — | — | — | pendiente (sin evidencia real aún) | `deploy/windows/README.md` |

## Linux — Docker Compose (obligatorio por release)

```bash
docker compose -f deploy/docker/compose.yml build
docker compose -f deploy/docker/compose.yml up -d
docker compose -f deploy/docker/compose.yml ps          # los 4 servicios healthy
curl -sf http://127.0.0.1:3005/inbox/                    # panel sirve la bandeja
# Brain/Gateway/STT responden en sus puertos internos (ver compose.yml):
#   brain /health ok · gateway /ready ready:true · stt /health status ok
cd apps/gateway && npm run ops:health                    # salud operativa
```

Además: una sola instancia de gateway (lock) tras el arranque, sin segundo
transporte, y —si hay sesión real— WhatsApp `connected` sin re-pairing.

## Termux/Android — runit (cuando haya dispositivo)

```bash
bash deploy/termux/update-termux.sh                      # árbol limpio exigido
SVDIR="$HOME/.local/share/sdk-bot/service" sv status sdk-brain sdk-gateway sdk-panel
# health de brain :5100, gateway :5300 /ready y panel :5201
```

Reinicio físico de Android (patrón BUG-082): tras reiniciar, los tres
servicios deben volver con `ready:true` y locks con el `boot_id` nuevo, sin
bucle `GATEWAY_ALREADY_RUNNING`. Anotar `boot_id`/uptime como evidencia.

## Windows — launchers .bat (cuando haya equipo)

1. `startBrain.bat` (terminal 1) → brain `/health` ok en `:5100`.
2. `startGateway.bat` (terminal 2) → gateway `/ready` ok; no lanzar una
   segunda instancia (lock de instancia única).
3. Panel en `:5201` responde; el QR de pairing dura 140 s y es de un solo
   uso por ventana (sin pedir dos métodos a la vez).

Anotar versión de Windows y de Python/Node usadas. Hasta tener esa
evidencia, la plataforma Windows se describe como «launcher versionado sin
validación real», igual que ya advierten AGENTS.md y el roadmap F8.

## Cierre por release

Al publicar (Release Please + workflow de imágenes GHCR): rellenar la
tabla con fecha/commit/host por plataforma ejecutada, enlazar la corrida
de CI y, si alguna plataforma no se ejecutó, dejarla en «pendiente» con el
motivo. Nunca marcar una plataforma por analogía con otra.
