import asyncio
import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from httpx2 import ASGITransport, AsyncClient

import main
import memory


@pytest.fixture
def database(tmp_path, monkeypatch):
    if memory._conn is not None:
        memory._conn.close()
    memory._conn = None
    monkeypatch.setattr(memory, "DB_PATH", str(tmp_path / "memory.db"))
    monkeypatch.setattr(memory, "_writes_since_global_sweep", 0)
    monkeypatch.setattr(memory, "_generation_checkpoint_pending", False)
    monkeypatch.setattr(memory, "_last_generation_compaction_at", 0.0)
    yield tmp_path
    if memory._conn is not None:
        memory._conn.close()
    memory._conn = None


def test_endpoint_requires_key_enablement_and_explicit_preserve_policy(database, monkeypatch):
    providers = database / "ai_providers.json"
    providers.write_text("fixture", encoding="utf-8")
    monkeypatch.setattr(main.AI_STORE, "path", providers)
    monkeypatch.setattr(main, "BRAIN_API_KEY", "")
    monkeypatch.delenv("BRAIN_RESET_STATE_ENABLED", raising=False)
    memory.append_exchange("bot", "user", "before", "reply")
    memory.save_generation("draft", "fp", "1", "before", "fixture")
    body = {"resetId": "example", "providers": "preserve"}
    headers = {"X-API-Key": "fixture"}
    with TestClient(main.app) as client:
        assert client.post("/reset-state", json=body).json()["detail"]["code"] == "BRAIN_ADMIN_KEY_REQUIRED"
        monkeypatch.setattr(main, "BRAIN_API_KEY", "fixture")
        assert client.post("/reset-state", json=body).status_code == 401
        disabled = client.post("/reset-state", json=body, headers=headers)
        assert disabled.status_code == 503
        assert disabled.json()["detail"]["code"] == "BRAIN_RESET_STATE_DISABLED"
        monkeypatch.setenv("BRAIN_RESET_STATE_ENABLED", "1")
        for invalid in ({**body, "providers": "purge"}, {"resetId": "example"}, {**body, "resetId": "invalid.id"}):
            assert client.post("/reset-state", json=invalid, headers=headers).status_code == 422
        assert memory.current_reset_epoch() == 0
        assert len(memory.get_history("bot", "user")) == 2
        response = client.post("/reset-state", json=body, headers=headers)
    assert response.status_code == 200
    receipt = response.json()
    assert receipt["resetId"] == "example"
    assert receipt["epoch"] == 1
    assert receipt["cleared"] == {"messages": 2, "generations": 1}
    assert receipt["providers"] == {"policy": "preserve", "reset": False}
    assert receipt["checkpoint"]["busy"] is False
    assert memory.get_history("bot", "user") == []
    assert memory.get_generation("draft") is None
    assert providers.read_text(encoding="utf-8") == "fixture"


def test_old_id_survives_restart_and_replay_after_another_reset(database, monkeypatch):
    database_file = database / "memory.db"
    last_year = time.time() - 60 * 60 * 24 * 365
    with monkeypatch.context() as patch:
        patch.setattr(memory.time, "time", lambda: last_year)
        memory.append_exchange("bot", "user", "first", "reply")
        inode = database_file.stat().st_ino
        first = memory.reset_state("first")
        later = memory.reset_state("later")
    assert later["epoch"] == first["epoch"] + 1
    memory.append_exchange("bot", "user", "new", "reply", epoch=later["epoch"])
    memory.save_generation("draft", "fp", "1", "new draft", "fixture", epoch=later["epoch"])
    memory._conn.close()
    memory._conn = None

    env = {**os.environ, "BRAIN_MEMORY_DB": str(database_file)}
    process = subprocess.run(
        [sys.executable, "-c", "import json,memory; print(json.dumps(memory.reset_state('first')))"],
        cwd=Path(memory.__file__).resolve().parent, env=env, capture_output=True, timeout=15, check=True,
    )
    replay = json.loads(process.stdout)
    assert {field: replay[field] for field in ("resetId", "epoch", "cleared", "providers")} == {
        field: first[field] for field in ("resetId", "epoch", "cleared", "providers")
    }
    assert memory.current_reset_epoch() == later["epoch"]
    assert memory.get_history("bot", "user")[0]["content"] == "new"
    assert memory.get_generation("draft")["response"] == "new draft"
    assert database_file.stat().st_ino == inode


def test_existing_database_gains_epoch_and_receipts_without_losing_data(database):
    memory.append_exchange("bot", "user", "legacy", "reply")
    memory.save_generation("draft", "fp", "1", "legacy", "fixture")
    conn = memory._connect()
    conn.executescript("DROP TABLE reset_receipts; DROP TABLE reset_epoch;")
    conn.close()
    memory._conn = None

    assert memory.current_reset_epoch() == 0
    assert memory.get_history("bot", "user")[0]["content"] == "legacy"
    assert memory.get_generation("draft")["response"] == "legacy"
    assert memory.reset_state("first")["cleared"] == {"messages": 2, "generations": 1}


def test_failed_receipt_insert_rolls_back_both_stores_and_epoch(database):
    memory.append_exchange("bot", "user", "before", "reply")
    memory.save_generation("draft", "fp", "1", "before", "fixture")
    conn = memory._connect()
    conn.execute(
        "CREATE TRIGGER reject_receipt BEFORE INSERT ON reset_receipts "
        "BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END"
    )
    with pytest.raises(sqlite3.IntegrityError, match="injected receipt failure"):
        memory.reset_state("failure")
    assert not conn.in_transaction
    assert memory.current_reset_epoch() == 0
    assert len(memory.get_history("bot", "user")) == 2
    assert memory.get_generation("draft")["response"] == "before"
    assert conn.execute("SELECT count(*) FROM reset_receipts").fetchone()[0] == 0
    assert conn.execute("PRAGMA synchronous").fetchone()[0] == 1
    conn.execute("DROP TRIGGER reject_receipt")
    assert memory.reset_state("failure")["cleared"] == {"messages": 2, "generations": 1}


def test_checkpoint_failure_after_commit_can_retry_without_repurging(database, monkeypatch):
    memory.append_exchange("bot", "user", "before", "reply")
    with monkeypatch.context() as patch:
        def fail_checkpoint(conn):
            assert not conn.in_transaction
            assert conn.execute("PRAGMA synchronous").fetchone()[0] == 2
            raise sqlite3.OperationalError("injected checkpoint failure")

        patch.setattr(memory, "_checkpoint_wal", fail_checkpoint)
        with pytest.raises(sqlite3.OperationalError, match="injected checkpoint failure"):
            memory.reset_state("committed")
    assert memory.current_reset_epoch() == 1
    memory.append_exchange("bot", "user", "new", "reply", epoch=1)
    assert memory.reset_state("committed")["cleared"]["messages"] == 2
    assert memory.get_history("bot", "user")[0]["content"] == "new"


def test_busy_checkpoint_reports_busy_and_keeps_receipt(database):
    memory.append_exchange("bot", "user", "before", "reply")
    memory._connect().execute("PRAGMA busy_timeout = 25")
    reader = sqlite3.connect(memory.DB_PATH)
    try:
        reader.execute("BEGIN")
        assert reader.execute("SELECT count(*) FROM messages").fetchone()[0] == 2
        result = memory.reset_state("busy")
        assert result["checkpoint"]["busy"] is True
        assert Path(memory.DB_PATH + "-wal").exists()
    finally:
        reader.close()
    replay = memory.reset_state("busy")
    assert replay["epoch"] == result["epoch"] == 1
    assert replay["checkpoint"]["busy"] is False
    assert memory.get_history("bot", "user") == []


@pytest.mark.parametrize("route", ["/chat", "/generate-reply"])
def test_inflight_provider_cannot_write_after_reset(database, monkeypatch, route):
    async def scenario():
        entered = asyncio.Event()
        release = asyncio.Event()

        async def provider(**_kwargs):
            entered.set()
            await release.wait()
            return "late", "fixture", []

        monkeypatch.setattr(main, "BRAIN_API_KEY", "fixture")
        monkeypatch.setenv("BRAIN_RESET_STATE_ENABLED", "1")
        monkeypatch.setattr(main, "RATE_LIMIT_ENABLED", False)
        monkeypatch.setattr(main, "generate_ai_response", provider)
        transport = ASGITransport(app=main.app)
        async with AsyncClient(transport=transport, base_url="http://brain.test",
                               headers={"X-API-Key": "fixture"}) as client:
            body = {"user_id": "user", "message": "before"}
            if route == "/generate-reply":
                body.update(generation_id="pending", conversation_id="room", context_version="1",
                            through_message_id="last", context=[])
            request = asyncio.create_task(client.post(route, json=body))
            try:
                await asyncio.wait_for(entered.wait(), timeout=5)
                reset = await client.post("/reset-state", json={"resetId": "fence", "providers": "preserve"})
                assert reset.status_code == 200
            finally:
                release.set()
                response = await request
            assert response.status_code == 409
            assert response.json()["detail"] == "RESET_EPOCH_CHANGED"
        assert memory.get_history("single", "user") == []
        assert memory.get_generation("pending") is None

    asyncio.run(scenario())


def test_stale_generation_and_clear_cannot_modify_new_epoch(database):
    old = memory.current_reset_epoch()
    new = memory.reset_state("fence")["epoch"]
    memory.append_exchange("bot", "user", "new", "reply", epoch=new)
    memory.save_generation("new", "fp", "1", "new", "fixture", epoch=new)
    conn = memory._connect()
    conn.execute("UPDATE generations SET created_at = 0 WHERE generation_id = 'new'")
    conn.commit()
    for operation in (
        lambda: memory.get_history("bot", "user", epoch=old),
        lambda: memory.clear_history("bot", "user", epoch=old),
        lambda: memory.get_generation("new", epoch=old),
        lambda: memory.ensure_generation_capacity(epoch=old),
        lambda: memory.save_generation("old", "fp", "1", "old", "fixture", epoch=old),
        lambda: memory.invalidate_generation("new", "1", epoch=old),
    ):
        with pytest.raises(memory.ResetEpochChanged):
            operation()
        row = conn.execute("SELECT status, response FROM generations WHERE generation_id = 'new'").fetchone()
        assert tuple(row) == ("generated", "new")
    assert memory.get_history("bot", "user")[0]["content"] == "new"


def test_concurrent_processes_share_one_receipt(database):
    memory.append_exchange("bot", "user", "before", "reply")
    args = [sys.executable, "-c", "import json,memory; print(json.dumps(memory.reset_state('concurrent')))"]
    options = {"env": {**os.environ, "BRAIN_MEMORY_DB": memory.DB_PATH},
               "cwd": Path(memory.__file__).resolve().parent, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
    with subprocess.Popen(args, **options) as first, subprocess.Popen(args, **options) as second:
        try:
            results = [child.communicate(timeout=15) for child in (first, second)]
        finally:
            for child in (first, second):
                if child.poll() is None:
                    child.kill()
    for child, (_, stderr) in zip((first, second), results, strict=True):
        assert child.returncode == 0, stderr
    receipts = [json.loads(stdout) for stdout, _ in results]
    for receipt in receipts:
        assert receipt["resetId"] == "concurrent"
        assert receipt["epoch"] == 1
        assert receipt["cleared"] == {"messages": 2, "generations": 0}
        # A concurrent checkpoint may be busy. The committed receipt stays valid.
        assert isinstance(receipt["checkpoint"]["busy"], bool)
    assert memory.current_reset_epoch() == 1
