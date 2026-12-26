from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from threading import RLock
from typing import Any

from app.models import AppConfig, Message, Scene, SceneSummary, utc_now_iso
from app.prompts import DEFAULT_SYSTEM_PROMPT, get_starter_by_id


class Storage:
    """Thread-safe local JSON storage for config, Season 1 continuity memories, and scenes."""

    def __init__(self, data_dir: Path | None = None) -> None:
        base = data_dir or Path(__file__).resolve().parent.parent / "data"
        self.data_dir = Path(base)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.config_path = self.data_dir / "config.json"
        self.scenes_path = self.data_dir / "scenes.json"
        self._lock = RLock()

    def _atomic_write(self, path: Path, payload: Any) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps(payload, indent=2, ensure_ascii=False)
        fd, tmp_name = tempfile.mkstemp(dir=str(self.data_dir), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(serialized)
            os.replace(tmp_name, path)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

    def load_config(self) -> AppConfig:
        with self._lock:
            if not self.config_path.exists():
                cfg = self._default_config_from_env()
                self.save_config(cfg)
                return cfg
            try:
                raw = json.loads(self.config_path.read_text(encoding="utf-8"))
                cfg = AppConfig.model_validate(raw)
                if not cfg.system_prompt.strip():
                    cfg.system_prompt = DEFAULT_SYSTEM_PROMPT
                return cfg
            except Exception:
                cfg = self._default_config_from_env()
                self.save_config(cfg)
                return cfg

    def _default_config_from_env(self) -> AppConfig:
        return AppConfig(
            gemini_model=os.getenv("GEMINI_MODEL", "gemini-4-neon").strip() or "gemini-4-neon",
            local_base_url=os.getenv("LOCAL_LLM_BASE_URL", "http://localhost:11434/v1").strip()
            or "http://localhost:11434/v1",
            local_model=os.getenv("LOCAL_LLM_MODEL", "gemma3:12b").strip() or "gemma3:12b",
            system_prompt=DEFAULT_SYSTEM_PROMPT,
        )

    def save_config(self, config: AppConfig) -> AppConfig:
        with self._lock:
            if not config.system_prompt.strip():
                config.system_prompt = DEFAULT_SYSTEM_PROMPT
            self._atomic_write(self.config_path, config.model_dump())
            return config

    def get_public_config(self) -> dict[str, Any]:
        cfg = self.load_config()
        data = cfg.model_dump()
        ui_gemini_key = data.pop("gemini_api_key_override", "").strip()
        ui_local_key = data.pop("local_api_key", "").strip()
        env_gemini_key = (
            os.getenv("GEMINI_API_KEY", "").strip()
            or os.getenv("GOOGLE_API_KEY", "").strip()
        )
        if env_gemini_key and env_gemini_key == "your_gemini_api_key_here":
            env_gemini_key = ""
        env_local_key = os.getenv("LOCAL_LLM_API_KEY", "").strip()

        if ui_gemini_key:
            key_source = "ui"
        elif env_gemini_key:
            key_source = "env"
        else:
            key_source = "none"

        data["has_gemini_key"] = bool(ui_gemini_key or env_gemini_key)
        data["gemini_key_source"] = key_source
        data["has_local_key"] = bool(ui_local_key or env_local_key)
        return data

    def load_all_scenes(self) -> list[Scene]:
        with self._lock:
            if not self.scenes_path.exists():
                initial = self._seed_default_scene()
                self._atomic_write(self.scenes_path, [initial.model_dump()])
                return [initial]
            try:
                raw = json.loads(self.scenes_path.read_text(encoding="utf-8"))
                scenes = [Scene.model_validate(item) for item in raw]
            except Exception:
                scenes = []
            scenes.sort(key=lambda s: s.updated_at, reverse=True)
            return scenes

    def _seed_default_scene(self) -> Scene:
        starter = get_starter_by_id("ep01_moving_day")
        assert starter is not None
        return Scene(
            episode_code=starter["code"],
            title=starter["title"],
            slugline=starter["slugline"],
            starter_id=starter["id"],
            relationship_stage=starter["relationship_stage"],
            scene_context=starter["scene_context"],
            chemistry_level=starter["default_chemistry"],  # type: ignore[arg-type]
            messages=[
                Message(
                    role="assistant",
                    content=starter["opening_message"],
                )
            ],
        )

    def save_all_scenes(self, scenes: list[Scene]) -> None:
        with self._lock:
            scenes_sorted = sorted(scenes, key=lambda s: s.updated_at, reverse=True)
            self._atomic_write(
                self.scenes_path,
                [scene.model_dump() for scene in scenes_sorted],
            )

    def list_scene_summaries(self) -> list[SceneSummary]:
        scenes = self.load_all_scenes()
        summaries: list[SceneSummary] = []
        for scn in scenes:
            last_text = scn.messages[-1].content if scn.messages else scn.scene_context
            clean_preview = " ".join(last_text.replace("*", "").split())[:96]
            if len(last_text) > 96:
                clean_preview += "…"
            summaries.append(
                SceneSummary(
                    id=scn.id,
                    episode_code=scn.episode_code,
                    title=scn.title,
                    slugline=scn.slugline,
                    starter_id=scn.starter_id,
                    chemistry_level=scn.chemistry_level,
                    completed=scn.completed,
                    message_count=len(scn.messages),
                    preview=clean_preview,
                    created_at=scn.created_at,
                    updated_at=scn.updated_at,
                )
            )
        return summaries

    def get_scene(self, scene_id: str) -> Scene | None:
        for scn in self.load_all_scenes():
            if scn.id == scene_id:
                return scn
        return None

    def upsert_scene(self, scene: Scene) -> Scene:
        with self._lock:
            scene.updated_at = utc_now_iso()
            scenes = [s for s in self.load_all_scenes() if s.id != scene.id]
            scenes.insert(0, scene)
            self.save_all_scenes(scenes)
            return scene

    def delete_scene(self, scene_id: str) -> bool:
        with self._lock:
            scenes = self.load_all_scenes()
            remaining = [s for s in scenes if s.id != scene_id]
            if len(remaining) == len(scenes):
                return False
            self.save_all_scenes(remaining)
            return True
