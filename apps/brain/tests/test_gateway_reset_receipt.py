import json
import os
import socket
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path

import pytest

BRAIN = Path(__file__).resolve().parents[1]
GATEWAY = BRAIN.parent / "gateway"
SERVE_BRAIN = """
import socket
import sys
import uvicorn
from main import app
import memory

memory.append_exchange('bot', 'user', 'before', 'reply')
memory.save_generation('draft', 'fp', '1', 'before', 'fixture')
memory._connect().execute('PRAGMA busy_timeout=50')
sock = socket.socket(fileno=int(sys.argv[1]))
uvicorn.Server(uvicorn.Config(app)).run(sockets=[sock])
"""
RUN_GATEWAY = """
const { requestBrainReset } = require('./services/brainResetClient');
const { createResetCoordinator } = require('./services/resetCoordinator');
const { createResetJournal } = require('./services/resetJournal');
const { createResetLifecycle } = require('./services/resetLifecycle');

const [baseUrl, dir] = process.argv.slice(1);
const journal = createResetJournal(dir);
const lifecycle = createResetLifecycle();
const phases = [];
const coordinator = createResetCoordinator({
    lifecycle, journal, preflight: async () => true,
    purge: resetId => requestBrainReset({ baseUrl, apiKey: 'fixture', resetId }),
    closeResources: async () => { phases.push(journal.read().phase); },
    wipe: async () => {
        phases.push(journal.read().phase);
        return { deleted: [], missing: [], errors: [] };
    },
});
coordinator.run('real-brain').then(result => {
    console.log(JSON.stringify({ result, phases, record: journal.read(), canFinalize: journal.canFinalize() }));
});
"""


def wait_for_brain(server, address, log):
    deadline = time.monotonic() + 10
    while server.poll() is None and time.monotonic() < deadline:
        try:
            with socket.create_connection(address, timeout=0.1):
                return
        except OSError:
            time.sleep(0.025)
    pytest.fail(f"Brain did not start: {log.read_text()}")


@pytest.mark.parametrize("busy", [False, True], ids=["truncated", "reader-holds-wal"])
def test_real_brain_receipt_controls_gateway_reset(tmp_path, busy):
    database = tmp_path / "memory.db"
    provider = tmp_path / "ai_providers.json"
    provider_bytes = json.dumps({
        "schemaVersion": 1, "configVersion": 1, "providers": [], "cascade": [], "audit": [],
    }).encode("utf-8")
    provider.write_bytes(provider_bytes)
    provider.chmod(0o600)
    log = tmp_path / "uvicorn.log"
    env = {
        "PATH": os.defpath,
        "HOME": str(tmp_path),
        "SDK_BRAIN_STATE_DIR": str(tmp_path),
        "BRAIN_MEMORY_DB": str(database),
        "BRAIN_PROVIDERS_CONFIG_PATH": str(provider),
        "BRAIN_RESET_STATE_ENABLED": "1",
        "BRAIN_API_KEY": "fixture",
        "GROQ_API_KEY": "",
        "OPENROUTER_API_KEY": "",
        "GEMINI_API_KEY": "",
        "BRAIN_PRIMARY_MODEL": "",
        "GROQ_MODEL": "",
        "OPENROUTER_MODEL": "",
        "GEMINI_MODEL": "",
        "BRAIN_TIMEOUT_GROQ": "",
        "BRAIN_TIMEOUT_OPENROUTER": "",
        "BRAIN_TIMEOUT_GEMINI": "",
    }

    with socket.socket() as listener, log.open("w") as output:
        listener.bind(("127.0.0.1", 0))
        address = listener.getsockname()
        fd = listener.fileno()
        with subprocess.Popen(
            [sys.executable, "-c", SERVE_BRAIN, str(fd)],
            cwd=BRAIN, env=env, pass_fds=(fd,), stdout=output, stderr=subprocess.STDOUT,
        ) as server:
            try:
                wait_for_brain(server, address, log)
                with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro", uri=True)) as reader:
                    if busy:
                        reader.execute("BEGIN")
                        assert reader.execute("SELECT count(*) FROM messages").fetchone() == (2,)
                    gateway = subprocess.run(
                        ["node", "-e", RUN_GATEWAY, f"http://127.0.0.1:{address[1]}", str(tmp_path)],
                        cwd=GATEWAY, env={**env, "PATH": os.environ["PATH"]}, check=True, capture_output=True, timeout=10,
                    )
                    if busy:
                        assert reader.execute("SELECT count(*) FROM messages").fetchone() == (2,)
            finally:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()

    with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro", uri=True)) as reader:
        assert reader.execute("SELECT count(*) FROM messages").fetchone() == (0,)
        assert reader.execute("SELECT count(*) FROM generations").fetchone() == (0,)
        assert reader.execute("SELECT reset_id, epoch, messages, generations FROM reset_receipts").fetchall() == [
            ("real-brain", 1, 2, 1)
        ]
    assert provider.read_bytes() == provider_bytes

    result = json.loads(gateway.stdout)
    assert result["record"]["resetId"] == "real-brain"
    if busy:
        assert result["result"] == {"ok": False, "code": "RESET_BRAIN_OR_PREFLIGHT_FAILED", "purged": None}
        assert result["record"]["phase"] == "purging"
        assert result["record"]["purged"] is None
        assert result["phases"] == []
        assert result["canFinalize"] is False
    else:
        assert result["result"]["ok"] is True
        assert result["result"]["code"] == "RESET_RESTART_PENDING"
        assert result["record"]["phase"] == "restart_pending"
        assert result["record"]["memory"] == {
            "resetId": "real-brain", "epoch": 1, "cleared": {"messages": 2, "generations": 1},
            "providers": {"policy": "preserve", "reset": False}, "checkpoint": {"busy": False},
        }
        assert result["phases"] == ["closing", "wiping"]
        assert result["canFinalize"] is True
