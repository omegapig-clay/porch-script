// After Hours in Medford — Local FastAPI Frontend Controller (Spoiler-Free Season 1 Progression)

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
  el("journalCount").textContent = String((state.config.story_memories || []).length);

  const needsGeminiKey =
    state.config.provider === "gemini" && !state.config.has_gemini_key;
  el("keyWarningDot").classList.toggle("hidden", !needsGeminiKey);
  el("apiKeyBanner").classList.toggle("hidden", !needsGeminiKey);
}

function syncChemistryDialUI(level) {
  const lvl = Number(level) || 1;
  document.querySelectorAll("#chemistryDial .dial-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.level) === lvl);
  });
  el("chemistryHint").textContent = CHEMISTRY_HINTS[lvl] || CHEMISTRY_HINTS[2];
}

function setSidebarCollapsed(collapsed) {
  el("sidebar").classList.toggle("collapsed", collapsed);
  const showScrim = !collapsed && window.innerWidth <= 740;
  el("sidebarScrim").classList.toggle("hidden", !showScrim);
}

function toggleSidebar() {
  setSidebarCollapsed(!el("sidebar").classList.contains("collapsed"));
}

function renderPreviouslyOnBanner() {
  const box = el("previouslyOnBox");
  const list = el("previouslyOnList");
  const memories = (state.config?.story_memories || []).filter(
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
    const item = document.createElement("div");
    item.className = `episode-item${state.activeScene && state.activeScene.id === scn.id ? " active" : ""}`;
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
    item.querySelector("[data-delete-id]").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete episode "${scn.title}"?`)) return;
      await deleteScene(scn.id);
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

  const userName = (state.config?.persona?.name || "Sam").toUpperCase();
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
      openInlineEdit(article, msg)
    );
    const retakeBtn = article.querySelector("[data-retake]");
    if (retakeBtn) retakeBtn.addEventListener("click", () => handleRetake());
    turnsEl.appendChild(article);
  });

  el("btnRetakeBottom").disabled = state.isStreaming || !scn.messages.length;
  if (scrollToBottom) scrollStageToBottom();
}

function openInlineEdit(article, msg) {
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
      state.activeScene = await apiJson(
        `/api/scenes/${state.activeScene.id}/messages/${msg.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ content: updatedText, truncate_after: false }),
        }
      );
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
        state.activeScene = await apiJson(
          `/api/scenes/${state.activeScene.id}/messages/${msg.id}`,
          {
            method: "PUT",
            body: JSON.stringify({ content: updatedText, truncate_after: true }),
          }
        );
        renderActiveScene(true);
        await handleRetake();
      } catch (err) {
        showError(err.message);
      }
    });
  }
}

async function consumeJimStream(url, payload) {
  if (state.isStreaming || !state.activeScene) return;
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
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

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
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        const evt = JSON.parse(line.slice(5).trim());
        if (evt.type === "delta" && evt.text) {
          accumulated += evt.text;
          liveBody.innerHTML = formatScriptContent(accumulated);
          scrollStageToBottom();
        } else if (evt.type === "error") {
          liveArticle.remove();
          showError(evt.detail || "Failed to generate reply.");
          if (evt.code === "config_error") openSettingsModal();
        }
      }
    }
  } catch (err) {
    liveArticle.remove();
    showError(err.message || "Connection error while streaming.");
  } finally {
    state.isStreaming = false;
    el("btnSend").disabled = false;
    await refreshScenesList();
    if (state.activeScene) {
      state.activeScene = await apiJson(`/api/scenes/${state.activeScene.id}`);
      renderActiveScene(true);
    }
  }
}

async function handleSend() {
  if (state.isStreaming || !state.activeScene) return;
  const inputEl = el("chatInput");
  const content = inputEl.value.trim();
  if (!content) return;

  const directorNote = el("directorInput").value.trim();
  const chemLevel = state.activeScene.chemistry_level;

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

async function loadScene(sceneId) {
  if (state.isStreaming) return;
  state.activeScene = await apiJson(`/api/scenes/${sceneId}`);
  renderEpisodeList();
  renderActiveScene(true);
  if (window.innerWidth <= 740) setSidebarCollapsed(true);
}

async function startPresetScene(starterId) {
  try {
    const res = await apiJson("/api/scenes", {
      method: "POST",
      body: JSON.stringify({ starter_id: starterId }),
    });
    el("newSceneModal").classList.add("hidden");
    state.activeScene = res.scene;
    await refreshScenesList();
    renderActiveScene(true);
    if (res.generate_opening) {
      await handleRetake();
    } else {
      el("chatInput").focus();
    }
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
        await startPresetScene("ep01_moving_day");
      }
    }
  } catch (err) {
    showError(err.message);
  }
}

function getNextStarterLocal(starterId) {
  const starters = state.meta.starters || [];
  const idx = starters.findIndex((s) => s.id === starterId);
  return idx >= 0 && idx + 1 < starters.length ? starters[idx + 1] : null;
}

function renderStartersGrid() {
  const grid = el("startersGrid");
  grid.innerHTML = "";
  const completedSet = new Set(state.config?.completed_starters || []);
  const startedSet = new Set(state.scenes.map((s) => s.starter_id));
  const firstUnfinished = state.meta.starters.find((s) => !completedSet.has(s.id));

  const fillerCard = document.createElement("button");
  fillerCard.type = "button";
  fillerCard.className = "starter-card";
  fillerCard.innerHTML = `
    <div>
      <div class="starter-card-top-badges">
        <span class="starter-tag">☕ Filler Episode</span>
        <span class="ep-code-badge">Current Stage</span>
      </div>
      <h3>Slice-of-Life Hangout</h3>
      <div class="starter-slug">NO MAIN PLOT ADVANCEMENT</div>
      <p class="starter-blurb">Not ready to move the main story forward yet? Gemini invents a cozy everyday 1995 Medford hangout right at your current relationship stage.</p>
    </div>
    <div class="starter-cta">☕ Roll Surprise Filler Episode →</div>
  `;
  fillerCard.addEventListener("click", () => startPresetScene("filler"));
  grid.appendChild(fillerCard);

  state.meta.starters.forEach((st) => {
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
          <p class="starter-blurb">Wrap earlier episodes first so your story unfolds in order without spoilers.</p>
        </div>
        <div class="starter-cta" style="color:var(--text-faint);">🔒 Unlocks after earlier episodes</div>
      `;
    }

    if (canLaunch) {
      card.addEventListener("click", () => startPresetScene(st.id));
    }
    grid.appendChild(card);
  });
}

async function openWrapModal() {
  if (!state.activeScene || state.isStreaming) return;
  const scn = state.activeScene;
  el("wrapEpLabel").textContent = `${scn.episode_code || "EP"} · ${scn.title}`;
  el("wrapRecapText").value = scn.recap_summary || "";

  const nextSt = getNextStarterLocal(scn.starter_id);
  el("btnSaveAndNextEp").textContent = nextSt
    ? `Save Memory & Roll Next Episode (${nextSt.code}) →`
    : "Save Memory & Roll Next Episode →";

  el("wrapModal").classList.remove("hidden");
  if (!scn.recap_summary && state.config?.has_gemini_key && scn.messages.length > 1) {
    await triggerAutoRecap();
  }
}

async function triggerAutoRecap() {
  const btn = el("btnGenerateRecap");
  btn.textContent = "⏳ Summarizing…";
  btn.disabled = true;
  try {
    const res = await apiJson(`/api/scenes/${state.activeScene.id}/wrap`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    el("wrapRecapText").value = res.memory.summary;
    state.activeScene = res.scene;
    state.config = res.config;
    syncConfigStatusUI();
  } catch (err) {
    showError(err.message);
  } finally {
    btn.textContent = "✨ Auto-Write with Gemini";
    btn.disabled = false;
  }
}

async function finalizeWrap(nextAction = "stay") {
  const summary =
    el("wrapRecapText").value.trim() ||
    `- Completed ${state.activeScene.episode_code} (${state.activeScene.title}).`;
  try {
    const res = await apiJson(`/api/scenes/${state.activeScene.id}/wrap`, {
      method: "POST",
      body: JSON.stringify({ manual_summary: summary }),
    });
    state.activeScene = res.scene;
    state.config = res.config;
    syncConfigStatusUI();
    await refreshScenesList();
    el("wrapModal").classList.add("hidden");

    if (nextAction === "filler") {
      await startPresetScene("filler");
    } else if (nextAction === "next") {
      if (res.next_starter) {
        await startPresetScene(res.next_starter.id);
      } else {
        await startPresetScene("surprise");
      }
    } else {
      renderActiveScene(false);
    }
  } catch (err) {
    showError(err.message);
  }
}

function renderJournalList() {
  const container = el("journalList");
  const memories = state.config?.story_memories || [];
  if (!memories.length) {
    container.innerHTML = `<p style="color:var(--text-muted);">No wrapped episode memories yet.</p>`;
    return;
  }
  container.innerHTML = "";
  memories.forEach((mem, idx) => {
    const card = document.createElement("div");
    card.className = "journal-card";
    card.dataset.idx = String(idx);
    card.innerHTML = `
      <div class="journal-card-head">
        <span class="journal-card-title">${escapeHtml(mem.episode_code)} · ${escapeHtml(mem.title)}</span>
      </div>
      <textarea rows="3" class="journal-mem-text">${escapeHtml(mem.summary)}</textarea>
    `;
    container.appendChild(card);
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
  if (cfg.has_gemini_key) {
    pill.textContent = `Active (${cfg.gemini_key_source})`;
    pill.className = "status-pill ok";
  } else {
    pill.textContent = "Not Set";
    pill.className = "status-pill missing";
  }

  syncProviderBlocks();
  el("settingsModal").classList.remove("hidden");
}

function wireEvents() {
  if (window.innerWidth <= 740) setSidebarCollapsed(true);
  el("btnToggleSidebar").addEventListener("click", toggleSidebar);
  el("btnCloseSidebar").addEventListener("click", () => setSidebarCollapsed(true));
  el("sidebarScrim").addEventListener("click", () => setSidebarCollapsed(true));

  el("btnNewScene").addEventListener("click", () => {
    renderStartersGrid();
    el("newSceneModal").classList.remove("hidden");
  });
  el("btnCloseNewScene").addEventListener("click", () => el("newSceneModal").classList.add("hidden"));

  el("btnWrapEpisode").addEventListener("click", openWrapModal);
  el("btnCloseWrap").addEventListener("click", () => el("wrapModal").classList.add("hidden"));
  el("btnCancelWrap").addEventListener("click", () => el("wrapModal").classList.add("hidden"));
  el("btnGenerateRecap").addEventListener("click", triggerAutoRecap);
  el("btnSaveWrapOnly").addEventListener("click", () => finalizeWrap("stay"));
  el("btnSaveAndFillerEp").addEventListener("click", () => finalizeWrap("filler"));
  el("btnSaveAndNextEp").addEventListener("click", () => finalizeWrap("next"));

  el("btnOpenJournal").addEventListener("click", () => {
    renderJournalList();
    el("journalModal").classList.remove("hidden");
  });
  el("btnCloseJournal").addEventListener("click", () => el("journalModal").classList.add("hidden"));
  el("btnCloseJournalBottom").addEventListener("click", () => el("journalModal").classList.add("hidden"));
  el("btnSaveJournal").addEventListener("click", async () => {
    const cards = el("journalList").querySelectorAll(".journal-card");
    const memories = [...(state.config.story_memories || [])];
    cards.forEach((card) => {
      const idx = Number(card.dataset.idx);
      if (memories[idx]) {
        memories[idx].summary = card.querySelector(".journal-mem-text").value.trim();
      }
    });
    state.config = await apiJson("/api/config", {
      method: "PUT",
      body: JSON.stringify({ story_memories: memories.filter((m) => m.summary) }),
    });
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
    const customOpening = el("customOpening").value.trim();
    const res = await apiJson("/api/scenes", {
      method: "POST",
      body: JSON.stringify({
        starter_id: "custom",
        custom_episode_code: el("customEpCode").value.trim(),
        custom_title: el("customTitle").value.trim(),
        custom_slugline: el("customSlugline").value.trim(),
        custom_context: el("customContext").value.trim(),
        custom_opening: customOpening || null,
        generate_opening: !customOpening,
      }),
    });
    el("newSceneModal").classList.add("hidden");
    el("customSceneForm").reset();
    state.activeScene = res.scene;
    await refreshScenesList();
    renderActiveScene(true);
    if (res.generate_opening) await handleRetake();
  });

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

  el("btnOpenSettings").addEventListener("click", openSettingsModal);
  el("btnBannerSettings").addEventListener("click", openSettingsModal);
  el("btnPersonaQuick").addEventListener("click", openSettingsModal);
  el("btnCloseSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
  el("btnCancelSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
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
    if (!confirm("Reset Jim's base system prompt back to default?")) return;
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
        car: el("personaCar").value.trim() || "'93 Jeep Grand Cherokee",
        notes: el("personaNotes").value.trim(),
      },
    };
    const newGemKey = el("cfgGeminiKey").value.trim();
    if (newGemKey) payload.gemini_api_key_override = newGemKey;
    const newLocKey = el("cfgLocalKey").value.trim();
    if (newLocKey) payload.local_api_key = newLocKey;

    state.config = await apiJson("/api/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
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
  el("renameForm").addEventListener("submit", async (e) => {
    e.preventDefault();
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

  el("btnDismissError").addEventListener("click", hideError);

  ["newSceneModal", "settingsModal", "renameModal", "wrapModal", "journalModal"].forEach((id) => {
    el(id).addEventListener("click", (e) => {
      if (e.target === el(id)) el(id).classList.add("hidden");
    });
  });
}

async function init() {
  wireEvents();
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
  if (scenes.length > 0) await loadScene(scenes[0].id);
}

init();
