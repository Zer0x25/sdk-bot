# SDK-Bot en Termux

Despliegue local de prueba con tres procesos: brain (`127.0.0.1:5100`),
gateway (estado `:5300`, bus `:5400`) y panel (`127.0.0.1:5201`). Los
servicios escuchan solo en el dispositivo. El panel local sin OAuth permite
acceso legacy; las funciones v1 requieren configurar actor y permisos conforme a
`docs/FRONTERA-AUTENTICADA-V1.md`. No expongas este panel de prueba a Internet.

## Instalación

Instala los requisitos en Termux y clona el repositorio privado con acceso a GitHub:

```sh
pkg install python nodejs-lts git rust runit
cd ~/sdk-bot
bash deploy/termux/setup-termux.sh
```

Se requiere Node >= 26 (el gateway usa undici 8, incompatible con el fetch
interno de Node 22/24): verifica `node --version` en el dispositivo; el track
`nodejs-lts` de Termux debe resolver 26 o superior. El instalador lo comprueba
y falla si es menor. La validación en dispositivo sigue pendiente de evidencia
(ver `docs/VALIDACION-PLATAFORMAS.md`). El instalador detecta la ruta del repositorio; también
puede pasarse con `SDK_BOT_REPO`. Crea `brain/venv`, instala dependencias Python
con `requirements-termux.txt`, ejecuta `npm ci` para gateway y panel, compila el
frontend y registra los tres servicios en `~/.local/share/sdk-bot/service`.
En Android compilar dependencias de Python con Rust puede tardar varios minutos.
`google-genai` se omite en Termux; los adapters del Brain usan HTTP compatible
con los proveedores configurados.

Los proveedores y sus claves se configuran desde
`http://127.0.0.1:5201/assistant/providers`. En Termux, habilita el actor local
antes de abrir esa pantalla; crea o edita `gateway/panel/.env` y agrega:

```env
PANEL_DEV_ACTOR=true
PANEL_ACTOR_GRANTS={"dev:local":["conversations:read","admin:write"]}
```

Luego reinicia el panel con
`SVDIR="$HOME/.local/share/sdk-bot/service" sv restart sdk-panel`. El panel
escucha solo en loopback: no actives este actor si expones el servicio en una
red. Las claves que ya estén en `brain/.env` se importan una sola vez si todavía
no existe `ai_providers.json`; no agregues claves nuevas allí.

El gateway inicia sin sesión de WhatsApp; vincúlala desde el panel. Un despliegue
nuevo comienza en modo restrictivo; un administrador debe permitir contactos
antes de responderles.

La clave local para firmar tráfico entre gateway y panel se crea en
`gateway/panel/termux-secret` con permisos privados. Si el archivo existente
`gateway/panel/.env` ya contiene `SDK_PANEL_GATEWAY_SECRET`, se usa esa clave
para ambos procesos. Estos archivos y `brain/.env` no deben versionarse. No se
restauran ni sustituyen sesiones o claves desde copias automáticas.

## Bandeja de conversaciones local

La interfaz `/inbox/` se compila durante la instalación, pero viene desactivada.
Para una prueba en este dispositivo, añade estas líneas a `gateway/panel/.env`
(crea el archivo si no existe y conserva cualquier configuración existente):

```env
PANEL_CONVERSATIONS_UI_ENABLED=true
PANEL_DEV_ACTOR=true
PANEL_ACTOR_GRANTS={"dev:local":["conversations:read","messages:send","control:write","conversations:write","admin:write"]}
```

Restringe el archivo con `chmod 600 gateway/panel/.env` y reinicia el panel con
`SVDIR="$HOME/.local/share/sdk-bot/service" sv restart sdk-panel`. Abre
`http://127.0.0.1:5201/inbox/` en el navegador del dispositivo. El actor de
desarrollo no requiere OAuth: úsalo únicamente en loopback, sin exponer el panel
a una red ni a un túnel. Para acceso remoto configura autenticación según
`docs/FRONTERA-AUTENTICADA-V1.md`.

La ruta `/assistant/providers` guarda proveedores y claves en
`ai_providers.json`. La bandeja `/inbox/` puede permanecer desactivada hasta que
se configure `PANEL_CONVERSATIONS_UI_ENABLED`.

## Servicios

```sh
export SVDIR="$HOME/.local/share/sdk-bot/service"
sv status sdk-brain sdk-gateway sdk-panel
sv restart sdk-brain sdk-gateway sdk-panel
sv down sdk-brain sdk-gateway sdk-panel
sv up sdk-brain sdk-gateway sdk-panel
```

**STT no es aplicable en Termux.** El transcriptor (`apps/stt`, `:9000`,
`faster-whisper` en CPU) forma parte únicamente del despliegue Docker. En Termux
no se instala ni se arranca: solo se supervisan `sdk-brain`, `sdk-gateway` y
`sdk-panel`. Si llega un audio, el gateway lo descarta con un aviso y no tumba el
canal. Para tener STT local habría que instalar dependencias y descargar el modelo
fuera del alcance de este despliegue de prueba; no se declara como servicio Termux.

El instalador inicia `runsvdir` si aún no supervisa estos servicios. Su salida
va a `~/.local/state/sdk-bot/runsvdir.log`. Para arrancar tras reiniciar Android,
instala y abre Termux:Boot al menos una vez. Crea `~/.termux/boot/sdk-bot` con:

```sh
#!/data/data/com.termux/files/usr/bin/sh
export PATH=/data/data/com.termux/files/usr/bin:$PATH
termux-wake-lock
exec bash "$HOME/sdk-bot/deploy/termux/start-supervisor.sh"
```

Ajusta la ruta si el repo está en otro lugar y ejecuta
`chmod 700 ~/.termux/boot/sdk-bot`. El helper usa `flock` para evitar dos
supervisores. Para arrancarlo manualmente tras una caída, ejecuta
`bash ~/sdk-bot/deploy/termux/start-supervisor.sh` y comprueba `sv status`.
Android puede suspender o cerrar procesos; valida el arranque tras reiniciar.
No ejecutes otra instancia de WhatsApp con la misma sesión.

Los servicios Termux guardan el ID de arranque de Android y el PID con el que
crearon su lock. Si el lock y el marcador coinciden pero el PID anterior ya no
existe en el mismo arranque, el launcher lo retira solo cuando los puertos del
componente están libres; así actualiza el marcador con el PID del proceso nuevo.
Tras un cambio de arranque, también comprueba que los puertos estén libres antes
de retirar un lock cuyo marcador coincida, porque el PID puede haberse reutilizado.
En el mismo arranque, si el PID sigue vivo no retira el lock; en cualquier arranque,
un puerto ocupado o una identidad no comprobable obliga a revisión manual. Los
marcadores no contienen credenciales ni se versionan.

## Actualización

```sh
bash ~/sdk-bot/deploy/termux/update-termux.sh
```

El actualizador exige un árbol limpio, usa `git pull --ff-only`, reinstala las
dependencias y reinicia los tres servicios. Acepta la ruta del repo como primer
argumento. Conserva claves, sesión y datos locales. Para depuración manual se
pueden usar `startBrain.sh` y `startGateway.sh` con los servicios detenidos.

## Comprobación realizada

En este dispositivo (`poco-x7`, Node `v26.13.1`, Python `3.14.10`) se instalaron
las dependencias con `requirements-termux.txt` (se compilaron `pydantic-core` y
`jiter`) y se desplegó el stack real sobre `main` en `744328d`:

- `brain` `:5100` `/health` = `ok`; `gateway` `:5300` `/ready` = `{"status":"ok","ready":true}`;
  `panel` `:5201` HTTP 200. Un solo proceso por componente.
- Se corrigieron cuatro problemas reales de Termux/Android: `setup-termux.sh` con
  runit detenido, arranque del Brain sin `os.link` (Android no lo tiene), y el
  journal del gateway que no abría por `O_DIRECTORY` sobre `/`, `birthtime`
  inestable y `access(2)` sobre `/proc/self/fd`. Commits: `41dea75`, `7f17a42` y
  `1ce20ce`…`744328d`.
- **Reinicio físico (BUG-082):** tras reiniciar Android (`boot_id=c181eb37…`),
  Termux:Boot volvió a levantar los tres servicios; los marcadores
  `.termux-owner` registran el `bootId`/PID nuevos, sin `GATEWAY_ALREADY_RUNNING`,
  con `ready=true` y panel 200. Ver [BACKLOG](../docs/BACKLOG.md) BUG-082.

Estas comprobaciones no sustituyen una prueba de proveedor de IA o de vinculación
de WhatsApp, que requieren credenciales y una sesión del usuario. En este host el
archivo `brain/ai_providers.json` quedó sin proveedores (`providers: []`,
`cascade: []`) tras la validación, por lo que el Brain no responde IA hasta
reconfigurar la cascada desde el panel.
