from __future__ import annotations

import asyncio
import json
import os
import threading
from typing import AsyncIterator

import httpx
from google import genai

from app.models import AppConfig, Scene
from app.prompts import CHEMISTRY_DIRECTIVES, RECAP_SYSTEM_PROMPT, get_starter_by_id


class LLMConfigError(Exception):
    """Raised when required credentials or endpoint settings are missing."""


def resolve_gemini_api_key(config: AppConfig) -> str:
    override = config.gemini_api_key_override.strip()
    if override:
        return override
    env_key = (
        os.getenv("GEMINI_API_KEY", "").strip()
        or os.getenv("GOOGLE_API_KEY", "").strip()
    )
    if env_key == "your_gemini_api_key_here":
        return ""
    return env_key


def resolve_local_api_key(config: AppConfig) -> str:
    return config.local_api_key.strip() or os.getenv("LOCAL_LLM_API_KEY", "").strip()


def assemble_system_instruction(config: AppConfig, scene: Scene) -> str:
    persona = config.persona
    chemistry = CHEMISTRY_DIRECTIVES.get(scene.chemistry_level, CHEMISTRY_DIRECTIVES[2])
    starter = get_starter_by_id(scene.starter_id)
    stage_text = (
        scene.relationship_stage.strip()
        or (starter["relationship_stage"] if starter else "")
    )

    is_pilot = scene.starter_id == "ep01_moving_day"
    name_line = (
        f"{persona.name.strip() or 'Sam'} (NOTE: In this Pilot episode, Jim does NOT know his name yet until he introduces himself in dialogue!)"
        if is_pilot
        else (persona.name.strip() or "Sam")
    )

    vehicle_line = persona.car.strip() or "'93 Jeep Grand Cherokee"
    persona_block = (
        "### THE NEIGHBOR (USER'S CHARACTER)\n"
        f"- **Name:** {name_line}\n"
        f"- **Pronouns:** {persona.pronouns.strip() or 'he/him'}\n"
        f"- **Vehicle:** {vehicle_line}\n"
        f"- **Backstory:** {persona.notes.strip()}"
    )

    blocks = [config.system_prompt.strip(), persona_block]

    # Inject persistent Season 1 Continuity Journal memories (excluding current scene if re-playing)
    relevant_memories = [
        mem for mem in config.story_memories if mem.scene_id != scene.id and mem.summary.strip()
    ]
    if relevant_memories:
        mem_lines = [
            f"**{mem.episode_code} — {mem.title}:**\n{mem.summary.strip()}"
            for mem in relevant_memories
        ]
        blocks.append(
            "### PREVIOUSLY ON \"AFTER HOURS IN MEDFORD\" (CONTINUITY MEMORY FROM EARLIER EPISODES)\n"
            "Remember and organically honor these established events, jokes, favors, and relationship beats:\n\n"
            + "\n\n".join(mem_lines)
        )

    scene_lines = [
        "### CURRENT EPISODE & SCENE SETTING",
        f"- **Episode:** {scene.episode_code} — {scene.title}",
        f"- **Slugline:** {scene.slugline}",
        f"- **Scene Premise:** {scene.scene_context or scene.title}",
    ]
    if stage_text:
        scene_lines.append(f"- **Current Relationship Stage:** {stage_text}")
    blocks.append("\n".join(scene_lines))

    blocks.append(chemistry["prompt"])
    return "\n\n".join(blocks)


def build_gemini_steps(scene: Scene) -> list[dict]:
    """Convert local Scene messages into a valid stateless Gemini Interactions steps list."""
    steps: list[dict] = []

    if not scene.messages:
        steps.append(
            {
                "type": "user_input",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            f"[COLD OPEN — {scene.episode_code}: {scene.slugline}]\n"
                            f"{scene.scene_context or scene.title}\n"
                            "Write Jim's opening cold-open action and greeting to start the episode."
                        ),
                    }
                ],
            }
        )
        return steps

    if scene.messages[0].role == "assistant":
        steps.append(
            {
                "type": "user_input",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            f"[COLD OPEN — {scene.episode_code}: {scene.slugline}]\n"
                            f"{scene.scene_context or scene.title}"
                        ),
                    }
                ],
            }
        )

    for msg in scene.messages:
        step_type = "user_input" if msg.role == "user" else "model_output"
        text = msg.content.strip()
        if msg.role == "user" and msg.director_note and msg.director_note.strip():
            text = f"[Director's Note for Jim's reaction: {msg.director_note.strip()}]\n{text}"

        if steps and steps[-1]["type"] == step_type:
            steps[-1]["content"][0]["text"] += f"\n\n{text}"
        else:
            steps.append(
                {
                    "type": step_type,
                    "content": [{"type": "text", "text": text}],
                }
            )

    return steps


def _gemini_generation_config(model: str, config: AppConfig) -> dict:
    """Build generation_config adhering to Gemini 4 / Helium SDK rules (omit temperature)."""
    model_lower = model.lower()
    gen_cfg: dict = {}
    if any(tag in model_lower for tag in ("gemini-4", "gemini-helium", "gemini-3.8", "gemini-3.6")):
        gen_cfg["thinking_level"] = config.thinking_level
    else:
        gen_cfg["temperature"] = config.temperature
    return gen_cfg


async def generate_episode_recap(scene: Scene, config: AppConfig) -> str:
    """Generate a concise 'Previously On...' continuity summary for the Season Journal."""
    neighbor_name = config.persona.name.strip() or "Sam"
    transcript_lines = [
        f"{'JIM' if m.role == 'assistant' else neighbor_name.upper()}: {m.content.strip()}"
        for m in scene.messages
    ]
    prompt_input = (
        f"Episode: {scene.episode_code} — {scene.title} ({scene.slugline})\n\n"
        "Transcript:\n" + "\n\n".join(transcript_lines)
    )

    if config.provider == "openai_compatible":
        base_url = config.local_base_url.strip().rstrip("/")
        headers = {"Content-Type": "application/json"}
        api_key = resolve_local_api_key(config)
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                headers=headers,
                json={
                    "model": config.local_model.strip() or "gemma3:12b",
                    "messages": [
                        {"role": "system", "content": RECAP_SYSTEM_PROMPT},
                        {"role": "user", "content": prompt_input},
                    ],
                    "temperature": 0.4,
                    "stream": False,
                },
            )
            resp.raise_for_status()
            data = resp.json()
            return (data["choices"][0]["message"]["content"] or "").strip()

    api_key = resolve_gemini_api_key(config)
    if not api_key:
        raise LLMConfigError(
            "Missing GEMINI_API_KEY. Add it in Settings ⚙️ (or write a quick manual recap below)."
        )
    model = config.gemini_model.strip() or "gemini-4-neon"
    gen_config = _gemini_generation_config(model, config)

    def _call() -> str:
        client = genai.Client(api_key=api_key)
        kwargs: dict = {
            "model": model,
            "system_instruction": RECAP_SYSTEM_PROMPT,
            "input": prompt_input,
            "store": False,
        }
        if gen_config:
            kwargs["generation_config"] = gen_config
        interaction = client.interactions.create(**kwargs)
        return (interaction.output_text or "").strip()

    return await asyncio.to_thread(_call)


async def _stream_gemini(scene: Scene, config: AppConfig) -> AsyncIterator[str]:
    api_key = resolve_gemini_api_key(config)
    if not api_key:
        raise LLMConfigError(
            "Missing GEMINI_API_KEY. Add it to your .env file or paste it inside Settings ⚙️."
        )

    system_instruction = assemble_system_instruction(config, scene)
    steps = build_gemini_steps(scene)
    model = config.gemini_model.strip() or "gemini-4-neon"
    gen_config = _gemini_generation_config(model, config)

    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[tuple[str, str | Exception | None]] = asyncio.Queue()

    def _worker() -> None:
        try:
            client = genai.Client(api_key=api_key)
            kwargs: dict = {
                "model": model,
                "system_instruction": system_instruction,
                "input": steps,
                "stream": True,
                "store": False,
            }
            if gen_config:
                kwargs["generation_config"] = gen_config

            stream = client.interactions.create(**kwargs)
            emitted = False
            for event in stream:
                event_type = getattr(event, "event_type", None)
                if event_type == "step.delta":
                    delta = getattr(event, "delta", None)
                    if delta and getattr(delta, "type", None) == "text":
                        text_chunk = getattr(delta, "text", "") or ""
                        if text_chunk:
                            emitted = True
                            loop.call_soon_threadsafe(queue.put_nowait, ("chunk", text_chunk))
                elif event_type == "interaction.completed" and not emitted:
                    interaction = getattr(event, "interaction", None)
                    fallback_text = getattr(interaction, "output_text", None) if interaction else None
                    if fallback_text:
                        loop.call_soon_threadsafe(queue.put_nowait, ("chunk", fallback_text))
            loop.call_soon_threadsafe(queue.put_nowait, ("done", None))
        except Exception as exc:
            loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

    threading.Thread(target=_worker, daemon=True).start()

    while True:
        kind, payload = await queue.get()
        if kind == "chunk" and isinstance(payload, str):
            yield payload
        elif kind == "error":
            assert isinstance(payload, Exception)
            raise payload
        elif kind == "done":
            break


async def _stream_openai_compatible(scene: Scene, config: AppConfig) -> AsyncIterator[str]:
    base_url = config.local_base_url.strip().rstrip("/")
    if not base_url:
        raise LLMConfigError("Local / OpenAI-compatible Base URL cannot be empty.")

    system_instruction = assemble_system_instruction(config, scene)
    messages: list[dict[str, str]] = [{"role": "system", "content": system_instruction}]

    if not scene.messages:
        messages.append(
            {
                "role": "user",
                "content": (
                    f"[COLD OPEN — {scene.episode_code}: {scene.slugline}]\n"
                    f"{scene.scene_context or scene.title}\n"
                    "Write Jim's opening cold-open action and greeting to start the episode."
                ),
            }
        )
    else:
        if scene.messages[0].role == "assistant":
            messages.append(
                {
                    "role": "user",
                    "content": f"[COLD OPEN — {scene.episode_code}: {scene.slugline}]\n{scene.scene_context or scene.title}",
                }
            )
        for msg in scene.messages:
            text = msg.content.strip()
            if msg.role == "user" and msg.director_note and msg.director_note.strip():
                text = f"[Director's Note for Jim's reaction: {msg.director_note.strip()}]\n{text}"
            messages.append({"role": msg.role, "content": text})

    headers = {"Content-Type": "application/json"}
    api_key = resolve_local_api_key(config)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload = {
        "model": config.local_model.strip() or "gemma3:12b",
        "messages": messages,
        "temperature": config.temperature,
        "stream": True,
    }

    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream(
            "POST",
            f"{base_url}/chat/completions",
            headers=headers,
            json=payload,
        ) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="replace")
                raise RuntimeError(f"Endpoint returned HTTP {resp.status_code}: {body[:280]}")
            async for line in resp.aiter_lines():
                line = line.strip()
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_str)
                    choices = chunk.get("choices") or []
                    if choices:
                        delta_text = (choices[0].get("delta") or {}).get("content") or ""
                        if delta_text:
                            yield delta_text
                except json.JSONDecodeError:
                    continue


async def stream_jim_reply(scene: Scene, config: AppConfig) -> AsyncIterator[str]:
    if config.provider == "openai_compatible":
        async for chunk in _stream_openai_compatible(scene, config):
            yield chunk
    else:
        async for chunk in _stream_gemini(scene, config):
            yield chunk
