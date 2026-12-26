// Porch Script — Pure Browser Edition for GitHub Pages (localStorage + Direct Gemini Interactions SSE)

import {
  CHEMISTRY_DIRECTIVES,
  DEFAULT_SYSTEM_PROMPT,
  SCENE_STARTERS,
} from "./prompts.js";

const STORAGE_KEYS = {
  config: "porch_script_config_v1",
  secrets: "porch_script_secrets_v1",
  scenes: "porch_script_scenes_v1",
};

const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions";

const el = (id) => document.getElementById(id);

function newId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  return `${prefix}_${rand}`;
}

function nowIso() {
  return new Date().toISOString();
}

function defaultConfig() {
  return {
    provider: "gemini",
    gemini_model: "gemini-4-neon",
    thinking_level: "low",
    local_base_url: "https://openrouter.ai/api/v1",
    local_model: "google/gemma-3-27b-it",
    temperature: 0.85,
    chemistry_level: 2,
    system_prompt: DEFAULT_SYSTEM_PROMPT,
    theme: "amber-dark",
    persona: {
      name: "Sam",
      pronouns: "he/him",
      car: "'87 Buick LeSabre with a stubborn alternator",
      notes:
        "Lives right next door across the driveway. Has an ongoing barter tab at " +
        "McAllister Auto & Tire because Jim refuses to take cash from a neighbor—" +
        "usually pays him back with homemade food, bakery stops, or lending a hand in the garage.",
    },
  };
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.config);
    if (!raw) return defaultConfig();
    const parsed = JSON.parse(raw);
    const base = defaultConfig();
    return {
      ...base,
      ...parsed,
      system_prompt: (parsed.system_prompt || "").trim() || DEFAULT_SYSTEM_PROMPT,
      persona: { ...base.persona, ...(parsed.persona || {}) },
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

function createSceneFromStarter(starterId, chemistryLevel = 2) {
  const starter =
    SCENE_STARTERS.find((s) => s.id === starterId) || SCENE_STARTERS[0];
  const ts = nowIso();
  return {
    id: newId("scn"),
    title: starter.title,
    slugline: starter.slugline,
    starter_id: starter.id,
    scene_context: starter.scene_context,
    chemistry_level: chemistryLevel,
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

function loadScenes(defaultChem = 2) {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.scenes);
    if (!raw) {
      const seeded = [createSceneFromStarter("saturday_garage", defaultChem)];
      saveScenes(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const seeded = [createSceneFromStarter("saturday_garage", defaultChem)];
      saveScenes(seeded);
      return seeded;
    }
    return parsed.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  } catch {
    const seeded = [createSceneFromStarter("saturday_garage", defaultChem)];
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

// ---- Prompt & Stateless Steps Assembly ----

function assembleSystemInstruction(config, scene) {
  const p = config.persona || {};
  const chem = CHEMISTRY_DIRECTIVES[scene.chemistry_level] || CHEMISTRY_DIRECTIVES[2];

  const personaBlock =
    "### THE NEIGHBOR (USER'S CHARACTER)\n" +
    `- **Name:** ${(p.name || "Sam").trim()}\n` +
    `- **Pronouns:** ${(p.pronouns || "he/him").trim()}\n` +
    `- **Vehicle Jim Works On:** ${(p.car || "An older sedan with a stubborn alternator").trim()}\n` +
    `- **Relationship Hook & Backstory:** ${(p.notes || "").trim()}`;

  const sceneBlock =
    "### CURRENT SCENE SETTING\n" +
    `- **Slugline:** ${scene.slugline}\n` +
    `- **Scene Premise:** ${scene.scene_context || scene.title}`;

  return [
    (config.system_prompt || DEFAULT_SYSTEM_PROMPT).trim(),
    personaBlock,
    sceneBlock,
    chem.prompt,
  ].join("\n\n");
}

function buildGeminiSteps(scene) {
  const steps = [];
  if (!scene.messages || scene.messages.length === 0) {
    steps.push({
      type: "user_input",
      content: [
        {
          type: "text",
          text:
            `[COLD OPEN — ${scene.slugline}]\n${scene.scene_context || scene.title}\n` +
            "Write Jim's opening cold-open action and greeting to start the scene.",
        },
      ],
    });
    return steps;
  }

  if (scene.messages[0].role === "assistant") {
    steps.push({
      type: "user_input",
      content: [
        {
          type: "text",
          text: `[COLD OPEN — ${scene.slugline}]\n${scene.scene_context || scene.title}`,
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

async function* streamGeminiBrowser(scene, config, apiKey) {
  const model = (config.gemini_model || "gemini-4-neon").trim();
  const modelLower = model.toLowerCase();
  const generationConfig = {};
  if (
    modelLower.includes("gemini-4") ||
    modelLower.includes("gemini-helium") ||
    modelLower.includes("gemini-3.8") ||
    modelLower.includes("gemini-3.6")
  ) {
    generationConfig.thinking_level = config.thinking_level || "low";
  } else {
    generationConfig.temperature = config.temperature ?? 0.85;
  }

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
      generation_config: generationConfig,
      stream: true,
      store: false,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text();
    let detail = `Gemini API error (HTTP ${resp.status})`;
    try {
      const parsed = JSON.parse(errBody);
      detail = parsed.error?.message || detail;
    } catch {
      if (errBody) detail += `: ${errBody.slice(0, 200)}`;
    }
    throw new Error(detail);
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
  const baseUrl = (config.local_base_url || "").trim().replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Endpoint Base URL cannot be empty.");

  const messages = [
    { role: "system", content: assembleSystemInstruction(config, scene) },
  ];
  if (!scene.messages.length) {
    messages.push({
      role: "user",
      content:
        `[COLD OPEN — ${scene.slugline}]\n${scene.scene_context || scene.title}\n` +
        "Write Jim's opening cold-open action and greeting to start the scene.",
    });
  } else {
    if (scene.messages[0].role === "assistant") {
      messages.push({
        role: "user",
        content: `[COLD OPEN — ${scene.slugline}]\n${scene.scene_context || scene.title}`,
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

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: (config.local_model || "google/gemma-3-27b-it").trim(),
      messages,
      temperature: config.temperature ?? 0.85,
      stream: true,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Endpoint HTTP ${resp.status}: ${errText.slice(0, 220)}`);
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
  el("themeToggleLabel").textContent =
    active === "amber-dark" ? "📜 Script Paper" : "🌙 Porch Light";
}

function syncConfigStatusUI() {
  applyTheme(state.config.theme);
  const p = state.config.persona || {};
  el("personaChipText").textContent = `Playing as ${p.name || "Sam"} (${p.pronouns || "he/him"})`;

  const hasGeminiKey = Boolean((state.secrets.gemini_api_key || "").trim());
  const needsKey = state.config.provider === "gemini" && !hasGeminiKey;
  el("keyWarningDot").classList.toggle("hidden", !needsKey);
  el("apiKeyBanner").classList.toggle("hidden", !needsKey);
}

function syncChemistryDialUI(level) {
  const lvl = Number(level) || 2;
  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.level) === lvl);
  });
  const directive = CHEMISTRY_DIRECTIVES[lvl] || CHEMISTRY_DIRECTIVES[2];
  el("chemistryHint").textContent = directive.hint;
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

function renderEpisodeList() {
  const container = el("episodeList");
  el("episodeCount").textContent = String(state.scenes.length);
  container.innerHTML = "";

  state.scenes.forEach((scn) => {
    const lastText =
      scn.messages && scn.messages.length
        ? scn.messages[scn.messages.length - 1].content
        : scn.scene_context || scn.slugline;
    const cleanPreview = lastText.replace(/\*/g, "").replace(/\s+/g, " ").trim().slice(0, 96);

    const item = document.createElement("div");
    item.className = `episode-item${state.activeScene?.id === scn.id ? " active" : ""}`;
    item.innerHTML = `
      <div class="episode-item-top">
        <div class="episode-item-title">${escapeHtml(scn.title)}</div>
        <button class="episode-delete-btn" data-delete-id="${scn.id}" title="Delete episode" type="button">✕</button>
      </div>
      <div class="episode-item-meta">
        <span>Dial ${scn.chemistry_level || 2}</span>
        <span>·</span>
        <span>${scn.messages.length} ${scn.messages.length === 1 ? "turn" : "turns"}</span>
      </div>
      <div class="episode-item-preview">${escapeHtml(cleanPreview)}${lastText.length > 96 ? "…" : ""}</div>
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
      if (!confirm(`Delete scene "${scn.title}"?`)) return;
      state.scenes = state.scenes.filter((s) => s.id !== scn.id);
      if (!state.scenes.length) {
        state.scenes = [createSceneFromStarter("saturday_garage", state.config.chemistry_level)];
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

  el("activeSlugline").textContent = scn.slugline;
  el("activeSceneTitle").textContent = scn.title;
  el("pageSlugline").textContent = scn.slugline;
  el("pagePremise").textContent = scn.scene_context || "";
  syncChemistryDialUI(scn.chemistry_level);

  const userName = (state.config.persona?.name || "Sam").toUpperCase();
  const turnsEl = el("turnsContainer");
  turnsEl.innerHTML = "";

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
      state.config.provider === "openai_compatible"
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

    for await (const delta of generator) {
      accumulated += delta;
      liveBody.innerHTML = formatScriptContent(accumulated);
      scrollStageToBottom();
    }

    const finalReply = accumulated.trim();
    if (!finalReply) {
      throw new Error("Model returned an empty response.");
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

// ---- Modals & Backup Import/Export ----

function renderStartersGrid() {
  const grid = el("startersGrid");
  grid.innerHTML = "";
  SCENE_STARTERS.forEach((st) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "starter-card";
    card.innerHTML = `
      <div>
        <span class="starter-tag">${escapeHtml(st.tag)}</span>
        <h3>${escapeHtml(st.title)}</h3>
        <div class="starter-slug">${escapeHtml(st.slugline)}</div>
        <p class="starter-blurb">${escapeHtml(st.blurb)}</p>
      </div>
      <div class="starter-cta">🎬 Roll Cold Open →</div>
    `;
    card.addEventListener("click", () => {
      const chem = state.activeScene?.chemistry_level || state.config.chemistry_level || 2;
      const scn = createSceneFromStarter(st.id, chem);
      state.activeScene = scn;
      persistActiveScene();
      el("newSceneModal").classList.add("hidden");
      renderActiveScene(true);
      el("chatInput").focus();
    });
    grid.appendChild(card);
  });
}

function syncProviderBlocks() {
  const isGemini = el("cfgProvider").value === "gemini";
  el("geminiSettingsBlock").classList.toggle("hidden", !isGemini);
  el("geminiModelGroup").classList.toggle("hidden", !isGemini);
  el("localSettingsBlock").classList.toggle("hidden", isGemini);
}

function openSettingsModal() {
  const cfg = state.config;
  el("personaName").value = cfg.persona?.name || "";
  el("personaPronouns").value = cfg.persona?.pronouns || "";
  el("personaCar").value = cfg.persona?.car || "";
  el("personaNotes").value = cfg.persona?.notes || "";

  el("cfgProvider").value = cfg.provider || "gemini";
  el("cfgGeminiModel").value = cfg.gemini_model || "gemini-4-neon";
  el("cfgGeminiKey").value = "";
  el("cfgThinkingLevel").value = cfg.thinking_level || "low";

  el("cfgLocalUrl").value = cfg.local_base_url || "https://openrouter.ai/api/v1";
  el("cfgLocalModel").value = cfg.local_model || "google/gemma-3-27b-it";
  el("cfgLocalKey").value = "";
  el("cfgTemperature").value = cfg.temperature ?? 0.85;
  el("tempValueLabel").textContent = Number(cfg.temperature ?? 0.85).toFixed(2);
  el("cfgSystemPrompt").value = cfg.system_prompt || DEFAULT_SYSTEM_PROMPT;

  const pill = el("geminiKeyStatusPill");
  if ((state.secrets.gemini_api_key || "").trim()) {
    pill.textContent = "Saved in Browser";
    pill.className = "status-pill ok";
  } else {
    pill.textContent = "Not Set";
    pill.className = "status-pill missing";
  }

  syncProviderBlocks();
  el("settingsModal").classList.remove("hidden");
}

function exportBackupJson() {
  const payload = {
    version: 1,
    exported_at: nowIso(),
    config: state.config,
    scenes: state.scenes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `medford-episodes-${new Date().toISOString().slice(0, 10)}.json`;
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
  });

  el("btnNewScene").addEventListener("click", () => el("newSceneModal").classList.remove("hidden"));
  el("btnCloseNewScene").addEventListener("click", () => el("newSceneModal").classList.add("hidden"));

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
    const scn = {
      id: newId("scn"),
      title: el("customTitle").value.trim() || "Untitled Medford Scene",
      slugline: (el("customSlugline").value.trim() || "INT. JIM'S GARAGE — EVENING").toUpperCase(),
      starter_id: "custom",
      scene_context: el("customContext").value.trim(),
      chemistry_level: state.activeScene?.chemistry_level || state.config.chemistry_level || 2,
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
  el("cfgTemperature").addEventListener("input", (e) => {
    el("tempValueLabel").textContent = Number(e.target.value).toFixed(2);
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

  el("settingsForm").addEventListener("submit", (e) => {
    e.preventDefault();
    state.config = {
      ...state.config,
      provider: el("cfgProvider").value,
      gemini_model: el("cfgGeminiModel").value,
      thinking_level: el("cfgThinkingLevel").value,
      local_base_url: el("cfgLocalUrl").value.trim(),
      local_model: el("cfgLocalModel").value.trim(),
      temperature: Number(el("cfgTemperature").value),
      system_prompt: el("cfgSystemPrompt").value.trim() || DEFAULT_SYSTEM_PROMPT,
      persona: {
        name: el("personaName").value.trim() || "Sam",
        pronouns: el("personaPronouns").value.trim() || "he/him",
        car: el("personaCar").value.trim() || "'87 Buick LeSabre with a stubborn alternator",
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

  ["newSceneModal", "settingsModal", "renameModal"].forEach((id) => {
    el(id).addEventListener("click", (e) => {
      if (e.target === el(id)) el(id).classList.add("hidden");
    });
  });
}

function init() {
  state.scenes = loadScenes(state.config.chemistry_level);
  state.activeScene = state.scenes[0];
  wireEvents();
  syncConfigStatusUI();
  renderStartersGrid();
  renderEpisodeList();
  renderActiveScene(true);
}

init();
