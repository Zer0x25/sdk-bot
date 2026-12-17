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
from persona_guard import (
    GuardInputError,
    validate_event_id,
    validate_events_query,
)
from persona_memory import WikiError
from persona_profiles import PersonaProfileError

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


def create_persona_router(get_store, guard_ops=None, memory_ops=None, profile_ops=None) -> APIRouter:
    router = APIRouter()
    guard_ops = guard_ops or {}
    memory_ops = memory_ops or {}
    profile_ops = profile_ops or {}

    def _store():
        return get_store()

    def _guard_operation(name: str):
        operation = guard_ops.get(name)
        if operation is None:
            raise HTTPException(status_code=503, detail={"code": "PERSONA_GUARD_UNAVAILABLE"})
        return operation

    def _memory_operation(name: str):
        operation = memory_ops.get(name)
        if operation is None:
            raise HTTPException(status_code=503, detail={"code": "PERSONA_MEMORY_UNAVAILABLE"})
        return operation

    def _wiki_error(error: WikiError) -> HTTPException:
        detail = {"code": error.code, **error.extra}
        if error.fields:
            detail["fields"] = error.fields
        return HTTPException(status_code=error.status, detail=detail)

    def _profile_operation(name: str):
        operation = profile_ops.get(name)
        if operation is None:
            raise HTTPException(status_code=503, detail={"code": "PERSONA_PROFILE_UNAVAILABLE"})
        return operation

    def _profile_error(error: PersonaProfileError) -> HTTPException:
        detail = {"code": error.code}
        if error.fields:
            detail["fields"] = error.fields
        if error.current is not None:
            detail["currentVersion"] = error.current
        return HTTPException(status_code=error.status, detail=detail)

    def _query_params(request: Request, allowed: tuple[str, ...]) -> dict[str, str]:
        pairs = request.query_params.multi_items()
        keys = [key for key, _value in pairs]
        if any(key not in allowed for key in keys) or len(keys) != len(set(keys)):
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "query", "reason": "Parámetro no permitido o duplicado."}],
            })
        return {key: value for key, value in pairs}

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

    def _guard_input_error(error: GuardInputError) -> HTTPException:
        fields = error.fields or [{"field": "body", "reason": "Solicitud inválida."}]
        return HTTPException(status_code=422, detail={"code": error.code, "fields": fields})

    @router.post("/persona/guard/test")
    async def test_persona_guard(request: Request):
        _context(request)
        operation = _guard_operation("test")
        body = await _body(request)
        try:
            result = await operation(body)
        except GuardInputError as error:
            raise _guard_input_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None
        return result

    @router.get("/persona/guard/events")
    def list_persona_guard_events(request: Request):
        _context(request)
        operation = _guard_operation("events")
        pairs = request.query_params.multi_items()
        keys = [key for key, _value in pairs]
        if any(key not in ("limit", "cursor") for key in keys) or len(keys) != len(set(keys)):
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "query", "reason": "Parámetro no permitido o duplicado."}],
            })
        try:
            limit, cursor = validate_events_query(
                request.query_params.get("limit"), request.query_params.get("cursor")
            )
            return operation(limit, cursor)
        except GuardInputError as error:
            raise _guard_input_error(error) from None
        except ValueError:
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_CURSOR",
                "fields": [{"field": "cursor", "reason": "Cursor inválido."}],
            }) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.patch("/persona/guard/events/{event_id}")
    async def update_persona_guard_event(request: Request, event_id: str):
        actor, request_id = _context(request)
        operation = _guard_operation("mark_false_positive")
        body = await _body(request)
        try:
            validated_id = validate_event_id(event_id)
            result = operation(validated_id, body, actor, request_id)
        except GuardInputError as error:
            raise _guard_input_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None
        if result is None:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND"})
        return result

    @router.get("/persona/stats")
    def get_persona_stats(request: Request):
        _context(request)
        operation = _guard_operation("stats")
        try:
            return operation()
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/analytics")
    def get_persona_analytics(request: Request):
        _context(request)
        operation = _guard_operation("analytics")
        params = _query_params(request, ("days",))
        raw_days = params.get("days", "30")
        if not raw_days.isdigit():
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "days", "reason": "Periodo inválido."}],
            })
        days = int(raw_days)
        if not 1 <= days <= 90:
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "days", "reason": "Periodo fuera de rango (1-90)."}],
            })
        try:
            return operation(days)
        except ValueError:
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "days", "reason": "Periodo inválido."}],
            }) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/profiles")
    def list_persona_profiles(request: Request):
        _context(request)
        operation = _profile_operation("profiles_list")
        try:
            return operation()
        except PersonaProfileError as error:
            raise _profile_error(error) from None

    @router.put("/persona/profiles/{profile_key}/sidecar")
    async def put_persona_profile_sidecar(request: Request, profile_key: str):
        actor, request_id = _context(request)
        operation = _profile_operation("sidecar_put")
        body = await _body(request)
        try:
            return operation(profile_key, body, actor, request_id)
        except PersonaProfileError as error:
            raise _profile_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/profiles/{profile_key}/sidecar/rollback")
    async def rollback_persona_profile_sidecar(request: Request, profile_key: str):
        actor, request_id = _context(request)
        operation = _profile_operation("sidecar_rollback")
        body = await _body(request)
        try:
            return operation(profile_key, body, actor, request_id)
        except PersonaProfileError as error:
            raise _profile_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/contact-overrides")
    def list_persona_contact_overrides(request: Request):
        _context(request)
        operation = _profile_operation("overrides_list")
        try:
            return operation()
        except PersonaProfileError as error:
            raise _profile_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/contact-overrides/audit")
    def list_persona_contact_overrides_audit(request: Request):
        _context(request)
        operation = _profile_operation("overrides_audit")
        try:
            return operation()
        except PersonaProfileError as error:
            raise _profile_error(error) from None

    @router.put("/persona/contact-overrides/{contact_id}")
    async def put_persona_contact_override(request: Request, contact_id: str):
        actor, request_id = _context(request)
        operation = _profile_operation("override_put")
        body = await _body(request)
        try:
            return operation(contact_id, body, actor, request_id)
        except PersonaProfileError as error:
            raise _profile_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.delete("/persona/contact-overrides/{contact_id}")
    async def delete_persona_contact_override(request: Request, contact_id: str):
        actor, request_id = _context(request)
        operation = _profile_operation("override_delete")
        body = await _body(request)
        try:
            return operation(contact_id, body, actor, request_id)
        except PersonaProfileError as error:
            raise _profile_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/wiki/general")
    def list_general_wiki(request: Request):
        _context(request)
        operation = _memory_operation("facts_list")
        params = _query_params(request, ("accountId", "status"))
        if not params.get("accountId"):
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "accountId", "reason": "Campo obligatorio."}],
            })
        try:
            return operation(params["accountId"], params.get("status", "all"))
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/wiki/general")
    async def create_general_wiki_fact(request: Request):
        actor, request_id = _context(request)
        operation = _memory_operation("fact_create")
        body = await _body(request)
        try:
            return operation(body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/wiki/general/{fact_id}/retract")
    async def retract_general_wiki_fact(request: Request, fact_id: str):
        actor, request_id = _context(request)
        operation = _memory_operation("fact_retract")
        body = await _body(request)
        try:
            return operation(fact_id, body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/wiki/general/proposals")
    def list_general_wiki_proposals(request: Request):
        _context(request)
        operation = _memory_operation("proposals_list")
        params = _query_params(request, ("accountId", "status"))
        if not params.get("accountId"):
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "accountId", "reason": "Campo obligatorio."}],
            })
        try:
            return operation(params["accountId"], params.get("status", "pending_review"))
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/wiki/general/proposals")
    async def create_general_wiki_proposal(request: Request):
        actor, request_id = _context(request)
        operation = _memory_operation("proposal_create")
        body = await _body(request)
        try:
            return operation(body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/wiki/general/proposals/{proposal_id}/approve")
    async def approve_general_wiki_proposal(request: Request, proposal_id: str):
        actor, request_id = _context(request)
        operation = _memory_operation("proposal_approve")
        body = await _body(request)
        try:
            return operation(proposal_id, body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/wiki/general/proposals/{proposal_id}/reject")
    async def reject_general_wiki_proposal(request: Request, proposal_id: str):
        actor, request_id = _context(request)
        operation = _memory_operation("proposal_reject")
        body = await _body(request)
        try:
            return operation(proposal_id, body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.post("/persona/curation/run")
    async def run_curation_endpoint(request: Request):
        actor, request_id = _context(request)
        operation = _memory_operation("curation_run")
        body = await _body(request)
        try:
            return operation(body, actor, request_id)
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    @router.get("/persona/curation/runs")
    def list_curation_runs_endpoint(request: Request):
        _context(request)
        operation = _memory_operation("curation_runs")
        params = _query_params(request, ("limit",))
        raw_limit = params.get("limit", "20")
        if not raw_limit.isdigit():
            raise HTTPException(status_code=422, detail={
                "code": "INVALID_QUERY",
                "fields": [{"field": "limit", "reason": "Límite inválido."}],
            })
        try:
            return operation(int(raw_limit))
        except WikiError as error:
            raise _wiki_error(error) from None
        except PersonaPolicyError as error:
            raise _error(error) from None

    return router
