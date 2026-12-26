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
    car: str = "'93 Jeep Grand Cherokee"
    notes: str = (
        "Recently traded Houston/Dallas city noise for a quiet brick house right next door to Jim "
        "in Medford, arriving solo with a U-Haul trailer hitched behind his '93 Jeep Grand Cherokee."
    )


class StoryMemory(BaseModel):
    id: str = Field(default_factory=lambda: new_id("mem"))
    scene_id: Optional[str] = None
    starter_id: str = "custom"
    episode_code: str = "EP"
    title: str
    summary: str
    created_at: str = Field(default_factory=utc_now_iso)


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
    completed_starters: list[str] = Field(default_factory=list)
    story_memories: list[StoryMemory] = Field(default_factory=list)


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
    completed_starters: Optional[list[str]] = None
    story_memories: Optional[list[StoryMemory]] = None


class Message(BaseModel):
    id: str = Field(default_factory=lambda: new_id("msg"))
    role: Literal["user", "assistant"]
    content: str
    director_note: Optional[str] = None
    created_at: str = Field(default_factory=utc_now_iso)


class Scene(BaseModel):
    id: str = Field(default_factory=lambda: new_id("scn"))
    episode_code: str = "S01E01"
    title: str
    slugline: str
    starter_id: str = "custom"
    generation_mode: Optional[Literal["filler", "surprise"]] = None
    relationship_stage: str = ""
    scene_context: str = ""
    chemistry_level: ChemistryLevel = 1
    completed: bool = False
    recap_summary: str = ""
    messages: list[Message] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class SceneSummary(BaseModel):
    id: str
    episode_code: str
    title: str
    slugline: str
    starter_id: str
    chemistry_level: ChemistryLevel
    completed: bool
    message_count: int
    preview: str
    created_at: str
    updated_at: str


class CreateSceneRequest(BaseModel):
    starter_id: Optional[str] = None
    custom_episode_code: Optional[str] = None
    custom_title: Optional[str] = None
    custom_slugline: Optional[str] = None
    custom_context: Optional[str] = None
    custom_opening: Optional[str] = None
    generate_opening: bool = False
    chemistry_level: Optional[ChemistryLevel] = None
    anchor_relationship_stage: Optional[str] = None


class UpdateSceneRequest(BaseModel):
    title: Optional[str] = None
    slugline: Optional[str] = None
    chemistry_level: Optional[ChemistryLevel] = None
    completed: Optional[bool] = None
    recap_summary: Optional[str] = None


class WrapSceneRequest(BaseModel):
    manual_summary: Optional[str] = None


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
