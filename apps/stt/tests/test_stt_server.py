"""Tests de contrato HTTP del servidor STT (sin descargar el modelo).

Arranca `server.py` real en un puerto efímero con `STT_CACHE` temporal y un
tope de subida diminuto. El modelo whisper se carga en perezoso, así que
/health responde `ready: false` y los rechazos 400/413 ocurren antes de
tocar faster-whisper: determinista con o sin dependencias pesadas instaladas.
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

SERVER = Path(__file__).resolve().parents[1] / "server.py"
MAX_UPLOAD = 1024


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture(scope="module")
def stt_base_url(tmp_path_factory):
    cache = tmp_path_factory.mktemp("stt-cache")
    port = _free_port()
    env = {
        **os.environ,
        "STT_CACHE": str(cache),
        "STT_PORT": str(port),
        "STT_HOST": "127.0.0.1",
        "STT_MAX_UPLOAD_BYTES": str(MAX_UPLOAD),
    }
    proc = subprocess.Popen(
        [sys.executable, str(SERVER)],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        deadline = time.time() + 30
        while time.time() < deadline:
            if proc.poll() is not None:
                out = proc.stdout.read() if proc.stdout else ""
                raise AssertionError(f"STT salió con código {proc.returncode}:\n{out}")
            try:
                with urllib.request.urlopen(f"{base}/health", timeout=2) as resp:
                    if resp.status == 200:
                        break
            except OSError:
                time.sleep(0.2)
        else:
            raise AssertionError("STT no respondió /health en 30 s")
        yield base
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def _post_audio(base: str, data: bytes, filename: str = "nota.ogg"):
    boundary = "sdkbot-stt-test-boundary"
    body = b"".join(
        [
            f"--{boundary}\r\n".encode(),
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'.encode(),
            b"Content-Type: audio/ogg\r\n\r\n",
            data,
            f"\r\n--{boundary}--\r\n".encode(),
        ]
    )
    req = urllib.request.Request(
        f"{base}/v1/audio/transcriptions",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode())


def test_health_sin_modelo_cargado(stt_base_url):
    with urllib.request.urlopen(f"{stt_base_url}/health", timeout=5) as resp:
        payload = json.loads(resp.read().decode())
    assert resp.status == 200
    assert payload["status"] == "ok"
    assert payload["ready"] is False  # el modelo es perezoso: aún no se cargó


def test_audio_vacio_es_400(stt_base_url):
    status, payload = _post_audio(stt_base_url, b"")
    assert status == 400
    assert "vacío" in payload["detail"]


def test_audio_sobre_el_tope_es_413(stt_base_url):
    status, payload = _post_audio(stt_base_url, b"x" * (MAX_UPLOAD + 1))
    assert status == 413
    assert "demasiado grande" in payload["detail"]
