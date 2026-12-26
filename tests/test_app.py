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
from app.models import AppConfig, Message, PlayerPersona, Scene, StoryMemory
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


def test_meta_and_initial_seeded_pilot_episode(isolated_client: TestClient) -> None:
    meta = isolated_client.get("/api/meta").json()
    assert len(meta["starters"]) == 8
    codes = [s["code"] for s in meta["starters"]]
    assert codes == ["S01E01", "S01E02", "S01E03", "S01E04", "S01E05", "S01E06", "S01E07", "S01E08"]

    cfg = isolated_client.get("/api/config").json()
    assert cfg["persona"]["car"] == "'93 Jeep Grand Cherokee"

    scenes = isolated_client.get("/api/scenes").json()
    assert len(scenes) == 1
    assert scenes[0]["starter_id"] == "ep01_moving_day"
    assert scenes[0]["episode_code"] == "S01E01"
    assert scenes[0]["message_count"] == 1


def test_create_all_eight_episodes_without_overwriting(isolated_client: TestClient) -> None:
    for starter in SCENE_STARTERS:
        resp = isolated_client.post(
            "/api/scenes",
            json={"starter_id": starter["id"]},
        )
        assert resp.status_code == 200
        scene = resp.json()["scene"]
        assert scene["episode_code"] == starter["code"]
        assert scene["slugline"] == starter["slugline"]
        assert scene["chemistry_level"] == starter["default_chemistry"]
        assert len(scene["messages"]) == 1

    all_scenes = isolated_client.get("/api/scenes").json()
    assert len(all_scenes) == 9


def test_pilot_unknown_name_guard_and_continuity_memory_injection() -> None:
    cfg = AppConfig(
        system_prompt="BASE JIM PROMPT",
        persona=PlayerPersona(
            name="Sam",
            pronouns="he/him",
            car="'93 Jeep Grand Cherokee",
            notes="Moved from Houston.",
        ),
        story_memories=[
            StoryMemory(
                scene_id="scn_ep1",
                starter_id="ep01_moving_day",
                episode_code="S01E01",
                title="Pilot: The U-Haul Next Door",
                summary="- Sam moved in from Houston with a '93 Jeep Grand Cherokee and promised homemade Texas chili.",
            )
        ],
    )

    pilot_scene = Scene(
        id="scn_ep1",
        episode_code="S01E01",
        starter_id="ep01_moving_day",
        title="Pilot: The U-Haul Next Door",
        slugline="EXT. NEXT-DOOR DRIVEWAY — FRIDAY AFTERNOON",
        chemistry_level=1,
    )
    pilot_prompt = assemble_system_instruction(cfg, pilot_scene)
    assert "does NOT know his name yet" in pilot_prompt
    # Memory from scn_ep1 should NOT self-inject into scn_ep1
    assert "homemade Texas chili" not in pilot_prompt

    ep2_scene = Scene(
        id="scn_ep2",
        episode_code="S01E02",
        starter_id="ep02_barter_tab",
        title="The Stubborn Alternator",
        slugline="EXT. YOUR DRIVEWAY — TUESDAY MORNING",
        chemistry_level=1,
    )
    ep2_prompt = assemble_system_instruction(cfg, ep2_scene)
    assert "PREVIOUSLY ON" in ep2_prompt
    assert "homemade Texas chili" in ep2_prompt
    assert "'93 Jeep Grand Cherokee" in ep2_prompt
    assert "INVENTING THE BARTER TAB" in ep2_prompt


def test_wrap_episode_saves_continuity_and_returns_next_episode(
    isolated_client: TestClient,
) -> None:
    scenes = isolated_client.get("/api/scenes").json()
    ep1_id = scenes[0]["id"]

    wrap_resp = isolated_client.post(
        f"/api/scenes/{ep1_id}/wrap",
        json={"manual_summary": "- Met over the U-Haul tailgate; Jim helped carry the sofa inside."},
    )
    assert wrap_resp.status_code == 200
    data = wrap_resp.json()
    assert data["scene"]["completed"] is True
    assert data["next_starter"]["id"] == "ep02_barter_tab"
    assert data["next_starter"]["code"] == "S01E02"
    assert "ep01_moving_day" in data["config"]["completed_starters"]
    assert len(data["config"]["story_memories"]) == 1

    # Create a slice-of-life Filler Episode after Ep 1 without advancing S01E02
    filler_resp = isolated_client.post("/api/scenes", json={"starter_id": "filler"})
    assert filler_resp.status_code == 200
    filler_data = filler_resp.json()
    assert filler_data["generate_opening"] is True
    assert filler_data["scene"]["starter_id"] == "filler"
    assert filler_data["scene"]["episode_code"] == "S01E01·F1"

    # Wrapping a Filler Episode saves its memory AND still keeps S01E02 as next_starter!
    filler_wrap = isolated_client.post(
        f"/api/scenes/{filler_data['scene']['id']}/wrap",
        json={"manual_summary": "- Borrowed Jim's spirit level to hang bookshelves."},
    ).json()
    assert filler_wrap["next_starter"]["code"] == "S01E02"
    assert "filler" not in filler_wrap["config"]["completed_starters"]
    assert len(filler_wrap["config"]["story_memories"]) == 2


def test_gemini_steps_anchor_cold_open_and_omit_deprecated_temperature() -> None:
    cfg = AppConfig(gemini_model="gemini-4-neon", thinking_level="low", temperature=0.9)
    gen_cfg = _gemini_generation_config(cfg.gemini_model, cfg)
    assert "temperature" not in gen_cfg
    assert gen_cfg["thinking_level"] == "low"

    scene = Scene(
        episode_code="S01E01",
        title="Pilot",
        slugline="EXT. NEXT-DOOR DRIVEWAY — FRIDAY",
        scene_context="Moving day.",
        messages=[
            Message(role="assistant", content="*Jim offers a Lone Star.* Howdy."),
            Message(role="user", content="*Shakes his hand.* I'm Sam.", director_note="Warm grin"),
        ],
    )
    steps = build_gemini_steps(scene)
    assert len(steps) == 3
    assert steps[0]["type"] == "user_input"
    assert "COLD OPEN — S01E01" in steps[0]["content"][0]["text"]
    assert steps[1]["type"] == "model_output"
    assert steps[2]["type"] == "user_input"


def test_chat_retake_and_edit_persistence(
    isolated_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_stream_jim_reply(scene: Scene, config: AppConfig) -> AsyncIterator[str]:
        yield "*Jim rubs the back of his neck with a sheepish grin.* "
        yield "Well, shoot, let me grab the heavy end of that box."

    monkeypatch.setattr(main_module, "stream_jim_reply", fake_stream_jim_reply)

    scenes = isolated_client.get("/api/scenes").json()
    scene_id = scenes[0]["id"]

    chat_resp = isolated_client.post(
        f"/api/scenes/{scene_id}/chat",
        json={
            "content": "*Shakes his hand.* Name's Sam—glad my new neighbor comes bearing cold beer.",
            "chemistry_level": 2,
        },
    )
    assert chat_resp.status_code == 200
    events = _parse_sse_events(chat_resp.text)
    done_evt = next(e for e in events if e["type"] == "done")
    assert "heavy end of that box" in done_evt["message"]["content"]

    retake_resp = isolated_client.post(
        f"/api/scenes/{scene_id}/retake",
        json={"chemistry_level": 3},
    )
    assert retake_resp.status_code == 200
    after_retake = isolated_client.get(f"/api/scenes/{scene_id}").json()
    assert len(after_retake["messages"]) == 3
    assert after_retake["chemistry_level"] == 3


def test_google_genai_sdk_schema_accepts_our_interaction_payload() -> None:
    from google.genai._gaos.types.interactions.createmodelinteraction import (
        CreateModelInteraction,
    )

    cfg = AppConfig(gemini_model="gemini-4-neon", thinking_level="low")
    scene = Scene(
        episode_code="S01E01",
        title="Pilot",
        slugline="EXT. NEXT-DOOR DRIVEWAY — FRIDAY AFTERNOON",
        scene_context="Moving day.",
        messages=[
            Message(role="assistant", content="*Jim cracks a Lone Star.* Howdy."),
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
