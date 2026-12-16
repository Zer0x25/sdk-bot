"""Compatibility facade for the provider registry.

The actual routing, snapshot and adapters live in provider_registry.py. This
module keeps the historical import surface used by main.py and older tests.
"""

from contextlib import suppress

from logging_setup import make_logger
from provider_registry import generate_ai_response as _generate_response

log = make_logger("brain.ai")


def safe_log(msg: str):
    # Logging nunca debe tumbar al llamante.
    with suppress(Exception):
        log.info(msg)


async def generate_ai_response(system_instruction: str, message: str, memory_history: list, user_id: str,
                               audio: dict | None = None, *, max_output_tokens: int | None = None,
                               deadline_ms_override: int | None = None):
    return await _generate_response(system_instruction, message, memory_history, user_id, audio=audio,
                                    max_output_tokens=max_output_tokens,
                                    deadline_ms_override=deadline_ms_override)
