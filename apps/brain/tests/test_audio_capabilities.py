"""Persistencia privada y atómica de capacidades de audio por modelo."""

import json
import stat

import pytest

import audio_capabilities as cap
from audio_capabilities import AudioCapabilityError, AudioCapabilityStore


def test_absent_file_reads_empty_and_records_atomically(tmp_path):
    active = AudioCapabilityStore(tmp_path / "ai_audio_capabilities.json")
    assert active.all() == []
    assert active.get("p1", "m1") is None

    entry = active.record("p1", "m1", "verified", None)

    assert entry["status"] == "verified"
    assert entry["providerId"] == "p1"
    assert entry["modelId"] == "m1"
    assert entry["checkedAt"]
    path = active.path
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert json.loads(path.read_text(encoding="utf-8"))["entries"][0]["modelId"] == "m1"


def test_record_replaces_the_same_model_and_keeps_others(tmp_path):
    active = AudioCapabilityStore(tmp_path / "caps.json")
    active.record("p1", "m1", "error", "PROVIDER_TIMEOUT")
    active.record("p1", "m2", "unsupported", "HTTP_400_REQUEST_REJECTED")
    active.record("p1", "m1", "verified", None)

    entries = active.all()
    assert len(entries) == 2
    m1 = active.get("p1", "m1")
    assert m1["status"] == "verified"
    assert m1["code"] is None
    assert active.get("p1", "m2")["status"] == "unsupported"


def test_restart_sees_persisted_entries(tmp_path):
    path = tmp_path / "caps.json"
    AudioCapabilityStore(path).record("p2", "model-x", "verified", None)
    reopened = AudioCapabilityStore(path)
    assert reopened.get("p2", "model-x")["status"] == "verified"


def test_corrupt_file_fails_closed(tmp_path):
    path = tmp_path / "caps.json"
    path.write_text("{not json", encoding="utf-8")
    with pytest.raises(AudioCapabilityError, match="AUDIO_CAPABILITIES_CORRUPT"):
        AudioCapabilityStore(path).all()


def test_invalid_status_is_rejected(tmp_path):
    active = AudioCapabilityStore(tmp_path / "caps.json")
    with pytest.raises(AudioCapabilityError, match="INVALID_AUDIO_STATUS"):
        active.record("p1", "m1", "maybe", None)


def test_path_environment_override(monkeypatch, tmp_path):
    monkeypatch.setenv("BRAIN_AUDIO_CAPABILITIES_PATH", str(tmp_path / "custom.json"))
    assert AudioCapabilityStore().path == tmp_path / "custom.json"
    monkeypatch.delenv("BRAIN_AUDIO_CAPABILITIES_PATH")
    assert AudioCapabilityStore().path.name == "ai_audio_capabilities.json"


def test_entries_are_bounded(tmp_path):
    active = AudioCapabilityStore(tmp_path / "caps.json")
    for index in range(cap.MAX_ENTRIES + 50):
        active.record("p1", f"m{index}", "verified", None)
    assert len(active.all()) == cap.MAX_ENTRIES