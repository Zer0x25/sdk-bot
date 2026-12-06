"""Pydantic request/response schemas for the Brain HTTP API.

Extracted from main.py so the wire contract lives in one importable module.
Field names, aliases, bounds and validation are unchanged.
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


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