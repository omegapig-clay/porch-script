// Porch Script — Episodic Season 1 Browser Edition (GitHub Pages)

import {
  CHEMISTRY_DIRECTIVES,
  DEFAULT_SYSTEM_PROMPT,
  FILLER_EPISODE_INSTRUCTIONS,
  RECAP_SYSTEM_PROMPT,
  SCENE_STARTERS,
  SURPRISE_EPISODE_INSTRUCTIONS,
} from "./prompts.js?v=20261226l";

const NATURAL_CADENCE_RULE =
  "- Stay on **ONE conversational beat at a time**—never stack unrelated topics or rush the scene forward before your neighbor gets to react.\n" +
  "- **Vary your endings organically (0 to 2 questions max, strictly on that single topic):** Avoid the robotic habit of ending every turn with a question! Often (~half the time), ask **zero questions**—just react, tease back, make an observation, or let a physical beat/look hang in the air so he can steer. When curious, 1 question or a natural two-part follow-up on the *same* moment is fine, just never interrogate across multiple subjects at once.";

const REPLY_LENGTH_RULES = {
  snappy: {
    maxTokens: 185,
    prompt:
      "### REPLY LENGTH & NATURAL CADENCE\n" +
      "- Keep replies ULTRA-SNAPPY for rapid phone back-and-forth: **1 brief *action* beat + 1 to 3 short spoken sentences (roughly 35–70 words total)**.\n" +
      NATURAL_CADENCE_RULE,
  },
  tight: {
    maxTokens: 280,
    prompt:
      "### REPLY LENGTH & NATURAL CADENCE\n" +
      "- Keep replies tight, punchy, and easy to read on a narrow phone screen: **1 to 2 short paragraphs max (roughly 55–115 words total)**.\n" +
      NATURAL_CADENCE_RULE,
  },
  extended: {
    maxTokens: 460,
    prompt:
      "### REPLY LENGTH & NATURAL CADENCE\n" +
      "- Write 2 to 3 expressive paragraphs (~120–195 words) for richer atmosphere.\n" +
      NATURAL_CADENCE_RULE,
  },
};

const STORAGE_KEYS = {
  config: "porch_script_config_v2",
  legacyConfig: "porch_script_config_v1",
  secrets: "porch_script_secrets_v1",
  scenes: "porch_script_scenes_v2",
};

const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions";

const el = (id) => document.getElementById(id);
const on = (id, evt, fn) => {
  const node = el(id);
  if (node) node.addEventListener(evt, fn);
};

function newId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  return `${prefix}_${rand}`;
}

function nowIso() {
  return new Date().toISOString();
}

function getStarterById(id) {
  return SCENE_STARTERS.find((s) => s.id === id) || null;
}

function getNextStarter(starterId, completedStarters = null) {
  const idx = SCENE_STARTERS.findIndex((s) => s.id === starterId);
  if (idx >= 0 && idx + 1 < SCENE_STARTERS.length) {
    return SCENE_STARTERS[idx + 1];
  }
  if (Array.isArray(completedStarters)) {
    const done = new Set(completedStarters);
    return SCENE_STARTERS.find((s) => !done.has(s.id)) || null;
  }
  return null;
}

function getCurrentStageAnchor() {
  // If currently inside a main episode, anchor to it; otherwise anchor to the latest completed main episode (or Ep 1)
  if (state.activeScene) {
    const direct = getStarterById(state.activeScene.starter_id);
    if (direct) return direct;
  }
  const done = new Set(state.config.completed_starters || []);
  let anchor = SCENE_STARTERS[0];
  for (const st of SCENE_STARTERS) {
    if (done.has(st.id)) anchor = st;
  }
  return anchor;
}

function defaultConfig() {
  return {
    provider: "openrouter",
    gemini_model: "gemini-helium",
    thinking_level: "minimal",
    local_base_url: "https://openrouter.ai/api/v1",
    local_model: "deepseek/deepseek-chat",
    reply_length: "tight",
    boundary_mode: "standard",
    dial4_prompt: "",
    include_prefs: "",
    avoid_prefs: "",
    custom_tone: "",
    temperature: 0.85,
    chemistry_level: 1,
    system_prompt: DEFAULT_SYSTEM_PROMPT,
    theme: "amber-dark",
    completed_starters: [],
    story_memories: [],
    persona: {
      name: "Sam",
      pronouns: "he/him",
      car: "'93 Jeep Grand Cherokee",
      appearance: "",
      notes:
        "Recently traded Houston/Dallas city noise for a quiet brick house right next door to Jim " +
        "in Medford, arriving solo with a U-Haul trailer hitched behind his '93 Jeep Grand Cherokee.",
    },
  };
}

function loadConfig() {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEYS.config) ||
      localStorage.getItem(STORAGE_KEYS.legacyConfig);
    if (!raw) return defaultConfig();
    const parsed = JSON.parse(raw);
    const base = defaultConfig();
    const mergedPersona = { ...base.persona, ...(parsed.persona || {}) };

    if (mergedPersona.car === "'87 Buick LeSabre with a stubborn alternator") {
      mergedPersona.car = "'93 Jeep Grand Cherokee";
      mergedPersona.notes = base.persona.notes;
    }

    // Strictly preserve any custom system_prompt or fields the user already saved on their device
    const preservedPrompt = (parsed.system_prompt || "").trim() || DEFAULT_SYSTEM_PROMPT;

    return {
      ...base,
      ...parsed,
      reply_length: parsed.reply_length || "tight",
      system_prompt: preservedPrompt,
      completed_starters: Array.isArray(parsed.completed_starters) ? parsed.completed_starters : [],
      story_memories: Array.isArray(parsed.story_memories) ? parsed.story_memories : [],
      persona: mergedPersona,
    };
  } catch {
    return defaultConfig();
  }
}

function saveConfig(cfg) {
  localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(cfg));
}

function loadSecrets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.secrets);
    if (!raw) return { gemini_api_key: "", local_api_key: "" };
    return { gemini_api_key: "", local_api_key: "", ...JSON.parse(raw) };
  } catch {
    return { gemini_api_key: "", local_api_key: "" };
  }
}

function saveSecrets(secrets) {
  localStorage.setItem(STORAGE_KEYS.secrets, JSON.stringify(secrets));
}

function createSceneFromStarter(starterId, chemistryOverride = null) {
  const starter = getStarterById(starterId) || SCENE_STARTERS[0];
  const ts = nowIso();
  return {
    id: newId("scn"),
    episode_code: starter.code,
    title: starter.title,
    slugline: starter.slugline,
    starter_id: starter.id,
    relationship_stage: starter.relationship_stage,
    scene_context: starter.scene_context,
    chemistry_level: chemistryOverride || starter.default_chemistry || 1,
    completed: false,
    recap_summary: "",
    messages: [
      {
        id: newId("msg"),
        role: "assistant",
        content: starter.opening_message,
        director_note: null,
        created_at: ts,
      },
    ],
    created_at: ts,
    updated_at: ts,
  };
}

function loadScenes() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.scenes);
    if (!raw) {
      const seeded = [createSceneFromStarter("ep01_moving_day")];
      saveScenes(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const seeded = [createSceneFromStarter("ep01_moving_day")];
      saveScenes(seeded);
      return seeded;
    }
    // If user only had the untouched 1-turn pre-arc garage seed, upgrade cleanly to S01E01 Moving Day Pilot!
    if (
      parsed.length === 1 &&
      parsed[0].starter_id === "saturday_garage" &&
      parsed[0].messages?.length === 1
    ) {
      const seeded = [createSceneFromStarter("ep01_moving_day")];
      saveScenes(seeded);
      return seeded;
    }
    return parsed.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  } catch {
    const seeded = [createSceneFromStarter("ep01_moving_day")];
    saveScenes(seeded);
    return seeded;
  }
}

function saveScenes(scenes) {
  const sorted = [...scenes].sort((a, b) =>
    (b.updated_at || "").localeCompare(a.updated_at || "")
  );
  localStorage.setItem(STORAGE_KEYS.scenes, JSON.stringify(sorted));
}

const state = {
  config: loadConfig(),
  secrets: loadSecrets(),
  scenes: [],
  activeScene: null,
  isStreaming: false,
};

// ---- Prompt, Continuity Memory & Stateless Steps Assembly ----

function assembleSystemInstruction(config, scene) {
  const p = config.persona || {};
  const chem = CHEMISTRY_DIRECTIVES[scene.chemistry_level] || CHEMISTRY_DIRECTIVES[2];
  const starter = getStarterById(scene.starter_id);
  const stageText = scene.relationship_stage || starter?.relationship_stage || "";
  const isPilot = scene.starter_id === "ep01_moving_day";
  const rawName = (p.name || "Sam").trim();
  const nameLine = isPilot
    ? `${rawName} (NOTE: In this Pilot episode, Jim does NOT know his name yet until he introduces himself in dialogue!)`
    : rawName;

  const useCustomBoundaries =
    config.boundary_mode === "custom" || Number(scene.chemistry_level) === 4;

  let basePrompt = (config.system_prompt || DEFAULT_SYSTEM_PROMPT).trim();
  if (useCustomBoundaries) {
    basePrompt = basePrompt
      .split("\n")
      .filter((line) => !line.trim().startsWith("- **Tone & Rating Boundaries:**"))
      .join("\n")
      .trim();
  }

  let personaBlock =
    "### THE NEIGHBOR (USER'S CHARACTER)\n" +
    `- **Name:** ${nameLine}\n` +
    `- **Pronouns:** ${(p.pronouns || "he/him").trim()}\n` +
    `- **Vehicle:** ${(p.car || "'93 Jeep Grand Cherokee").trim()}\n`;
  if ((p.appearance || "").trim()) {
    personaBlock += `- **Appearance & Vibe:** ${p.appearance.trim()}\n`;
  }
  personaBlock += `- **Backstory:** ${(p.notes || "").trim()}`;

  const blocks = [basePrompt, personaBlock];

  const memories = (config.story_memories || []).filter(
    (m) => m.scene_id !== scene.id && (m.summary || "").trim()
  );
  if (memories.length > 0) {
    const memLines = memories.map(
      (m) => `**${m.episode_code || "EP"} — ${m.title}:**\n${m.summary.trim()}`
    );
    blocks.push(
      '### PREVIOUSLY ON "AFTER HOURS IN MEDFORD" (CONTINUITY MEMORY FROM EARLIER EPISODES)\n' +
        "Remember and organically honor these established events, jokes, favors, and relationship beats:\n\n" +
        memLines.join("\n\n")
    );
  }

  const sceneLines = [
    "### CURRENT EPISODE & SCENE SETTING",
    `- **Episode:** ${scene.episode_code || "EP"} — ${scene.title}`,
    `- **Slugline:** ${scene.slugline}`,
    `- **Scene Premise:** ${scene.scene_context || scene.title}`,
  ];
  if (stageText) {
    sceneLines.push(`- **Current Relationship Stage:** ${stageText}`);
  }
  blocks.push(sceneLines.join("\n"));

  if (Number(scene.chemistry_level) === 4) {
    const customDialText =
      (config.dial4_prompt || "").trim() ||
      "Follow the user's custom preferences, chemistry direction, and tone notes below while keeping Jim's warm East Texas voice and personality intact.";
    blocks.push(`### ACTIVE CHEMISTRY DIAL — LEVEL 4: CUSTOM USER CHEMISTRY\n${customDialText}`);
  } else {
    let chemPrompt = chem.prompt;
    if (useCustomBoundaries) {
      chemPrompt = chemPrompt.replace(/\s*\(keeping strictly non-explicit\)/gi, "");
    }
    blocks.push(chemPrompt);
  }

  const customRuleLines = [];
  if ((config.include_prefs || "").trim()) {
    customRuleLines.push(`**Preferences & Elements to Include:**\n${config.include_prefs.trim()}`);
  }
  if ((config.avoid_prefs || "").trim()) {
    customRuleLines.push(`**Hard Limits / Strictly Avoid:**\n${config.avoid_prefs.trim()}`);
  }
  if ((config.custom_tone || "").trim()) {
    customRuleLines.push(`**Writing Style & Pacing Notes:**\n${config.custom_tone.trim()}`);
  }
  if (customRuleLines.length > 0) {
    blocks.push(`### USER-DEFINED SCENE PREFERENCES & BOUNDARIES\n${customRuleLines.join("\n\n")}`);
  }

  const lengthRule = REPLY_LENGTH_RULES[config.reply_length] || REPLY_LENGTH_RULES.tight;
  blocks.push(lengthRule.prompt);

  return blocks.join("\n\n");
}

function getColdOpenPromptForEmptyScene(scene) {
  if (scene.is_filler) return FILLER_EPISODE_INSTRUCTIONS;
  if (scene.is_surprise) return SURPRISE_EPISODE_INSTRUCTIONS;
  const epCode = scene.episode_code || "EP";
  return (
    `[COLD OPEN — ${epCode}: ${scene.slugline}]\n${scene.scene_context || scene.title}\n` +
    "Write Jim's opening cold-open action and greeting to start the episode."
  );
}

function buildGeminiSteps(scene) {
  const epCode = scene.episode_code || "EP";
  const steps = [];
  if (!scene.messages || scene.messages.length === 0) {
    steps.push({
      type: "user_input",
      content: [{ type: "text", text: getColdOpenPromptForEmptyScene(scene) }],
    });
    return steps;
  }

  if (scene.messages[0].role === "assistant") {
    steps.push({
      type: "user_input",
      content: [
        {
          type: "text",
          text: `[COLD OPEN — ${epCode}: ${scene.slugline}]\n${scene.scene_context || scene.title}`,
        },
      ],
    });
  }

  for (const msg of scene.messages) {
    const stepType = msg.role === "user" ? "user_input" : "model_output";
    let text = (msg.content || "").trim();
    if (msg.role === "user" && msg.director_note && msg.director_note.trim()) {
      text = `[Director's Note for Jim's reaction: ${msg.director_note.trim()}]\n${text}`;
    }
    if (steps.length > 0 && steps[steps.length - 1].type === stepType) {
      steps[steps.length - 1].content[0].text += `\n\n${text}`;
    } else {
      steps.push({
        type: stepType,
        content: [{ type: "text", text }],
      });
    }
  }
  return steps;
}

function extractGoogleApiError(errBody, status) {
  let detail = `Gemini API error (HTTP ${status})`;
  try {
    const parsed = JSON.parse(errBody);
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    if (errObj?.message) {
      detail = errObj.message;
    }
  } catch {
    if (errBody) detail += `: ${errBody.slice(0, 200)}`;
  }
  return detail;
}

function buildGeminiGenerationConfig(model, config, isOpening = false) {
  const lengthRule = REPLY_LENGTH_RULES[config.reply_length] || REPLY_LENGTH_RULES.tight;
  const maxOut = isOpening ? Math.max(360, lengthRule.maxTokens) : lengthRule.maxTokens;
  const modelLower = model.toLowerCase();
  if (
    modelLower.includes("gemini-4") ||
    modelLower.includes("gemini-helium") ||
    modelLower.includes("gemini-3.8") ||
    modelLower.includes("gemini-3.6")
  ) {
    return {
      thinking_level: config.thinking_level || "minimal",
      max_output_tokens: maxOut,
    };
  }
  return {
    temperature: config.temperature ?? 0.85,
    max_output_tokens: maxOut,
  };
}

async function generateRecapSummaryBrowser(scene, config, secrets) {
  const neighbor = (config.persona?.name || "Sam").toUpperCase();
  const transcript = scene.messages
    .map((m) => `${m.role === "assistant" ? "JIM" : neighbor}: ${(m.content || "").trim()}`)
    .join("\n\n");
  const promptInput = `Episode: ${scene.episode_code || "EP"} — ${scene.title} (${scene.slugline})\n\nTranscript:\n${transcript}`;

  if (config.provider === "openai_compatible" || config.provider === "openrouter") {
    const baseUrl =
      config.provider === "openrouter"
        ? "https://openrouter.ai/api/v1"
        : (config.local_base_url || "").trim().replace(/\/+$/, "");
    const headers = { "Content-Type": "application/json" };
    if (secrets.local_api_key) headers.Authorization = `Bearer ${secrets.local_api_key.trim()}`;
    if (config.provider === "openrouter") {
      headers["HTTP-Referer"] = window.location.origin;
      headers["X-Title"] = "Porch Script";
    }
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: (config.local_model || "deepseek/deepseek-chat").trim(),
        messages: [
          { role: "system", content: RECAP_SYSTEM_PROMPT },
          { role: "user", content: promptInput },
        ],
        temperature: 0.4,
        stream: false,
      }),
    });
    if (!resp.ok) throw new Error(`Recap HTTP ${resp.status}`);
    const data = await resp.json();
    return (data.choices?.[0]?.message?.content || "").trim();
  }

  const apiKey = (secrets.gemini_api_key || "").trim();
  if (!apiKey) {
    throw new Error("Paste your GEMINI_API_KEY in Settings (or type a quick manual recap below).");
  }
  const model = (config.gemini_model || "gemini-4-neon").trim();
  const resp = await fetch(GEMINI_INTERACTIONS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model,
      system_instruction: RECAP_SYSTEM_PROMPT,
      input: promptInput,
      generation_config: buildGeminiGenerationConfig(model, config, !scene.messages?.length),
      store: false,
    }),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Gemini recap error (${resp.status}): ${txt.slice(0, 180)}`);
  }
  const data = await resp.json();
  if (data.output_text) return data.output_text.trim();
  const steps = data.steps || [];
  const textParts = [];
  for (const st of steps) {
    if (st.type === "model_output") {
      for (const part of st.content || []) {
        if (part.type === "text" && part.text) textParts.push(part.text);
      }
    }
  }
  return textParts.join("").trim();
}

async function* streamGeminiBrowser(scene, config, apiKey) {
  const model = (config.gemini_model || "gemini-4-neon").trim();
  const resp = await fetch(GEMINI_INTERACTIONS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model,
      system_instruction: assembleSystemInstruction(config, scene),
      input: buildGeminiSteps(scene),
      generation_config: buildGeminiGenerationConfig(model, config, !scene.messages?.length),
      stream: true,
      store: false,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(extractGoogleApiError(errBody, resp.status));
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let emitted = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || "";

    for (const block of blocks) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim());
      if (!dataLines.length) continue;
      const jsonStr = dataLines.join("\n");
      if (!jsonStr || jsonStr === "[DONE]") continue;

      const evt = JSON.parse(jsonStr);
      if (evt.event_type === "step.delta" && evt.delta?.type === "text" && evt.delta.text) {
        emitted = true;
        yield evt.delta.text;
      } else if (evt.event_type === "error") {
        throw new Error(evt.error?.message || "Gemini stream error");
      } else if (evt.event_type === "interaction.completed" && !emitted && evt.interaction?.output_text) {
        yield evt.interaction.output_text;
      }
    }
  }
}

async function* streamOpenAICompatibleBrowser(scene, config, apiKey) {
  const isOpenRouter = config.provider === "openrouter";
  const baseUrl = isOpenRouter
    ? "https://openrouter.ai/api/v1"
    : (config.local_base_url || "").trim().replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Endpoint Base URL cannot be empty.");

  const messages = [
    { role: "system", content: assembleSystemInstruction(config, scene) },
  ];
  if (!scene.messages.length) {
    messages.push({
      role: "user",
      content: getColdOpenPromptForEmptyScene(scene),
    });
  } else {
    if (scene.messages[0].role === "assistant") {
      messages.push({
        role: "user",
        content: `[COLD OPEN — ${scene.episode_code}: ${scene.slugline}]\n${scene.scene_context || scene.title}`,
      });
    }
    for (const msg of scene.messages) {
      let text = (msg.content || "").trim();
      if (msg.role === "user" && msg.director_note) {
        text = `[Director's Note for Jim's reaction: ${msg.director_note}]\n${text}`;
      }
      messages.push({ role: msg.role, content: text });
    }
  }

  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (isOpenRouter) {
    headers["HTTP-Referer"] = window.location.origin;
    headers["X-Title"] = "Porch Script";
  }

  const lengthRule = REPLY_LENGTH_RULES[config.reply_length] || REPLY_LENGTH_RULES.tight;
  const maxOut = !scene.messages.length ? Math.max(360, lengthRule.maxTokens) : lengthRule.maxTokens;

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: (config.local_model || "deepseek/deepseek-chat").trim(),
      messages,
      temperature: config.temperature ?? 0.85,
      max_tokens: maxOut,
      stream: true,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    let msg = `API HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(errText);
      msg = parsed.error?.message || msg;
    } catch {
      if (errText) msg += `: ${errText.slice(0, 200)}`;
    }
    throw new Error(msg);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        // skip partial line
      }
    }
  }
}

// ---- Script HTML Formatting ----

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatScriptContent(rawText) {
  if (!rawText) return "";
  const paragraphs = rawText.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const trimmed = para.trim();
      if (!trimmed) return "";

      if (
        trimmed.startsWith("*") &&
        trimmed.endsWith("*") &&
        trimmed.length > 2 &&
        !trimmed.slice(1, -1).includes("*")
      ) {
        const inner = escapeHtml(trimmed.slice(1, -1).trim()).replace(/\n/g, "<br>");
        return `<div class="stage-direction-block">${inner}</div>`;
      }

      let escaped = escapeHtml(trimmed);
      escaped = escaped.replace(/\*([^*\n]+)\*/g, '<em class="stage-direction">$1</em>');
      const starCount = (escaped.match(/\*/g) || []).length;
      if (starCount % 2 === 1) {
        escaped = escaped.replace(/\*([^*]+)$/, '<em class="stage-direction">$1</em>');
      }
      escaped = escaped.replace(/\n/g, "<br>");
      return `<p>${escaped}</p>`;
    })
    .join("");
}

// ---- UI State Helpers ----

function showError(msg) {
  el("errorBannerText").textContent = msg;
  el("errorBanner").classList.remove("hidden");
}

function hideError() {
  el("errorBanner").classList.add("hidden");
}

function applyTheme(theme) {
  const active = theme === "cream-script" ? "cream-script" : "amber-dark";
  document.documentElement.setAttribute("data-theme", active);
  const isCompact = window.innerWidth <= 520;
  el("themeToggleLabel").textContent =
    active === "amber-dark"
      ? isCompact
        ? "📜"
        : "📜 Script Paper"
      : isCompact
      ? "🌙"
      : "🌙 Porch Light";
  const metaTheme = el("metaThemeColor");
  if (metaTheme) {
    metaTheme.setAttribute("content", active === "amber-dark" ? "#1a1410" : "#e3d7c3");
  }
}

function syncConfigStatusUI() {
  applyTheme(state.config.theme);
  const p = state.config.persona || {};
  el("personaChipText").textContent = `Playing as ${p.name || "Sam"} (${p.pronouns || "he/him"})`;
  el("journalCount").textContent = String((state.config.story_memories || []).length);

  const hasGeminiKey = Boolean((state.secrets.gemini_api_key || "").trim());
  const hasLocalKey = Boolean((state.secrets.local_api_key || "").trim());
  const needsKey =
    (state.config.provider === "gemini" && !hasGeminiKey) ||
    (state.config.provider === "openrouter" && !hasLocalKey);
  el("keyWarningDot").classList.toggle("hidden", !needsKey);
  const banner = el("apiKeyBanner");
  banner.classList.toggle("hidden", !needsKey);
  if (needsKey) {
    const label = state.config.provider === "openrouter" ? "OpenRouter API Key" : "GEMINI_API_KEY";
    banner.querySelector("div").innerHTML =
      `<strong>Setup Needed:</strong> Paste your <code>${label}</code> in Settings. It saves privately in this browser's local storage only.`;
  }
}

function syncChemistryDialUI(level) {
  const lvl = Number(level) || 1;
  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.level) === lvl);
  });
  if (lvl === 4) {
    el("chemistryHint").textContent = "Dial 4: Custom Preferences Active";
  } else {
    const directive = CHEMISTRY_DIRECTIVES[lvl] || CHEMISTRY_DIRECTIVES[2];
    el("chemistryHint").textContent = directive.hint;
  }
}

function setSidebarCollapsed(collapsed) {
  el("sidebar").classList.toggle("collapsed", collapsed);
  const showScrim = !collapsed && window.innerWidth <= 740;
  el("sidebarScrim").classList.toggle("hidden", !showScrim);
}

function toggleSidebar() {
  setSidebarCollapsed(!el("sidebar").classList.contains("collapsed"));
}

function persistActiveScene() {
  if (!state.activeScene) return;
  state.activeScene.updated_at = nowIso();
  state.scenes = [
    state.activeScene,
    ...state.scenes.filter((s) => s.id !== state.activeScene.id),
  ];
  saveScenes(state.scenes);
  renderEpisodeList();
}

function renderPreviouslyOnBanner() {
  const box = el("previouslyOnBox");
  const list = el("previouslyOnList");
  const memories = (state.config.story_memories || []).filter(
    (m) => m.scene_id !== state.activeScene?.id && (m.summary || "").trim()
  );

  if (!memories.length) {
    box.classList.add("hidden");
    return;
  }

  box.classList.remove("hidden");
  el("previouslyOnCount").textContent = String(memories.length);
  list.innerHTML = memories
    .map(
      (m) => `
      <li class="previously-on-item">
        <strong>${escapeHtml(m.episode_code || "EP")} · ${escapeHtml(m.title)}</strong>
        <div>${escapeHtml(m.summary)}</div>
      </li>
    `
    )
    .join("");
}

function renderEpisodeList() {
  const container = el("episodeList");
  el("episodeCount").textContent = String(state.scenes.length);
  container.innerHTML = "";

  state.scenes.forEach((scn) => {
    const lastText =
      scn.messages && scn.messages.length
        ? scn.messages[scn.messages.length - 1].content
        : scn.scene_context || scn.slugline;
    const cleanPreview = lastText.replace(/\*/g, "").replace(/\s+/g, " ").trim().slice(0, 92);

    const item = document.createElement("div");
    item.className = `episode-item${state.activeScene?.id === scn.id ? " active" : ""}`;
    item.innerHTML = `
      <div class="episode-item-top">
        <div class="episode-item-title">
          <span class="ep-code-badge">${escapeHtml(scn.episode_code || "EP")}</span>
          ${scn.completed ? `<span class="ep-done-badge">✓ Wrapped</span>` : ""}
          <div style="margin-top:4px;">${escapeHtml(scn.title)}</div>
        </div>
        <button class="episode-delete-btn" data-delete-id="${scn.id}" title="Delete episode" type="button">✕</button>
      </div>
      <div class="episode-item-meta">
        <span>Dial ${scn.chemistry_level || 1}</span>
        <span>·</span>
        <span>${scn.messages.length} ${scn.messages.length === 1 ? "turn" : "turns"}</span>
      </div>
      <div class="episode-item-preview">${escapeHtml(cleanPreview)}${lastText.length > 92 ? "…" : ""}</div>
    `;
    item.addEventListener("click", (e) => {
      if (e.target.closest("[data-delete-id]")) return;
      if (state.isStreaming) return;
      state.activeScene = scn;
      renderEpisodeList();
      renderActiveScene(true);
      if (window.innerWidth <= 740) setSidebarCollapsed(true);
    });
    item.querySelector("[data-delete-id]").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!confirm(`Delete episode "${scn.title}"?`)) return;
      state.scenes = state.scenes.filter((s) => s.id !== scn.id);
      if (!state.scenes.length) {
        state.scenes = [createSceneFromStarter("ep01_moving_day")];
      }
      saveScenes(state.scenes);
      if (state.activeScene?.id === scn.id) {
        state.activeScene = state.scenes[0];
      }
      renderEpisodeList();
      renderActiveScene(true);
    });
    container.appendChild(item);
  });
}

function scrollStageToBottom() {
  const scroller = el("scriptScroll");
  scroller.scrollTop = scroller.scrollHeight;
}

function renderActiveScene(scrollToBottom = true) {
  const scn = state.activeScene;
  if (!scn) return;

  el("activeEpCode").textContent = scn.episode_code || "EP";
  el("activeSlugline").textContent = scn.slugline;
  el("activeSceneTitle").textContent = scn.title;
  el("pageSlugline").textContent = `${scn.episode_code || "EP"} · ${scn.slugline}`;
  syncChemistryDialUI(scn.chemistry_level);
  renderPreviouslyOnBanner();

  const userName = (state.config.persona?.name || "Sam").toUpperCase();
  const turnsEl = el("turnsContainer");
  turnsEl.innerHTML = "";

  if (!scn.messages.length && !state.isStreaming) {
    const emptyCard = document.createElement("div");
    emptyCard.className = "empty-stage-card";
    emptyCard.innerHTML = `
      <p>Cameras are ready to roll on <strong>${escapeHtml(scn.episode_code || "EP")}</strong>.</p>
      <button class="btn btn-primary" type="button" id="btnRollEmptyColdOpen">🎬 Roll Cold Open Script</button>
    `;
    emptyCard.querySelector("#btnRollEmptyColdOpen").addEventListener("click", () => {
      streamNextTurn();
    });
    turnsEl.appendChild(emptyCard);
  }

  scn.messages.forEach((msg, idx) => {
    const isJim = msg.role === "assistant";
    const isLastJim = isJim && idx === scn.messages.length - 1;

    const article = document.createElement("article");
    article.className = `script-turn ${isJim ? "turn-jim" : "turn-user"}`;

    const directorHtml = msg.director_note
      ? `<div class="director-cue-tag">🎬 Director's Note: ${escapeHtml(msg.director_note)}</div>`
      : "";

    article.innerHTML = `
      <div class="turn-header">
        <span class="character-cue">${isJim ? "JIM MCALLISTER" : escapeHtml(userName)}</span>
        <div class="turn-actions">
          ${isLastJim ? `<button class="turn-action-btn" data-retake type="button">🎬 Retake</button>` : ""}
          <button class="turn-action-btn" data-edit type="button">Edit</button>
        </div>
      </div>
      ${directorHtml}
      <div class="turn-body">${formatScriptContent(msg.content)}</div>
    `;

    article.querySelector("[data-edit]").addEventListener("click", () =>
      openInlineEdit(article, msg, idx)
    );
    const retakeBtn = article.querySelector("[data-retake]");
    if (retakeBtn) retakeBtn.addEventListener("click", () => handleRetake());

    turnsEl.appendChild(article);
  });

  el("btnRetakeBottom").disabled = state.isStreaming || !scn.messages.length;
  if (scrollToBottom) scrollStageToBottom();
}

function openInlineEdit(article, msg, idx) {
  if (state.isStreaming) return;
  const bodyEl = article.querySelector(".turn-body");
  if (article.querySelector(".inline-edit-box")) return;

  const isUser = msg.role === "user";
  const box = document.createElement("div");
  box.className = "inline-edit-box";
  box.innerHTML = `
    <textarea class="inline-edit-textarea">${escapeHtml(msg.content)}</textarea>
    <div class="inline-edit-actions">
      <button class="btn btn-ghost btn-sm" data-cancel type="button">Cancel</button>
      <button class="btn btn-ghost btn-sm" data-save type="button">Save Edit</button>
      ${
        isUser
          ? `<button class="btn btn-primary btn-sm" data-replay type="button">Save &amp; Replay Jim's Line 🎬</button>`
          : ""
      }
    </div>
  `;

  bodyEl.classList.add("hidden");
  article.appendChild(box);
  const ta = box.querySelector("textarea");
  ta.focus();

  box.querySelector("[data-cancel]").addEventListener("click", () => {
    box.remove();
    bodyEl.classList.remove("hidden");
  });

  box.querySelector("[data-save]").addEventListener("click", () => {
    const val = ta.value.trim();
    if (!val) return;
    msg.content = val;
    persistActiveScene();
    renderActiveScene(false);
  });

  const replayBtn = box.querySelector("[data-replay]");
  if (replayBtn) {
    replayBtn.addEventListener("click", async () => {
      const val = ta.value.trim();
      if (!val) return;
      msg.content = val;
      state.activeScene.messages = state.activeScene.messages.slice(0, idx + 1);
      persistActiveScene();
      renderActiveScene(true);
      await streamNextTurn();
    });
  }
}

// ---- Streaming Execution ----

async function streamNextTurn() {
  if (state.isStreaming || !state.activeScene) return;

  if (state.config.provider === "gemini" && !(state.secrets.gemini_api_key || "").trim()) {
    showError("Paste your GEMINI_API_KEY in Settings first (saved locally in this browser).");
    openSettingsModal();
    return;
  }
  if (state.config.provider === "openrouter" && !(state.secrets.local_api_key || "").trim()) {
    showError("Paste your OpenRouter API Key (sk-or-...) in Settings first.");
    openSettingsModal();
    return;
  }

  hideError();
  state.isStreaming = true;
  el("btnSend").disabled = true;
  el("btnRetakeBottom").disabled = true;

  const turnsEl = el("turnsContainer");
  const liveArticle = document.createElement("article");
  liveArticle.className = "script-turn turn-jim";
  liveArticle.innerHTML = `
    <div class="turn-header">
      <span class="character-cue">JIM MCALLISTER</span>
    </div>
    <div class="turn-body streaming-cursor"><em class="stage-direction">Jim takes a breath…</em></div>
  `;
  turnsEl.appendChild(liveArticle);
  const liveBody = liveArticle.querySelector(".turn-body");
  scrollStageToBottom();

  let accumulated = "";

  try {
    const generator =
      state.config.provider === "openai_compatible" || state.config.provider === "openrouter"
        ? streamOpenAICompatibleBrowser(
            state.activeScene,
            state.config,
            (state.secrets.local_api_key || "").trim()
          )
        : streamGeminiBrowser(
            state.activeScene,
            state.config,
            (state.secrets.gemini_api_key || "").trim()
          );

    const expectsGeneratedHeader =
      (state.activeScene.is_surprise || state.activeScene.is_filler) &&
      state.activeScene.messages.length === 0;

    for await (const delta of generator) {
      accumulated += delta;
      if (expectsGeneratedHeader) {
        const divIdx = accumulated.indexOf("---");
        if (divIdx === -1) {
          liveBody.innerHTML = `<em class="stage-direction">Setting the scene in Medford…</em>`;
        } else {
          const headerBlock = accumulated.slice(0, divIdx);
          const bodyPreview = accumulated.slice(divIdx + 3).trimStart();
          const tMatch = headerBlock.match(/TITLE:\s*(.+)/i);
          const sMatch = headerBlock.match(/SLUGLINE:\s*(.+)/i);
          if (tMatch?.[1]) el("activeSceneTitle").textContent = tMatch[1].trim();
          if (sMatch?.[1]) {
            const cleanSlug = sMatch[1].trim().toUpperCase();
            el("activeSlugline").textContent = cleanSlug;
            el("pageSlugline").textContent = `${state.activeScene.episode_code} · ${cleanSlug}`;
          }
          liveBody.innerHTML = formatScriptContent(bodyPreview);
        }
      } else {
        liveBody.innerHTML = formatScriptContent(accumulated);
      }
      scrollStageToBottom();
    }

    let finalReply = accumulated.trim();
    if (!finalReply) {
      throw new Error("Model returned an empty response.");
    }

    // Parse TITLE: / SLUGLINE: header if this was an AI-generated Filler or Surprise cold open
    if (expectsGeneratedHeader) {
      const dividerIdx = finalReply.indexOf("---");
      if (dividerIdx !== -1) {
        const headerBlock = finalReply.slice(0, dividerIdx);
        const bodyBlock = finalReply.slice(dividerIdx + 3).trim();
        const titleMatch = headerBlock.match(/TITLE:\s*(.+)/i);
        const slugMatch = headerBlock.match(/SLUGLINE:\s*(.+)/i);
        if (titleMatch?.[1]) state.activeScene.title = titleMatch[1].trim();
        if (slugMatch?.[1]) state.activeScene.slugline = slugMatch[1].trim().toUpperCase();
        if (bodyBlock) finalReply = bodyBlock;
      }
      state.activeScene.is_surprise = false;
      state.activeScene.is_filler = false;
    }

    state.activeScene.messages.push({
      id: newId("msg"),
      role: "assistant",
      content: finalReply,
      director_note: null,
      created_at: nowIso(),
    });
    persistActiveScene();
  } catch (err) {
    liveArticle.remove();
    showError(err.message || "Error communicating with LLM endpoint.");
  } finally {
    state.isStreaming = false;
    el("btnSend").disabled = false;
    renderActiveScene(true);
  }
}

async function handleSend() {
  if (state.isStreaming || !state.activeScene) return;
  const inputEl = el("chatInput");
  const content = inputEl.value.trim();
  if (!content) return;

  const directorNote = el("directorInput").value.trim();
  state.activeScene.messages.push({
    id: newId("msg"),
    role: "user",
    content,
    director_note: directorNote || null,
    created_at: nowIso(),
  });
  inputEl.value = "";
  inputEl.style.height = "auto";
  el("directorInput").value = "";
  persistActiveScene();
  renderActiveScene(true);

  await streamNextTurn();
}

async function handleRetake() {
  if (state.isStreaming || !state.activeScene) return;
  const msgs = state.activeScene.messages;
  if (msgs.length && msgs[msgs.length - 1].role === "assistant") {
    msgs.pop();
  }
  const directorNote = el("directorInput").value.trim();
  if (directorNote && msgs.length && msgs[msgs.length - 1].role === "user") {
    msgs[msgs.length - 1].director_note = directorNote;
    el("directorInput").value = "";
  }
  persistActiveScene();
  renderActiveScene(true);
  await streamNextTurn();
}

// ---- Season 1 Episode Guide, Wrap Episode & Continuity Journal ----

function getNextSurpriseEpCode() {
  const nums = state.scenes
    .map((s) => {
      const m = String(s.episode_code || "").match(/E(\d+)/i);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);
  const nextNum = Math.max(8, ...nums) + 1;
  return `S01E${String(nextNum).padStart(2, "0")}`;
}

async function rollSurpriseNextEpisode() {
  const epCode = getNextSurpriseEpCode();
  const ts = nowIso();
  const scn = {
    id: newId("scn"),
    episode_code: epCode,
    title: "Surprise Episode",
    slugline: "MEDFORD, TX — ROLLING COLD OPEN…",
    starter_id: "surprise",
    is_surprise: true,
    relationship_stage:
      "ONGOING SERIES CONTINUATION: Build organically from the latest 'Previously On...' memories in the Season Journal.",
    scene_context: "",
    chemistry_level: state.activeScene?.chemistry_level || 3,
    completed: false,
    recap_summary: "",
    messages: [],
    created_at: ts,
    updated_at: ts,
  };
  state.activeScene = scn;
  persistActiveScene();
  renderActiveScene(true);
  await streamNextTurn();
}

async function rollFillerEpisode() {
  const anchor = getCurrentStageAnchor();
  const fillerCount = state.scenes.filter((s) => s.starter_id === "filler").length + 1;
  const epCode = `${anchor.code}·F${fillerCount}`;
  const ts = nowIso();
  const scn = {
    id: newId("scn"),
    episode_code: epCode,
    title: "Slice-of-Life Filler",
    slugline: "MEDFORD, TX — ROLLING COLD OPEN…",
    starter_id: "filler",
    is_filler: true,
    relationship_stage: anchor.relationship_stage,
    scene_context: "",
    chemistry_level: state.activeScene?.chemistry_level || anchor.default_chemistry || 1,
    completed: false,
    recap_summary: "",
    messages: [],
    created_at: ts,
    updated_at: ts,
  };
  state.activeScene = scn;
  persistActiveScene();
  renderActiveScene(true);
  await streamNextTurn();
}

function renderStartersGrid() {
  const grid = el("startersGrid");
  grid.innerHTML = "";
  const completedSet = new Set(state.config.completed_starters || []);
  const startedSet = new Set(state.scenes.map((s) => s.starter_id));
  const firstUnfinished = SCENE_STARTERS.find((s) => !completedSet.has(s.id));

  // Always offer a "Filler Episode (Stay at Current Stage)" card right at the top!
  const anchor = getCurrentStageAnchor();
  const fillerCard = document.createElement("button");
  fillerCard.type = "button";
  fillerCard.className = "starter-card";
  fillerCard.innerHTML = `
    <div>
      <div class="starter-card-top-badges">
        <span class="starter-tag">☕ Filler Episode</span>
        <span class="ep-code-badge">Stage: ${escapeHtml(anchor.code)}</span>
      </div>
      <h3>Slice-of-Life Hangout</h3>
      <div class="starter-slug">NO MAIN PLOT ADVANCEMENT</div>
      <p class="starter-blurb">Not ready to move the main story forward yet? Gemini invents a cozy everyday 1995 Medford hangout right at your current relationship stage.</p>
    </div>
    <div class="starter-cta">☕ Roll Surprise Filler Episode →</div>
  `;
  fillerCard.addEventListener("click", async () => {
    el("newSceneModal").classList.add("hidden");
    await rollFillerEpisode();
  });
  grid.appendChild(fillerCard);

  SCENE_STARTERS.forEach((st) => {
    const isDone = completedSet.has(st.id);
    const isStarted = startedSet.has(st.id) || st.episode_number === 1;
    const isRevealed = isDone || isStarted;
    const isUpNext = firstUnfinished && firstUnfinished.id === st.id;
    const canLaunch = isRevealed || isUpNext;

    const card = document.createElement("button");
    card.type = "button";
    card.disabled = !canLaunch;
    card.className = `starter-card${isUpNext ? " up-next" : ""}${!canLaunch ? " locked-card" : ""}`;

    if (isRevealed) {
      card.innerHTML = `
        <div>
          <div class="starter-card-top-badges">
            <span class="starter-tag">${escapeHtml(st.tag)}</span>
            ${
              isDone
                ? `<span class="ep-done-badge">✓ Wrapped</span>`
                : `<span class="ep-code-badge">In Progress</span>`
            }
          </div>
          <h3>${escapeHtml(st.code)} · ${escapeHtml(st.title)}</h3>
          <div class="starter-slug">${escapeHtml(st.slugline)}</div>
          <p class="starter-blurb">${escapeHtml(st.blurb)}</p>
        </div>
        <div class="starter-cta">🎬 Replay ${escapeHtml(st.code)} →</div>
      `;
    } else if (isUpNext) {
      card.innerHTML = `
        <div>
          <div class="starter-card-top-badges">
            <span class="starter-tag">Spoiler-Free</span>
            <span class="ep-code-badge">● Up Next</span>
          </div>
          <h3>${escapeHtml(st.code)} · Unaired Episode</h3>
          <div class="starter-slug">PLOT HIDDEN UNTIL CAMERAS ROLL</div>
          <p class="starter-blurb">No previews or spoilers—start this episode when you're ready to discover what happens next in Medford.</p>
        </div>
        <div class="starter-cta">🎬 Roll Blind Cold Open (${escapeHtml(st.code)}) →</div>
      `;
    } else {
      card.innerHTML = `
        <div>
          <div class="starter-card-top-badges">
            <span class="starter-tag">Unplayed</span>
            <span class="ep-code-badge">🔒 Locked</span>
          </div>
          <h3>${escapeHtml(st.code)} · ???</h3>
          <div class="starter-slug">CLASSIFIED</div>
          <p class="starter-blurb">Wrap earlier episodes first so your story and memories unfold in order without spoilers.</p>
        </div>
        <div class="starter-cta" style="color:var(--text-faint);">🔒 Unlocks after earlier episodes</div>
      `;
    }

    if (canLaunch) {
      card.addEventListener("click", () => {
        const scn = createSceneFromStarter(st.id);
        state.activeScene = scn;
        persistActiveScene();
        el("newSceneModal").classList.add("hidden");
        renderActiveScene(true);
        el("chatInput").focus();
      });
    }
    grid.appendChild(card);
  });

  // Once all 8 scripted episodes are wrapped, unlock infinite Surprise Episodes (S01E09+)!
  if (!firstUnfinished) {
    const nextCode = getNextSurpriseEpCode();
    const surpriseCard = document.createElement("button");
    surpriseCard.type = "button";
    surpriseCard.className = "starter-card up-next";
    surpriseCard.innerHTML = `
      <div>
        <div class="starter-card-top-badges">
          <span class="starter-tag">AI Surprise Episode</span>
          <span class="ep-code-badge">● Up Next</span>
        </div>
        <h3>${escapeHtml(nextCode)} · Unscripted Surprise</h3>
        <div class="starter-slug">GENERATED LIVE FROM YOUR CONTINUITY</div>
        <p class="starter-blurb">Gemini secretly invents a brand-new Medford episode cold open continuing directly from your Season Journal.</p>
      </div>
      <div class="starter-cta">🎬 Roll Surprise Episode (${escapeHtml(nextCode)}) →</div>
    `;
    surpriseCard.addEventListener("click", async () => {
      el("newSceneModal").classList.add("hidden");
      await rollSurpriseNextEpisode();
    });
    grid.appendChild(surpriseCard);
  }
}

async function openWrapModal() {
  const scn = state.activeScene;
  if (!scn || state.isStreaming) return;

  el("wrapEpLabel").textContent = `${scn.episode_code || "EP"} · ${scn.title}`;
  el("wrapRecapText").value = scn.recap_summary || "";

  const projectedCompleted = [...(state.config.completed_starters || [])];
  if (scn.starter_id && !["custom", "filler", "surprise"].includes(scn.starter_id)) {
    if (!projectedCompleted.includes(scn.starter_id)) projectedCompleted.push(scn.starter_id);
  }
  const nextSt = getNextStarter(scn.starter_id, projectedCompleted);
  const nextBtn = el("btnSaveAndNextEp");
  if (nextSt) {
    // Strictly spoiler-free: show ONLY the next episode code (e.g. S01E02), NEVER its title!
    nextBtn.textContent = `Save & Roll Next Episode (${nextSt.code}) →`;
  } else {
    const nextCode = getNextSurpriseEpCode();
    nextBtn.textContent = `Save & Roll Surprise Episode (${nextCode}) →`;
  }

  el("wrapModal").classList.remove("hidden");

  const hasKey =
    (state.config.provider === "openrouter" && Boolean((state.secrets.local_api_key || "").trim())) ||
    state.config.provider === "openai_compatible" ||
    (state.config.provider === "gemini" && Boolean((state.secrets.gemini_api_key || "").trim()));
  if (!scn.recap_summary && hasKey && scn.messages.length > 1) {
    await triggerAutoRecap();
  }
}

async function triggerAutoRecap() {
  const btn = el("btnGenerateRecap");
  const ta = el("wrapRecapText");
  btn.textContent = "⏳ Summarizing episode…";
  btn.disabled = true;
  try {
    const summary = await generateRecapSummaryBrowser(
      state.activeScene,
      state.config,
      state.secrets
    );
    ta.value = summary;
  } catch (err) {
    showError(err.message);
  } finally {
    btn.textContent = "✨ Auto-Write with Gemini";
    btn.disabled = false;
  }
}

function saveWrappedEpisode(nextAction = "stay") {
  const scn = state.activeScene;
  if (!scn) return;
  const summary =
    el("wrapRecapText").value.trim() ||
    `- Completed ${scn.episode_code || "EP"} (${scn.title}).`;

  scn.completed = true;
  scn.recap_summary = summary;
  persistActiveScene();

  if (scn.starter_id && !["custom", "filler", "surprise"].includes(scn.starter_id)) {
    if (!state.config.completed_starters.includes(scn.starter_id)) {
      state.config.completed_starters.push(scn.starter_id);
    }
  }

  const memories = state.config.story_memories || [];
  const existingIdx = memories.findIndex((m) => m.scene_id === scn.id);
  const memObj = {
    id: existingIdx >= 0 ? memories[existingIdx].id : newId("mem"),
    scene_id: scn.id,
    starter_id: scn.starter_id,
    episode_code: scn.episode_code || "EP",
    title: scn.title,
    summary,
    created_at: nowIso(),
  };
  if (existingIdx >= 0) {
    memories[existingIdx] = memObj;
  } else {
    memories.push(memObj);
  }
  state.config.story_memories = memories;
  saveConfig(state.config);
  syncConfigStatusUI();
  renderStartersGrid();

  el("wrapModal").classList.add("hidden");

  if (nextAction === "filler") {
    rollFillerEpisode();
  } else if (nextAction === "next") {
    const nextSt = getNextStarter(scn.starter_id, state.config.completed_starters);
    if (nextSt) {
      state.activeScene = createSceneFromStarter(nextSt.id);
      persistActiveScene();
      renderActiveScene(true);
      el("chatInput").focus();
    } else {
      rollSurpriseNextEpisode();
    }
  } else {
    renderActiveScene(false);
  }
}

function openJournalModal() {
  renderJournalList();
  el("journalModal").classList.remove("hidden");
}

function renderJournalList() {
  const container = el("journalList");
  const memories = state.config.story_memories || [];
  if (!memories.length) {
    container.innerHTML = `<p style="color:var(--text-muted); font-size:0.9rem;">No completed episode memories yet! Play through <strong>S01E01 · Pilot: The U-Haul Next Door</strong> and click <strong>⏭ Wrap &amp; Next Episode</strong> (or click <em>+ Add Custom Memory Note</em> below).</p>`;
    return;
  }
  container.innerHTML = "";
  memories.forEach((mem, idx) => {
    const card = document.createElement("div");
    card.className = "journal-card";
    card.dataset.idx = String(idx);
    card.innerHTML = `
      <div class="journal-card-head">
        <span class="journal-card-title">${escapeHtml(mem.episode_code || "NOTE")} · ${escapeHtml(mem.title)}</span>
        <button class="link-btn" data-remove-mem="${idx}" type="button">Delete</button>
      </div>
      <textarea rows="3" class="journal-mem-text">${escapeHtml(mem.summary)}</textarea>
    `;
    card.querySelector("[data-remove-mem]").addEventListener("click", () => {
      state.config.story_memories.splice(idx, 1);
      saveConfig(state.config);
      syncConfigStatusUI();
      renderJournalList();
      renderPreviouslyOnBanner();
    });
    container.appendChild(card);
  });
}

// ---- Settings & Backup ----

function syncProviderBlocks() {
  const provider = el("cfgProvider").value;
  const isGemini = provider === "gemini";
  const isOpenRouter = provider === "openrouter";

  el("geminiSettingsBlock").classList.toggle("hidden", !isGemini);
  el("geminiModelGroup").classList.toggle("hidden", !isGemini);
  el("openRouterPresetGroup").classList.toggle("hidden", !isOpenRouter);
  el("localSettingsBlock").classList.toggle("hidden", isGemini);
  if (el("localUrlGroup")) {
    el("localUrlGroup").classList.toggle("hidden", isOpenRouter);
  }
  if (isOpenRouter) {
    el("cfgLocalUrl").value = "https://openrouter.ai/api/v1";
  }
}

function openSettingsModal() {
  const cfg = state.config;
  el("personaName").value = cfg.persona?.name || "";
  el("personaPronouns").value = cfg.persona?.pronouns || "";
  el("personaCar").value = cfg.persona?.car || "";
  if (el("personaAppearance")) el("personaAppearance").value = cfg.persona?.appearance || "";
  el("personaNotes").value = cfg.persona?.notes || "";

  el("cfgProvider").value = cfg.provider || "openrouter";
  el("cfgGeminiModel").value = cfg.gemini_model || "gemini-helium";
  el("cfgGeminiKey").value = "";
  el("cfgThinkingLevel").value = cfg.thinking_level || "minimal";

  const activeLocalModel =
    cfg.local_model && cfg.local_model !== "google/gemma-3-27b-it"
      ? cfg.local_model
      : "deepseek/deepseek-chat";
  el("cfgLocalUrl").value = cfg.local_base_url || "https://openrouter.ai/api/v1";
  el("cfgLocalModel").value = activeLocalModel;
  const presetSelect = el("cfgOpenRouterPreset");
  if (presetSelect) {
    const hasMatch = Array.from(presetSelect.options).some((o) => o.value === activeLocalModel);
    presetSelect.value = hasMatch ? activeLocalModel : "custom";
  }

  el("cfgLocalKey").value = "";
  el("cfgTemperature").value = cfg.temperature ?? 0.85;
  el("tempValueLabel").textContent = Number(cfg.temperature ?? 0.85).toFixed(2);
  if (el("cfgReplyLength")) el("cfgReplyLength").value = cfg.reply_length || "tight";
  if (el("cfgBoundaryMode")) el("cfgBoundaryMode").value = cfg.boundary_mode || "standard";
  if (el("cfgDial4Prompt")) el("cfgDial4Prompt").value = cfg.dial4_prompt || "";
  if (el("cfgIncludePrefs")) el("cfgIncludePrefs").value = cfg.include_prefs || "";
  if (el("cfgAvoidPrefs")) el("cfgAvoidPrefs").value = cfg.avoid_prefs || "";
  if (el("cfgCustomTone")) el("cfgCustomTone").value = cfg.custom_tone || "";
  el("cfgSystemPrompt").value = cfg.system_prompt || DEFAULT_SYSTEM_PROMPT;

  const pill = el("geminiKeyStatusPill");
  if ((state.secrets.gemini_api_key || "").trim()) {
    pill.textContent = "Saved in Browser";
    pill.className = "status-pill ok";
  } else {
    pill.textContent = "Not Set";
    pill.className = "status-pill missing";
  }

  const locPill = el("localKeyStatusPill");
  if (locPill) {
    if ((state.secrets.local_api_key || "").trim()) {
      locPill.textContent = "Saved in Browser";
      locPill.className = "status-pill ok";
    } else {
      locPill.textContent = "Not Set";
      locPill.className = "status-pill missing";
    }
  }

  syncProviderBlocks();
  el("settingsModal").classList.remove("hidden");
}

function exportBackupJson() {
  const payload = {
    version: 2,
    exported_at: nowIso(),
    config: state.config,
    scenes: state.scenes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `medford-season1-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importBackupJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      if (Array.isArray(data.scenes) && data.scenes.length) {
        state.scenes = data.scenes;
        saveScenes(state.scenes);
        state.activeScene = state.scenes[0];
      }
      if (data.config && typeof data.config === "object") {
        state.config = { ...defaultConfig(), ...data.config };
        saveConfig(state.config);
      }
      syncConfigStatusUI();
      renderStartersGrid();
      renderEpisodeList();
      renderActiveScene(true);
    } catch {
      showError("Invalid backup JSON file.");
    }
  };
  reader.readAsText(file);
}

// ---- Wire Events & Boot ----

function wireEvents() {
  if (window.innerWidth <= 740) setSidebarCollapsed(true);

  el("btnToggleSidebar").addEventListener("click", toggleSidebar);
  el("btnCloseSidebar").addEventListener("click", () => setSidebarCollapsed(true));
  el("sidebarScrim").addEventListener("click", () => setSidebarCollapsed(true));
  window.addEventListener("resize", () => {
    const collapsed = el("sidebar").classList.contains("collapsed");
    el("sidebarScrim").classList.toggle("hidden", collapsed || window.innerWidth > 740);
    applyTheme(state.config.theme);
  });

  el("btnNewScene").addEventListener("click", () => {
    renderStartersGrid();
    el("newSceneModal").classList.remove("hidden");
  });
  el("btnCloseNewScene").addEventListener("click", () => el("newSceneModal").classList.add("hidden"));

  // Wrap Episode & Continuity Journal
  el("btnWrapEpisode").addEventListener("click", openWrapModal);
  el("btnCloseWrap").addEventListener("click", () => el("wrapModal").classList.add("hidden"));
  el("btnCancelWrap").addEventListener("click", () => el("wrapModal").classList.add("hidden"));
  el("btnGenerateRecap").addEventListener("click", triggerAutoRecap);
  el("btnSaveWrapOnly").addEventListener("click", () => saveWrappedEpisode("stay"));
  el("btnSaveAndFillerEp").addEventListener("click", () => saveWrappedEpisode("filler"));
  el("btnSaveAndNextEp").addEventListener("click", () => saveWrappedEpisode("next"));

  el("btnOpenJournal").addEventListener("click", openJournalModal);
  el("btnCloseJournal").addEventListener("click", () => el("journalModal").classList.add("hidden"));
  el("btnCloseJournalBottom").addEventListener("click", () => el("journalModal").classList.add("hidden"));
  el("btnAddBlankMemory").addEventListener("click", () => {
    state.config.story_memories.push({
      id: newId("mem"),
      scene_id: null,
      starter_id: "custom",
      episode_code: `NOTE`,
      title: "Continuity Note",
      summary: "- ",
      created_at: nowIso(),
    });
    renderJournalList();
  });
  el("btnSaveJournal").addEventListener("click", () => {
    const cards = el("journalList").querySelectorAll(".journal-card");
    cards.forEach((card) => {
      const idx = Number(card.dataset.idx);
      const val = card.querySelector(".journal-mem-text").value.trim();
      if (state.config.story_memories[idx]) {
        state.config.story_memories[idx].summary = val;
      }
    });
    state.config.story_memories = state.config.story_memories.filter((m) => m.summary);
    saveConfig(state.config);
    syncConfigStatusUI();
    renderPreviouslyOnBanner();
    el("journalModal").classList.add("hidden");
  });

  document.querySelectorAll(".modal-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".modal-tabs .tab-btn").forEach((b) =>
        b.classList.toggle("active", b === btn)
      );
      el("tabPresets").classList.toggle("hidden", target !== "presets");
      el("tabCustom").classList.toggle("hidden", target !== "custom");
    });
  });

  el("customSceneForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const opening = el("customOpening").value.trim();
    const ts = nowIso();
    const epCode = (el("customEpCode").value.trim() || `S01E0${state.scenes.length + 1}`).toUpperCase();
    const scn = {
      id: newId("scn"),
      episode_code: epCode,
      title: el("customTitle").value.trim() || "Untitled Medford Episode",
      slugline: (el("customSlugline").value.trim() || "INT. JIM'S GARAGE — EVENING").toUpperCase(),
      starter_id: "custom",
      relationship_stage: "",
      scene_context: el("customContext").value.trim(),
      chemistry_level: state.activeScene?.chemistry_level || state.config.chemistry_level || 2,
      completed: false,
      recap_summary: "",
      messages: opening
        ? [{ id: newId("msg"), role: "assistant", content: opening, director_note: null, created_at: ts }]
        : [],
      created_at: ts,
      updated_at: ts,
    };
    state.activeScene = scn;
    persistActiveScene();
    el("newSceneModal").classList.add("hidden");
    el("customSceneForm").reset();
    renderActiveScene(true);
    if (!opening) {
      await streamNextTurn();
    }
  });

  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lvl = Number(btn.dataset.level);
      syncChemistryDialUI(lvl);
      state.config.chemistry_level = lvl;
      saveConfig(state.config);
      if (state.activeScene) {
        state.activeScene.chemistry_level = lvl;
        persistActiveScene();
      }
    });
  });

  el("btnThemeToggle").addEventListener("click", () => {
    const next =
      document.documentElement.getAttribute("data-theme") === "amber-dark"
        ? "cream-script"
        : "amber-dark";
    state.config.theme = next;
    saveConfig(state.config);
    applyTheme(next);
  });

  el("btnOpenSettings").addEventListener("click", openSettingsModal);
  el("btnBannerSettings").addEventListener("click", openSettingsModal);
  el("btnPersonaQuick").addEventListener("click", openSettingsModal);
  el("btnCloseSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
  el("btnCancelSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
  el("cfgProvider").addEventListener("change", syncProviderBlocks);
  on("cfgOpenRouterPreset", "change", (e) => {
    if (e.target.value && e.target.value !== "custom") {
      el("cfgLocalModel").value = e.target.value;
    } else {
      el("cfgLocalModel").focus();
    }
  });
  on("btnClearLocalKey", "click", () => {
    state.secrets.local_api_key = "";
    saveSecrets(state.secrets);
    syncConfigStatusUI();
    openSettingsModal();
  });
  on("btnTestLocalKey", "click", async () => {
    const btn = el("btnTestLocalKey");
    const hint = el("localKeyTestHint");
    const candidateKey =
      el("cfgLocalKey").value.trim() || (state.secrets.local_api_key || "").trim();
    const isOR = el("cfgProvider").value === "openrouter";
    if (isOR && !candidateKey) {
      hint.textContent = "⚠️ Paste your sk-or-v1-... key in the box above first.";
      hint.style.color = "var(--danger)";
      return;
    }
    const baseUrl = isOR
      ? "https://openrouter.ai/api/v1"
      : el("cfgLocalUrl").value.trim().replace(/\/+$/, "");
    const model = el("cfgLocalModel").value.trim() || "deepseek/deepseek-chat";
    btn.disabled = true;
    btn.textContent = "⏳ Testing…";
    try {
      const headers = { "Content-Type": "application/json" };
      if (candidateKey) headers.Authorization = `Bearer ${candidateKey}`;
      if (isOR) {
        headers["HTTP-Referer"] = window.location.origin;
        headers["X-Title"] = "Porch Script";
      }
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with the single word: Howdy." }],
          max_tokens: 12,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        let detail = `HTTP ${resp.status}`;
        try {
          detail = JSON.parse(errText).error?.message || detail;
        } catch {
          // ignore
        }
        throw new Error(detail);
      }
      hint.textContent = `✓ Connected to ${model}! Click Save Settings below.`;
      hint.style.color = "var(--success)";
    } catch (err) {
      hint.textContent = `✕ ${err.message}`;
      hint.style.color = "var(--danger)";
    } finally {
      btn.disabled = false;
      btn.textContent = "🔌 Test Key";
    }
  });
  el("cfgTemperature").addEventListener("input", (e) => {
    el("tempValueLabel").textContent = Number(e.target.value).toFixed(2);
  });

  on("btnResetSeason", "click", () => {
    if (!confirm("Restart Season 1 fresh from S01E01 (Moving Day Pilot)? (Your saved API key stays intact.)")) {
      return;
    }
    state.config.completed_starters = [];
    state.config.story_memories = [];
    saveConfig(state.config);
    state.scenes = [createSceneFromStarter("ep01_moving_day")];
    saveScenes(state.scenes);
    state.activeScene = state.scenes[0];
    syncConfigStatusUI();
    renderStartersGrid();
    renderEpisodeList();
    renderActiveScene(true);
    el("newSceneModal").classList.add("hidden");
  });

  on("btnTestGeminiKey", "click", async () => {
    const btn = el("btnTestGeminiKey");
    const hint = el("keyTestResultHint");
    const candidateKey =
      el("cfgGeminiKey").value.trim() || (state.secrets.gemini_api_key || "").trim();
    if (!candidateKey) {
      hint.textContent = "⚠️ Paste a GEMINI_API_KEY in the box above first.";
      hint.style.color = "var(--danger)";
      return;
    }
    const model = el("cfgGeminiModel").value || "gemini-helium";
    btn.disabled = true;
    btn.textContent = "⏳ Testing…";
    try {
      const resp = await fetch(GEMINI_INTERACTIONS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": candidateKey,
        },
        body: JSON.stringify({
          model,
          input: "Reply with the single word: Howdy.",
          store: false,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(extractGoogleApiError(errText, resp.status));
      }
      hint.textContent = `✓ Connected to ${model}! Click Save Settings below.`;
      hint.style.color = "var(--success)";
    } catch (err) {
      hint.textContent = `✕ ${err.message}`;
      hint.style.color = "var(--danger)";
    } finally {
      btn.disabled = false;
      btn.textContent = "🔌 Test Key";
    }
  });

  el("btnClearSavedKey").addEventListener("click", () => {
    state.secrets.gemini_api_key = "";
    saveSecrets(state.secrets);
    syncConfigStatusUI();
    openSettingsModal();
  });

  el("btnResetPrompt").addEventListener("click", () => {
    if (!confirm("Reset Jim's base system prompt back to default?")) return;
    state.config.system_prompt = DEFAULT_SYSTEM_PROMPT;
    saveConfig(state.config);
    el("cfgSystemPrompt").value = DEFAULT_SYSTEM_PROMPT;
  });

  el("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.config = {
      ...state.config,
      provider: el("cfgProvider").value,
      gemini_model: el("cfgGeminiModel").value,
      thinking_level: el("cfgThinkingLevel").value,
      local_base_url:
        el("cfgProvider").value === "openrouter"
          ? "https://openrouter.ai/api/v1"
          : el("cfgLocalUrl").value.trim(),
      local_model: el("cfgLocalModel").value.trim() || "deepseek/deepseek-chat",
      temperature: Number(el("cfgTemperature").value),
      reply_length: el("cfgReplyLength") ? el("cfgReplyLength").value : "tight",
      boundary_mode: el("cfgBoundaryMode") ? el("cfgBoundaryMode").value : "standard",
      dial4_prompt: el("cfgDial4Prompt") ? el("cfgDial4Prompt").value.trim() : "",
      include_prefs: el("cfgIncludePrefs") ? el("cfgIncludePrefs").value.trim() : "",
      avoid_prefs: el("cfgAvoidPrefs") ? el("cfgAvoidPrefs").value.trim() : "",
      custom_tone: el("cfgCustomTone") ? el("cfgCustomTone").value.trim() : "",
      system_prompt: el("cfgSystemPrompt").value.trim() || DEFAULT_SYSTEM_PROMPT,
      persona: {
        name: el("personaName").value.trim() || "Sam",
        pronouns: el("personaPronouns").value.trim() || "he/him",
        car: el("personaCar").value.trim() || "'93 Jeep Grand Cherokee",
        appearance: el("personaAppearance") ? el("personaAppearance").value.trim() : "",
        notes: el("personaNotes").value.trim(),
      },
    };
    saveConfig(state.config);

    const newGemKey = el("cfgGeminiKey").value.trim();
    if (newGemKey) state.secrets.gemini_api_key = newGemKey;
    const newLocKey = el("cfgLocalKey").value.trim();
    if (newLocKey) state.secrets.local_api_key = newLocKey;
    saveSecrets(state.secrets);

    syncConfigStatusUI();
    renderActiveScene(false);
    el("settingsModal").classList.add("hidden");

    // If the user was waiting on an empty AI-generated Cold Open (Filler / Surprise / Custom), trigger it automatically now!
    if (state.activeScene && state.activeScene.messages.length === 0) {
      await streamNextTurn();
    }
  });

  el("btnRenameScene").addEventListener("click", () => {
    if (!state.activeScene) return;
    el("renameTitleInput").value = state.activeScene.title;
    el("renameSlugInput").value = state.activeScene.slugline;
    el("renameModal").classList.remove("hidden");
  });
  el("btnCloseRename").addEventListener("click", () => el("renameModal").classList.add("hidden"));
  el("btnCancelRename").addEventListener("click", () => el("renameModal").classList.add("hidden"));
  el("renameForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!state.activeScene) return;
    state.activeScene.title = el("renameTitleInput").value.trim() || state.activeScene.title;
    state.activeScene.slugline = (
      el("renameSlugInput").value.trim() || state.activeScene.slugline
    ).toUpperCase();
    persistActiveScene();
    renderActiveScene(false);
    el("renameModal").classList.add("hidden");
  });

  el("btnExportScenes").addEventListener("click", exportBackupJson);
  el("importScenesInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) importBackupJson(file);
    e.target.value = "";
  });

  el("btnInsertAction").addEventListener("click", () => {
    const ta = el("chatInput");
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const val = ta.value;
    if (start !== end) {
      ta.value = `${val.slice(0, start)}*${val.slice(start, end)}*${val.slice(end)}`;
      ta.selectionStart = start + 1;
      ta.selectionEnd = end + 1;
    } else {
      ta.value = `${val.slice(0, start)}**${val.slice(end)}`;
      ta.selectionStart = start + 1;
      ta.selectionEnd = start + 1;
    }
    ta.focus();
  });

  el("btnToggleDirector").addEventListener("click", () => {
    const bar = el("directorBar");
    bar.classList.toggle("hidden");
    el("btnToggleDirector").classList.toggle("active", !bar.classList.contains("hidden"));
    if (!bar.classList.contains("hidden")) el("directorInput").focus();
  });

  el("btnClearDirector").addEventListener("click", () => {
    el("directorInput").value = "";
    el("directorBar").classList.add("hidden");
    el("btnToggleDirector").classList.remove("active");
  });

  el("btnRetakeBottom").addEventListener("click", handleRetake);
  el("btnSend").addEventListener("click", handleSend);

  el("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });

  el("chatInput").addEventListener("input", () => {
    const ta = el("chatInput");
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
  });

  el("btnDismissError").addEventListener("click", hideError);

  ["newSceneModal", "settingsModal", "renameModal", "wrapModal", "journalModal", "installModal"].forEach((id) => {
    const modal = el(id);
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
    }
  });

  // PWA Install Prompt & Service Worker Registration
  let deferredInstallPrompt = null;
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true;
  if (isStandalone && el("btnInstallApp")) {
    el("btnInstallApp").classList.add("hidden");
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (el("btnInstallApp")) el("btnInstallApp").classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (el("btnInstallApp")) el("btnInstallApp").classList.add("hidden");
  });

  on("btnInstallApp", "click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch(() => {});
      deferredInstallPrompt = null;
    } else if (el("installModal")) {
      el("installModal").classList.remove("hidden");
    }
  });
  on("btnCloseInstall", "click", () => el("installModal").classList.add("hidden"));
  on("btnGotItInstall", "click", () => el("installModal").classList.add("hidden"));

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js?v=20261226l").catch(() => {});
  }
}

function init() {
  saveConfig(state.config);
  state.scenes = loadScenes();
  state.activeScene = state.scenes[0];
  wireEvents();
  syncConfigStatusUI();
  renderStartersGrid();
  renderEpisodeList();
  renderActiveScene(true);
}

init();
