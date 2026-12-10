"""Pydantic request/response schemas for the Brain HTTP API.

Extracted from main.py so the wire contract lives in one importable module.
Field names, aliases, bounds and validation are unchanged.
"""
import re
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

UUID_PATTERN = r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
TIMESTAMP_PATTERN = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$"
BOT_ID_PATTERN = r"^[A-Za-z0-9_.:-]+$"
CATEGORY_PATTERN = r"^[a-z][a-z0-9_.-]*$"
FACT_KEY_PATTERN = r"^[a-z][a-z0-9_.-]*$"
FACT_VALUE_KEY_PATTERN = r"^[A-Za-z0-9_.:-]+$"


class ChatRequest(BaseModel):
    user_id: str
    message: str
    bot_profile: str = "default"
    saved_name: str | None = None
    push_name: str | None = None
    user_name: str | None = None
    phone_number: str | None = None
    lid: str | None = None
    country: str | None = None
    language: str | None = None
    bio: str | None = None
    is_business: bool | None = None
    bot_id: str | None = None  # F4-P2: aislamiento de memoria por bot (default 'single')


class ResetMemoryRequest(BaseModel):
    user_id: str
    bot_id: str | None = None


class ContextMessage(BaseModel):
    role: Literal["user", "assistant"]
    author_kind: Literal["customer", "ai", "operator", "external_self", "system", "unknown"]
    content: str = Field(max_length=65536)


class AudioPart(BaseModel):
    data: str = Field(min_length=1, max_length=8_000_000)
    mime: str = Field(min_length=1, max_length=64)


class GenerateReplyRequest(ChatRequest):
    generation_id: str = Field(min_length=1, max_length=256)
    conversation_id: str = Field(min_length=1, max_length=128)
    context_version: str = Field(min_length=1, max_length=20, pattern=r"^[1-9][0-9]*$")
    through_message_id: str = Field(min_length=1, max_length=128)
    context: list[ContextMessage] = Field(max_length=500)
    audio: AudioPart | None = None
    # F11.4: alcance de memoria contextual (bot/cuenta + contacto canónico
    # UUID del archivo). Opcional: sin alcance válido el turno no usa memoria.
    memory_bot_id: str | None = Field(default=None, max_length=80)
    memory_contact_id: str | None = Field(default=None, max_length=36)


class AssistanceContextMessage(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    message_id: str = Field(alias="messageId", min_length=36, max_length=36, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    author_kind: Literal["customer", "ai", "operator"] = Field(alias="authorKind")
    content: str = Field(min_length=1, max_length=4000)


class ConversationSearchToolHit(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    message_id: str = Field(alias="messageId", min_length=36, max_length=36, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    occurred_at: str = Field(alias="occurredAt", min_length=20, max_length=40)
    author_kind: Literal["customer", "ai", "operator"] = Field(alias="authorKind")
    snippet: str = Field(min_length=1, max_length=512)


class ConversationSearchToolResult(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    tool_name: Literal["conversation.search_messages"] = Field(alias="toolName")
    invocation_key: str = Field(alias="invocationKey", min_length=64, max_length=64, pattern=r"^[a-f0-9]{64}$")
    snapshot: dict[str, str]
    hits: list[ConversationSearchToolHit] = Field(max_length=5)


class ConversationAssistRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")
    actor_id: str = Field(alias="actorId", min_length=36, max_length=36, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    conversation_id: str = Field(alias="conversationId", min_length=36, max_length=36, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    context_version: str = Field(alias="contextVersion", min_length=1, max_length=20, pattern=r"^[1-9][0-9]*$")
    through_message_id: str = Field(alias="throughMessageId", min_length=36, max_length=36, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    bot_profile: str = Field(default="default", alias="botProfile", min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_.-]+$")
    context: list[AssistanceContextMessage] = Field(max_length=40)
    phase: Literal["plan", "final"] = "plan"
    tool_results: list[ConversationSearchToolResult] = Field(default_factory=list, alias="toolResults", max_length=1)


class InvalidateGenerationRequest(BaseModel):
    generation_id: str = Field(min_length=1, max_length=256)
    context_version: str = Field(min_length=1, max_length=20, pattern=r"^[1-9][0-9]*$")


class ImportProfileRequest(BaseModel):
    key: str
    content: str


class ResetStateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resetId: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    providers: Literal["preserve"]


# ---------------------------------------------------------------------------
# Memoria contextual por contacto (F11.1)
#
# Capa 2 = resumen vivo reescribible; capa 3 = wiki de hechos con evidencia.
# Ambos son memoria derivada del Brain: la autoridad sobre lo que se dijo
# sigue siendo el archivo SQLite del Gateway (ADR-002, ADR-010).
# ---------------------------------------------------------------------------

BotId = Annotated[str, Field(min_length=1, max_length=80, pattern=BOT_ID_PATTERN)]
ContactId = Annotated[str, Field(min_length=36, max_length=36, pattern=UUID_PATTERN)]
ConversationId = Annotated[str, Field(min_length=36, max_length=36, pattern=UUID_PATTERN)]
MessageId = Annotated[str, Field(min_length=36, max_length=36, pattern=UUID_PATTERN)]
MemoryEpoch = Annotated[int, Field(ge=1)]
MemoryCategory = Annotated[str, Field(min_length=1, max_length=64, pattern=CATEGORY_PATTERN)]
MemoryFactKey = Annotated[str, Field(min_length=1, max_length=128, pattern=FACT_KEY_PATTERN)]
MemoryTimestamp = Annotated[str, Field(pattern=TIMESTAMP_PATTERN)]
MemoryFactValue = Annotated[
    dict[str, str | float | bool],
    Field(max_length=16),
]


def _validate_fact_value_keys(value: dict[str, str | float | bool]) -> dict[str, str | float | bool]:
    for key, item in value.items():
        if not re.fullmatch(FACT_VALUE_KEY_PATTERN, key):
            raise ValueError(f"invalid fact value key: {key}")
        if isinstance(item, str) and len(item.encode("utf-8")) > 1024:
            raise ValueError(f"fact value too long: {key}")
    return value


class MemorySourceMessage(BaseModel):
    """Mensaje canónico del archivo del Gateway usado como evidencia."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    message_id: MessageId = Field(alias="messageId")
    conversation_id: ConversationId = Field(alias="conversationId")
    occurred_at: MemoryTimestamp = Field(alias="occurredAt")
    author_kind: Literal["customer", "ai", "operator"] = Field(alias="authorKind")
    content: str = Field(min_length=1, max_length=4000)

    @field_validator("content")
    @classmethod
    def _bound_content_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 16000:
            raise ValueError("content exceeds UTF-8 budget")
        return value


class MemoryOpenTopic(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    conversation_id: ConversationId = Field(alias="conversationId")
    topic: str = Field(min_length=1, max_length=300)


class MemoryLiveSummary(BaseModel):
    """Capa 2: estado operativo breve y reescribible del contacto."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    state: str = Field(min_length=1, max_length=600)
    goals: list[str] = Field(default_factory=list, max_length=5)
    open_topics: list[MemoryOpenTopic] = Field(default_factory=list, alias="openTopics", max_length=5)
    agreements: list[str] = Field(default_factory=list, max_length=5)
    next_steps: list[str] = Field(default_factory=list, alias="nextSteps", max_length=5)
    pending_questions: list[str] = Field(default_factory=list, alias="pendingQuestions", max_length=5)
    preferences: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("state", "goals", "agreements", "next_steps", "pending_questions", "preferences")
    @classmethod
    def _bound_text(cls, value):
        values = value if isinstance(value, list) else [value]
        for item in values:
            if len(item.encode("utf-8")) > 1200:
                raise ValueError("live summary text exceeds UTF-8 budget")
        return value


class MemoryLiveAnchor(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    through_message_id: MessageId = Field(alias="throughMessageId")
    through_archive_seq: str = Field(alias="throughArchiveSeq", pattern=r"^(0|[1-9][0-9]*)$")
    revision: int = Field(ge=1)


class MemorySnapshot(BaseModel):
    """Capa 2 fijada para una generación; un cambio posterior no se mezcla."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    revision: int = Field(ge=1)
    anchor: MemoryLiveAnchor
    summary: MemoryLiveSummary
    updated_at: MemoryTimestamp = Field(alias="updatedAt")


class MemoryScopeState(BaseModel):
    """Frontera por contacto: impide reimportar mensajes anteriores a una limpieza."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    frontier_message_id: MessageId | None = Field(default=None, alias="frontierMessageId")
    frontier_archive_seq: str = Field(alias="frontierArchiveSeq", pattern=r"^(0|[1-9][0-9]*)$")
    frontier_at: MemoryTimestamp | None = Field(default=None, alias="frontierAt")
    updated_at: MemoryTimestamp = Field(alias="updatedAt")


class MemoryMaintenanceRequest(BaseModel):
    """Delta canónico y acotado que el Gateway envía al Brain."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    base_revision: int = Field(alias="baseRevision", ge=0)
    idempotency_key: str = Field(alias="idempotencyKey", min_length=16, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    messages: list[MemorySourceMessage] = Field(min_length=1, max_length=32)
    through_message_id: MessageId = Field(alias="throughMessageId")
    through_archive_seq: str = Field(alias="throughArchiveSeq", pattern=r"^(0|[1-9][0-9]*)$")

    @field_validator("idempotency_key")
    @classmethod
    def _bound_key(cls, value: str) -> str:
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", value):
            raise ValueError("invalid idempotency key")
        return value


class MemoryFact(BaseModel):
    """Hecho de la capa 3 con evidencia mínima y estado explícito."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    fact_id: MessageId = Field(alias="factId")
    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    category: MemoryCategory
    key: MemoryFactKey
    value: MemoryFactValue
    status: Literal["active", "superseded", "retracted"]
    valid_from: MemoryTimestamp | None = Field(default=None, alias="validFrom")
    valid_until: MemoryTimestamp | None = Field(default=None, alias="validUntil")
    confirmed_at: MemoryTimestamp = Field(alias="confirmedAt")
    origin: Literal["stated", "derived"]
    conversation_id: ConversationId = Field(alias="conversationId")
    evidence_status: Literal["available", "expired"] = Field(alias="evidenceStatus")
    sources: list[MemorySourceMessage] = Field(min_length=1, max_length=10)

    @field_validator("value")
    @classmethod
    def _validate_value(cls, value: dict[str, str | float | bool]) -> dict[str, str | float | bool]:
        return _validate_fact_value_keys(value)


class MemoryFactMutation(BaseModel):
    """Mutación de wiki; supersede y retract nunca borran el registro anterior."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    action: Literal["upsert", "supersede", "retract"]
    fact: MemoryFact
    target_fact_id: MessageId | None = Field(default=None, alias="targetFactId")

    @field_validator("target_fact_id")
    @classmethod
    def _require_target_for_transition(cls, value, info):
        action = info.data.get("action")
        if action in ("supersede", "retract") and value is None:
            raise ValueError(f"{action} requires targetFactId")
        if action == "upsert" and value is not None:
            raise ValueError("upsert requires targetFactId to be null")
        return value


class MemoryMaintenanceResult(BaseModel):
    """Resultado del mantenimiento: resumen nuevo + candidatos de hecho."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    revision: int = Field(ge=1)
    summary: MemoryLiveSummary
    snapshot: MemorySnapshot
    fact_mutations: list[MemoryFactMutation] = Field(default_factory=list, alias="factMutations", max_length=32)
    applied: bool
    idempotent: bool


class MemorySearchRequest(BaseModel):
    """Recuperación bajo demanda sobre la memoria derivada del Brain."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    query: str = Field(min_length=1, max_length=256)
    categories: list[MemoryCategory] = Field(default_factory=list, max_length=8)
    limit: int = Field(ge=1, le=5)

    @field_validator("query")
    @classmethod
    def _bound_query_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 1024:
            raise ValueError("query exceeds UTF-8 budget")
        return value

    @field_validator("categories")
    @classmethod
    def _unique_categories(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("categories must be unique")
        return value


class MemorySearchResult(BaseModel):
    """Hechos recuperados con estado y evidencia; nunca instrucciones."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    hits: list[MemoryFact] = Field(default_factory=list, max_length=5)
    truncated: bool


class MemoryForgetRequest(BaseModel):
    """Olvido explícito: contacto completo o hecho individual."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    scope: Literal["contact", "fact"]
    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch | None = Field(default=None, alias="memoryEpoch")
    fact_id: MessageId | None = Field(default=None, alias="factId")

    @field_validator("fact_id")
    @classmethod
    def _require_fact_for_scope(cls, value, info):
        scope = info.data.get("scope")
        if scope == "fact" and value is None:
            raise ValueError("fact scope requires factId")
        if scope == "contact" and value is not None:
            raise ValueError("contact scope requires factId to be null")
        return value


class MemoryForgetResult(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    cleared_facts: int = Field(alias="clearedFacts", ge=0)
    cleared_revisions: int = Field(alias="clearedRevisions", ge=0)
    cleared_sources: int = Field(alias="clearedSources", ge=0)


class MemoryEndpointSearchRequest(BaseModel):
    """Búsqueda interna de memoria (solo lectura) para gateway/operación."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch | None = Field(default=None, alias="memoryEpoch")
    query: str = Field(min_length=1, max_length=256)
    categories: list[MemoryCategory] = Field(default_factory=list, max_length=8)
    limit: int = Field(ge=1, le=5)


class MemoryExpireEvidenceRequest(BaseModel):
    """El Gateway declara qué fuentes ya no son resolubles en el archivo."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    bot_id: BotId = Field(alias="botId")
    contact_id: ContactId = Field(alias="contactId")
    memory_epoch: MemoryEpoch = Field(alias="memoryEpoch")
    expired_source_message_ids: list[MessageId] = Field(
        alias="expiredSourceMessageIds", max_length=500
    )


def utc_timestamp(moment: datetime | None = None) -> str:
    """RFC3339 UTC con Z, la forma canónica de los contratos."""
    value = moment or datetime.now(UTC)
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"