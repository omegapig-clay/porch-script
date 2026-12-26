from __future__ import annotations

import json
from pathlib import Path
from typing import AsyncIterator

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.llm import (
    _gemini_generation_config,
    assemble_system_instruction,
    build_gemini_steps,
)
from app.main import create_app
from app.models import AppConfig, Message, PlayerPersona, Scene
from app.prompts import SCENE_STARTERS
from app.storage import Storage


@pytest.fixture()
def isolated_client(tmp_path: Path) -> TestClient:
    storage = Storage(data_dir=tmp_path / "data")
    test_app = create_app(storage=storage)
    return TestClient(test_app)


def _parse_sse_events(raw_body: str) -> list[dict]:
    events: list[dict] = []
    for block in raw_body.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("data:"):
                events.append(json.loads(line[5:].strip()))
    return events


def test_meta_and_initial_seeded_scene(isolated_client: TestClient) -> None:
    meta = isolated_client.get("/api/meta").json()
    assert len(meta["starters"]) == 6
    starter_ids = {s["id"] for s in meta["starters"]}
    assert starter_ids == {
        "saturday_garage",
        "summer_downpour",
        "cramped_shed",
        "after_hours_lockup",
        "late_night_porch",
        "roadside_rescue",
    }

    scenes = isolated_client.get("/api/scenes").json()
    assert len(scenes) == 1
    assert scenes[0]["starter_id"] == "saturday_garage"
    assert scenes[0]["message_count"] == 1


def test_create_all_six_cold_opens_without_overwriting(isolated_client: TestClient) -> None:
    for starter in SCENE_STARTERS:
        resp = isolated_client.post(
            "/api/scenes",
            json={"starter_id": starter["id"], "chemistry_level": 3},
        )
        assert resp.status_code == 200
        scene = resp.json()["scene"]
        assert scene["slugline"] == starter["slugline"]
        assert scene["chemistry_level"] == 3
        assert len(scene["messages"]) == 1
        assert "*" in scene["messages"][0]["content"]

    all_scenes = isolated_client.get("/api/scenes").json()
    # 1 seeded + 6 newly created
    assert len(all_scenes) == 7


def test_prompt_assembly_and_chemistry_dial() -> None:
    cfg = AppConfig(
        system_prompt="BASE JIM PROMPT",
        persona=PlayerPersona(
            name="Lucas",
            pronouns="he/him",
            car="'89 Ford Ranger",
            notes="Lives next door and brings peach cobbler.",
        ),
    )
    scene = Scene(
        title="Late-Night Porch Whisky",
        slugline="EXT. JIM'S BACK PORCH — 11:30 PM",
        scene_context="Humid East Texas midnight.",
        chemistry_level=3,
    )
    assembled = assemble_system_instruction(cfg, scene)
    assert "BASE JIM PROMPT" in assembled
    assert "Lucas" in assembled
    assert "'89 Ford Ranger" in assembled
    assert "LEVEL 3: LATE-NIGHT SLOW-BURN HEAT" in assembled


def test_gemini_steps_anchor_cold_open_and_omit_deprecated_temperature() -> None:
    cfg = AppConfig(gemini_model="gemini-4-neon", thinking_level="low", temperature=0.9)
    gen_cfg = _gemini_generation_config(cfg.gemini_model, cfg)
    assert "temperature" not in gen_cfg
    assert gen_cfg["thinking_level"] == "low"

    helium_cfg = _gemini_generation_config("gemini-helium", cfg)
    assert "temperature" not in helium_cfg

    scene = Scene(
        title="Garage",
        slugline="INT. JIM'S GARAGE — SATURDAY",
        scene_context="Box fan humming.",
        messages=[
            Message(role="assistant", content="*Jim cracks a Lone Star.* Hey neighbor."),
            Message(role="user", content="*Leans on the fender.* Looking good, Jim.", director_note="He blushes"),
        ],
    )
    steps = build_gemini_steps(scene)
    assert len(steps) == 3
    assert steps[0]["type"] == "user_input"
    assert "COLD OPEN" in steps[0]["content"][0]["text"]
    assert steps[1]["type"] == "model_output"
    assert steps[2]["type"] == "user_input"
    assert "Director's Note" in steps[2]["content"][0]["text"]


def test_chat_retake_and_edit_persistence(
    isolated_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[int] = []

    async def fake_stream_jim_reply(scene: Scene, config: AppConfig) -> AsyncIterator[str]:
        calls.append(len(scene.messages))
        yield "*Jim rubs the back of his neck with a sheepish grin.* "
        yield "Well, shoot, let me grab you a cold Lone Star."

    monkeypatch.setattr(main_module, "stream_jim_reply", fake_stream_jim_reply)

    scenes = isolated_client.get("/api/scenes").json()
    scene_id = scenes[0]["id"]

    # Send user reply and stream Jim's answer
    chat_resp = isolated_client.post(
        f"/api/scenes/{scene_id}/chat",
        json={
            "content": "*Leans close over the fender.* Must be nice having the best hands in Medford.",
            "director_note": "Three-second delay before blushing",
            "chemistry_level": 2,
        },
    )
    assert chat_resp.status_code == 200
    events = _parse_sse_events(chat_resp.text)
    assert any(e["type"] == "delta" for e in events)
    done_evt = next(e for e in events if e["type"] == "done")
    assert "cold Lone Star" in done_evt["message"]["content"]

    saved_scene = isolated_client.get(f"/api/scenes/{scene_id}").json()
    assert len(saved_scene["messages"]) == 3

    # Test Retake (replaces last assistant message rather than duplicating)
    retake_resp = isolated_client.post(
        f"/api/scenes/{scene_id}/retake",
        json={"chemistry_level": 3},
    )
    assert retake_resp.status_code == 200
    after_retake = isolated_client.get(f"/api/scenes/{scene_id}").json()
    assert len(after_retake["messages"]) == 3
    assert after_retake["chemistry_level"] == 3

    # Test editing user turn with truncate_after=True
    user_msg_id = after_retake["messages"][1]["id"]
    edited = isolated_client.put(
        f"/api/scenes/{scene_id}/messages/{user_msg_id}",
        json={"content": "*Hands him the 10mm socket, fingers brushing.*", "truncate_after": True},
    ).json()
    assert len(edited["messages"]) == 2
    assert edited["messages"][1]["content"] == "*Hands him the 10mm socket, fingers brushing.*"


def test_config_masks_api_key_and_resets_prompt(isolated_client: TestClient) -> None:
    updated = isolated_client.put(
        "/api/config",
        json={
            "gemini_api_key_override": "super-secret-test-key",
            "system_prompt": "Custom prompt override",
            "theme": "cream-script",
        },
    ).json()
    assert "gemini_api_key_override" not in updated
    assert updated["has_gemini_key"] is True
    assert updated["gemini_key_source"] == "ui"
    assert updated["theme"] == "cream-script"
    assert updated["system_prompt"] == "Custom prompt override"

    reset = isolated_client.post("/api/config/reset-prompt").json()
    assert "McAllister Auto & Tire" in reset["system_prompt"]


def test_google_genai_sdk_schema_accepts_our_interaction_payload() -> None:
    """Validate our exact Interactions API kwargs against google-genai's Pydantic request model."""
    from google.genai._gaos.types.interactions.createmodelinteraction import (
        CreateModelInteraction,
    )

    cfg = AppConfig(gemini_model="gemini-4-neon", thinking_level="low")
    scene = Scene(
        title="Garage",
        slugline="INT. JIM'S GARAGE — SATURDAY AFTERNOON",
        scene_context="Box fan humming.",
        messages=[
            Message(role="assistant", content="*Jim cracks a Lone Star.* Hey neighbor."),
            Message(role="user", content="*Smiles.* Coldest beer on the block."),
        ],
    )
    payload = CreateModelInteraction(
        model=cfg.gemini_model,
        system_instruction=assemble_system_instruction(cfg, scene),
        input=build_gemini_steps(scene),
        generation_config=_gemini_generation_config(cfg.gemini_model, cfg),
        stream=True,
        store=False,
    )
    assert payload.store is False
    assert payload.stream is True
    assert payload.model == "gemini-4-neon"

