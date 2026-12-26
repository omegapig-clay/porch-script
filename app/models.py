from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import uuid4

from pydantic import BaseModel, Field


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str = "id") -> str:
    return f"{prefix}_{uuid4().hex[:10]}"


ChemistryLevel = Literal[1, 2, 3]
ProviderType = Literal["gemini", "openai_compatible"]
ThinkingLevel = Literal["minimal", "low", "medium"]
ThemeType = Literal["amber-dark", "cream-script"]


class PlayerPersona(BaseModel):
    name: str = "Sam"
    pronouns: str = "he/him"
    car: str = "'87 Buick LeSabre with a stubborn alternator"
    notes: str = (
        "Lives right next door across the driveway. Has an ongoing barter tab at "
        "McAllister Auto & Tire because Jim refuses to take cash from a neighbor—"
        "usually pays him back with homemade food, bakery stops, or lending a hand in the garage."
    )


class AppConfig(BaseModel):
    provider: ProviderType = "gemini"
    gemini_model: str = "gemini-4-neon"
    gemini_api_key_override: str = ""
    thinking_level: ThinkingLevel = "low"
    local_base_url: str = "http://localhost:11434/v1"
    local_api_key: str = ""
    local_model: str = "gemma3:12b"
    temperature: float = Field(default=0.85, ge=0.0, le=2.0)
    chemistry_level: ChemistryLevel = 2
    system_prompt: str = ""
    persona: PlayerPersona = Field(default_factory=PlayerPersona)
    theme: ThemeType = "amber-dark"


class UpdateConfigRequest(BaseModel):
    provider: Optional[ProviderType] = None
    gemini_model: Optional[str] = None
    gemini_api_key_override: Optional[str] = None
    clear_gemini_api_key_override: bool = False
    thinking_level: Optional[ThinkingLevel] = None
    local_base_url: Optional[str] = None
    local_api_key: Optional[str] = None
    clear_local_api_key: bool = False
    local_model: Optional[str] = None
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    chemistry_level: Optional[ChemistryLevel] = None
    system_prompt: Optional[str] = None
    persona: Optional[PlayerPersona] = None
    theme: Optional[ThemeType] = None


class Message(BaseModel):
    id: str = Field(default_factory=lambda: new_id("msg"))
    role: Literal["user", "assistant"]
    content: str
    director_note: Optional[str] = None
    created_at: str = Field(default_factory=utc_now_iso)


class Scene(BaseModel):
    id: str = Field(default_factory=lambda: new_id("scn"))
    title: str
    slugline: str
    starter_id: str = "custom"
    scene_context: str = ""
    chemistry_level: ChemistryLevel = 2
    messages: list[Message] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class SceneSummary(BaseModel):
    id: str
    title: str
    slugline: str
    starter_id: str
    chemistry_level: ChemistryLevel
    message_count: int
    preview: str
    created_at: str
    updated_at: str


class CreateSceneRequest(BaseModel):
    starter_id: Optional[str] = None
    custom_title: Optional[str] = None
    custom_slugline: Optional[str] = None
    custom_context: Optional[str] = None
    custom_opening: Optional[str] = None
    generate_opening: bool = False
    chemistry_level: Optional[ChemistryLevel] = None


class UpdateSceneRequest(BaseModel):
    title: Optional[str] = None
    slugline: Optional[str] = None
    chemistry_level: Optional[ChemistryLevel] = None


class ChatRequest(BaseModel):
    content: str
    director_note: Optional[str] = None
    chemistry_level: Optional[ChemistryLevel] = None


class RetakeRequest(BaseModel):
    director_note: Optional[str] = None
    chemistry_level: Optional[ChemistryLevel] = None


class EditMessageRequest(BaseModel):
    content: str
    director_note: Optional[str] = None
    truncate_after: bool = False
