"""Rutas internas de política de persona (P1).

El Gateway es la única frontera pública; el Brain exige la misma protección
administrativa que las rutas de proveedores (API key en producción o host no
loopback) y registra actor/requestId para la auditoría de la política.
"""

from __future__ import annotations

import json
import os
import secrets

from fastapi import APIRouter, HTTPException, Request

from config import BRAIN_API_KEY, BRAIN_HOST
from persona import (
    PersonaPolicyError,
    PersonaVersionConflict,
    presets,
)

MAX_BODY_BYTES = 65_536
_REASONS = {
    "INVALID_KEY": "La clave no es válida.",
    "UNKNOWN_KEY": "Clave desconocida.",
    "DUPLICATE_KEY": "La clave aparece más de una vez.",
    "INVALID_VALUE": "Valor inválido.",
    "VALUE_TOO_LOW": "Valor por debajo del mínimo.",
    "VALUE_TOO_HIGH": "Valor por encima del máximo.",
    "INVALID_INTEGER": "Debe ser un número entero.",
    "INVALID_ENUM": "La opción no está permitida.",
    "INVALID_RANGE": "El mínimo no puede superar el máximo.",
    "DOUBLE_CONSENT_REQUIRED": "El modo doble requiere consentimiento del dueño.",
    "DOUBLE_LEGAL_REVIEW_REQUIRED": "Esta divulgación en modo doble requiere revisión legal.",
}


def create_persona_router(get_store) -> APIRouter:
    router = APIRouter()

    def _store():
        return get_store()

    def _context(request: Request) -> tuple[str, str]:
        production = os.getenv("NODE_ENV") == "production"
        non_loopback = BRAIN_HOST not in ("127.0.0.1", "::1", "localhost")
        if (production or non_loopback) and not BRAIN_API_KEY:
            raise HTTPException(status_code=503, detail={"code": "BRAIN_ADMIN_KEY_REQUIRED"})
        actor = request.headers.get("x-admin-actor", "brain-admin")[:128] or "brain-admin"
        request_id = request.headers.get("x-request-id", "")[:128] or secrets.token_hex(8)
        return actor, request_id

    async def _body(request: Request) -> dict:
        raw = await request.body()
        if len(raw) > MAX_BODY_BYTES:
            raise HTTPException(status_code=422, detail={"code": "BODY_TOO_LARGE"})
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as error:
            raise HTTPException(status_code=422, detail={"code": "INVALID_JSON"}) from error
        if not isinstance(value, dict):
            raise HTTPException(status_code=422, detail={"code": "INVALID_BODY"})
        return value

    def _error(error: PersonaPolicyError) -> HTTPException:
        if isinstance(error, PersonaVersionConflict):
            return HTTPException(status_code=409, detail={
                "code": "VERSION_CONFLICT", "currentVersion": error.current,
            })
        code = str(error)
        if code == "PERSONA_CONFIG_CORRUPT":
            return HTTPException(status_code=503, detail={"code": "PERSONA_CONFIG_UNAVAILABLE"})
        reason = _REASONS.get(code, "Valor inválido.")
        fields = [{"field": field, "reason": reason} for field in error.fields]
        return HTTPException(status_code=422, detail={"code": code, "fields": fields})

    @router.get("/persona/policy")
    def get_persona_policy(request: Request):
        _context(request)
        try:
            return _store().public_policy()
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.patch("/persona/policy")
    async def patch_persona_policy(request: Request):
        actor, request_id = _context(request)
        body = await _body(request)
        try:
            return _store().patch(body, actor, request_id)
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/policy/context")
    def get_persona_context_policy(request: Request):
        _context(request)
        try:
            return _store().context_policy()
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/presets")
    def get_persona_presets(request: Request):
        _context(request)
        return {"items": presets()}

    @router.get("/persona/audit")
    def get_persona_audit(request: Request):
        _context(request)
        try:
            items = _store().audit()
        except PersonaPolicyError as error:
            raise _error(error) from None
        return {"items": items}

    return router
