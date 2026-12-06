"""Process singleton + lock ownership for the Brain runtime.

Extracted from main.py. Self-contained: reads its own logger, port and lock
path from the environment so it can be imported and exercised in isolation.
Behaviour (lock publish/remove, restart, port guard, signal cleanup) is
unchanged.
"""
import atexit
import os
import signal
import socket
import sys
import time

from logging_setup import make_logger
from runtime_paths import BRAIN_STATE_DIR

log = make_logger("brain.instancia")

BRAIN_PORT = int(os.getenv("BRAIN_PORT", "5100"))
BRAIN_LOCK_FILE = os.path.abspath(
    os.getenv("SDK_BRAIN_LOCK_PATH") or os.path.join(str(BRAIN_STATE_DIR), ".brain.lock")
)


def _is_pid_alive(pid):
    if not pid:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _port_in_use(port):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            # Igual que uvicorn: permite reiniciar con conexiones en TIME_WAIT,
            # pero un servidor que sigue escuchando impide el bind.
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("0.0.0.0", port))
            return False
    except OSError:
        return True


def read_lock():
    try:
        with open(BRAIN_LOCK_FILE, encoding="utf-8") as f:
            return int(f.read().strip())
    except (OSError, ValueError):
        return None


def remove_lock():
    try:
        if read_lock() == os.getpid():
            os.remove(BRAIN_LOCK_FILE)
    except OSError:
        pass


def write_lock():
    # A missing lock would make the live process invisible to reset/singleton.
    # Fail startup rather than accepting work without publishing ownership.
    os.makedirs(os.path.dirname(BRAIN_LOCK_FILE), exist_ok=True)
    with open(BRAIN_LOCK_FILE, "w", encoding="utf-8") as f:
        f.write(str(os.getpid()))


def ensure_singleton(allow_restart=False):
    existing = read_lock()
    if existing and _is_pid_alive(existing):
        if existing == os.getpid():
            # El lock apunta a ESTE mismo proceso. Ocurre en contenedores donde el
            # servicio corre siempre como PID 1 y, al reiniciar el contenedor
            # (restart: unless-stopped), el lock persiste en su capa escribible.
            # No es otra instancia: limpiamos y continuamos (evita el crash-loop).
            log.info(f"[info] Lock apunta a este mismo proceso (PID {existing}). Ignorando y continuando.")
            try:
                os.remove(BRAIN_LOCK_FILE)
            except OSError:
                pass
        elif allow_restart:
            log.info(f"[restart] Brain anterior detectado (PID {existing}). Cerrando y reiniciando...")
            try:
                os.kill(existing, signal.SIGTERM)
                for _ in range(20):
                    if not _is_pid_alive(existing):
                        break
                    time.sleep(0.25)
            except Exception as e:
                log.error(f"⚠️ No pude detener la instancia anterior ({type(e).__name__}).")
        else:
            log.info(f"🔒 El Brain YA está corriendo (PID {existing}). Revisa: `ss -tlnp | grep {BRAIN_PORT}`")
            log.info("   → Para reiniciarlo sin tocar nada: `python main.py --restart`")
            sys.exit(1)
    elif existing:
        log.info(f"🧹 Lock huérfano detectado (PID {existing} ya no existe). Limpiando...")
        try:
            os.remove(BRAIN_LOCK_FILE)
        except OSError:
            pass

    if _port_in_use(BRAIN_PORT):
        log.info(f"🔒 El puerto {BRAIN_PORT} ya está ocupado por otro proceso.")
        log.info("   → Si es un Brain: `python main.py --restart`. Si es otro programa, libéralo primero.")
        sys.exit(1)

    write_lock()

    # 🧹 Limpieza del lock en cualquier salida normal (finally), en salida
    # excepcional (atexit) y ante señales (SIGTERM/SIGINT).
    atexit.register(remove_lock)


def handle_shutdown_signal(sig, frame):
    # uvicorn, al cerrar, RE-EMITE la señal capturada con el handler original
    # restaurado. Si dejamos el default (SIG_DFL), el proceso muere al instante
    # sin ejecutar finally/atexit. Con nuestro handler limpiamos el lock y
    # salimos de forma ordenada.
    remove_lock()
    sys.exit(0)