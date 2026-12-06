"""Logging rotado del Brain (R6).

Rotación por tamaño (5MB) con 3 backups en logs/brain.log + salida a consola.
Categorías vía nombre del logger: brain.ai, brain.instancia, brain.perfiles, ...
"""

import logging
import os
import time
from logging.handlers import RotatingFileHandler

from runtime_paths import BRAIN_STATE_DIR

LOG_DIR = os.environ.get("SDK_ADMIN_WEB_LOG_BRAIN") or os.path.join(
    str(BRAIN_STATE_DIR), "logs"
)
os.makedirs(LOG_DIR, exist_ok=True)

_FORMATTER = logging.Formatter(
    "%(asctime)s %(levelname)s [%(name)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S"
)
# Los logs del brain se registran en UTC (igual que el resto de timestamps del
# brain y que el gateway). El panel los convierte a la hora local del navegador.
_FORMATTER.converter = time.gmtime

_configured = set()


def make_logger(name: str, level: int = logging.INFO) -> logging.Logger:
    """Logger con rotación por tamaño + salida a consola (singleton por nombre)."""
    logger = logging.getLogger(name)
    if name in _configured:
        return logger
    logger.setLevel(level)
    fh = RotatingFileHandler(
        os.path.join(LOG_DIR, "brain.log"),
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8"
    )
    fh.setFormatter(_FORMATTER)
    sh = logging.StreamHandler()
    sh.setFormatter(_FORMATTER)
    logger.addHandler(fh)
    logger.addHandler(sh)
    logger.propagate = False
    _configured.add(name)
    return logger
