// After Hours in Medford — Frontend Controller (Vanilla ES Module)

const CHEMISTRY_HINTS = {
  1: "Dial 1: Totally Oblivious Sitcom",
  2: "Dial 2: Three-Beat Delay & Sparks",
  3: "Dial 3: Late-Night Slow-Burn Heat",
};

const state = {
  meta: { starters: [], chemistry_levels: [], gemini_models: [] },
  config: null,
  scenes: [],
  activeScene: null,
  isStreaming: false,
};

const el = (id) => document.getElementById(id);

// ---- Formatting: Turn raw text with *stage directions* into Sitcom Script HTML ----

function escapeHtml(str) {
  return str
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

      // Full-paragraph stage direction wrapped cleanly in single *...*
      if (
        trimmed.startsWith("*") &&
        trimmed.endsWith("*") &&
        trimmed.length > 2 &&
        !trimmed.slice(1, -1).includes("*")
      ) {
        const inner = escapeHtml(trimmed.slice(1, -1).trim()).replace(/\n/g, "<br>");
        return `<div class="stage-direction-block">${inner}</div>`;
      }

      // Mixed dialogue + inline *stage directions* (including unclosed trailing * during streaming)
      let escaped = escapeHtml(trimmed);
      escaped = escaped.replace(/\*([^*\n]+)\*/g, '<em class="stage-direction">$1</em>');
      // Handle an in-progress unclosed *action during live token streaming
      const starCount = (escaped.match(/\*/g) || []).length;
      if (starCount % 2 === 1) {
        escaped = escaped.replace(/\*([^*]+)$/, '<em class="stage-direction">$1</em>');
      }
      escaped = escaped.replace(/\n/g, "<br>");
      return `<p>${escaped}</p>`;
    })
    .join("");
}

// ---- API Helpers ----

async function apiJson(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      msg = data.detail || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return resp.json();
}

function showError(msg) {
  el("errorBannerText").textContent = msg;
  el("errorBanner").classList.remove("hidden");
}

function hideError() {
  el("errorBanner").classList.add("hidden");
}

// ---- Theme & Config UI ----

function applyTheme(theme) {
  const active = theme === "cream-script" ? "cream-script" : "amber-dark";
  document.documentElement.setAttribute("data-theme", active);
  el("themeToggleLabel").textContent =
    active === "amber-dark" ? "📜 Script Paper" : "🌙 Porch Light";
}

function syncConfigStatusUI() {
  if (!state.config) return;
  applyTheme(state.config.theme);

  const p = state.config.persona || {};
  el("personaChipText").textContent = `Playing as ${p.name || "Sam"} (${p.pronouns || "he/him"})`;

  const needsGeminiKey =
    state.config.provider === "gemini" && !state.config.has_gemini_key;
  el("keyWarningDot").classList.toggle("hidden", !needsGeminiKey);
  el("apiKeyBanner").classList.toggle("hidden", !needsGeminiKey);
}

function syncChemistryDialUI(level) {
  const lvl = Number(level) || 2;
  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.level) === lvl);
  });
  el("chemistryHint").textContent = CHEMISTRY_HINTS[lvl] || CHEMISTRY_HINTS[2];
}

// ---- Rendering Episodes Sidebar & Active Script Stage ----

function renderEpisodeList() {
  const container = el("episodeList");
  el("episodeCount").textContent = String(state.scenes.length);
  container.innerHTML = "";

  state.scenes.forEach((scn) => {
    const item = document.createElement("div");
    item.className = `episode-item${state.activeScene && state.activeScene.id === scn.id ? " active" : ""}`;
    item.innerHTML = `
      <div class="episode-item-top">
        <div class="episode-item-title">${escapeHtml(scn.title)}</div>
        <button class="episode-delete-btn" data-delete-id="${scn.id}" title="Delete episode" type="button">✕</button>
      </div>
      <div class="episode-item-meta">
        <span>Dial ${scn.chemistry_level}</span>
        <span>·</span>
        <span>${scn.message_count} ${scn.message_count === 1 ? "turn" : "turns"}</span>
      </div>
      <div class="episode-item-preview">${escapeHtml(scn.preview || scn.slugline)}</div>
    `;
    item.addEventListener("click", (e) => {
      if (e.target.closest("[data-delete-id]")) return;
      loadScene(scn.id);
    });
    const delBtn = item.querySelector("[data-delete-id]");
    delBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete scene "${scn.title}"?`)) return;
      await deleteScene(scn.id);
    });
    container.appendChild(item);
  });
}

function renderActiveScene(scrollToBottom = true) {
  const scn = state.activeScene;
  if (!scn) return;

  el("activeSlugline").textContent = scn.slugline;
  el("activeSceneTitle").textContent = scn.title;
  el("pageSlugline").textContent = scn.slugline;
  el("pagePremise").textContent = scn.scene_context || "";
  syncChemistryDialUI(scn.chemistry_level);

  const userName = (state.config?.persona?.name || "Sam").toUpperCase();
  const turnsEl = el("turnsContainer");
  turnsEl.innerHTML = "";

  scn.messages.forEach((msg, idx) => {
    const isJim = msg.role === "assistant";
    const isLastJim = isJim && idx === scn.messages.length - 1;

    const article = document.createElement("article");
    article.className = `script-turn ${isJim ? "turn-jim" : "turn-user"}`;
    article.dataset.messageId = msg.id;

    const directorHtml =
      msg.director_note
        ? `<div class="director-cue-tag">🎬 Director's Note: ${escapeHtml(msg.director_note)}</div>`
        : "";

    article.innerHTML = `
      <div class="turn-header">
        <span class="character-cue">${isJim ? "JIM MCALLISTER" : escapeHtml(userName)}</span>
        <div class="turn-actions">
          ${isLastJim ? `<button class="turn-action-btn" data-retake="${msg.id}" type="button">🎬 Retake</button>` : ""}
          <button class="turn-action-btn" data-edit="${msg.id}" type="button">Edit</button>
        </div>
      </div>
      ${directorHtml}
      <div class="turn-body">${formatScriptContent(msg.content)}</div>
    `;

    const editBtn = article.querySelector("[data-edit]");
    editBtn.addEventListener("click", () => openInlineEdit(article, msg, idx));

    const retakeBtn = article.querySelector("[data-retake]");
    if (retakeBtn) {
      retakeBtn.addEventListener("click", () => handleRetake());
    }

    turnsEl.appendChild(article);
  });

  el("btnRetakeBottom").disabled = state.isStreaming || !scn.messages.length;

  if (scrollToBottom) {
    scrollStageToBottom();
  }
}

function scrollStageToBottom() {
  const scroller = el("scriptScroll");
  scroller.scrollTop = scroller.scrollHeight;
}

// ---- Inline Turn Editing ----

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

  const textarea = box.querySelector("textarea");
  textarea.focus();

  box.querySelector("[data-cancel]").addEventListener("click", () => {
    box.remove();
    bodyEl.classList.remove("hidden");
  });

  box.querySelector("[data-save]").addEventListener("click", async () => {
    const updatedText = textarea.value.trim();
    if (!updatedText) return;
    try {
      const updatedScene = await apiJson(
        `/api/scenes/${state.activeScene.id}/messages/${msg.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ content: updatedText, truncate_after: false }),
        }
      );
      state.activeScene = updatedScene;
      await refreshScenesList();
      renderActiveScene(false);
    } catch (err) {
      showError(err.message);
    }
  });

  const replayBtn = box.querySelector("[data-replay]");
  if (replayBtn) {
    replayBtn.addEventListener("click", async () => {
      const updatedText = textarea.value.trim();
      if (!updatedText) return;
      try {
        const updatedScene = await apiJson(
          `/api/scenes/${state.activeScene.id}/messages/${msg.id}`,
          {
            method: "PUT",
            body: JSON.stringify({ content: updatedText, truncate_after: true }),
          }
        );
        state.activeScene = updatedScene;
        renderActiveScene(true);
        await handleRetake();
      } catch (err) {
        showError(err.message);
      }
    });
  }
}

// ---- Streaming SSE Handler ----

async function consumeJimStream(url, payload) {
  if (state.isStreaming || !state.activeScene) return;
  hideError();
  state.isStreaming = true;
  el("btnSend").disabled = true;
  el("btnRetakeBottom").disabled = true;

  // Create live streaming turn block for Jim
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
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      let errText = `HTTP ${resp.status}`;
      try {
        const errData = await resp.json();
        errText = errData.detail || errText;
      } catch {
        // ignore
      }
      throw new Error(errText);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";

      for (const block of parts) {
        const line = block
          .split("\n")
          .find((l) => l.startsWith("data:"));
        if (!line) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        const evt = JSON.parse(jsonStr);
        if (evt.type === "delta" && evt.text) {
          accumulated += evt.text;
          liveBody.innerHTML = formatScriptContent(accumulated);
          scrollStageToBottom();
        } else if (evt.type === "done" && evt.message) {
          state.activeScene.messages.push(evt.message);
        } else if (evt.type === "error") {
          liveArticle.remove();
          showError(evt.detail || "Failed to generate reply.");
          if (evt.code === "config_error") {
            openSettingsModal();
          }
        }
      }
    }
  } catch (err) {
    liveArticle.remove();
    showError(err.message || "Connection error while streaming response.");
  } finally {
    state.isStreaming = false;
    el("btnSend").disabled = false;
    await refreshScenesList();
    // Reload canonical scene from server so IDs and edits stay 100% synced
    if (state.activeScene) {
      state.activeScene = await apiJson(`/api/scenes/${state.activeScene.id}`);
      renderActiveScene(true);
    }
  }
}

// ---- Actions: Send, Retake, Switch Chemistry, Manage Scenes ----

async function handleSend() {
  if (state.isStreaming || !state.activeScene) return;
  const inputEl = el("chatInput");
  const content = inputEl.value.trim();
  if (!content) return;

  const directorNote = el("directorInput").value.trim();
  const chemLevel = state.activeScene.chemistry_level;

  // Optimistically render user turn right away
  state.activeScene.messages.push({
    id: "temp_user",
    role: "user",
    content,
    director_note: directorNote || null,
  });
  inputEl.value = "";
  inputEl.style.height = "auto";
  el("directorInput").value = "";
  renderActiveScene(true);

  await consumeJimStream(`/api/scenes/${state.activeScene.id}/chat`, {
    content,
    director_note: directorNote || null,
    chemistry_level: chemLevel,
  });
}

async function handleRetake() {
  if (state.isStreaming || !state.activeScene) return;
  const msgs = state.activeScene.messages;
  if (msgs.length && msgs[msgs.length - 1].role === "assistant") {
    msgs.pop();
    renderActiveScene(true);
  }
  const directorNote = el("directorInput").value.trim();
  el("directorInput").value = "";

  await consumeJimStream(`/api/scenes/${state.activeScene.id}/retake`, {
    director_note: directorNote || null,
    chemistry_level: state.activeScene.chemistry_level,
  });
}

async function refreshScenesList() {
  state.scenes = await apiJson("/api/scenes");
  renderEpisodeList();
}

function setSidebarCollapsed(collapsed) {
  const sb = el("sidebar");
  sb.classList.toggle("collapsed", collapsed);
  const showScrim = !collapsed && window.innerWidth <= 740;
  el("sidebarScrim").classList.toggle("hidden", !showScrim);
}

function toggleSidebar() {
  const isCollapsed = el("sidebar").classList.contains("collapsed");
  setSidebarCollapsed(!isCollapsed);
}

async function loadScene(sceneId) {
  if (state.isStreaming) return;
  state.activeScene = await apiJson(`/api/scenes/${sceneId}`);
  renderEpisodeList();
  renderActiveScene(true);
  if (window.innerWidth <= 740) {
    setSidebarCollapsed(true);
  }
}

async function startPresetScene(starterId) {
  try {
    const chem = state.activeScene?.chemistry_level || state.config?.chemistry_level || 2;
    const res = await apiJson("/api/scenes", {
      method: "POST",
      body: JSON.stringify({ starter_id: starterId, chemistry_level: chem }),
    });
    closeNewSceneModal();
    state.activeScene = res.scene;
    await refreshScenesList();
    renderActiveScene(true);
    el("chatInput").focus();
  } catch (err) {
    showError(err.message);
  }
}

async function deleteScene(sceneId) {
  try {
    await apiJson(`/api/scenes/${sceneId}`, { method: "DELETE" });
    await refreshScenesList();
    if (state.activeScene && state.activeScene.id === sceneId) {
      if (state.scenes.length > 0) {
        await loadScene(state.scenes[0].id);
      } else {
        await startPresetScene("saturday_garage");
      }
    }
  } catch (err) {
    showError(err.message);
  }
}

// ---- Modals: New Scene, Settings, Rename ----

function renderStartersGrid() {
  const grid = el("startersGrid");
  grid.innerHTML = "";
  state.meta.starters.forEach((st) => {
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
    card.addEventListener("click", () => startPresetScene(st.id));
    grid.appendChild(card);
  });
}

function openNewSceneModal() {
  el("newSceneModal").classList.remove("hidden");
}

function closeNewSceneModal() {
  el("newSceneModal").classList.add("hidden");
}

function syncProviderBlocks() {
  const isGemini = el("cfgProvider").value === "gemini";
  el("geminiSettingsBlock").classList.toggle("hidden", !isGemini);
  el("geminiModelGroup").classList.toggle("hidden", !isGemini);
  el("localSettingsBlock").classList.toggle("hidden", isGemini);
}

function openSettingsModal() {
  const cfg = state.config;
  if (!cfg) return;

  el("personaName").value = cfg.persona?.name || "";
  el("personaPronouns").value = cfg.persona?.pronouns || "";
  el("personaCar").value = cfg.persona?.car || "";
  el("personaNotes").value = cfg.persona?.notes || "";

  el("cfgProvider").value = cfg.provider || "gemini";
  el("cfgGeminiModel").value = cfg.gemini_model || "gemini-4-neon";
  el("cfgGeminiKey").value = "";
  el("cfgThinkingLevel").value = cfg.thinking_level || "low";

  el("cfgLocalUrl").value = cfg.local_base_url || "http://localhost:11434/v1";
  el("cfgLocalModel").value = cfg.local_model || "gemma3:12b";
  el("cfgLocalKey").value = "";
  el("cfgTemperature").value = cfg.temperature ?? 0.85;
  el("tempValueLabel").textContent = Number(cfg.temperature ?? 0.85).toFixed(2);

  el("cfgSystemPrompt").value = cfg.system_prompt || "";

  const pill = el("geminiKeyStatusPill");
  if (cfg.gemini_key_source === "ui") {
    pill.textContent = "Active (Saved in Settings)";
    pill.className = "status-pill ok";
  } else if (cfg.gemini_key_source === "env") {
    pill.textContent = "Active (Loaded from .env)";
    pill.className = "status-pill ok";
  } else {
    pill.textContent = "Not Set";
    pill.className = "status-pill missing";
  }

  syncProviderBlocks();
  el("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  el("settingsModal").classList.add("hidden");
}

// ---- Event Listeners & Initialization ----

function wireEvents() {
  if (window.innerWidth <= 740) {
    setSidebarCollapsed(true);
  }
  el("btnToggleSidebar").addEventListener("click", toggleSidebar);
  el("btnCloseSidebar").addEventListener("click", () => setSidebarCollapsed(true));
  el("sidebarScrim").addEventListener("click", () => setSidebarCollapsed(true));
  window.addEventListener("resize", () => {
    const collapsed = el("sidebar").classList.contains("collapsed");
    el("sidebarScrim").classList.toggle("hidden", collapsed || window.innerWidth > 740);
  });

  el("btnNewScene").addEventListener("click", openNewSceneModal);
  el("btnCloseNewScene").addEventListener("click", closeNewSceneModal);

  // Modal Tabs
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

  // Custom Scene Submit
  el("customSceneForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const customOpening = el("customOpening").value.trim();
    try {
      const res = await apiJson("/api/scenes", {
        method: "POST",
        body: JSON.stringify({
          starter_id: "custom",
          custom_title: el("customTitle").value.trim(),
          custom_slugline: el("customSlugline").value.trim(),
          custom_context: el("customContext").value.trim(),
          custom_opening: customOpening || null,
          generate_opening: !customOpening,
          chemistry_level: state.activeScene?.chemistry_level || 2,
        }),
      });
      closeNewSceneModal();
      el("customSceneForm").reset();
      state.activeScene = res.scene;
      await refreshScenesList();
      renderActiveScene(true);
      if (res.generate_opening) {
        await handleRetake();
      }
    } catch (err) {
      showError(err.message);
    }
  });

  // Chemistry Dial
  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const level = Number(btn.dataset.level);
      syncChemistryDialUI(level);
      if (state.activeScene) {
        state.activeScene = await apiJson(`/api/scenes/${state.activeScene.id}`, {
          method: "PATCH",
          body: JSON.stringify({ chemistry_level: level }),
        });
        await refreshScenesList();
      }
      await apiJson("/api/config", {
        method: "PUT",
        body: JSON.stringify({ chemistry_level: level }),
      });
    });
  });

  // Theme Toggle
  el("btnThemeToggle").addEventListener("click", async () => {
    const next =
      document.documentElement.getAttribute("data-theme") === "amber-dark"
        ? "cream-script"
        : "amber-dark";
    applyTheme(next);
    state.config = await apiJson("/api/config", {
      method: "PUT",
      body: JSON.stringify({ theme: next }),
    });
  });

  // Settings Modal
  el("btnOpenSettings").addEventListener("click", openSettingsModal);
  el("btnBannerSettings").addEventListener("click", openSettingsModal);
  el("btnPersonaQuick").addEventListener("click", openSettingsModal);
  el("btnCloseSettings").addEventListener("click", closeSettingsModal);
  el("btnCancelSettings").addEventListener("click", closeSettingsModal);
  el("cfgProvider").addEventListener("change", syncProviderBlocks);
  el("cfgTemperature").addEventListener("input", (e) => {
    el("tempValueLabel").textContent = Number(e.target.value).toFixed(2);
  });

  el("btnClearSavedKey").addEventListener("click", async () => {
    state.config = await apiJson("/api/config", {
      method: "PUT",
      body: JSON.stringify({ clear_gemini_api_key_override: true }),
    });
    syncConfigStatusUI();
    openSettingsModal();
  });

  el("btnResetPrompt").addEventListener("click", async () => {
    if (!confirm("Reset Jim's base system prompt back to the original Medford sitcom default?")) {
      return;
    }
    state.config = await apiJson("/api/config/reset-prompt", { method: "POST" });
    el("cfgSystemPrompt").value = state.config.system_prompt;
  });

  el("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      provider: el("cfgProvider").value,
      gemini_model: el("cfgGeminiModel").value,
      thinking_level: el("cfgThinkingLevel").value,
      local_base_url: el("cfgLocalUrl").value.trim(),
      local_model: el("cfgLocalModel").value.trim(),
      temperature: Number(el("cfgTemperature").value),
      system_prompt: el("cfgSystemPrompt").value,
      persona: {
        name: el("personaName").value.trim() || "Sam",
        pronouns: el("personaPronouns").value.trim() || "he/him",
        car: el("personaCar").value.trim() || "'87 Buick LeSabre with a stubborn alternator",
        notes: el("personaNotes").value.trim(),
      },
    };
    const newGemKey = el("cfgGeminiKey").value.trim();
    if (newGemKey) payload.gemini_api_key_override = newGemKey;
    const newLocKey = el("cfgLocalKey").value.trim();
    if (newLocKey) payload.local_api_key = newLocKey;

    try {
      state.config = await apiJson("/api/config", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      syncConfigStatusUI();
      renderActiveScene(false);
      closeSettingsModal();
    } catch (err) {
      showError(err.message);
    }
  });

  // Rename Scene Modal
  el("btnRenameScene").addEventListener("click", () => {
    if (!state.activeScene) return;
    el("renameTitleInput").value = state.activeScene.title;
    el("renameSlugInput").value = state.activeScene.slugline;
    el("renameModal").classList.remove("hidden");
  });
  el("btnCloseRename").addEventListener("click", () => el("renameModal").classList.add("hidden"));
  el("btnCancelRename").addEventListener("click", () => el("renameModal").classList.add("hidden"));
  el("renameForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeScene) return;
    state.activeScene = await apiJson(`/api/scenes/${state.activeScene.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: el("renameTitleInput").value.trim(),
        slugline: el("renameSlugInput").value.trim(),
      }),
    });
    el("renameModal").classList.add("hidden");
    await refreshScenesList();
    renderActiveScene(false);
  });

  // Composer Tools
  el("btnInsertAction").addEventListener("click", () => {
    const ta = el("chatInput");
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const val = ta.value;
    if (start !== end) {
      const selected = val.slice(start, end);
      ta.value = `${val.slice(0, start)}*${selected}*${val.slice(end)}`;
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
    if (!bar.classList.contains("hidden")) {
      el("directorInput").focus();
    }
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

  // Close modals on backdrop click
  ["newSceneModal", "settingsModal", "renameModal"].forEach((id) => {
    el(id).addEventListener("click", (e) => {
      if (e.target === el(id)) el(id).classList.add("hidden");
    });
  });
}

async function init() {
  wireEvents();
  try {
    const [meta, config, scenes] = await Promise.all([
      apiJson("/api/meta"),
      apiJson("/api/config"),
      apiJson("/api/scenes"),
    ]);
    state.meta = meta;
    state.config = config;
    state.scenes = scenes;

    syncConfigStatusUI();
    renderStartersGrid();
    renderEpisodeList();

    if (scenes.length > 0) {
      await loadScene(scenes[0].id);
    }
  } catch (err) {
    showError(`Failed to load app state: ${err.message}`);
  }
}

init();
