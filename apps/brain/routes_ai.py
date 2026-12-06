"""AI provider/routing HTTP routes for the Brain API.

Extracted from main.py into an APIRouter. The store instances are injected so
the router has no module-level state; the wire contract is unchanged.
"""
import asyncio
import json
import os
import secrets
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request

from config import BRAIN_API_KEY, BRAIN_HOST
from provider_registry import (
    DISCOVERY_TOTAL_TIMEOUT_SECONDS,
    clear_models_cache,
    discover_models,
    probe_audio,
    test_provider,
)
from provider_registry import (
    public_config as ai_public_config,
)
from provider_store import (
    ProviderConfigError,
    ProviderInUse,
    VersionConflict,
    normalize_provider_input,
)

MAX_AI_BODY_BYTES = 65_536


def create_ai_router(ai_store_getter, audio_store_getter) -> APIRouter:
    def _ai():
        return ai_store_getter()

    def _audio():
        return audio_store_getter()
    router = APIRouter()

    def _ai_context(request: Request) -> tuple[str, str]:
        production = os.getenv("NODE_ENV") == "production"
        non_loopback = BRAIN_HOST not in ("127.0.0.1", "::1", "localhost")
        if (production or non_loopback) and not BRAIN_API_KEY:
            raise HTTPException(status_code=503, detail={"code": "BRAIN_ADMIN_KEY_REQUIRED"})
        actor = request.headers.get("x-admin-actor", "brain-admin")[:128]
        request_id = request.headers.get("x-request-id", "")[:128] or secrets.token_hex(8)
        return actor, request_id

    async def _ai_body(request: Request) -> dict:
        raw = await request.body()
        if len(raw) > MAX_AI_BODY_BYTES:
            raise HTTPException(status_code=422, detail={"code": "BODY_TOO_LARGE"})
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as error:
            raise HTTPException(status_code=422, detail={"code": "INVALID_JSON"}) from error
        if not isinstance(value, dict):
            raise HTTPException(status_code=422, detail={"code": "INVALID_BODY"})
        return value

    def _ai_http_error(error: ProviderConfigError) -> HTTPException:
        if isinstance(error, VersionConflict):
            return HTTPException(status_code=409, detail={"code": "VERSION_CONFLICT", "currentVersion": error.current})
        if isinstance(error, ProviderInUse):
            return HTTPException(status_code=409, detail={"code": "PROVIDER_IN_USE"})
        code = str(error)
        if code == "CONFIG_CORRUPT":
            return HTTPException(status_code=503, detail={"code": "AI_CONFIG_UNAVAILABLE"})
        return HTTPException(status_code=422, detail={"code": code})

    def _ai_provider_or_404(provider_id: str) -> dict:
        provider = _ai().data()["providers"]
        found = next((item for item in provider if item["id"] == provider_id), None)
        if found is None:
            raise HTTPException(status_code=404, detail={"code": "UNKNOWN_PROVIDER"})
        return found

    def _ai_pagination(request: Request) -> tuple[str, int, int]:
        query = request.query_params.get("query", "")[:128]
        try:
            offset = max(0, int(request.query_params.get("offset", "0")))
            limit = min(50, max(1, int(request.query_params.get("limit", "50"))))
        except ValueError as error:
            raise HTTPException(status_code=422, detail={"code": "INVALID_PAGE"}) from error
        return query, offset, limit

    def _ai_body_pagination(body: dict) -> tuple[str, int, int]:
        query = body.get("query", "")
        offset = body.get("offset", 0)
        limit = body.get("limit", 50)
        if (not isinstance(query, str) or len(query) > 128
                or isinstance(offset, bool) or not isinstance(offset, int) or offset < 0
                or isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 50):
            raise HTTPException(status_code=422, detail={"code": "INVALID_PAGE"})
        return query, offset, limit

    def _ai_models_failure(offset: int, code: str) -> dict:
        return {
            "items": [], "total": 0, "offset": offset, "nextOffset": None,
            "cachedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "cached": False, "available": False, "code": code,
        }

    @router.get("/ai/config")
    def ai_get_config(request: Request):
        _ai_context(request)
        try:
            return ai_public_config(_ai())
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.post("/ai/providers")
    async def ai_create_provider(request: Request):
        actor, request_id = _ai_context(request)
        body = await _ai_body(request)
        raw = body.get("provider") if isinstance(body.get("provider"), dict) else body
        try:
            return _ai().create_provider(raw, actor, request_id)
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.patch("/ai/providers/{provider_id}")
    async def ai_update_provider(provider_id: str, request: Request):
        actor, request_id = _ai_context(request)
        body = await _ai_body(request)
        expected = body.get("expectedVersion")
        if not isinstance(expected, int) or isinstance(expected, bool):
            raise HTTPException(status_code=422, detail={"code": "INVALID_VERSION"})
        raw = body.get("provider") if isinstance(body.get("provider"), dict) else body
        try:
            return _ai().update_provider(provider_id, raw, expected, actor, request_id)
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.delete("/ai/providers/{provider_id}")
    def ai_delete_provider(provider_id: str, request: Request):
        actor, request_id = _ai_context(request)
        try:
            expected = int(request.query_params.get("expectedVersion", ""))
        except ValueError as error:
            raise HTTPException(status_code=422, detail={"code": "INVALID_VERSION"}) from error
        try:
            return _ai().delete_provider(provider_id, expected, actor, request_id)
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.put("/ai/routing")
    async def ai_set_routing(request: Request):
        actor, request_id = _ai_context(request)
        body = await _ai_body(request)
        expected = body.get("expectedVersion")
        if not isinstance(expected, int) or isinstance(expected, bool):
            raise HTTPException(status_code=422, detail={"code": "INVALID_VERSION"})
        try:
            return _ai().set_routing(body.get("cascade"), expected, actor, request_id)
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.get("/ai/providers/{provider_id}/models")
    async def ai_provider_models(provider_id: str, request: Request):
        _ai_context(request)
        provider = _ai_provider_or_404(provider_id)
        query, offset, limit = _ai_pagination(request)
        try:
            return await asyncio.wait_for(
                asyncio.to_thread(discover_models, provider, query, offset, limit),
                timeout=DISCOVERY_TOTAL_TIMEOUT_SECONDS + 0.5,
            )
        except TimeoutError:
            return _ai_models_failure(offset, "DISCOVERY_TIMEOUT")
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.post("/ai/providers/{provider_id}/models/refresh")
    async def ai_provider_models_refresh(provider_id: str, request: Request):
        _ai_context(request)
        provider = _ai_provider_or_404(provider_id)
        clear_models_cache(provider_id)
        query, offset, limit = _ai_pagination(request)
        try:
            return await asyncio.wait_for(
                asyncio.to_thread(discover_models, provider, query, offset, limit),
                timeout=DISCOVERY_TOTAL_TIMEOUT_SECONDS + 0.5,
            )
        except TimeoutError:
            return _ai_models_failure(offset, "DISCOVERY_TIMEOUT")
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.post("/ai/provider-test")
    async def ai_provider_test(request: Request):
        _ai_context(request)
        body = await _ai_body(request)
        mode = body.get("mode")
        if mode not in ("models", "generation"):
            raise HTTPException(status_code=422, detail={"code": "INVALID_TEST_MODE"})
        draft = body.get("provider")
        existing = None
        try:
            query, offset, limit = _ai_body_pagination(body) if mode == "models" else ("", 0, 50)
            if isinstance(draft, dict):
                base = _ai().data()["providers"]
                existing = next((item for item in base if item["id"] == draft.get("id")), None)
                provider = normalize_provider_input(draft, existing, require_models=(mode != "models"),
                                                    resolve_url=(mode != "models"))
            else:
                provider = _ai_provider_or_404(str(body.get("providerId", "")))
            if mode == "models":
                try:
                    return await asyncio.wait_for(
                        test_provider(provider, mode, _ai(), query, offset, limit),
                        timeout=DISCOVERY_TOTAL_TIMEOUT_SECONDS + 0.5,
                    )
                except TimeoutError:
                    failure = _ai_models_failure(offset, "DISCOVERY_TIMEOUT")
                    return {"ok": False, "code": failure["code"], "models": [], "total": 0,
                            "offset": offset, "nextOffset": None, "cached": False,
                            "available": False, "message": "Provider discovery exceeded its deadline."}
            result = await test_provider(provider, mode, _ai())
            if existing is not None:
                # Only a saved provider/model gets a durable badge; drafts never mutate.
                _ai().record_verification(provider["id"], provider["modelIds"][0],
                                             result["ok"], result.get("code"))
            return result
        except ProviderConfigError as error:
            raise _ai_http_error(error) from None

    @router.get("/ai/audit")
    def ai_audit(request: Request):
        _ai_context(request)
        return {"items": _ai().audit()}

    @router.get("/ai/audio-capabilities")
    def ai_audio_capabilities(request: Request):
        _ai_context(request)
        return {"items": _audio().all()}

    @router.post("/ai/providers/{provider_id}/audio-probe")
    async def ai_audio_probe(provider_id: str, request: Request):
        _ai_context(request)
        provider = _ai_provider_or_404(provider_id)
        body = await _ai_body(request)
        model_id = body.get("modelId")
        if not isinstance(model_id, str) or not model_id or len(model_id) > 256:
            raise HTTPException(status_code=422, detail={"code": "INVALID_MODEL"})
        if model_id not in provider["modelIds"]:
            raise HTTPException(status_code=422, detail={"code": "UNKNOWN_MODEL"})
        try:
            result = await asyncio.wait_for(
                probe_audio(provider, model_id),
                timeout=DISCOVERY_TOTAL_TIMEOUT_SECONDS + 0.5,
            )
        except TimeoutError:
            result = {"status": "error", "code": "PROVIDER_TIMEOUT"}
        status = result["status"]
        code = result.get("code")
        if status in ("verified", "unsupported"):
            entry = _audio().record(provider_id, model_id, status, code)
        else:
            # Inconclusive probe: do not overwrite a prior verified/unsupported mark.
            existing = _audio().get(provider_id, model_id)
            entry = existing or {
                "providerId": provider_id, "modelId": model_id,
                "status": "unproven",
                "checkedAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                "code": code,
            }
        return {
            "providerId": entry["providerId"], "modelId": entry["modelId"],
            "status": entry["status"], "checkedAt": entry["checkedAt"], "code": entry["code"],
        }

    return router