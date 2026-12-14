"""Regresion BUG-103: el camino real de decodificacion de faster-whisper.

faster-whisper 1.2.1 abre el audio con ``av.open(..., metadata_errors="ignore")``
y av >=19 elimino ese kwarg: toda transcripcion en vivo fallaba aunque el
contrato HTTP (sin modelo) pasaba. Este test ejerce ``decode_audio`` de verdad
sobre un wav generado, sin descargar el modelo whisper.
"""
from __future__ import annotations

import math
import struct
import wave


def _tone_wav(path):
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(16000)
        frames = b"".join(
            struct.pack("<h", int(8000 * math.sin(2 * math.pi * 440 * i / 16000)))
            for i in range(16000 // 2)
        )
        out.writeframes(frames)


def test_decode_audio_with_pinned_av(tmp_path):
    from faster_whisper.audio import decode_audio

    wav = tmp_path / "tone.wav"
    _tone_wav(wav)
    samples = decode_audio(str(wav))
    assert len(samples) > 0
