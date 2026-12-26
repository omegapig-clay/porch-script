from __future__ import annotations

import json
from pathlib import Path
from typing import AsyncIterator

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from app.llm import LLMConfigError, generate_episode_recap, stream_jim_reply
from app.models import (
    ChatRequest,
    CreateSceneRequest,
    EditMessageRequest,
    Message,
    RetakeRequest,
    Scene,
    StoryMemory,
    UpdateConfigRequest,
    UpdateSceneRequest,
    WrapSceneRequest,
)
from app.prompts import (
    CHEMISTRY_DIRECTIVES,
    DEFAULT_SYSTEM_PROMPT,
    SCENE_STARTERS,
    get_current_stage_anchor,
    get_next_starter,
    get_starter_by_id,
)
from app.storage import Storage

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

load_dotenv(BASE_DIR / ".env")


def create_app(storage: Storage | None = None) -> FastAPI:
    store = storage or Storage()

    app = FastAPI(
        title="After Hours in Medford",
        description="Episodic 1995 Medford sitcom roleplay chat app featuring Jim McAllister",
        version="0.2.0",
    )
    app.state.storage = store

    def get_store() -> Storage:
        return app.state.storage

    @app.get("/api/meta")
    def get_meta() -> dict:
        return {
            "starters": SCENE_STARTERS,
            "chemistry_levels": [
                {"level": lvl, "label": info["label"], "description": info["description"]}
                for lvl, info in sorted(CHEMISTRY_DIRECTIVES.items())
            ],
            "gemini_models": [
                {
                    "id": "gemini-4-neon",
                    "label": "Gemini 4 Neon (Recommended — vivid character voice & comedy timing)",
                },
                {
                    "id": "gemini-helium",
                    "label": "Gemini Helium (Ultra-fast, snappy everyday banter)",
                },
                {
                    "id": "gemini-4-carbon",
                    "label": "Gemini 4 Carbon (Deepest frontier nuance & subtext)",
                },
            ],
        }

    @app.get("/api/config")
    def get_config(s: Storage = Depends(get_store)) -> dict:
        return s.get_public_config()

    @app.put("/api/config")
    def update_config(req: UpdateConfigRequest, s: Storage = Depends(get_store)) -> dict:
        cfg = s.load_config()

        if req.provider is not None:
            cfg.provider = req.provider
        if req.gemini_model is not None:
            cfg.gemini_model = req.gemini_model.strip() or "gemini-4-neon"
        if req.clear_gemini_api_key_override:
            cfg.gemini_api_key_override = ""
        elif req.gemini_api_key_override is not None and req.gemini_api_key_override.strip():
            cfg.gemini_api_key_override = req.gemini_api_key_override.strip()

        if req.thinking_level is not None:
            cfg.thinking_level = req.thinking_level
        if req.local_base_url is not None:
            cfg.local_base_url = req.local_base_url.strip() or "http://localhost:11434/v1"
        if req.clear_local_api_key:
            cfg.local_api_key = ""
        elif req.local_api_key is not None and req.local_api_key.strip():
            cfg.local_api_key = req.local_api_key.strip()

        if req.local_model is not None:
            cfg.local_model = req.local_model.strip() or "gemma3:12b"
        if req.temperature is not None:
            cfg.temperature = req.temperature
        if req.chemistry_level is not None:
            cfg.chemistry_level = req.chemistry_level
        if req.system_prompt is not None:
            cfg.system_prompt = req.system_prompt.strip() or DEFAULT_SYSTEM_PROMPT
        if req.persona is not None:
            cfg.persona = req.persona
        if req.theme is not None:
            cfg.theme = req.theme
        if req.completed_starters is not None:
            cfg.completed_starters = req.completed_starters
        if req.story_memories is not None:
            cfg.story_memories = req.story_memories

        s.save_config(cfg)
        return s.get_public_config()

    @app.post("/api/config/reset-prompt")
    def reset_system_prompt(s: Storage = Depends(get_store)) -> dict:
        cfg = s.load_config()
        cfg.system_prompt = DEFAULT_SYSTEM_PROMPT
        s.save_config(cfg)
        return s.get_public_config()

    @app.get("/api/scenes")
    def list_scenes(s: Storage = Depends(get_store)) -> list[dict]:
        return [summary.model_dump() for summary in s.list_scene_summaries()]

    @app.post("/api/scenes")
    def create_scene(req: CreateSceneRequest, s: Storage = Depends(get_store)) -> dict:
        cfg = s.load_config()

        if req.starter_id == "filler":
            anchor = get_current_stage_anchor(cfg.completed_starters)
            existing_fillers = sum(1 for sc in s.load_all_scenes() if sc.starter_id == "filler")
            ep_code = req.custom_episode_code or f"{anchor['code']}·F{existing_fillers + 1}"
            chem = req.chemistry_level or anchor["default_chemistry"]
            stage = req.anchor_relationship_stage or anchor["relationship_stage"]
            scene = Scene(
                episode_code=ep_code,
                title="Slice-of-Life Filler",
                slugline="MEDFORD, TX — ROLLING COLD OPEN…",
                starter_id="filler",
                generation_mode="filler",
                relationship_stage=stage,
                scene_context="",
                chemistry_level=chem,  # type: ignore[arg-type]
                messages=[],
            )
            s.upsert_scene(scene)
            return {"scene": scene.model_dump(), "generate_opening": True}

        if req.starter_id == "surprise":
            ep_num = max(8, len(s.load_all_scenes())) + 1
            ep_code = req.custom_episode_code or f"S01E{ep_num:02d}"
            chem = req.chemistry_level or cfg.chemistry_level
            scene = Scene(
                episode_code=ep_code,
                title="Surprise Episode",
                slugline="MEDFORD, TX — ROLLING COLD OPEN…",
                starter_id="surprise",
                generation_mode="surprise",
                relationship_stage="ONGOING SERIES CONTINUATION: Build organically from the latest 'Previously On...' memories.",
                scene_context="",
                chemistry_level=chem,  # type: ignore[arg-type]
                messages=[],
            )
            s.upsert_scene(scene)
            return {"scene": scene.model_dump(), "generate_opening": True}

        if req.starter_id and req.starter_id != "custom":
            starter = get_starter_by_id(req.starter_id)
            if not starter:
                raise HTTPException(status_code=404, detail=f"Unknown scene starter: {req.starter_id}")
            chem = req.chemistry_level or starter["default_chemistry"]
            scene = Scene(
                episode_code=starter["code"],
                title=starter["title"],
                slugline=starter["slugline"],
                starter_id=starter["id"],
                relationship_stage=starter["relationship_stage"],
                scene_context=starter["scene_context"],
                chemistry_level=chem,  # type: ignore[arg-type]
                messages=[Message(role="assistant", content=starter["opening_message"])],
            )
        else:
            chem = req.chemistry_level or cfg.chemistry_level
            ep_code = (req.custom_episode_code or "").strip().upper() or f"EP{len(s.load_all_scenes()) + 1:02d}"
            title = (req.custom_title or "").strip() or "Untitled Medford Episode"
            slugline = (req.custom_slugline or "").strip() or "INT. JIM'S GARAGE — EVENING"
            context = (req.custom_context or "").strip() or title
            opening = (req.custom_opening or "").strip()
            messages = [Message(role="assistant", content=opening)] if opening else []
            scene = Scene(
                episode_code=ep_code,
                title=title,
                slugline=slugline.upper(),
                starter_id="custom",
                scene_context=context,
                chemistry_level=chem,  # type: ignore[arg-type]
                messages=messages,
            )

        s.upsert_scene(scene)
        return {"scene": scene.model_dump(), "generate_opening": bool(req.generate_opening and not scene.messages)}

    @app.get("/api/scenes/{scene_id}")
    def get_scene(scene_id: str, s: Storage = Depends(get_store)) -> dict:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        return scene.model_dump()

    @app.patch("/api/scenes/{scene_id}")
    def update_scene(scene_id: str, req: UpdateSceneRequest, s: Storage = Depends(get_store)) -> dict:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        if req.title is not None and req.title.strip():
            scene.title = req.title.strip()
        if req.slugline is not None and req.slugline.strip():
            scene.slugline = req.slugline.strip().upper()
        if req.chemistry_level is not None:
            scene.chemistry_level = req.chemistry_level
        if req.completed is not None:
            scene.completed = req.completed
        if req.recap_summary is not None:
            scene.recap_summary = req.recap_summary.strip()
        s.upsert_scene(scene)
        return scene.model_dump()

    @app.post("/api/scenes/{scene_id}/wrap")
    async def wrap_episode(
        scene_id: str,
        req: WrapSceneRequest,
        s: Storage = Depends(get_store),
    ) -> dict:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        cfg = s.load_config()

        if req.manual_summary and req.manual_summary.strip():
            summary = req.manual_summary.strip()
        else:
            try:
                summary = await generate_episode_recap(scene, cfg)
            except LLMConfigError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(status_code=502, detail=f"Recap generation failed: {exc}") from exc

        scene.completed = True
        scene.recap_summary = summary
        s.upsert_scene(scene)

        if scene.starter_id and scene.starter_id not in ("custom", "filler", "surprise"):
            if scene.starter_id not in cfg.completed_starters:
                cfg.completed_starters.append(scene.starter_id)

        existing_idx = next(
            (i for i, m in enumerate(cfg.story_memories) if m.scene_id == scene.id),
            None,
        )
        mem = StoryMemory(
            scene_id=scene.id,
            starter_id=scene.starter_id,
            episode_code=scene.episode_code,
            title=scene.title,
            summary=summary,
        )
        if existing_idx is not None:
            mem.id = cfg.story_memories[existing_idx].id
            cfg.story_memories[existing_idx] = mem
        else:
            cfg.story_memories.append(mem)

        s.save_config(cfg)
        next_starter = get_next_starter(scene.starter_id, cfg.completed_starters)
        return {
            "scene": scene.model_dump(),
            "memory": mem.model_dump(),
            "config": s.get_public_config(),
            "next_starter": next_starter,
        }

    @app.delete("/api/scenes/{scene_id}")
    def delete_scene(scene_id: str, s: Storage = Depends(get_store)) -> dict:
        if not s.delete_scene(scene_id):
            raise HTTPException(status_code=404, detail="Scene not found")
        return {"deleted": True, "id": scene_id}

    @app.put("/api/scenes/{scene_id}/messages/{message_id}")
    def edit_message(
        scene_id: str,
        message_id: str,
        req: EditMessageRequest,
        s: Storage = Depends(get_store),
    ) -> dict:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        content = req.content.strip()
        if not content:
            raise HTTPException(status_code=400, detail="Message content cannot be empty")

        target_idx = next((i for i, m in enumerate(scene.messages) if m.id == message_id), None)
        if target_idx is None:
            raise HTTPException(status_code=404, detail="Message not found")

        scene.messages[target_idx].content = content
        if req.director_note is not None:
            scene.messages[target_idx].director_note = req.director_note.strip() or None
        if req.truncate_after:
            scene.messages = scene.messages[: target_idx + 1]

        s.upsert_scene(scene)
        return scene.model_dump()

    def _sse_event(payload: dict) -> str:
        return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

    def _stream_response_for_scene(scene: Scene, s: Storage) -> StreamingResponse:
        cfg = s.load_config()

        async def _event_generator() -> AsyncIterator[str]:
            assistant_msg = Message(role="assistant", content="")
            yield _sse_event(
                {
                    "type": "start",
                    "message_id": assistant_msg.id,
                    "scene_id": scene.id,
                }
            )
            chunks: list[str] = []
            try:
                async for delta in stream_jim_reply(scene, cfg):
                    chunks.append(delta)
                    yield _sse_event({"type": "delta", "text": delta})

                full_text = "".join(chunks).strip()
                if not full_text:
                    raise RuntimeError("Model returned an empty response.")

                if scene.generation_mode in ("filler", "surprise") and not scene.messages:
                    if "---" in full_text:
                        header_part, body_part = full_text.split("---", 1)
                        for line in header_part.splitlines():
                            if line.upper().startswith("TITLE:"):
                                parsed_title = line.split(":", 1)[1].strip()
                                if parsed_title:
                                    scene.title = parsed_title
                            elif line.upper().startswith("SLUGLINE:"):
                                parsed_slug = line.split(":", 1)[1].strip()
                                if parsed_slug:
                                    scene.slugline = parsed_slug.upper()
                        if body_part.strip():
                            full_text = body_part.strip()
                    scene.generation_mode = None

                assistant_msg.content = full_text
                scene.messages.append(assistant_msg)
                s.upsert_scene(scene)
                yield _sse_event(
                    {
                        "type": "done",
                        "message": assistant_msg.model_dump(),
                        "scene": scene.model_dump(),
                        "scene_updated_at": scene.updated_at,
                    }
                )
            except LLMConfigError as exc:
                yield _sse_event({"type": "error", "code": "config_error", "detail": str(exc)})
            except Exception as exc:
                yield _sse_event({"type": "error", "code": "llm_error", "detail": str(exc)})

        return StreamingResponse(
            _event_generator(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @app.post("/api/scenes/{scene_id}/chat")
    def chat_in_scene(
        scene_id: str,
        req: ChatRequest,
        s: Storage = Depends(get_store),
    ) -> StreamingResponse:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")
        content = req.content.strip()
        if not content:
            raise HTTPException(status_code=400, detail="Message content cannot be empty")

        if req.chemistry_level is not None:
            scene.chemistry_level = req.chemistry_level

        user_msg = Message(
            role="user",
            content=content,
            director_note=req.director_note.strip() if req.director_note and req.director_note.strip() else None,
        )
        scene.messages.append(user_msg)
        s.upsert_scene(scene)
        return _stream_response_for_scene(scene, s)

    @app.post("/api/scenes/{scene_id}/retake")
    def retake_last_turn(
        scene_id: str,
        req: RetakeRequest,
        s: Storage = Depends(get_store),
    ) -> StreamingResponse:
        scene = s.get_scene(scene_id)
        if not scene:
            raise HTTPException(status_code=404, detail="Scene not found")

        if req.chemistry_level is not None:
            scene.chemistry_level = req.chemistry_level

        if scene.messages and scene.messages[-1].role == "assistant":
            scene.messages.pop()

        if req.director_note is not None and scene.messages and scene.messages[-1].role == "user":
            scene.messages[-1].director_note = req.director_note.strip() or None

        s.upsert_scene(scene)
        return _stream_response_for_scene(scene, s)

    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @app.get("/")
    def serve_index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    return app


app = create_app()
